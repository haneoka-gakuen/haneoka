// L3 — GEB
// Input: Approved collector publications and public game accounts on a community profile.
// Output: A single indexed summary read and idempotent changed-row writes to the game records database.
// Pos: [Map](L2.md); persisted projections for public profile rankings.
// Effects/Dependencies: Uses the existing collector authorization boundary and D1 bindings.
import { profileRegion } from "../src/lib/game-records";
import type { ProfileRanking } from "../src/lib/profile-rankings";

const kinds = new Set(["arena", "event-total", "event-point", "event-challenge"]);
const decimal = /^[1-9][0-9]{0,18}$/u;

export async function publicRankingAccounts(db: D1Database, after: string) {
  const { results } = await db.prepare(`SELECT DISTINCT external_account_id AS profileId FROM community_game_account
    WHERE provider='our-notes' AND visibility='public' AND deleted_at IS NULL AND verification_status<>'revoked'
      AND external_account_id>? AND length(external_account_id)=11
    ORDER BY external_account_id LIMIT 501`).bind(after).all<{ profileId: string }>();
  return {
    ids: results.slice(0, 500).map(({ profileId }) => profileId).filter((id) => profileRegion(id) !== null),
    next: results.length > 500 ? results[499]!.profileId : null,
  };
}

function validRanking(value: unknown): value is ProfileRanking {
  if (!value || typeof value !== "object") return false;
  const row = value as ProfileRanking;
  return kinds.has(row.kind) && typeof row.id === "string" && decimal.test(row.id)
    && (row.detailId === undefined || typeof row.detailId === "string" && decimal.test(row.detailId))
    && (row.musicId === undefined || row.kind === "event-challenge" && typeof row.musicId === "string" && decimal.test(row.musicId))
    && Number.isSafeInteger(row.startAtMs) && Number.isSafeInteger(row.observedAtMs)
    && (row.endAtMs === undefined || Number.isSafeInteger(row.endAtMs) && row.endAtMs > row.startAtMs)
    && Number.isSafeInteger(row.rank) && row.rank > 0 && typeof row.score === "string" && /^[0-9]{1,30}$/u.test(row.score)
    && typeof row.final === "boolean";
}

export async function saveProfileRankings(db: D1Database, rows: unknown): Promise<boolean> {
  if (!Array.isArray(rows) || rows.length > 64) return false;
  const statements: D1PreparedStatement[] = [];
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !profileRegion(row.id)
      || !Array.isArray(row.rankings) || row.rankings.length > 8192 || !row.rankings.every(validRanking)) return false;
    const json = JSON.stringify(row.rankings);
    if (json.length > 1_048_576) return false;
    statements.push(db.prepare(`INSERT INTO game_profile_rankings(profile_id,rankings_json) VALUES (?,?)
      ON CONFLICT(profile_id) DO UPDATE SET rankings_json=excluded.rankings_json
      WHERE rankings_json IS NOT excluded.rankings_json`).bind(row.id, json));
  }
  if (statements.length) await db.batch(statements);
  return true;
}

export async function readProfileRankings(db: D1Database, ids: readonly string[], request: Request, ctx: ExecutionContext) {
  const unique = [...new Set(ids)].filter((id) => profileRegion(id) !== null).sort();
  if (!unique.length) return new Map<string, ProfileRanking[]>();
  const key = new URL("/api/internal/cache/profile-rankings/v1", request.url);
  key.searchParams.set("ids", unique.join(","));
  const hit = await caches.default.match(key.toString()).catch(() => undefined);
  if (hit) return new Map(await hit.json<Array<[string, ProfileRanking[]]>>());
  const { results } = await db.prepare(`SELECT profile_id AS id,rankings_json AS data FROM game_profile_rankings
    WHERE profile_id IN (${unique.map(() => "?").join(",")})`).bind(...unique).all<{ id: string; data: string }>();
  const entries = results.map(({ id, data }): [string, ProfileRanking[]] => [id, JSON.parse(data) as ProfileRanking[]]);
  ctx.waitUntil(caches.default.put(key.toString(), new Response(JSON.stringify(entries), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
  })).catch(() => undefined));
  return new Map(entries);
}
