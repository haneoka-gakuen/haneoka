import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { PLAYER_SCORE_RANKS, type EngineHit, type EngineRequest } from "../../lib/team-builder/engine/api";
import { manualEventFromEffects } from "../../lib/team-builder/manual-event";
import { DEFAULT_SETTINGS, type BuildSettings } from "./types";
import { choiceField } from "./catalog";
import type { TeamBuilder } from "../team-builder";

export interface ManualResultSource {
  input: EngineRequest;
  settings: BuildSettings;
  session: string;
  unsupported?: readonly string[];
  selectedOrder: number;
  onOrderChange?: (index: number) => void;
}
const manualSources = new WeakMap<EngineHit, ManualResultSource>();
const selectedOrders = new WeakMap<object, Map<string, number>>();
export const manualResultSource = (hit: EngineHit) => manualSources.get(hit);
export const registerManualResult = (hit: EngineHit, source: ManualResultSource) => manualSources.set(hit, source);
function orderContext(host: TeamBuilder, hit: EngineHit) {
  const source = manualResultSource(hit)?.input ?? host.challenge.total.resultSource(hit)?.input ?? resultRequest(host) ?? host;
  const key = JSON.stringify([hit.song, hit.members, hit.snaps, resultSettings(host, hit).route]);
  let choices = selectedOrders.get(source);
  if (!choices) selectedOrders.set(source, choices = new Map());
  return { choices, key };
}
export function resultOrderIndex(host: TeamBuilder, hit: EngineHit) {
  const { choices, key } = orderContext(host, hit);
  return manualResultSource(hit)?.selectedOrder ?? choices.get(key)
    ?? hit.score?.orders.reduce((best, value, index, values) => value > values[best]! ? index : best, 0) ?? 0;
}
export function setResultOrder(host: TeamBuilder, hit: EngineHit, index: number) {
  const { choices, key } = orderContext(host, hit);
  choices.set(key, index);
  const source = manualResultSource(hit);
  if (source) {
    source.selectedOrder = index;
    source.onOrderChange?.(index);
  }
}

export const SCORE_GOALS = {
  mean: {
    label: ["criterionMean", "Average score"],
    help: ["criterionMeanHelp", "Rank by the average of 120 skill orders for everyday play."],
    metric: ["expectedScore", "Average score"],
    proven: ["provenMean", "Average score proven optimal within this search"],
    unproven: ["unprovenMean", "Average score: best found so far"],
  },
  max: {
    label: ["criterionMax", "Single-run maximum (ranking)"],
    help: ["criterionMaxHelp", "Rank by the best skill order for repeated attempts at a high score."],
    metric: ["bestScore", "Best-order score"],
    proven: ["provenMax", "Single-run maximum proven optimal within this search"],
    unproven: ["unprovenMax", "Single-run maximum: best found so far"],
  },
  "max-best-timing": {
    label: ["criterionMaxBestTiming", "Maximum score, best timing"],
    help: ["criterionMaxBestTiming", "Maximum score, best timing"],
    metric: ["bestTimingScore", "Best-timing score"],
    proven: ["provenMax", "Single-run maximum proven optimal within this search"],
    unproven: ["unprovenMax", "Single-run maximum: best found so far"],
  },
  "max-worst-timing": {
    label: ["criterionMaxWorstTiming", "Maximum score, worst timing"],
    help: ["criterionMaxWorstTiming", "Maximum score, worst timing"],
    metric: ["worstTimingScore", "Worst-timing score"],
    proven: ["provenMax", "Single-run maximum proven optimal within this search"],
    unproven: ["unprovenMax", "Single-run maximum: best found so far"],
  },
  min: {
    label: ["criterionMin", "Minimum score (floor)"],
    help: ["criterionMinHelp", "Rank by the worst skill order to raise the score floor."],
    metric: ["worstScore", "Worst-order score"],
    proven: ["provenMin", "Minimum score proven optimal within this search"],
    unproven: ["unprovenMin", "Minimum score: best found so far"],
  },
  "at-least": {
    label: ["criterionReach", "Reach rate"],
    help: ["criterionReachHelp", "Rank by the share of the 120 skill orders that reach the target score."],
    metric: ["reachRate", "Orders reaching the target"],
    proven: ["provenReach", "Reach rate proven optimal within this search"],
    unproven: ["unprovenReach", "Reach rate: best found so far"],
  },
  capped: {
    label: ["criterionCapped", "Capped average"],
    help: ["criterionCappedHelp", "Rank by the average score with every order counted up to the target score."],
    metric: ["cappedScore", "Capped average"],
    proven: ["provenCapped", "Capped average proven optimal within this search"],
    unproven: ["unprovenCapped", "Capped average: best found so far"],
  },
} as const;

export function scoreGoalLabel(host: TeamBuilder, goal: keyof typeof SCORE_GOALS, trial = false): string {
  return trial && goal === "max"
    ? host.t("challenge.trialMax", "Single-run high score")
    : scoreText(host, SCORE_GOALS[goal].label);
}

