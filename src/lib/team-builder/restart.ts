// L3 — GEB
// Input: A result's score-rank counts over its skill orders and the engine's payout at each rank.
// Output: What a play that is restarted until a rank earns, how often it reaches that rank, and the automatic rank.
// Pos: [Map](L2-2.md); prices restarting below a rank, which costs nothing because a live left before its result is refunded.
// Effects/Dependencies: Pure; uses only the engine's own rank payouts, so every reward stays the client's settlement.
import { isPlayerScoreRank, type EngineHit } from "./engine/api";

/** Below this, a rank is too rare to restart for. */
export const DEFAULT_RESTART_CHANCE = 0.25;

export interface RestartValue {
  rank: number;
  /** Share of plays that reach the rank or better. */
  chance: number;
  /** Plays started per completed play. */
  tries: number;
  /** Per completed play: the primary reward, the other reward and challenge points. */
  direct: number;
  other: number;
  cp: number;
  /** Comparison value: the primary reward plus challenge points at the result's own conversion rate. */
  value: number;
}

const counts = (hit: EngineHit) => Object.entries(hit.score?.ranks ?? {}).map(([rank, count]) => [Number(rank), count] as const);

/** The highest rank that at least `chance` of plays reach. */
export function automaticRestartRank(hit: EngineHit, chance = DEFAULT_RESTART_CHANCE): number | null {
  const rows = counts(hit).sort((a, b) => b[0] - a[0]);
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  if (!total) return null;
  let reached = 0;
  for (const [rank, count] of rows) {
    if (!isPlayerScoreRank(rank)) continue;
    reached += count;
    if (reached / total >= chance) return rank;
  }
  return null;
}

export function restartValue(hit: EngineHit, rank: number): RestartValue | null {
  const payouts = hit.event?.rankPayouts;
  const rows = counts(hit);
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  if (!payouts || !total) return null;
  const kept = rows.filter(([value]) => value >= rank);
  const reached = kept.reduce((sum, [, count]) => sum + count, 0);
  if (!reached || kept.some(([value]) => !payouts[String(value)])) return null;
  const average = (index: 0 | 1 | 2) => kept.reduce((sum, [value, count]) => sum + payouts[String(value)]![index] * count, 0) / reached;
  const direct = average(0), other = average(1), cp = average(2);
  const event = hit.event!;
  const converted = (event.convertedMean ?? 0) > 0 && event.challengePoints > 0 ? event.convertedMean! / event.challengePoints : 0;
  return { rank, chance: reached / total, tries: total / reached, direct, other, cp, value: direct + cp * converted };
}
