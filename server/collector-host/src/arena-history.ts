// L3 — GEB
// Input: Admitted Arena windows and retained daily snapshots for requested boards.
// Output: Compact head series and per-player daily series in private R2 shards.
// Pos: [Map](../../L2.md); Arena chart staging and bounded archive import.
// Effects/Dependencies: Writes disposable local pages, publishes changed compressed shards and releases staged pages after acknowledgement.
import type { DatabaseSync } from "node:sqlite";
import { ARENA_HISTORY_RANKS, ARENA_PLAYER_HISTORY_SHARDS, arenaPlayerHistoryKey, arenaPlayerHistoryShard, type ArenaHistoryBoard,
  type ArenaPlayerPoint } from "../../../src/lib/arena-history.ts";
import type { OfficialArenaObservation } from "../../../src/lib/official-ranking.ts";
import { EVENT_RANK_DAY_MS, EVENT_RANK_JST_MS } from "../../../worker/event-rank-archive";
import type { RemoteBucket } from "./r2.ts";

type Slots = Record<string, ArenaPlayerPoint[]>;
type Window = { start: number; at: number; key: string; hash: string; snapshot: string };
type Page = { at: number; body: string; start: number };
type Raw = Pick<OfficialArenaObservation, "region" | "seasonId" | "bandId" | "observedAtMs" | "startRank" | "players">;
type LoadWindow = (key: string, hash: string, batches: Map<string, Record<string, string>>) => Promise<OfficialArenaObservation>;
type CaptureHead = (board: ArenaHistoryBoard, at: number, scores: (string | null)[]) => void;
type ArchiveBucket = Pick<RemoteBucket, "get" | "put">;
const dayOf = (at: number) => Math.floor((at + EVENT_RANK_JST_MS) / EVENT_RANK_DAY_MS);
const MAX_IMPORT_WINDOWS = 8;

export class ArenaHistory {
  private busy = false;
  private readonly db: DatabaseSync;
  private readonly load: LoadWindow;
  private readonly head: CaptureHead;
  private readonly beforeDay: number;

  constructor(db: DatabaseSync, load: LoadWindow, head: CaptureHead) {
    this.db = db;
    this.load = load;
    this.head = head;
    db.exec(`CREATE TABLE IF NOT EXISTS _arena_history_pages(
      region TEXT NOT NULL, season TEXT NOT NULL, band TEXT NOT NULL, day INTEGER NOT NULL, start INTEGER NOT NULL,
      at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(region,season,band,day,start)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS _arena_history_import(
      region TEXT NOT NULL, season TEXT NOT NULL, band TEXT NOT NULL, before_day INTEGER NOT NULL,
      day INTEGER, last_start INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(region,season,band)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS _arena_history_settings(created_at INTEGER NOT NULL);
    INSERT INTO _arena_history_settings SELECT ${Date.now()} WHERE NOT EXISTS(SELECT 1 FROM _arena_history_settings);`);
    this.beforeDay = dayOf(Number(this.db.prepare("SELECT created_at FROM _arena_history_settings").get()?.created_at)) + 1;
  }

  record(observation: Raw, day = dayOf(observation.observedAtMs)) {
    if (!observation.players) return;
    const board: ArenaHistoryBoard = [observation.region, observation.seasonId, observation.bandId];
    const { observedAtMs: at, startRank: start } = observation;
    const players = observation.players.map((row, index) => {
      const profile = (row.profile ?? row.player_data ?? row.playerData) as Record<string, unknown> | undefined;
      const rawId = profile?.profile_id ?? profile?.profileId;
      const rawPoint = row.point ?? row.score;
      const id = typeof rawId === "string" && /^[1-9][0-9]{10}$/u.test(rawId) ? rawId : "";
      const point = Number(rawPoint);
      const rank = Number(row.rank ?? start + index);
      return Number.isSafeInteger(point) && point >= 0 && Number.isSafeInteger(rank) && rank > 0
        ? [id, rank, point] as const : null;
    });
    if (start === 1) {
      const cuts = new Map(players.flatMap((row) => row ? [[row[1], String(row[2])] as const] : []));
      this.head(board, at, ARENA_HISTORY_RANKS.map((rank) => cuts.get(rank) ?? null));
    }
    this.db.prepare(`INSERT INTO _arena_history_pages(region,season,band,day,start,at,body) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(region,season,band,day,start) DO UPDATE SET at=excluded.at,body=excluded.body
      WHERE excluded.at>_arena_history_pages.at`)
      .run(...board, day, start, at, JSON.stringify(players.filter((row) => row?.[0])));
  }

  read(board: ArenaHistoryBoard, profileId?: string): ArenaPlayerPoint[] {
    this.db.prepare("INSERT OR IGNORE INTO _arena_history_import(region,season,band,before_day) VALUES(?,?,?,?)")
      .run(...board, this.beforeDay);
    if (!profileId) return [];
    const found = this.db.prepare(`SELECT at,json_extract(p.value,'$[1]') AS rank,json_extract(p.value,'$[2]') AS point
      FROM _arena_history_pages AS w,json_each(w.body) AS p
      WHERE w.region=? AND w.season=? AND w.band=? AND instr(w.body,?)>0 AND json_extract(p.value,'$[0]')=?
      ORDER BY at DESC LIMIT 64`).all(...board, JSON.stringify(profileId), profileId);
    const byDay = new Map<number, ArenaPlayerPoint>();
    for (const row of found) {
      const at = Number(row.at), day = dayOf(at);
      if (!byDay.has(day)) byDay.set(day, [at, Number(row.rank), Number(row.point)]);
    }
    return [...byDay.values()];
  }

