// L3 — GEB
// Input: Official Arena observations and a region, season and league.
// Output: Chart milestones, player and board samples, aggregate details and deterministic archive keys.
// Pos: [Map](L2-2.md); shared Arena history contract.
// Effects/Dependencies: Pure types and identifiers.
import type { GameRecordsRegion, RankingPlayerMatchDto } from "./game-records.ts";
import type { EventCardAnalysis } from "./event-card-analysis.ts";

export type ArenaHistoryBoard = [region: GameRecordsRegion, season: string, band: string];
export type ArenaPlayerPoint = [atMs: number, rank: number, point: number];
export type ArenaCutoffPoint = { atMs: number; scores: (string | null)[] };

export const ARENA_HISTORY_RANKS = [1, 10, 50, 100] as const;

export function arenaTimelinePath([region, season, band]: ArenaHistoryBoard, params = new URLSearchParams()) {
  return `/api/v1/game/records/${region}/arena/seasons/${season}/leagues/${band}/timeline${params.size ? `?${params}` : ""}`;
}

export interface ArenaTimelineDto {
  cutoffs?: ArenaCutoffPoint[];
  standings?: { atMs: number; points: (number | null)[] };
  player?: ArenaPlayerPoint[];
  matches?: RankingPlayerMatchDto[];
  teams?: EventCardAnalysis;
  population?: {
    observedAtMs: number;
    total: number;
    atLeast: { threshold: number; count: number }[];
  };
}

export function arenaPlayerHistoryKey([region, season, band]: ArenaHistoryBoard, shard: number) {
  return `official/3/${region}/arena-players/${season}/${band}/${shard}.json`;
}

export const ARENA_PLAYER_HISTORY_SHARDS = 16;
export const arenaPlayerHistoryShard = (id: string) => Number(id) % ARENA_PLAYER_HISTORY_SHARDS;
