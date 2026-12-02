// L3 — GEB
// Input: The visible account roster and current or retained final leaderboard pointers in the collector database.
// Output: One compact history per matched game account, published to the site's records database.
// Pos: [Map](../../L2.md); collector-side public ranking summaries.
// Effects/Dependencies: Bounded local SQLite work and reads of retained payloads when a compact index is unavailable.
import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { profileRegion, type GameRecordsRegion } from "../../../src/lib/game-records.ts";
import { exactEventScore } from "../../../src/lib/game-event-history.ts";
import { OFFICIAL_ARENA_FINAL_GRACE_MS, OFFICIAL_EVENT_QUERY_GRACE_MS, type OfficialCatalog } from "../../../src/lib/official-ranking.ts";
import type { ProfileRanking } from "../../../src/lib/profile-rankings.ts";

type Source = {
  region: GameRecordsRegion;
  board: string;
  snapshotId: string;
  key: string;
  hash: string;
  observedAtMs: number;
  startAtMs: number;
  endAtMs: number | null;
  final: number;
  eventJson: string | null;
};
type Player = { id: string; rank: number; score: string };
type Board = Pick<ProfileRanking, "kind" | "id" | "detailId"> & { start: number; searchKey?: string };
type ReadPlayers = (key: string, hash: string,
  batches: Map<string, Record<string, string>>) => Promise<{ players: Record<string, unknown>[] }>;
const PUBLISH_MS = 15 * 60_000;
const FRESH_WINDOW_LIMIT = 96;
const PAYLOAD_LIMIT = 8;
const sourced = (alias: string) => `${alias}.region,${alias}.snapshot_id AS snapshotId,${alias}.payload_key AS key,${alias}.payload_hash AS hash,${alias}.observed_at_ms AS observedAtMs`;

function boardOf(key: string): Board {
  const [type, id, group, fourth] = key.split("/") as [string, string, string, string];
  if (type === "arena") return { kind: "arena", id, detailId: group, start: Number(fourth), searchKey: `arena/${id}/${group}` };
  if (type === "event-window") return { kind: "event-point", id, start: Number(group), searchKey: `event/${id}` };
  if (group === "challenge") return { kind: "event-challenge", id, detailId: fourth, start: 1 };
  return { kind: group === "point" ? "event-point" : "event-total", id, start: 1 };
}

function normalizedPlayers(rows: Array<Record<string, unknown>>, board: Board, compact: boolean): Player[] {
  let previous: string | null = null;
  let lastRank = 0;
  return rows.flatMap((row, index) => {
    const profile = (row.profile ?? row.player_data ?? row.playerData) as Record<string, unknown> | undefined;
    const id = String(compact ? row.profileId ?? "" : profile?.profile_id ?? profile?.profileId ?? "");
    const score = exactEventScore(row.point ?? row.score ?? 0);
    const starts = board.start + index;
    const tied = !compact && (board.kind === "event-challenge" || board.kind === "event-total") && score === previous;
    const rank = tied ? lastRank : Number(row.rank ?? starts);
    previous = score;
    lastRank = rank;
    return profileRegion(id) && Number.isSafeInteger(rank) && rank > 0 && score !== null ? [{ id, rank, score }] : [];
  });
}

const identity = (region: GameRecordsRegion, board: string) => `${region}/${board}`;
type SeenRanking = { entry: ProfileRanking; checkedAtMs: number };
const priority = (old: SeenRanking, next: SeenRanking) =>
  Number(next.entry.final) - Number(old.entry.final) || next.checkedAtMs - old.checkedAtMs || old.entry.rank - next.entry.rank;

export class ProfileRankings {
  private readonly db: DatabaseSync;
  private readonly readPlayers: ReadPlayers;
  private readonly origin: string;
  private readonly token: string;
  private ids = new Set<string>();
  private rosterAt = 0;
  private publishedAt = 0;
  private sourceOffset = 0;
  private updating = false;
  private retryAt = new Map<string, number>();

