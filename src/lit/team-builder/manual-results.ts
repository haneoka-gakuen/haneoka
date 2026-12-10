// L3 — GEB
// Input: 手动阵容、搜索结果的计分和培养条件、完整逐曲评价。
// Output: 换卡比较的初始条件、共用详情候选与独立基准快照。
// Pos: [Map](../L2-2.md)；手动评分与自动结果展示之间的适配。
// Effects/Dependencies: 按评价对象保留页面内结果上下文；不修改 Box 或自动搜索结果。
import type { EngineHit, EngineRequest, Goal, TeamEvaluation } from "../../lib/team-builder/engine/api";
import type { ManualTeam, TeamBuilder } from "../team-builder";
import type { BuildSettings } from "./types";
import { manualResultSource, registerManualResult, resultOrderIndex, resultRequest, resultSettings } from "./score-goal";
import { challengeEventForGoal } from "./workspace-state";
import { ORDERS } from "../../lib/team-builder/engine/order-equivalence";

const hits = new WeakMap<TeamEvaluation, EngineHit>();
export const manualResultHit = (row: TeamEvaluation) => hits.get(row)!;
const preferences = new WeakMap<TeamBuilder, { scope: string; orders: Map<string, number[]> }>();
function orderPreferences(host: TeamBuilder) {
  const scope = JSON.stringify([host.snapshot?.owner, host.data?.identity, host.data?.crossServer?.identities]);
  let value = preferences.get(host);
  if (!value || value.scope !== scope) {
    value = { scope, orders: new Map() };
    preferences.set(host, value);
  }
  return value.orders;
}
export const clearManualOrders = (host: TeamBuilder) => orderPreferences(host).clear();
export function manualSettingsFromResult(host: TeamBuilder, hit: EngineHit, keepAssumedGrowth = false): Partial<BuildSettings> {
  const source = resultSettings(host, hit);
  const input = resultRequest(host, hit);
  const goal = input?.goal;
  const challenge = goal?.kind === "event" && goal.route === "trial" ? goal.eventId : challengeEventForGoal(goal);
  const conditions: Partial<BuildSettings> = {
    ...(hit.song ? { songs: [hit.song] } : {}),
    manualScoreMode: goal?.kind === "gekiso" ? "gekiso" : "score",
    scope: source.scope,
    maxAccountBonuses: source.maxAccountBonuses,
    manualFullGrowth: source.scope === "theoretical" && (!manualResultSource(hit) || source.manualFullGrowth),
    ...(keepAssumedGrowth ? {
      assumeGrowth: source.assumeGrowth,
      assumeTargets: source.assumeTargets,
      assumeSnapTargets: source.assumeSnapTargets,
    } : {}),
    unknownPolicy: input?.unknownPolicy ?? source.unknownPolicy,
    playMode: source.playMode,
    great: source.great,
    missEvery: source.missEvery,
    ...(challenge === null ? { songRules: input?.songRules } : { eventId: challenge }),
  };
  if (goal?.kind !== "gekiso") {
    return {
      ...conditions,
      manualChallengeRules: challenge !== null,
      frameRate: source.frameRate,
      good: source.good,
      miss: source.miss,
    };
  }
  const placements = goal.opponents
    ? host.results?.results.find(row => row.song?.songId === hit.song?.songId && row.song?.difficulty === hit.song?.difficulty)?.placements
    : undefined;
  return {
    ...conditions,
    just: source.just,
    gekisoRanks: placements ?? goal.ranks ?? [goal.rank, goal.rank, goal.rank],
    justWindowUnit: source.justWindowUnit,
    justWindowPercent: source.justWindowPercent,
    justWindowMs: source.justWindowMs,
    justWindowMode: source.justWindowMode,
    justCoveragePercent: source.justCoveragePercent,
    justDurationSeconds: source.justDurationSeconds,
    justContinuousSeconds: source.justContinuousSeconds,
    gekisoSamplingMode: source.gekisoSamplingMode,
    gekisoSeeds: source.gekisoSeeds,
  };
}

