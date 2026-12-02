// L3 — GEB
// Input: Public tracker snapshots and release-pinned card, event, challenge music, mark and performer tables.
// Output: Complete event tracker page data with source-pinned names and artwork.
// Pos: [Map](L2-2.md); build-time tracker preparation shared by route documents.
// Effects/Dependencies: Captures fresh public snapshots and reads only the required static tables.
import {
  asRecord,
  fetchStaticCatalog,
  fetchStaticCatalogBatch,
  staticCatalogRelease,
} from "../lib/static-catalog-source";
import { pinCrossCatalogValue } from "../lib/cross-server/presentation";
import type { EventTrackerDto, GameRecordsRegion, TrackedEventDto } from "../lib/game-records";
import { eventChallengeMusicKey, type EventTrackerSnapshot, type TrackerPageData, type TrackerRailEvent } from "../lib/event-tracker-page-data";
import { rankingCardCatalog } from "../lib/ranking-card-catalog";
import { staticEventMusic } from "./event-song-release";
import { staticBuildJson } from "./static-input-store";

let page: Promise<TrackerPageData> | undefined;
function identityRows(value: unknown, field: string) {
  return [
    ...new Map(
      Object.entries(asRecord(value) || {}).flatMap(([id, value]) => {
        const row = asRecord(value);
        return row ? [[Number(row[field] ?? id), row] as const] : [];
      }),
    ).values(),
  ];
}
export function eventTrackerPageData(): Promise<TrackerPageData> {
  return (page ||= (async () => {
    const [intl, jp, snapshots, events, musicTypeMarks, songPerformers] = await Promise.all([
      rankingCardCatalog("intl", true),
      rankingCardCatalog("jp", true),
      eventTrackerSnapshots(),
      Promise.all((["intl", "jp"] as const).map(async (source) => [source, await railEvents(source)] as const)).then(
        Object.fromEntries,
      ),
      Promise.all(
        (["intl", "jp"] as const).map(async (source) => {
          const release = await staticCatalogRelease(source);
          const marks = asRecord(await fetchStaticCatalog("ui-marks", source, release)) || {};
          return [
            source,
            Object.fromEntries(
              Object.entries(marks)
                .filter(
                  (entry): entry is [string, string] =>
                    typeof entry[1] === "string" &&
                    /^(?:sp_icon_live_music_type_\d+|CardType-(?:Red|Blue|Green|Yellow|Purple))\.png$/u.test(entry[0]),
                )
                .map(([name, path]) => [name, `/runtime/${source}/${path.replace(/^runtime\//u, "")}`]),
            ),
          ];
        }),
      ).then(Object.fromEntries),
      Promise.all(
        (["intl", "jp"] as const).map(async (source) => {
          const release = await staticCatalogRelease(source);
          const [bands, characters] = await Promise.all(
            ["bands", "characters"].map((resource) => fetchStaticCatalog(resource, source, release)),
          );
          const pin = { ...release, server: source };
          return [
            source,
            {
              sourceId: release.sourceId,
              bands: pinCrossCatalogValue(identityRows(bands, "bandId"), pin),
              characters: pinCrossCatalogValue(identityRows(characters, "characterId"), pin),
            },
          ];
        }),
      ).then(Object.fromEntries),
    ]);
    const [songTitles, challengeMusicTypes] = await Promise.all([
      trackerSongTitles(snapshots),
      trackerChallengeMusicTypes(snapshots),
    ]);
    return { schema: "haneoka-event-tracker-page-v1", intl, jp, snapshots, events, musicTypeMarks, songPerformers, songTitles, challengeMusicTypes };
  })());
}

async function trackerChallengeMusicTypes(snapshots: Partial<Record<GameRecordsRegion, EventTrackerSnapshot>>) {
  const now = Date.now();
  return Object.fromEntries(await Promise.all((["intl", "jp"] as const).map(async (server) => {
    const regions = server === "jp" ? ["jp"] as const : ["tw", "en", "kr"] as const;
    const keys = new Set(regions.flatMap((region) => {
      const snapshot = snapshots[region];
      const current = snapshot?.data?.event;
      return [...(current ? [current] : []), ...(snapshot?.archive ?? [])]
        .filter((event) => event.startAtMs !== null && event.startAtMs <= now)
        .flatMap((event) => event.challenges.map((row) => eventChallengeMusicKey(event.id, row.id, row.musicId)));
    }));
    if (!keys.size) return [server, {}] as const;
    const { tracks } = await staticEventMusic(await staticCatalogRelease(server));
    return [server, Object.fromEntries(tracks.flatMap(({ eventId, id, musicId, musicType }) => {
      const key = eventChallengeMusicKey(eventId, id, musicId);
      return musicType !== undefined && keys.has(key) ? [[key, musicType] as const] : [];
    }))] as const;
  })));
}

