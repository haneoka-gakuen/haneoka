type Row = Record<string, unknown>;
export type EventSongReleases = Record<string, number>;
export type TrialMusicTrack = { id: number; eventId: number; liveMusicId: number; musicType: number; startAt: number; endAt: number };
/** A song's challenge in an event; it may play with its own attribute. */
export type ChallengeEvent = { id: string; startAt: number; musicType?: number };
export type EventSongAvailability = {
  releases: EventSongReleases;
  trialReleases: EventSongReleases;
  challengeEvents: Record<string, ChallengeEvent[]>;
};
export const EMPTY_EVENT_SONG_AVAILABILITY: EventSongAvailability = { releases: {}, trialReleases: {}, challengeEvents: {} };

const record = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
const instant = (value: unknown): number => {
  if (Array.isArray(value)) return value.map(instant).find((at) => at > 0) ?? 0;
  if (!value) return 0;
  const number = Number(value);
  if (Number.isFinite(number)) return number;
  const text = String(value);
  const native = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/u.exec(text);
  const at = native
    ? Date.UTC(
        Number(native[1]),
        Number(native[2]) - 1,
        Number(native[3]),
        Number(native[4]) - 9,
        Number(native[5]),
        Number(native[6] || 0),
      )
    : Date.parse(text);
  return Number.isFinite(at) ? at : 0;
};

export function trialMusicTracks(document: unknown): TrialMusicTrack[] {
  const rows = Array.isArray(document) ? document : record(document)._allData;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(value => {
    const row = record(value);
    const id = Number(row.id ?? row._id);
    const eventId = Number(row.eventId ?? row._eventId);
    const liveMusicId = Number(row.liveMusicId ?? row._liveMusicId);
    const musicType = Number(row.liveMusicType ?? row._liveMusicType ?? row.musicType);
    if (![id, eventId, liveMusicId].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(musicType) || musicType < 0) return [];
    return [{ id, eventId, liveMusicId, musicType, startAt: instant(row.startAt ?? row._startAt), endAt: instant(row.endAt ?? row._endAt) }];
  });
}

export const needsEventSongRelease = (song: Row): boolean =>
  song.eventPublishedAt === undefined && instant(song.publishedAt) > Date.now();

export const needsEventSongAvailability = (song: Row): boolean =>
  song.challengeEvents === undefined && instant(song.publishedAt) > Date.now();

export function eventSongAvailability(events: unknown, challenges: unknown, trials: unknown = []): EventSongAvailability {
  const eventRows = record(events)._allData ?? record(events).entries ?? events;
  const entries = Array.isArray(eventRows)
    ? Object.fromEntries(eventRows.map((row) => [String(record(row).id ?? record(row)._id), record(row)]))
    : record(eventRows);
  const challengeRows = Array.isArray(challenges) ? challenges : record(challenges)._allData;
  const trialReleases: EventSongReleases = {};
  const related = new Map<string, Map<string, ChallengeEvent>>();
  for (const track of trialMusicTracks(trials)) {
    const event = record(entries[String(track.eventId)]);
    const start = instant(event.startAt ?? event._startAt);
    if (!start) continue;
    const id = String(track.liveMusicId), startAt = Math.max(start, track.startAt);
    trialReleases[id] = Math.min(trialReleases[id] ?? Infinity, startAt);
    const linked = related.get(id) ?? new Map<string, ChallengeEvent>();
    linked.set(String(track.eventId), { id: String(track.eventId), startAt, musicType: track.musicType });
    related.set(id, linked);
  }
  const releases = { ...trialReleases };
  for (const challenge of Array.isArray(challengeRows) ? challengeRows : []) {
    const row = record(challenge);
    const eventId = String(row.eventId ?? row._eventId);
    const event = record(entries[eventId]);
    const start = instant(event.startAt ?? event._startAt),
      songId = row.liveMusicId ?? row._liveMusicId;
    if (!start || !songId) continue;
    const at = Math.max(start, instant(row.stratAt ?? row.startAt ?? row._stratAt ?? row._startAt));
    const id = String(songId);
    releases[id] = Math.min(releases[id] ?? Infinity, at);
    const linked = related.get(id) ?? new Map<string, ChallengeEvent>();
    const musicType = Number(row.musicType ?? row._musicType);
    linked.set(eventId, { id: eventId, startAt: start, ...(musicType > 0 ? { musicType } : {}) });
    related.set(id, linked);
  }
  const challengeEvents = Object.fromEntries([...related].map(([id, events]) => [id, [...events.values()]]));
  return { releases, trialReleases, challengeEvents };
}

export const eventSongReleases = (events: unknown, challenges: unknown, trials?: unknown): EventSongReleases =>
  eventSongAvailability(events, challenges, trials).releases;

export function withEventSongAvailability<T extends Row>(song: T, context: EventSongAvailability): T {
  const id = String(song.musicId);
  const events = context.challengeEvents[id];
  const timed = withEventSongRelease(song, context.releases);
  return events && song.challengeEvents === undefined ? { ...timed, challengeEvents: events } : timed;
}

export function withEventSongRelease<T extends Row>(song: T, releases: EventSongReleases): T {
  const at = releases[String(song.musicId)];
  if (!at || song.eventPublishedAt === at) return song;
  const publishedAt = instant(song.publishedAt);
  return {
    ...song,
    eventPublishedAt: at,
    ...(Array.isArray(song.difficulty)
      ? {
          difficulty: song.difficulty.map((row: Row) =>
            instant(row.publishedAt) <= publishedAt ? { ...row, eventPublishedAt: at } : row,
          ),
        }
      : {}),
  };
}

export const withEventSongReleases = <T extends Row>(
  songs: Record<string, T>,
  releases: EventSongReleases,
): Record<string, T> =>
  Object.fromEntries(Object.entries(songs).map(([id, row]) => [id, withEventSongRelease(row, releases)]));

export const withEventSongsAvailability = <T extends Row>(
  songs: Record<string, T>,
  context: EventSongAvailability,
): Record<string, T> =>
  Object.fromEntries(Object.entries(songs).map(([id, row]) => [id, withEventSongAvailability(row, context)]));