export function renderScoreGoal(host: TeamBuilder, s: BuildSettings, set: (patch: Partial<BuildSettings>) => void, trial = false): TemplateResult {
  const goal = scoreGoal(s);
  const goals = s.goal === "score"
    ? (["mean", "max", "max-best-timing", "max-worst-timing", "min", "at-least", "capped"] as const)
    : (["mean", "max", "min"] as const);
  const selector = choiceField({
    type: "select",
    label: host.t("criterion", "Score goal"), value: goal,
    options: goals.map(value => ({value, label: scoreGoalLabel(host, value, trial), disabled: s.aggregation === "mean"})),
    onSelect: value => set(
      value === "max-best-timing" || value === "max-worst-timing"
        ? {scoreTiming: value === "max-best-timing" ? "best" : "worst", criterion: "max", scoreTarget: "none"}
        : s.goal === "gekiso" && (value === "mean" || value === "max" || value === "min") ? {criterion: value}
        : value === "at-least" || value === "capped" ? {scoreTarget: value, criterion: "mean", scoreTiming: "nominal"}
        : {scoreTarget: "none", criterion: value, scoreTiming: "nominal"},
    ),
  });
  return html`
    ${selector}
    ${goal === "at-least"
      ? rankTargetControl(host, s.targetRank, host.t("targetScore", "Target score"), targetRank => set({ targetRank }), host.t("targetGrade", "Target grade"))
      : nothing}
    ${goal === "capped" || (goal === "at-least" && s.targetRank === null) ? html`
      <md-outlined-text-field
        type="number"
        min="1"
        step="1"
        inputmode="numeric"
        id="tb-target-score"
        data-tb-field
        label=${host.t("targetScore", "Target score")}
        .value=${live(s.targetScore ? String(s.targetScore) : "")}
        @change=${(event: Event) => {
          const value = Math.floor(Number((event.target as HTMLInputElement).value) || 0);
          set({ targetScore: value > 0 ? value : null });
        }}
      ></md-outlined-text-field>
    ` : nothing}
  `;
}

export const scoreRankName = (rank: number) => ["", "< C", "< C", "C", "B", "A", "S", "SS"][rank] ?? "";

export function rankTargetControl(host: TeamBuilder, rank: number | null, other: string | null, onSelect: (rank: number | null) => void, label: string) {
  return choiceField({
    type: "select", label, value: String(rank ?? 0),
    options: [...(other === null ? [] : [{ value: "0", label: other }]),
      ...PLAYER_SCORE_RANKS.map(value => ({ value: String(value), label: scoreRankName(value) }))],
    onSelect: value => onSelect(Number(value) || null),
  });
}

/** The score goal's ranking: a target when one is set, otherwise the criterion. */
export const scoreGoal = (s: BuildSettings) =>
  s.goal === "score" && s.scoreTarget !== "none" ? s.scoreTarget
    : s.goal === "score" && s.criterion === "max" && s.scoreTiming === "best" ? "max-best-timing"
    : s.goal === "score" && s.criterion === "max" && s.scoreTiming === "worst" ? "max-worst-timing" : s.criterion;

export const usesPtResults = (host: TeamBuilder) =>
  host.tab === "pt" &&
  host.settings.rewardMode !== "plan" &&
  (host.farmResultMode ?? host.settings.rewardMode) === "recommendation";
export const isCpChallenge = (host: TeamBuilder, hit: EngineHit) =>
  hit === host.results?.cpChallenge || host.results?.cpChallengeAlternatives?.includes(hit) === true;
