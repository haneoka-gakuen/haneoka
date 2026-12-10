// L3 — GEB
// Input: 引擎请求／结果、配队数据类型、联机房各席输入和步进预算、五人 SS 参考分的谱面。
// Output: EngineCall、EngineReply（含准备就绪、执行应答、实例故障和请求结果）、停止原因及 EngineSnapshot。
// Pos: [Map](L2-2.md)；主线程与当前引擎 Worker 的消息边界。
// Effects/Dependencies: 类型声明；资源获取与计算由 client／worker 实现。
import type { TeamBuilderData } from "../data";
import type { EngineRequest, EngineResponse, Goal, SongRef, TeamSpec, RewardFloor } from "./api";
import type { MemberInput, SnapInput, UnknownPolicy } from "./box";
import type { PlayModel } from "./live";
import type { PlayerInput } from "./api";
import type { EventTeamGrowthRequest, EventTeamSearchResult } from "../../event-team-analysis";
import type { RoomSearchInput } from "../cooperative-room";

export type EvaluateRequest = {
  opponentPower?: number;
  songRules?: import("../arena").SongRules;
  sampleMetric?: "score";
  sampleOffset?: number;
  members: MemberInput[];
  snaps: SnapInput[];
  player: PlayerInput;
  unknownPolicy: UnknownPolicy;
  team: TeamSpec;
  songs: SongRef[];
  play: PlayModel;
  gekiso?: Pick<Extract<Goal, { kind: "gekiso" }>, "accuracy" | "rank" | "ranks" | "seeds" | "arena" | "minJustWindowMs" | "justWindow">;
  challengeEventId: number | null;
  event: { eventId: number; route: "live" | "challenge" | "trial" | "skip"; consumption: number; skipRank?: number; trialSettlement?: true; rewardRoom?: import("./api").RewardRoom; eventEffects?: readonly import("./master").EventEffectRow[] } | null;
};
export type SampleRequest = EvaluateRequest & { order: number; includeNotes?: boolean };
export interface SectionMetricDistribution {
  song: SongRef;
  missions: number[];
  samples: number;
  distributions: { points: number; count: number }[][];
  scores?: { score: number; count: number }[];
  scoredRanks?: number[];
  scoreReplay?: {
    factors: number[][];
    samples: [base: number, stages: [number, number, number], count: number][];
  };
}
export interface PlaySample { score: number; lowestLife: number; notes: { index: number; timeMs: number; op: number; judgementType: number }[]; judgements: number[] }

export interface RoomSsReference {
  reference: {
    roomThreshold: number;
    seats: { ranks: [number, number, number] }[];
  };
  neutralCrossing: {
    baseScore: number;
    scores: [number, number, number, number, number];
  } | null;
}

export type ExplainRequest = {
  songRules?: import("../arena").SongRules;
  arena?: import("./api").ArenaGoal;
  members: MemberInput[];
  snaps: SnapInput[];
  unknownPolicy: UnknownPolicy;
  team: TeamSpec;
  song: SongRef;
  eventOrder: string[];
  play: PlayModel;
  /** Frozen evaluation context for the selected order's input guide. */
  timing?: Pick<EvaluateRequest, "player" | "play" | "challengeEventId" | "gekiso"> & { event?: EvaluateRequest["event"] };
};
export type EngineChartSources = Record<string, { identity: TeamBuilderData["identity"]; file: string; apiBase?: string }>;
export type EngineChart = { song: SongRef; chart: Record<string, unknown> };
export type EncodedEngineChart = { song: SongRef; bytes: Uint8Array };
export type EngineCall = (
  | { type: "init"; id: number; data: string | Uint8Array; charts: EngineChartSources; module: WebAssembly.Module }
  | { type: "run"; id: number; request: EngineRequest; deferScores?: boolean; scoredSeeds?: unknown[]; cooperativeFloor?: boolean; initialFloor?: number; initialReward?: RewardFloor; reportRankChecks?: boolean }
  | { type: "floor"; id: number; value: number; reward?: RewardFloor }
  | { type: "growth"; id: number; request: EngineRequest }
  | { type: "eventGrowth"; id: number; request: EventTeamGrowthRequest; paused?: boolean }
  | { type: "eventGrowthPage"; id: number; page: number; paused?: boolean }
  | { type: "roomStart"; id: number; request: RoomSearchInput; songs: SongRef[]; maxWork: number; budgetMs: number }
  | { type: "roomStep"; id: number; searchId: number; maxWork: number; budgetMs: number }
  | { type: "roomSsReference"; id: number; song: SongRef }
  | { type: "pauseEventGrowth"; id: number; paused: boolean }
  | { type: "pauseSectionSearch"; id: number }
  | { type: "evaluate"; id: number; request: EvaluateRequest }
  | { type: "sectionMetrics"; id: number; request: EvaluateRequest }
  | { type: "sample"; id: number; request: SampleRequest }
  | { type: "explain"; id: number; request: ExplainRequest }
  | { type: "charts"; id: number; songs: SongRef[] }) & {
    loadedCharts?: EngineChart[];
    loadedChartBytes?: EncodedEngineChart[];
  };
export type EngineReply =
  | { type: "started"; id: number }
  | { type: "fatal"; message: string }
  | { type: "phase"; id: number; phase: "network" | "computation" }
  | { type: "snapshot"; id: number; snapshot: EngineSnapshot }
  | { type: "eventGrowth"; id: number; result: EventTeamSearchResult }
  | { type: "ready"; id: number; chartCacheLimit?: number; cooperativeFloor?: boolean; cooperativeReward?: boolean }
  | { type: "progress"; id: number; done: number; total: number }
  | { type: "checkedTeams"; id: number; song: SongRef | null; count: number }
  | { type: "result"; id: number; result: unknown; scoredSeeds?: unknown[]; cachedCharts?: string[] }
  | { type: "error"; id: number; message: string };

export type StopReason = "complete" | "budget" | "cancelled" | "error";
export interface EngineSnapshot {
  requestId: string;
  contextKey: string;
  response: EngineResponse;
  coverage: { completed: number; total: number };
  stopReason?: StopReason;
}
