// L3 — GEB
// Input: Event rules, challenge leaderboard metadata, selected difficulties, team mode and the current engine request.
// Output: Search progress, proof status and shared result cards for the qualifying chart of each event song.
// Pos: [Map](../L2-2.md); totals within the challenge ranking task.
// Effects/Dependencies: Reads the regional archive for ranked challenges; runs the normal Worker and saves device checkpoints.
import { html, nothing } from "lit";
import type { TeamBuilder } from "../team-builder";
import { releaseSongTotal } from "../../lib/event-challenge-route";
import type { TrackedEventDto } from "../../lib/game-records";
import { gameAccountRegion } from "../shared/game-records";
import { songPickerDifficultyFilters } from "../ui/song-picker-filters";
import { fetchJson } from "../shared/catalog";
import type { EngineHit, EngineResponse, SongRef } from "../../lib/team-builder/engine/api";
import { clock, singleSongRequest } from "../../lib/team-builder/engine/execution";
import { challengeTotalRequest, countChart, countChallengeSongs, loadChallengeTotal, saveChallengeTotal,
  type ChallengeTotalRequest, type ChallengeTotalResult, type RankedChart } from "../../lib/team-builder/challenge-total";
import { fixedGrowthRequest } from "../../lib/team-builder/team-growth";
import { choiceField, sectionHeading } from "./catalog";
import { cardScopeLabel } from "./card-input-controls";
import { SCORE_GOALS, scoreText, stoppedSearchLabel } from "./score-goal";
import { hitKey, renderHit, resultCard, resultSong, saveTeam, teamFormation } from "./results";
import { cardIdOf } from "../../lib/team-builder/sync/box-view";
import { DEFAULT_SETTINGS, type BuildSettings } from "./types";
import { icon } from "../ui/icon";

import { separator } from "../../lib/natural-text";
const difficultyNames = ["EASY", "NORMAL", "HARD", "EXPERT", "SPECIAL"];
type TeamMode = NonNullable<BuildSettings["challengeTotalMode"]>;
const teamModes = {
  individual: ["challenge.individual", "Best single play per song"],
  "best-timing": ["challenge.individualBestTiming", "Separate teams, best-timing max"],
  shared: ["challenge.shared", "One team, highest mean across selected charts"],
} as const satisfies Record<TeamMode, readonly [string, string]>;
type Checkpoint = ChallengeTotalResult<BuildSettings>;
interface ChallengeResultSource {
  input: ChallengeTotalRequest;
  settings: BuildSettings;
  chart: RankedChart;
  record: Checkpoint;
}

export class ChallengeTotal {
  private archives = new Map<string, TrackedEventDto[]>();
  private releaseFlags = new Map<string, boolean | undefined>();
  private scope = "";
  private restoring?: Promise<void>;
  private runOwner?: { token: symbol; context: string; scope: string; cardScope: string; engine: NonNullable<TeamBuilder["engine"]> };
  private record?: Checkpoint;
  private inputs = new WeakMap<Checkpoint, ChallengeTotalRequest | null>();
  private sources = new WeakMap<EngineHit, ChallengeResultSource>();
  private detailStates = new WeakMap<RankedChart, "loading" | "error">();
  get result() { return this.scope === this.key() ? this.record : undefined; }
  storageError = false;
  constructor(private readonly host: TeamBuilder) {}

