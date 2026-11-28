// L3 — GEB
// Input: A game records region and a song id at build time.
// Output: The public song ranking as last published, or null when it cannot be read.
// Pos: [Map](L2-2.md); lets prerendered ranking pages show real ranks before the browser refreshes them.
// Effects/Dependencies: Reads the public game records API once per region and song per build; never fails the build.
import type { GameRankingDto } from "../lib/game-records";

const ORIGIN = (process.env.STATIC_CATALOG_ORIGIN || "https://haneoka.org").replace(/\/+$/u, "");
const snapshots = new Map<string, Promise<GameRankingDto | null>>();

export function songRankingSnapshot(region: string, songId: string): Promise<GameRankingDto | null> {
  const key = `${region}:${songId}`;
  let pending = snapshots.get(key);
  if (!pending) {
    pending = fetch(`${ORIGIN}/api/v1/game/records/${region}/songs/${encodeURIComponent(songId)}/ranking`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const value = (await response.json()) as GameRankingDto;
        return Array.isArray(value.rows) && value.rows.length ? { ...value, rows: value.rows.slice(0, 100) } : null;
      })
      .catch(() => null);
    snapshots.set(key, pending);
  }
  return pending;
}
