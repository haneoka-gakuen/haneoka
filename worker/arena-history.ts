// L3 — GEB
// Input: Arena board, profile lookup or requested analysis panel.
// Output: Cacheable board and player history, score samples, teams and population.
// Pos: [Map](L2.md); read-only Arena analysis API.
// Effects/Dependencies: Reads compact history and bounded daily snapshots. Caches the daily projection per ranking window.
import { ARENA_HISTORY_RANKS, arenaHistoryCutoffs, arenaHistoryRows, arenaPlayerHistoryKey, arenaPlayerHistoryShard,
  type ArenaHistoryBoard, type ArenaHistoryRow, type ArenaPlayerPoint, type ArenaTimelineDto } from "../src/lib/arena-history";
import { profileRegion, type ArenaRankingRowDto, type GameRecordsRegion } from "../src/lib/game-records";
import { analyzeEventCards } from "../src/lib/event-card-analysis";
import type { OfficialArenaObservation } from "../src/lib/official-ranking";
import { EVENT_RANK_DAY_MS, EVENT_RANK_JST_MS, readEventRankArchive } from "./event-rank-archive";
import { readOfficialHotArenaHistory } from "./official-host";
import { readOfficialArenaLatest, readOfficialArenaPopulation, readOfficialPayload, type OfficialRankingStoreBindings } from "./official-ranking-store";
import { findRankingProfileWindow, readIndexedRankingPlayers } from "./ranking-search";

type ArenaDailyWindow = { at: number; rows: ArenaHistoryRow[] };
type ArenaDailyReference = { at: number; key: string; hash: string; snapshotId: string };
const dayOf = (at: number) => Math.floor((at + EVENT_RANK_JST_MS) / EVENT_RANK_DAY_MS);
const DAILY_INDEX_LIMIT = 36;
const DAILY_PAYLOAD_LIMIT = 12;

async function dailyWindows(env: OfficialRankingStoreBindings, ctx: ExecutionContext,
  origin: string, [region, seasonId, bandId]: ArenaHistoryBoard, startRank: number, coveredDays = new Set<number>()): Promise<ArenaDailyWindow[]> {
  if (!env.OFFICIAL_RANKING_DATA) return [];
  const day = dayOf(Date.now());
  const key = new URL(`/__cache/arena-daily/v1/${region}/${seasonId}/${bandId}/${startRank}/${day}`, origin);
  const covered = [...coveredDays].filter((value) => value < day).sort((a, b) => a - b);
  if (covered.length) key.searchParams.set("covered", covered.join(","));
  const cached = await caches.default.match(key.href).catch(() => undefined);
  if (cached) return cached.json<ArenaDailyWindow[]>();

  const { results } = await env.DB!.prepare(`SELECT observed_at_ms AS at,payload_key AS key,payload_hash AS hash,snapshot_id AS snapshotId
    FROM official_ranking_daily WHERE region=? AND board_key=? AND day<? ORDER BY day DESC LIMIT ?`)
    .bind(region, `arena/${seasonId}/${bandId}/${startRank}`, day, DAILY_INDEX_LIMIT).all<ArenaDailyReference>();
  const missing = results.filter(({ at }) => !coveredDays.has(dayOf(at)));
  const distinct = [...new Map(missing.map((row) => [row.snapshotId, row])).values()];
  // Keep both ends of the retained season while limiting payload reads on a cold cache.
  const selected = distinct.length <= DAILY_PAYLOAD_LIMIT ? distinct
    : Array.from({ length: DAILY_PAYLOAD_LIMIT }, (_, index) =>
      distinct[Math.round(index * (distinct.length - 1) / (DAILY_PAYLOAD_LIMIT - 1))]!);
  const samples: ArenaDailyWindow[] = [];
  const batches = new Map<string, Record<string, string>>();
  for (const { at, key: payloadKey, hash, snapshotId } of selected) {
    const observation = await readOfficialPayload<OfficialArenaObservation>(env, payloadKey, hash, batches).catch(() => null);
    if (observation?.players && !observation.error && observation.snapshotId === snapshotId &&
        observation.region === region && observation.seasonId === seasonId &&
        observation.bandId === bandId && observation.startRank === startRank) {
      samples.push({ at, rows: arenaHistoryRows(observation.players, startRank) });
    }
  }
  const maxAge = samples.length === selected.length ? 3600 : 180;
  ctx.waitUntil(caches.default.put(key.href, Response.json(samples, {
    headers: { "Cache-Control": `public, max-age=${maxAge}` },
  })).catch(() => undefined));
  return samples;
}