  get region() {
    return this.host.challenge.region ?? gameAccountRegion(this.host.server, this.host.locale, this.host.gameAccount?.uid);
  }
  rankedEvent(event: number) {
    if (this.host.challenge.isTrial(event)) return undefined;
    return this.archives.get(this.region)?.find(row => Number(row.id) === event);
  }
  enabled(event: number | null) {
    if (event === null) return false;
    if (this.host.challenge.isTrial(event)) return this.host.challenge.tracks(event).length > 0;
    const flag = this.host.data?.events[String(event)]?.totalMusicRankingEnabled;
    return this.rankedEvent(event)?.totalRankingEnabled ??
      releaseSongTotal(this.host.server, event, flag) ?? this.releaseFlags.get(this.releaseKey(event));
  }
  private releaseKey(event: number) {
    return JSON.stringify([this.host.data?.identity, event]);
  }
  get selected() {
    return this.host.settings.challengeTotal === true && this.enabled(this.host.settings.eventId) === true;
  }
  get trial() { return this.host.challenge.isTrial(this.host.settings.eventId); }
  get mode(): TeamMode {
    if (this.trial) return "individual";
    const { challengeTotalMode, challengeShared } = this.host.settings;
    if (challengeTotalMode && Object.hasOwn(teamModes, challengeTotalMode)) return challengeTotalMode;
    return challengeShared === true ? "shared" : "individual";
  }
  get shared() { return this.mode === "shared"; }
  modeLabel(mode = this.mode) { return scoreText(this.host, teamModes[mode]); }
  get session() { return this.result?.presentation?.session ?? this.scope; }
  get difficulties() { return this.host.settings.challengeDifficulties ?? this.host.songDifficulties; }
  pool(event: number | null) {
    if (event === null) return [];
    const catalog = this.host.catalog!;
    if (this.host.challenge.isTrial(event)) return [...new Set(this.host.challenge.tracks(event).map(track => track.liveMusicId))]
      .map(id => ({ id, available: catalog.difficultyRows(id).map(row => Number(row.difficulty)) }));
    const tracks = catalog.challengeSongs(event);
    const ids = new Set(tracks.map(track => track.liveMusicId));
    for (const track of this.rankedEvent(event)?.challenges ?? []) ids.add(Number(track.musicId));
    return [...ids].map(id => {
      // A regional entry alone cannot establish the release-specific scoring rules for a chart.
      const source = this.host.data?.crossServer?.owners.songs?.[String(id)] ?? this.host.data?.identity.server;
      const rows = source === this.host.server && tracks.some(track => track.liveMusicId === id) && this.host.catalog!.songVisible(id)
        ? this.host.catalog!.difficultyRows(id) : [];
      return { id, available: rows.map(row => Number(row.difficulty)) };
    });
  }
  charts(event: number | null): SongRef[] {
    return this.pool(event).flatMap(song => song.available.filter(d => this.difficulties.includes(d))
      .map(difficulty => ({ songId: song.id, difficulty })));
  }

  private key() {
    const h = this.host;
    return h.tab === "challenge" && h.snapshot && this.selected
      ? JSON.stringify([h.server, h.snapshot.owner, h.gameAccount?.id, h.data?.identity.releaseId,
        this.trial ? "trial" : this.region, h.settings.eventId, this.shared, ...(this.mode === "best-timing" ? ["best-timing"] : [])]) : "";
  }
  private context() {
    return JSON.stringify([this.host.calculationContext(), this.pool(this.host.settings.eventId), this.difficulties]);
  }
  get stale() {
    const result = this.result;
    return !!result && (result.context !== this.context() ||
      !!result.conditions && result.conditions.scope !== this.host.searchSettings.scope);
  }

  private input(record: Checkpoint) {
    if (!this.inputs.has(record)) this.inputs.set(record, challengeTotalRequest(record));
    return this.inputs.get(record) ?? null;
  }

  get resultScoreLabel() {
    const result = this.result;
    const timing = result && this.input(result)?.goal.play.cumulativeTiming;
    const goal = result?.shared ? "mean" : timing === "best" ? "max-best-timing" : "max";
    return scoreText(this.host, SCORE_GOALS[goal].metric);
  }

  private chartInput(record: Checkpoint, song: SongRef): ChallengeTotalRequest | null {
    const request = this.input(record);
    if (!request) return null;
    const goal = { ...request.goal, songs: [song] };
    return { ...request, aggregation: undefined, goal,
      ...(this.host.challenge.isTrial(goal.challengeEventId ?? null) ? { songRules: this.host.songRules(goal) } : {}) };
  }

  resultSource(hit: EngineHit) {
    const source = this.sources.get(hit);
    return source?.record === this.result ? source : undefined;
  }

  visibleHits() {
    const result = this.result;
    return result ? countChallengeSongs(result).songs.flatMap(({ best }) => best?.candidate?.hit ? [best.candidate.hit] : []) : [];
  }

