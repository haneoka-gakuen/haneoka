// L3 — GEB
// Input: Observations of public, region-bound game profile IDs in saved leaderboards.
// Output: Compact profile ranking records that retain the board and final/observed state.
// Pos: [Map](L2-2.md); public game-account record contract.
// Effects/Dependencies: Shared type for the collector, Worker and profile view.
export interface ProfileRanking {
  kind: "arena" | "event-total" | "event-point" | "event-challenge";
  id: string;
  detailId?: string;
  musicId?: string;
  startAtMs: number;
  endAtMs?: number;
  observedAtMs: number;
  rank: number;
  score: string;
  final: boolean;
}
