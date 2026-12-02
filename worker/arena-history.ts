// L3 — GEB
// Input: Arena board, profile lookup or requested analysis panel.
// Output: Cacheable board and player history, score samples, teams and population.
// Pos: [Map](L2.md); read-only Arena analysis API.
// Effects/Dependencies: Reuses the shared index, staged history and stored payloads. Never requests game collection.
import { ARENA_HISTORY_RANKS, arenaPlayerHistoryKey, arenaPlayerHistoryShard, type ArenaHistoryBoard,
  type ArenaPlayerPoint, type ArenaTimelineDto } from "../src/lib/arena-history";
import { profileRegion, type ArenaRankingRowDto, type GameRecordsRegion } from "../src/lib/game-records";
import { analyzeEventCards } from "../src/lib/event-card-analysis";
import { readEventRankArchive, type EventRankPoint } from "./event-rank-archive";
import { officialHostModule } from "./official-host";
import { readOfficialArenaLatest, readOfficialArenaPopulation, type OfficialRankingStoreBindings } from "./official-ranking-store";
import { findRankingProfileWindow, readIndexedRankingPlayers } from "./ranking-search";

async function playerHistory(env: OfficialRankingStoreBindings, board: ArenaHistoryBoard, id: string): Promise<ArenaTimelineDto> {
  const [region, seasonId, bandId] = board;
  const [archive, hot, latest] = await Promise.all([
    env.OFFICIAL_RANKING_DATA?.get(arenaPlayerHistoryKey(board, arenaPlayerHistoryShard(id))),
    officialHostModule<ArenaPlayerPoint[]>(env, "history", "arenaHistory", board, id).catch(() => []),
    findRankingProfileWindow(env.DB!, region, { seasonId, bandId }, id),
  ]);
  if (archive && archive.size > 8 * 1024 * 1024) throw new Error("arena_player_archive_size");
  const payload = archive?.httpMetadata?.contentEncoding === "gzip"
    ? archive.body.pipeThrough(new DecompressionStream("gzip")) : archive?.body;
  const indexed = latest?.cachedPlayer ? JSON.parse(latest.cachedPlayer) as { rank: number; point: number } : null;
  const saved = payload ? (await new Response(payload).json<Record<string, ArenaPlayerPoint[]>>())[id] ?? [] : [];
  const points = new Map<number, ArenaPlayerPoint>();
  for (const sample of [...saved, ...hot]) points.set(sample[0], sample);
  if (indexed && latest) points.set(latest.observedAtMs, [latest.observedAtMs, indexed.rank, indexed.point]);
  return { player: [...points.values()].sort(([a], [b]) => a - b) };
}

async function boardHistory(env: OfficialRankingStoreBindings, board: ArenaHistoryBoard): Promise<ArenaTimelineDto> {
  const [region, season, band] = board;
  const [saved, hot, latest] = await Promise.all([
    env.OFFICIAL_RANKING_DATA ? readEventRankArchive(env.OFFICIAL_RANKING_DATA, [region, season, "arena", band, 1]) : null,
    officialHostModule<{ cutoffs: EventRankPoint[] }>(env, "history", "arenaHistory", board).catch(() => null),
    env.DB!.prepare(`SELECT observed_at_ms AS at,players_json AS players FROM official_ranking_search_windows
      WHERE region=? AND board_key=? AND start_rank=1`).bind(region, `arena/${season}/${band}`)
      .first<{ at: number; players: string }>(),
  ]);
  const points = new Map<number, (string | null)[]>();
  for (const [at, scores] of [...saved?.archive.points ?? [], ...hot?.cutoffs ?? []]) points.set(at, scores);
  const rows = latest ? JSON.parse(latest.players) as { rank: number; point: number }[] : [];
  if (latest && !points.has(latest.at)) {
    const index = new Map(rows.map(({ rank, point }) => [rank, point]));
    points.set(latest.at, ARENA_HISTORY_RANKS.map((rank) => index.has(rank) ? String(index.get(rank)) : null));
  }
  return {
    cutoffs: [...points].sort(([a], [b]) => a - b).map(([atMs, scores]) => ({ atMs, scores })),
    ...(latest && rows.length ? {
      standings: { atMs: latest.at, points: rows.slice(0, 100).map(({ point }) => Number.isSafeInteger(point) ? point : null) },
    } : {}),
  };
}

type ArenaRow = (value: unknown, position: number, region: GameRecordsRegion) => ArenaRankingRowDto;

async function boardDetail(env: OfficialRankingStoreBindings, [region, season, band]: ArenaHistoryBoard,
  detail: "lineups" | "tiers", arenaRow: ArenaRow): Promise<ArenaTimelineDto> {
  if (detail === "tiers") {
    const record = await readOfficialArenaPopulation(env, region, season, band);
    return record ? { population: {
      observedAtMs: record.observedAtMs, total: record.maxRank, atLeast: record.atLeast,
    } } : {};
  }
  const window = await readOfficialArenaLatest(env, region, season, band, 1);
  if (!window?.players?.length) return {};
  const rows = window.players.slice(0, 100).map((value, index) => arenaRow(value, index + 1, region));
  return { teams: analyzeEventCards({
    value: band, label: "",
    snapshot: { rows, observedAtMs: window.observedAtMs, fetchedAtMs: window.observedAtMs },
  }, [], []) };
}

export async function arenaHistoryResponse(request: Request, ctx: ExecutionContext, url: URL,
  env: OfficialRankingStoreBindings, board: ArenaHistoryBoard, arenaRow: ArenaRow) {
  const profileId = url.searchParams.get("profileId");
  const query = url.searchParams.get("query")?.trim();
  const detail = url.searchParams.get("detail");
  const reply = (body: unknown, status = 200, maxAge = 0) => new Response(
    request.method === "HEAD" ? null : JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      },
    });
  if ([...url.searchParams.keys()].length > 1 || [...url.searchParams.keys()].some((key) => !["profileId", "query", "detail"].includes(key))
    || (detail !== null && detail !== "lineups" && detail !== "tiers")
    || (profileId !== null && profileRegion(profileId) !== board[0])
    || (query !== undefined && (!query || query.length > 40)))
    return reply({ error: { kind: "invalid_request" } }, 400);
  if (!env.DB) return reply({ error: { kind: "unavailable" } }, 503);
  const key = new Request(url.href, { method: "GET" });
  const hit = await caches.default.match(key).catch(() => undefined);
  if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;
  const [region, season, band] = board;
  if (!(await env.DB.prepare(`SELECT 1 AS present FROM official_arena_window_metadata
    WHERE region=? AND season_id=? AND band_id=? AND start_rank=1
    UNION ALL SELECT 1 FROM official_arena_finals WHERE region=? AND board_key=? AND snapshot_id IS NOT NULL
    LIMIT 1`).bind(region, season, band, region, `arena/${season}/${band}/1`).first()))
    return reply({ cutoffs: [], player: [], matches: [] }, 200, 60);
  const data = detail ? await boardDetail(env, board, detail, arenaRow) : query
    ? { matches: (await readIndexedRankingPlayers(env.DB, region, `arena/${season}/${band}`,
      Number.MAX_SAFE_INTEGER, query, 0, profileRegion(query) !== null, 24)).matches }
    : profileId ? await playerHistory(env, board, profileId) : await boardHistory(env, board);
  const maxAge = detail ? 300 : profileId || query ? 120 : 180;
  if (request.method === "HEAD") return reply(data, 200, maxAge);
  const response = reply(data, 200, maxAge);
  ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => undefined));
  return response;
}