async function trackerSongTitles(snapshots: Partial<Record<GameRecordsRegion, EventTrackerSnapshot>>) {
  const entries = Object.values(snapshots).filter((snapshot) => snapshot !== undefined);
  const ids = [...new Set(entries.flatMap((snapshot) => [
    ...(snapshot.data?.event ? [snapshot.data.event] : []), ...(snapshot.archive ?? []),
  ].flatMap((event) => event.challenges.filter((row) => row.enabled).map((row) => row.musicId))))];
  const titleOf = (song: Record<string, unknown>) => song.musicTitle || song.title || song.name;
  return Object.fromEntries(await Promise.all((["intl", "jp"] as const).map(async (server) => {
    const titles: Record<string, unknown> = {};
    for (const snapshot of entries) {
      for (const [id, song] of Object.entries(snapshot.songs)) {
        const title = titleOf(song);
        if (title && song.catalogSourceServer === server) titles[id] = title;
      }
    }
    const pending = ids.filter((id) => !titles[id]);
    if (pending.length) {
      const release = await staticCatalogRelease(server);
      const songs = await fetchStaticCatalogBatch("songs", pending, server, release)
        .catch(() => new Map<string, Record<string, unknown>>());
      for (const [id, song] of songs) {
        const title = titleOf(song);
        if (title) titles[id] = title;
      }
    }
    return [server, titles] as const;
  })));
}

async function railEvents(server: "intl" | "jp"): Promise<TrackerRailEvent[]> {
  const identity = await staticCatalogRelease(server);
  const list = (await fetchStaticCatalog("events", server, identity)) as {
    entries?: Record<string, Record<string, unknown>>;
  } | null;
  const first = (value: unknown) => Number(Array.isArray(value) ? value[0] : value) || 0;
  return (
    pinCrossCatalogValue(Object.values(list?.entries ?? {}), { ...identity, server }) as Record<string, unknown>[]
  ).map((entry) => ({
    id: String(entry.id),
    title: entry.title,
    image: String(entry.image || entry.logo || ""),
    startAtMs: first(entry.startAt),
    endAtMs: first(entry.endAt),
  }));
}

async function buildJson<T>(region: GameRecordsRegion, name: string, path: string): Promise<T | undefined> {
  return staticBuildJson(`event-tracker:${region}${name}`, "public-data", async () => {
    try {
      const response = await fetch(new URL(`/api/v1/game/records/${region}/events/${path}`, origin), {
        headers: {
          accept: "application/json",
          ...(process.env.STATIC_CATALOG_TOKEN ? { "x-haneoka-build-token": process.env.STATIC_CATALOG_TOKEN } : {}),
        },
        signal: AbortSignal.timeout(30_000),
      });
      return response.ok ? ((await response.json()) as T) : undefined;
    } catch {
      return undefined;
    }
  });
}

const snapshots = new Map<GameRecordsRegion, Promise<EventTrackerSnapshot>>();
const origin = process.env.STATIC_OPERATION_ORIGIN || process.env.STATIC_CATALOG_ORIGIN || "https://haneoka.org";
export function eventTrackerSnapshots() {
  return Promise.all(
    (["jp", "tw", "en", "kr"] as const).map(async (region) => [region, await snapshot(region)] as const),
  ).then(Object.fromEntries);
}
function snapshot(region: GameRecordsRegion): Promise<EventTrackerSnapshot> {
  let pending = snapshots.get(region);
  if (!pending) {
    pending = loadSnapshot(region);
    snapshots.set(region, pending);
  }
  return pending;
}
async function loadSnapshot(region: GameRecordsRegion): Promise<EventTrackerSnapshot> {
  const preferred = region === "jp" ? "jp" : "intl";
  const [data, archived] = await Promise.all([
    buildJson<EventTrackerDto>(region, "", "current"),
    buildJson<{ events: TrackedEventDto[] }>(region, ":archive", "archive"),
  ]);
  const archive = archived?.events ?? [];
  if (!data) return { phase: "error", data: null, info: null, songs: {}, infoServer: preferred, archive };
  if (data.region !== region || !("event" in data)) throw new TypeError("Invalid event tracker snapshot identity");
  const snapshot: EventTrackerSnapshot = {
    phase: "ready",
    data,
    info: null,
    songs: {},
    infoServer: preferred,
    archive,
  };
  if (!data.event) return snapshot;
  const candidates = preferred === "jp" ? (["jp", "intl"] as const) : (["intl", "jp"] as const);
  for (const server of candidates) {
    const identity = await staticCatalogRelease(server);
    const ids = data.event.challenges.filter((row) => !snapshot.songs[row.musicId]).map((row) => row.musicId);
    const [event, songs] = await Promise.allSettled([
      snapshot.info ? Promise.resolve(null) : fetchStaticCatalog(`events/${data.event.id}`, server, identity),
      fetchStaticCatalogBatch("songs", ids, server, identity),
    ]);
    if (!snapshot.info && event.status === "fulfilled" && event.value) {
      snapshot.info = pinCrossCatalogValue(event.value, { ...identity, server }) as Record<string, unknown>;
      snapshot.infoServer = server;
    }
    if (songs.status === "fulfilled")
      for (const [id, song] of songs.value)
        snapshot.songs[id] = {
          ...(pinCrossCatalogValue(song, { ...identity, server }) as Record<string, unknown>),
          catalogSourceServer: server,
        };
    if (snapshot.info && data.event.challenges.every((row) => snapshot.songs[row.musicId])) break;
  }
  return snapshot;
}
