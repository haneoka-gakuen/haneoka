// L3 — GEB
// Input: Release-pinned events, challenge rules and song catalogue rows.
// Output: Song publication dates, event detail cards and challenge track attributes for the tracker.
// Pos: [Map](L2-2.md); shared catalogue enrichment for SSR and page snapshots.
// Effects/Dependencies: Reads the pinned release and reuses its performer registry.
import { TEAM_DATA_VERSION } from "../lib/team-builder/data/version";
import {
  asRecord,
  fetchStaticApplicationJson,
  fetchStaticCatalog,
  fetchStaticReleaseEntry,
  fetchStaticReleaseJson,
  hasLocalStaticCatalog,
  type StaticCatalogRelease,
} from "../lib/static-catalog-source";
import { hasStagedArenaInputs, stagedArenaMaster } from "./arena-master-inputs";
import { staticBuildJson } from "./static-input-store";
import {
  eventSongAvailability,
  trialMusicTracks,
  EMPTY_EVENT_SONG_AVAILABILITY,
  withEventSongAvailability,
  withEventSongsAvailability,
  needsEventSongAvailability,
  type EventSongAvailability,
} from "../lib/event-song-release";
import type { EntityPayload } from "../lib/entity-graph";
import { publicationFields } from "../lib/content-publication";
import { pinCrossCatalogValue } from "../lib/cross-server/presentation";
import { createPerformerRegistry, resolveSongPerformer } from "../lib/song-performer";
import type { CatalogCollectionPayload } from "./catalog-collection";

type Row = Record<string, unknown>;
type EventTrack = { id: number; eventId: number; musicId: number; musicType?: number; trial?: true };

export function staticTrialMusic(identity: StaticCatalogRelease, projected: unknown) {
  return staticBuildJson(
    `trial-music-v1:${identity.server}:${identity.releaseId}:${identity.sourceId}`,
    "native-catalog",
    async () => trialMusicTracks(hasStagedArenaInputs()
      ? (await stagedArenaMaster(identity, "MasterTryMusic")) ?? projected
      : projected),
  );
}

function eventTracks(value: unknown, trials: unknown): EventTrack[] {
  const rows = Array.isArray(value) ? value : asRecord(value)?._allData;
  const challenges = (Array.isArray(rows) ? rows : []).flatMap(value => {
    const row = asRecord(value);
    if (!row) return [];
    const id = Number(row.id ?? row._id), eventId = Number(row.eventId ?? row._eventId);
    const musicId = Number(row.liveMusicId ?? row._liveMusicId);
    const musicType = Number(row.musicType ?? row._musicType);
    return [id, eventId, musicId].every(value => Number.isSafeInteger(value) && value > 0)
      ? [{ id, eventId, musicId, ...(musicType > 0 ? { musicType } : {}) }]
      : [];
  });
  return [...challenges, ...trialMusicTracks(trials).map(({ liveMusicId, id, eventId, musicType }) =>
    ({ musicId: liveMusicId, id, eventId, musicType, trial: true as const }))];
}

const releases = new Map<string, Promise<EventSongAvailability & { tracks: EventTrack[] }>>();
export async function staticEventMusic(identity: StaticCatalogRelease) {
  const key = JSON.stringify(identity);
  let pending = releases.get(key);
  if (!pending) {
    pending = (async () => {
      if (hasLocalStaticCatalog(identity.server)) {
        const [events, challenges, trials] = await Promise.all(
          ["MasterEvent", "MasterChallengeMusic", "MasterTryMusic"].map(async (table) => {
            const path = `objects/master/${table}.json`;
            return (await fetchStaticReleaseEntry(path, identity.server, identity))
              ? fetchStaticReleaseJson(path, identity.server, identity)
              : null;
          }),
        );
        return { ...eventSongAvailability(events, challenges, trials), tracks: eventTracks(challenges, trials) };
      }
      const data = (await fetchStaticApplicationJson(`/api/v1/team-builder/${identity.server}?v=${TEAM_DATA_VERSION}`, identity)) as {
        identity: StaticCatalogRelease;
        events: unknown;
        challengeMusicTable?: { rows: unknown[] };
        trialMusic?: unknown;
      };
      if (data.identity.releaseId !== identity.releaseId || data.identity.sourceId !== identity.sourceId)
        throw new Error("Event music release mismatch");
      const rows = data.challengeMusicTable?.rows;
      const trials = await staticTrialMusic(identity, data.trialMusic);
      return { ...eventSongAvailability(data.events, rows, trials), tracks: eventTracks(rows, trials) };
    })().catch(() => ({ ...EMPTY_EVENT_SONG_AVAILABILITY, tracks: [] }));
    releases.set(key, pending);
  }
  return pending;
}


export async function staticEventSongs<T extends Record<string, unknown>>(
  songs: Record<string, T>,
  identity: StaticCatalogRelease,
): Promise<Record<string, T>> {
  if (!Object.values(songs).some(needsEventSongAvailability)) return songs;
  return withEventSongsAvailability(songs, await staticEventMusic(identity));
}

const eventSongFields = [
  "musicId", "musicTitle", "title", "name", "jacketUrl", "jacketThumbUrl", "musicType", "musicCategories",
  "artistName", "bandName", "bandId", "bandIds", "vocalCharacterIds", "characterId", "characterIds", "characters",
];
const performerBandFields = [
  "bandId", "bandName", "name", "icon", "logo", "official", "memberBandIds", "memberCharacterIds", "memberNames",
];
const performerCharacterFields = [
  "characterId", "bandId", "characterName", "name", "firstName", "nickname", "faceImage", "thumbnailImage",
];
const pick = (row: Row, fields: readonly string[]) =>
  Object.fromEntries(fields.filter(field => field in row).map(field => [field, row[field]]));
