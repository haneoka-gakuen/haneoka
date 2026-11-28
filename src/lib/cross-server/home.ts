import { assertStaticServer, staticCatalogRelease, fetchStaticCatalog } from "../static-catalog-source";
import { loadCrossServerCatalogs } from "./bundle";
import { homeEventDisplay } from "../home-event-display";
import { staticEventSongs } from "../../server/event-song-release";
import {
  OFFICIAL_CATALOG_SERVERS, type CrossCatalogDTO, type CrossCatalogRow, type CrossCatalogResource,
  type CrossCatalogIdentity, type OfficialCatalogServer,
} from "./catalog";

const HOME_FIELDS = {
  cards: ["cardId", "assetId", "prefix", "characterId", "cardType", "rarity", "releasedAt"],
  "support-cards": ["supportCardId", "assetId", "prefix", "cardName", "characterId", "characterIds", "cardType", "rarity", "releasedAt"],
  songs: ["musicId", "musicTitle", "bandId", "bandIds", "bandName", "artistId", "artistName", "musicType", "publishedAt", "jacketUrl", "jacketThumbUrl",
    "vocalCharacterIds", "composer", "lyricist", "arranger", "eventPublishedAt"],
  characters: ["characterId", "characterName", "englishName", "nickname", "bandId", "bandPart", "colorCode", "birthday", "slug",
    "faceImage", "thumbnailImage", "profileImage", "voiceActor", "description"],
  bands: ["bandId", "bandName", "description", "logo", "icon", "color", "colorCode"],
  events: ["id", "kind", "sourceTable", "sourceTables", "raw", "title", "image", "backgroundImage", "logo", "startAt", "endAt", "eventType", "homeStoryId", "effects"],
} satisfies Partial<Record<CrossCatalogResource, string[]>>;
type HomeResource = keyof typeof HOME_FIELDS;
function compact(row: CrossCatalogRow, resource: HomeResource): CrossCatalogRow {
  if (resource === "events") return homeEventDisplay(row);
  const keys = HOME_FIELDS[resource], result = Object.fromEntries(Object.entries(row).filter(([key]) => keys.includes(key)));
  const images = row.images as CrossCatalogRow | undefined;
  if (images?.thumbnail !== undefined) result.images = { thumbnail: images.thumbnail };
  return structuredClone(result);
}
/** The home shows the newest 24 songs and 12 cards; twice that leaves room for entries a reader's view hides. */
const HOME_RECENT = { songs: 48, cards: 48, "support-cards": 48 } as Partial<Record<CrossCatalogResource, number>>;
/** Release times are a number, a date string or one slot per region; the latest counts. */
function releaseTime(value: unknown): number {
  if (Array.isArray(value)) return Math.max(0, ...value.map(releaseTime));
  const time = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : 0;
}
/** Keeps every not-yet-released entry and the newest released ones; older history is never on the home page. */
function recentEntries(dto: CrossCatalogDTO, now = Date.now()): CrossCatalogDTO {
  const limit = HOME_RECENT[dto.resource];
  if (!limit || dto.entries.length <= limit) return dto;
  const dated = dto.entries.map((entry) => ({
    entry,
    time: Math.max(0, ...Object.values(entry.perServer).map((variant) => releaseTime(variant?.releasedAt))),
  }));
  const upcoming = dated.filter(({ time }) => time > now);
  const released = dated.filter(({ time }) => time <= now).sort((a, b) => b.time - a.time).slice(0, limit);
  const kept = new Set([...upcoming, ...released].map(({ entry }) => entry));
  return { ...dto, entries: dto.entries.filter((entry) => kept.has(entry)) };
}
/** Home projections retain merged entries and their per-server rows. */
export function compactCrossServerHomeCatalog(dto: CrossCatalogDTO): CrossCatalogDTO {
  if (!Object.hasOwn(HOME_FIELDS, dto.resource)) throw new Error("Resource has no compact home projection");
  const output = structuredClone({ ...recentEntries(dto), documents: {} }), resource = dto.resource as HomeResource;
  for (const entry of output.entries) {
    for (const variant of Object.values(entry.perServer)) if (variant) {
      variant.row = compact(variant.row, resource);
      variant.assets = compact(variant.assets, resource);
    }
    entry.nameOverrides = compact(entry.nameOverrides, resource);
    entry.content.overrides = compact(entry.content.overrides, resource);
    entry.content.supplements = entry.content.supplements.filter((item) => HOME_FIELDS[resource].includes(item.field) || item.field === "images.thumbnail");
    entry.content.fields = entry.content.fields.filter((item) => HOME_FIELDS[resource].includes(item.field));
  }
  return output;
}

/** Feed the existing HomeSeed contract. The configured build cache observes current once per server. */
export async function loadStaticCrossServerHome(selectedServer: OfficialCatalogServer, locale: string) {
  assertStaticServer(selectedServer);
  const reader = {
    async readIdentity(server: OfficialCatalogServer) {
      const identity = await staticCatalogRelease(server);
      return { ...identity, server };
    },
    readCollection: async (resource: CrossCatalogResource, identity: CrossCatalogIdentity) => {
      const value = await fetchStaticCatalog(resource, identity.server, identity);
      return resource === "songs" ? staticEventSongs(value as Record<string, CrossCatalogRow>, identity) : value;
    },
    readEntity: (resource: CrossCatalogResource, identity: CrossCatalogIdentity, id: string) => fetchStaticCatalog(`${resource}/${encodeURIComponent(id)}`, identity.server, identity),
  };
  const catalogs = await loadCrossServerCatalogs(["cards", "support-cards", "songs", "characters", "bands", "events"], { selectedServer, locale, reader, servers: ["jp", "intl"] });
  const serverMarks: Partial<Record<OfficialCatalogServer, { identity: CrossCatalogIdentity; marks: Record<string, string> }>> = {};
  await Promise.all(OFFICIAL_CATALOG_SERVERS.map(async (server) => {
    const identity = catalogs.cards?.identities[server];
    if (!identity) return;
    try {
      const value = await fetchStaticCatalog("ui-marks", server, identity);
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const marks = Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      serverMarks[server] = { identity: { ...identity }, marks };
    } catch { /* Unavailable marks do not borrow another server's symbols. */ }
  }));
  return { crossServerCatalogs: Object.fromEntries(Object.entries(catalogs).map(([key, dto]) => [key, compactCrossServerHomeCatalog(dto)])), serverMarks };
}
