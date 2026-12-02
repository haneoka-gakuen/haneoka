// L3 — GEB
// Input: Saved build preferences, opponent drafts and chart selections.
// Output: Migrated drafts, resolved LUCK counts and JUST windows, effective reward conditions and selection transactions.
// Pos: [Map](../L2-2.md); team workspace input projection.
// Effects/Dependencies: Pure transformations; no persistence or engine calls.
import { readFormation } from "../../lib/team-builder/song-comparison";
import { readSkillRoleLimits } from "../../lib/team-builder/skill-roles";
import { dataRows, type TeamBuilderData } from "../../lib/team-builder/data";
import { MAX_GEKISO_COUNT } from "../../lib/team-builder/constraint-feasibility";
import { readSongRules } from "../../lib/team-builder/arena";
import { legacyRewardPlan } from "../../lib/team-builder/reward-plan";
import type { Goal, SongRef, JustWindowPolicy } from "../../lib/team-builder/engine/api";
import { CUSTOM_ACCURACY, DEFAULT_FARMING, DEFAULT_SETTINGS, type BuildSettings, type FarmingSettings } from "./types";

import { separator } from "../../lib/natural-text";
export const chartKey = (song: SongRef) => `${song.songId}:${song.difficulty}`;
export const uniqueCharts = (songs: readonly SongRef[]): SongRef[] =>
  [...new Map(songs.map(song => [chartKey(song), { ...song }])).values()];

export function missionSummary(missions: readonly string[]): string {
  const labels = missions.map(value => value === "Combo" ? "COMBO" : value === "Luck" ? "LUCK" : value === "JustCount" ? "JUST" : "—");
  if (!labels.length || labels.every(value => value === "—")) return "";
  return labels.every(value => value === labels[0]) ? `${labels[0]} ×${labels.length}` : labels.join(separator());
}

export function parseOpponents(drafts: readonly string[]) {
  const tokens = drafts.map(text => text.trim() ? text.trim().split(/[\s,，、]+/u) : []);
  const ranges = tokens.map(range => range.map(Number).filter(value => Number.isFinite(value) && value > 0));
  const invalid = tokens.map((range, index) => range.length > 4 || range.length !== ranges[index]!.length);
  return { ranges, invalid, empty: ranges.every(range => !range.length) };
}

export function resolveLuckSamples(settings: Pick<BuildSettings,
  "gekisoSamplingMode" | "gekisoSeeds" | "ptSamplingMode" | "ptLuckSamples" | "arena">,
  context: "score" | "rewards" = "score"): number {
  if (context === "rewards") return settings.ptSamplingMode === "manual" ? settings.ptLuckSamples : 32;
  return settings.gekisoSamplingMode === "manual" ? settings.gekisoSeeds
    : settings.arena?.objective === "sections" ? 32 : 0;
}

const baseJustWindows = new WeakMap<TeamBuilderData, number>();
export function justBaseWindow(data: TeamBuilderData | null): number | null {
  if (!data) return null;
  const cached = baseJustWindows.get(data);
  if (cached !== undefined) return cached;
  const row = dataRows(data?.liveTools.judgementTiming).find(
    (row) =>
      Number(row.noteJudgementType) === 1 && Number(row.noteSimulateJudgement) === 6 && Number(row.assistLevel) === 0,
  );
  if (!row) return null;
  const base = Math.min(Number(row.beforeMs), Number(row.afterMs));
  baseJustWindows.set(data, base);
  return base;
}
export function resolveJustWindow(
  settings: Pick<BuildSettings, "justWindowUnit" | "justWindowPercent" | "justWindowMs">,
  data: TeamBuilderData | null,
): number {
  if (settings.justWindowUnit === "ms") return settings.justWindowMs;
  const base = justBaseWindow(data);
  return base === null ? NaN : base * (1 + settings.justWindowPercent / 100);
}
export const validJustWindowInput = (
  settings: Pick<BuildSettings, "justWindowUnit" | "justWindowPercent" | "justWindowMs">,
) => {
  const value = settings.justWindowUnit === "percent" ? settings.justWindowPercent : settings.justWindowMs;
  return Number.isFinite(value) && value >= 0 && value <= MAX_GEKISO_COUNT;
};

