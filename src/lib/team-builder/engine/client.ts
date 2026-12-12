// L3 — GEB
// Input: 配队资料、Engine 请求及进度／快照／单 Worker 最终结果回调、联机房各席谱面与步进预算；私有分片可返回待补分候选。
// Output: 共享计算模型版本、EngineClient、搜索／成长／活动养成分页／评价／批量评价／区间点数分布／单顺序样例／解释结果、五人 SS 参考分、证明进度及当前 Worker 阶段。
// Pos: [Map](L2-2.md)；主线程到当前引擎 Worker 的生命周期与分片协调。
// Effects/Dependencies: 在现有池中调度分区和联合证明，大型激奏竞技场的部分区间 JUST 分数搜索可使用单 Worker；符合条件的纯 LUCK 样本搜索会并行复算完整预览候选；首个候选即时发布、节流结束补发最新候选；公开试炼活动向 Worker 提供空 CP 结算表；共享 WASM 编译、UTF-8 计算资料和固定谱面缓存，多曲载荷只编码一次，与引擎初始化并行加载；复用同输入已证明的自动 CP 校准；条件上限最多读取四张固定谱面且不启动 Worker；排队、初始化和请求应答有独立收尾，故障或取消时替换对应实例；沿用现有计算预算与证明完成条件。
import type { RoomSsReference, SampleRequest, PlaySample, SectionMetricDistribution } from "./protocol";
import type { RoomSearchInput, RoomSearchSlice } from "../cooperative-room";
/** Main-thread handle on the engine Worker. Cancelling replaces the Worker, so a long search never blocks. */
import { dataRows, nativeRow, objectRow, type DataRow, type TeamBuilderData } from "../data";
import { teamBuilderSourceIdentity } from "../data/source";
import { boostRows, nativeTrialSkipCost, trialSettlementEventId, trialSettlementTables } from "./master";
import type { EngineHit, EngineRequest, EngineResponse, GrowthResult, SongRef, TeamEvaluation, Timeline, RewardFloor, RewardRankingPlan } from "./api";
import type { EncodedEngineChart, EngineCall, EngineChart, EngineChartSources, EngineReply, EvaluateRequest, ExplainRequest, EngineSnapshot, StopReason } from "./protocol";
import type { EventTeamGrowthRequest, EventTeamSearchPage, EventTeamSearchResult } from "../../event-team-analysis";
import { RequestScope, throwIfAborted } from "../../request-scope";
import { publicPositions, clock, deadlineOf, remaining, emptyResponse, completeResponse, pendingSong, requestSongs, requestChartSongs, singleSongRequest } from "./execution";
import { aspirationHeld, compareHits, memberSetKey, mergeLockedGekiso, mergeShardResponses, settleNormalResourcePlan, trialResourceAllocations } from "./merge";
import { canPartitionEvent, partitionEvent, type PartitionBatch } from "./event-partitions";
import { canUseSharedEventRosters } from "./shared-event-rosters";
import { proveSharedEvent } from "./shared-event-search";
import { canScoutSharedEventSs, scoutSharedEventSs } from "./shared-event-seeds";
import { chartKey, EngineCharts } from "./charts";
import { ORIGINAL_SONG_RULES } from "../arena";
import engineUrl from "./generated/team-engine.wasm?url";

let compiledEngine: Promise<WebAssembly.Module> | null = null;
const WORKER_ACK_TIMEOUT_MS = 60_000;
const SCORE_REPLY_GRACE_MS = 8;
const encodedCharts = new WeakMap<EngineChart, EncodedEngineChart>();
const chartEncoder = new TextEncoder();

function encodeNote(value: unknown): unknown[] {
  const note = objectRow(value);
  // Match the runtime chart reader's note tuple, including nested hold nodes.
  const fields = [note.type, note.t, note.pos, note.size, note.crit, note.dir, note.ease,
    note.visible, Array.isArray(note.node) ? note.node.map(encodeNote) : undefined];
  while (fields.length && fields[fields.length - 1] == null) fields.pop();
  return fields;
}

function encodeChart(row: EngineChart): EncodedEngineChart {
  const cached = encodedCharts.get(row);
  if (cached) return cached;
  const score = objectRow(row.chart.score);
  const payload = Array.isArray(score.notes) && row.chart._engineNoteTuples !== true
    ? { ...row, chart: { ...row.chart, _engineNoteTuples: true, score: { ...score, notes: score.notes.map(encodeNote) } } }
    : row;
  const encoded = { song: row.song, bytes: chartEncoder.encode(JSON.stringify(payload)) };
  encodedCharts.set(row, encoded);
  return encoded;
}
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Cancelled", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
function engineModule() {
  if (compiledEngine) return compiledEngine;
  const request = new RequestScope();
  const signal = request.begin();
  const timer = setTimeout(() => request.cancel(), 60_000);
  return compiledEngine = untilAborted(WebAssembly.compileStreaming(fetch(new URL(engineUrl, import.meta.url), { signal })), signal)
    .catch(error => {
      compiledEngine = null;
      if (signal.aborted) throw new Error("engine-init-timeout", { cause: error });
      throw error;
    }).finally(() => { clearTimeout(timer); request.cancel(); });
}

export const ENGINE_MODEL_VERSION = "native-gekiso-physical-positions-v4";

export type ProofProgress = { unit: "charts" | "shards" | "joint"; checkedTeams?: number };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void;
  init: boolean; search: boolean; timer: ReturnType<typeof setTimeout>;
  replyWindow?: { deadline: number; expire: () => void };
  progress?: (done: number, total: number, proof?: ProofProgress) => void; snapshot?: (value: EngineSnapshot) => void;
  eventGrowth?: (value: EventTeamSearchPage) => void; checkedTeams?: (song: SongRef | null, count: number) => void };
type Preparation = { message: Extract<EngineCall, { type: "run" }>; floor: number; reward?: RewardFloor };
const rewardFloor = (hit: EngineHit): RewardFloor => [hit.key, hit.event?.otherMean ?? 0, hit.score?.mean ?? 0];

/** A detached normal result from a single Worker, before candidate merging and search-proof labels. */
export interface FinalEngineResult { requestId: string; contextKey: string; response: EngineResponse }
type FinalResultHandler = (result: FinalEngineResult) => void;

function workerEffect(row: DataRow): DataRow {
  const effect = row.raw === undefined ? row : nativeRow(row);
  return {
    id: effect.id,
    level: effect.level,
    skillTriggerType: effect.skillTriggerType,
    effectExecuteLimitCount: effect.effectExecuteLimitCount,
    effectExecuteLimitResetConditionGroup: effect.effectExecuteLimitResetConditionGroup,
    skillEffectType: effect.skillEffectType ?? effect.effectType,
    effectValue: effect.effectValue,
    activationTimeSecond: effect.activationTimeSecond,
    skillConditionGroup: effect.skillConditionGroup ?? effect.conditionGroup,
    skillTriggerConditionGroup: effect.skillTriggerConditionGroup ?? effect.triggerConditionGroup,
    skillReleaseConditionGroup: effect.skillReleaseConditionGroup ?? effect.releaseConditionGroup,
    skillCumulativeConditionID: effect.skillCumulativeConditionID ?? effect.cumulativeConditionId,
    skillTargetIDs: effect.skillTargetIDs ?? effect.targetIds,
    effectLimitCount: effect.effectLimitCount,
    maxEffectValue: effect.maxEffectValue,
  };
}

// Same order as SkillEffect::from_skill_row in the native engine.
const workerSkillFields = [
  "id", "level", "skillTriggerType", "effectExecuteLimitCount", "effectExecuteLimitResetConditionGroup",
  "skillEffectType", "effectValue", "activationTimeSecond", "skillConditionGroup", "skillTriggerConditionGroup",
  "skillReleaseConditionGroup", "skillCumulativeConditionID", "skillTargetIDs", "effectLimitCount", "maxEffectValue",
] as const;

function workerSkillRow(row: DataRow) {
  const effect = workerEffect(row);
  return workerSkillFields.map(field => effect[field]);
}

function workerData(data: TeamBuilderData): Uint8Array {
  const cards = (rows: TeamBuilderData["members"] | TeamBuilderData["snapshots"]) => Object.fromEntries(Object.entries(rows).map(([id, row]) => {
    const { name: _name, image: _image, catalogMetadata: metadata, ...rules } = row;
    const { resolvedSkills: _skills, ...catalogMetadata } = objectRow(metadata);
    return [id, metadata ? { ...rules, catalogMetadata } : rules];
  }));
  const skills = Object.fromEntries(Object.entries(data.skills).map(([group, definitions]) => [
    group,
    Object.fromEntries(Object.entries(definitions).map(([id, definition]) => [id, {
      gekisouMissionType: definition.gekisouMissionType,
      categories: definition.categories,
      effects: dataRows(definition.effects).map(workerSkillRow),
    }])),
  ]));
  const bandItems = Object.fromEntries(Object.entries(data.bandItems).map(([id, row]) => [id, {
    bandItemId: row.bandItemId,
    bandId: row.bandId,
    levels: dataRows(row.levels).map(({ level }) => ({ level })),
    effects: dataRows(row.effects).map(effect => ({
      ...workerEffect(effect),
      effectType: effect.effectType,
      targets: dataRows(effect.targets).map(({ bandId, characterId, cardType }) => ({ bandId, characterId, cardType })),
    })),
  }]));
  const eventTables = ["MasterEventEffect", "MasterLiveEventPoint", "MasterChallengeLiveEventPoint", "MasterLiveEventReward", "MasterChallengeLiveEventReward"];
  const liveBoosts = boostRows(dataRows(data.liveTools.liveBoostBonuses).map(nativeRow), "consumedLiveBoostCount");
  const trialEventIds = new Map<number, number[]>();
  const events = Object.fromEntries(Object.entries(data.events).flatMap(([id, row]) => {
    const tables = objectRow(row.tables);
    const event = {
      id: row.id,
      startAt: row.startAt,
      endAt: row.endAt,
      musicId: row.musicId,
      eventItemId: row.eventItemId,
      eventItem: row.eventItem,
      plannerRules: row.eventType === 2 && row.kind !== "planner-event"
        ? { ...objectRow(row.plannerRules), liveChallengePoints: [] }
        : row.plannerRules,
      groups: row.groups,
      liveEventPointGroup: row.liveEventPointGroup,
      challengeLiveEventPointGroup: row.challengeLiveEventPointGroup,
      effects: row.effects,
      tables: Object.fromEntries(eventTables.map(key => [key, tables[key]])),
    };
    if (row.eventType !== 2 || row.kind === "planner-event") return [[id, event]];
    // The locked engine applies event power on its challenge route. The worker-only
    // event uses that scoring path with LIVE BOOST costs and no payout tables.
    const trialId = -Number(id);
    trialEventIds.set(Number(id), [trialId]);
    const trialEvent = {
      ...event,
      id: trialId,
      plannerRules: { challengeBoosts: liveBoosts },
      tables: { MasterEventEffect: tables.MasterEventEffect },
    };
    const settlement = trialSettlementTables(data, Number(id));
    if (!settlement) return [[id, event], [String(trialId), trialEvent]];
    const settlementId = trialSettlementEventId(Number(id));
    trialEventIds.set(Number(id), [trialId, settlementId]);
    return [[id, event], [String(trialId), trialEvent], [String(settlementId), {
      ...trialEvent,
      id: settlementId,
      plannerRules: { challengeBoosts: [...settlement.boosts, ...settlement.boosts.map(row => ({
        ...row, consumed: nativeTrialSkipCost(row.consumed),
      }))] },
      tables: {
        ...trialEvent.tables,
        MasterChallengeLiveEventPoint: settlement.points,
        MasterChallengeLiveEventReward: settlement.badges,
      },
    }]];
  }));
  const songs = Object.fromEntries(Object.entries(data.songs).map(([id, row]) => {
    const { musicTitle: _title, bandName: _band, jacketThumbUrl: _jacket, ...rules } = row;
    const difficulty = Array.isArray(row.difficulty)
      ? dataRows(row.difficulty).map(({ difficulty, scoreId, playLevel, displayLevel, noteCount, file }) => ({
        difficulty, scoreId, playLevel, displayLevel, noteCount, file,
      }))
      : row.difficulty;
    return [id, { ...rules, difficulty }];
  }));
  const trialMusic = data.trialMusic?.flatMap(track => [
    track,
    ...(trialEventIds.get(track.eventId) ?? []).map(eventId => ({ ...track, eventId })),
  ]);
  const trialSkipCharts = data.trialMusic?.flatMap(track => {
    const eventId = trialSettlementEventId(track.eventId);
    return trialEventIds.get(track.eventId)?.includes(eventId) ? [{ ...track, eventId }] : [];
  });
  const challengeSource = data.crossServer?.challengeMusics;
  const challengeCharts = [...(challengeSource ?? data.challengeMusicTable?.rows ?? []), ...(trialSkipCharts ?? [])];
  return new TextEncoder().encode(JSON.stringify({
    ...data, members: cards(data.members), snapshots: cards(data.snapshots), skills, bandItems, events, songs, trialMusic,
    ...(trialSkipCharts?.length ? challengeSource
      ? { crossServer: { ...data.crossServer, challengeMusics: challengeCharts } }
      : { challengeMusicTable: { ...data.challengeMusicTable, rows: challengeCharts } } : {}),
  }));
}