export function resourceResultRoute(host: TeamBuilder, hit: EngineHit) {
  const plan = host.results?.plan;
  return hit === plan?.normal ? "live" : hit === plan?.challenge ? "challenge"
    : hit === plan?.trialAlternatives?.trial?.trial ? "trial" : null;
}
export const resultRequest = (host: TeamBuilder, hit?: EngineHit): EngineRequest | null => {
  const source = hit && (manualResultSource(hit) ?? host.challenge.total.resultSource(hit));
  if (source) return source.input;
  const input = usesPtResults(host) ? (host.pt.job?.request ?? null) : host.resultInputs;
  if (!input || !hit) return input;
  if (input.goal.kind === "plan" && input.goal.boostPlan) {
    const route = resourceResultRoute(host, hit);
    const goals = host.results?.plan?.boostGoals;
    const goal = route === "trial" ? goals?.trial : route === "live" ? goals?.normal : undefined;
    if (goal) return { ...input, goal, ...(route === "trial" ? { songRules: undefined } : {}) };
  }
  if (!isCpChallenge(host, hit) || input.goal.kind !== "event") return input;
  const auto = input.goal.rewardPlan?.autoCp;
  if (!auto) return input;
  const { aggregation: _aggregation, shard: _shard, floors: _floors, cutoff: _cutoff, rewardCutoff: _rewardCutoff,
    rewardPhase: _rewardPhase, completed: _completed, seeds: _seeds, seedOnly: _seedOnly, seeded: _seeded,
    resolveRewardPlan: _resolveRewardPlan, ...request } = input;
  const { autoCp: _autoCp, ...plan } = input.goal.rewardPlan!;
  const { skipRank: _skipRank, ...goal } = input.goal;
  return { ...request, k: 1, goal: { ...goal, route: "challenge", songs: auto.songs,
    consumption: auto.consumption, ranking: "primary", gekiso: undefined, cpExchange: undefined,
    rewardPlan: { ...plan, levels: plan.levels.slice(0, 1) } } };
};
export const resultSettings = (
  host: TeamBuilder,
  hit?: EngineHit,
  source?: Pick<BuildSettings, "route" | "measure">,
): BuildSettings => {
  const frozen = hit && (manualResultSource(hit) ?? host.challenge.total.resultSource(hit));
  if (frozen) return frozen.settings;
  if (usesPtResults(host)) {
    const job = host.pt.job,
      request = job?.request,
      goal = request?.goal;
    const task = source ?? (hit ? job?.tasks.find((task) => task.result?.hits.includes(hit)) : undefined);
    return {
      ...DEFAULT_SETTINGS,
      ...(goal?.kind === "event" && goal.eventEffects !== undefined ? {
        manualEventEnabled: true,
        manualEvent: manualEventFromEffects(goal.eventId, goal.eventEffects),
      } : {}),
      eventId: goal?.kind === "event" && goal.eventId >= 0 ? goal.eventId : null,
      goal: "event",
      route: task?.route ?? "live",
      challengePoints: job?.cycle?.consumption ?? DEFAULT_SETTINGS.challengePoints,
      measure: task?.measure ?? (goal?.kind === "event" ? goal.measure : "points"),
      weighted: false,
      ptCycle: !!job?.cycle,
      scope: job?.presentation?.scope ?? "box",
      maxAccountBonuses: job?.presentation?.maxAccountBonuses ?? false,
      unknownPolicy: request?.unknownPolicy ?? "min",
      boosts: goal?.kind === "event" ? goal.consumption : 0,
      ptMode: goal?.kind === "event" && goal.gekiso ? "gekiso" : "solo",
      ptJust: goal?.kind === "event" && goal.gekiso ? goal.gekiso.just * 100 : DEFAULT_SETTINGS.ptJust,
      minComboBonus: goal?.kind === "event" ? (goal.gekiso?.minComboBonus ?? 1) : 1,
      songs: goal?.kind === "event" ? goal.songs : [],
    };
  }
  const settings = host.resultSettings ?? host.searchSettings;
  if (hit && isCpChallenge(host, hit)) {
    const input = resultRequest(host, hit);
    if (input?.goal.kind === "event") return { ...settings, route: "challenge", aggregation: "individual", ptCycle: false,
      ptMode: "solo", songs: input.goal.songs, challengePoints: input.goal.consumption,
      farming: { ...settings.farming, play: "challenge", ptCycle: false } };
  }
  if (settings.goal === "plan" && hit) {
    const route = resourceResultRoute(host, hit) ?? "live";
    const goal = resultRequest(host, hit)?.goal;
    return {
      ...settings, route,
      ...(goal?.kind === "event" ? { eventId: goal.eventId, songs: goal.songs,
        boosts: goal.consumption, measure: goal.measure } : { boosts: settings.planBoostsPerLive, measure: "points" }),
    };
  }
  return settings;
};

export function scoreText(host: TeamBuilder, message: readonly [string, string]): string {
  return host.t(message[0], message[1]);
}

export function stoppedSearchLabel(host: TeamBuilder, reason: "budget" | "cancelled", hasCandidate: boolean): string {
  if (reason === "budget") return hasCandidate
    ? host.t("search.timedCandidate", "Time limit reached, candidate found")
    : host.t("search.timedEmpty", "Time limit reached, no candidate yet");
  return hasCandidate
    ? host.t("search.stoppedCandidate", "Stopped, candidate retained")
    : host.t("search.stoppedEmpty", "Stopped, no candidate yet");
}

export function scoreProof(host: TeamBuilder, proven: boolean, sampled: boolean, hasCandidate: boolean): string {
  if (proven && hasCandidate) return sampled ? host.t("sampledProven", "Optimal within samples")
    : host.t("search.optimal", "Optimal within the selected search");
  if (proven) return host.t("noTeams", "No team meets these conditions");
  switch (host.results?.stopReason) {
    case "budget":
      if (host.resultInputs?.timeLimitMs != null) return stoppedSearchLabel(host, "budget", hasCandidate);
      break;
    case "cancelled":
      return stoppedSearchLabel(host, "cancelled", hasCandidate);
    case "error":
      return host.t("search.failed", "Search interrupted by an error");
  }
  return hasCandidate ? host.t("search.candidate", "Candidate found") : host.running
    ? host.t("searching", "Searching teams") : host.t("noCandidate", "No recommendation yet");
}