export function seedManualOrder(host: TeamBuilder, hit: EngineHit) {
  const index = resultOrderIndex(host, hit);
  clearManualOrders(host);
  if (hit.song) orderPreferences(host).set(`${hit.song.songId}:${hit.song.difficulty}`, [...ORDERS[index]!]);
}

export function manualResultRequest(host: TeamBuilder, team: ManualTeam, goal: Goal): EngineRequest {
  const inputs = host.manualInputs(team);
  const members = team.members.map((id) => `m${id}`);
  const snaps = team.snaps.map((id) => (id === null ? null : `s${id}`));
  return structuredClone({
    ...inputs,
    player: inputs.player!,
    songRules: host.songRules(goal),
    goal,
    constraints: {
      requiredMembers: members,
      requiredSnaps: snaps.filter((key): key is string => key !== null),
      excludedMembers: [],
      excludedSnaps: [],
      leader: members[team.leader]!,
      bindings: members.map((key, index): [string, string | null] => [key, snaps[index] ?? null]),
      noSnaps: false,
      minBonusPercent: null,
    },
    k: 1,
    timeLimitMs: null,
  });
}

export function manualResultSettings(host: TeamBuilder, goal: Goal): BuildSettings {
  return structuredClone({
    ...host.searchSettings,
    goal: goal.kind,
    criterion: "mean",
    scoreTiming: "nominal",
    scoreTarget: "none",
    aggregation: "individual",
    gekisoPlacementMode: "rank",
    eventId: goal.kind === "score" ? goal.challengeEventId : null,
    challengeRules: goal.kind === "score" && goal.challengeEventId !== null,
    route: goal.kind === "score" && goal.challengeEventId !== null ? "challenge" : "live",
    songs: "songs" in goal ? goal.songs : [],
  });
}

export function attachManualResults(
  host: TeamBuilder,
  rows: TeamEvaluation[],
  team: ManualTeam,
  input: EngineRequest,
  settings: BuildSettings,
  previous?: TeamEvaluation[],
): TeamEvaluation[] {
  const slots = [team.leader, ...[0, 1, 2, 3, 4].filter((slot) => slot !== team.leader)];
  const session = crypto.randomUUID();
  const choices = orderPreferences(host);
  for (const row of rows) {
    const key = `${row.song.songId}:${row.song.difficulty}`;
    const hit: EngineHit = {
      song: row.song,
      members: slots.map((slot) => `m${team.members[slot]}`),
      snaps: slots.map((slot) => (team.snaps[slot] === null ? null : `s${team.snaps[slot]}`)),
      power: row.power,
      slotPowers: row.slotPowers,
      key: row.score.mean,
      score: row.score,
      skipScore: settings.goal === "gekiso" ? null : row.skipScore,
      justWindow: row.justWindow,
      event: null,
      potential: null,
    };
    const prior = previous?.find(
      (candidate) => candidate.song.songId === row.song.songId && candidate.song.difficulty === row.song.difficulty,
    );
    const choice = choices.get(key);
    const selectedOrder = prior
      ? manualResultSource(manualResultHit(prior))!.selectedOrder
      : choice
        ? ORDERS.findIndex((order) => order.every((slot, event) => slots[slot] === choice[event]))
        : row.score.orders.reduce((best, value, index, values) => (value > values[best]! ? index : best), 0);
    hits.set(row, hit);
    registerManualResult(hit, {
      input,
      settings,
      session,
      unsupported: row.unsupported,
      selectedOrder,
      onOrderChange: previous
        ? undefined
        : (order) =>
            choices.set(
              key,
              ORDERS[order]!.map((slot) => slots[slot]!),
            ),
    });
  }
  return rows;
}

export function snapshotManualResults(rows: TeamEvaluation[]): TeamEvaluation[] {
  return rows.map((row) => {
    const copy = structuredClone(row);
    const hit = structuredClone(manualResultHit(row));
    hits.set(copy, hit);
    registerManualResult(hit, { ...manualResultSource(manualResultHit(row))!, onOrderChange: undefined });
    return copy;
  });
}

export function manualOrderScore(row: TeamEvaluation): number | undefined {
  const hit = manualResultHit(row);
  return row.score.orders[manualResultSource(hit)!.selectedOrder];
}