/** One engine Worker: compiles the release once, then serves calls. */
class EngineWorker {
  scoredSeeds: unknown[] = [];
  private cooperativeFloor = false;
  private cooperativeReward = false;
  private runId: number | null = null;
  private sectionRunId: number | null = null;
  private sectionCheckpoint = false;
  private eventGrowthId: number | null = null;
  private eventGrowthPaused = false;
  private cachedCharts: string[] = [];
  private chartCacheLimit = 4;
  private preparing: Preparation | null = null;
  private worker: Worker | null = null;
  private lifetime: AbortController | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private phase: "initializationMs" | "networkMs" | "computationMs" | null = null;
  private phaseAt = 0;
  private readonly times = { initializationMs: 0, networkMs: 0, computationMs: 0 };
  private setPhase(phase: typeof this.phase) {
    const now = clock();
    if (this.phase) this.times[this.phase] += now - this.phaseAt;
    this.phaseAt = now;
    this.phase = phase;
    this.changed();
  }
  get currentPhase() { return this.phase; }
  get supportsFloor() { return this.cooperativeFloor; }
  get supportsReward() { return this.cooperativeReward; }
  timing() {
    return { ...this.times, ...(this.phase ? { [this.phase]: this.times[this.phase] + clock() - this.phaseAt } : {}) };
  }
  private readonly pending = new Map<number, Pending>();
  constructor(
    private readonly data: Uint8Array,
    private readonly charts: EngineChartSources,
    private readonly downloads: EngineCharts,
    private readonly name: string,
    private readonly changed: () => void,
  ) {}
  private spawn(): Promise<void> {
    if (this.ready) return this.ready;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: this.name });
    const lifetime = new AbortController();
    this.lifetime = lifetime;
    this.worker = worker;
    this.setPhase("initializationMs");
    const fail = (error: Error) => { if (this.worker === worker) this.reset(error); };
    worker.onmessage = (event: MessageEvent<EngineReply>) => {
      if (this.worker !== worker) return;
      const reply = event.data;
      if (!reply || typeof reply.type !== "string") {
        fail(new Error("engine-invalid-reply"));
        return;
      }
      if (reply.type === "fatal") {
        fail(new Error(reply.message));
        return;
      }
      if (!Number.isSafeInteger(reply.id)) {
        fail(new Error("engine-invalid-reply"));
        return;
      }
      const pending = this.pending.get(reply.id);
      if (!pending) return;
      if (pending.replyWindow && clock() > pending.replyWindow.deadline) {
        pending.replyWindow.expire();
        return;
      }
      if (reply.type !== "error" && pending.init !== (reply.type === "ready")) {
        fail(new Error("engine-invalid-reply"));
        return;
      }
      clearTimeout(pending.timer);
      if (reply.type === "started") return;
      if (reply.type === "phase") this.setPhase(reply.phase === "network" ? "networkMs" : "computationMs");
      else if (reply.type === "progress") pending.progress?.(reply.done, reply.total);
      else if (reply.type === "checkedTeams") pending.checkedTeams?.(reply.song, reply.count);
      else if (reply.type === "snapshot") pending.snapshot?.(reply.snapshot);
      else if (reply.type === "eventGrowth") pending.eventGrowth?.({ ...reply.result, id: reply.id });
      else if (reply.type === "error" || reply.type === "ready" || reply.type === "result") {
        const eventGrowth = reply.id === this.eventGrowthId;
        this.setPhase(null);
        this.pending.delete(reply.id);
        if (reply.type === "ready") this.cooperativeFloor = reply.cooperativeFloor === true;
        if (reply.type === "ready") this.cooperativeReward = reply.cooperativeReward === true;
        if (reply.type === "ready") this.chartCacheLimit = reply.chartCacheLimit ?? 4;
        if (reply.id === this.runId) this.runId = null;
        if (reply.id === this.sectionRunId) this.sectionRunId = null;
        if (reply.id === this.eventGrowthId) this.eventGrowthId = null;
        if (reply.type === "error") pending.reject(new Error(reply.message));
        else {
          if (reply.type === "result" && reply.cachedCharts) this.cachedCharts = reply.cachedCharts;
          if (reply.type === "result" && reply.scoredSeeds) this.scoredSeeds = reply.scoredSeeds;
          if (reply.type === "result" && eventGrowth) {
            const result: EventTeamSearchPage = { ...(reply.result as EventTeamSearchResult), id: reply.id };
            pending.eventGrowth?.(result);
            pending.resolve(result);
          } else if (reply.type === "result" && pending.search) {
            // Shard scheduling works in the local domain. Public responses retain
            // the distinction between finishing that domain and proving all positions.
            const result = reply.result as EngineResponse;
            for (const row of result.results) if (row.canonicalComplete) row.proven = true;
            pending.resolve(result);
          } else pending.resolve(reply.type === "result" ? reply.result : undefined);
        }
      } else fail(new Error("engine-invalid-reply"));
    };
    worker.onerror = event => {
      fail(new Error(event.message || "engine-crashed"));
    };
    worker.addEventListener("messageerror", () => fail(new Error("engine-message-error")));
    this.ready = untilAborted(engineModule(), lifetime.signal).then(module => {
      throwIfAborted(lifetime.signal);
      return this.call({ type: "init", id: 0, data: this.data, charts: this.charts, module }) as Promise<void>;
    }).catch((error) => {
      fail(error);
      throw error;
    });
    return this.ready;
  }
  private acceptsFloor(message: EngineCall) {
    return message.type === "run" && !message.request.noFloor && !message.request.seedOnly
      && message.request.k === 1 && (message.request.shard?.count ?? 1) > 1 && (message.request.goal.kind === "event"
        ? (!!message.request.rewardPhase || message.request.rewardLexicographic === true) && !!message.request.goal.gekiso
        : message.request.goal.kind === "gekiso" && (message.request.goal.arena?.mode === "shared" || message.request.aggregation === "mean" ||
          !message.request.goal.opponents && ((message.request.goal.accuracy.missEvery ?? 0) > 0 ||
            ["mean", "max"].includes(message.request.goal.criterion) && message.request.goal.seeds >= 16)));
  }
  private call(message: EngineCall, progress?: Pending["progress"], snapshot?: Pending["snapshot"], eventGrowth?: Pending["eventGrowth"],
    checkedTeams?: Pending["checkedTeams"], replyWindow?: Pending["replyWindow"]): Promise<unknown> {
    const id = this.nextId++;
    const cooperativeFloor = this.cooperativeFloor && this.acceptsFloor(message);
    if (message.type === "run") this.runId = cooperativeFloor ? id : null;
    if (message.type === "run") {
      this.sectionCheckpoint = message.request.goal.kind === "gekiso" && message.request.goal.arena?.objective === "sections";
      if (this.sectionCheckpoint) this.sectionRunId = id;
    }
    if (message.type === "eventGrowth" || message.type === "eventGrowthPage") this.eventGrowthId = id;
    const worker = this.worker!;
    return new Promise((resolve, reject) => {
      const init = message.type === "init";
      const timer = setTimeout(() => {
        if (this.worker === worker) this.reset(new Error(init ? "engine-init-timeout" : "engine-start-timeout"));
      }, WORKER_ACK_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, init, search: message.type === "run", timer, progress, snapshot, eventGrowth, checkedTeams, replyWindow });
      this.post({ ...message, id, ...(message.type === "run" ? { cooperativeFloor, reportRankChecks: !!checkedTeams } : {}),
        ...(message.type === "eventGrowth" || message.type === "eventGrowthPage" ? { paused: this.eventGrowthPaused } : {}) });
    });
  }
  private post(message: EngineCall) {
    try {
      this.worker!.postMessage(message);
      return true;
    } catch (error) {
      this.reset(new Error("engine-message-error", { cause: error }));
      return false;
    }
  }
  pauseEventGrowth(paused: boolean) {
    this.eventGrowthPaused = paused;
    if (this.eventGrowthId !== null)
      this.post({ type: "pauseEventGrowth", id: this.eventGrowthId, paused });
  }
  raiseFloor(value: number) {
    if (!Number.isFinite(value)) return false;
    if (this.runId === null) {
      if (!this.preparing || !this.acceptsFloor(this.preparing.message)) return false;
      this.preparing.floor = Math.max(this.preparing.floor, value);
      return true;
    }
    return this.post({ type: "floor", id: this.runId, value });
  }
  raiseReward(hit: EngineHit) {
    if (!this.cooperativeReward) return this.raiseFloor(hit.key);
    const reward = rewardFloor(hit);
    if (this.runId === null) {
      if (!this.preparing || !this.acceptsFloor(this.preparing.message)) return false;
      this.preparing.floor = Math.max(this.preparing.floor, hit.key);
      this.preparing.reward = reward;
      return true;
    }
    return this.post({ type: "floor", id: this.runId, value: hit.key, reward });
  }
  async send<T>(message: EngineCall, progress?: Pending["progress"], snapshot?: Pending["snapshot"], searchBudgetMs?: number,
    eventGrowth?: Pending["eventGrowth"], checkedTeams?: Pending["checkedTeams"], replyWindow?: Pending["replyWindow"]): Promise<T> {
    const preparation: Preparation | null = message.type === "run" ? { message, floor: -Infinity } : null;
    this.preparing = preparation;
    let worker: Worker | null = null;
    try {
      const ready = this.spawn();
      worker = this.worker;
      const signal = this.lifetime!.signal;
      const songs = message.type === "run" || message.type === "growth" ? requestChartSongs(message.request).filter((song): song is SongRef => song !== null)
        : message.type === "evaluate" || message.type === "sample" || message.type === "sectionMetrics" ? message.request.songs : message.type === "explain" ? [message.request.song]
          : message.type === "charts" || message.type === "roomStart" ? message.songs
            : message.type === "roomSsReference" ? [message.song] : [];
      const staged = [...this.cachedCharts];
      const missing = songs.filter(song => {
        const key = chartKey(song), index = staged.indexOf(key);
        if (index >= 0 && message.type === "charts") return false;
        if (index >= 0) staged.splice(index, 1);
        staged.push(key);
        if (staged.length > this.chartCacheLimit) staged.shift();
        return index < 0;
      });
      let loading = true;
      const requestedCharts = new Set(missing.map(chartKey));
      const loaded = (
        message.loadedCharts
          ? Promise.resolve(message.loadedCharts.filter(row => requestedCharts.has(chartKey(row.song))))
          : songs.length <= 4 ? Promise.all(missing.map(song => this.downloads.load(song))) : Promise.resolve(undefined)).finally(() => { loading = false; });
      const initialized = ready.then(() => { if (loading && !signal.aborted) this.setPhase("networkMs"); });
      const [, loadedCharts] = await untilAborted(Promise.all([initialized, loaded]), signal);
      throwIfAborted(signal);
      if (this.preparing === preparation) this.preparing = null;
      if (message.type === "run") this.setPhase("initializationMs");
      else if (message.type === "evaluate" || message.type === "sectionMetrics" || message.type === "eventGrowth" || message.type === "eventGrowthPage") this.setPhase("computationMs");
      if (message.type === "run" && searchBudgetMs !== undefined)
        message = { ...message, request: { ...message.request, deadline: Math.min(message.request.deadline ?? Infinity, clock() + searchBudgetMs) } };
      const packed = message.type !== "charts" && loadedCharts && loadedCharts.length > 4
        ? loadedCharts.map(encodeChart) : undefined;
      return (await this.call({ ...message, loadedCharts: packed ? undefined : loadedCharts, loadedChartBytes: packed,
        ...(message.type === "run" && Number.isFinite(preparation?.floor) ? { initialFloor: preparation!.floor } : {}),
        ...(preparation?.reward ? { initialReward: preparation.reward } : {}) }, progress, snapshot, eventGrowth, checkedTeams, replyWindow)) as T;
    } finally {
      if (this.preparing === preparation) this.preparing = null;
      if (worker && worker === this.worker && this.pending.size === 0) this.setPhase(null);
    }
  }
  /** Calls in flight; 0 when idle. */
  get load() {
    return this.pending.size + Number(this.preparing !== null && this.runId === null);
  }
  get started() {
    return this.ready !== null;
  }
  hasChart(key: string) { return this.cachedCharts.includes(key); }
  /** Starts the Worker and compiles the release ahead of the first call. */
  async warm(): Promise<void> {
    try { await this.spawn(); } catch { /* The actual request can retry preparation. */ }
  }
  async preload(songs: readonly SongRef[]): Promise<EngineChart[]> {
    const ready = this.spawn();
    const signal = this.lifetime!.signal;
    let loading = true;
    const loaded = this.downloads.loadMany(songs).finally(() => { loading = false; });
    const initialized = ready.then(() => { if (loading && !signal.aborted) this.setPhase("networkMs"); });
    try {
      const [, charts] = await untilAborted(Promise.all([initialized, loaded]), signal);
      return charts;
    } finally {
      if (!signal.aborted) this.setPhase(null);
    }
  }
  cancel() {
    this.reset(new DOMException("Cancelled", "AbortError"));
  }
  pauseSectionSearch() {
    return this.sectionRunId === null
      ? this.sectionCheckpoint && this.pending.size === 0 && !this.preparing
      : this.post({ type: "pauseSectionSearch", id: this.sectionRunId });
  }
  private reset(error: Error) {
    const worker = this.worker;
    const lifetime = this.lifetime;
    this.worker = null;
    this.lifetime = null;
    this.ready = null;
    lifetime?.abort(error);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    worker?.terminate();
    this.scoredSeeds = [];
    this.cachedCharts = [];
    this.chartCacheLimit = 4;
    this.preparing = null;
    this.runId = null;
    this.sectionRunId = null;
    this.sectionCheckpoint = false;
    this.eventGrowthId = null;
    this.cooperativeFloor = false;
    this.cooperativeReward = false;
    this.setPhase(null);
  }
}