  private async importBatch() {
    type Task = { region: ArenaHistoryBoard[0]; season: string; band: string; before_day: number; day: number | null; last_start: number };
    const job = this.db.prepare(`SELECT * FROM _arena_history_import
      WHERE done=0 ORDER BY day IS NULL, before_day DESC,region,season,band LIMIT 1`).get() as Task | undefined;
    if (!job) return;
    const board: ArenaHistoryBoard = [job.region, job.season, job.band];
    const prefix = `arena/${job.season}/${job.band}/`;
    const day = job.day ?? this.db.prepare(`SELECT MAX(day) AS day FROM official_ranking_daily
      WHERE region=? AND board_key>=? AND board_key<? AND day<?`).get(job.region, prefix, `${prefix.slice(0, -1)}0`, job.before_day)?.day;
    if (day == null) {
      this.db.prepare("UPDATE _arena_history_import SET done=1 WHERE region=? AND season=? AND band=?").run(...board);
      return;
    }
    const windows = this.db.prepare(`SELECT CAST(substr(board_key,?) AS INTEGER) AS start,observed_at_ms AS at,
      payload_key AS key,payload_hash AS hash,snapshot_id AS snapshot FROM official_ranking_daily
      WHERE region=? AND board_key>=? AND board_key<? AND day=? AND CAST(substr(board_key,?) AS INTEGER)>?
      ORDER BY start LIMIT ?`).all(prefix.length + 1, job.region, prefix, `${prefix.slice(0, -1)}0`,
      day, prefix.length + 1, job.last_start, MAX_IMPORT_WINDOWS) as unknown as Window[];
    const batches = new Map<string, Record<string, string>>();
    for (const window of windows) {
      const staged = this.db.prepare(`SELECT at FROM _arena_history_pages
        WHERE region=? AND season=? AND band=? AND day=? AND start=?`).get(...board, day, window.start);
      if (staged && Number(staged.at) >= window.at) continue;
      try {
        const sample = await this.load(window.key, window.hash, batches);
        if (sample.snapshotId === window.snapshot && sample.region === board[0] && sample.seasonId === board[1]
          && sample.bandId === board[2] && sample.startRank === window.start) this.record(sample, Number(day));
      } catch (error) {
        if (error instanceof Error && error.message === "official_payload_unavailable") continue;
        throw error;
      }
    }
    this.db.prepare(`UPDATE _arena_history_import SET before_day=?,day=?,last_start=? WHERE region=? AND season=? AND band=?`)
      .run(windows.length < MAX_IMPORT_WINDOWS ? day : job.before_day,
        windows.length < MAX_IMPORT_WINDOWS ? null : day,
        windows.length < MAX_IMPORT_WINDOWS ? 0 : windows.at(-1)!.start, ...board);
  }

  private async flushDay(bucket: ArchiveBucket) {
    const work = this.db.prepare(`SELECT p.region,p.season,p.band,p.day FROM _arena_history_pages AS p
      LEFT JOIN _arena_history_import AS j USING(region,season,band)
      WHERE p.day<? AND (j.day IS NULL OR j.day<>p.day)
      ORDER BY p.day DESC,p.region,p.season,p.band LIMIT 1`).get(dayOf(Date.now()));
    if (!work) return;
    const board: ArenaHistoryBoard = [work.region as ArenaHistoryBoard[0], String(work.season), String(work.band)];
    const day = Number(work.day);
    const pages = this.db.prepare(`SELECT at,body,start FROM _arena_history_pages
      WHERE region=? AND season=? AND band=? AND day=? ORDER BY at DESC`).all(...board, day) as Page[];
    const byShard = Array.from({ length: ARENA_PLAYER_HISTORY_SHARDS }, () => new Map<string, ArenaPlayerPoint>());
    for (const { at, body } of pages) for (const [id, rank, point] of JSON.parse(body) as [string, number, number][]) {
      const shard = byShard[arenaPlayerHistoryShard(id)]!;
      if (!shard.has(id)) shard.set(id, [at, rank, point]);
    }
    for (const [shard, entries] of byShard.entries()) {
      if (!entries.size) continue;
      const key = arenaPlayerHistoryKey(board, shard);
      const previous = await bucket.get(key);
      const body = previous?.httpMetadata?.contentEncoding === "gzip"
        ? previous.body.pipeThrough(new DecompressionStream("gzip")) : previous?.body;
      const saved: Slots = body ? await new Response(body).json() as Slots : {};
      let changed = false;
      for (const [id, sample] of entries) {
        const series = saved[id] ?? [];
        if (series.some((point) => dayOf(point[0]) === dayOf(sample[0]) && point[0] >= sample[0])) continue;
        saved[id] = [...series.filter((point) => dayOf(point[0]) !== dayOf(sample[0])), sample]
          .sort(([a], [b]) => a - b);
        changed = true;
      }
      if (!changed) continue;
      const gzip = await new Response(new Blob([JSON.stringify(saved)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
      const written = await bucket.put(key, gzip, {
        onlyIf: previous ? { etagMatches: previous.etag } : { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/json", contentEncoding: "gzip" },
      });
      if (!written) return;
    }
    const remove = this.db.prepare(`DELETE FROM _arena_history_pages
      WHERE region=? AND season=? AND band=? AND day=? AND start=? AND at=?`);
    for (const page of pages) remove.run(...board, day, page.start, page.at);
  }

  async maintain(bucket: ArchiveBucket) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.importBatch();
      await this.flushDay(bucket);
    } finally {
      this.busy = false;
    }
  }
}