  prepareHit(chart: RankedChart) {
    const record = this.result, hit = chart.candidate?.hit;
    if (!record || !hit?.song) return;
    if (this.resultSource(hit)) return hit;
    const input = this.chartInput(record, hit.song);
    if (!input) return;
    const { goal } = input, conditions = record.conditions;
    const settings: BuildSettings = record.presentation?.settings ?? {
      ...DEFAULT_SETTINGS,
      scope: conditions?.scope ?? "box",
      maxAccountBonuses: conditions?.maxAccountBonuses ?? false,
      playMode: conditions?.playMode ?? "ap",
      scoreTarget: goal.target?.kind ?? "none",
    };
    this.sources.set(hit, { record, chart, input, settings: {
      ...settings, goal: "score", route: "challenge", aggregation: "individual", eventId: goal.challengeEventId,
      challengeRules: true, challengeTotal: true, challengeShared: record.shared, criterion: goal.criterion, songs: goal.songs,
      scoreTiming: goal.play.cumulativeTiming ?? "nominal",
    } });
    return hit;
  }

  detailState(chart: RankedChart) { return this.detailStates.get(chart); }

  async restoreDetails(chart: RankedChart) {
    const h = this.host, record = this.result, candidate = chart.candidate, engine = h.engine;
    if (!record || !candidate || candidate.hit || !engine || this.detailState(chart) === "loading") return;
    const song = { songId: chart.songId, difficulty: chart.difficulty };
    const input = this.chartInput(record, song);
    if (!input) return;
    const token = h.acquireTask("challenge-result-details");
    if (!token) return;
    const current = () => h.ownsTask(token) && this.result === record && h.engine === engine && chart.candidate === candidate;
    this.detailStates.set(chart, "loading");
    try {
      const request = fixedGrowthRequest({ ...input, k: 1 }, { ...candidate, song });
      const hit = (await engine.run(request)).results[0]?.hits[0];
      if (!current()) return;
      const score = record.shared ? hit?.score?.mean : hit?.score?.max;
      if (hit && score !== undefined && Math.abs(score - candidate.score) < 1e-6) {
        candidate.hit = hit;
        h.expanded.add(hitKey(hit));
        this.detailStates.delete(chart);
        await this.save(this.scope, record);
      } else this.detailStates.set(chart, "error");
    } catch {
      if (current()) this.detailStates.set(chart, "error");
    } finally {
      if (this.detailState(chart) === "loading") this.detailStates.delete(chart);
      h.releaseTask(token);
    }
  }

  sync() {
    const h = this.host;
    if (h.tab === "challenge" && h.snapshot && h.data && !this.trial) {
      const region = this.region;
      if (!this.archives.has(region)) {
        this.archives.set(region, []);
        void fetchJson<{ events: TrackedEventDto[] }>(`/api/v1/game/records/${region}/events/archive`)
          .then(({ events }) => {
            this.archives.set(region, events);
            if (h.isConnected && h.tab === "challenge" && this.region === region) h.challenge.applyRoute();
          })
          .catch(() => { /* A release's board rules also apply before a regional record is captured. */ });
      }
      const event = h.settings.eventId;
      if (event !== null && this.enabled(event) === undefined && !this.releaseFlags.has(this.releaseKey(event))) {
        const key = this.releaseKey(event), identity = h.data.identity;
        this.releaseFlags.set(key, undefined);
        void fetch(`/api/v1/servers/${h.server}/events/${event}?release=${encodeURIComponent(identity.releaseId)}`)
          .then(async response => {
            if (!response.ok || response.headers.get("x-haneoka-release-id") !== identity.releaseId ||
              response.headers.get("x-haneoka-source-id") !== identity.sourceId) return;
            const row = await response.json() as { totalMusicRankingEnabled?: boolean };
            if (typeof row.totalMusicRankingEnabled === "boolean") {
              this.releaseFlags.set(key, row.totalMusicRankingEnabled);
              h.requestUpdate();
            }
          }).catch(() => {});
      }
    }
    const key = this.key();
    if (key !== this.scope) {
      this.stop();
      this.scope = key;
      this.record = undefined;
      this.storageError = false;
      const restoring = key ? loadChallengeTotal<BuildSettings>(key).then(saved => {
        if (this.restoring === restoring) this.record = saved;
      }).catch(() => { if (this.restoring === restoring) this.storageError = true; }).finally(() => h.requestUpdate()) : undefined;
      this.restoring = restoring;
      h.requestUpdate();
    } else if (this.runOwner && (this.runOwner.context !== this.context() || this.runOwner.cardScope !== h.searchSettings.scope)) this.stop();
  }