type DeferredHit = EngineHit & { pendingScores?: true };
const pendingScores = (hit: EngineHit) => (hit as DeferredHit).pendingScores === true;
const memberSet = (hit: EngineHit) => memberSetKey(hit.members);
const exactTeam = (hit: EngineHit) => JSON.stringify([hit.song?.songId, hit.song?.difficulty, hit.members, hit.snaps, hit.power, hit.key]);
function initialSearchResponse(request: EngineRequest): EngineResponse {
  const response = emptyResponse(request);
  response.results = response.results.map(result => ({
    ...result,
    hits: result.proven || result.exclusion || !request.seeds?.length ? result.hits : request.seeds
      .filter(hit => hit.song?.songId === result.song?.songId && hit.song?.difficulty === result.song?.difficulty).slice(0, request.k),
  }));
  response.overall = response.results.flatMap(result => result.hits).sort(compareHits).slice(0, request.k);
  return response;
}
/** Keep every variant tied at the distinct-member primary boundary until its mean is known. */
function completionCandidates(hits: readonly EngineHit[], k: number): EngineHit[] {
  const primary = new Map<string, number>();
  for (const hit of hits) primary.set(memberSet(hit), Math.max(primary.get(memberSet(hit)) ?? -Infinity, hit.key));
  const keys = [...primary.values()].sort((a, b) => b - a);
  const floor = keys[k - 1] ?? -Infinity;
  const candidates = new Map<string, EngineHit>();
  for (const hit of hits) {
    if (hit.key < floor || hit.key !== primary.get(memberSet(hit))) continue;
    const key = exactTeam(hit);
    const old = candidates.get(key);
    if (!old || pendingScores(old) && !pendingScores(hit)) candidates.set(key, hit);
  }
  return [...candidates.values()];
}
function primarySeeds(hits: readonly EngineHit[], k: number): EngineHit[] {
  const seen = new Set<string>();
  return [...hits].sort((a, b) => b.key - a.key || (!pendingScores(a) && !pendingScores(b) ? compareHits(a, b) : 0)).filter(hit => {
    const key = memberSet(hit);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, k);
}
function scoredResponse(response: EngineResponse): EngineResponse {
  return { ...response, results: response.results.map(result => ({ ...result,
    hits: result.hits.filter(hit => !pendingScores(hit)),
    proven: result.proven && !result.hits.some(pendingScores),
  })), overall: response.overall.filter(hit => !pendingScores(hit)) };
}

/** How many Workers share a search: the device's cores, minus one for the page, at most six. */
const poolSize = () => {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : null;
  const cores = nav?.hardwareConcurrency || 4;
  // A searching Worker's heap grows to a few hundred MB, and a phone browser discards a tab long before a desktop
  // one does. Browsers that do not report memory (Safari, Firefox) are sized by form factor alone.
  const phone = !!nav && (/Android|iPhone|iPad|iPod|Mobile/u.test(nav.userAgent) || (nav.maxTouchPoints > 1 && /Macintosh/u.test(nav.userAgent)));
  const memory = nav?.deviceMemory ?? (phone ? 2 : 8);
  const limit = memory <= 2 ? 2 : memory <= 4 ? 3 : phone ? 4 : 6;
  return Math.max(1, Math.min(limit, cores - 1));
};
/** Below this many members a single Worker finishes before the others would compile the release. */
const PARALLEL_MIN_MEMBERS = 15;
const SINGLE_WORKER_COMBO_COMBINATIONS = 66;

function smallComboDomain(request: EngineRequest): boolean {
  if (!request.constraints.noSnaps) return false;
  const required = new Set(request.constraints.requiredMembers);
  if (required.size > 5 || [...required].some(key => !request.members.some(member => member.key === key))) return false;
  const open = 5 - required.size;
  const available = request.members.length - required.size;
  if (available < open) return true;
  let combinations = 1;
  for (let i = 1; i <= open; i++) combinations = combinations * (available - i + 1) / i;
  return combinations <= SINGLE_WORKER_COMBO_COMBINATIONS;
}
/** How long one Worker tries before a search fans out over the pool. */
const QUICK_MS = 700;
/** Leader shards per Worker: enough for the free Workers to even out uneven subtrees. */
const SHARDS_PER_WORKER = 4;

function requestMissions(data: TeamBuilderData, request: EngineRequest, song: SongRef): number[] {
  const original = objectRow(data.songs[String(song.songId)]?.gekisou).missionTypes;
  const arena = request.goal.kind === "gekiso" ? request.goal.arena : undefined;
  return [0, 1, 2].map(index => arena?.missions[index] || request.songRules?.missions[index]
    || (Array.isArray(original) ? original[index] : 0));
}

function wholeSongReward(data: TeamBuilderData, request: EngineRequest): boolean {
  const goal = request.goal;
  if (request.k !== 1 || goal.kind !== "event" || !goal.gekiso || goal.songs.length !== 1) return false;
  return requestMissions(data, request, goal.songs[0]!).every(mission => mission === 2 || mission === 3);
}

function weightedLiveReward(request: EngineRequest): boolean {
  const goal = request.goal;
  return goal.kind === "event" && !goal.gekiso && goal.route !== "skip"
    && goal.measure !== "challenge-points" && !!goal.weights
    && request.k === 1 && goal.songs.length === 1;
}
function wholeChallengeReward(request: EngineRequest): boolean {
  const goal = request.goal;
  if (goal.kind !== "event" || goal.gekiso || (goal.route !== "challenge" && goal.route !== "trial") || goal.songs.length !== 1) return false;
  const play = goal.play;
  return request.k > 1 || !!goal.rewardPlan?.tieBreak && !play?.great && !play?.good && !play?.bad
    && !play?.miss && !play?.missEvery && !play?.mistakes?.indices.length && !play?.cumulativeTiming;
}
function phasedReward(data: TeamBuilderData, request: EngineRequest): boolean {
  if (request.goal.kind === "event" && request.goal.rewardPlan) return false;
  if (weightedLiveReward(request)) return true;
  const goal = request.goal;
  if (request.k !== 1 || goal.kind !== "event" || !goal.gekiso || goal.songs.length !== 1) return false;
  return requestMissions(data, request, goal.songs[0]!).every(mission => mission === 1);
}

function submittedRequest(input: EngineRequest): EngineRequest {
  let request = singleSongRequest(structuredClone(input));
  if (request.goal.kind === "gekiso" && request.completed?.some(row => row.physicalProof?.version !== 1)) {
    const legacy = request.completed.filter(row => row.physicalProof?.version !== 1);
    request = { ...request, completed: request.completed.filter(row => row.physicalProof?.version === 1),
      seeds: [...(request.seeds ?? []), ...legacy.flatMap(row => row.hits)] };
  }
  return request;
}

/** Main-thread handle on the engine Workers. A search is split by leader over a pool of Workers and merged; cancelling
 * replaces every Worker, so a long search never blocks. */
export class EngineClient {
  private readonly pool: EngineWorker[];
  private readonly dataIdentity: string;
  private readonly downloads: EngineCharts;
  constructor(private readonly data: TeamBuilderData, private readonly changed: () => void = () => {}, options: { maxWorkers?: number; apiBase?: string; charts?: readonly EngineChart[] } = {}) {
    this.dataIdentity = JSON.stringify([data.identity, data.crossServer?.identities]);
    const serialized = workerData(data);
    const charts: EngineChartSources = {};
    for (const song of Object.values(data.songs)) {
      const id = Number(song.musicId);
      const identity = teamBuilderSourceIdentity(data, "songs", id);
      for (const row of dataRows(song.difficulty)) {
        const key = `${id}:${Number(row.difficulty)}`;
        charts[key] ??= { identity, file: typeof row.file === "string" ? row.file : "", ...(options.apiBase ? { apiBase: options.apiBase } : {}) };
      }
    }
    this.downloads = new EngineCharts(charts);
    if (options.charts) this.downloads.prime(options.charts);
    const size = options.maxWorkers ?? poolSize();
    if (!Number.isInteger(size) || size < 1 || size > 8) throw new RangeError("maxWorkers must be between 1 and 8");
    this.pool = Array.from({ length: size }, (_, index) => new EngineWorker(serialized, charts, this.downloads, `team-engine-${index + 1}`, changed));
  }
  get phases() { return [...new Set(this.pool.map(worker => worker.currentPhase).filter((phase): phase is NonNullable<typeof phase> => phase !== null))]; }
  prefetch(songs: readonly SongRef[]) {
    this.downloads.prefetch(songs);
  }
  async constraintCharts(songs: readonly SongRef[]): Promise<EngineChart[]> {
    const rows = await Promise.all(songs.slice(0, 4).map(song => this.downloads.load(song).catch(() => null)));
    return rows.filter((row): row is EngineChart => row !== null);
  }
  /** Warm the requested part of the pool after the first Worker is ready. */
  warm(count = this.pool.length) {
    // The others compile once the first is ready, so the first search can use every Worker.
    const generation = this.generation;
    void this.pool[0]?.warm().then(() => {
      if (generation === this.generation) for (const worker of this.pool.slice(1, count)) void worker.warm();
    });
  }
  /** The idlest Worker, preferring one that has already compiled the release. */
  private idlest(pool = this.pool) {
    return [...pool].sort((a, b) => a.load - b.load || Number(b.started) - Number(a.started))[0]!;
  }
  private queue: Promise<unknown> = Promise.resolve();
  private queueDepth = 0;
  private readonly queuedSearches = new Map<(reason: "budget" | "cancelled") => void, boolean>();
  private readonly activeStops = new Set<(reason: StopReason) => void>();
  private generation = 0;
  private completed: { key: string; response: EngineResponse } | null = null;
  private cpCalibration: { key: string; response: EngineResponse } | null = null;
  get searchQueued() { return [...this.queuedSearches.values()].some(Boolean); }
  private responseKey(request: EngineRequest): string | null {
    if (request.k > 5 || request.members.length > 256 || request.snaps.length > 256 || requestSongs(request).length > 4
      || request.shard || request.noFloor || request.seedOnly || request.seedVariant || request.seeded || request.rewardPhase || request.certifyRewardRanks
      || request.resolveRewardPlan || request.floors || request.rewardIncumbent || request.cutoff || request.rewardCutoff !== undefined || request.completed?.length) return null;
    const { timeLimitMs: _time, deadline: _deadline, requestId: _id, contextKey: _context, ...input } = request;
    return JSON.stringify([ENGINE_MODEL_VERSION, input]);
  }

  run(request: EngineRequest, progress?: Pending["progress"], snapshot?: Pending["snapshot"], onFinalResult?: FinalResultHandler): Promise<EngineResponse> {
    const { goal } = request;
    if (goal.kind === "plan" && goal.boostPlan) {
      const boostPlan = structuredClone(goal.boostPlan);
      const { measure, itemsKnown } = boostPlan;
      const budget = { boostBudget: goal.boostBudget, boostsPerLive: goal.boostsPerLive };
      const levels: RewardRankingPlan["levels"] = [[{ metric: measure, weight: 1 }]];
      if (itemsKnown) levels.push([{ metric: measure === "points" ? "items" : "points", weight: 1 }]);
      const rewardPlan: RewardRankingPlan = { unit: 1, levels, tieBreak: "score" };
      const normal: EngineRequest & { goal: Extract<EngineRequest["goal"], { kind: "event" }> } = {
        ...request,
        contextKey: request.contextKey ?? JSON.stringify([this.dataIdentity, request]),
        goal: {
          kind: "event", route: "live", eventId: goal.eventId, songs: goal.normalSongs,
          consumption: budget.boostsPerLive, play: goal.play, measure, rewardPlan,
        },
      };
      if (boostPlan.trial) return this.compareBoostPlans({ ...request, goal }, normal, boostPlan, progress, snapshot, onFinalResult);
      const settle = (response: EngineResponse) => {
        const settled = settleNormalResourcePlan(budget, boostPlan, response);
        if (settled.plan) settled.plan.boostGoals = { normal: normal.goal };
        return settled;
      };
      return this.run(
        normal,
        progress,
        snapshot && (value => snapshot?.({ ...value, response: settle(value.response) })),
        onFinalResult && (value => onFinalResult?.({ ...value, response: settle(value.response) })),
      ).then(settle);
    }
    const started = clock();
    const deadline = deadlineOf(request);
    request = submittedRequest(request);
    if (snapshot) {
      const publish = snapshot;
      snapshot = value => publish({ ...value, response: publicPositions(value.response, request) });
    }
    if (onFinalResult) {
      const publishFinal = onFinalResult;
      onFinalResult = value => publishFinal({ ...value, response: publicPositions(value.response, request) });
    }
    const generation = this.generation;
    const task = { ...request, timeLimitMs: null, deadline, requestId: request.requestId ?? crypto.randomUUID(), contextKey: request.contextKey ?? JSON.stringify([this.dataIdentity, request]) };
    let stoppedBeforeStart: EngineResponse | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const blocked = this.queueDepth > 0;
    let stopWaiting!: (reason: "budget" | "cancelled") => void;
    const leaveQueue = () => {
      clearTimeout(timer);
      if (this.queuedSearches.delete(stopWaiting) && blocked) this.changed();
    };
    const waiting = new Promise<EngineResponse>(resolve => {
      stopWaiting = reason => {
        leaveQueue();
        const response = { ...initialSearchResponse(task), stopReason: reason, elapsedMs: clock() - started };
        stoppedBeforeStart = response;
        resolve(response);
        snapshot?.({ requestId: task.requestId, contextKey: task.contextKey, response, stopReason: reason,
          coverage: { completed: response.results.filter(result => result.proven || result.exclusion).length, total: response.results.length } });
      };
    });
    this.queuedSearches.set(stopWaiting, blocked);
    if (blocked) this.changed();
    if (Number.isFinite(task.deadline)) timer = setTimeout(() => stopWaiting("budget"), remaining(task.deadline));
    const queued = this.queueWork(() => {
      leaveQueue();
      if (stoppedBeforeStart) return stoppedBeforeStart;
      if (generation !== this.generation) return { ...initialSearchResponse(task), stopReason: "cancelled" as const };
      const key = onFinalResult ? null : this.responseKey(task);
      if (key !== null && key === this.completed?.key && remaining(task.deadline) > 0) {
        const response = structuredClone(this.completed.response);
        response.elapsedMs = clock() - started;
        response.timing = { initializationMs: 0, networkMs: 0, computationMs: 0, wallMs: response.elapsedMs };
        progress?.(response.results.length, response.results.length);
        snapshot?.({ requestId: task.requestId, contextKey: task.contextKey, response, stopReason: "complete",
          coverage: { completed: response.results.length, total: response.results.length } });
        return response;
      }
      return this.execute(task, started, progress, snapshot, onFinalResult, key);
    });
    return Promise.race([queued, waiting]).then(response => publicPositions(response, request));
  }

  private async compareBoostPlans(
    request: EngineRequest & { goal: Extract<EngineRequest["goal"], { kind: "plan" }> },
    normal: EngineRequest & { goal: Extract<EngineRequest["goal"], { kind: "event" }> },
    boostPlan: NonNullable<Extract<EngineRequest["goal"], { kind: "plan" }>["boostPlan"]>,
    progress?: Pending["progress"],
    snapshot?: Pending["snapshot"],
    onFinalResult?: FinalResultHandler,
  ): Promise<EngineResponse> {
    const { goal } = request;
    const trial = boostPlan.trial!;
    const { minimumRank } = trial;
    const { measure } = boostPlan;
    const budget = { boostBudget: goal.boostBudget, boostsPerLive: goal.boostsPerLive };
    const started = clock();
    const deadline = deadlineOf(request);
    const generation = this.generation;
    const affordable = budget.boostBudget >= trial.boostCost;
    const requestId = request.requestId ?? crypto.randomUUID();
    const contextKey = normal.contextKey!;
    const identity = { requestId, contextKey };
    const total = goal.normalSongs.length + Number(affordable);
    const trialInput: (EngineRequest & { goal: Extract<EngineRequest["goal"], { kind: "event" }> }) | null = affordable ? {
      ...request, ...identity, deadline, seeds: undefined, completed: undefined,
      songRules: { ...ORIGINAL_SONG_RULES, musicType: trial.musicType },
      goal: {
        kind: "event", route: "trial", trialSettlement: true, eventId: goal.eventId,
        songs: [trial.song], consumption: trial.boostCost, measure, play: goal.play,
        rewardPlan: {
          unit: 1, tieBreak: "score",
          ...(minimumRank === undefined ? {} : { minimumRank }),
          levels: [[{ metric: measure, weight: 1 }], [{ metric: measure === "points" ? "items" : "points", weight: 1 }]],
        },
      },
    } : null;
    let ordinaryResult = emptyResponse(normal);
    let trialResult: EngineResponse | undefined;
    const coveredHit = () => {
      const hit = trialResult?.overall[0];
      const ranks = Object.entries(hit?.score?.ranks ?? {});
      if (hit?.event?.rewardValues && ranks.reduce((count, [, orders]) => count + orders, 0) === 120 &&
          (minimumRank === undefined || ranks.every(([rank, orders]) => orders === 0 || Number(rank) >= minimumRank)))
        return hit;
    };
    const trialProven = () => !affordable || trialResult?.stopReason === "complete" &&
      (!trialResult.overall.length || coveredHit() !== undefined);

    const publish = (stopReason?: StopReason): EngineResponse => {
      const settled = settleNormalResourcePlan(budget, boostPlan, ordinaryResult);
      const choices = trialResourceAllocations(budget, boostPlan, settled.plan?.normal ?? undefined, coveredHit());
      const proven = trialProven();
      const plan = settled.plan ?? (choices.trial ? {
        normal: null, challenge: null, normalLives: 0, challengeLives: 0,
        challengePointsEarned: 0, leftoverChallengePoints: 0, eventPoints: 0,
        eventItems: boostPlan.itemsKnown ? 0 : null, leftoverBoosts: budget.boostBudget, perBoost: 0,
      } : undefined);
      const response: EngineResponse = {
        ...settled, stopReason, elapsedMs: clock() - started,
        ...(plan ? { plan: { ...plan, boostGoals: { normal: normal.goal, trial: trialInput?.goal },
          trialAlternatives: { ...choices, proven } } } : {}),
        ...(trialResult?.error ? { error: trialResult.error } : {}),
      };
      const completed = ordinaryResult.results.filter(result => result.proven || result.exclusion !== undefined ||
        result.excludedBelow !== undefined).length + Number(affordable && proven);
      snapshot?.({ ...identity, response, stopReason, coverage: { completed, total } });
      return response;
    };
    const interrupt = (response: EngineResponse) =>
      response.stopReason === "cancelled" || response.stopReason === "error" ? response.stopReason : undefined;

    ordinaryResult = await this.run(
      { ...normal, ...identity, deadline },
      done => progress?.(done, total),
      value => { ordinaryResult = value.response; publish(interrupt(value.response)); },
    );
    const earlyStop = interrupt(ordinaryResult);
    if (earlyStop) return publish(earlyStop);
    if (generation !== this.generation) return publish("cancelled");
    if (trialInput && remaining(deadline) > 0) {
      try {
        trialResult = await this.run(
          trialInput,
          done => progress?.(goal.normalSongs.length + done, total),
          value => { trialResult = value.response; publish(interrupt(value.response)); },
        );
      } catch (error) {
        if (trialResult?.error) return publish("error");
        throw error;
      }
    }
    const finalReason = trialResult && interrupt(trialResult) ||
      (generation !== this.generation ? "cancelled"
        : ordinaryResult.stopReason === "complete" && trialProven() ? "complete" : "budget");
    const response = publish(finalReason);
    onFinalResult?.({ ...identity, response });
    return response;
  }

  /** Independent complete scenarios share the existing Worker pool and the normal request pipeline. */
  runBatch(requests: readonly EngineRequest[], onResult?: (index: number, response: EngineResponse) => void, options?: {
    prepare?: (index: number, request: EngineRequest) => EngineRequest;
    snapshot?: (index: number, snapshot: EngineSnapshot) => void;
  }): Promise<EngineResponse[]> {
    if (!requests.length) return Promise.resolve([]);
    const started = clock();
    const generation = this.generation;
    const tasks = requests.map(input => {
      const deadline = deadlineOf(input);
      const request = submittedRequest(input);
      return { ...request, timeLimitMs: null, deadline,
        requestId: request.requestId ?? crypto.randomUUID(), contextKey: request.contextKey ?? JSON.stringify([this.dataIdentity, request]) };
    });
    return this.enqueue(async () => {
      const responses: EngineResponse[] = new Array(tasks.length);
      let next = 0;
      let failed = false;
      let failure: unknown;
      const consume = async (worker: EngineWorker) => {
        try {
          while (!failed && generation === this.generation && next < tasks.length) {
            const index = next++;
            const task = tasks[index]!;
            const request = options?.prepare?.(index, task) ?? task;
            const snapshot = options?.snapshot ? (value: EngineSnapshot) =>
              options.snapshot!(index, { ...value, response: publicPositions(value.response, request) }) : undefined;
            const response = publicPositions(await this.execute(request, started, undefined, snapshot, undefined, null, [worker]), request);
            responses[index] = response;
            onResult?.(index, response);
            if (generation !== this.generation) throw new DOMException("Cancelled", "AbortError");
          }
        } catch (error) {
          if (!failed) {
            failed = true;
            failure = error;
            for (const stop of this.activeStops) stop("cancelled");
            this.downloads.cancel();
          }
          throw error;
        }
      };
      await Promise.allSettled(this.pool.slice(0, Math.min(tasks.length, this.pool.length)).map(consume));
      if (failed) throw failure;
      if (generation !== this.generation) throw new DOMException("Cancelled", "AbortError");
      return responses;
    });
  }

  private async execute(request: EngineRequest, started: number, progress?: Pending["progress"], snapshot?: Pending["snapshot"], onFinalResult?: FinalResultHandler, responseKey: string | null = null, pool = this.pool): Promise<EngineResponse> {
    const justWindow = request.goal.kind === "gekiso" ? request.goal.justWindow?.minimumMs ?? request.goal.minJustWindowMs
      : request.goal.kind === "event" ? request.goal.gekiso?.justWindow?.minimumMs ?? request.goal.gekiso?.minJustWindowMs : undefined;
    const sharedSteadyWindow = request.goal.kind === "gekiso" && request.goal.arena?.mode === "shared"
      && request.goal.arena.objective !== "sections" && !request.goal.justWindow;
    if (justWindow && justWindow > 0 && !sharedSteadyWindow) request = { ...request, noFloor: true };
    const sectionSearch = request.goal.kind === "gekiso" && request.goal.arena?.objective === "sections";
    const idlest = () => this.idlest(pool);
    const before = pool.map(worker => worker.timing());
    let latest = initialSearchResponse(request);
    let stopped = false;
    let lastShown = -Infinity;
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const joint = request.aggregation === "mean" || request.goal.kind === "gekiso" && request.goal.arena?.mode === "shared";
    const canPartition = !onFinalResult && request.members.length >= PARALLEL_MIN_MEMBERS;
    const partitioned = canPartition && canPartitionEvent(request);
    const snapshotInterval = partitioned ? 250 : joint ? Math.min(1000, Math.max(100, requestChartSongs(request).length * 20)) : 100;
    let cpChallenge: EngineHit | undefined;
    let cpChallengeAlternatives: EngineHit[] | undefined;
    const showLatest = () => {
      clearTimeout(publishTimer);
      publishTimer = undefined;
      if (stopped) return;
      lastShown = clock();
      snapshot?.({ requestId: request.requestId!, contextKey: request.contextKey!, response: latest, stopReason: latest.stopReason,
        coverage: { completed: latest.results.filter(result => result.proven || result.exclusion).length, total: latest.results.length } });
    };
    const publish = (response: EngineResponse, force = false) => {
      if (stopped) return;
      if (response.cpChallenge) cpChallenge = response.cpChallenge;
      if (cpChallenge) response.cpChallenge = cpChallenge;
      if (response.cpChallengeAlternatives) cpChallengeAlternatives = response.cpChallengeAlternatives;
      if (cpChallengeAlternatives) response.cpChallengeAlternatives = cpChallengeAlternatives;
      const hadCandidate = latest.overall.length > 0;
      response.results = response.results.map(result => {
        const previous = latest.results.find(part => part.song?.songId === result.song?.songId && part.song?.difficulty === result.song?.difficulty);
        if (!previous || result.proven || result.exclusion) return result;
        if (previous.proven || previous.exclusion) return previous;
        let hits = [...result.hits, ...previous.hits];
        if (sectionSearch) {
          hits = hits.filter(hit => !hit.sectionReference);
          if (!hits.length) {
            // The first native reference hit leads its snapshot. Its key only marks the search phase.
            result.hits = result.hits.length ? result.hits : previous.hits;
            return result;
          }
        }
        const seen = new Set<string>();
        result.hits = hits.sort(compareHits).filter(hit => {
          const key = memberSet(hit);
          if (seen.has(key)) return false;
          seen.add(key); return true;
        }).slice(0, request.k);
        return result;
      });
      response.overall = response.results.flatMap(result => result.hits).sort(compareHits).slice(0, request.k);
      latest = response;
      latest.timing = pool.reduce((total, worker, index) => {
        const timing = worker.timing();
        for (const field of ["initializationMs", "networkMs", "computationMs"] as const) total[field] += timing[field] - before[index]![field];
        return total;
      }, { initializationMs: 0, networkMs: 0, computationMs: 0, wallMs: clock() - started });
      latest.elapsedMs = clock() - started;
      if (!force && (hadCandidate || !latest.overall.length) && clock() - lastShown < snapshotInterval) {
        if (snapshot && publishTimer === undefined) publishTimer = setTimeout(showLatest, snapshotInterval - (clock() - lastShown));
        return;
      }
      if (force && responseKey !== null && latest.results.length <= 4 && latest.stopReason === "complete" && !latest.error && completeResponse(latest)) {
        this.completed = { key: responseKey, response: structuredClone(latest) };
      }
      showLatest();
    };
    let wakeWork: (() => void) | undefined;
    let partitionProgress: (() => EngineResponse) | undefined;
    let stop!: (reason: StopReason) => void;
    const interrupted = new Promise<EngineResponse>(resolve => {
      stop = reason => {
        if (stopped) return;
        publish({ ...(partitionProgress?.() ?? latest), error: latest.error, stopReason: reason }, true);
        stopped = true;
        wakeWork?.();
        if (pool === this.pool) this.downloads.cancel();
        for (const worker of pool) {
          if (reason === "error" || !sectionSearch || !worker.pauseSectionSearch()) worker.cancel();
        }
        resolve(latest);
      };
    });
    this.activeStops.add(stop);
    const deadline = request.deadline!;
    const scoreReplyDeadline = deadline + SCORE_REPLY_GRACE_MS;
    let scoreWorker: EngineWorker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (Number.isFinite(deadline)) timer = setTimeout(() => {
      // A cumulative score can finish in WASM while its final message is still in transit.
      const replyTime = remaining(scoreReplyDeadline);
      if (scoreWorker?.currentPhase === "computationMs" && replyTime > 0)
        timer = setTimeout(() => stop("budget"), replyTime);
      else stop("budget");
    }, remaining(deadline));
    const accept = (value: EngineSnapshot) => {
      if (!stopped && value.requestId === request.requestId && value.contextKey === request.contextKey) publish(value.response);
    };
    const work = async (): Promise<EngineResponse> => {
      if (!remaining(deadline)) { stop("budget"); return latest; }
      if (completeResponse(latest)) return latest;
      if (request.trialObjective) {
        const result = await idlest().send<EngineResponse>({ type: "run", id: 0, request }, progress, accept);
        publish(result, true);
        return latest;
      }
      if (request.goal.kind === "event" && request.goal.rewardPlan?.autoCp) {
        // The native calibration discards ordinary search seeds and completed rows. This client owns a fixed release.
        const { deadline: _deadline, timeLimitMs: _time, requestId: _id, contextKey: _context,
          seeds: _seeds, completed: _completed, ...input } = request;
        const key = JSON.stringify(input);
        const cached = this.cpCalibration?.key === key ? this.cpCalibration.response : null;
        const calibration = { ...request, resolveRewardPlan: true };
        const plan = request.goal.rewardPlan;
        const auto = plan.autoCp!;
        const count = request.songRules ? 1 : Math.min(pool.length, 3, auto.songs.length);
        const emptyCalibration = (part: EngineResponse) => part.stopReason === "complete"
          && part.results.length > 0 && part.results.every(row => (row.proven || row.canonicalComplete) && !row.hits.length);
        const calibrate = async () => {
          if (count <= 1) return idlest().send<EngineResponse>({ type: "run", id: 0, request: calibration });
          const goal = request.goal as Extract<EngineRequest["goal"], { kind: "event" }>;
          const parts = await Promise.all(pool.slice(0, count).map((worker, index) =>
            worker.send<EngineResponse>({ type: "run", id: 0, request: {
              ...calibration, goal: { ...goal, rewardPlan: { ...plan, autoCp: {
                ...auto, songs: auto.songs.filter((_, song) => song % count === index),
              } } },
            } }),
          ));
          const incomplete = parts.find(part => !part.resolvedRewardPlan && !emptyCalibration(part));
          if (incomplete) return incomplete;
          const proven = parts.filter(part => part.cpChallenge);
          proven.sort((a, b) => compareHits(a.cpChallenge!, b.cpChallenge!));
          const best = proven[0];
          return best ? { ...best,
            cpChallengeAlternatives: proven.flatMap(part => part.cpChallengeAlternatives ?? [part.cpChallenge!]),
          } : parts[0]!;
        };
        const resolved = cached ? structuredClone(cached) : await calibrate();
        if (stopped) return latest;
        if (!resolved.resolvedRewardPlan) {
          if (emptyCalibration(resolved)) return { ...resolved, overall: [],
            results: requestSongs(request).map(song => ({ ...pendingSong(song), proven: true, bound: null })), stopReason: "complete" };
          return { ...latest, stopReason: resolved.stopReason ?? "budget" };
        }
        cpChallenge = resolved.cpChallenge;
        if (!cached && cpChallenge) this.cpCalibration = { key, response: structuredClone(resolved) };
        if (cpChallenge) publish({ ...latest, cpChallenge, cpChallengeAlternatives: resolved.cpChallengeAlternatives }, true);
        request = { ...request, goal: { ...request.goal, rewardPlan: resolved.resolvedRewardPlan } };
      }
      const songs = requestSongs(request);
      const trackRank = !!progress && request.goal.kind === "event" && request.goal.route !== "skip"
        && !request.goal.gekiso && request.goal.rewardPlan?.minimumRank !== undefined;
      const rankUnit = request.aggregation === "mean" ? "joint" : "charts";
      let checkedTotal: number | undefined, lastRankProgress = -Infinity;
      const reportRankProof = (rows = latest.results) => {
        lastRankProgress = clock();
        progress?.(rows.filter(row => row.proven).length, songs.length, { unit: rankUnit, checkedTeams: checkedTotal });
      };
      const rankChecksForCall = (): Pending["checkedTeams"] => {
        if (!trackRank) return undefined;
        const checkedByChart = new Map<string, number>();
        return (song, count) => {
          if (stopped) return;
          const key = song === null ? "" : chartKey(song);
          const previous = checkedByChart.get(key) ?? 0;
          if (count <= previous) return;
          checkedByChart.set(key, count);
          checkedTotal = (checkedTotal ?? 0) + count - previous;
          if (clock() - lastRankProgress >= 250) reportRankProof();
        };
      };
      const separateEvent = canPartition && canPartitionEvent(request) ? request : null;
      const sharedEvent = canPartition && request.goal.kind === "event" && canUseSharedEventRosters(this.data, request)
        ? { ...request, goal: request.goal } : null;
      if (separateEvent || sharedEvent) {
        let partitionFailure: { error: unknown } | undefined;
        const finished = () => stopped || !!partitionFailure || !remaining(deadline);
        const workers = [...pool].sort((a, b) => Number(b.started) - Number(a.started));
        let sharedCharts: Promise<EngineChart[]> | undefined;
        const pending: { chart: string | null; run: (worker?: EngineWorker) => Promise<void> }[] = [];
        const dispatch = () => {
          if (finished()) {
            for (const job of pending.splice(0)) void job.run();
            return;
          }
          while (pending.length && workers.length) {
            let nextJob = 0;
            let nextWorker = 0;
            if (sharedEvent) {
              for (const [index, job] of pending.entries()) {
                if (job.chart === null) continue;
                const key = job.chart;
                const cached = workers.findIndex(worker => worker.hasChart(key));
                if (cached < 0) continue;
                nextJob = index;
                nextWorker = cached;
                break;
              }
            }
            const [worker] = workers.splice(nextWorker, 1);
            const [job] = pending.splice(nextJob, 1);
            void job!.run(worker!).finally(() => {
              workers.push(worker!);
              dispatch();
            });
          }
        };
        wakeWork = dispatch;
        const runBatch: PartitionBatch = async (jobs, onResult, onProgress, options) => {
          const active = () => !stopped && !partitionFailure && !options?.stopped?.();
          const batch = jobs.map((job, index) => new Promise<void>((resolve, reject) => {
            const charts = sharedEvent ? requestChartSongs(job) : [];
            pending.push({ chart: charts.length === 1 && charts[0] ? chartKey(charts[0]) : null,
              run: async worker => {
                try {
                  const budgetDeadline = options?.budgetMs === undefined ? Infinity : clock() + options.budgetMs;
                  const jobDeadline = Math.min(deadline, job.deadline ?? Infinity, budgetDeadline);
                  if (worker && active() && remaining(jobDeadline)) {
                    const loadedCharts = sharedEvent && job.aggregation === "mean"
                      ? await (sharedCharts ??= worker.preload(sharedEvent.goal.songs)) : undefined;
                    if (active() && remaining(jobDeadline)) {
                      const input = { ...job, deadline: jobDeadline };
                      const response = await worker.send<EngineResponse>({ type: "run", id: 0, request: input, loadedCharts }, undefined,
                        value => { if (active()) onProgress(value.response); }, undefined, undefined, rankChecksForCall());
                      if (active()) onResult(index, response);
                    }
                  }
                  resolve();
                } catch (error) {
                  partitionFailure ??= { error };
                  reject(error);
                }
              },
            });
          }));
          dispatch();
          await Promise.all(batch);
        };
        if (sharedEvent) {
          const result = await proveSharedEvent(this.data, sharedEvent, runBatch, publish, finished, pool.length);
          if (stopped) return latest;
          if (partitionFailure) throw partitionFailure.error;
          if (result) return result;
        } else if (separateEvent) {
          const goal = separateEvent.goal;
          if (trackRank) reportRankProof();
          if (goal.songs.length === 1) {
            const result = await partitionEvent(separateEvent, runBatch, publish, finished);
            if (trackRank && !stopped) reportRankProof(result.results);
            return result;
          }

          const parts = [...latest.results];
          const unknown = new Set(latest.unknownCards);
          const response = (): EngineResponse => ({ ...latest, results: [...parts], overall: [], unknownCards: [...unknown] });
          partitionProgress = response;
          let done = parts.filter(part => part.proven).length;
          const firstPassWaves = Math.ceil((goal.songs.length - done) / pool.length);
          // FIFO gives each chart its first pass before refinement. Reserve one wave for that refinement.
          const firstPassBudgetMs = Number.isFinite(deadline) && firstPassWaves > 1 ? remaining(deadline) / (firstPassWaves + 1) : undefined;
          await Promise.all(goal.songs.map(async (song, index) => {
            if (parts[index]!.proven) return;
            const part: EngineRequest = { ...separateEvent, goal: { ...goal, songs: [song] }, completed: undefined, seeds: undefined };
            const update = (value: EngineResponse, final = false) => {
              if (stopped) return;
              parts[index] = value.results[0]!;
              for (const key of value.unknownCards) unknown.add(key);
              if (final || clock() - lastShown >= snapshotInterval) publish(response(), final);
            };
            const result = await partitionEvent(part, runBatch, update, finished, firstPassBudgetMs);
            if (!stopped && !partitionFailure) {
              update(result, true);
              if (trackRank) reportRankProof(parts);
              else progress?.(++done, goal.songs.length);
            }
          }));
          return response();
        }
      }
      if (request.goal.kind === "gekiso" && request.goal.arena?.objective === "sections") {
        const goal = request.goal;
        const runSections = async (worker: EngineWorker, songs: SongRef[], update: (response: EngineResponse, final: boolean) => void) => {
          const part = { ...request, goal: { ...goal, songs } };
          const loadedCharts = await worker.preload(songs);
          while (!stopped && remaining(deadline) > 0) {
            const time = remaining(deadline);
            const budget = Number.isFinite(time) ? Math.max(1, time - Math.min(100, time / 10)) : Infinity;
            const slice = worker.supportsFloor ? budget : Math.min(budget, 2500);
            const result = await worker.send<EngineResponse>({ type: "run", id: 0, loadedCharts, request: part }, undefined, value => {
              if (!stopped && value.requestId === request.requestId && value.contextKey === request.contextKey) update(value.response, false);
            }, slice);
            if (stopped) return;
            const final = slice === budget || result.stopReason !== "budget" || completeResponse(result);
            update(final ? result : { ...result, stopReason: undefined }, final);
            if (final) return;
          }
        };
        if (goal.arena?.mode === "individual" && request.aggregation !== "mean"
          && goal.songs.length > 1 && pool.length > 1 && !onFinalResult) {
          // Keep the chart-to-worker mapping stable across budget slices so each
          // worker can resume its current chart and reuse its finished proofs.
          const songsByKey = new Map(goal.songs.map(song => [chartKey(song), song]));
          const uniqueSongs = [...songsByKey.values()];
          const count = Math.min(pool.length, uniqueSongs.length);
          const parts = new Map(latest.results.map(part => [chartKey(part.song!), part]));
          const unknown = new Set(latest.unknownCards);
          const update = (response: EngineResponse) => {
            if (stopped) return;
            for (const part of response.results) {
              if (!part.song) continue;
              const key = chartKey(part.song);
              if (!parts.get(key)?.proven) parts.set(key, part);
            }
            for (const key of response.unknownCards) unknown.add(key);
            const results = goal.songs.map(song => parts.get(chartKey(song))!);
            publish({ ...latest, results, unknownCards: [...unknown] });
            progress?.(results.filter(part => part.proven).length, results.length);
          };
          await Promise.all(pool.slice(0, count).map(async (worker, index) => {
            const songs = uniqueSongs.filter((_, position) => position % count === index);
            await runSections(worker, songs, update);
          }));
          return latest;
        }
        await runSections(pool[0]!, goal.songs, publish);
        return latest;
      }
      if ((request.aggregation === "mean" && (request.goal.kind === "score" || request.goal.kind === "event" || request.goal.kind === "gekiso")) || (request.goal.kind === "gekiso" && request.goal.arena?.mode === "shared")) {
        const goal = request.goal;
        const scoreLockedCharts = async (scoped: EngineRequest, chartGoal: Extract<EngineRequest["goal"], { kind: "gekiso" }>, loadedCharts: EngineChart[], scorers = pool) => {
          const count = Math.min(scorers.length, Math.floor(chartGoal.songs.length / 2));
          const parts = await Promise.allSettled(scorers.slice(0, count).map((worker, index) => worker.send<EngineResponse>({
            type: "run", id: 0, loadedCharts,
            request: { ...scoped, goal: { ...chartGoal, songs: chartGoal.songs.filter((_, position) => position % count === index) } },
          })));
          if (stopped) return undefined;
          const complete = parts.flatMap(part => part.status === "fulfilled" ? [part.value] : []);
          return complete.length === count ? mergeLockedGekiso(chartGoal.songs, complete, clock() - started) : undefined;
        };
        if (goal.kind === "gekiso" && goal.criterion === "mean" && goal.songs.length >= 8 && request.k === 1
            && !onFinalResult && !request.shard && !request.seedOnly && !request.seeded && !request.seeds?.length
            && !request.completed?.length && !justWindow && request.constraints.leader !== null && pool.length > 1) {
          const slots = new Set(request.constraints.bindings.map(([member]) => member));
          const roster = new Set([request.constraints.leader, ...request.constraints.requiredMembers, ...slots]);
          if (slots.size === 5 && roster.size === 5) {
            const loadedCharts = await pool[0]!.preload(goal.songs);
            if (stopped) return latest;
            const locked = await scoreLockedCharts(request, goal, loadedCharts);
            if (stopped) return latest;
            if (locked) {
              progress?.(goal.songs.length, goal.songs.length, { unit: "charts" });
              publish(locked, true);
              return locked;
            }
          }
        }
        const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
        const sharedArena = goal.kind === "gekiso" && goal.arena?.mode === "shared";
        const compactArena = sharedArena && goal.songs.length <= 32;
        const largePartialArena = sharedArena && !compactArena && goal.criterion === "mean" && !!goal.justWindow
          && goal.seeds === 0 && goal.accuracy.great === 0 && !goal.accuracy.missEvery && request.k === 1;
        const maximum = request.constraints.leader !== null || largePartialArena
          ? 1
          : Math.min(pool.length, memory <= 4 ? compactArena ? 2 : 1 : goal.kind === "gekiso" ? 6 : 2);
        const singleSongSeed = goal.kind === "gekiso" && !request.noFloor && maximum > 1 && request.k === 1
          && goal.songs.length >= 8 && goal.seeds === 0 && goal.accuracy.great === 0 && !goal.accuracy.missEvery
          && !goal.justWindow && (goal.minComboBonus ?? 1) <= 1
          && goal.songs.every(song => requestMissions(this.data, request, song).every(type => type === 3));
        const sampledLuckSeed = goal.kind === "gekiso" && goal.arena?.mode === "shared" && goal.seeds >= 8 && !goal.justWindow && !goal.opponents
          && memory > 4 && maximum >= 4 && goal.songs.length >= 48 && !Number.isFinite(deadline)
          && !!snapshot && !onFinalResult && !request.floors
          && goal.songs.every(song => requestMissions(this.data, request, song).every(type => type === 2));
        const powerSeed = goal.kind === "gekiso" && goal.criterion === "mean" && goal.songs.length >= 8 && pool.length > 1
          && request.k === 1 && !request.noFloor && !request.seedOnly && !request.seeded && !request.shard
          && !request.seeds?.length && !request.completed?.length && !justWindow
          && (!goal.seeds || sampledLuckSeed) && !goal.accuracy.great && !goal.accuracy.missEvery
          && (goal.minComboBonus ?? 1) <= 1 && request.constraints.minBonusPercent == null;
        const overlapSeed = powerSeed && !singleSongSeed && memory > 4 && maximum >= 4 && goal.songs.length >= 48;
        const concurrentSeed = overlapSeed && remaining(deadline) >= 1800;
        const count = maximum;
        const workers = pool.slice(0, count);
        const seedWorkers = !concurrentSeed ? [] : sampledLuckSeed ? workers.slice(0, -1) : workers.slice(-2);
        if (maximum > 1) for (const worker of pool.slice(0, maximum)) void worker.warm().catch(() => {});
        const loadedCharts = await workers[0]!.preload(request.goal.songs);
        if (stopped) return latest;
        let sharedSeed: EngineHit | undefined;
        let sharedUnknown: string[] = [];
        const scorePowerSeed = async (scorers: EngineWorker[], alive: () => boolean, scoutDeadline = deadline) => {
          if (goal.kind !== "gekiso") return;
          const warm = await scorers[0]!.send<EngineResponse>({ type: "run", id: 0, loadedCharts,
            request: { ...request, deadline: scoutDeadline, aggregation: undefined, noFloor: true,
              members: goal.arena ? request.members.filter(member => this.data.members[member.cardId]?.bandId === goal.arena!.bandId) : request.members,
              goal: { kind: "power", song: goal.songs[0]!, challengeEventId: null } } },
            undefined, undefined, sampledLuckSeed ? 750 : 80);
          if (stopped || !alive()) return;
          const team = warm.overall[0];
          if (!sampledLuckSeed) sharedUnknown = warm.unknownCards;
          if (warm.error || team?.members.length !== 5 || team.snaps.length !== 5) return;
          if (sampledLuckSeed && (!request.constraints.requiredMembers.every(member => team.members.includes(member))
            || !request.constraints.bindings.every(([member, snap]) => team.snaps[team.members.indexOf(member)] === snap))) return;
          const roster = { ...request.constraints, leader: team.members[0]!, requiredMembers: team.members };
          let snaps = team.snaps;
          if (sampledLuckSeed && !roster.noSnaps && request.snaps.length && roster.bindings.length < 5) {
            const sample = await scorers[0]!.send<EngineResponse>({ type: "run", id: 0, loadedCharts,
              request: { ...request, deadline: scoutDeadline, noFloor: true, constraints: roster,
                goal: { ...goal, songs: goal.songs.slice(0, 2) } } }, undefined, undefined, 4_000).catch(() => null);
            if (stopped || !alive()) return;
            const hit = sample?.overall[0];
            if (!sample?.error && hit?.members[0] === roster.leader && hit.members.length === 5 && hit.snaps.length === 5
              && team.members.every(member => hit.members.includes(member))
              && roster.bindings.every(([member, snap]) => hit.snaps[hit.members.indexOf(member)] === snap)) {
              snaps = team.members.map(member => hit.snaps[hit.members.indexOf(member)]!);
            }
          }
          const fixed: EngineRequest = { ...request, deadline: scoutDeadline, noFloor: true, constraints: {
            ...roster, bindings: team.members.map((member, index) => [member, snaps[index]!] as [string, string | null]),
          } };
          const locked = await scoreLockedCharts(fixed, goal, loadedCharts, scorers);
          if (stopped || !alive() || !locked) return;
          sharedSeed = locked.overall[0];
          sharedUnknown = [...new Set([...sharedUnknown, ...locked.unknownCards])];
        };
        if (singleSongSeed && goal.kind === "gekiso") {
          const warm = await workers[0]!.send<EngineResponse>({ type: "run", id: 0, loadedCharts,
            request: { ...request, aggregation: undefined, seedOnly: true, seeded: undefined, shard: undefined, floors: undefined, completed: undefined, noFloor: true,
              deadline,
              goal: { ...goal, songs: [goal.songs[0]!], ...(goal.arena ? { arena: { ...goal.arena, mode: "individual" as const } } : {}) } } },
            undefined, undefined, goal.minJustWindowMs ? 800 : 80);
          if (stopped) return latest;
          sharedUnknown = warm.unknownCards;
          const team = warm.overall[0];
          if (team) {
            const evaluated = (await Promise.all(workers.map((worker, index) => worker.send<TeamEvaluation[]>({
              type: "evaluate", id: 0, loadedCharts,
              request: { songRules: request.songRules, members: request.members, snaps: request.snaps, player: request.player, unknownPolicy: request.unknownPolicy,
                team: { members: team.members, snaps: team.snaps, leader: team.members[0]! },
                songs: goal.songs.filter((_, position) => position % count === index),
                play: { great: 0, good: 0, bad: 0, miss: 0 }, challengeEventId: null, event: null,
                gekiso: { accuracy: goal.accuracy, rank: goal.rank, ranks: goal.ranks, seeds: goal.seeds, arena: goal.arena, minJustWindowMs: goal.minJustWindowMs, justWindow: goal.justWindow } },
            })))).flat();
            if (stopped) return latest;
            const bySong = new Map(evaluated.map(value => [chartKey(value.song), value]));
            const songs: EngineHit[] = goal.songs.map(song => {
              const value = bySong.get(chartKey(song))!;
              return { ...team, song, power: value.power, slotPowers: value.slotPowers, key: value.score.mean,
                score: value.score, justWindow: value.justWindow, event: null, skipScore: value.skipScore, potential: null };
            });
            const average = (value: (hit: EngineHit) => number) => songs.reduce((sum, hit) => sum + value(hit), 0) / songs.length;
            sharedSeed = evaluated.every(value => value.justWindow?.meetsTarget !== false) ? { ...team, song: null, key: average(hit => hit.score!.mean), power: average(hit => hit.power),
              slotPowers: team.slotPowers.map((_, index) => average(hit => hit.slotPowers[index]!)),
              score: { mean: average(hit => hit.score!.mean), min: average(hit => hit.score!.min), max: average(hit => hit.score!.max),
                median: average(hit => hit.score!.median), orders: [], ranks: {}, bestOrder: [], worstOrder: [] },
              event: null, skipScore: null, potential: null, aggregate: { kind: "mean", songs } } : undefined;
          }
        } else if (powerSeed && !overlapSeed) {
          await scorePowerSeed(pool, () => true);
          if (stopped) return latest;
        }
        const parts = workers.map(() => emptyResponse(request));
        const reportArenaProof = request.goal.kind === "gekiso" && request.goal.arena?.mode === "shared"
          ? () => progress?.(parts.filter(completeResponse).length, count, { unit: "shards" })
          : undefined;
        reportArenaProof?.();
        if (trackRank) reportRankProof();
        const merged = () => {
          const response = mergeShardResponses(parts, request.k, clock() - started);
          response.unknownCards = [...new Set([...sharedUnknown, ...response.unknownCards])];
          if (sharedSeed && (!response.overall[0] || compareHits(sharedSeed, response.overall[0]) < 0)) {
            response.overall = [sharedSeed];
            response.results[0]!.hits = [sharedSeed];
          }
          return response;
        };
        const publishShared = () => {
          const response = merged();
          const hit = response.overall[0];
          if (request.goal.kind === "gekiso" && request.k === 1 && hit
            && (!justWindow || hit.aggregate?.songs.length === request.goal.songs.length
              && hit.aggregate.songs.every(song => song.justWindow?.meetsTarget !== false)))
            for (const worker of workers) worker.raiseFloor(hit.key);
          publish(response);
        };
        if (sharedSeed) publishShared();
        if (stopped) return latest;
        let finishSeed: (() => void) | undefined;
        let seedReady: Promise<void> | undefined;
        if (concurrentSeed) {
          let active = true;
          let done!: () => void;
          seedReady = new Promise<void>(resolve => { done = resolve; });
          finishSeed = () => {
            if (!active) return;
            active = false;
            clearTimeout(timer);
            for (const worker of seedWorkers) if (worker.load) worker.cancel();
            done();
          };
          const scoutBudget = sampledLuckSeed ? 30_000 : Math.min(1200, remaining(deadline) / 4);
          const timer = setTimeout(finishSeed, scoutBudget + 32);
          void scorePowerSeed(seedWorkers, () => active, clock() + scoutBudget).then(() => {
            if (!stopped && active && sharedSeed) publishShared();
          }).then(finishSeed, finishSeed);
        }
        let scoutEmpty: EngineResponse | undefined;
        const proof = Promise.all(
          workers.map(async (worker, index) => {
            if (seedReady && seedWorkers.includes(worker)) await seedReady;
            if (stopped) return;
            const part = { ...request, ...(count > 1 ? { shard: { index, count } } : {}),
              ...(overlapSeed && !sampledLuckSeed && index > 0 ? { deferWarmStart: true } : {}),
              ...(sharedSeed && !sampledLuckSeed ? { seeded: true, seeds: [sharedSeed] } : {}),
              ...(sharedSeed ? { floors: { [chartKey(request.goal.kind === "gekiso" ? request.goal.songs[0]! : requestChartSongs(request)[0]!)]: sharedSeed.key } } : {}) };
            parts[index] = await worker.send<EngineResponse>(
              { type: "run", id: 0, request: part, loadedCharts },
              undefined,
              (value) => {
                if (stopped || scoutEmpty || value.requestId !== request.requestId || value.contextKey !== request.contextKey) return;
                parts[index] = value.response;
                publishShared();
                if (sampledLuckSeed && latest.overall.length) finishSeed?.();
              },
              undefined, undefined, rankChecksForCall(),
            );
            if (!stopped && !scoutEmpty) {
              publishShared();
              reportArenaProof?.();
            }
          }),
        );
        const scoutWorkers = pool.slice(count, count + 3);
        let stopScout: (() => void) | undefined;
        let scoutProof: Promise<void> | undefined;
        if (memory > 4 && snapshot && !onFinalResult && scoutWorkers.length && canScoutSharedEventSs(request)) {
          const budget = Math.min(1800, remaining(deadline) / 5);
          let scouting = true;
          const finish = () => {
            if (!scouting) return;
            scouting = false;
            clearTimeout(timer);
            for (const worker of scoutWorkers) if (worker.load) worker.cancel();
          };
          const timer = setTimeout(finish, budget);
          stopScout = finish;
          let completeFromScout!: () => void;
          scoutProof = new Promise<void>(resolve => { completeFromScout = resolve; });
          void scoutSharedEventSs(
            { ...request, deadline: clock() + budget },
            scoutWorkers.length,
            (worker, request) => scoutWorkers[worker]!.send<EngineResponse>({ type: "run", id: 0, request, loadedCharts }),
            hit => {
              const response = merged();
              if (completeResponse(response)) return;
              response.results[0]!.hits.push(hit);
              publish(response);
              finish();
            },
            response => {
              if (stopped || scoutEmpty || latest.overall.length || completeResponse(latest)) return;
              scoutEmpty = response;
              completeFromScout();
              finish();
            },
            () => stopped || !scouting,
          ).then(finish, finish);
        }
        try {
          await (scoutProof ? Promise.race([proof, scoutProof]) : proof);
        } finally {
          finishSeed?.();
          stopScout?.();
        }
        if (scoutEmpty && !stopped) {
          for (const worker of workers) if (worker.load) worker.cancel();
        }
        const result = scoutEmpty ?? merged();
        if (trackRank && !stopped) reportRankProof(result.results);
        return result;
      }
      // Plan shards keep their tuple bounds and lottery state throughout the proof.
      if (request.goal.kind === "event" && request.goal.rewardPlan && request.goal.gekiso)
        request = { ...request, noFloor: true };
      if (request.goal.kind === "event" && request.goal.gekiso && !request.rewardPhase && phasedReward(this.data, request))
        request = { ...request, rewardLexicographic: true };
      const opponents = request.goal.kind === "gekiso" && !!request.goal.opponents;
      const wholeReward = wholeSongReward(this.data, request);
      const parallelSampledReward = wholeReward
        && request.goal.kind === "event" && (request.goal.gekiso?.luckSamples ?? 0) >= 16 && request.constraints.leader === null;
      const wholeChallenge = wholeChallengeReward(request);
      const comboMean = request.goal.kind === "gekiso" && request.goal.songs.length === 1
        && request.goal.criterion === "mean" && request.goal.seeds === 0
        && requestMissions(this.data, request, request.goal.songs[0]!).every(mission => mission === 1);
      const singleWorkerCombo = comboMean && pool.filter(worker => worker.started).length <= 1 && smallComboDomain(request);
      const parallel = pool.length > 1 && (request.members.length >= PARALLEL_MIN_MEMBERS || parallelSampledReward) && request.goal.kind !== "plan" && !request.seedOnly
        && !wholeChallenge && !singleWorkerCombo
        && (!wholeReward || parallelSampledReward)
        && !(request.goal.kind === "gekiso" && request.goal.songs.length === 1 && (request.constraints.leader !== null || request.goal.opponents));
      const serialRankCharts = trackRank && request.goal.kind === "event" && request.goal.route === "live"
        && songs.length > 1 && !onFinalResult;
      if (!parallel && !serialRankCharts) {
        if (trackRank) reportRankProof();
        const worker = idlest();
        if (Number.isFinite(deadline) && request.goal.kind === "score" && request.goal.songs.length === 1 && request.goal.play?.cumulativeTiming) scoreWorker = worker;
        const replyWindow = scoreWorker ? { deadline: scoreReplyDeadline, expire: () => stop("budget") } : undefined;
        const response = await worker.send<EngineResponse>({ type: "run", id: 0, request },
          trackRank ? undefined : progress, opponents ? undefined : accept, undefined, undefined, rankChecksForCall(), replyWindow);
        if (trackRank && !stopped) reportRankProof(response.results);
        if (!stopped) onFinalResult?.({ requestId: request.requestId!, contextKey: request.contextKey!, response: structuredClone(response) });
        return response;
      }
      if (request.goal.kind === "gekiso" && !request.goal.opponents) {
        const goal = request.goal;
        const deferScores = goal.criterion === "max" && goal.seeds === 0 && request.k > 1;
        const count = request.constraints.leader ? 1 : pool.length;
        const sampledLive = ["mean", "max"].includes(goal.criterion) && goal.seeds >= 16 && request.k === 1;
        if (sampledLive && goal.criterion === "max") this.warm();
        const seedCount = goal.songs.length === 1 && goal.seeds > 1 && goal.criterion !== "mean" ? 2 : 1;
        const parts = [...latest.results];
        const completeScores = new Map<string, EngineHit>();
        const unknownCards = new Set(latest.unknownCards);
        const same = (song: SongRef) => (hit: { song: SongRef | null }) => hit.song?.songId === song.songId && hit.song?.difficulty === song.difficulty;
        const states = goal.songs.map((song, index) => {
          const part: EngineRequest = { ...request, goal: { ...goal, songs: [song] }, completed: undefined, seeds: request.seeds?.filter(same(song)) };
          const responses = Array.from({ length: count }, () => {
            const response = emptyResponse(part);
            response.results[0]!.hits = parts[index]!.hits;
            return response;
          });
          const warm = Array.from({ length: seedCount }, () => emptyResponse(part));
          const directReplay = request.k === 1 && !justWindow && (goal.accuracy.missEvery ?? 0) > 0
            && (goal.seeds > 0 || !requestMissions(this.data, request, song).includes(2));
          return { request: part, responses, warm, scoredSeeds: new Map<EngineWorker, unknown[]>(), deferred: false, directReplay,
            seeded: directReplay || request.seeded === true, seedNext: 0, seedDone: 0, next: 0, finished: 0, running: 0, done: completeResponse({ ...latest, results: [parts[index]!] }) };
        });
        const merged = (): EngineResponse => ({ ...latest, results: [...parts], overall: [], unknownCards: [...unknownCards], elapsedMs: clock() - started });
        const waiters = new Set<() => void>();
        const warming = new Map<EngineWorker, number>();
        const activeScores = new Map<EngineWorker, { index: number; floor: number }>();
        const wake = () => { for (const resolve of waiters) resolve(); waiters.clear(); };
        wakeWork = wake;
        let failed = false;
        let done = states.filter(state => state.done).length * count;
        const progressTotal = states.length * (count + Number(deferScores));
        const take = (preferred: number) => {
          const ready = (index: number) => { const state = states[index]; return state && !state.done && state.seeded && state.next < count; };
          let index = ready(preferred) ? preferred : states.findIndex((_, index) => ready(index));
          if (index >= 0) {
            const state = states[index]!;
            state.running++;
            return { index, shard: state.next++, seed: null };
          }
          index = states.findIndex(state => !state.done && !state.seeded && state.seedNext < seedCount);
          if (index < 0) return null;
          const state = states[index]!;
          state.running++;
          return { index, shard: null, seed: state.seedNext++ };
        };
        const completeHit = async (engine: EngineWorker, job: { index: number; hit: EngineHit }) => {
          const hit = job.hit;
          const key = exactTeam(hit);
          const evaluations = await engine.send<TeamEvaluation[]>({ type: "evaluate", id: 0, request: {
            songRules: request.songRules,
            members: request.members, snaps: request.snaps, player: request.player, unknownPolicy: request.unknownPolicy,
            team: { members: hit.members, snaps: hit.snaps, leader: hit.members[0]! }, songs: [hit.song!],
            play: { great: 0, good: 0, bad: 0, miss: 0 }, gekiso: { accuracy: goal.accuracy, rank: goal.rank, ranks: goal.ranks, seeds: goal.seeds, arena: goal.arena, minJustWindowMs: goal.minJustWindowMs, justWindow: goal.justWindow },
            challengeEventId: null, event: null,
          } });
          if (stopped) return;
          const evaluation = evaluations[0]!;
          if (evaluation.score.max !== hit.key || evaluation.power !== hit.power || evaluation.justWindow?.meetsTarget === false) throw new Error("engine-score-completion-mismatch");
          const value: DeferredHit = { ...hit, score: evaluation.score };
          delete value.pendingScores;
          completeScores.set(key, value);
          const state = states[job.index]!;
          for (const response of state.responses) for (const part of response.results)
            part.hits = part.hits.map(candidate => completeScores.get(exactTeam(candidate)) ?? candidate);
          parts[job.index] = mergeShardResponses(state.responses.map(scoredResponse), request.k, clock() - started).results[0]!;
          publish(merged());
        };
        const run = async (engine: EngineWorker) => {
          let preferred = -1;
          while (!stopped && !failed && remaining(deadline) > 0) {
            const job = take(preferred);
            if (!job) {
              if (states.every(state => state.done)) return;
              await new Promise<void>(resolve => waiters.add(resolve));
              continue;
            }
            preferred = job.index;
            const state = states[job.index]!;
            const current = parts[job.index]!;
            const privateHits = deferScores ? primarySeeds(state.responses.flatMap(response => response.results[0]!.hits), request.k) : current.hits;
            const key = `${current.song!.songId}:${current.song!.difficulty}`;
            const floors = privateHits.length >= request.k ? { [key]: privateHits[request.k - 1]!.key } : {};
            const part: EngineRequest = { ...state.request, seeds: privateHits, floors,
              ...(job.shard === null ? { seedOnly: true, seedVariant: seedCount === 2 ? (job.seed === 0 ? "sample" as const : "quiet" as const) : undefined }
                : { seeded: !state.directReplay, seedOnly: false, seedVariant: undefined, shard: { index: job.shard, count } }) };
            const update = (response: EngineResponse) => {
              state.deferred ||= response.results.some(part => part.hits.some(pendingScores));
              if (state.deferred) for (const part of response.results) for (const hit of part.hits)
                if (!pendingScores(hit) && hit.score) completeScores.set(exactTeam(hit), hit);
              if (state.deferred) for (const part of response.results)
                part.hits = part.hits.map(hit => completeScores.get(exactTeam(hit)) ?? hit);
              for (const key of response.unknownCards) unknownCards.add(key);
              if (job.shard === null) {
                state.warm[job.seed!] = response;
                if (comboMean && !state.seeded && response.overall.length >= request.k) {
                  state.seeded = true;
                  for (const shard of state.responses) shard.results[0]!.hits = response.results[0]?.hits ?? [];
                  wake();
                }
                if (sampledLive && !request.noFloor && engine.supportsFloor && !state.seeded && response.overall.length >= request.k) {
                  state.seeded = true;
                  wake();
                }
                if (state.seeded && state.next > 0 && !sampledLive) return;
                parts[job.index] = mergeShardResponses(state.warm.map(scoredResponse), request.k, clock() - started).results[0]!;
              } else {
                state.responses[job.shard] = response;
                parts[job.index] = mergeShardResponses(state.responses.map(scoredResponse), request.k, clock() - started).results[0]!;
              }
              if (sampledLive && state.seeded && state.next > 0) {
                const warm = state.warm.flatMap(response => response.results[0]!.hits).sort(compareHits)[0];
                if (warm) for (const response of state.responses) {
                  const row = response.results[0]!;
                  row.hits = [...row.hits, warm].sort(compareHits).slice(0, 1);
                }
                parts[job.index] = mergeShardResponses(state.responses.map(scoredResponse), request.k, clock() - started).results[0]!;
              }
              const best = parts[job.index]!.hits[0];
              if ((sampledLive || state.directReplay) && best) for (const [worker, running] of activeScores)
                if (running.index === job.index && best.key > running.floor && worker.raiseFloor(best.key)) running.floor = best.key;
              publish(merged());
            };
            if (job.shard === null) warming.set(engine, job.index);
            else activeScores.set(engine, { index: job.index, floor: Math.max(-Infinity, ...Object.values(floors)) });
            try {
              const response = await engine.send<EngineResponse>({ type: "run", id: 0, request: part, deferScores,
                scoredSeeds: [...state.scoredSeeds.values()].flat() }, undefined, value => {
                if (!stopped && value.contextKey === request.contextKey && value.requestId === request.requestId) update(value.response);
              });
              if (stopped) return;
              state.scoredSeeds.set(engine, engine.scoredSeeds);
              update(response);
              if (job.shard === null) {
                state.seedDone++;
                if (!state.seeded) {
                  const warm = mergeShardResponses(state.warm, request.k, clock() - started);
                  state.seeded = state.seedDone === seedCount || warm.overall.length >= request.k;
                  state.done = state.seeded && completeResponse(warm);
                  if (state.done) {
                    done += count;
                    state.finished = count;
                    state.responses.fill(warm);
                  } else for (const shard of state.responses) shard.results[0]!.hits = warm.results[0]?.hits ?? [];
                }
              } else {
                done++;
                state.done = ++state.finished === count;
              }
              if (state.done) for (const [worker, index] of warming)
                if (index === job.index && worker !== engine) worker.cancel();
              progress?.(done / progressTotal, 1);
            } catch (error) {
              if (!stopped && job.shard === null && state.done) continue;
              failed = true;
              throw error;
            } finally {
              activeScores.delete(engine);
              warming.delete(engine);
              state.running--;
              wake();
            }
          }
        };
        await Promise.all(pool.map(run));
        if (!stopped && deferScores) {
          for (const state of states) for (const response of state.responses) for (const part of response.results)
            part.hits = part.hits.map(hit => completeScores.get(exactTeam(hit)) ?? hit);
          const jobs = states.flatMap((state, index) => completionCandidates(state.responses.flatMap(response => response.results[0]!.hits), request.k)
            .filter(pendingScores).map(hit => ({ index, hit })));
          let next = 0;
          const finish = async (engine: EngineWorker) => {
            while (!stopped && remaining(deadline) > 0 && next < jobs.length) {
              const job = jobs[next++]!;
              await completeHit(engine, job);
            }
          };
          await Promise.all(pool.map(finish));
          if (!stopped) for (const [index, state] of states.entries()) {
            const unfinished = completionCandidates(state.responses.flatMap(response => response.results[0]!.hits), request.k).some(pendingScores);
            const rows = state.responses.map(response => ({ ...response, results: response.results.map(part => ({ ...part,
              hits: part.hits.filter(hit => !pendingScores(hit)), proven: part.proven && !unfinished,
            })) }));
            parts[index] = mergeShardResponses(rows, request.k, clock() - started).results[0]!;
            if (!unfinished) progress?.(++done / progressTotal, 1);
          }
        }
        const response = merged();
        if (!aspirationHeld(response, request.k) && !request.noFloor && remaining(deadline))
          return idlest().send<EngineResponse>({ type: "run", id: 0, request: { ...request, seeds: parts.flatMap(part => part.hits), seeded: true, noFloor: true } }, progress, accept);
        return response;
      }
      if (songs.length > 1 && songs.every((song): song is SongRef => song !== null)) {
        // Songs run whole, side by side: a Worker keeps only the current song's chart, seeds and contexts, and
        // shards that each walked the whole list would prepare every song once per shard. Each song gets an even
        // share of the time left, so every song has teams when the deadline arrives.
        const same = (song: SongRef) => (hit: { song: SongRef | null }) => hit.song?.songId === song.songId && hit.song?.difficulty === song.difficulty;
        const parts = latest.results.map(result => result);
        const unknown = new Set(latest.unknownCards);
        const merged = (): EngineResponse => ({ ...latest, results: [...parts], overall: [], unknownCards: [...unknown], elapsedMs: clock() - started });
        if (trackRank) reportRankProof(parts);
        const workers = parallel ? pool : [idlest()];
        let next = 0, done = 0;
        const runSong = async (engine: EngineWorker) => {
          while (!stopped && remaining(deadline) > 0 && next < songs.length) {
            const index = next++;
            const song = songs[index]!;
            if (parts[index]!.proven) {
              if (!trackRank) progress?.(++done / songs.length, 1);
              continue;
            }
            const share = remaining(deadline) * workers.length / (songs.length - index);
            const part: EngineRequest = {
              ...request,
              goal: { ...request.goal, songs: [song] } as EngineRequest["goal"],
              deadline: Math.min(deadline, clock() + share),
              seeds: request.seeds?.filter(same(song)),
              completed: request.completed?.filter(same(song)),
            };
            const response = await engine.send<EngineResponse>({ type: "run", id: 0, request: part }, undefined, value => {
              if (opponents) return;
              if (stopped || value.contextKey !== request.contextKey || value.requestId !== request.requestId) return;
              parts[index] = value.response.results[0] ?? parts[index]!;
              publish(merged());
            }, undefined, undefined, rankChecksForCall());
            if (stopped) return;
            parts[index] = response.results[0] ?? parts[index]!;
            for (const key of response.unknownCards) unknown.add(key);
            publish(merged());
            if (trackRank) reportRankProof(parts);
            else progress?.(++done / songs.length, 1);
          }
        };
        await Promise.all(workers.map(runSong));
        return merged();
      }
      if (request.goal.kind === "gekiso")
        return idlest().send<EngineResponse>({ type: "run", id: 0, request }, progress, accept);
      const rewardScores = new Map<EngineWorker, unknown[]>();
      if (trackRank) reportRankProof();
      const runShards = async (request: EngineRequest, publish: (response: EngineResponse) => void, stage = -1): Promise<EngineResponse> => {
        const stageProgress: Pending["progress"] = stage < 0 ? progress
          : (done, total) => progress?.((stage + done / total) / 3, 1);
        const acceptPart = (value: EngineSnapshot) => {
          if (!stopped && value.requestId === request.requestId && value.contextKey === request.contextKey) publish(value.response);
        };
        let seeds = request.seeds ?? [];
        let quickWorker: EngineWorker | null = null;
        let quickWork: Promise<EngineResponse> | null = null;
        let acceptQuick = (response: EngineResponse) => publish(response);
        let rewardBest: EngineHit | undefined;
        const observeReward = (response: EngineResponse) => {
          if (!request.rewardLexicographic) return;
          const hit = response.overall[0];
          if (hit?.score?.orders.length !== 120 || pendingScores(hit)) return;
          if (!rewardBest || compareHits(hit, rewardBest) < 0) rewardBest = hit;
        };
        if (!request.noFloor && !(parallelSampledReward && request.members.length < PARALLEL_MIN_MEMBERS) && stage <= 0) {
          quickWorker = idlest();
          let quick: EngineResponse;
          const quickResponse = (response: EngineResponse): EngineResponse => request.rewardLexicographic ? {
            ...response, stopReason: undefined,
            results: response.results.map(({ rewardPhase: _phase, ...part }) => ({ ...part, proven: false })),
          } : response;
          const message = { type: "run" as const, id: 0, request: request.rewardLexicographic
            ? { ...request, rewardPhase: { kind: "primary" as const } }
            : request };
          if (request.rewardLexicographic) {
            this.warm();
            let firstSeed!: (response: EngineResponse) => void;
            const seeded = new Promise<EngineResponse>(resolve => { firstSeed = resolve; });
            acceptQuick = response => {
              observeReward(response);
              publish(response);
              if (quickWorker!.supportsReward && response.overall.length >= request.k) firstSeed(response);
            };
            quickWork = quickWorker.send<EngineResponse>(message, stageProgress, value => {
              if (!stopped && value.requestId === request.requestId && value.contextKey === request.contextKey) acceptQuick(quickResponse(value.response));
            }, QUICK_MS).then(response => {
              rewardScores.set(quickWorker!, quickWorker!.scoredSeeds);
              const value = quickResponse(response);
              if (!stopped) acceptQuick(value);
              return value;
            });
            quick = await Promise.race([quickWork, seeded]);
          } else {
            quick = await quickWorker.send<EngineResponse>(message, trackRank ? undefined : stageProgress,
              acceptPart, QUICK_MS, undefined, rankChecksForCall());
          }
          for (const worker of pool) if (worker.scoredSeeds.length) rewardScores.set(worker, worker.scoredSeeds);
          observeReward(quick);
          publish(quick);
          if (completeResponse(quick)) return quick;
          seeds = quick.results.flatMap(result => result.hits);
        }
        const valueOf = (hit: EngineHit) => request.rewardPhase?.kind === "other" ? hit.event?.otherMean ?? 0
          : request.rewardPhase?.kind === "score" ? hit.score?.mean ?? 0 : hit.key;
        const sampledRewards = request.goal.kind === "event" && request.goal.gekiso;
        const workers = pool;
        const count = sampledRewards
          ? (request.constraints.leader ? 1 : workers.length)
          : workers.length * SHARDS_PER_WORKER;
        const responses = Array.from({ length: count }, () => emptyResponse(request));
        for (const response of responses) for (const result of response.results)
          result.hits = seeds.filter(hit => hit.song?.songId === result.song?.songId && hit.song?.difficulty === result.song?.difficulty).slice(0, request.k);
        let next = 0, done = 0;
        const merge = () => {
          if (rewardBest) for (const response of responses) for (const result of response.results)
            if (result.song?.songId === rewardBest.song?.songId && result.song?.difficulty === rewardBest.song?.difficulty)
              result.hits = [...result.hits, rewardBest].sort(compareHits).slice(0, request.k);
          return mergeShardResponses(responses, request.k, clock() - started);
        };
        const active = new Map<EngineWorker, { floor: number; retry: boolean }>();
        if (quickWork) acceptQuick = response => {
          observeReward(response);
          publish(merge());
          if (rewardBest) for (const [worker, running] of active)
            if (!running.retry && worker.raiseReward(rewardBest)) running.floor = Math.max(running.floor, rewardBest.key);
        };
        const runShard = async (engine: EngineWorker) => {
          if (engine === quickWorker && quickWork) await quickWork;
          while (!stopped && remaining(deadline) > 0 && next < count) {
            const index = next++;
            while (!stopped && remaining(deadline) > 0) {
              const current = merge();
              const floors = Object.fromEntries(current.results.filter(result => result.song && result.hits.length >= request.k).map(result => [`${result.song!.songId}:${result.song!.difficulty}`, valueOf(result.hits[request.k - 1]!)]));
              const job = { floor: Math.max(-Infinity, ...Object.values(floors)), retry: false };
              active.set(engine, job);
              let response: EngineResponse;
              try {
                const rewardPhase = request.rewardPhase && request.rewardPhase.kind !== "primary"
                  ? { ...request.rewardPhase, floor: job.floor } : request.rewardPhase;
                response = await engine.send<EngineResponse>({ type: "run", id: 0, scoredSeeds: [...rewardScores.values()].flat(), request: { ...request, rewardPhase,
                  seeded: sampledRewards || request.rewardPhase ? current.overall.length > 0 : request.seeded,
                  seeds: sampledRewards ? current.overall : seeds, shard: { index, count }, floors: rewardPhase && rewardPhase.kind !== "primary" ? undefined : floors,
                  ...(rewardBest ? { rewardIncumbent: rewardFloor(rewardBest) } : {}) } }, undefined, value => {
                  if (stopped || job.retry || active.get(engine) !== job || value.contextKey !== request.contextKey || value.requestId !== request.requestId) return;
                  const hit = value.response.overall[request.k - 1];
                  observeReward(value.response);
                  if (hit) job.floor = Math.max(job.floor, valueOf(hit));
                  responses[index] = value.response;
                  publish(merge());
                  if (rewardBest) {
                    for (const [worker, running] of active)
                      if (!running.retry && worker.raiseReward(rewardBest)) running.floor = Math.max(running.floor, rewardBest.key);
                  } else if (hit) for (const [worker, running] of active)
                    if (!running.retry && valueOf(hit) > running.floor && worker.raiseFloor(valueOf(hit))) running.floor = valueOf(hit);
                }, undefined, undefined, rankChecksForCall());
                rewardScores.set(engine, engine.scoredSeeds);
              } catch (error) {
                if (job.retry && !stopped) continue;
                throw error;
              } finally {
                active.delete(engine);
              }
              if (stopped) return;
              observeReward(response);
              responses[index] = response;
              publish(merge());
              if (!trackRank) stageProgress?.(++done / count, 1);
              if (rewardBest) {
                for (const [worker, running] of active)
                  if (!running.retry && worker.raiseReward(rewardBest)) running.floor = Math.max(running.floor, rewardBest.key);
              } else if (sampledRewards && !request.noFloor && completeResponse(response)) {
                const hit = response.overall[request.k - 1];
                const floor = hit ? valueOf(hit) : -Infinity;
                for (const [worker, running] of active) if (!running.retry && floor > running.floor) {
                    if (worker.raiseFloor(floor)) running.floor = floor;
                  else { running.retry = true; worker.cancel(); }
                }
              }
              break;
            }
          }
        };
        await Promise.all(workers.map(runShard));
        const merged = merge();
        if (!aspirationHeld(merged, request.k) && !request.noFloor && remaining(deadline))
          return idlest().send<EngineResponse>({ type: "run", id: 0, request: { ...request, seeds: merged.overall, noFloor: true } },
            trackRank ? undefined : stageProgress, acceptPart, undefined, undefined, rankChecksForCall());
        return merged;
      };
      if (request.rewardLexicographic || !phasedReward(this.data, request)) {
        const response = await runShards(request, publish);
        if (trackRank && !stopped) reportRankProof(response.results);
        return response;
      }
      let seeds = request.seeds ?? [];
      let response = emptyResponse(request);
      for (const kind of ["primary", "other", "score"] as const) {
        if (stopped || !remaining(deadline)) return latest;
        const best = seeds[0];
        const rewardPhase: EngineRequest["rewardPhase"] = kind === "primary" ? { kind }
          : kind === "other" ? { kind, reward: best!.key }
          : { kind, reward: best!.key, other: best!.event?.otherMean ?? 0 };
        const publicResponse = (response: EngineResponse): EngineResponse => ({ ...response,
          results: response.results.map(({ rewardPhase: _phase, ...part }) => ({ ...part, bound: null,
            proven: kind === "score" && part.proven })),
        });
        response = await runShards({ ...request, seeds, rewardPhase, completed: undefined },
          response => publish(publicResponse(response)), kind === "primary" ? 0 : kind === "other" ? 1 : 2);
        if (stopped) return latest;
        if (!completeResponse(response) || !response.overall.length) return publicResponse(response);
        if (response.results.some(part => part.rewardPhase !== kind)) throw new Error("engine-reward-phase-mismatch");
        seeds = response.overall;
        response = publicResponse(response);
      }
      return response;
    };
    try {
      const response = await Promise.race([work(), interrupted]);
      if (!stopped) publish({ ...response, stopReason: completeResponse(response) ? "complete" : "budget" }, true);
      return latest;
    } catch (error) {
      if (stopped) return latest;
      latest.error = error instanceof Error ? error.message : String(error);
      stop("error");
      if (latest.overall.length) return latest;
      throw error;
    } finally {
      clearTimeout(timer);
      clearTimeout(publishTimer);
      this.activeStops.delete(stop);
    }
  }
  private queueWork<T>(work: () => T | Promise<T>): Promise<T> {
    this.queueDepth++;
    const queued = this.queue.then(work).finally(() => { this.queueDepth--; });
    this.queue = queued.catch(() => {});
    return queued;
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    return this.queueWork(() => {
      if (generation !== this.generation) throw new DOMException("Cancelled", "AbortError");
      return work();
    });
  }
  sample(request: SampleRequest) {
    return this.enqueue(() => this.pool[0]!.send<PlaySample>({ type: "sample", id: 0, request }));
  }
  private diagnosticsBatch<T>(type: "evaluate" | "sectionMetrics", requests: EvaluateRequest[]) {
    const generation = this.generation;
    return this.enqueue(async () => {
      const results: T[][][] = requests.map(request => request.songs.map(() => []));
      const count = Math.max(0, ...requests.map(request => request.songs.length));
      const jobs = Array.from({ length: count }, (_, songIndex) => requests.flatMap((request, index) => {
        const song = request.songs[songIndex];
        return song ? [{ request: { ...request, songs: [song] }, index, songIndex }] : [];
      })).flat();
      let next = 0;
      await Promise.all(this.pool.slice(0, Math.min(3, jobs.length)).map(async worker => {
        while (next < jobs.length && generation === this.generation) {
          const job = jobs[next++]!;
          results[job.index]![job.songIndex] = await worker.send<T[]>({ type, id: 0, request: job.request });
        }
      }));
      return results.map(parts => parts.flat());
    }).catch(error => {
      if (generation === this.generation) this.cancel();
      throw error;
    });
  }
  evaluateBatch(requests: EvaluateRequest[]) { return this.diagnosticsBatch<TeamEvaluation>("evaluate", requests); }
  prefetchCharts(songs: readonly SongRef[]) { this.downloads.prefetch(songs); }
  sectionMetricsBatch(requests: EvaluateRequest[]) { return this.diagnosticsBatch<SectionMetricDistribution>("sectionMetrics", requests); }
  evaluate(request: EvaluateRequest) {
    return this.enqueue(() => this.pool[0]!.send<TeamEvaluation[]>({ type: "evaluate", id: 0, request }));
  }
  sectionMetrics(request: EvaluateRequest) {
    return this.enqueue(() => this.pool[0]!.send<SectionMetricDistribution[]>({ type: "sectionMetrics", id: 0, request }));
  }
  growth(request: EngineRequest, progress?: Pending["progress"]) {
    return this.enqueue(() => this.pool[0]!.send<GrowthResult>({ type: "growth", id: 0, request }, progress));
  }
  analyzeEventGrowth(request: EventTeamGrowthRequest, onUpdate?: (value: EventTeamSearchPage) => void): Promise<EventTeamSearchPage> {
    return this.enqueue(() => this.pool[0]!.send<EventTeamSearchPage>({ type: "eventGrowth", id: 0, request },
      undefined, undefined, undefined, onUpdate));
  }
  eventGrowthPage(page: number, onUpdate?: (value: EventTeamSearchPage) => void): Promise<EventTeamSearchPage> {
    return this.enqueue(() => this.pool[0]!.send<EventTeamSearchPage>({ type: "eventGrowthPage", id: 0, page },
      undefined, undefined, undefined, onUpdate));
  }
  pauseEventGrowth(paused: boolean) {
    this.pool[0]!.pauseEventGrowth(paused);
  }
  roomSearchStart(request: RoomSearchInput, maxWork: number, budgetMs: number) {
    const songs = [...new Set(request.players.map(player => player.difficulty))]
      .map(difficulty => ({ songId: request.song.songId, difficulty }));
    return this.enqueue(() => this.pool[0]!.send<RoomSearchSlice>({ type: "roomStart", id: 0, request, songs, maxWork, budgetMs }));
  }
  roomSearchStep(searchId: number, maxWork: number, budgetMs: number) {
    return this.enqueue(() => this.pool[0]!.send<RoomSearchSlice>({ type: "roomStep", id: 0, searchId, maxWork, budgetMs }));
  }
  async roomSsReference(song: SongRef, signal: AbortSignal) {
    const chart = await this.downloads.load(song);
    signal.throwIfAborted();
    return this.enqueue(() => {
      signal.throwIfAborted();
      return this.pool[0]!.send<RoomSsReference>({ type: "roomSsReference", id: 0, song, loadedCharts: [chart] });
    });
  }
  explain(request: ExplainRequest) {
    return this.enqueue(() => this.pool[0]!.send<Timeline>({ type: "explain", id: 0, request }));
  }
  /** Pauses section proofs and stops other work in flight. */
  cancel() {
    this.generation++;
    for (const stop of [...this.queuedSearches.keys()]) stop("cancelled");
    for (const stop of this.activeStops) stop("cancelled");
    this.downloads.cancel();
    for (const worker of this.pool) if (!worker.pauseSectionSearch()) worker.cancel();
  }
  dispose() {
    this.cancel();
    for (const worker of this.pool) worker.cancel();
  }
}