async function playerHistory(env: OfficialRankingStoreBindings, ctx: ExecutionContext, origin: string, board: ArenaHistoryBoard, id: string): Promise<ArenaTimelineDto> {
  const [region, seasonId, bandId] = board;
  const [archive, hot, latest] = await Promise.all([
    env.OFFICIAL_RANKING_DATA?.get(arenaPlayerHistoryKey(board, arenaPlayerHistoryShard(id))),
    readOfficialHotArenaHistory(env, board, id).catch(() => []),
    findRankingProfileWindow(env.DB!, region, { seasonId, bandId }, id),
  ]);
  if (archive && archive.size > 8 * 1024 * 1024) throw new Error("arena_player_archive_size");
  const payload = archive?.httpMetadata?.contentEncoding === "gzip"
    ? archive.body.pipeThrough(new DecompressionStream("gzip")) : archive?.body;
  const indexed = latest?.cachedPlayer ? JSON.parse(latest.cachedPlayer) as { rank: number; point: number } : null;
  const saved = payload ? (await new Response(payload).json<Record<string, ArenaPlayerPoint[]>>())[id] ?? [] : [];
  const points = new Map<number, ArenaPlayerPoint>();
  for (const sample of [...saved, ...hot]) points.set(sample[0], sample);
  if (latest && points.size < 2) {
    for (const { at, rows } of await dailyWindows(env, ctx, origin, board, latest.startRank)) {
      const player = rows.find(([profileId]) => profileId === id);
      if (player && !points.has(at)) points.set(at, [at, player[1], player[2]]);
    }
  }
  if (indexed && latest) points.set(latest.observedAtMs, [latest.observedAtMs, indexed.rank, indexed.point]);
  return { player: [...points.values()].sort(([a], [b]) => a - b) };
}

async function boardHistory(env: OfficialRankingStoreBindings, ctx: ExecutionContext, origin: string, board: ArenaHistoryBoard): Promise<ArenaTimelineDto> {
  const [region, season, band] = board;
  const [saved, hot, latest] = await Promise.all([
    env.OFFICIAL_RANKING_DATA ? readEventRankArchive(env.OFFICIAL_RANKING_DATA, [region, season, "arena", band, 1]) : null,
    readOfficialHotArenaHistory(env, board).catch(() => null),
    env.DB!.prepare(`SELECT observed_at_ms AS at,players_json AS players FROM official_ranking_search_windows
      WHERE region=? AND board_key=? AND start_rank=1`).bind(region, `arena/${season}/${band}`)
      .first<{ at: number; players: string }>(),
  ]);
  const points = new Map<number, (string | null)[]>();
  for (const [at, scores] of [...saved?.archive.points ?? [], ...hot?.cutoffs ?? []]) points.set(at, scores);
  const compactDays = new Set([...points.keys()].map(dayOf));
  for (const { at, rows } of await dailyWindows(env, ctx, origin, board, 1, compactDays)) {
    if (rows.length) points.set(at, arenaHistoryCutoffs(rows));
  }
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
    UNION ALL SELECT 1 FROM official_ranking_daily WHERE region=? AND board_key=?
    LIMIT 1`).bind(region, season, band, region, `arena/${season}/${band}/1`, region, `arena/${season}/${band}/1`).first()))
    return reply({ cutoffs: [], player: [], matches: [] }, 200, 60);
  const data = detail ? await boardDetail(env, board, detail, arenaRow) : query
    ? { matches: (await readIndexedRankingPlayers(env.DB, region, `arena/${season}/${band}`,
      Number.MAX_SAFE_INTEGER, query, 0, profileRegion(query) !== null, 24)).matches }
    : profileId ? await playerHistory(env, ctx, url.origin, board, profileId) : await boardHistory(env, ctx, url.origin, board);
  const maxAge = detail ? 300 : profileId || query ? 120 : 180;
  if (request.method === "HEAD") return reply(data, 200, maxAge);
  const response = reply(data, 200, maxAge);
  ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => undefined));
  return response;
}