export function justWindowGoal(settings: Pick<BuildSettings, "justWindowMode" | "justWindowMs" | "justCoveragePercent" | "justDurationSeconds" | "justContinuousSeconds">): { minJustWindowMs?: number; justWindow?: JustWindowPolicy } {
  if (settings.justWindowMode === "off" || settings.justWindowMs <= 0) return {};
  return settings.justWindowMode === "steady" ? { minJustWindowMs: settings.justWindowMs }
    : { justWindow: { minimumMs: settings.justWindowMs, minCoverage: settings.justCoveragePercent / 100,
      minDurationMs: settings.justDurationSeconds * 1000, minContinuousMs: settings.justContinuousSeconds * 1000 } };
}

export function challengeEventForGoal(goal: Goal | null | undefined): number | null {
  if (goal?.kind === "score" || goal?.kind === "power") return goal.challengeEventId;
  return goal?.kind === "event" && goal.route === "challenge" ? goal.eventId : null;
}

export const BUILD_DRAFTS = ["free", "live", "challenge", "pt"] as const;
export type BuildDraftKind = (typeof BUILD_DRAFTS)[number];

export function fullManualGrowth(settings: BuildSettings): boolean {
  return settings.scope === "theoretical" && (settings.maxAccountBonuses || settings.manualFullGrowth);
}

export function restoreTaskDrafts(prefs: Record<string, unknown>, legacyChallengeType?: number): Record<BuildDraftKind, BuildSettings> {
  const read = (value: unknown) => value && typeof value === "object" ? value as Partial<BuildSettings> : undefined;
  const legacy = read(prefs.build);
  const free = restoreBuildSettings(read(prefs.free) ?? legacy, legacyChallengeType);
  if (free.goal === "gekiso" || free.goal === "event" || free.goal === "plan") free.goal = "score";
  const live = restoreBuildSettings(read(prefs.live) ?? (legacy?.goal === "gekiso" ? legacy : undefined), legacyChallengeType);
  live.goal = "gekiso";
  const pt = restoreBuildSettings(read(prefs.pt) ?? legacy, legacyChallengeType);
  const challenge = restoreBuildSettings(read(prefs.challenge));
  return { free, live, pt, challenge: {
    ...challenge, goal: "score", challengeRules: true, manualEventEnabled: false,
    aggregation: "individual", criterion: "max", scoreTarget: "none",
    songs: challenge.songs.slice(0, 1),
  } };
}

export function restoreBuildSettings(stored: Partial<BuildSettings> = {}, legacyChallengeType?: number): BuildSettings {
  const settings = { ...structuredClone(DEFAULT_SETTINGS), ...stored, songRules: readSongRules(stored.songRules) };
  if (stored.scopedSongAttribute !== true && settings.songRules.musicType === legacyChallengeType)
    settings.songRules.musicType = 0;
  settings.scopedSongAttribute = true;
  if (settings.minRarity === 2) settings.minRarity = 0;
  if (stored.targetRank === undefined && stored.scoreTarget === "at-least" && stored.targetScore)
    settings.targetRank = null;
  settings.maxAccountBonuses = stored.maxAccountBonuses === true;
  settings.manualFullGrowth = stored.manualFullGrowth === true;
  settings.skillRoles = readSkillRoleLimits(stored.skillRoles);
  settings.minMissionMembers = stored.minMissionMembers?.length === 3 ? [...stored.minMissionMembers] : [0, 0, 0];
  settings.justWindowUnit = stored.justWindowUnit ?? ((stored.justWindowMs ?? 0) > 0 ? "ms" : "percent");
  settings.justWindowMode = stored.justWindowMode ?? ((stored.justWindowMs ?? 0) > 0 || (stored.justWindowPercent ?? 0) > 0 ? "steady" : "off");
  settings.gekisoRanks = stored.gekisoRanks ? [...stored.gekisoRanks] : [settings.gekisoRank, settings.gekisoRank, settings.gekisoRank];
  settings.frameRate = [30, 60, 90, 120].includes(settings.frameRate) ? settings.frameRate : 60;
  // Required cards hold for this visit only.
  settings.required = { members: [], snaps: [] };
  const excludedIds = (value: unknown) => Array.isArray(value)
    ? [...new Set(value.filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0))] : [];
  settings.theoreticalExcluded = {
    members: excludedIds(stored.theoreticalExcluded?.members),
    snaps: excludedIds(stored.theoreticalExcluded?.snaps),
  };
  if (!CUSTOM_ACCURACY) settings.playMode = "ap";
  settings.gekisoSamplingMode = stored.gekisoSamplingMode === "manual" && (stored.gekisoSeeds ?? 0) !== 0 ? "manual" : "auto";
  settings.ptSamplingMode = stored.ptSamplingMode === "manual" ? "manual" : "auto";
  const { attribute, ...manualEvent } = settings.manualEvent as typeof settings.manualEvent & { attribute?: number | null };
  settings.manualEvent = { ...manualEvent, attributes: manualEvent.attributes ?? (attribute ? [attribute] : attribute === 0 ? [] : null) };
  if (stored.gekisoPlacementMode === undefined)
    settings.gekisoPlacementMode = parseOpponents(settings.gekisoOpponents).empty ? "rank" : "opponents";
  const mode = stored.goal === "event" || stored.goal === "plan" ? stored.goal : settings.rewardMode;
  if (!stored.farming) {
    const custom = mode === "event";
    settings.farming = { ...DEFAULT_FARMING,
      play: custom ? settings.route === "live" ? "solo" : settings.route : settings.ptMode,
      measure: settings.measure === "items" || custom ? settings.measure : "points",
      ptCycle: settings.ptCycle,
      ...(custom ? Object.fromEntries(Object.keys(DEFAULT_FARMING).filter(key => key in settings).map(key => [key, settings[key as keyof BuildSettings]])) : {}),
      requireGrowth: !custom, includeMemory: custom,
    };
  }
  settings.farming = { ...structuredClone(DEFAULT_FARMING), ...settings.farming, ...(CUSTOM_ACCURACY ? {} : { playMode: "ap" as const }) };
  if (settings.farming.fixedTeam) settings.farming.fixedTeam = readFormation(settings.farming.fixedTeam);
  if (settings.farming.weighted && !settings.farming.rewardPlan) settings.farming.rewardPlan = legacyRewardPlan(settings.farming);
  settings.rewardMode = mode === "plan" && !settings.manualEventEnabled ? "plan" : farmingSettings(settings).rewardMode;
  return settings;
}