  get resumable() {
    return !!this.result && !this.stale && this.result.songs.some(song => song.charts.some(row => !row.proven));
  }
  get budgetSeconds() {
    const saved = this.result?.budgetSeconds;
    return !this.stale && saved !== undefined ? saved : this.host.searchSettings.timeLimit;
  }
  get runningProgress() {
    if (!this.runOwner || this.stale) return null;
    const charts = this.result?.songs.flatMap(song => song.charts) ?? [];
    return charts.length ? { done: charts.filter(row => row.proven).length, total: charts.length } : null;
  }
  dispose() {
    this.stop();
    this.scope = "";
    this.record = undefined;
    this.restoring = undefined;
  }
  stop() {
    const owner = this.runOwner;
    if (!owner) return;
    this.runOwner = undefined;
    if (this.record?.context === owner.context) {
      this.record.stopped = true;
      this.record.stopReason = "cancelled";
      void this.save(owner.scope, this.record);
    }
    if (this.host.ownsTask(owner.token)) {
      owner.engine.cancel();
      this.host.releaseTask(owner.token);
    }
  }

  private async save(scope: string, record: Checkpoint) {
    try { await saveChallengeTotal(scope, record); }
    catch {
      if (this.scope === scope && this.record === record) {
        this.storageError = true;
        this.host.requestUpdate();
      }
    }
  }

  async run(mode: boolean | "extend" = false) {
    if (!await this.host.ensureCurrentRelease()) return;
    const h = this.host, engine = h.engine, request = h.request();
    if (!engine || request?.goal.kind !== "score" || !this.selected) return;
    const token = h.acquireTask("challenge-total");
    if (!token) return;
    const goal = request.goal, scope = this.key(), context = this.context(), shared = this.shared;
    const owner = this.runOwner = { token, context, scope, engine, cardScope: h.searchSettings.scope };
    const active = () => this.runOwner === owner && h.ownsTask(token) && h.engine === engine &&
      this.key() === scope && h.searchSettings.scope === owner.cardScope && this.context() === context;
    try {
      await this.restoring;
      if (!active()) return;
      const continuing = this.resumable;
      const settings = h.searchSettings;
      const result: Checkpoint = this.record = continuing ? this.result! : {
        context, shared, sharedKey: null,
        songs: this.pool(h.settings.eventId).map(song => ({ id: song.id,
          charts: goal.songs.filter(row => row.songId === song.id).map(row => ({ ...row, proven: false })) })),
      };
      result.presentation ??= { session: crypto.randomUUID(), settings: structuredClone(settings) };
      const conditions = result.conditions ??= {
        scope: settings.scope, maxAccountBonuses: settings.maxAccountBonuses, difficulties: [...this.difficulties],
        playMode: settings.playMode, unknownPolicy: request.unknownPolicy, cards: {},
      };
      const inputs = new Map([...request.members, ...request.snaps].map(row => [row.key, row]));
      result.stopped = false;
      delete result.stopReason;
      if (mode === false || result.budgetSeconds === undefined)
        result.budgetSeconds = request.timeLimitMs === null ? null : request.timeLimitMs / 1000;
      h.calculationSubmitted();
      const deadline = mode === true || result.budgetSeconds === null ? Infinity : clock() + result.budgetSeconds * 1000;
      const charts = result.songs.flatMap(song => song.charts);
      const groups = shared ? [charts] : charts.filter(row => !row.proven).map(chart => [chart]);
      for (const group of groups) {
        if (!active() || !group.length || group.every(chart => chart.proven) || clock() >= deadline) break;
        const first = group[0]!;
        let savedKey = first.seed?.key ?? -Infinity;
        let groupOpen = true;
        const accept = (response: EngineResponse) => {
          if (!groupOpen || !active()) return;
          const part = response.results[0], hit = part?.hits[0];
          if (!part) return;
          if (shared && hit && result.sharedKey !== null && hit.key < result.sharedKey) return;
          if (shared && hit) result.sharedKey = hit.key;
          if (part.proven) delete first.seed;
          else if (hit && hit.key >= savedKey) first.seed = hit;
          const scores = shared && group.length > 1 ? hit?.aggregate?.songs ?? [] : hit ? [hit] : [];
          for (const chart of group) {
            const score = scores.find(row => row.song?.songId === chart.songId && row.song.difficulty === chart.difficulty);
            if (score) for (const key of [...score.members, ...score.snaps]) {
              if (key) conditions.cards[key] = inputs.get(key)!;
            }
            countChart(chart, score, part.proven, shared);
            chart.error = response.error;
          }
          if (hit && hit.key > savedKey) {
            savedKey = hit.key;
            void this.save(scope, result);
          }
          h.requestUpdate();
        };
        try {
          const groupGoal = { ...goal, songs: group.map(({ songId, difficulty }) => ({ songId, difficulty })) };
          const response = await engine.run(singleSongRequest({ ...request, deadline, k: 1, seeds: first.seed ? [first.seed] : [],
            goal: groupGoal, ...(this.trial ? { songRules: h.songRules(groupGoal) } : {}) }),
            undefined, snapshot => accept(snapshot.response));
          accept(response);
          if (active() && response.stopReason === "budget") result.stopReason = "budget";
        } catch (error) {
          if (active()) for (const chart of group) chart.error = h.errorReason(error);
        }
        groupOpen = false;
        if (!active()) break;
        await this.save(scope, result);
        h.requestUpdate();
      }
      if (active() && result.songs.some(song => song.charts.some(chart => !chart.proven)) &&
        (result.stopReason === "budget" || clock() >= deadline)) {
        result.stopped = true;
        result.stopReason = "budget";
        await this.save(scope, result);
      }
    } finally {
      if (this.runOwner === owner) this.runOwner = undefined;
      h.releaseTask(token);
    }
  }
}