const eventSongCatalogs = new Map<string, Promise<{ songs: Row; performers: ReturnType<typeof createPerformerRegistry> }>>();
function eventSongCatalog(identity: StaticCatalogRelease) {
  const key = JSON.stringify(identity);
  let pending = eventSongCatalogs.get(key);
  if (!pending) {
    pending = (async () => {
      const [songs, bands, characters] = await Promise.all(
        ["songs", "bands", "characters"].map(resource => fetchStaticCatalog(resource, identity.server, identity)),
      );
      return { songs: asRecord(songs) ?? {}, performers: createPerformerRegistry({
        game: "our-notes", ...identity, bands, characters,
      }) };
    })();
    eventSongCatalogs.set(key, pending);
    pending.catch(() => eventSongCatalogs.delete(key));
  }
  return pending;
}

async function eventSongCards(payload: EntityPayload, identity: StaticCatalogRelease): Promise<EntityPayload> {
  const music = await staticEventMusic(identity);
  const primary = asRecord(payload.item.song);
  const tracks = music.tracks.filter(row => row.eventId === Number(payload.id));
  const ids = new Set([...(primary?.musicId ? [String(primary.musicId)] : []), ...tracks.map(track => String(track.musicId))]);
  if (!ids.size) return payload;

  const { songs, performers } = await eventSongCatalog(identity);
  const related: Record<string, Row> = {};
  const bandIds = new Set<number>();
  const characterIds = new Set<number>();
  for (const id of ids) {
    const row = asRecord(songs[id]);
    if (!row) continue;
    const song = withEventSongAvailability(row, music);
    related[id] = pinCrossCatalogValue({
      ...pick(song, eventSongFields),
      ...publicationFields(song),
    }, identity) as Row;
    const performer = resolveSongPerformer(row, performers);
    for (const id of [...performer.bandIds, ...[row.bandIds ?? row.bandId].flat().map(Number)]) bandIds.add(id);
    performer.participantCharacterIds.forEach(id => characterIds.add(id));
  }
  const withReferences = (rows: Row[], ids: Set<number>, field: string, registry: ReadonlyMap<number, Row>, fields: readonly string[]) => {
    const byId = new Map(rows.map(row => [Number(row[field]), row]));
    for (const id of ids) {
      const row = registry.get(id);
      if (row) byId.set(id, {
        ...byId.get(id),
        ...(pinCrossCatalogValue(pick(row, fields), identity) as Row),
      });
    }
    return [...byId.values()];
  };
  const primaryCard = primary && related[String(primary.musicId)];
  const challengeTracks = tracks.flatMap(track => {
    const song = related[String(track.musicId)];
    return song ? [{ ...track, ...publicationFields(song) }] : [];
  });
  return {
    ...payload,
    item: {
      ...payload.item,
      ...(primaryCard ? { song: { ...primary, ...publicationFields(primaryCard) } } : {}),
      challengeTracks,
      challengeServer: payload.server,
    },
    aux: { ...payload.aux, songs: { ...(payload.aux?.songs as Record<string, Row> | undefined), ...related } },
    characters: withReferences(payload.characters, characterIds, "characterId", performers.characters, performerCharacterFields),
    bands: withReferences(payload.bands, bandIds, "bandId", performers.bands, performerBandFields),
  };
}

export async function eventSongPayload(payload: EntityPayload): Promise<EntityPayload> {
  if (!payload.sourceId) return payload;
  const identity = { server: payload.server, releaseId: payload.releaseId, sourceId: payload.sourceId };
  if (payload.resource === "events" && payload.item.kind === "game-event") {
    const tracks = Array.isArray(payload.item.challengeTracks) ? payload.item.challengeTracks : [];
    const complete = payload.item.challengeServer === payload.server && payload.aux?.songs &&
      (payload.item.eventType !== 2 || tracks.some(track => asRecord(track)?.trial === true));
    return complete ? payload : eventSongCards(payload, identity);
  }
  const songs = payload.aux?.songs as Record<string, Record<string, unknown>> | undefined;
  // Primary publication metadata remains stable after the song's own release time.
  if (
    !(payload.resource === "songs" && payload.item.eventPublishedAt === undefined) &&
    !Object.values(songs || {}).some(needsEventSongAvailability)
  )
    return payload;
  const context = await staticEventMusic(identity);
  return {
    ...payload,
    item: payload.resource === "songs" ? withEventSongAvailability(payload.item, context) : payload.item,
    aux: { ...payload.aux, ...(songs ? { songs: withEventSongsAvailability(songs, context) } : {}) },
  };
}

export async function eventSongCollection(payload: CatalogCollectionPayload): Promise<CatalogCollectionPayload> {
  const dto = payload.catalogs?.songs;
  if (!dto) return payload;
  const contexts = Object.fromEntries(
    await Promise.all(
      Object.values(dto.identities)
        .filter(
          (identity) =>
            identity &&
            dto.entries.some((entry) => {
              const row = entry.perServer[identity.server]?.row;
              return row && needsEventSongAvailability(row);
            }),
        )
        .map(async (identity) => [identity!.server, await staticEventMusic(identity!)] as const),
    ),
  );
  if (!Object.keys(contexts).length) return payload;
  return {
    ...payload,
    catalogs: {
      ...payload.catalogs,
      songs: {
        ...dto,
        entries: dto.entries.map((entry) => ({
          ...entry,
          perServer: Object.fromEntries(
            Object.entries(entry.perServer).map(([server, variant]) => [
              server,
              variant ? { ...variant, row: withEventSongAvailability(variant.row, contexts[server] ?? EMPTY_EVENT_SONG_AVAILABILITY) } : variant,
            ]),
          ),
        })),
      },
    },
  };
}
