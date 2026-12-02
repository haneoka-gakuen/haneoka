// L3 — GEB
// Input: The selected event songs and charts, frozen search context, native candidates and their proof status.
// Output: One counted score per song and native result cards in a device-only resumable checkpoint.
// Pos: [Map](L2-2.md); event song leaderboard scores.
// Effects/Dependencies: IndexedDB stores checkpoints separately from the player's card collection.
import type { MemberInput, SnapInput, UnknownPolicy } from "./engine/box";
import type { EngineHit, EngineRequest, Goal, SongRef } from "./engine/api";

export interface RankedChart extends SongRef {
  proven: boolean;
  /** The first chart in an unfinished group keeps the native candidate for the next run. */
  seed?: EngineHit;
  candidate?: { score: number; members: string[]; snaps: (string | null)[]; hit?: EngineHit };
  error?: string;
}

export interface ChallengeTotalResult<Settings = unknown> {
  context: string;
  stopped?: boolean;
  stopReason?: "budget" | "cancelled";
  budgetSeconds?: number | null;
  presentation?: { session: string; settings: Settings };
  conditions?: {
    scope: "box" | "theoretical";
    maxAccountBonuses: boolean;
    difficulties: number[];
    playMode: "ap" | "custom";
    unknownPolicy: UnknownPolicy;
    cards: Record<string, MemberInput | SnapInput>;
  };
  shared: boolean;
  /** For the shared team, the mean over every selected chart, before best-difficulty selection. */
  sharedKey: number | null;
  songs: { id: number; charts: RankedChart[] }[];
}

export type ChallengeTotalRequest = EngineRequest & { goal: Extract<Goal, { kind: "score" }> };

export function challengeTotalRequest(result: ChallengeTotalResult): ChallengeTotalRequest | null {
  try {
    // The first element is TeamBuilder.calculationContext(), ending with the frozen engine request.
    const [context] = JSON.parse(result.context) as [string];
    const request = (JSON.parse(context) as [unknown, unknown, unknown, unknown, unknown, EngineRequest | null])[5];
    return request?.goal.kind === "score" ? { ...request, goal: request.goal } : null;
  } catch {
    return null;
  }
}

export function countChallengeSongs(result: ChallengeTotalResult) {
  const songs = result.songs.map(song => {
    const best = song.charts.reduce<RankedChart | undefined>((winner, row) =>
      row.candidate && (!winner?.candidate || row.candidate.score > winner.candidate.score) ? row : winner, undefined);
    const proven = song.charts.filter(row => row.proven).length;
    return { ...song, best, proven, complete: song.charts.length > 0 && proven === song.charts.length };
  });
  const covered = songs.filter(row => row.best).length;
  return { songs, covered, total: songs.reduce((sum, row) => sum + (row.best?.candidate?.score ?? 0), 0),
    complete: covered > 0 && covered === songs.length && songs.every(row => row.complete) };
}

export function countChart(chart: RankedChart, hit: EngineHit | undefined, proven: boolean, shared: boolean) {
  const score = shared ? hit?.score?.mean : hit?.score?.max;
  if (score != null && hit && (shared || !chart.candidate || score >= chart.candidate.score))
    chart.candidate = { score, members: hit.members, snaps: hit.snaps, hit };
  chart.proven ||= proven;
}

let opening: Promise<IDBDatabase> | undefined;
function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("haneoka-challenge-totals", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("runs");
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    open.onerror = () => { opening = undefined; reject(open.error); };
  });
}

export async function loadChallengeTotal<Settings>(key: string): Promise<ChallengeTotalResult<Settings> | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const read = db.transaction("runs").objectStore("runs").get(key);
    read.onsuccess = () => resolve(read.result as ChallengeTotalResult<Settings> | undefined);
    read.onerror = () => reject(read.error);
  });
}

export async function saveChallengeTotal(key: string, value: ChallengeTotalResult) {
  const db = await database();
  const songs = countChallengeSongs(value).songs.map(({ id, charts, best }) => ({
    id, charts: charts.map(chart => {
      if (chart === best || !chart.candidate?.hit) return chart;
      const { hit: _hit, ...candidate } = chart.candidate;
      return { ...chart, candidate };
    }),
  }));
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("runs", "readwrite");
    tx.objectStore("runs").put({ ...value, songs }, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