/** Gekisou rewards retain the engine's AP / recorded-input contract; other play drafts survive the switch. */
export function farmingConditions(draft: FarmingSettings): FarmingSettings {
  if (draft.play !== "gekiso") return { ...draft, playMode: draft.play === "skip" ? "ap" : draft.playMode, measure: draft.play === "challenge" && draft.measure === "challenge-points" ? "points" : draft.measure };
  return { ...draft, playMode: "ap", requireGrowth: true, unknownPolicy: "min", includeMemory: false,
    measure: draft.measure === "items" ? "items" : "points", weighted: false, fullRanking: false, k: 1 };
}
export function farmingMode(draft: FarmingSettings): "recommendation" | "event" {
  const s = farmingConditions(draft);
  return (s.play !== "gekiso" || s.rewardRoomMode === "battle" && s.rewardPlayers === 5 && s.rewardOtherScore === null) && s.aggregation !== "mean" && !s.rewardPlan && (s.play === "solo" || s.play === "gekiso") && s.playMode === "ap" && s.requireGrowth && !s.includeMemory &&
    s.measure !== "challenge-points" && !s.weighted && !s.fullRanking && s.k === 1 && (s.timeLimit === null || s.play === "gekiso") ? "recommendation" : "event";
}
export function farmingSettings(settings: BuildSettings): BuildSettings {
  const draft = settings.manualEventEnabled
    ? { ...settings.farming, play: settings.farming.play === "challenge" ? "solo" as const : settings.farming.play, ptCycle: false }
    : settings.farming;
  const s = farmingConditions(draft);
  const mode = farmingMode(s);
  const selectedPlan = s.rewardPlan ?? (s.aggregation === "mean" && s.ptCycle ? legacyRewardPlan(s) : null);
  const rewardPlan = settings.manualEventEnabled && selectedPlan
    ? { ...selectedPlan, options: { ...selectedPlan.options,
        "challenge-points": { ...selectedPlan.options["challenge-points"], auto: false } } }
    : selectedPlan;
  return { ...settings, ...s, rewardPlan, rewardMode: mode, goal: "event",
    ...(draft.fixedTeam ? {
      scope: "box" as const, noSnaps: false, leader: draft.fixedTeam.members[draft.fixedTeam.leader] ?? null,
      bindings: draft.fixedTeam.members.flatMap((id, slot): [number, number | null][] =>
        id === null ? [] : [[id, draft.fixedTeam!.snaps[slot] ?? null]]),
      required: { members: [], snaps: [] },
    } : {}),
    farming: draft,
    eventId: settings.manualEventEnabled ? settings.manualEvent.templateId : settings.eventId,
    route: s.play === "solo" || s.play === "gekiso" ? "live" : s.play,
    ptMode: s.play === "gekiso" ? "gekiso" : "solo",
    unknownPolicy: s.requireGrowth ? "min" : s.unknownPolicy,
    ptCycle: s.ptCycle };
}