export function totalControls(host: TeamBuilder) {
  const { total } = host.challenge;
  const levels = [...new Set(total.pool(host.settings.eventId).flatMap(row => row.available))].sort((a,b) => a-b);
  return html`
    <div class="stack stack--tight"><span class="tb-field__label">${host.t("difficulty", "Difficulty")}</span>
      ${songPickerDifficultyFilters({ label: host.t("difficulty", "Difficulty"),
        choices: levels.map(value => ({ value, label: difficultyNames[value]! })),
        selected: total.difficulties, change: values => host.updateSettings({ challengeDifficulties: values.sort((a, b) => a - b) }),
        allLabel: host.t("allChartDifficulties", "All difficulties") })}
    </div>
    ${total.trial ? nothing : choiceField({
      type: "select", label: host.t("challenge.teamMode", "Team selection"), value: total.mode,
      options: (Object.keys(teamModes) as TeamMode[]).map(value => ({ value, label: total.modeLabel(value) })),
      onSelect: value => host.updateSettings({ challengeTotalMode: value, challengeShared: value === "shared" }),
    })}`;
}

export function totalResults(host: TeamBuilder) {
  const { total } = host.challenge;
  const pool = total.pool(host.settings.eventId);
  const state: ChallengeTotalResult = total.result ?? { context: "", shared: total.shared, sharedKey: null,
    songs: pool.map(song => ({ id: song.id, charts: total.charts(host.settings.eventId)
      .filter(chart => chart.songId === song.id).map(chart => ({ ...chart, proven: false })) })) };
  const counted = countChallengeSongs(state);
  const stale = total.stale;
  const fmt = (score: number) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: 2 }).format(score);
  const complete = host.t("challenge.verified", "Verified for the selected search");
  const candidate = host.t("challenge.candidate", "Candidate");
  const t = (k: string, label: string) => host.t("challenge." + k, label);
  const original = state.conditions;
  const growth = (kind: "members" | "snaps", key: string) => {
    const input = original?.cards[key];
    return original && input ? host.catalog!.resolvedGrowth(kind, input, original.unknownPolicy) : null;
  };
  return html`<section class="surface stack" data-challenge-total-results>
    ${sectionHeading({ icon:"emoji_events", label:total.trial ? t("trialTotal","Trial song total") : t("estimated","Estimated song total") })}
    <div class="cluster">
      <strong>${counted.covered === counted.songs.length && counted.covered ? t("current","Current total") : t("subtotal","Subtotal")}
        ${separator()}${fmt(counted.total)}</strong>
      <span>${host.t("challenge.covered","{done}/{total} songs with a score",{ done:counted.covered,total:counted.songs.length })}</span>
      ${total.result?.stopped && !stale && !counted.complete ? html`<span>${state.stopReason
        ? stoppedSearchLabel(host, state.stopReason, counted.covered > 0) : t("paused", "Paused")}</span>` : nothing}
      ${stale ? html`<span>${host.t("recomputeNeeded","Recalculation needed")}</span>` : counted.complete ? html`<span>${host.t("search.optimal", "Optimal within the selected search")}</span>` : nothing}
    </div>
    ${stale && original ? html`<span>${[
      cardScopeLabel(host, original), original.difficulties.map(d => difficultyNames[d]).join(separator()),
      original.playMode === "ap" ? host.t("playAp", "All Perfect") : host.t("playCustom", "Custom"),
    ].join(separator())}</span>` : nothing}
    ${state.shared ? html`<span>${t("shared","One team, highest mean across selected charts")}${state.sharedKey !== null ? ", " + fmt(state.sharedKey) : ""}</span>` : nothing}
    ${counted.songs.map((song, index) => {
      const best = song.best, value = best?.candidate;
      const status = stale ? host.t("recomputeNeeded", "Recalculation needed") : !song.charts.length ? t("missing","No selected chart available")
        : song.charts.some(row => row.error) ? t("failed","Chart search failed")
        : song.complete ? value ? complete : t("empty","No eligible team")
        : value ? candidate : host.t("challenge.pending","Pending");
      const progress = html`<div class="cluster tb-results__meta">
        <span>${status}</span>
        <span>${host.t("provenChartProgress", "Charts proven {done}/{total}", { done: song.proven, total: song.charts.length })}</span>
      </div>`;
      const hit = best && total.prepareHit(best);
      if (hit) return html`<section data-song-id=${song.id}>
        ${renderHit(host, hit, index, { rank: icon("emoji_events", 18), stale, content: progress })}
      </section>`;
      if (best && value) {
        const restoring = total.detailState(best) === "loading";
        const songRef = { songId: best.songId, difficulty: best.difficulty };
        const musicType = total.trial ? host.challengeSongType(host.settings.eventId, song.id) :
          host.catalog!.challengeMusicType(song.id, host.settings.eventId);
        return html`<section data-song-id=${song.id}>
          ${resultCard({
            song: resultSong(host, songRef, { musicType }),
            rank: icon("emoji_events", 18),
            label: total.resultScoreLabel,
            value: fmt(value.score), content: progress,
            formation: teamFormation(host, value.members.map((member, index) => {
              const snap = value.snaps[index];
              return { member: cardIdOf(member), memberGrowth: growth("members", member),
                snap: snap ? cardIdOf(snap) : null, snapGrowth: snap ? growth("snaps", snap) : null };
            }), 0, false),
            actions: html`<button type="button" class="button button--tonal" data-tb-save-team
              ?disabled=${stale} @click=${() => saveTeam(host, value.members.map(cardIdOf),
                value.snaps.map(snap => snap ? cardIdOf(snap) : null), songRef)}>${host.t("saveTeam", "Save team")}</button>
              <button type="button" class="button button--text" ?disabled=${host.running || !host.engine}
                @click=${() => void total.restoreDetails(best)}>${host.t(restoring ? "evaluating" : "moreDetail", restoring ? "Evaluating" : "Details")}</button>
              ${total.detailState(best) === "error" ? html`<span role="status">${host.t("recomputeNeeded", "Recalculation needed")}</span>` : nothing}`,
          })}
        </section>`;
      }
      return html`<section class="stack stack--tight" data-song-id=${song.id}>
        <h3>${host.catalog!.songTitleContent(song.id)}</h3>
        ${progress}
      </section>`;
    })}
    ${total.storageError ? html`<span role="status">${host.t("pt.storageError","Progress could not be saved on this device")}</span>` : nothing}
  </section>`;
}