  constructor(db: DatabaseSync, origin: string, token: string, readPlayers: ReadPlayers) {
    this.db = db;
    this.readPlayers = readPlayers;
    this.origin = origin;
    this.token = token;
    db.exec(`CREATE TABLE IF NOT EXISTS _profile_ranking_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS _profile_ranking_sources(key TEXT PRIMARY KEY,stamp TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS _profile_ranking_payloads(key TEXT PRIMARY KEY,hash TEXT NOT NULL,players TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS _profile_ranking_values(
        source TEXT NOT NULL, profile_id TEXT NOT NULL, data TEXT NOT NULL, checked_at_ms INTEGER NOT NULL,
        PRIMARY KEY (source,profile_id)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS _profile_ranking_sent(profile_id TEXT PRIMARY KEY,digest TEXT NOT NULL);`);
    const roster = db.prepare("SELECT value FROM _profile_ranking_metadata WHERE key='roster'").get()?.value;
    if (typeof roster === "string") this.ids = new Set(JSON.parse(roster) as string[]);
  }

  private async request(path: string, body?: unknown) {
    const url = new URL(`/api/internal/official-host/${path}`, this.origin);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`profile_rankings_${response.status}`);
    return response;
  }

  private async refreshRoster(now: number) {
    if (now - this.rosterAt < PUBLISH_MS) return;
    const next = new Set<string>();
    let after: string | null = "";
    do {
      const response = await this.request(`profile-ranking-accounts?after=${encodeURIComponent(after)}`);
      const page = await response.json() as { ids: string[]; next: string | null };
      for (const id of page.ids) next.add(id);
      after = page.next;
    } while (after !== null);
    this.db.exec("BEGIN");
    try {
      if ([...next].some((id) => !this.ids.has(id))) this.db.exec("DELETE FROM _profile_ranking_sources");
      const remove = this.db.prepare("DELETE FROM _profile_ranking_values WHERE profile_id=?");
      for (const id of this.ids) if (!next.has(id)) remove.run(id);
      this.db.prepare(`INSERT INTO _profile_ranking_metadata VALUES ('roster',?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value`)
        .run(JSON.stringify([...next]));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.ids = next;
    this.rosterAt = now;
  }

  private sources(now: number): Map<string, Source> {
    const current = this.db.prepare(`
      SELECT ${sourced("m")},'arena/'||m.season_id||'/'||m.band_id||'/'||m.start_rank AS board,
        COALESCE(json_extract(f.arena_json,'$.startAtMs'),m.observed_at_ms) AS startAtMs,
        json_extract(f.arena_json,'$.rankingEndAtMs') AS endAtMs,0 AS final,NULL AS eventJson
      FROM official_arena_window_metadata AS m LEFT JOIN official_arena_finals AS f
        ON f.region=m.region AND f.board_key='arena/'||m.season_id||'/'||m.band_id||'/1'
      UNION ALL SELECT ${sourced("m")},'event-window/'||m.event_id||'/'||m.start_rank,
        COALESCE(json_extract(f.event_json,'$.startAtMs'),m.observed_at_ms),json_extract(f.event_json,'$.endAtMs'),0,NULL
      FROM official_event_window_metadata AS m LEFT JOIN official_ranking_finals AS f
        ON f.region=m.region AND f.board_key='event/'||m.event_id||'/point/'
      UNION ALL SELECT ${sourced("o")},'event/'||o.event_id||'/'||
        CASE WHEN o.board_kind='challenge' AND o.challenge_id='point' THEN 'point/' ELSE o.board_kind||'/'||o.challenge_id END,
        COALESCE(json_extract(f.event_json,'$.startAtMs'),o.observed_at_ms),json_extract(f.event_json,'$.endAtMs'),0,
        CASE WHEN o.board_kind='challenge' AND o.challenge_id<>'point' THEN f.event_json END
      FROM official_ranking_board_status AS b JOIN official_ranking_observations AS o ON o.cursor=b.last_success_cursor
      LEFT JOIN official_ranking_finals AS f ON f.region=o.region AND f.board_key='event/'||o.event_id||'/'||
        CASE WHEN o.board_kind='challenge' AND o.challenge_id='point' THEN 'point/' ELSE o.board_kind||'/'||o.challenge_id END
      WHERE o.error IS NULL AND (o.challenge_id<>'point' OR NOT EXISTS (
        SELECT 1 FROM official_event_window_metadata AS m WHERE m.region=o.region AND m.event_id=o.event_id AND m.start_rank=1))`
    ).all() as unknown as Source[];
    const finals = this.db.prepare(`
      SELECT ${sourced("f")},f.board_key AS board,json_extract(f.arena_json,'$.startAtMs') AS startAtMs,
        json_extract(f.arena_json,'$.rankingEndAtMs') AS endAtMs,1 AS final,NULL AS eventJson
      FROM official_arena_finals AS f WHERE f.board_key LIKE 'arena/%' AND f.snapshot_id IS NOT NULL AND f.due_at_ms<=?
      UNION ALL SELECT ${sourced("f")},f.board_key,json_extract(f.event_json,'$.startAtMs'),json_extract(f.event_json,'$.endAtMs'),1,
        CASE WHEN f.board_key LIKE 'event/%/challenge/%' THEN f.event_json END
      FROM official_ranking_finals AS f WHERE f.snapshot_id IS NOT NULL AND json_extract(f.event_json,'$.endAtMs')<=?
        AND (f.board_key NOT LIKE 'event/%/point/' OR NOT EXISTS (
          SELECT 1 FROM official_ranking_finals AS w WHERE w.region=f.region AND w.board_key='event-window/'||f.event_id||'/1'
            AND w.snapshot_id IS NOT NULL))`
    ).all(now - OFFICIAL_ARENA_FINAL_GRACE_MS, now - OFFICIAL_EVENT_QUERY_GRACE_MS) as unknown as Source[];
    return new Map([...current, ...finals].map((row) => [identity(row.region, row.board), row]));
  }

  private applySource(key: string, stamp: string, source: Source, board: Board, players: Player[]) {
    const event = source.eventJson ? JSON.parse(source.eventJson) as OfficialCatalog["event"] : null;
    const musicId = event?.challenges.find(({ id }) => id === board.detailId)?.musicId;
    const startAtMs = source.startAtMs ?? source.observedAtMs;
    this.db.exec("BEGIN");
    try {
      const previous = new Map(this.db.prepare("SELECT profile_id,data FROM _profile_ranking_values WHERE source=?").all(key)
        .map(({ profile_id, data }) => [String(profile_id), JSON.parse(String(data)) as ProfileRanking]));
      this.db.prepare("DELETE FROM _profile_ranking_values WHERE source=?").run(key);
      const insert = this.db.prepare("INSERT OR IGNORE INTO _profile_ranking_values VALUES (?,?,?,?)");
      for (const player of players) {
        if (!this.ids.has(player.id) || profileRegion(player.id) !== source.region) continue;
        const row: ProfileRanking = {
          kind: board.kind, id: board.id, ...(board.detailId ? { detailId: board.detailId } : {}),
          ...(musicId ? { musicId } : {}),
          startAtMs, ...(source.endAtMs != null && source.endAtMs > startAtMs ? { endAtMs: source.endAtMs } : {}),
          observedAtMs: source.observedAtMs,
          rank: player.rank, score: player.score, final: source.final === 1,
        };
        const old = previous.get(player.id);
        if (old?.rank === row.rank && old.score === row.score && old.final === row.final)
          row.observedAtMs = old.observedAtMs;
        insert.run(key, player.id, JSON.stringify(row), source.observedAtMs);
      }
      this.db.prepare("INSERT OR REPLACE INTO _profile_ranking_sources VALUES (?,?)").run(key, stamp);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private async project(now: number) {
    const sources = [...this.sources(now)];
    const state = new Map(this.db.prepare("SELECT key,stamp FROM _profile_ranking_sources").all()
      .map(({ key, stamp }) => [String(key), String(stamp)]));
    const compact = this.db.prepare(`SELECT players_json FROM official_ranking_search_windows
      WHERE region=? AND board_key=? AND start_rank=? AND snapshot_id=?`);
    const saved = this.db.prepare("SELECT players FROM _profile_ranking_payloads WHERE key=? AND hash=?");
    const store = this.db.prepare("INSERT OR REPLACE INTO _profile_ranking_payloads VALUES (?,?,?)");
    const batches = new Map<string, Record<string, string>>();
    let counts = 0, loads = 0;
    for (let scanned = 0; scanned < sources.length && counts < FRESH_WINDOW_LIMIT; scanned++) {
      this.sourceOffset %= sources.length;
      const [key, source] = sources[this.sourceOffset++]!;
      const stamp = `${source.snapshotId}/${source.final}/${source.startAtMs}/${source.endAtMs ?? ""}`;
      if (state.get(key) === stamp || (this.retryAt.get(key) ?? 0) > now) continue;
      const board = boardOf(source.board);
      try {
        const indexed = board.searchKey ? compact.get(source.region, board.searchKey, board.start, source.snapshotId)?.players_json : null;
        let players: Player[];
        if (typeof indexed === "string") {
          players = normalizedPlayers(JSON.parse(indexed) as Record<string, unknown>[], board, true);
        } else {
          const cached = saved.get(key, source.hash)?.players;
          if (typeof cached === "string") players = JSON.parse(cached) as Player[];
          else {
            if (loads >= PAYLOAD_LIMIT) continue;
            loads++;
            const payload = await this.readPlayers(source.key, source.hash, batches);
            players = normalizedPlayers(payload.players, board, false);
            store.run(key, source.hash, JSON.stringify(players));
          }
        }
        this.applySource(key, stamp, source, board, players);
        this.retryAt.delete(key);
        counts++;
      } catch {
        this.retryAt.set(key, now + PUBLISH_MS);
      }
    }
  }

  private async publish(now: number) {
    if (now - this.publishedAt < PUBLISH_MS) return;
    const histories = new Map<string, Map<string, SeenRanking>>();
    for (const row of this.db.prepare("SELECT profile_id AS id,data,checked_at_ms FROM _profile_ranking_values").iterate()) {
      const id = String(row.id);
      if (!this.ids.has(id)) continue;
      const item = JSON.parse(String(row.data)) as ProfileRanking;
      const sighting = { entry: item, checkedAtMs: Number(row.checked_at_ms) };
      const key = `${item.kind}/${item.id}/${item.detailId ?? ""}`;
      const entries = histories.get(id) ?? new Map<string, SeenRanking>();
      const old = entries.get(key);
      if (!old || priority(old, sighting) > 0) entries.set(key, sighting);
      histories.set(id, entries);
    }
    const sent = new Map(this.db.prepare("SELECT profile_id AS id,digest FROM _profile_ranking_sent").all()
      .map(({ id, digest }) => [String(id), String(digest)]));
    const ack = this.db.prepare("INSERT OR REPLACE INTO _profile_ranking_sent VALUES (?,?)");
    const pending: Array<{ id: string; rankings: ProfileRanking[]; digest: string }> = [];
    for (const id of this.ids) {
      const entries = histories.get(id);
      if (!entries && !sent.has(id)) continue;
      const rankings = [...entries?.values() ?? []].map(({ entry }) => entry).sort((a, b) => b.startAtMs - a.startAtMs
        || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id) || (a.detailId ?? "").localeCompare(b.detailId ?? ""));
      const digest = createHash("sha256").update(JSON.stringify(rankings)).digest("hex");
      if (sent.get(id) !== digest) pending.push({ id, rankings, digest });
    }
    for (let i = 0; i < pending.length; i += 32) {
      const batch = pending.slice(i, i + 32);
      const result = await this.request("profile-rankings", { summaries: batch.map(({ id, rankings }) => ({ id, rankings })) });
      await result.arrayBuffer();
      for (const row of batch) ack.run(row.id, row.digest);
    }
    this.publishedAt = now;
  }

  async update() {
    if (this.updating) return;
    this.updating = true;
    try {
      const now = Date.now();
      await this.refreshRoster(now);
      if (this.ids.size) {
        await this.project(now);
        await this.publish(now);
      }
    } finally {
      this.updating = false;
    }
  }
}
