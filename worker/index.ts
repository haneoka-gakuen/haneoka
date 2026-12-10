// L3 — GEB
// Input: HTTP、scheduled、queue、Env 绑定与执行上下文。
// Output: 静态／API 响应、后台任务及队列处理。
// Pos: [Map](L2.md)；Cloudflare 生产请求和任务组合根。
// Effects/Dependencies: HTML 更新基准与 ASSETS 发布绑定；连接 D1、R2、缓存、认证、外部服务与队列／容器。
import { handleImageRendition, renditionTarget } from "./image-derivatives";
import { handleReleaseHistory } from "./release-history";
import { describeCommunityDocument, serveCommunitySitemap } from "./community-seo";
import { rejectedResourceClient } from "./resource-clients";
import { stripDocumentVersion } from "../src/lib/document-address.ts";
import { serveMarkdownEntity } from "./markdown-documents";
import { CHART_ASSETS_PROJECTION, chartAssets } from "./chart-assets";
import { contentPublished } from "../src/lib/content-publication";
import { contentCacheEpoch, nextContentPublication, contentResourceBoundary, renditionMediaAccess,
  type ContentResourceIndex,
} from "./content-resources";
import { visibilityType } from "../src/lib/content-visibility-policy";
import { requestContentView, privateContentResponse, isContentBuildRequest } from "./content-view";
import { expandStoryDialogueQuery } from "./story-dialogue-expansion";
import { isPlayerProfilePagePath, isRemovedCatalogPagePath } from "../src/lib/temporary-public-routing";
import { contentVisible, filterContentData, type ContentView } from "../src/lib/content-view";
import { ARENA_PROJECTION } from "../src/lib/arena";
import { communityPagesEnabled, isCommunityPagePath, isCommunityCommentRequest } from "../src/lib/site-community";
import { serveSiteDiscovery } from "./site-discovery";
import { interfaceDocument, translateInterfaceDocument } from "./interface-documents";
import type { InterfaceLanguageId } from "../src/i18n/interface-language-options";
import { interfaceLanguageFromPath, interfacePath } from "../src/i18n/interface-route.ts";
import { CANONICAL_ORIGIN, isLocalHostname, isSiteHostname, isSiteOrigin, siteAssetUrl, siteLink, siteOrigin } from "../src/lib/site-origin";
import { communityStoryDocumentEtag, communityStoryDocumentPath, legacyCommunityStoryRedirectTarget, parseCommunityStoryDocument } from "../src/lib/community-story-route";
import { rewriteCommunityStructuredData } from "../src/lib/community-document-meta";
import { communityChartDocumentEtag, communityChartPath, communityChartPlayerPath, legacyCommunityChartRedirectTarget, parseCommunityChartDocument } from "../src/lib/community-chart-route";
import { readArenaCatalog } from "../src/lib/arena-catalog";
import { handleApiDiscovery } from "./api-discovery";
import { handleResourceImage } from "./resource-image";
import { handleContentVisibilityRequest } from "./content-visibility";
import { handlePublicStaticViewRequest } from "./public-static-view";
import { eventSongAvailability, type EventSongAvailability } from "../src/lib/event-song-release";
import { asset as gbpAsset, type GbpCatalog, type Region as GbpRegion } from "../src/lib/stamp-maker/gbp-catalog";
import { publicStampManifest } from "../src/lib/stamp-maker/public-manifest";
import { projectUiMarks, withUiMarksProjection } from "../src/lib/ui-marks.ts";
import catalogPageRollout from "../config/catalog-page-rollout.json";
import { parseHtmlJson } from "../src/lib/html-json";
import { handlePageData, type PageDataBindings } from "./catalog-page-data";
import { PageDataError, type PageSource } from "../src/lib/catalog-page-contract";
import { fnv1a32Shard } from "../src/lib/hash-partition.ts";
import { CRI_SOURCE_ROOT, criSourceDescriptor, mergeCriSourceTree } from "../src/lib/asset-page-data";
import type { SourceNode } from "../src/lib/source-tree-search";
import { contentAssetPath, eventPreviewAssetOwners, criSourceEntry, criSourceIndex } from "./content-resources";
import { refreshCommunityRanking, COMMUNITY_RANKING_CRON } from "./community-ranking";
import { handleCommunityBootstrap } from "./community-bootstrap";
import { retainRequestRead, withRequestWork } from "./request-work";
import { handleCommunityMediaQueue, reconcileCommunityMedia } from "./community-media";
export { CommunityMediaContainer } from "./community-media-container";
import { handleGekisoRoom } from "./gekiso-room";
export { GekisoRoom } from "./gekiso-room";
import { sonolusShareRedirectTarget } from "./sonolus-share";
import { handleOfficialPlayerApi } from "./official-player-api";
import { cleanupUnverifiedAccounts } from "./account-lifecycle";
import { handleOfficialRankingApi, officialRankingStatus } from "./official-ranking-api";
import { handleArenaRankingApi } from "./arena-ranking";
import { CAMERA_MANAGER_SOURCE, LIVE_ATLAS_SOURCE, atlasReferenceSource, atlasReferenceSprite, cameraManagerDescriptor, renamedAtlasPage, retiredObject } from "./retired-game-files";
import { handleEventPointRankingApi } from "./event-point-ranking";
import { handleAdminRequest } from "./admin";
import {
  applySiteSettings,
  anonymousDocument,
  isPublicResourceServer,
  restrictedResourceRequest,
} from "./site-settings";
import { serveStaticDocument, staticDocumentRedirect, staticPublicationContext } from "./static-documents";
import { staticDocumentLookupPath, acceptsGzip } from "../src/lib/static-documents";
import { legacyProviderRedirectTarget, providerEntityFromUrl } from "../src/lib/provider-entity-routing";
import { providerEntityHtmlPath, providerEntityJsonPath, providerEntityRoute, type ProviderEntityPayload } from "../src/lib/provider-entity-data";
import { providerCatalogBase } from "../src/lib/provider-page-data";
import { legacyStaticViewRedirectTarget, staticViewFromUrl } from "../src/lib/static-view-routing";
import { assetBrowserLocation, assetStaticDocumentFromUrl, assetStaticDocumentPath, legacyAssetRedirectTarget, isAssetBrowserDocument } from "../src/lib/asset-static-routing";
import { legacyPlaylistRedirectTarget, playlistStaticDocumentFromUrl } from "../src/lib/playlists/static-routing";
import { legacyEditorRedirectTarget } from "../src/lib/editor-document-route";
import { isCommunityForumDetailPath, restoreCommunityForumDetailShell } from "../src/lib/community-forum-document";
import { collectorFor, handleOfficialHost } from "./official-host";
import { handleAccountRegistrationRequest, handleAuthRequest } from "./auth";
import { handleAppAccountRequest } from "./app-account";
import { handleAvatarRequest } from "./avatar";
import { handleAppealRequest } from "./appeals";
import {
  bestdoriSonolusRevision,
  handleGarupaBestdoriApi,
  loadBestdoriSonolusCatalog,
  loadBestdoriSonolusChartText,
} from "./bestdori";
import { handleGameRecordsApi } from "./game-records";
import { handleSekaiApi } from "./sekai";
import { handleStampFontsRequest } from "./stamp-fonts";
import { handleChartImageRequest } from "./chart-image";
import { renderNativeChart } from "./chart-native-renderer";
import { negotiateRequestLocale } from "../src/i18n/negotiation";
import { eventArtworkIndex } from "../src/lib/event-artwork-index";
import { handleCommunityRequest } from "./community";
import { submitSonolusCommentReaction } from "./community-social";
import { handleSonolusAccountLink, handleSonolusAuthentication, readSonolusActor, sonolusAuthRoute } from "./sonolus-auth";
import {
  buildSonolusSnapshotBackground,
  composeSonolusSongBackground,
  parseSonolusBackgroundRoute,
  snapshotArtPath,
  snapshotBackgroundItem,
  sonolusBackgroundJsonResource,
  sonolusBackgroundName,
  sonolusBackgroundResource,
  type SonolusBackgroundRoute,
  sonolusSnapshotBackgroundSearch,
  sonolusSnapshotBackgroundTitle,
  sonolusSnapshotImageRevision,
  sonolusSongBackgroundAspect,
  sonolusSongBackgroundVersion,
  sonolusSongBackgroundImageRevision,
} from "./sonolus-background";
import { handleCommunityPlaylistRequest } from "./community-playlists";
import { handleCommunityStoryRequest, cleanupCommunityStories, reconcilePendingCommunityStories } from "./community-stories";
import { reconcileStoryAssets } from "./community-story-assets";
import {
  addSonolusCommunityCounts,
  submitSonolusChartLike,
  handleCommunityChartRequest,
  communitySonolusProviders,
  communitySonolusRows,
  cleanupCommunityCharts,
} from "./community-charts";
import type { ChartMediaRef } from "../src/lib/chart-creation/community-types";
import { handleCommunityForumsRequest } from "./community-forums";
import { handleCommunityEntityRequest, publicEntityDiscussion, readPublicEntityCommentPage, submitSonolusEntityComment } from "./community-entities";
import type { CommunityEntityTarget } from "./community-entity-guard";
import { createCommunityEntityResolver } from "./community-entity-catalog";
import { handleSearchRequest, syncSearchIndex } from "./search-index";
import { handleCommunityActivityRequest } from "./community-activity";
import { handleAnnouncementsRequest } from "./announcements";
import { announcementDocumentRequest, rewriteAnnouncementDocument } from "../src/lib/announcement-document";
import { handleModerationQueue, reconcileModerationState } from "./moderation";
import { handleProfileRequest } from "./profile";
import { handleTeamInventoryRequest, readTeamBody } from "./team-inventory";
import { handleTeamWorkspaceRequest } from "./team-workspace";
import { handleTeamBoxRequest } from "./team-box";
import { handleGameToolAccounts } from "./game-tool-accounts";
import { handlePrivateGameSaves } from "./private-game-saves";
import { handleAccountApiTokenRequest } from "./account-api-tokens";
import { handleGachaHistoryRequest } from "./gacha-history";
import { handleScreenshotRecognitionRequest } from "../packages/community-media/worker";
import { handleKofiSponsorRequest } from "./kofi-sponsors";
import { handleSponsorFeedRequest } from "./sponsors";
import { moveEventHistory, pruneEventHistory } from "./game-event-history";
import { createRecognitionReferenceProvider } from "./recognition-reference";
import priorityResources from "../config/priority-pages.json";
import { handleTeamBuilderData } from "./team-builder-data";
import { handlePublicProfileRequest } from "./public-profile";
import { withD1Session, withPrimaryD1 } from "./d1-session";
import { affectsAnonymousCommunity, cachedCommunityRead, edgeCacheable, markCommunityMutation } from "./community-edge-cache";
import { cleanupCommunityUploads, handleUploadRequest } from "./uploads";
import {
  projectCatalogCharts,
  sonolusChartFacts,
  sonolusMetadataLine,
  type ChartDescriptor,
  type ChartCatalogSnapshot,
  type ChartDataPayload,
  type ChartDataProvider,
  type PreparedChartData,
  RevisionCache,
  sonolusLevelName,
  sonolusPlaylistName,
  sonolusServerFromLevelName,
  SonolusLevelService,
} from "@haneoka/sonolus-core";
import {
  OUR_NOTES_LANE_SKIN_NAMES,
  OUR_NOTES_NOTE_EFFECT_SKIN_NAMES,
  OUR_NOTES_NOTE_SE_GROUP_NAMES,
  OUR_NOTES_NOTE_SKIN_NAMES,
  OUR_NOTES_STAGE_NAMES,
} from "@haneoka/cassiopeia-plugin-our-notes";
import {
  isReleaseServer,
  legacyEntityRedirectTarget,
  legacyCollectionRedirectTarget,
  legacyHomeRedirectTarget,
  documentPrefixRedirectTarget,
  documentPrefixResponse,
  releaseServerFromCookie,
  parseResourceRoute,
  resourcePath,
  storyCollectionPath,
  type ResourceKind,
  type ResourceRoute,
} from "../src/lib/resource-route";
import {
  SONOLUS_VERSION,
  OUR_NOTES_SONOLUS_ITEM_NAMES,
  sonolusClientVersion,
  createOurNotesSonolusItemLabels,
  encodeSonolusLocalizedText,
  sonolusSongCategoryTitle,
  localizeSonolusDocument,
  parseReleaseChartDataId,
  ReleaseChartCatalogProvider,
  ReleaseLevelTemplateProvider,
  RuntimeChartDataProvider,
} from "@haneoka/sonolus";

const OUR_NOTES_SONOLUS_ITEM_LABELS = createOurNotesSonolusItemLabels({
  noteSkins: OUR_NOTES_NOTE_SKIN_NAMES,
  laneSkins: OUR_NOTES_LANE_SKIN_NAMES,
  noteEffectSkins: OUR_NOTES_NOTE_EFFECT_SKIN_NAMES,
  stages: OUR_NOTES_STAGE_NAMES,
  noteSeGroups: OUR_NOTES_NOTE_SE_GROUP_NAMES,
});

type JsonPrimitive = boolean | null | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

interface Release {
  identityKey: string;
  indexPrefix: string;
  manifestKey: string;
  releaseId: string;
  server: string;
  sourceId: string;
}

interface ReleaseCacheEntry {
  expiresAt: number;
  value: Release;
}

interface ResourceServerRoute {
  baseServer?: "jp" | "intl";
  resourcePrefix: string;
  slug: string;
}

interface ResourceServerRouteCacheEntry {
  expiresAt: number;
  value: ResourceServerRoute | null;
}

interface ResourceServerRouteListCacheEntry {
  expiresAt: number;
  value: readonly ResourceServerRoute[];
}

interface ReleaseRegistryRow {
  displayName: string;
  region: string;
  slug: string;
}

interface ReleaseEntry {
  bytes: number;
  key: string;
  mediaType: string;
}

interface CatalogShardStorage {
  count: number;
  prefix: string;
  shards: ReadonlySet<string>;
}

interface CatalogRelationStorage extends CatalogShardStorage {
  entityCount: number;
  valueMode: "ids" | "records";
}

interface CatalogViewStorage {
  count: number;
  entities: CatalogShardStorage;
  index: string;
  path: readonly string[];
  shape: "array" | "object";
}

interface CatalogResourceStorage {
  count: number;
  entities: CatalogShardStorage | null;
  index: string;
  kind: string;
  relations: Readonly<Record<string, CatalogRelationStorage>>;
  views: Readonly<Record<string, CatalogViewStorage>>;
}

interface CatalogStorageManifest {
  document: JsonObject;
  resources: Readonly<Record<string, CatalogResourceStorage>>;
  summary: string;
}

interface R2ResponseOptions {
  attachment?: boolean;
  cacheControl?: string;
  contentEncoding?: "gzip";
  expectedBytes?: number;
  varyAcceptEncoding?: boolean;
}

interface GameClientManifest {
  addressablesIndexPrefix: string;
  catalogFile: string;
  catalogHashFile: string;
  embeddedCatalogFile: string;
  platform: string;
  sourceId: string;
  systemVersion: string;
}

interface GameClientAddressableEntry {
  bytes: number;
  digest: string;
  role: "catalog" | "catalog-hash" | "embedded-catalog" | "unity-bundle";
}

interface GarupaMasterPointer {
  manifestKey: string;
  snapshotId: string;
}

interface GarupaMasterPointerCacheEntry {
  expiresAt: number;
  value: GarupaMasterPointer;
}

interface GarupaMasterFile {
  bytes: number;
  mediaType: string;
  sha256: string;
}

interface GarupaMasterSnapshot {
  files: ReadonlyMap<string, GarupaMasterFile>;
  playlistPath: string;
  snapshotId: string;
}

type GameClientRoute =
  | { kind: "addressable"; filename: string; platform: string }
  | { kind: "manifest" }
  | { kind: "master"; filename: string };

type ReleaseIndexEntries = Record<string, JsonValue>;
type ByteRange = { end: number; length: number; start: number };
type RangeResult = ByteRange | { invalid: true } | null;

const MIME: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ktx2": "image/ktx2",
  ".gif": "image/gif",
  ".glb": "model/gltf-binary",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".atlas": "text/plain; charset=utf-8",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};
const INLINE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "application/gzip",
  "application/json",
  "application/vnd.sqlite3",
  "application/x-ndjson",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "image/gif",
  "image/jpeg",
  "image/ktx2",
  "image/png",
  "image/webp",
  "model/gltf-binary",
  "text/plain",
  "video/mp4",
  "video/webm",
]);

const POINTER_TTL_MS = 30_000;
const POINTER_EDGE_TTL_SECONDS = 60;
const POINTER_CACHE_LIMIT = 128;
// Structured catalogue documents are snapshot-oriented and shared by the
// Garupa playlist and catalog APIs. The edge caches them under a
// release-scoped key (a promoted release invalidates them immediately), but
// the URLs themselves are stable, so browsers validate them on every load.
// Edge freshness is independent of the browser policy.
const API_CACHE_TTL = 86_400;
const CATALOG_API_CACHE_CONTROL = "public, max-age=0, must-revalidate";
// Release-pinned media (`?release=r-…`) is content-addressed by its release.
const PINNED_MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";
// Game artwork at a path changes only with a game update; a reader keeps it six hours, then revalidates behind it.
const UNPINNED_MEDIA_CACHE_CONTROL = "public, max-age=21600, stale-while-revalidate=604800";
// Release-pinned catalogue JSON is immutable in content, but its worker
// representation can change with a deployment; match the edge cache's day.
const PINNED_CATALOG_API_CACHE_CONTROL = "public, max-age=86400";
// The release registry changes only when staff activate, retire, or rename an
// Our Notes resource server. Treat it like other directory data: fresh daily,
// while a background refresh absorbs an administrative change without making
// every page load query D1.
const RELEASE_REGISTRY_CACHE_TTL = 86_400;
const RELEASE_REGISTRY_CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800";
const SOURCE_CACHE_TTL = 86_400;
const MEDIA_CACHE_TTL = 7 * 86_400;
const CAS_PREFIX = "cas/v1/sha256";
const RESOURCE_SERVER_CACHE_TTL_MS = 15_000;
const RESOURCE_SERVER_CACHE_LIMIT = 128;
const RELEASE_REPRESENTATION_VERSION = "v4-catalog-details";
const RELEASE_INDEX_ALGORITHM = "fnv1a32-mod-256";
const RELEASE_INDEX_SHARDS = 256;
const RELEASE_INDEX_CACHE_LIMIT = 64;
const CATALOG_STORAGE_SCHEMA = "haneoka-catalog-storage-v2";
const CATALOG_STORAGE_MANIFEST_PATH = "api/v1/catalog/manifest.json";
const CATALOG_STORAGE_MANIFEST_CACHE_LIMIT = 32;
const CATALOG_RESOURCE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;
const CATALOG_RELATION_PATTERN = CATALOG_RESOURCE_PATTERN;
const CATALOG_ROUTE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/u;
const RESOURCE_SERVER_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/u;
const RESOURCE_PREFIX_PATTERN = /^[a-z0-9](?:[a-z0-9/_-]{0,198}[a-z0-9])?$/u;
const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const RELEASE_ID_PATTERN = /^r-[a-f0-9]{20}$/u;
const RELEASE_IDENTITY_SCHEMA = "haneoka-resource-release-identity-v1";
const RELEASE_IDENTITY_FILENAME = "release-identity.json";
const RELEASE_IDENTITY_KEYS = ["releaseId", "schema", "server", "sourceId"] as const;
const RESOURCE_SERVER_REGIONS = new Set(["global", "jp", "kr", "tw", "cn", "en"]);
const SERVER_FIRST_LOCALES = new Set(["ja", "en", "zh-TW", "zh-CN", "ko"]);

const GAME_CLIENT_SCHEMA = "haneoka-game-client-v1";
const GAME_CLIENT_ADDRESSABLES_INDEX_SCHEMA = "haneoka-game-client-addressables-index-v1";
const GAME_CLIENT_INDEX_CACHE_LIMIT = 64;
const GAME_CLIENT_MANIFEST_CACHE_LIMIT = 4;
const GAME_CLIENT_POINTER_TTL = 30;
const GAME_CLIENT_MASTER_TTL = 600;
const GAME_CLIENT_IMMUTABLE_TTL = 31_536_000;
const GAME_CLIENT_MASTER_FILE_PATTERN = /^Master[A-Za-z0-9_]+\.bin$/u;

const GARUPA_MASTER_POINTER_KEY = "garupa-master/jp/current.json";
const GARUPA_MASTER_POINTER_SCHEMA = "haneoka-garupa-master-pointer-v1";
const GARUPA_MASTER_SNAPSHOT_SCHEMA = "haneoka-garupa-master-snapshot-v1";
const GARUPA_MASTER_SERVER = "jp";
const GARUPA_MASTER_POINTER_TTL = 30;
const GARUPA_MASTER_SNAPSHOT_CACHE_LIMIT = 8;
const GARUPA_MASTER_FILE_LIMIT = 20_000;
const GARUPA_MASTER_SNAPSHOT_ID_PATTERN = /^m-[a-f0-9]{20}$/u;
const GARUPA_MASTER_ROOTS = ["archive", "projections", "schema"] as const;
const GARUPA_MASTER_WEB_PATHS = {
  bands: "projections/bands.json",
  manifest: "projections/manifest.json",
  playlists: "projections/playlists.json",
  songs: "projections/songs.json",
  stageChallenges: "projections/stage-challenges.json",
} as const;

const CORS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match, Content-Type, Authorization",
  "Access-Control-Expose-Headers":
    "Accept-Ranges, Content-Length, Content-Range, ETag, X-Haneoka-Garupa-Snapshot-Id, X-Haneoka-Release-Id, X-Haneoka-Source-Id, X-Request-Id",
};
const SONOLUS_JSON_HEADERS: Readonly<Record<string, string>> = {
  ...CORS,
  "Access-Control-Allow-Headers": `${CORS["Access-Control-Allow-Headers"]}, Sonolus-Session, Sonolus-Signature`,
  "Access-Control-Expose-Headers": `${CORS["Access-Control-Expose-Headers"]}, Sonolus-Version`,
  "Content-Type": "application/json; charset=utf-8",
  "Sonolus-Version": SONOLUS_VERSION,
};
const SONOLUS_REPOSITORY_HEADERS: Readonly<Record<string, string>> = {
  ...SONOLUS_JSON_HEADERS,
  "Cache-Control": "public, max-age=31536000, immutable",
};
const isJsonValue = (value: unknown): value is JsonValue => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return true;
  }
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value !== "object") return false;
  return Object.values(value).every(isJsonValue);
};

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const UI_MARK_SOURCE = "metadata/sources/Assets/AddressableResources/UI/Atlas/FixUiSpriteAtlas.spriteatlasv2.json";

const parseJson = (text: string): JsonValue => {
  const value: unknown = JSON.parse(text);
  if (!isJsonValue(value)) throw new Error("JSON contains a value that cannot be represented safely");
  return value;
};

const extension = (key: string): string => {
  const slash = key.lastIndexOf("/");
  const dot = key.lastIndexOf(".");
  return dot > slash ? key.slice(dot).toLowerCase() : "";
};

function decodePathPart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function cleanRelativePath(value: string): string | null {
  const output: string[] = [];
  for (const raw of value.split("/")) {
    if (!raw) continue;
    const part = decodePathPart(raw);
    if (!part || part === "." || part === ".." || part.includes("/") || part.includes("\\") || part.includes("\0")) {
      return null;
    }
    output.push(part);
  }
  return output.join("/");
}

function isServerFirstDocumentPath(pathname: string, sources?: readonly string[]): boolean {
  const parts = pathname.split("/").filter(Boolean);
  return parts.length >= 2 && isReleaseServer(parts[0], sources) && SERVER_FIRST_LOCALES.has(parts[1] || "");
}

const DOCUMENT_RESOURCE_NAMES: Readonly<Partial<Record<ResourceKind, string>>> = {
  characters: "characters",
  songs: "songs",
  "member-cards": "cards",
  "support-cards": "support-cards",
  comics: "comics",
  stamps: "stamps",
  stickers: "stickers",
  backgrounds: "backgrounds",
  "chat-customizations": "chat-customizations",
  "band-items": "band-items",
  items: "items",
  events: "events",
  gacha: "gacha",
  "login-campaigns": "login-campaigns",
  shop: "shop",
  exchange: "exchange",
  circle: "circle",
  challenge: "challenge",
  passes: "passes",
  stories: "stories",
  missions: "missions",
  "tgw-card": "tgw-card",
  live2d: "live2d",
  spine: "spine",
  help: "help",
};
const STORY_MODES = new Set(["band", "link", "home", "afterlive", "tutorial"]);

interface DocumentEntityAvailability {
  entity: JsonObject;
  storyMode?: "band" | "link" | "home" | "afterlive" | "tutorial";
}

function storyModeForEntity(entity: JsonObject): DocumentEntityAvailability["storyMode"] {
  if (Number(entity.chapterId || 0) < 900_000) return "band";
  switch (entity.chapterKey) {
    case "asset_linkstory":
      return "link";
    case "asset_home":
      return "home";
    case "asset_afterlive":
      return "afterlive";
    case "asset_tutorial":
      return "tutorial";
    default:
      return undefined;
  }
}

const validResourcePrefix = (value: string): boolean =>
  RESOURCE_PREFIX_PATTERN.test(value) &&
  !value.includes("..") &&
  !value.includes("//") &&
  value.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");

function requestId(request: Request): string {
  return request.headers.get("cf-ray") || crypto.randomUUID();
}

function errorResponse(
  request: Request,
  status: number,
  code: string,
  message: string,
  suppliedRequestId: string | null = null,
): Response {
  const id = suppliedRequestId || requestId(request);
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ error: { code, message, requestId: id } }), {
    status,
    headers: {
      ...CORS,
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Request-Id": id,
    },
  });
}

class ReleaseIdentityError extends Error {
  readonly status: 404 | 502;
  readonly code: "release_identity_missing" | "release_identity_invalid";

  constructor(status: 404 | 502, code: "release_identity_missing" | "release_identity_invalid", message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function jsonResponse(request: Request, value: JsonValue, cacheControl = "public, max-age=60"): Response {
  return new Response(request.method === "HEAD" ? null : JSON.stringify(value), {
    status: 200,
    headers: { ...CORS, "Cache-Control": cacheControl, "Content-Type": "application/json; charset=utf-8" },
  });
}

const pointerCache = new Map<string, ReleaseCacheEntry>();
const requestedReleaseCache = new Map<string, Promise<Release | null>>();
const resourceServerRouteCache = new Map<string, ResourceServerRouteCacheEntry>();
let resourceServerRouteListCache: ResourceServerRouteListCacheEntry | undefined;
const catalogStorageManifestCache = new Map<string, Promise<CatalogStorageManifest | null>>();
const sonolusLevelService = new SonolusLevelService(3);
const gameClientManifestCache = new Map<string, Promise<GameClientManifest>>();
const gameClientAddressablesIndexCache = new Map<string, Promise<Record<string, GameClientAddressableEntry>>>();
let garupaMasterPointerCache: GarupaMasterPointerCacheEntry | null = null;
const garupaMasterSnapshotCache = new Map<string, Promise<GarupaMasterSnapshot>>();

function cacheResourceServerRoute(slug: string, entry: ResourceServerRouteCacheEntry, now: number): void {
  if (!resourceServerRouteCache.has(slug) && resourceServerRouteCache.size >= RESOURCE_SERVER_CACHE_LIMIT) {
    for (const [key, cached] of resourceServerRouteCache) {
      if (cached.expiresAt <= now) resourceServerRouteCache.delete(key);
    }
    if (resourceServerRouteCache.size >= RESOURCE_SERVER_CACHE_LIMIT) {
      const oldest = resourceServerRouteCache.keys().next().value;
      if (oldest) resourceServerRouteCache.delete(oldest);
    }
  }
  resourceServerRouteCache.set(slug, entry);
}

function cacheCurrentRelease(key: string, entry: ReleaseCacheEntry, now: number): void {
  if (!pointerCache.has(key) && pointerCache.size >= POINTER_CACHE_LIMIT) {
    for (const [cachedKey, cached] of pointerCache) {
      if (cached.expiresAt <= now) pointerCache.delete(cachedKey);
    }
    if (pointerCache.size >= POINTER_CACHE_LIMIT) {
      const oldestKey = pointerCache.keys().next().value;
      if (oldestKey) pointerCache.delete(oldestKey);
    }
  }
  pointerCache.delete(key);
  pointerCache.set(key, entry);
}

async function activeResourceServer(env: Env, slug: string): Promise<ResourceServerRoute | null> {
  if (!isPublicResourceServer(slug)) return null;
  if (!RESOURCE_SERVER_SLUG_PATTERN.test(slug)) return null;
  const now = Date.now();
  const cached = resourceServerRouteCache.get(slug);
  if (cached && cached.expiresAt > now) return cached.value;
  const row = await env.DB.prepare(
    `SELECT slug, region, resource_prefix AS resourcePrefix
     FROM resource_server
     WHERE slug = ? AND status = 'active'
     LIMIT 1`,
  )
    .bind(slug)
    .first<{ resourcePrefix: string; slug: string; region: string }>();
  const value =
    row?.slug === slug && validResourcePrefix(row.resourcePrefix)
      ? {
          resourcePrefix: row.resourcePrefix,
          slug: row.slug,
          baseServer: row.region === "jp" ? ("jp" as const) : ("intl" as const),
        }
      : null;
  cacheResourceServerRoute(slug, { expiresAt: now + RESOURCE_SERVER_CACHE_TTL_MS, value }, now);
  return value;
}

async function activeResourceServers(env: Env): Promise<readonly ResourceServerRoute[]> {
  const now = Date.now();
  if (resourceServerRouteListCache && resourceServerRouteListCache.expiresAt > now) {
    return resourceServerRouteListCache.value;
  }
  const result = await env.DB.prepare(
    `SELECT slug, region, resource_prefix AS resourcePrefix
     FROM resource_server
     WHERE status = 'active' AND slug IN ('jp', 'intl')
     ORDER BY slug`,
  ).all<{ resourcePrefix: string; slug: string; region: string }>();
  const routes = result.results.map((row) => {
    if (
      typeof row.slug !== "string" ||
      typeof row.resourcePrefix !== "string" ||
      !RESOURCE_SERVER_SLUG_PATTERN.test(row.slug) ||
      !validResourcePrefix(row.resourcePrefix)
    ) {
      throw new Error("invalid active resource server route");
    }
    return {
      resourcePrefix: row.resourcePrefix,
      slug: row.slug,
      baseServer: row.region === "jp" ? ("jp" as const) : ("intl" as const),
    };
  });
  if (new Set(routes.map((route) => route.slug)).size !== routes.length) {
    throw new Error("duplicate active resource server route");
  }
  const value = Object.freeze(routes);
  for (const route of value) {
    cacheResourceServerRoute(route.slug, { expiresAt: now + RESOURCE_SERVER_CACHE_TTL_MS, value: route }, now);
  }
  resourceServerRouteListCache = { expiresAt: now + RESOURCE_SERVER_CACHE_TTL_MS, value };
  return value;
}

function releaseRegistryCacheRequest(request: Request): Request {
  const url = new URL(request.url);
  url.pathname = "/api/v1/releases";
  url.search = "?scope=formal-v2";
  return new Request(url, request);
}

async function handleReleaseRegistryApi(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  if (pathname !== "/api/v1/releases") return null;
  const response = await edgeCached(
    releaseRegistryCacheRequest(request),
    ctx,
    RELEASE_REGISTRY_CACHE_TTL,
    async () => {
      const result = await env.DB.prepare(
        `SELECT slug, display_name AS displayName, region
         FROM resource_server
         WHERE status = 'active' AND slug IN ('jp', 'intl')
         ORDER BY region, display_name COLLATE NOCASE, slug`,
      ).all<ReleaseRegistryRow>();
      const releases = result.results.map((row) => {
        if (
          !RESOURCE_SERVER_SLUG_PATTERN.test(row.slug) ||
          !row.displayName.trim() ||
          row.displayName.length > 80 ||
          !RESOURCE_SERVER_REGIONS.has(row.region)
        ) {
          throw new Error("invalid active resource server registry row");
        }
        return { id: row.slug, displayName: row.displayName, region: row.region };
      });
      return jsonResponse(request, { releases }, RELEASE_REGISTRY_CACHE_CONTROL);
    },
    RELEASE_REGISTRY_CACHE_CONTROL,
  );
  return response;
}

async function currentRelease(env: Env, server: ResourceServerRoute, fresh = false): Promise<Release | null> {
  const key = `${server.resourcePrefix}/current.json`;
  const now = Date.now();
  const cached = pointerCache.get(key);
  if (!fresh && cached && cached.expiresAt > now) {
    pointerCache.delete(key);
    pointerCache.set(key, cached);
    return cached.value;
  }
  // Keep the short publication-check cache independent of ordinary reads.
  const text = await cachedR2Text(env, key, fresh ? 10 : POINTER_EDGE_TTL_SECONDS, fresh ? "fresh" : undefined);
  if (text === null) return null;
  const value = parseJson(text);
  if (!isJsonObject(value)) throw new Error(`invalid release pointer: ${key}`);
  const releaseId = typeof value.releaseId === "string" ? value.releaseId : "";
  const sourceId = typeof value.sourceId === "string" ? value.sourceId : "";
  const manifestKey = `${server.resourcePrefix}/releases/${releaseId}/release.json`;
  const indexPrefix = `${server.resourcePrefix}/releases/${releaseId}/index/`;
  const releaseIndex = isJsonObject(value.releaseIndex) ? value.releaseIndex : null;
  if (
    value.server !== server.slug ||
    value.schema !== "haneoka-resource-pointer-v1" ||
    !RELEASE_ID_PATTERN.test(releaseId) ||
    !SOURCE_ID_PATTERN.test(sourceId) ||
    value.releaseManifest !== manifestKey ||
    releaseIndex?.algorithm !== RELEASE_INDEX_ALGORITHM ||
    releaseIndex.shards !== RELEASE_INDEX_SHARDS ||
    releaseIndex.prefix !== indexPrefix
  ) {
    throw new Error(`invalid release pointer: ${key}`);
  }
  const release: Release = {
    identityKey: `${server.resourcePrefix}/releases/${releaseId}/${RELEASE_IDENTITY_FILENAME}`,
    indexPrefix,
    manifestKey,
    releaseId,
    server: server.slug,
    sourceId,
  };
  cacheCurrentRelease(key, { expiresAt: now + POINTER_TTL_MS, value: release }, now);
  return release;
}

/**
 * Resolve an explicitly requested immutable release. An exact match with the
 * validated current pointer is a migration fast path; every other release is
 * resolved only from its tiny immutable identity descriptor.
 */
async function requestedRelease(env: Env, server: ResourceServerRoute, releaseId: string): Promise<Release | null> {
  if (!RELEASE_ID_PATTERN.test(releaseId)) return null;
  const key = `${server.slug}\u0000${server.resourcePrefix}\u0000${releaseId}`;
  const existing = requestedReleaseCache.get(key);
  if (existing) {
    requestedReleaseCache.delete(key);
    requestedReleaseCache.set(key, existing);
    return existing;
  }
  const current = pointerCache.get(`${server.resourcePrefix}/current.json`);
  if (current && current.expiresAt > Date.now() && current.value.releaseId === releaseId) return current.value;
  let immutable = false;
  const pending = (async () => {
    const manifestKey = `${server.resourcePrefix}/releases/${releaseId}/release.json`;
    const identityKey = `${server.resourcePrefix}/releases/${releaseId}/${RELEASE_IDENTITY_FILENAME}`;
    const value = await readR2Json(env, identityKey, IMMUTABLE_R2_TTL);
    if (value === null) {
      const current = await currentRelease(env, server);
      if (current?.releaseId === releaseId) return current;
      throw new ReleaseIdentityError(
        404,
        "release_identity_missing",
        `Requested release identity descriptor is missing: ${identityKey}; backfill the retained R2 release descriptor`,
      );
    }
    if (
      !isJsonObject(value) ||
      Object.keys(value).sort().join("\0") !== RELEASE_IDENTITY_KEYS.join("\0") ||
      value.schema !== RELEASE_IDENTITY_SCHEMA ||
      value.server !== server.slug ||
      value.releaseId !== releaseId ||
      typeof value.sourceId !== "string" ||
      !SOURCE_ID_PATTERN.test(value.sourceId)
    ) {
      throw new ReleaseIdentityError(
        502,
        "release_identity_invalid",
        `Invalid requested release identity descriptor: ${identityKey}`,
      );
    }
    immutable = true;
    return {
      identityKey,
      indexPrefix: `${server.resourcePrefix}/releases/${releaseId}/index/`,
      manifestKey,
      releaseId,
      server: server.slug,
      sourceId: value.sourceId,
    };
  })();
  retainRequestRead(pending);
  requestedReleaseCache.set(key, pending);
  while (requestedReleaseCache.size > POINTER_CACHE_LIMIT) {
    const oldestKey = requestedReleaseCache.keys().next().value;
    if (!oldestKey) break;
    requestedReleaseCache.delete(oldestKey);
  }
  try {
    const value = await pending;
    // A current-pointer fallback is valid only while that pointer is current.
    // Retain immutable descriptors, never promote this migration fallback into
    // an indefinitely cached historical release.
    if (!immutable && requestedReleaseCache.get(key) === pending) requestedReleaseCache.delete(key);
    return value;
  } catch (error) {
    if (requestedReleaseCache.get(key) === pending) requestedReleaseCache.delete(key);
    throw error;
  }
}

function releaseCacheRequest(request: Request, releaseRevision: string): Request {
  const url = new URL(request.url);
  url.searchParams.delete("spoiler");
  url.searchParams.delete("__content-view");
  url.searchParams.delete("__content");
  url.searchParams.delete("cv");
  url.searchParams.delete("asset");
  url.searchParams.delete("release");
  url.searchParams.set("__release", releaseRevision);
  url.searchParams.set("__representation", RELEASE_REPRESENTATION_VERSION);
  return new Request(url, request);
}

function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//, "");
}

function etagMatches(value: string | null, etag: string | null): boolean {
  if (!value || !etag) return false;
  if (value.trim() === "*") return true;
  return value.split(",").map(normalizeEtag).includes(normalizeEtag(etag));
}

function parseRange(value: string | null, size: number): RangeResult {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(size) || size <= 0) return { invalid: true };
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size)
      return { invalid: true };
    end = Math.min(end, size - 1);
  }
  return start <= end ? { start, end, length: end - start + 1 } : { invalid: true };
}

const cacheControlFor = (contentType: string): string =>
  contentType.includes("json")
    ? "public, max-age=300, must-revalidate"
    : "public, max-age=604800, stale-while-revalidate=2592000";

async function serveR2Object(
  env: Env,
  request: Request,
  key: string,
  contentType?: string,
  options: R2ResponseOptions = {},
): Promise<Response | null> {
  const requestedType = contentType || MIME[extension(key)] || "application/octet-stream";
  const mediaType = requestedType.split(";", 1)[0]?.trim().toLocaleLowerCase("en-US") || "";
  const safeInline = INLINE_MEDIA_TYPES.has(mediaType);
  const finalType = safeInline ? requestedType : "application/octet-stream";
  let rangeHeader = request.method === "GET" && !options.contentEncoding ? request.headers.get("Range") : null;
  const ifNoneMatch = request.headers.get("If-None-Match");
  const ifRange = request.headers.get("If-Range");
  const headersFor = (object: R2Object): Headers => {
    const headers = new Headers(CORS);
    object.writeHttpMetadata(headers);
    headers.set("Content-Type", finalType);
    headers.set("Accept-Ranges", options.contentEncoding ? "none" : "bytes");
    if (options.contentEncoding) headers.set("Content-Encoding", options.contentEncoding);
    if (options.varyAcceptEncoding) headers.append("Vary", "Accept-Encoding");
    headers.set("Cache-Control", options.cacheControl || cacheControlFor(finalType));
    headers.set("ETag", object.httpEtag);
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!safeInline && options.attachment !== false) headers.set("Content-Disposition", "attachment");
    return headers;
  };
  const validateSize = (object: R2Object): void => {
    if (options.expectedBytes !== undefined && object.size !== options.expectedBytes) {
      throw new Error(`R2 object size mismatch: ${key}`);
    }
  };

  const knownRange = options.expectedBytes === undefined ? null : parseRange(rangeHeader, options.expectedBytes);
  const directRange = knownRange && !("invalid" in knownRange) && !ifRange ? knownRange : null;
  const responseFor = (object: R2Object, body: ReadableStream | null, range: ByteRange | null, status = range ? 206 : 200) => {
    const headers = headersFor(object);
    if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${object.size}`);
    if (status !== 304) headers.set("Content-Length", String(range?.length ?? object.size));
    return new Response(body, {
      status,
      headers,
      encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic",
    });
  };

  if (request.method !== "HEAD" && (!rangeHeader || directRange)) {
    const tags = ifNoneMatch?.split(",").map(normalizeEtag).filter((tag) => /^"[^"]*"$/u.test(tag)).join(", ");
    const validator = ifNoneMatch?.trim() === "*" ? "*" : tags;
    const object = await env.ASSET_BUCKET.get(key, {
      ...(validator ? { onlyIf: new Headers({ "If-None-Match": validator }) } : {}),
      ...(directRange ? { range: { offset: directRange.start, length: directRange.length } } : {}),
    });
    if (!object) return null;
    validateSize(object);
    return "body" in object
      ? responseFor(object, object.body, directRange)
      : responseFor(object, null, null, 304);
  }

  const metadata = await env.ASSET_BUCKET.head(key);
  if (!metadata) return null;
  validateSize(metadata);
  if (etagMatches(ifNoneMatch, metadata.httpEtag)) return responseFor(metadata, null, null, 304);
  if (request.method === "HEAD") return responseFor(metadata, null, null);
  if (ifRange && ifRange.trim() !== metadata.httpEtag) rangeHeader = null;
  const range = parseRange(rangeHeader, metadata.size);
  if (range && "invalid" in range) {
    const headers = headersFor(metadata);
    headers.set("Content-Range", `bytes */${metadata.size}`);
    return new Response(null, { status: 416, headers });
  }
  const object = await env.ASSET_BUCKET.get(key, range ? { range: { offset: range.start, length: range.length } } : undefined);
  if (!object) return null;
  validateSize(object);
  return responseFor(object, object.body, range);
}

async function edgeCached(
  request: Request,
  ctx: ExecutionContext,
  ttl: number,
  producer: () => Promise<Response>,
  cacheControl?: string,
  opaqueGzip = false,
  options?: { cache?: Cache; checked?: boolean },
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return producer();
  const cache = options?.cache ?? caches.default;
  const hit = options?.checked ? null : await readEdgeCache(request, ctx, cacheControl, opaqueGzip, cache);
  if (hit) return hit;
  const headers = new Headers(request.headers);
  for (const name of ["Range", "If-Range", "If-None-Match", "If-Modified-Since"]) headers.delete(name);
  const cacheKey = new Request(request.url, { method: "GET", headers });
  const response = await producer();
  if (request.method === "HEAD") return response;
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range") || "");
  const completeRange =
    response.status === 206 &&
    range &&
    Number.isSafeInteger(Number(range[2])) &&
    Number(range[2]) > 0 &&
    Number(range[1]) + 1 === Number(range[2]) &&
    response.headers.get("Content-Length") === range[2];
  if (response.status === 200 || completeRange) {
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set(
      "Cache-Control",
      cacheControl || responseHeaders.get("Cache-Control") || `public, max-age=${ttl}`,
    );
    const outgoing = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      encodeBody: responseHeaders.has("Content-Encoding") ? "manual" : "automatic",
    });
    const cached = outgoing.clone();
    const cacheResponseHeaders = new Headers(cached.headers);
    cacheResponseHeaders.set(
      "Cache-Control",
      cacheControl ? `public, max-age=${ttl}` : cached.headers.get("Cache-Control") || `public, max-age=${ttl}`,
    );
    cacheResponseHeaders.delete("Content-Range");
    if (opaqueGzip && cacheResponseHeaders.get("Content-Encoding") === "gzip") {
      cacheResponseHeaders.delete("Content-Encoding");
      cacheResponseHeaders.set("X-Haneoka-Cache-Encoding", "gzip");
      cacheResponseHeaders.append("Cache-Control", "no-transform");
    }
    const stored = new Response(cached.body, {
      status: 200,
      headers: cacheResponseHeaders,
      encodeBody: cacheResponseHeaders.has("Content-Encoding") ? "manual" : "automatic",
    });
    ctx.waitUntil(
      cache.put(cacheKey, stored).catch((error: unknown) => {
        console.warn("edge_cache_write_failed", error instanceof Error ? error.message : String(error));
      }),
    );
    return outgoing;
  }
  return response;
}

async function readEdgeCache(request: Request, ctx: ExecutionContext, cacheControl?: string,
  opaqueGzip = false, cache = caches.default): Promise<Response | null> {
  const headers = new Headers(request.headers);
  if (request.method === "HEAD") headers.delete("Range");
  const ifRange = headers.get("If-Range");
  headers.delete("If-Range");
  const cacheHeaders = new Headers(headers);
  for (const name of ["Range", "If-None-Match", "If-Modified-Since"]) cacheHeaders.delete(name);
  const cacheKey = new Request(request.url, { method: "GET", headers: cacheHeaders });
  if (headers.has("Range") && ifRange) {
    const whole = await cache.match(cacheKey);
    if (!whole) return null;
    if (ifRange.trim() !== whole.headers.get("ETag")) headers.delete("Range");
    if (whole.body) ctx.waitUntil(whole.body.cancel());
  }
  const lookup = new Request(request.url, { method: "GET", headers });
  const hit = await cache.match(lookup);
  if (hit) {
    const responseHeaders = new Headers(hit.headers);
    if (opaqueGzip && responseHeaders.get("X-Haneoka-Cache-Encoding") === "gzip") {
      responseHeaders.set("Content-Encoding", "gzip");
      responseHeaders.delete("X-Haneoka-Cache-Encoding");
    }
    if (cacheControl) responseHeaders.set("Cache-Control", cacheControl);
    const etag = hit.headers.get("ETag");
    if (etag && etagMatches(request.headers.get("If-None-Match"), etag)) {
      if (hit.body) ctx.waitUntil(hit.body.cancel());
      return new Response(null, {
        status: 304,
        headers: responseHeaders,
        encodeBody: responseHeaders.has("Content-Encoding") ? "manual" : "automatic",
      });
    }
    if (request.method === "HEAD") {
      if (hit.body) ctx.waitUntil(hit.body.cancel());
      return new Response(null, {
        status: hit.status,
        headers: responseHeaders,
        encodeBody: responseHeaders.has("Content-Encoding") ? "manual" : "automatic",
      });
    }
    return cacheControl || opaqueGzip
      ? new Response(hit.body, {
          status: hit.status,
          statusText: hit.statusText,
          headers: responseHeaders,
          encodeBody: responseHeaders.has("Content-Encoding") ? "manual" : "automatic",
        })
      : hit;
  }
  return null;
}

const R2_TEXT_CACHE = "haneoka-r2-metadata-v1";
const R2_MEDIA_CACHE = "haneoka-r2-media-v1";
const pendingR2Texts = new WeakMap<object, Map<string, Promise<string | null>>>();

/**
 * A small asset-bucket document, shared by every isolate in the colo for
 * `ttl` seconds: release pointers are read on most requests, and immutable
 * release documents never change.
 */
async function cachedR2Text(env: Env, key: string, ttl: number, variant?: string): Promise<string | null> {
  const cacheKey = new Request(`${CANONICAL_ORIGIN}/.haneoka-cache/r2/${encodeURIComponent(key)}${variant ? `?revision=${encodeURIComponent(variant)}` : ""}`);
  let pending = pendingR2Texts.get(env.ASSET_BUCKET);
  if (!pending) pendingR2Texts.set(env.ASSET_BUCKET, (pending = new Map()));
  const identity = `${ttl}:${cacheKey.url}`;
  const existing = pending.get(identity);
  if (existing) return existing;
  const read = (async () => {
    const cache = ttl > 0 && typeof caches !== "undefined" ? await caches.open(R2_TEXT_CACHE).catch(() => null) : null;
    const hit = await cache?.match(cacheKey).catch(() => undefined);
    if (hit) return hit.status === 404 ? null : hit.text();
    const object = await env.ASSET_BUCKET.get(key);
    const text = object?.body ? await new Response(object.body).text() : null;
    await cache?.put(cacheKey, new Response(text ?? "", {
      status: text === null ? 404 : 200,
      headers: { "Cache-Control": `public, max-age=${text === null ? Math.min(ttl, 30) : ttl}` },
    })).catch(() => undefined);
    return text;
  })();
  try {
    if (pending.size < 128) {
      pending.set(identity, read);
      retainRequestRead(read);
    }
    return await read;
  }
  finally { if (pending.get(identity) === read) pending.delete(identity); }
}

const IMMUTABLE_R2_TTL = 86_400;

async function readR2Json(env: Env, key: string, ttl = 0, variant?: string): Promise<JsonValue | null> {
  const text = await cachedR2Text(env, key, ttl, variant);
  return text === null ? null : parseJson(text);
}

const releaseIndexCache = new Map<string, Promise<ReleaseIndexEntries>>();

function casKey(digest: string): string {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`invalid release object digest: ${digest}`);
  return `${CAS_PREFIX}/${digest.slice(0, 2)}/${digest}`;
}

function releaseIndexShard(path: string): string {
  return fnv1a32Shard(path, RELEASE_INDEX_SHARDS);
}

async function releaseIndex(env: Env, release: Release, shard: string): Promise<ReleaseIndexEntries> {
  const key = `${release.indexPrefix}${shard}.json`;
  let pending = releaseIndexCache.get(key);
  if (pending) {
    releaseIndexCache.delete(key);
    releaseIndexCache.set(key, pending);
  } else {
    pending = readR2Json(env, key, IMMUTABLE_R2_TTL).then((value) => {
      if (
        !isJsonObject(value) ||
        value.schema !== "haneoka-resource-index-v1" ||
        value.server !== release.server ||
        value.releaseId !== release.releaseId ||
        value.algorithm !== RELEASE_INDEX_ALGORITHM ||
        value.shard !== shard ||
        !isJsonObject(value.entries)
      ) {
        throw new Error(`invalid release index: ${key}`);
      }
      return value.entries;
    });
    retainRequestRead(pending);
    releaseIndexCache.set(key, pending);
    while (releaseIndexCache.size > RELEASE_INDEX_CACHE_LIMIT) {
      const oldestKey = releaseIndexCache.keys().next().value;
      if (!oldestKey) break;
      releaseIndexCache.delete(oldestKey);
    }
  }
  try {
    return await pending;
  } catch (error) {
    releaseIndexCache.delete(key);
    throw error;
  }
}

async function releaseEntry(env: Env, release: Release, path: string): Promise<ReleaseEntry | null> {
  const entries = await releaseIndex(env, release, releaseIndexShard(path));
  const value = entries[path];
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [sha256, bytes, mediaType] = value;
  if (
    typeof sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    typeof bytes !== "number" ||
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    typeof mediaType !== "string" ||
    !mediaType ||
    mediaType.length > 128 ||
    /[^\x20-\x7e]/u.test(mediaType)
  ) {
    throw new Error(`invalid release index entry: ${path}`);
  }
  return { key: casKey(sha256), bytes, mediaType };
}

async function readReleaseJson(env: Env, release: Release, path: string): Promise<JsonValue | null> {
  const entry = await releaseEntry(env, release, path);
  return entry ? readR2Json(env, entry.key, IMMUTABLE_R2_TTL) : null;
}

async function readReleaseBytes(env: Env, release: Release, path: string): Promise<Uint8Array | null> {
  const entry = await releaseEntry(env, release, path);
  if (!entry) return null;
  const object = await env.ASSET_BUCKET.get(entry.key);
  if (!object?.body) return null;
  if (object.size !== entry.bytes) throw new Error(`Release object size mismatch: ${path}`);
  return new Uint8Array(await new Response(object.body).arrayBuffer());
}

async function serveReleaseObject(
  env: Env,
  request: Request,
  release: Release,
  path: string,
  contentType?: string,
  options: R2ResponseOptions = {},
): Promise<Response | null> {
  const entry = await releaseEntry(env, release, path);
  return entry
    ? serveR2Object(env, request, entry.key, contentType || entry.mediaType, {
        ...options,
        expectedBytes: entry.bytes,
      })
    : null;
}

function localizedReleasePaths(releasePath: string): readonly string[] {
  const match = /\((en|ko|zh-Hans|zh-Hant)\)(?=\.[^./]+$)/u.exec(releasePath);
  if (!match?.[1]) return [releasePath];
  const base = releasePath.replace(match[0], "");
  const alternate =
    match[1] === "zh-Hans"
      ? base.replace(/(?=\.[^./]+$)/u, "(zh-Hant)")
      : match[1] === "zh-Hant"
        ? base.replace(/(?=\.[^./]+$)/u, "(zh-Hans)")
        : "";
  return alternate ? [releasePath, alternate, base] : [releasePath, base];
}

function boundedPromiseCache<T>(cache: Map<string, Promise<T>>, key: string, value: Promise<T>, limit: number): void {
  retainRequestRead(value);
  cache.set(key, value);
  while (cache.size > limit) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

function garupaMasterManifestKey(snapshotId: string): string {
  return `garupa-master/${GARUPA_MASTER_SERVER}/snapshots/${snapshotId}/manifest.json`;
}

function stableJson(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(value[key] as JsonValue)}`)
    .join(",")}}`;
}

async function garupaSnapshotId(value: JsonObject): Promise<string> {
  const identity: JsonObject = {
    files: value.files as JsonValue,
    roots: value.roots as JsonValue,
    schema: value.schema as JsonValue,
    server: value.server as JsonValue,
    storage: value.storage as JsonValue,
    web: value.web as JsonValue,
  };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${stableJson(identity)}\n`));
  return `m-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 20)}`;
}

async function currentGarupaMaster(env: Env): Promise<GarupaMasterPointer | null> {
  const now = Date.now();
  if (garupaMasterPointerCache && garupaMasterPointerCache.expiresAt > now) {
    return garupaMasterPointerCache.value;
  }
  const value = await readR2Json(env, GARUPA_MASTER_POINTER_KEY, 30);
  if (value === null) return null;
  if (!isJsonObject(value)) throw new Error(`invalid Garupa Master pointer: ${GARUPA_MASTER_POINTER_KEY}`);
  const snapshotId = typeof value.snapshotId === "string" ? value.snapshotId : "";
  const manifestKey = typeof value.manifest === "string" ? value.manifest : "";
  if (
    Object.keys(value).sort().join("\0") !== ["manifest", "schema", "server", "snapshotId"].join("\0") ||
    value.schema !== GARUPA_MASTER_POINTER_SCHEMA ||
    value.server !== GARUPA_MASTER_SERVER ||
    !GARUPA_MASTER_SNAPSHOT_ID_PATTERN.test(snapshotId) ||
    manifestKey !== garupaMasterManifestKey(snapshotId)
  ) {
    throw new Error(`invalid Garupa Master pointer: ${GARUPA_MASTER_POINTER_KEY}`);
  }
  const pointer = { manifestKey, snapshotId };
  garupaMasterPointerCache = {
    expiresAt: now + GARUPA_MASTER_POINTER_TTL * 1_000,
    value: pointer,
  };
  return pointer;
}

async function parseGarupaMasterSnapshot(
  value: JsonValue,
  pointer: GarupaMasterPointer,
): Promise<GarupaMasterSnapshot> {
  if (
    !isJsonObject(value) ||
    Object.keys(value).sort().join("\0") !==
      ["entryCount", "files", "roots", "schema", "server", "snapshotId", "storage", "totalBytes", "web"].join("\0") ||
    value.schema !== GARUPA_MASTER_SNAPSHOT_SCHEMA ||
    value.server !== GARUPA_MASTER_SERVER ||
    value.snapshotId !== pointer.snapshotId ||
    !isJsonObject(value.storage) ||
    value.storage.schema !== "haneoka-r2-cas-v1" ||
    value.storage.prefix !== CAS_PREFIX ||
    !isJsonObject(value.roots) ||
    !Array.isArray(value.files) ||
    value.files.length < 1 ||
    value.files.length > GARUPA_MASTER_FILE_LIMIT ||
    !isJsonObject(value.web) ||
    !Number.isSafeInteger(value.entryCount) ||
    value.entryCount !== value.files.length ||
    !Number.isSafeInteger(value.totalBytes) ||
    Number(value.totalBytes) < 0
  ) {
    throw new Error(`invalid Garupa Master snapshot: ${pointer.manifestKey}`);
  }

  const roots = value.roots;
  const web = value.web;
  const files = new Map<string, GarupaMasterFile>();
  const digestSizes = new Map<string, number>();
  const rootCounts = new Map<string, number>(GARUPA_MASTER_ROOTS.map((root) => [root, 0]));
  const rootBytes = new Map<string, number>(GARUPA_MASTER_ROOTS.map((root) => [root, 0]));
  let totalBytes = 0;
  let previousPath = "";
  for (const raw of value.files) {
    if (
      !isJsonObject(raw) ||
      Object.keys(raw).sort().join("\0") !== ["bytes", "mediaType", "path", "root", "sha256"].join("\0") ||
      typeof raw.root !== "string" ||
      !GARUPA_MASTER_ROOTS.includes(raw.root as (typeof GARUPA_MASTER_ROOTS)[number]) ||
      typeof raw.path !== "string" ||
      cleanRelativePath(raw.path) !== raw.path ||
      !raw.path.startsWith(`${raw.root}/`) ||
      raw.path <= previousPath ||
      files.has(raw.path) ||
      typeof raw.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/u.test(raw.sha256) ||
      typeof raw.bytes !== "number" ||
      !Number.isSafeInteger(raw.bytes) ||
      raw.bytes < 0 ||
      typeof raw.mediaType !== "string" ||
      !raw.mediaType ||
      raw.mediaType.length > 128 ||
      /[^\x20-\x7e]/u.test(raw.mediaType)
    ) {
      throw new Error(`invalid Garupa Master snapshot file: ${pointer.manifestKey}`);
    }
    const existingSize = digestSizes.get(raw.sha256);
    if (existingSize !== undefined && existingSize !== raw.bytes) {
      throw new Error(`conflicting Garupa Master digest size: ${pointer.manifestKey}`);
    }
    digestSizes.set(raw.sha256, raw.bytes);
    files.set(raw.path, {
      bytes: raw.bytes,
      mediaType: raw.mediaType,
      sha256: raw.sha256,
    });
    previousPath = raw.path;
    rootCounts.set(raw.root, Number(rootCounts.get(raw.root) || 0) + 1);
    rootBytes.set(raw.root, Number(rootBytes.get(raw.root) || 0) + raw.bytes);
    totalBytes += raw.bytes;
  }
  if (totalBytes !== value.totalBytes) {
    throw new Error(`invalid Garupa Master snapshot byte total: ${pointer.manifestKey}`);
  }
  for (const root of GARUPA_MASTER_ROOTS) {
    const descriptor = roots[root];
    if (
      !isJsonObject(descriptor) ||
      Object.keys(descriptor).sort().join("\0") !== ["entryCount", "prefix", "totalBytes"].join("\0") ||
      descriptor.prefix !== `${root}/` ||
      descriptor.entryCount !== rootCounts.get(root) ||
      descriptor.totalBytes !== rootBytes.get(root)
    ) {
      throw new Error(`invalid Garupa Master snapshot root: ${pointer.manifestKey}`);
    }
  }
  if (
    Object.keys(roots).sort().join("\0") !== [...GARUPA_MASTER_ROOTS].sort().join("\0") ||
    Object.keys(web).sort().join("\0") !== Object.keys(GARUPA_MASTER_WEB_PATHS).sort().join("\0") ||
    Object.entries(GARUPA_MASTER_WEB_PATHS).some(([name, path]) => web[name] !== path) ||
    (await garupaSnapshotId(value)) !== pointer.snapshotId
  ) {
    throw new Error(`invalid Garupa Master snapshot identity: ${pointer.manifestKey}`);
  }

  const playlistPath = GARUPA_MASTER_WEB_PATHS.playlists;
  const playlist = files.get(playlistPath);
  if (
    cleanRelativePath(playlistPath) !== playlistPath ||
    !playlistPath.startsWith("projections/") ||
    !playlistPath.endsWith(".json") ||
    !playlist ||
    playlist.mediaType.split(";", 1)[0]?.trim().toLocaleLowerCase("en-US") !== "application/json"
  ) {
    throw new Error(`invalid Garupa Master playlist projection: ${pointer.manifestKey}`);
  }
  return { files, playlistPath, snapshotId: pointer.snapshotId };
}

async function garupaMasterSnapshot(env: Env, pointer: GarupaMasterPointer): Promise<GarupaMasterSnapshot> {
  let pending = garupaMasterSnapshotCache.get(pointer.manifestKey);
  if (!pending) {
    pending = readR2Json(env, pointer.manifestKey, IMMUTABLE_R2_TTL).then((value) => {
      if (value === null) throw new Error(`Garupa Master snapshot is missing: ${pointer.manifestKey}`);
      return parseGarupaMasterSnapshot(value, pointer);
    });
    boundedPromiseCache(garupaMasterSnapshotCache, pointer.manifestKey, pending, GARUPA_MASTER_SNAPSHOT_CACHE_LIMIT);
  }
  try {
    return await pending;
  } catch (error) {
    garupaMasterSnapshotCache.delete(pointer.manifestKey);
    throw error;
  }
}

function garupaSnapshotCacheRequest(request: Request, snapshotId: string): Request {
  const url = new URL(request.url);
  url.searchParams.set("__garupa_snapshot", snapshotId);
  return new Request(url, request);
}

function garupaSnapshotResponseHeaders(response: Response, snapshotId: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Haneoka-Garupa-Snapshot-Id", snapshotId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function validCatalogDocumentPath(value: JsonValue | undefined): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("api/v1/catalog/") &&
    value.endsWith(".json") &&
    cleanRelativePath(value) === value
  );
}

function validCatalogShardPrefix(value: JsonValue | undefined): value is string {
  if (typeof value !== "string" || !value.startsWith("api/v1/catalog/") || !value.endsWith("/")) return false;
  const withoutSlash = value.slice(0, -1);
  return cleanRelativePath(withoutSlash) === withoutSlash;
}

function parseCatalogCount(value: JsonValue | undefined, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`invalid catalog storage count: ${label}`);
  }
  return value;
}

function parseCatalogShardStorage(value: JsonValue | undefined, label: string): CatalogShardStorage {
  if (!isJsonObject(value) || !validCatalogShardPrefix(value.prefix) || !Array.isArray(value.shards)) {
    throw new Error(`invalid catalog shard storage: ${label}`);
  }
  const count = parseCatalogCount(value.count, label);
  const shards = new Set<string>();
  for (const shard of value.shards) {
    if (typeof shard !== "string" || !/^[a-f0-9]{2}$/u.test(shard) || shards.has(shard)) {
      throw new Error(`invalid catalog storage shard: ${label}`);
    }
    shards.add(shard);
  }
  if ((count === 0) !== (shards.size === 0)) throw new Error(`invalid empty catalog shard storage: ${label}`);
  return { count, prefix: value.prefix, shards };
}

function parseCatalogStorageManifest(value: JsonValue, release: Release): CatalogStorageManifest {
  if (
    !isJsonObject(value) ||
    value.schema !== CATALOG_STORAGE_SCHEMA ||
    value.server !== release.server ||
    value.sourceId !== release.sourceId ||
    !validCatalogDocumentPath(value.summary) ||
    !isJsonObject(value.partition) ||
    value.partition.algorithm !== RELEASE_INDEX_ALGORITHM ||
    value.partition.shards !== RELEASE_INDEX_SHARDS ||
    !isJsonObject(value.resources)
  ) {
    throw new Error(`invalid catalog storage manifest: ${release.server}:${release.releaseId}`);
  }

  const resources: Record<string, CatalogResourceStorage> = Object.create(null) as Record<
    string,
    CatalogResourceStorage
  >;
  const resourceNames = new Set(Object.keys(value.resources));
  for (const [name, raw] of Object.entries(value.resources)) {
    if (
      ["catalog", "release", "sources"].includes(name) ||
      !CATALOG_RESOURCE_PATTERN.test(name) ||
      !isJsonObject(raw) ||
      typeof raw.kind !== "string" ||
      !/^[a-z0-9-]{1,64}$/u.test(raw.kind) ||
      !validCatalogDocumentPath(raw.index) ||
      !Array.isArray(raw.dependencies)
    ) {
      throw new Error(`invalid catalog storage resource: ${name}`);
    }
    const dependencies = new Set<string>();
    for (const dependency of raw.dependencies) {
      if (
        typeof dependency !== "string" ||
        dependency === name ||
        !resourceNames.has(dependency) ||
        dependencies.has(dependency)
      ) {
        throw new Error(`invalid catalog resource dependency: ${name}`);
      }
      dependencies.add(dependency);
    }
    const relations: Record<string, CatalogRelationStorage> = Object.create(null) as Record<
      string,
      CatalogRelationStorage
    >;
    if (raw.relations !== undefined) {
      if (!isJsonObject(raw.relations)) throw new Error(`invalid catalog resource relations: ${name}`);
      for (const [relation, storage] of Object.entries(raw.relations)) {
        if (
          !CATALOG_RELATION_PATTERN.test(relation) ||
          !isJsonObject(storage) ||
          !["ids", "records"].includes(String(storage.valueMode))
        ) {
          throw new Error(`invalid catalog relation name: ${name}:${relation}`);
        }
        relations[relation] = {
          ...parseCatalogShardStorage(storage, `${name}:relations:${relation}`),
          entityCount: parseCatalogCount(storage.entityCount, `${name}:relations:${relation}:entities`),
          valueMode: storage.valueMode as "ids" | "records",
        };
      }
    }
    const views: Record<string, CatalogViewStorage> = Object.create(null) as Record<string, CatalogViewStorage>;
    if (raw.views !== undefined) {
      if (!isJsonObject(raw.views)) throw new Error(`invalid catalog resource views: ${name}`);
      for (const [view, storage] of Object.entries(raw.views)) {
        if (
          !CATALOG_RESOURCE_PATTERN.test(view) ||
          !isJsonObject(storage) ||
          !validCatalogDocumentPath(storage.index) ||
          !Array.isArray(storage.path) ||
          !storage.path.length ||
          storage.path.some((part) => typeof part !== "string" || !/^[A-Za-z][A-Za-z0-9]*$/u.test(part)) ||
          !["array", "object"].includes(String(storage.shape))
        ) {
          throw new Error(`invalid catalog view: ${name}:${view}`);
        }
        const entities = parseCatalogShardStorage(storage.entities, `${name}:views:${view}:entities`);
        const count = parseCatalogCount(storage.count, `${name}:views:${view}`);
        const root = `api/v1/catalog/${name}/views/${view}/`;
        if (
          storage.index !== `${root}index.json` ||
          entities.prefix !== `${root}entities/` ||
          entities.count !== count
        ) {
          throw new Error(`non-canonical catalog view storage: ${name}:${view}`);
        }
        views[view] = {
          count,
          entities,
          index: storage.index,
          path: storage.path as string[],
          shape: storage.shape as "array" | "object",
        };
      }
    }
    resources[name] = {
      count: parseCatalogCount(raw.count, name),
      entities: raw.entities === undefined ? null : parseCatalogShardStorage(raw.entities, `${name}:entities`),
      index: raw.index,
      kind: raw.kind,
      relations,
      views,
    };
    if (Object.values(relations).some((relation) => relation.valueMode === "ids") && !resources[name]?.entities) {
      throw new Error(`catalog id relation has no entity storage: ${name}`);
    }
  }
  return { document: value, resources, summary: value.summary };
}

async function catalogStorageManifest(env: Env, release: Release): Promise<CatalogStorageManifest | null> {
  const cacheKey = `${release.server}:${release.releaseId}`;
  let pending = catalogStorageManifestCache.get(cacheKey);
  if (!pending) {
    pending = readReleaseJson(env, release, CATALOG_STORAGE_MANIFEST_PATH).then((value) =>
      value === null ? null : parseCatalogStorageManifest(value, release),
    );
    boundedPromiseCache(catalogStorageManifestCache, cacheKey, pending, CATALOG_STORAGE_MANIFEST_CACHE_LIMIT);
  }
  try {
    return await pending;
  } catch (error) {
    catalogStorageManifestCache.delete(cacheKey);
    throw error;
  }
}

async function readCatalogShard(
  env: Env,
  release: Release,
  storage: CatalogShardStorage,
  key: string,
): Promise<JsonObject | null> {
  const shard = fnv1a32Shard(key, RELEASE_INDEX_SHARDS);
  return readCatalogShardAt(env, release, storage, shard);
}

async function readCatalogShardAt(
  env: Env,
  release: Release,
  storage: CatalogShardStorage,
  shard: string,
): Promise<JsonObject | null> {
  if (!storage.shards.has(shard)) return null;
  const path = `${storage.prefix}${shard}.json`;
  const document = await readReleaseJson(env, release, path);
  if (!isJsonObject(document)) throw new Error(`invalid catalog storage shard: ${path}`);
  return document;
}

function validGameClientFilename(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 512 &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    cleanRelativePath(value) === value
  );
}

async function gameClientManifest(env: Env, release: Release): Promise<GameClientManifest> {
  const cacheKey = `${release.server}:${release.releaseId}`;
  let pending = gameClientManifestCache.get(cacheKey);
  if (!pending) {
    pending = readReleaseJson(env, release, "game-client/manifest.json").then((value) => {
      if (
        !isJsonObject(value) ||
        value.schema !== GAME_CLIENT_SCHEMA ||
        value.server !== release.server ||
        value.sourceId !== release.sourceId ||
        !isJsonObject(value.master) ||
        typeof value.master.systemVersion !== "string" ||
        !value.master.systemVersion ||
        !isJsonObject(value.addressables) ||
        typeof value.addressables.platform !== "string" ||
        !/^[A-Za-z0-9_-]{1,32}$/u.test(value.addressables.platform) ||
        typeof value.addressables.catalogFile !== "string" ||
        typeof value.addressables.catalogHashFile !== "string" ||
        typeof value.addressables.embeddedCatalogFile !== "string" ||
        !isJsonObject(value.addressables.index) ||
        value.addressables.index.algorithm !== RELEASE_INDEX_ALGORITHM ||
        value.addressables.index.shards !== RELEASE_INDEX_SHARDS ||
        value.addressables.index.prefix !== "addressables/index/"
      ) {
        throw new Error(`invalid game-client manifest: ${cacheKey}`);
      }
      const filenames = [
        value.addressables.catalogFile,
        value.addressables.catalogHashFile,
        value.addressables.embeddedCatalogFile,
      ];
      if (!filenames.every((filename) => validGameClientFilename(filename))) {
        throw new Error(`invalid game-client catalog filename: ${cacheKey}`);
      }
      return {
        addressablesIndexPrefix: value.addressables.index.prefix,
        catalogFile: value.addressables.catalogFile,
        catalogHashFile: value.addressables.catalogHashFile,
        embeddedCatalogFile: value.addressables.embeddedCatalogFile,
        platform: value.addressables.platform,
        sourceId: release.sourceId,
        systemVersion: value.master.systemVersion,
      };
    });
    boundedPromiseCache(gameClientManifestCache, cacheKey, pending, GAME_CLIENT_MANIFEST_CACHE_LIMIT);
  }
  try {
    return await pending;
  } catch (error) {
    gameClientManifestCache.delete(cacheKey);
    throw error;
  }
}

async function gameClientAddressablesIndex(
  env: Env,
  release: Release,
  manifest: GameClientManifest,
  shard: string,
): Promise<Record<string, GameClientAddressableEntry>> {
  const cacheKey = `${release.server}:${release.releaseId}:${shard}`;
  let pending = gameClientAddressablesIndexCache.get(cacheKey);
  if (!pending) {
    const path = `game-client/${manifest.addressablesIndexPrefix}${shard}.json`;
    pending = readReleaseJson(env, release, path).then((value) => {
      if (
        !isJsonObject(value) ||
        value.schema !== GAME_CLIENT_ADDRESSABLES_INDEX_SCHEMA ||
        value.server !== release.server ||
        value.sourceId !== release.sourceId ||
        value.platform !== manifest.platform ||
        value.algorithm !== RELEASE_INDEX_ALGORITHM ||
        value.shard !== shard ||
        !isJsonObject(value.entries)
      ) {
        throw new Error(`invalid game-client Addressables index: ${cacheKey}`);
      }
      const entries: Record<string, GameClientAddressableEntry> = {};
      for (const [filename, raw] of Object.entries(value.entries)) {
        if (
          !validGameClientFilename(filename) ||
          releaseIndexShard(`asset/${manifest.platform}/${filename}`) !== shard
        ) {
          throw new Error(`invalid game-client Addressables index filename: ${filename}`);
        }
        if (!Array.isArray(raw) || raw.length !== 3) {
          throw new Error(`invalid game-client Addressables index entry: ${filename}`);
        }
        const [digest, bytes, role] = raw;
        if (
          typeof digest !== "string" ||
          !/^[a-f0-9]{64}$/u.test(digest) ||
          typeof bytes !== "number" ||
          !Number.isSafeInteger(bytes) ||
          bytes < 0 ||
          !["catalog", "catalog-hash", "embedded-catalog", "unity-bundle"].includes(String(role))
        ) {
          throw new Error(`invalid game-client Addressables index entry: ${filename}`);
        }
        entries[filename] = {
          bytes,
          digest,
          role: role as GameClientAddressableEntry["role"],
        };
      }
      return entries;
    });
    boundedPromiseCache(gameClientAddressablesIndexCache, cacheKey, pending, GAME_CLIENT_INDEX_CACHE_LIMIT);
  }
  try {
    return await pending;
  } catch (error) {
    gameClientAddressablesIndexCache.delete(cacheKey);
    throw error;
  }
}

function parseGameClientTail(rawTail: string): GameClientRoute | null {
  const tail = cleanRelativePath(rawTail);
  if (tail === null) return null;
  if (!tail || tail === "manifest.json") return { kind: "manifest" };

  const masterTail = tail.startsWith("master/") ? tail.slice("master/".length) : tail;
  if (masterTail === "MasterDataSystemVersion.txt" || GAME_CLIENT_MASTER_FILE_PATTERN.test(masterTail)) {
    return validGameClientFilename(masterTail) ? { kind: "master", filename: masterTail } : null;
  }

  const assetMatch = /^asset\/([^/]+)\/([^/]+)$/u.exec(tail) || /^([^/]+)\/([^/]+)$/u.exec(tail);
  const platform = assetMatch?.[1];
  const filename = assetMatch?.[2];
  return platform && filename && validGameClientFilename(platform) && validGameClientFilename(filename)
    ? { kind: "addressable", filename, platform }
    : null;
}

function releaseResponseHeaders(response: Response, release: Release): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Haneoka-Release-Id", release.releaseId);
  headers.set("X-Haneoka-Source-Id", release.sourceId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
    encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic",
  });
}

function releaseIdentityDocument(release: Release): JsonObject {
  return {
    schema: RELEASE_IDENTITY_SCHEMA,
    server: release.server,
    releaseId: release.releaseId,
    sourceId: release.sourceId,
  };
}

function gameClientError(request: Request, status: number, message: string): Response {
  return new Response(request.method === "HEAD" ? null : message, {
    status,
    headers: { ...CORS, "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
  });
}

async function handleGameClient(env: Env, ctx: ExecutionContext, request: Request, url: URL): Promise<Response | null> {
  const canonical = /^\/game-client\/([^/]+)(?:\/(.*))?$/u.exec(url.pathname);
  if (!canonical) return null;

  const rawServer = canonical[1];
  const rawTail = canonical[2] || "";
  const serverSlug = rawServer ? decodePathPart(rawServer) : null;
  const route = parseGameClientTail(rawTail);
  if (!serverSlug || !RESOURCE_SERVER_SLUG_PATTERN.test(serverSlug) || !route) {
    return gameClientError(request, 404, "not found");
  }
  const server = await activeResourceServer(env, serverSlug);
  if (!server) return gameClientError(request, 404, "not found");
  const release = await currentRelease(env, server);
  if (!release) return gameClientError(request, 503, "release unavailable");
  const manifest = await gameClientManifest(env, release);
  const cacheRequest = releaseCacheRequest(request, release.releaseId);

  if (route.kind === "manifest") {
    const cacheControl = `public, max-age=${GAME_CLIENT_POINTER_TTL}, must-revalidate`;
    const response = await edgeCached(
      cacheRequest,
      ctx,
      GAME_CLIENT_POINTER_TTL,
      async () =>
        (await serveReleaseObject(
          env,
          request,
          release,
          "game-client/manifest.json",
          "application/json; charset=utf-8",
          { attachment: false, cacheControl },
        )) || gameClientError(request, 502, "game-client manifest missing"),
      cacheControl,
    );
    return releaseResponseHeaders(response, release);
  }

  if (route.kind === "master") {
    const isVersion = route.filename === "MasterDataSystemVersion.txt";
    const ttl = isVersion ? GAME_CLIENT_POINTER_TTL : GAME_CLIENT_MASTER_TTL;
    const cacheControl = `public, max-age=${ttl}, must-revalidate`;
    const response = await edgeCached(
      cacheRequest,
      ctx,
      ttl,
      async () =>
        (await serveReleaseObject(
          env,
          request,
          release,
          `game-client/master/${route.filename}`,
          isVersion ? "text/plain; charset=utf-8" : "application/octet-stream",
          { attachment: false, cacheControl },
        )) || gameClientError(request, 404, "not found"),
      cacheControl,
    );
    return releaseResponseHeaders(response, release);
  }

  if (route.platform !== manifest.platform) return gameClientError(request, 404, "not found");
  const shard = releaseIndexShard(`asset/${route.platform}/${route.filename}`);
  const index = await gameClientAddressablesIndex(env, release, manifest, shard);
  const entry = index[route.filename];
  if (!entry) return gameClientError(request, 404, "not found");
  const immutable = entry.role === "unity-bundle" || entry.role === "catalog";
  const ttl = immutable ? GAME_CLIENT_IMMUTABLE_TTL : GAME_CLIENT_POINTER_TTL;
  const cacheControl = immutable ? `public, max-age=${ttl}, immutable` : `public, max-age=${ttl}, must-revalidate`;
  const response = await edgeCached(
    cacheRequest,
    ctx,
    ttl,
    async () =>
      (await serveR2Object(env, request, casKey(entry.digest), "application/octet-stream", {
        attachment: false,
        cacheControl,
        expectedBytes: entry.bytes,
      })) || gameClientError(request, 502, "Addressables object missing"),
    cacheControl,
  );
  return releaseResponseHeaders(response, release);
}

async function handleGarupaPlaylistApi(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  url: URL,
): Promise<Response | null> {
  if (url.pathname !== "/api/v1/garupa/playlists") return null;
  const pointer = await currentGarupaMaster(env);
  if (!pointer) {
    return errorResponse(request, 503, "garupa_master_unavailable", "Garupa Master is not published");
  }
  const snapshot = await garupaMasterSnapshot(env, pointer);
  const playlist = snapshot.files.get(snapshot.playlistPath);
  if (!playlist) throw new Error(`Garupa Master playlist projection is missing: ${pointer.manifestKey}`);

  const cacheRequest = garupaSnapshotCacheRequest(request, snapshot.snapshotId);
  const response = await edgeCached(
    cacheRequest,
    ctx,
    API_CACHE_TTL,
    async () =>
      (await serveR2Object(env, request, casKey(playlist.sha256), playlist.mediaType, {
        attachment: false,
        cacheControl: CATALOG_API_CACHE_CONTROL,
        expectedBytes: playlist.bytes,
      })) || errorResponse(request, 502, "garupa_playlist_missing", "Garupa playlist projection is missing"),
    CATALOG_API_CACHE_CONTROL,
  );
  return garupaSnapshotResponseHeaders(response, snapshot.snapshotId);
}

function ownJsonValue(document: JsonObject | null, key: string): JsonValue | undefined {
  return document && Object.prototype.hasOwnProperty.call(document, key) ? document[key] : undefined;
}

function canonicalCatalogBatchRequest(request: Request, ids: readonly string[]): Request {
  const url = new URL(request.url);
  url.searchParams.delete("id");
  for (const id of ids) url.searchParams.append("id", id);
  return new Request(url, request);
}

function catalogBatchIds(url: URL): string[] | null {
  const values = url.searchParams.getAll("id");
  if (!values.length || values.length > 100 || values.some((id) => !CATALOG_ROUTE_KEY_PATTERN.test(id))) return null;
  return [...new Set(values)].sort();
}

async function catalogBatch(
  env: Env,
  request: Request,
  release: Release,
  storage: CatalogShardStorage | null,
  ids: readonly string[],
): Promise<Response> {
  return jsonResponse(request, await catalogBatchValue(env, release, storage, ids));
}

async function catalogBatchValue(
  env: Env,
  release: Release,
  storage: CatalogShardStorage | null,
  ids: readonly string[],
): Promise<{ items: JsonObject; missing: string[] }> {
  const items: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
  if (!storage) return { items, missing: [...ids] };

  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const shard = fnv1a32Shard(id, RELEASE_INDEX_SHARDS);
    if (!storage.shards.has(shard)) continue;
    const values = groups.get(shard) || [];
    values.push(id);
    groups.set(shard, values);
  }
  const documents = new Map<string, JsonObject>();
  await Promise.all(
    [...groups].map(async ([shard]) => {
      const document = await readCatalogShardAt(env, release, storage, shard);
      if (document) documents.set(shard, document);
    }),
  );
  const missing: string[] = [];
  for (const id of ids) {
    const value = ownJsonValue(documents.get(fnv1a32Shard(id, RELEASE_INDEX_SHARDS)) || null, id);
    if (value === undefined) missing.push(id);
    else items[id] = value;
  }
  return { items, missing };
}

interface CatalogCursor {
  releaseId: string;
  server: string;
  tail: string;
  shard: string;
  after: string;
}

function catalogCursor(url: URL): CatalogCursor | null {
  const values = url.searchParams.getAll("cursor");
  if (!values.length) return null;
  if (values.length !== 1 || !values[0] || values[0].length > 2048) throw new Error("invalid_cursor");
  try {
    const value: unknown = JSON.parse(atob(values[0].replaceAll("-", "+").replaceAll("_", "/")));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const cursor = value as CatalogCursor;
    if (
      typeof cursor.releaseId !== "string" ||
      !RELEASE_ID_PATTERN.test(cursor.releaseId) ||
      typeof cursor.server !== "string" ||
      !RESOURCE_SERVER_SLUG_PATTERN.test(cursor.server) ||
      typeof cursor.tail !== "string" ||
      !/^[a-z0-9-]+(?:\/views\/[a-z0-9-]+)?$/u.test(cursor.tail) ||
      typeof cursor.shard !== "string" ||
      !/^[a-f0-9]{2}$/u.test(cursor.shard) ||
      typeof cursor.after !== "string" ||
      (cursor.after !== "" &&
        (!CATALOG_ROUTE_KEY_PATTERN.test(cursor.after) ||
          fnv1a32Shard(cursor.after, RELEASE_INDEX_SHARDS) !== cursor.shard))
    )
      throw new Error();
    return cursor;
  } catch {
    throw new Error("invalid_cursor");
  }
}

function encodeCatalogCursor(cursor: CatalogCursor): string {
  return btoa(JSON.stringify(cursor)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

async function catalogPage(
  env: Env,
  request: Request,
  release: Release,
  storage: CatalogShardStorage | null,
  count: number,
  tail: string,
): Promise<Response> {
  const url = new URL(request.url);
  const limits = url.searchParams.getAll("limit");
  if (limits.length > 1 || (limits[0] !== undefined && !/^(?:[1-9][0-9]?|100)$/u.test(limits[0]))) {
    return errorResponse(request, 400, "invalid_limit", "limit must be an integer between 1 and 100");
  }
  const limit = Number(limits[0] || 50);
  const cursor = catalogCursor(url);
  const shards = [...(storage?.shards || [])].sort();
  if (cursor && !shards.includes(cursor.shard)) {
    return errorResponse(request, 400, "invalid_cursor", "Cursor does not match the collection");
  }
  const items: JsonValue[] = [];
  let nextCursor: string | null = null;
  const start = cursor ? shards.indexOf(cursor.shard) : 0;
  // Bound each request's shard reads, even for sparse collections.
  const stop = Math.min(shards.length, start + 8);
  for (let position = start; position < stop; position += 1) {
    const shard = shards[position]!;
    const document = await readCatalogShardAt(env, release, storage!, shard);
    if (!document) throw new Error("Catalog page shard is missing");
    const keys = Object.keys(document).sort();
    if (keys.some((id) => !CATALOG_ROUTE_KEY_PATTERN.test(id) || fnv1a32Shard(id, RELEASE_INDEX_SHARDS) !== shard)) {
      throw new Error("Catalog page shard contains invalid entity ids");
    }
    let after = cursor && shard === cursor.shard ? cursor.after : "";
    for (const id of keys) {
      if (cursor && shard === cursor.shard && id <= cursor.after) continue;
      if (items.length === limit) {
        nextCursor = encodeCatalogCursor({ releaseId: release.releaseId, server: release.server, tail, shard, after });
        break;
      }
      items.push({ id, value: document[id]! });
      after = id;
    }
    if (nextCursor) break;
  }
  if (!nextCursor && stop < shards.length) {
    nextCursor = encodeCatalogCursor({
      releaseId: release.releaseId,
      server: release.server,
      tail,
      shard: shards[stop]!,
      after: "",
    });
  }
  return jsonResponse(request, { items, total: count, limit, nextCursor, release: releaseIdentityDocument(release) });
}

const contentOwnershipShards = new Map<string, Promise<Pick<ContentResourceIndex, "assets" | "previewAssets"> | null>>();
const resourceContentIndexes = new Map<string, Promise<ContentResourceIndex | null>>();

async function attachCardRarities(env: Env, release: Release, index: ContentResourceIndex): Promise<void> {
  const catalog = await catalogStorageManifest(env, release);
  const rarities = new Map<string, number>();
  await Promise.all((["cards", "support-cards"] as const).map(async (kind) => {
    const path = catalog?.resources[kind]?.index;
    if (!path) return;
    const cards = await readReleaseJson(env, release, path);
    if (!isJsonObject(cards)) return;
    for (const [id, card] of Object.entries(cards))
      if (isJsonObject(card) && typeof card.rarity === "number") rarities.set(`${kind}:${id}`, card.rarity);
  }));
  for (const [key, publication] of Object.entries(index.publications ?? {})) {
    const rarity = rarities.get(key);
    if (rarity !== undefined) publication.rarity = rarity;
  }
  for (const ref of Object.values(index.records)) {
    const rarity = rarities.get(`${ref.kind}:${ref.id}`);
    if (rarity !== undefined) ref.publication.rarity = rarity;
  }
}
const eventMusicByRelease = new Map<string, Promise<EventSongAvailability>>();
function releaseEventMusic(env: Env, release: Release): Promise<EventSongAvailability> {
  const key = `${release.server}:${release.releaseId}`;
  const existing = eventMusicByRelease.get(key);
  if (existing) return existing;
  const pending = Promise.all(["MasterEvent", "MasterChallengeMusic", "MasterTryMusic"].map((table) =>
    readReleaseJson(env, release, `objects/master/${table}.json`),
  )).then(([events, challenges, trials]) => eventSongAvailability(events, challenges, trials));
  pending.catch(() => eventMusicByRelease.delete(key));
  boundedPromiseCache(eventMusicByRelease, key, pending, 4);
  return pending;
}

const eventArtworkByRelease = new Map<string, Promise<Map<string, string[]>>>();
function eventPreviewArtwork(env: Env, release: Release): Promise<Map<string, string[]>> {
  const key = `${release.server}:${release.releaseId}`;
  const existing = eventArtworkByRelease.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const catalog = await catalogStorageManifest(env, release);
    const events = catalog?.resources.events;
    const document = events && await readReleaseJson(env, release, events.index);
    if (!isJsonObject(document)) return new Map();
    const entities = events?.entities;
    const withArtwork = entities ? await eventArtworkIndex(
      document,
      (id) => fnv1a32Shard(id, RELEASE_INDEX_SHARDS),
      (id) => readCatalogShard(env, release, entities, id),
    ) : document;
    return eventPreviewAssetOwners(withArtwork, release.server);
  })();
  pending.catch(() => eventArtworkByRelease.delete(key));
  boundedPromiseCache(eventArtworkByRelease, key, pending, 4);
  return pending;
}

async function withEventPreviewArtwork(
  env: Env, release: Release, index: ContentResourceIndex, path: string,
): Promise<ContentResourceIndex> {
  if (index.previewAssets?.includes(path) || !index.assets[path]?.some((chain) =>
    chain.length === 1 && index.records[chain[0]!]?.kind === "events"
  )) return index;
  const artwork = await eventPreviewArtwork(env, release).catch(() => undefined);
  const events = artwork?.get(path);
  return events?.length ? { ...index, eventArtwork: events } : index;
}

async function resourceContentIndex(env: Env, ctx: ExecutionContext, slug: string, id?: string, assetPath?: string): Promise<ContentResourceIndex | null> {
  const server = await activeResourceServer(env, slug);
  const release = server && (id ? await requestedRelease(env, server, id) : await currentRelease(env, server));
  if (!release) return null;
  const identity = `${slug}:${release.releaseId}`;
  let pending = resourceContentIndexes.get(identity);
  if (pending) {
    resourceContentIndexes.delete(identity);
    resourceContentIndexes.set(identity, pending);
  }
  if (!pending) {
    pending = (async () => {
      const compiled = await cachedR2Text(env, `content-index/v4/${slug}/${release.releaseId}.json`, IMMUTABLE_R2_TTL);
      const prepared = compiled === null
        ? await readR2Json(env, `content-index/v3/${slug}/${release.releaseId}.json`, IMMUTABLE_R2_TTL)
        : JSON.parse(compiled) as JsonValue;
      if (isJsonObject(prepared) && prepared.schema === "haneoka-content-index-v1" && prepared.server === slug && prepared.releaseId === release.releaseId && prepared.sourceId === release.sourceId) {
        const result = prepared as unknown as ContentResourceIndex;
        await attachCardRarities(env, release, result);
        const { releases, trialReleases, challengeEvents } = await releaseEventMusic(env, release);
        const opening = result.eventSongReleasesPrepared ? trialReleases : releases;
        if (Object.keys(opening).length) {
          for (const reference of Object.values(result.records)) if (reference.kind === "songs" && opening[reference.id]) {
            const raw = result.publications?.[`songs:${reference.id}`]?.publishedAt;
            const base = Number(Array.isArray(raw) ? raw.find((at) => Number(at) > 0) : raw);
            if (!base || contentPublished(reference.publication, base)) reference.publication.eventPublishedAt = releases[reference.id];
          }
        }
        for (const song of Object.keys(trialReleases)) {
          const publication = result.publications?.[`songs:${song}`];
          if (publication) publication.eventPublishedAt = releases[song];
        }
        for (const [song, events] of Object.entries(challengeEvents)) {
          const publication = result.publications?.[`songs:${song}`];
          if (!publication) continue;
          publication.challengeEvents = events;
          if (!result.eventSongReleasesPrepared) publication.eventPublishedAt = releases[song];
        }
        return result;
      }
      return null;
    })();
    boundedPromiseCache(resourceContentIndexes, identity, pending, 4);
  }
  try {
    const index = await pending;
    if (!index) resourceContentIndexes.delete(identity);
    if (!index || !assetPath) return index;
    const path = contentAssetPath(assetPath);
    if (!index.assetShards) return withEventPreviewArtwork(env, release, index, path);
    const shard = `${index.assetShards.prefix}${fnv1a32Shard(path, index.assetShards.count)}.json`;
    let ownership = contentOwnershipShards.get(shard);
    if (ownership) {
      contentOwnershipShards.delete(shard);
      contentOwnershipShards.set(shard, ownership);
    } else {
      ownership = readR2Json(env, shard, IMMUTABLE_R2_TTL).then((value) => value as unknown as Pick<ContentResourceIndex, "assets" | "previewAssets"> | null).catch((error: unknown) => { contentOwnershipShards.delete(shard); throw error; });
      boundedPromiseCache(contentOwnershipShards, shard, ownership, 64);
    }
    const values = await ownership;
    return withEventPreviewArtwork(env, release, {
      ...index, assets: values?.assets ?? {}, previewAssets: values?.previewAssets ?? [],
    }, path);
  }
  catch (error) { resourceContentIndexes.delete(identity); throw error; }
}

async function handleCatalogStorageApi(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  release: Release,
  manifest: CatalogStorageManifest,
  tail: string,
): Promise<Response> {
  const url = new URL(request.url);
  const parts = tail.split("/");
  let cacheSource = request;
  let producer: () => Promise<Response>;
  const paged = url.searchParams.has("limit") || url.searchParams.has("cursor");
  if (paged && url.searchParams.has("id"))
    return errorResponse(request, 400, "invalid_query", "Batch and pagination cannot be combined");

  if (tail === "catalog") {
    producer = async () => jsonResponse(request, manifest.document);
  } else if (tail === "catalog/summary") {
    producer = async () => {
      const response = await serveReleaseObject(
        env,
        request,
        release,
        manifest.summary,
        "application/json; charset=utf-8",
      );
      return response || errorResponse(request, 502, "catalog_missing", "Catalog summary is missing");
    };
  } else {
    const resourceName = parts[0] || "";
    const resource = manifest.resources[resourceName];
    if (!resource) {
      return releaseResponseHeaders(
        errorResponse(request, 404, "resource_not_found", "Catalog resource not found"),
        release,
      );
    }

    if (parts.length === 1) {
      if (paged) {
        if (resource.kind !== "collection")
          return errorResponse(request, 400, "pagination_unavailable", "Use a collection or view for pagination");
        producer = () => catalogPage(env, request, release, resource.entities, resource.count, tail);
      } else if (url.searchParams.has("id")) {
        const ids = catalogBatchIds(url);
        if (!ids) {
          return releaseResponseHeaders(
            errorResponse(request, 400, "invalid_batch", "Catalog batch contains an invalid entity id"),
            release,
          );
        }
        cacheSource = canonicalCatalogBatchRequest(request, ids);
        producer = () => catalogBatch(env, request, release, resource.entities, ids);
      } else {
        if (resourceName === "events") {
          const artworkUrl = new URL(request.url);
          artworkUrl.searchParams.set("__event_artwork", "2");
          cacheSource = new Request(artworkUrl, request);
        }
        producer = async () => {
          if (resourceName === "events" && resource.entities) {
            const index = await readReleaseJson(env, release, resource.index);
            if (!isJsonObject(index)) return errorResponse(request, 502, "catalog_missing", "Catalog index is missing");
            const projected = await eventArtworkIndex(
              index,
              (id) => fnv1a32Shard(id, RELEASE_INDEX_SHARDS),
              (id) => readCatalogShard(env, release, resource.entities!, id),
            );
            return jsonResponse(request, projected as JsonObject);
          }
          const response = await serveReleaseObject(
            env,
            request,
            release,
            resource.index,
            "application/json; charset=utf-8",
          );
          return response || errorResponse(request, 502, "catalog_missing", "Catalog index is missing");
        };
      }
    } else if (parts.length === 2) {
      const id = parts[1] || "";
      if (!CATALOG_ROUTE_KEY_PATTERN.test(id)) {
        return releaseResponseHeaders(
          errorResponse(request, 404, "entity_not_found", "Catalog entity not found"),
          release,
        );
      }
      producer = async () => {
        const shard = resource.entities ? await readCatalogShard(env, release, resource.entities, id) : null;
        const entity = ownJsonValue(shard, id);
        return entity === undefined
          ? errorResponse(request, 404, "entity_not_found", "Catalog entity not found")
          : jsonResponse(request, entity);
      };
    } else if (parts.length >= 3 && parts[1] === "views") {
      const viewName = parts[2] || "";
      const view = resource.views[viewName];
      if (!view) {
        return releaseResponseHeaders(errorResponse(request, 404, "view_not_found", "Catalog view not found"), release);
      }
      if (parts.length === 3) {
        if (paged) {
          producer = () => catalogPage(env, request, release, view.entities, view.count, tail);
        } else if (url.searchParams.has("id")) {
          const ids = catalogBatchIds(url);
          if (!ids) {
            return releaseResponseHeaders(
              errorResponse(request, 400, "invalid_batch", "Catalog batch contains an invalid entity id"),
              release,
            );
          }
          cacheSource = canonicalCatalogBatchRequest(request, ids);
          producer = () => catalogBatch(env, request, release, view.entities, ids);
        } else {
          producer = async () => {
            const response = await serveReleaseObject(
              env,
              request,
              release,
              view.index,
              "application/json; charset=utf-8",
            );
            return response || errorResponse(request, 502, "catalog_missing", "Catalog view index is missing");
          };
        }
      } else if (parts.length === 4) {
        const id = parts[3] || "";
        if (!CATALOG_ROUTE_KEY_PATTERN.test(id)) {
          return releaseResponseHeaders(
            errorResponse(request, 404, "entity_not_found", "Catalog view entity not found"),
            release,
          );
        }
        producer = async () => {
          const shard = await readCatalogShard(env, release, view.entities, id);
          const entity = ownJsonValue(shard, id);
          return entity === undefined
            ? errorResponse(request, 404, "entity_not_found", "Catalog view entity not found")
            : jsonResponse(request, entity);
        };
      } else {
        return releaseResponseHeaders(errorResponse(request, 404, "view_not_found", "Catalog view not found"), release);
      }
    } else if (parts.length === 4 && parts[1] === "relations") {
      const relationName = parts[2] || "";
      const relationKey = parts[3] || "";
      if (!CATALOG_ROUTE_KEY_PATTERN.test(relationKey)) {
        return releaseResponseHeaders(
          errorResponse(request, 404, "relation_not_found", "Catalog relation not found"),
          release,
        );
      }
      const relation = resource.relations[relationName];
      if (!relation) {
        return releaseResponseHeaders(
          errorResponse(request, 404, "relation_not_found", "Catalog relation not found"),
          release,
        );
      }
      producer = async () => {
        const shard = await readCatalogShard(env, release, relation, relationKey);
        const value = ownJsonValue(shard, relationKey);
        if (value === undefined) return jsonResponse(request, {});
        if (relation.valueMode === "records") {
          if (!isJsonObject(value))
            throw new Error(`invalid catalog relation records: ${resourceName}:${relationName}`);
          return jsonResponse(request, value);
        }
        if (
          !Array.isArray(value) ||
          value.some((id) => typeof id !== "string" || !id) ||
          value.join("\0") !== [...new Set(value)].sort().join("\0")
        ) {
          throw new Error(`invalid catalog relation ids: ${resourceName}:${relationName}`);
        }
        const result = await catalogBatchValue(env, release, resource.entities, value as string[]);
        if (result.missing.length) {
          throw new Error(`catalog relation references missing entities: ${resourceName}:${relationName}`);
        }
        return jsonResponse(request, result.items);
      };
    } else {
      return releaseResponseHeaders(
        errorResponse(request, 404, "resource_not_found", "Catalog resource not found"),
        release,
      );
    }
  }

  const cacheRequest = releaseCacheRequest(cacheSource, release.releaseId);
  const response = await edgeCached(cacheRequest, ctx, API_CACHE_TTL, producer, CATALOG_API_CACHE_CONTROL);
  return releaseResponseHeaders(response, release);
}

/**
 * Catalogue reads that name a release (`?release=` or a release-bound cursor)
 * can be kept by the browser; current-pointer reads always revalidate.
 */
async function handleCatalogApi(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const response = await handleCatalogApiRequest(env, ctx, request, pathname);
  if (!response || (response.status !== 200 && response.status !== 304)) return response;
  const url = new URL(request.url);
  if (!url.searchParams.has("release") && !url.searchParams.has("cursor")) return response;
  if (response.headers.get("Cache-Control") !== CATALOG_API_CACHE_CONTROL) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", PINNED_CATALOG_API_CACHE_CONTROL);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function catalogPageBindings(env: Env, request: Request): PageDataBindings {
  return {
    read: async (key) => {
      try {
        if (key.startsWith("catalog-pages/v1/objects/")) {
          const compressed = await env.ASSET_BUCKET.get(`${key}.gz`);
          if (compressed)
            return new Uint8Array(
              await new Response(compressed.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
            );
        }
        const object = await env.ASSET_BUCKET.get(key);
        return object ? new Uint8Array(await object.arrayBuffer()) : null;
      } catch {
        throw new PageDataError("page_data_incomplete", 503);
      }
    },
    producer: async () => {
      if (!catalogPageRollout.enabledKinds.length) return { ...catalogPageRollout };
      const response = await env.ASSETS.fetch(new Request(new URL("/catalog-page-producer.json", request.url)));
      return response.ok && response.headers.get("content-type")?.includes("application/json") ? response.json() : null;
    },
    vector: async () => {
      const vector: PageSource[] = [];
      for (const slug of ["jp", "intl"] as const) {
        const route = await activeResourceServer(env, slug);
        if (!route) {
          vector.push({ state: "inactive", server: slug });
          continue;
        }
        let release: Release | null;
        try {
          release = await currentRelease(env, route, true);
        } catch {
          throw new PageDataError("source_unavailable", 503);
        }
        if (!release) throw new PageDataError("source_unavailable", 503);
        vector.push({ state: "published", server: slug, releaseId: release.releaseId, sourceId: release.sourceId });
      }
      return vector;
    },
  };
}

async function handleCatalogApiRequest(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const match = /^\/api\/v1\/servers\/([^/]+)\/(.+)$/.exec(pathname);
  if (!match) return null;
  const pageData = await handlePageData(request, catalogPageBindings(env, request));
  if (pageData) return pageData;
  const rawServer = match[1];
  const rawTail = match[2];
  if (!rawServer || !rawTail) return errorResponse(request, 404, "route_not_found", "API route not found");
  const serverSlug = decodePathPart(rawServer);
  if (!serverSlug || !RESOURCE_SERVER_SLUG_PATTERN.test(serverSlug))
    return errorResponse(request, 404, "server_not_found", "Server not found");
  const server = await activeResourceServer(env, serverSlug);
  if (!server) return errorResponse(request, 404, "server_not_found", "Server not found");
  const releaseValues = new URL(request.url).searchParams.getAll("release");
  if (releaseValues.length > 1 || (releaseValues[0] !== undefined && !RELEASE_ID_PATTERN.test(releaseValues[0]))) {
    return errorResponse(request, 400, "invalid_release", "Release must be a valid immutable release id");
  }
  const queryUrl = new URL(request.url);
  const locales = queryUrl.searchParams.getAll("locale");
  if (locales.length > 1 || (locales[0] !== undefined && !SERVER_FIRST_LOCALES.has(locales[0]))) {
    return errorResponse(request, 400, "invalid_locale", "locale must be ja, en, zh-TW, zh-CN, or ko");
  }
  let cursor: CatalogCursor | null;
  try {
    cursor = catalogCursor(queryUrl);
  } catch {
    return errorResponse(request, 400, "invalid_cursor", "Cursor is invalid");
  }
  const parsedTail = cleanRelativePath(rawTail);
  if (
    cursor &&
    (cursor.server !== serverSlug ||
      cursor.tail !== parsedTail ||
      (releaseValues[0] !== undefined && releaseValues[0] !== cursor.releaseId))
  ) {
    return errorResponse(request, 400, "invalid_cursor", "Cursor does not match server, resource, or release");
  }
  if (
    (queryUrl.searchParams.has("limit") || cursor) &&
    (!parsedTail ||
      !/^[a-z0-9-]+(?:\/views\/[a-z0-9-]+)?$/u.test(parsedTail) ||
      ["catalog", "release", "ui-marks", "sources"].includes(parsedTail))
  ) {
    return errorResponse(request, 400, "pagination_unavailable", "Use a collection or view for pagination");
  }
  const requested = releaseValues[0] || cursor?.releaseId;
  let release: Release | null;
  try {
    release = requested ? await requestedRelease(env, server, requested) : await currentRelease(env, server);
  } catch (error) {
    if (error instanceof ReleaseIdentityError) {
      return errorResponse(request, error.status, error.code, error.message);
    }
    throw error;
  }
  if (!release) {
    return errorResponse(
      request,
      requested ? 404 : 503,
      requested ? "release_not_found" : "release_unavailable",
      requested ? "Requested release is not available" : "No release is published",
    );
  }
  const tail = cleanRelativePath(rawTail);
  if (!tail) return errorResponse(request, 404, "route_not_found", "API route not found");
  if (tail === "song-release-times") {
    const response = await edgeCached(releaseCacheRequest(request, release.releaseId), ctx, API_CACHE_TTL, async () => {
      const prepared = await readR2Json(env, `content-index/v4/${release.server}/${release.releaseId}/song-release-times.json`, IMMUTABLE_R2_TTL);
      const { releases, trialReleases } = await releaseEventMusic(env, release);
      if (isJsonObject(prepared) && isJsonObject(prepared.identity) && isJsonObject(prepared.releases) &&
        prepared.identity.server === release.server && prepared.identity.releaseId === release.releaseId && prepared.identity.sourceId === release.sourceId) {
        const trialStarts = Object.fromEntries(Object.keys(trialReleases).map(song => [song, releases[song]!]));
        return jsonResponse(request, { identity: { server: release.server, releaseId: release.releaseId, sourceId: release.sourceId },
          releases: { ...prepared.releases, ...trialStarts } }, CATALOG_API_CACHE_CONTROL);
      }
      return jsonResponse(request, { identity: { server: release.server, releaseId: release.releaseId, sourceId: release.sourceId },
        releases }, CATALOG_API_CACHE_CONTROL);
    }, CATALOG_API_CACHE_CONTROL);
    return releaseResponseHeaders(response, release);
  }
  if (tail === "chart-assets") {
    const bandValues = new URL(request.url).searchParams.getAll("bandId");
    if (bandValues.length > 1 || (bandValues[0] !== undefined && (!/^\d{1,10}$/u.test(bandValues[0]) || Number(bandValues[0]) > 2_147_483_647)))
      return errorResponse(request, 400, "invalid_band_id", "Band ID must be a non-negative integer");
    const bandId = bandValues[0] === undefined ? undefined : Number(bandValues[0]);
    const cacheUrl = new URL(request.url);
    cacheUrl.search = "";
    cacheUrl.searchParams.set("projection", String(CHART_ASSETS_PROJECTION));
    if (bandId !== undefined) cacheUrl.searchParams.set("bandId", String(bandId));
    return releaseResponseHeaders(await edgeCached(
      releaseCacheRequest(new Request(cacheUrl, request), release.releaseId), ctx, SOURCE_CACHE_TTL,
      async () => jsonResponse(request, {
        schema: "haneoka-chart-assets-v1",
        identity: { server: release.server, releaseId: release.releaseId, sourceId: release.sourceId },
        ...await chartAssets(await readReleaseJson(env, release, "metadata/source-index/tree.json"),
          source => readReleaseJson(env, release, `metadata/sources/${source}.json`), bandId),
      }, CATALOG_API_CACHE_CONTROL), CATALOG_API_CACHE_CONTROL,
    ), release);
  }
  if (tail === "ui-marks") {
    const cacheRequest = releaseCacheRequest(
      new Request(withUiMarksProjection(request.url), request),
      release.releaseId,
    );
    return releaseResponseHeaders(
      await edgeCached(
        cacheRequest,
        ctx,
        API_CACHE_TTL,
        async () => jsonResponse(request, projectUiMarks(await readReleaseJson(env, release, UI_MARK_SOURCE))),
        CATALOG_API_CACHE_CONTROL,
      ),
      release,
    );
  }
  if (tail === "release") {
    const projections = new URL(request.url).searchParams.getAll("projection");
    if (projections.length > 1 || (projections[0] !== undefined && projections[0] !== "identity")) {
      return errorResponse(request, 400, "invalid_projection", "Release projection must be identity");
    }
    if (projections[0] === "identity") {
      const cacheRequest = releaseCacheRequest(request, release.releaseId);
      const response = await edgeCached(
        cacheRequest,
        ctx,
        API_CACHE_TTL,
        async () => jsonResponse(request, releaseIdentityDocument(release), CATALOG_API_CACHE_CONTROL),
        CATALOG_API_CACHE_CONTROL,
      );
      return releaseResponseHeaders(response, release);
    }
    const response = await edgeCached(
      releaseCacheRequest(request, release.releaseId),
      ctx,
      API_CACHE_TTL,
      async () =>
        (await serveR2Object(env, request, release.manifestKey, "application/json; charset=utf-8", {
          cacheControl: CATALOG_API_CACHE_CONTROL,
        })) ?? errorResponse(request, 502, "release_invalid", "Release manifest is missing"),
      CATALOG_API_CACHE_CONTROL,
    );
    return releaseResponseHeaders(
      response ? response : errorResponse(request, 502, "release_invalid", "Release manifest is missing"),
      release,
    );
  }
  if (tail.startsWith("sources/")) {
    const sourcePath = tail.slice("sources/".length);
    const cri = sourcePath.startsWith(`${CRI_SOURCE_ROOT}/`);
    if (tail !== "sources/tree" && !cri && !sourcePath.startsWith("Assets/") && !sourcePath.startsWith("Packages/")) {
      return errorResponse(request, 404, "source_not_found", "Source not found");
    }
    const loadCri = async () => {
      const entry = await releaseEntry(env, release, "metadata/cri.json");
      const object = entry ? await env.ASSET_BUCKET.get(entry.key) : null;
      return object ? object.json() : null;
    };
    const sourceJson = (value: JsonObject) => {
      const response = jsonResponse(request, value, CATALOG_API_CACHE_CONTROL);
      response.headers.set("ETag", `"sources-v1-${release.releaseId}"`);
      return response;
    };
    const cacheUrl = new URL(request.url);
    cacheUrl.searchParams.set("__cri_sources", "v1");
    return releaseResponseHeaders(
      await edgeCached(
        releaseCacheRequest(new Request(cacheUrl, request), release.releaseId),
        ctx,
        SOURCE_CACHE_TTL,
        async () => {
          if (tail === "sources/tree") {
            const [tree, index] = await Promise.all([
              readReleaseJson(env, release, "metadata/source-index/tree.json"),
              criSourceIndex(release, loadCri, ctx),
            ]);
            if (!isJsonObject(tree))
              return errorResponse(request, 502, "source_index_missing", "Source index is missing");
            return sourceJson(mergeCriSourceTree(tree as Record<string, SourceNode>, index.paths) as JsonObject);
          }
          if (cri) {
            const entry = await criSourceEntry(release, sourcePath, loadCri, ctx);
            return entry
              ? sourceJson(criSourceDescriptor(sourcePath, entry) as unknown as JsonObject)
              : errorResponse(request, 404, "source_not_found", "Source not found");
          }
          const path = `metadata/sources/${sourcePath}.json`;
          if ((await criSourceIndex(release, loadCri, ctx)).unity.includes(sourcePath)) {
            const [descriptor, entry] = await Promise.all([
              readReleaseJson(env, release, path),
              criSourceEntry(release, sourcePath, loadCri, ctx),
            ]);
            if (isJsonObject(descriptor)) {
              const outputs = Array.isArray(descriptor.outputs) ? descriptor.outputs : [];
              return sourceJson({
                ...descriptor,
                outputs: [...outputs, ...(entry!.outputs as unknown as JsonValue[])],
              });
            }
          }
          const response = await serveReleaseObject(env, request, release, path, "application/json; charset=utf-8");
          if (response) return response;
          if (sourcePath === CAMERA_MANAGER_SOURCE) return Response.json(cameraManagerDescriptor, { headers: CORS });
          return errorResponse(request, 404, "source_not_found", "Unity source not found");
        },
        CATALOG_API_CACHE_CONTROL,
      ),
      release,
    );
  }

  const storage = await catalogStorageManifest(env, release);
  if (!storage) {
    return releaseResponseHeaders(
      errorResponse(request, 502, "catalog_manifest_missing", "Catalog storage manifest is missing"),
      release,
    );
  }
  if (tail === "arena" || /^arena\/season-\d+$/u.test(tail)) {
    const cacheUrl = new URL(request.url);
    cacheUrl.searchParams.set("__arena_projection", String(ARENA_PROJECTION));
    return releaseResponseHeaders(await edgeCached(
      releaseCacheRequest(new Request(cacheUrl, request), release.releaseId), ctx, API_CACHE_TTL,
      async () => {
        const catalog = await readArenaCatalog({ server: release.server, releaseId: release.releaseId, sourceId: release.sourceId }, {
          master: (table) => readReleaseJson(env, release, `objects/master/${table}.json`),
          source: (path) => readReleaseJson(env, release, `metadata/sources/${path}.json`),
          catalog: async (resource) => {
            const entry = storage.resources[resource];
            if (!entry) throw new Error(`Arena dependency missing: ${resource}`);
            const value = await readReleaseJson(env, release, entry.index);
            if (value === null) throw new Error(`Arena dependency unavailable: ${resource}`);
            return value;
          },
        });
        const id = tail.split("/")[1];
        if (id && !catalog.entries[id]) return errorResponse(request, 404, "entity_not_found", "Arena season not found");
        return jsonResponse(request, (id ? catalog.entries[id] : catalog) as unknown as JsonObject);
      }, CATALOG_API_CACHE_CONTROL,
    ), release);
  }
  if (tail === "stamps/textless") {
    const cacheUrl = new URL(request.url);
    cacheUrl.searchParams.set("__stamp_projection", "public-v1");
    return releaseResponseHeaders(
      await edgeCached(
        releaseCacheRequest(new Request(cacheUrl, request), release.releaseId),
        ctx,
        API_CACHE_TTL,
        async () => {
          const stamps = storage.resources.stamps;
          if (!stamps) return errorResponse(request, 404, "resource_not_found", "Catalog resource not found");
          const [input, catalog] = await Promise.all([
            readReleaseJson(env, release, "runtime/stamp-maker/manifest.json"),
            readReleaseJson(env, release, stamps.index),
          ]);
          if (input === null) return errorResponse(request, 404, "resource_not_found", "Catalog resource not found");
          if (!isJsonObject(catalog)) return errorResponse(request, 502, "catalog_missing", "Catalog index is missing");
          const body = JSON.stringify(
            publicStampManifest(input, {
              server: release.server,
              sourceId: release.sourceId,
              stampIds: new Set(Object.keys(catalog)),
            }),
          );
          const etag = await jsonDocumentEtag(body);
          return new Response(
            request.method === "HEAD" || etagMatches(request.headers.get("If-None-Match"), etag) ? null : body,
            {
              status: etagMatches(request.headers.get("If-None-Match"), etag) ? 304 : 200,
              headers: {
                ...CORS,
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": CATALOG_API_CACHE_CONTROL,
                ETag: etag,
              },
            },
          );
        },
        CATALOG_API_CACHE_CONTROL,
      ),
      release,
    );
  }
  return handleCatalogStorageApi(env, ctx, request, release, storage, tail);
}

async function handleMetaReferenceApi(env: Env, request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/meta-reference" && !url.pathname.startsWith("/api/v1/meta-reference/")) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const response = errorResponse(request, 405, "method_not_allowed", "Method not allowed");
    const headers = new Headers(response.headers);
    headers.set("Allow", "GET, HEAD");
    return new Response(response.body, { status: response.status, headers });
  }
  const match = /^\/api\/v1\/meta-reference\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/u.exec(url.pathname);
  const serverSlug = match?.[1] ? decodePathPart(match[1]) : null;
  const releaseId = match?.[2] ? decodePathPart(match[2]) : null;
  const recipeSha = match?.[3] ? decodePathPart(match[3]) : null;
  const requestSha = match?.[4] ? decodePathPart(match[4]) : null;
  const shaPattern = /^[a-f0-9]{64}$/u;
  if (
    url.search ||
    !serverSlug ||
    !RESOURCE_SERVER_SLUG_PATTERN.test(serverSlug) ||
    !releaseId ||
    !RELEASE_ID_PATTERN.test(releaseId) ||
    !recipeSha ||
    !shaPattern.test(recipeSha) ||
    !requestSha ||
    !shaPattern.test(requestSha)
  ) {
    return errorResponse(request, 404, "meta_reference_not_found", "Meta reference not found");
  }
  const server = await activeResourceServer(env, serverSlug);
  if (!server) return errorResponse(request, 404, "server_not_found", "Server not found");
  if (server.resourcePrefix !== `servers/${serverSlug}`) {
    return errorResponse(request, 502, "meta_reference_prefix_invalid", "Meta reference server prefix is invalid");
  }
  // This post-pin object requires the exact descriptor, not the current-pointer migration fallback.
  const identityKey = `${server.resourcePrefix}/releases/${releaseId}/${RELEASE_IDENTITY_FILENAME}`;
  if (!(await env.ASSET_BUCKET.head(identityKey))) {
    return errorResponse(request, 404, "release_identity_missing", "Requested release identity is missing");
  }
  let release: Release | null;
  try {
    release = await requestedRelease(env, server, releaseId);
  } catch (error) {
    if (error instanceof ReleaseIdentityError) return errorResponse(request, error.status, error.code, error.message);
    return errorResponse(request, 502, "release_identity_invalid", "Requested release identity is invalid");
  }
  if (!release) return errorResponse(request, 404, "release_not_found", "Requested release not found");
  const key = `${server.resourcePrefix}/meta-reference/${releaseId}/${recipeSha}/${requestSha}/reference.json`;
  const metadata = await env.ASSET_BUCKET.head(key);
  if (!metadata) return errorResponse(request, 404, "meta_reference_not_found", "Meta reference not found");
  const contentSha = metadata.customMetadata?.sha256;
  if (
    !Number.isSafeInteger(metadata.size) ||
    metadata.size < 1 ||
    metadata.size > 67_108_864 ||
    !contentSha ||
    !shaPattern.test(contentSha)
  ) {
    return errorResponse(request, 502, "meta_reference_metadata_invalid", "Meta reference metadata is invalid");
  }
  let response: Response | null;
  try {
    response = await serveR2Object(env, request, key, "application/json; charset=utf-8", {
      attachment: false,
      expectedBytes: metadata.size,
      cacheControl: "public, max-age=31536000, immutable",
    });
  } catch {
    return errorResponse(request, 502, "meta_reference_metadata_invalid", "Meta reference metadata is invalid");
  }
  if (!response) return errorResponse(request, 404, "meta_reference_not_found", "Meta reference not found");
  const headers = new Headers(response.headers);
  headers.set("X-Haneoka-Recipe-Sha256", recipeSha);
  headers.set("X-Haneoka-Request-Sha256", requestSha);
  headers.set("X-Haneoka-Content-Sha256", contentSha);
  headers.set(
    "Access-Control-Expose-Headers",
    `${CORS["Access-Control-Expose-Headers"]}, X-Haneoka-Recipe-Sha256, X-Haneoka-Request-Sha256, X-Haneoka-Content-Sha256`,
  );
  if (response.status >= 400) headers.set("Cache-Control", "no-store");
  return releaseResponseHeaders(
    new Response(response.body, { status: response.status, statusText: response.statusText, headers }),
    release,
  );
}

const recognitionReferenceProvider = createRecognitionReferenceProvider({
  resolveRelease: async (env, context) => {
    if (
      !isPublicResourceServer(context.server) ||
      !RESOURCE_SERVER_SLUG_PATTERN.test(context.server) ||
      !RELEASE_ID_PATTERN.test(context.releaseId) ||
      !SOURCE_ID_PATTERN.test(context.sourceId)
    )
      return null;
    const server = await activeResourceServer(env, context.server);
    if (!server) return null;
    const release = await requestedRelease(env, server, context.releaseId);
    return release?.server === context.server &&
      release.releaseId === context.releaseId &&
      release.sourceId === context.sourceId
      ? release
      : null;
  },
  releaseEntry,
});

const TEAM_BUILDER_RUNTIME_MASTER_TABLES: ReadonlySet<string> = new Set([
  "MasterArenaSeason",
  "MasterArenaLeague",
  "MasterArenaLeagueRegulation",
  "MasterCharacter",
  "MasterParameter",
  "MasterVip",
  "MasterVipRankBonus",
  "MasterMemoryMemberLevel",
  "MasterMemorySupportLevel",
  "MasterMemoryMusic",
  "MasterMemoryMusicBonus",
  "MasterMemoryMusicGroup",
  "MasterLiveChallengePoint",
  "MasterLiveMusicBoostBonus",
  "MasterChallengeMusicBoostBonus",
  "MasterChallengeMusic",
  "MasterTryMusic",
  "MasterTryMission",
  "MasterLiveGekisouRankingScoreBonus",
  "MasterLiveGekisouLuckBasePoint",
  "MasterLiveGekisouLuckBonusLot",
]);

/** A calculation release is valid only on top of the full release it observed. */
async function currentGameplayRelease(env: Env, route: ResourceServerRoute): Promise<Release | null> {
  const [full, early] = await Promise.all([
    currentRelease(env, route, true),
    readR2Json(env, `${route.resourcePrefix}/gameplay/current.json`, 10).catch(() => null),
  ]);
  if (!full || !isJsonObject(early) || early.schema !== "haneoka-gameplay-pointer-v1" ||
      early.server !== route.slug || early.baseReleaseId !== full.releaseId ||
      typeof early.releaseId !== "string" || !RELEASE_ID_PATTERN.test(early.releaseId)) return full;
  const selected = await requestedRelease(env, route, early.releaseId).catch(() => null);
  return selected && selected.sourceId === early.sourceId ? selected : full;
}

const PRIORITY_ROOT = "private/priority-pages/v1";

async function priorityIdentity(env: Env, pin: Release) {
  const value = await readR2Json(env, `servers/${pin.server}/gameplay/pages.json`, 10).catch(() => null);
  if (!isJsonObject(value) || value.server !== pin.server || value.sourceId !== pin.sourceId ||
      typeof value.releaseId !== "string" || !RELEASE_ID_PATTERN.test(value.releaseId) || typeof value.index !== "string" || !/^[a-f0-9]{64}$/u.test(value.index)) return;
  const site = await readR2Json(env, "private/haneoka-emergency/v1/website.json", 30).catch(() => null);
  if (isJsonObject(site) && site[`${pin.server}Release`] === pin.releaseId) return;
  return { releaseId: value.releaseId, index: value.index };
}

async function priorityPages(env: Env, pin: Release) {
  const ready = await priorityIdentity(env, pin);
  if (!ready) return;
  const value = await readR2Json(env, `${PRIORITY_ROOT}/indexes/${ready.index}.json`, IMMUTABLE_R2_TTL);
  if (!isJsonObject(value) || !isJsonObject(value.pages) || !isJsonObject(value.labels)) return;
  return { releaseId: ready.releaseId, pages: value.pages, labels: value.labels };
}

async function discoverGameplay(request: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(request.url);
  const sitemap = url.pathname === "/sitemap-gameplay.xml";
  const rows = (await Promise.all((await activeResourceServers(env)).map(async server => {
    const pin = await currentGameplayRelease(env, server);
    if (!pin) return [];
    const ready = await priorityPages(env, pin);
    if (!ready || !Object.keys(ready.pages).length) return [];
    const index = await resourceContentIndex(env, ctx, pin.server, ready.releaseId);
    if (!index) return [];
    return Object.keys(ready.pages).flatMap(path => {
      const route = parseResourceRoute(path);
      if (!route?.id || route.server !== pin.server || !/^\/[A-Za-z0-9_/-]+\/$/u.test(path)) return [];
      const publication = index.publications?.[`${visibilityType(route.kind)}:${route.id}`];
      const titles = ready.labels[path];
      if (!publication || !contentPublished(publication) || !isJsonObject(titles)) return [];
      return [{ path, titles, kind: route.kind }];
    });
  }))).flat();
  if (!sitemap) return jsonResponse(request, rows, "public, max-age=30");
  const body = rows.map(row => `<url><loc>${siteOrigin(url)}${row.path}</loc></url>`).join("");
  return new Response(request.method === "HEAD" ? null :
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`,
    { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=30" } });
}

async function priorityDocument(request: Request, env: Env, ctx: ExecutionContext, build: string) {
  const path = new URL(request.url).pathname;
  const route = parseResourceRoute(path);
  if (!route?.id || route.view === "mv" || route.section || !priorityResources.includes(route.kind === "member-cards" ? "cards" : route.kind)) return;
  const server = await activeResourceServer(env, route.server);
  const current = server && await currentGameplayRelease(env, server);
  if (!current) return;
  const ready = await priorityPages(env, current);
  const digest = ready?.pages[path];
  if (!ready || typeof digest !== "string" || !/^[a-f0-9]{64}$/u.test(digest)) return;
  // The complete static deployment takes precedence as soon as it contains this URL.
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;
  await direct.body?.cancel();
  const index = await resourceContentIndex(env, ctx, route.server, ready.releaseId);
  const kind = visibilityType(route.kind);
  const publication = kind && index?.publications?.[`${kind}:${route.id}`];
  if (!index || !publication) return;
  const object = await env.ASSET_BUCKET.get(`${PRIORITY_ROOT}/html/${digest}`);
  if (!object || object.customMetadata?.sha256 !== digest) return;
  const page = new Response(object.body, { headers: { "Content-Type": "text/html; charset=utf-8", ETag: object.httpEtag } });
  const now = Date.now();
  const freshUntil = nextContentPublication(index, now);
  const rendered = await applySiteSettings(request, page, build, env, {
    epoch: contentCacheEpoch(index, now), publication, publications: index.publications!,
    ...(freshUntil ? { freshUntil } : {}),
  });
  if (request.method !== "HEAD") return rendered;
  await rendered.body?.cancel();
  return new Response(null, { status: rendered.status, headers: rendered.headers });
}

async function handleTeamBuilderDataApi(env: Env, ctx: ExecutionContext, request: Request): Promise<Response | null> {
  if (new URL(request.url).pathname === "/api/v1/gameplay" && ["GET", "HEAD"].includes(request.method)) {
    return edgeCached(request, ctx, 5, async () => {
      const results = await Promise.allSettled((await activeResourceServers(env)).map(async route => {
        const pin = await currentGameplayRelease(env, route);
        if (!pin) return null;
        const timeline = await readR2Json(env, `content-index/v4/${pin.server}/${pin.releaseId}/team-times.json`, IMMUTABLE_R2_TTL);
        const now = Date.now();
        const epoch = isJsonObject(timeline) && Array.isArray(timeline.times)
          ? timeline.times.reduce<number>((last, at) => typeof at === "number" && at <= now ? Math.max(last, at) : last, 0) : 0;
        const ready = await priorityIdentity(env, pin);
        const full = await currentRelease(env, route);
        return { server: pin.server, releaseId: pin.releaseId, sourceId: pin.sourceId, epoch,
          catalog: ready || full?.releaseId === pin.releaseId ? { releaseId: pin.releaseId, sourceId: pin.sourceId } :
            full ? { releaseId: full.releaseId, sourceId: full.sourceId } : null };
      }));
      const pins = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
      return jsonResponse(request, pins, "no-store");
    }, "no-store");
  }
  const url = new URL(request.url);
  const unpinned = /^\/api\/v1\/team-builder\/(jp|intl)\/?$/u.exec(url.pathname);
  if (unpinned && !url.searchParams.has("release") && ["GET", "HEAD"].includes(request.method)) {
    const route = await activeResourceServer(env, unpinned[1]!);
    const pin = route && await currentGameplayRelease(env, route);
    if (pin) {
      url.searchParams.set("release", pin.releaseId);
      const response = await handleTeamBuilderDataApi(env, ctx, new Request(url, request));
      if (!response) return null;
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store");
      return new Response(response.body, { status: response.status, headers });
    }
  }
  // Per-request snapshot captured from the existing validated catalog pin.
  let pinned: Release | null = null;
  let pinnedServer: ResourceServerRoute | null = null;
  return handleTeamBuilderData(
    request,
    async (viewerRequest) => {
      // The shared DTO is built from the whole release; each reader's rules apply when it is served.
      const catalogRequest = env.CONTENT_BUILD_TOKEN
        ? new Request(viewerRequest.url, {
            method: viewerRequest.method,
            signal: viewerRequest.signal,
            headers: { accept: "application/json", "x-haneoka-build-token": env.CONTENT_BUILD_TOKEN },
          })
        : viewerRequest;
      const catalogUrl = new URL(catalogRequest.url);
      const response = await handleCatalogApi(env, ctx, catalogRequest, catalogUrl.pathname);
      const pin = /^\/api\/v1\/servers\/([^/]+)\/release$/u.exec(catalogUrl.pathname);
      if (pin?.[1] && response?.ok && catalogUrl.searchParams.get("projection") === "identity") {
        const slug = decodePathPart(pin[1]);
        const server = slug ? await activeResourceServer(env, slug) : null;
        const releaseId = response.headers.get("X-Haneoka-Release-Id") || "";
        const sourceId = response.headers.get("X-Haneoka-Source-Id") || "";
        if (!server || !RELEASE_ID_PATTERN.test(releaseId) || !SOURCE_ID_PATTERN.test(sourceId)) {
          throw new Error("Invalid team builder catalog pin");
        }
        pinned = {
          server: server.slug,
          releaseId,
          sourceId,
          identityKey: `${server.resourcePrefix}/releases/${releaseId}/${RELEASE_IDENTITY_FILENAME}`,
          indexPrefix: `${server.resourcePrefix}/releases/${releaseId}/index/`,
          manifestKey: `${server.resourcePrefix}/releases/${releaseId}/release.json`,
        };
        pinnedServer = server;
      }
      return response;
    },
    async (identity, sourceTable) => {
      if (!TEAM_BUILDER_RUNTIME_MASTER_TABLES.has(sourceTable)) {
        throw new Error("Runtime Master table is not allowed");
      }
      if (
        !pinned ||
        identity.server !== pinned.server ||
        identity.releaseId !== pinned.releaseId ||
        identity.sourceId !== pinned.sourceId
      ) {
        throw new Error("Runtime Master pin does not match the selected release");
      }
      return readReleaseJson(env, pinned, `objects/master/${sourceTable}.json`);
    },
    async (identity) => {
      if (
        !pinned ||
        !pinnedServer ||
        identity.server !== pinned.server ||
        identity.releaseId !== pinned.releaseId ||
        identity.sourceId !== pinned.sourceId
      ) {
        throw new Error("Native rule evidence pin does not match the selected release");
      }
      return readR2Json(env, `${pinnedServer.resourcePrefix}/sources/${pinned.sourceId}/native-rule-evidence.json`, IMMUTABLE_R2_TTL);
    },
    (promise) => ctx.waitUntil(promise),
    async () => (await isContentBuildRequest(request, env) ? null : requestContentView(request, env)),
    env.CONTENT_BUILD_TOKEN ? env.ASSET_BUCKET : undefined,
  );
}

async function handleChartImageApi(env: Env, ctx: ExecutionContext, request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  let scopedRequest = request;
  const alias = /^\/api\/v1\/songs\/([^/]+)\/charts\/([^/]+)\/image\.([a-z0-9]+)$/u.exec(url.pathname);
  if (alias) {
    const servers = url.searchParams.getAll("server");
    if (servers.length > 1) return errorResponse(request, 400, "invalid_server", "Server must be specified once");
    const server = servers[0] ?? "intl";
    if (!RESOURCE_SERVER_SLUG_PATTERN.test(server))
      return errorResponse(request, 404, "server_not_found", "Server not found");
    url.searchParams.delete("server");
    url.pathname = `/api/v1/servers/${server}/songs/${alias[1]}/charts/${alias[2]}/image.${alias[3]}`;
    scopedRequest = new Request(url, request);
  }
  if (!/^\/api\/v1\/servers\/[^/]+\/songs\/[^/]+\/charts\/[^/]+\/image\.[a-z0-9]+$/u.test(url.pathname)) return null;
  let resolved: Release | null = null;
  const releaseFor = (identity: { server: string; releaseId: string }): Release => {
    if (!resolved || resolved.server !== identity.server || resolved.releaseId !== identity.releaseId) {
      throw new Error("Chart image release does not match request snapshot");
    }
    return resolved;
  };
  const response = await handleChartImageRequest({
    request: scopedRequest,
    sources: {
      hasServer: async (slug) => (slug === "jp" || slug === "intl") && (await activeResourceServer(env, slug)) !== null,
      currentRelease: async (slug) => {
        const server = await activeResourceServer(env, slug);
        resolved = server ? (url.searchParams.has("release") ? await requestedRelease(env, server, url.searchParams.get("release")!) : await currentRelease(env, server)) : null;
        return resolved;
      },
      readSong: async (identity, id) => {
        const release = releaseFor(identity);
        const manifest = await catalogStorageManifest(env, release);
        const storage = manifest?.resources.songs?.entities;
        const song = storage ? ownJsonValue(await readCatalogShard(env, release, storage, id), id) : undefined;
        return isJsonObject(song) ? song : null;
      },
      readReleaseBytes: async (identity, path, maxBytes) => {
        const release = releaseFor(identity);
        const entry = await releaseEntry(env, release, path);
        if (entry && entry.bytes > maxBytes) throw new RangeError("Release object exceeds input budget");
        return readReleaseBytes(env, release, path);
      },
      ...(env.BROWSER || (env.TOOLS_SERVICE_URL && env.TOOLS_SERVICE_TOKEN) ? { renderNative: input => renderNativeChart(env, { ...input, origin: new URL(request.url).origin }, promise => ctx.waitUntil(promise), request) } : {}),
    },
  });
  if (!response) return null;
  const headers = new Headers(response.headers);
  const id = requestId(request);
  headers.set("X-Request-Id", id);
  headers.set("Access-Control-Expose-Headers", `${headers.get("Access-Control-Expose-Headers") || ""}, X-Request-Id`);
  if (response.status >= 400 && request.method !== "HEAD") {
    const value = parseJson(await response.text());
    if (isJsonObject(value) && isJsonObject(value.error)) {
      return new Response(JSON.stringify({ ...value, error: { ...value.error, requestId: id } }), {
        status: response.status,
        headers,
      });
    }
    return new Response(JSON.stringify(value), { status: response.status, headers });
  }
  return new Response(response.body, { status: response.status, headers });
}

const LATEST_CATALOG_RESERVED_SEGMENTS = new Set([
  "game",
  "search",
  "account",
  "admin",
  "announcements",
  "auth",
  "catalog",
  "community",
  "content-view",
  "garupa",
  "me",
  "release",
  "releases",
  "servers",
  "sources",
  "ui-marks",
]);

/**
 * Public latest aliases deliberately normalize into the scoped catalog
 * handler. First pages resolve the active pointer; continuation cursors retain
 * that snapshot. Explicit historical selection uses the scoped server route.
 */
async function handleLatestCatalogApi(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const match = /^\/api\/v1\/([^/]+)(?:\/(.*))?$/u.exec(pathname);
  if (!match) return null;
  const rawResource = match[1] || "";
  const rawTail = match[2] || "";
  const resource = decodePathPart(rawResource);
  if (!resource || LATEST_CATALOG_RESERVED_SEGMENTS.has(resource)) return null;
  if (!CATALOG_RESOURCE_PATTERN.test(resource))
    return errorResponse(request, 404, "resource_not_found", "Catalog resource not found");
  const url = new URL(request.url);
  const serverValues = url.searchParams.getAll("server");
  if (serverValues.length > 1) return errorResponse(request, 400, "invalid_server", "Server must be specified once");
  const server = serverValues[0] ?? "intl";
  if (!RESOURCE_SERVER_SLUG_PATTERN.test(server)) {
    return errorResponse(request, 404, "server_not_found", "Server not found");
  }
  if (url.searchParams.has("release"))
    return errorResponse(request, 400, "invalid_release", "Use the scoped server route to select a release");
  url.searchParams.delete("server");
  url.pathname = `/api/v1/servers/${encodeURIComponent(server)}/${rawResource}${rawTail ? `/${rawTail}` : ""}`;
  return contentResourceBoundary(new Request(url, request), env, ctx,
    (source, release, path) => resourceContentIndex(env, ctx, source, release, path),
    (source) => handleCatalogApi(env, ctx, source, new URL(source.url).pathname).then((response) =>
      response ?? errorResponse(source, 404, "resource_not_found", "Catalog resource not found")));
}

async function handleReleaseMedia(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
  rendition?: (entry: ReleaseEntry, release: Release, path: string) => Promise<Response>,
): Promise<Response | null> {
  const match = /^\/(assets|runtime|objects)\/([^/]+)\/(.+)$/.exec(pathname);
  if (!match) return null;
  const [, tree, rawServer, rawPath] = match;
  if (!tree || !rawServer || !rawPath) return new Response("not found", { status: 404, headers: CORS });
  const serverSlug = decodePathPart(rawServer);
  let relative = cleanRelativePath(rawPath);
  if (!serverSlug || !RESOURCE_SERVER_SLUG_PATTERN.test(serverSlug) || !relative)
    return new Response("not found", { status: 404, headers: CORS });
  const server = await activeResourceServer(env, serverSlug);
  if (!server) return new Response("not found", { status: 404, headers: CORS });
  const stampDiagnostics = tree === "runtime" && relative === "stamp-maker/manifest.json";
  if (tree === "assets" && !relative.startsWith("Assets/") && !relative.startsWith("Packages/")) {
    return new Response("not found", { status: 404, headers: CORS });
  }
  if (tree === "objects" && !relative.startsWith("unity/"))
    return new Response("not found", { status: 404, headers: CORS });
  const releaseValues = new URL(request.url).searchParams.getAll("release");
  if (releaseValues.length > 1 || (releaseValues[0] !== undefined && !RELEASE_ID_PATTERN.test(releaseValues[0]))) {
    return errorResponse(request, 400, "invalid_release", "Release must be a valid immutable release id");
  }
  let requested = releaseValues[0];
  const moc = tree === "runtime" && relative.endsWith(".moc3");
  const clientEncoding = request.cf?.clientAcceptEncoding;
  const gzip = moc && !request.headers.has("Range") &&
    acceptsGzip(typeof clientEncoding === "string" ? clientEncoding : request.headers.get("Accept-Encoding"));
  let pinnedCacheKey: Request | null = null;
  if (requested && !stampDiagnostics && !rendition) {
    const releaseKey = releaseCacheRequest(request, requested);
    const key = new URL(releaseKey.url);
    key.searchParams.set("__media", gzip ? "gzip-v1" : "identity-v2");
    pinnedCacheKey = new Request(key, releaseKey);
    const hit = await readEdgeCache(pinnedCacheKey, ctx, PINNED_MEDIA_CACHE_CONTROL, gzip);
    if (hit) {
      if (hit.headers.get("X-Haneoka-Release-Id") === requested &&
        SOURCE_ID_PATTERN.test(hit.headers.get("X-Haneoka-Source-Id") || "") &&
        (!hit.headers.has("Content-Encoding") || gzip && hit.headers.get("Content-Encoding") === "gzip")) return hit;
      if (hit.body) ctx.waitUntil(hit.body.cancel());
    }
  }
  let release: Release | null;
  try {
    release = requested ? await requestedRelease(env, server, requested) : await currentRelease(env, server);
  } catch (error) {
    if (!(error instanceof ReleaseIdentityError)) throw error;
    // Published apps pinned another server's release to shared story frames;
    // those files follow this server's current release instead.
    if (error.code !== "release_identity_missing") return errorResponse(request, error.status, error.code, error.message);
    requested = undefined;
    pinnedCacheKey = null;
    release = await currentRelease(env, server);
  }
  if (!release) {
    return requested
      ? errorResponse(request, 404, "release_not_found", "Requested release is not available")
      : new Response("not found", { status: 404, headers: CORS });
  }
  const retired = tree === "objects" ? retiredObject(relative) : null;
  if (retired) return new Response(retired, { headers: { ...CORS, "Content-Type": "application/gzip", "Cache-Control": PINNED_MEDIA_CACHE_CONTROL },
    });
  if (tree === "runtime" && relative.includes("LiveAtlas.spriteatlasv2/sactx-") && !(await releaseEntry(env, release, `runtime/${relative}`))
  ) {
    const atlas = (await readReleaseJson(env, release, LIVE_ATLAS_SOURCE).catch(() => null)) as {
      outputs?: { path: string }[];
    } | null;
    relative = renamedAtlasPage(relative, atlas?.outputs ?? []) ?? relative;
  }
  let servedTree = tree;
  const reference = tree === "assets" ? atlasReferenceSource(relative) : null;
  if (reference && !(await releaseEntry(env, release, `assets/${relative}`))) {
    const atlas = (await readReleaseJson(env, release, reference.source).catch(() => null)) as {
      outputs?: { path: string }[];
    } | null;
    const sprite = atlasReferenceSprite(reference.name, atlas?.outputs ?? []);
    if (sprite) {
      servedTree = "runtime";
      relative = sprite;
    }
  }
  if (stampDiagnostics) {
    const target = new URL(`/api/v1/servers/${server.slug}/stamps/textless`, request.url);
    target.searchParams.set("release", release.releaseId);
    return new Response(null, {
      status: 302,
      headers: { ...CORS, Location: target.pathname + target.search, "Cache-Control": "no-store" },
    });
  }
  // A `?release=` URL names one immutable release: its bytes can never
  // change, so browsers keep it for a year instead of revalidating every
  // jacket on every visit. Unpinned URLs follow the moving current pointer
  // for at most an hour.
  const cacheControl = requested ? PINNED_MEDIA_CACHE_CONTROL : UNPINNED_MEDIA_CACHE_CONTROL;
  const locate = async (read: (path: string, encoded?: boolean) => Promise<Response | null>): Promise<Response> => {
    for (const candidate of localizedReleasePaths(`${servedTree}/${relative}`)) {
      if (gzip) {
        const compressed = await read(`${candidate}.gz`, true);
        if (compressed && compressed.status !== 404) return compressed;
      }
      const response = await read(candidate);
      if (response && response.status !== 404) return response;
    }
    return new Response("not found", { status: 404, headers: rendition ? { ...CORS, "Cache-Control": "private, no-store" } : CORS });
  };
  if (rendition) {
    return locate(async (path) => {
      const entry = await releaseEntry(env, release, path);
      return entry ? rendition(entry, release, path) : null;
    });
  }
  if (pinnedCacheKey) {
    return edgeCached(pinnedCacheKey, ctx, MEDIA_CACHE_TTL, async () => releaseResponseHeaders(await locate((path, encoded) =>
      serveReleaseObject(env, request, release, path, encoded ? "application/octet-stream" : undefined, {
        cacheControl,
        ...(encoded ? { contentEncoding: "gzip" } : {}),
        varyAcceptEncoding: moc,
      })), release), cacheControl, gzip, { checked: true });
  }
  const namedCache = await caches.open(R2_MEDIA_CACHE).catch(() => null);
  const response = await locate(async (path, encoded = false) => {
    const entry = await releaseEntry(env, release, path);
    if (!entry) return null;
    const mediaType = encoded ? "application/octet-stream" : entry.mediaType;
    // Resolve the release mapping after the access boundary. Only byte-identical
    // representations are shared, with release headers attached on the way out.
    const origin = namedCache ? `${CANONICAL_ORIGIN}/.haneoka-cache/bytes/v1` : "https://release-bytes.haneoka.internal/v1";
    const key = new URL(`${origin}/${entry.key}`);
    key.searchParams.set("type", mediaType);
    key.searchParams.set("bytes", String(entry.bytes));
    if (encoded) key.searchParams.set("encoding", "gzip");
    if (moc) key.searchParams.set("vary", "encoding");
    return edgeCached(
      new Request(key, request),
      ctx,
      MEDIA_CACHE_TTL,
      async () => (await serveR2Object(env, request, entry.key, mediaType, {
        expectedBytes: entry.bytes,
        cacheControl,
        ...(encoded ? { contentEncoding: "gzip" } : {}),
        varyAcceptEncoding: moc,
      })) ?? new Response(null, { status: 404, headers: CORS }),
      cacheControl,
      encoded,
      namedCache ? { cache: namedCache } : undefined,
    );
  });
  return releaseResponseHeaders(response, release);
}

async function handleArtifact(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const match = /^\/artifacts\/([^/]+)\/([^/]+)\/android\/bundles\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  const rawServer = match[1];
  const rawSourceId = match[2];
  const rawFilename = match[3];
  if (!rawServer || !rawSourceId || !rawFilename) return new Response("not found", { status: 404, headers: CORS });
  const serverSlug = decodePathPart(rawServer);
  const sourceId = decodePathPart(rawSourceId);
  const filename = decodePathPart(rawFilename);
  if (
    !serverSlug ||
    !RESOURCE_SERVER_SLUG_PATTERN.test(serverSlug) ||
    !sourceId ||
    !filename ||
    !cleanRelativePath(sourceId) ||
    !cleanRelativePath(filename) ||
    sourceId.includes("/") ||
    filename.includes("/")
  ) {
    return new Response("not found", { status: 404, headers: CORS });
  }
  const server = await activeResourceServer(env, serverSlug);
  if (!server) return new Response("not found", { status: 404, headers: CORS });
  const source = await readR2Json(env, `${server.resourcePrefix}/sources/${sourceId}/source.json`, IMMUTABLE_R2_TTL);
  if (!isJsonObject(source)) return new Response("not found", { status: 404, headers: CORS });
  const storage = source.storage;
  if (!isJsonObject(storage) || storage.schema !== "haneoka-r2-cas-v1" || storage.prefix !== CAS_PREFIX) {
    return new Response("not found", { status: 404, headers: CORS });
  }
  const files = source.files;
  const artifact = Array.isArray(files)
    ? files.find(
        (value): value is JsonObject =>
          isJsonObject(value) && value.role === "unity-bundle" && value.originalFilename === filename,
      )
    : undefined;
  if (!artifact || typeof artifact.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(artifact.sha256)) {
    return new Response("not found", { status: 404, headers: CORS });
  }
  const digest = artifact.sha256;
  return edgeCached(request, ctx, MEDIA_CACHE_TTL, async () => {
    const response = await serveR2Object(env, request, casKey(digest), "application/octet-stream");
    return response || new Response("not found", { status: 404, headers: CORS });
  });
}

const BESTDORI_SONOLUS_DATA_ID = /^bestdori:(\d+):(easy|normal|hard|expert|special)$/u;
const BESTDORI_SONOLUS_LEVEL_PREFIX = "/sonolus/levels/haneoka-gbp-";

async function resolveCommunityChartMedia(
  env: Env,
  ctx: ExecutionContext,
  ref: Extract<ChartMediaRef, { kind: "server" }>,
  kind: "audio" | "cover",
  origin: string,
  viewer?: Request,
): Promise<string | null> {
  if (ref.provider === "bestdori") {
    const url = new URL(`/api/v1/garupa/bestdori/${ref.server}/songs/${ref.songId}`, origin);
    const response = await handleGarupaBestdoriApi(ctx, new Request(url), url, env.BESTDORI_UPSTREAM_BASE);
    if (!response?.ok) return null;
    const song = (await response.json()) as Record<string, unknown>;
    const value = kind === "audio" ? song.musicUrl : song.jacketUrl;
    if (typeof value !== "string") return null;
    const media = new URL(value, origin);
    return media.origin === origin &&
      /^\/api\/v1\/garupa\/bestdori\/(jp|en|tw|cn|kr)\/media\/(sound|jacket)\//u.test(media.pathname)
      ? media.pathname
      : null;
  }
  if (!ref.releaseId || !isPublicResourceServer(ref.server)) return null;
  const server = await activeResourceServer(env, ref.server);
  const release = server ? await requestedRelease(env, server, ref.releaseId) : null;
  if (!release) return null;
  if (viewer) {
    const index = await resourceContentIndex(env, ctx, ref.server);
    const publication = index?.publications?.[`songs:${ref.songId}`];
    const view = await requestContentView(viewer, env);
    if (!publication || !contentVisible(view, "songs", publication, ref.songId)) return null;
  }
  const manifest = await catalogStorageManifest(env, release);
  const songs = manifest?.resources.songs;
  if (!songs?.entities) return null;
  const shard = await readCatalogShard(env, release, songs.entities, ref.songId);
  const song = ownJsonValue(shard, ref.songId);
  if (!isJsonObject(song)) return null;
  const value = kind === "audio" ? song.musicUrl : song.jacketUrl;
  if (typeof value !== "string") return null;
  const media = new URL(value, origin);
  if (
    media.origin !== origin ||
    ![`/assets/${ref.server}/`, `/runtime/${ref.server}/`].some((prefix) => media.pathname.startsWith(prefix))
  )
    return null;
  media.searchParams.set("release", release.releaseId);
  return media.pathname + media.search;
}
const BESTDORI_SONOLUS_PLAYLIST_PREFIX = "/sonolus/playlists/haneoka-gbp-";

function compareSonolusReleases(left: Release, right: Release): number {
  const server = left.server.localeCompare(right.server, "en");
  return server || left.releaseId.localeCompare(right.releaseId, "en");
}

function sonolusReleaseKey(release: Pick<Release, "releaseId" | "server">): string {
  return `${release.server}\u0000${release.releaseId}`;
}

async function activeSonolusReleases(env: Env): Promise<readonly Release[]> {
  const servers = (await activeResourceServers(env)).filter((server) => isPublicResourceServer(server.slug));
  const releases = (await Promise.all(servers.map((server) => currentRelease(env, server)))).filter(
    (release): release is Release => release !== null,
  );
  return Object.freeze(releases.sort(compareSonolusReleases));
}

function ourNotesSonolusRevision(releases: readonly Release[]): string {
  return `our-notes:${releases.map((release) => `${release.server}@${release.releaseId}`).join(",")}`;
}

function ourNotesSonolusCatalogProvider(env: Env, ctx: ExecutionContext, releases: readonly Release[], revision: string, origin: string, view: ContentView) {
  return {
    async load(): Promise<ChartCatalogSnapshot> {
      const cacheKey = `https://sonolus-catalog.haneoka.internal/v1/${encodeURIComponent(revision)}.json`;
      const cached = await caches.default.match(cacheKey).catch(() => undefined);
      if (cached) return cached.json<ChartCatalogSnapshot>();
      const bandBackgrounds = await readGlobalSonolusJson(env, "runtime/sonolus/backgrounds/list/page-0").catch(() => null);
      const backgrounds = sonolusThumbnailDocument(bandBackgrounds, undefined, origin);
      const catalogs = await Promise.all(
        releases.map(async (release) => {
          const [storage, index] = await Promise.all([catalogStorageManifest(env, release), resourceContentIndex(env, ctx, release.server, release.releaseId)]);
          const catalog = await new ReleaseChartCatalogProvider({
            mediaBaseUrl: origin,
            onInvalidCharts: (names) => {
              console.warn(`Ignoring invalid Sonolus charts from ${release.server}/${release.releaseId}`, names);
            },
            readJson: async (releasePath) => {
              const value = await readReleaseJson(env, release, releasePath);
              const kind = releasePath === storage?.resources.songs?.index ? "songs" : releasePath === storage?.resources.bands?.index ? "bands" : undefined;
              return kind ? filterContentData(value, view, kind, false, index?.publications).value as JsonValue : value;
            },
            songBackground: (song, songId, title, coverUrl) => {
              const guest: ContentView = { ...view, group: "guest", override: false, spoilers: false };
              const publication = index?.publications?.[`songs:${songId}`];
              if (
                coverUrl &&
                sonolusSongJacketPath(release, song) &&
                contentVisible(guest, "songs", { ...song, ...publication }, songId)
              ) {
                return songBackgroundItem(release, title, songId, { url: pinnedSonolusJacketUrl(release, coverUrl, origin) }, origin);
              }
              return sonolusBandBackground(backgrounds, song.bandId);
            },
            release: { releaseId: release.releaseId, server: release.server },
            revision: `${release.server}:${release.releaseId}:${revision}`,
          }).load();
          return catalog;
        }),
      );
      const charts = new Map<string, (typeof catalogs)[number]["charts"][number]>();
      const aliases: (typeof catalogs)[number]["charts"][number][] = [];
      for (const catalog of catalogs) {
        for (const chart of catalog.charts) {
          const key = `${chart.songId}\u0000${chart.difficulty.toLocaleLowerCase("en-US")}`;
          if (!charts.has(key)) charts.set(key, chart);
          else aliases.push(chart);
        }
      }
      const snapshot = { charts: [...charts.values()], aliases, revision: { id: revision } };
      ctx.waitUntil(caches.default.put(cacheKey, Response.json(snapshot, {
        headers: { "Cache-Control": `public, max-age=${API_CACHE_TTL}` },
      })).catch(() => undefined));
      return snapshot;
    },
  };
}

const sonolusDataProviders = new RevisionCache<ChartDataProvider>(2);
function ourNotesSonolusDataProvider(env: Env, releases: readonly Release[], revision: string): Promise<ChartDataProvider> {
  return sonolusDataProviders.getOrCreate(`${revision}:${ourNotesSonolusRevision(releases)}`, () => {
    const releasesByKey = new Map(releases.map((release) => [sonolusReleaseKey(release), release]));
    if (releasesByKey.size !== releases.length) throw new Error("Duplicate Sonolus release provenance");
    const provider = new RuntimeChartDataProvider({
      readBytes: async (dataId) => {
        const reference = parseReleaseChartDataId(dataId);
        if (!reference) return null;
        const release = releasesByKey.get(sonolusReleaseKey(reference));
        return release ? readReleaseBytes(env, release, reference.path) : null;
      },
      onInvalidChart: (chart, error) => {
        console.warn(`Ignoring invalid Sonolus chart ${chart.name}`, error);
      },
    });
    return cachedChartDataProvider(provider, revision === "unversioned" ? revision : `${revision}:solo-modes-v1`);
  });
}

function cachedChartDataProvider(provider: ChartDataProvider, revision: string): ChartDataProvider {
  const cacheKey = (dataId: string) => revision === "unversioned" ? undefined :
    new Request(`https://sonolus-converted.haneoka.internal/v1/${encodeURIComponent(revision)}/${encodeURIComponent(dataId)}`);
  const cached = async (dataId: string) => {
    const key = cacheKey(dataId);
    const response = key ? await caches.default.match(key).catch(() => undefined) : undefined;
    const hash = response?.headers.get("ETag")?.match(/^"([a-f0-9]{40})"$/u)?.[1];
    if (response && hash) return { response, hash };
    await response?.body?.cancel().catch(() => undefined);
    return undefined;
  };
  const store = async (dataId: string, hash: string, payload: ChartDataPayload) => {
    const key = cacheKey(dataId);
    if (!key) return;
    await caches.default.put(key, new Response(payload.body, { headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": payload.contentType ?? "application/gzip",
      ETag: `"${hash}"`,
    } })).catch(() => undefined);
  };
  // Listing metadata remains valid after the bounded gzip body cache evicts a chart.
  const prepared = new Map<string, PreparedChartData>();
  return {
    async prepare(chart) {
      const known = prepared.get(chart.dataId);
      if (known) return known;
      const hit = await cached(chart.dataId);
      let value: PreparedChartData | null;
      if (hit) {
        value = { hash: hit.hash, resource: { hash: hit.hash } };
        await hit.response.body?.cancel().catch(() => undefined);
      } else {
        value = await provider.prepare(chart);
        if (value) {
          const payload = await provider.load(chart, value.hash);
          if (payload) await store(chart.dataId, value.hash, payload);
        }
      }
      if (value) {
        prepared.set(chart.dataId, value);
        if (prepared.size > 1024) prepared.delete(prepared.keys().next().value!);
      }
      return value;
    },
    async load(chart, hash) {
      const hit = await cached(chart.dataId);
      if (hit && hit.hash === hash) {
        const body = await hit.response.arrayBuffer().catch(() => undefined);
        if (body) return { body, cacheControl: "public, max-age=31536000, immutable",
          contentType: hit.response.headers.get("Content-Type") ?? "application/gzip", etag: `"${hash}"` };
      } else await hit?.response.body?.cancel().catch(() => undefined);
      const payload = await provider.load(chart, hash);
      if (payload && (await provider.prepare(chart))?.hash === hash) await store(chart.dataId, hash, payload);
      return payload;
    },
  };
}

function isBestdoriSonolusCatalogRequest(url: URL): boolean {
  return (
    url.searchParams.get("type") === "bestdori" ||
    url.searchParams.get("source") === "bestdori" ||
    url.pathname.startsWith(BESTDORI_SONOLUS_LEVEL_PREFIX) ||
    url.pathname.startsWith(BESTDORI_SONOLUS_PLAYLIST_PREFIX)
  );
}

function bestdoriSonolusCatalogProvider(upstreamBase: string | undefined, revision: string, origin: string) {
  return {
    async load() {
      const { bands, songs } = await loadBestdoriSonolusCatalog(upstreamBase);
      const projection = projectCatalogCharts(songs, bands, {
        categoryTitle: sonolusSongCategoryTitle,
        encodeText: encodeSonolusLocalizedText,
        chartDataId: (songId, difficulty) => `bestdori:${songId}:${difficulty}`,
        levelName: (songId, difficulty) => sonolusLevelName("gbp", songId, difficulty),
        mediaBaseUrl: origin,
      });
      if (projection.invalidChartNames.length) {
        console.warn("Ignoring invalid Bestdori Sonolus charts", projection.invalidChartNames);
      }
      return { charts: projection.charts, revision: { id: revision } };
    },
  };
}

const bestdoriSonolusDataProviders = new RevisionCache<ChartDataProvider>(2);
function bestdoriSonolusDataProvider(upstreamBase: string | undefined, revision: string): Promise<ChartDataProvider> {
  return bestdoriSonolusDataProviders.getOrCreate(revision, () => cachedChartDataProvider(new RuntimeChartDataProvider({
    readBytes: async (dataId) => {
      const match = BESTDORI_SONOLUS_DATA_ID.exec(dataId);
      const musicId = Number(match?.[1]);
      const difficulty = match?.[2];
      if (!Number.isSafeInteger(musicId) || musicId < 1 || !difficulty) return null;
      try {
        return new TextEncoder().encode(await loadBestdoriSonolusChartText(musicId, difficulty, upstreamBase));
      } catch (error) {
        console.warn(`Unable to load Bestdori Sonolus chart ${musicId}/${difficulty}`, error);
        return null;
      }
    },
    onInvalidChart: (chart, error) => {
      console.warn(`Ignoring invalid Bestdori Sonolus chart ${chart.name}`, error);
    },
  }), revision));
}

const sonolusThumbnailCache = new RevisionCache<JsonObject | undefined>(3);

function sonolusThumbnailDocument(value: JsonValue, fallback: JsonObject | undefined, origin: string): JsonValue {
  if (Array.isArray(value)) return value.map((entry) => sonolusThumbnailDocument(entry, fallback, origin));
  if (!isJsonObject(value)) return value;
  const result: JsonObject = {};
  for (const [key, entry] of Object.entries(value)) {
    if ((key === "thumbnail" || key === "cover") && isJsonObject(entry)) {
      const url = typeof entry.url === "string" && entry.url ? entry.url : undefined;
      result[key] = url ? { ...entry, url: siteAssetUrl(url, origin) } : (fallback ?? entry);
    } else if (key === "url" && typeof entry === "string" && entry) result[key] = siteAssetUrl(entry, origin);
    else result[key] = sonolusThumbnailDocument(entry, fallback, origin);
  }
  return result;
}

function sonolusServerBanner(value: unknown): JsonObject | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const banner = (value as Record<string, unknown>).banner;
  if (banner === null || typeof banner !== "object" || Array.isArray(banner)) return undefined;
  const { hash, url } = banner as Record<string, unknown>;
  if (typeof hash !== "string" && typeof url !== "string") return undefined;
  return {
    ...(typeof hash === "string" ? { hash } : {}),
    ...(typeof url === "string" ? { url } : {}),
  };
}

function sonolusFallbackThumbnail(value: JsonValue | null, origin: string): JsonObject | undefined {
  if (!isJsonObject(value) || !isJsonObject(value.thumbnail)) return undefined;
  const { hash, url } = value.thumbnail;
  if (
    typeof hash !== "string" ||
    !/^[a-f0-9]{40}$/u.test(hash) ||
    typeof url !== "string" ||
    url !== `/sonolus/repository/${hash}`
  )
    return undefined;
  return { hash, url: new URL(url, origin).href };
}

// The engine + presentation payload is a server-agnostic global asset published
// under the R2 prefix "sonolus/". Sonolus runtime paths ("runtime/sonolus/<x>")
// map onto it directly; per-release runtime trees remain as a fallback while the
// global payload is being rolled out.
const GLOBAL_SONOLUS_PREFIX = "runtime/sonolus/";

function globalSonolusKey(releasePath: string): string | null {
  return releasePath.startsWith(GLOBAL_SONOLUS_PREFIX)
    ? `sonolus/${releasePath.slice(GLOBAL_SONOLUS_PREFIX.length)}`
    : null;
}

async function readGlobalSonolusJson(env: Env, releasePath: string, revision?: string): Promise<JsonValue | null> {
  const key = globalSonolusKey(releasePath);
  return key ? readR2Json(env, key, revision && revision !== "unversioned" ? IMMUTABLE_R2_TTL : 30, revision) : null;
}

async function serveGlobalSonolusObject(
  env: Env,
  request: Request,
  relative: string,
  contentType?: string,
): Promise<Response | null> {
  // `relative` already begins with "sonolus/" (e.g. "sonolus/repository/<sha>"),
  // which is exactly the R2 key the global payload is published under.
  if (!relative.startsWith("sonolus/")) return null;
  if (relative.startsWith("sonolus/repository/") && contentType === "application/octet-stream") {
    const prefix = await env.ASSET_BUCKET.get(relative, { range: { offset: 0, length: 16 } });
    if (prefix?.body) {
      const bytes = new Uint8Array(await new Response(prefix.body).arrayBuffer());
      if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) contentType = "image/png";
      else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) contentType = "image/jpeg";
      else if (String.fromCharCode(...bytes.slice(0, 6)).startsWith("GIF8")) contentType = "image/gif";
      else if (
        String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
        String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
      )
        contentType = "image/webp";
      else if (bytes[0] === 31 && bytes[1] === 139) contentType = "application/gzip";
    }
  }
  return serveR2Object(env, request, relative, contentType);
}

function sonolusDocumentSourceRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const name of ["If-Modified-Since", "If-None-Match", "If-Range", "Range"]) headers.delete(name);
  return new Request(request, { method: "GET", headers });
}

async function jsonDocumentEtag(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return `"${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
}

async function localizeStaticSonolusDocument(
  request: Request,
  response: Response,
  localization: string | null,
  fallbackThumbnail?: JsonObject,
): Promise<Response> {
  if (response.status < 200 || response.status >= 300) return response;
  const document = sonolusThumbnailDocument(parseJson(await response.text()), fallbackThumbnail, siteOrigin(new URL(request.url)));
  const body = JSON.stringify(localizeSonolusDocument(document, localization, OUR_NOTES_SONOLUS_ITEM_LABELS));
  const headers = new Headers(response.headers);
  headers.delete("Content-Range");
  headers.set("Content-Length", String(new TextEncoder().encode(body).byteLength));
  headers.set("ETag", await jsonDocumentEtag(body));
  const etag = headers.get("ETag");
  if (etagMatches(request.headers.get("If-None-Match"), etag)) {
    return new Response(null, { status: 304, statusText: response.statusText, headers });
  }
  return new Response(request.method === "HEAD" ? null : body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

interface SonolusRepositoryOwnership { publicHashes: Set<string>; charts: Map<string, Set<string>> }
const sonolusRepositoryOwnershipCache = new Map<string, Promise<SonolusRepositoryOwnership>>();
const sonolusPresentationGroups = ["engines", "skins", "backgrounds", "effects", "particles"] as const;
const sonolusSongKey = (name: string): string | undefined => {
  const match = /^haneoka-(?:(?:jp|intl)-)?(\d+)-(easy|normal|hard|expert|special|master)$/iu.exec(name);
  return match ? `${match[1]}:${match[2]!.toLowerCase()}` : undefined;
};
async function sonolusRepositoryOwnership(revision: string, readJson: (path: string) => Promise<JsonValue | null>): Promise<SonolusRepositoryOwnership> {
  let pending = sonolusRepositoryOwnershipCache.get(revision);
  if (!pending) {
    pending = (async () => {
      const result: SonolusRepositoryOwnership = { publicHashes: new Set(), charts: new Map() };
      const collect = (value: JsonValue | undefined, key?: string) => {
        if (Array.isArray(value)) {
          for (const child of value) collect(child, key);
        } else if (isJsonObject(value)) {
          const hash = typeof value.url === "string"
            ? /^(?:https?:\/\/[^/]+)?\/sonolus\/repository\/([a-f0-9]{40})(?:[?#]|$)/u.exec(value.url)?.[1]
            : undefined;
          if (hash && (value.hash === undefined || value.hash === hash)) {
            if (!key) result.publicHashes.add(hash);
            else {
              const owners = result.charts.get(hash) ?? new Set<string>();
              owners.add(key);
              result.charts.set(hash, owners);
            }
          }
          for (const child of Object.values(value)) collect(child, key);
        }
      };
      async function* listItems(group: string) {
        const base = `runtime/sonolus/${group}/list/page-`;
        const first = await readJson(base + "0");
        const count = isJsonObject(first) && typeof first.pageCount === "number" ? first.pageCount : 1;
        for (let page = 0; page < count; page++) {
          const document = page === 0 ? first : await readJson(base + page);
          if (isJsonObject(document) && Array.isArray(document.items))
            for (const item of document.items) if (isJsonObject(item)) yield item;
        }
      }
      const collectLevel = (level: JsonObject) => {
        for (const field of ["engine", "useSkin", "useBackground", "useEffect", "useParticle"]) collect(level[field]);
        const name = String(level.name ?? "");
        const key = sonolusSongKey(name);
        if (key || name.startsWith("haneoka-gbp-"))
          for (const field of ["cover", "bgm", "data", "preview"]) collect(level[field], key);
      };
      collect(await readJson("runtime/sonolus/info"));
      collect(await readJson("runtime/sonolus/thumbnail-fallback"));
      for (const group of sonolusPresentationGroups) {
        for await (const item of listItems(group)) collect(item);
      }
      for await (const level of listItems("levels")) collectLevel(level);
      for await (const playlist of listItems("playlists")) {
        if (!Array.isArray(playlist.levels)) continue;
        for (const level of playlist.levels) if (isJsonObject(level)) collectLevel(level);
        // Official song playlists use the primary level's cover.
        const primary = playlist.levels[0];
        if (!isJsonObject(primary) || typeof primary.name !== "string") continue;
        const key = sonolusSongKey(primary.name);
        if (key || primary.name.startsWith("haneoka-gbp-")) collect(playlist.thumbnail, key);
      }
      return result;
    })();
    boundedPromiseCache(sonolusRepositoryOwnershipCache, revision, pending, 2);
  }
  try { return await pending; } catch (error) { sonolusRepositoryOwnershipCache.delete(revision); throw error; }
}

function sonolusContentLinks(value: unknown, origin: string): unknown {
  if (typeof value === "string" && (value.startsWith("/") || value.startsWith(origin + "/"))) {
    const url = new URL(value, origin);
    if (url.origin === origin && /^\/(sonolus|assets|runtime|objects)(?:\/|$)/u.test(url.pathname)) {
      url.searchParams.set("spoiler", "1");
      return value.startsWith("/") ? url.pathname + url.search : url.toString();
    }
  }
  if (Array.isArray(value)) return value.map((entry) => sonolusContentLinks(entry, origin));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, sonolusContentLinks(entry, origin)]));
  return value;
}

const sonolusCommunityLevel = "haneoka-community-(?:[1-9]\\d{0,15}|[0-9a-f-]{36})";
const sonolusCommunityLevelPath = new RegExp(`^/sonolus/levels/(${sonolusCommunityLevel})(?:/data/[a-f0-9]{40})?$`, "u");
const sonolusDiscussionPath = /^\/sonolus\/(levels|playlists)\/([A-Za-z0-9._~-]+)\/community\/(info|comments\/list|submit|comments\/([a-f0-9-]{36})\/submit)$/u;
const sonolusItemPath = /^\/sonolus\/(levels|playlists)\/([A-Za-z0-9._~-]+)$/u;

function negotiateSonolusResponse(response: Response, request: Request) {
  const headers = new Headers(response.headers);
  headers.set("Sonolus-Version", sonolusClientVersion(request.headers.get("User-Agent")));
  headers.append("Vary", "User-Agent");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
    encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic",
  });
}

function sonolusSongDiscussion(
  catalog: ChartCatalogSnapshot,
  itemType: string,
  name: string,
  bestdori: boolean,
): CommunityEntityTarget | null {
  const matches = (chart: ChartDescriptor) => {
    if (itemType === "levels") return chart.name === name;
    const server = sonolusServerFromLevelName(chart.name);
    return name === (server ? sonolusPlaylistName(server, chart.songId) : `playlist-${chart.songId}`);
  };
  const chart = catalog.charts.find(matches) ?? catalog.aliases?.find(matches);
  if (!chart) return null;
  return bestdori
    ? { entityType: "provider-songs", originalId: `bestdori:${chart.songId}` }
    : { entityType: "songs", originalId: chart.songId };
}

async function releaseSonolusChartFacts(env: Env, releases: readonly Release[], chart: ChartDescriptor) {
  const reference = parseReleaseChartDataId(chart.dataId);
  if (!reference) return [];
  const release = releases.find((item) => item.releaseId === reference.releaseId && item.server === reference.server);
  if (!release) return [];
  const storage = (await catalogStorageManifest(env, release))?.resources["song-meta"]?.entities;
  if (!storage) return [];
  const song = ownJsonValue(await readCatalogShard(env, release, storage, chart.songId), chart.songId);
  const difficulty = ["easy", "normal", "hard", "expert"].indexOf(chart.difficulty);
  const entry = difficulty >= 0 && isJsonObject(song) ? song[String(difficulty)] : undefined;
  const metrics = isJsonObject(entry) ? entry.chart : undefined;
  if (!isJsonObject(metrics)) return [];
  return sonolusChartFacts({
    noteCount: metrics.n,
    seconds: metrics.time,
    minBpm: metrics.minBpm,
    maxBpm: metrics.maxBpm,
  });
}

const sonolusStageNames = OUR_NOTES_SONOLUS_ITEM_NAMES.stages;

function sonolusBandId(value: unknown): keyof typeof sonolusStageNames {
  return typeof value === "number" && Object.hasOwn(sonolusStageNames, value)
    ? value as keyof typeof sonolusStageNames
    : 0;
}

function sonolusBandBackground(page: JsonValue | null, bandId: unknown): JsonObject | undefined {
  if (!isJsonObject(page) || !Array.isArray(page.items)) return;
  const items = page.items;
  const resolve = (band: keyof typeof sonolusStageNames) =>
    items.find((item): item is JsonObject => isJsonObject(item) && item.name === sonolusStageNames[band]);
  return resolve(sonolusBandId(bandId)) ?? resolve(0);
}

function pinnedSonolusJacketUrl(release: Release, path: string, origin: string): string {
  const url = new URL(path, origin);
  url.searchParams.set("release", release.releaseId);
  return url.href;
}

function songBackgroundItem(release: Release, title: string, songId: string, cover: JsonObject, origin: string): JsonObject {
  const name = sonolusBackgroundName("jacket", songId);
  return {
    name, version: sonolusSongBackgroundVersion, title, subtitle: "BanG Dream! Our Notes", author: "haneoka", tags: [],
    source: origin, thumbnail: cover,
    image: sonolusBackgroundResource(origin, name, "image", release, sonolusSongBackgroundImageRevision),
    data: sonolusBackgroundResource(origin, name, "data", release, sonolusSongBackgroundImageRevision),
    configuration: sonolusBackgroundResource(origin, name, "configuration", release, sonolusSongBackgroundImageRevision),
  };
}

function sonolusSongJacketPath(release: Release, song: Readonly<Record<string, unknown>>) {
  const prefix = `/assets/${release.server}/`;
  return typeof song.jacketUrl === "string" && song.jacketUrl.startsWith(prefix)
    ? song.jacketUrl.slice(prefix.length)
    : undefined;
}

async function handleSonolusBackground(request: Request, env: Env, ctx: ExecutionContext, route: SonolusBackgroundRoute) {
  const { id, kind, pin } = route;
  if (pin === null) return sonolusBackgroundNotFound(request);
  const view = await sonolusBackgroundVisibility(request, env);
  const resource = kind === "snap" ? "support-cards" : "songs";
  const releases = pin
    ? [await activeResourceServer(env, pin.server).then(server => server ? requestedRelease(env, server, pin.releaseId) : null)]
    : await activeSonolusReleases(env);
  for (const release of releases) {
    if (!release) continue;
    const [manifest, visibility] = await Promise.all([
      catalogStorageManifest(env, release),
      resourceContentIndex(env, ctx, release.server, release.releaseId),
    ]);
    const storage = manifest?.resources[resource]?.entities;
    const row = storage ? ownJsonValue(await readCatalogShard(env, release, storage, id), id) : undefined;
    if (!isJsonObject(row) || !contentVisible(view, resource, {
      ...row, ...visibility?.publications?.[`${resource}:${id}`],
    }, id)) continue;

    if (kind === "snap") {
      const art = sonolusSnapshotArt(release, row);
      if (!art.full) continue;
      return handleSonolusSnapshotBackground(request, env, ctx, route, release, row, art.full, art.thumbnail);
    }
    const jacket = sonolusSongJacketPath(release, row);
    if (!jacket && !pin) continue;
    return handleSonolusSongBackground(request, env, ctx, route, release, row, jacket);
  }
  return sonolusBackgroundNotFound(request);
}

async function handleSonolusSongBackground(
  request: Request, env: Env, ctx: ExecutionContext, { id: songId, part }: SonolusBackgroundRoute,
  release: Release, song: JsonObject, jacket: string | undefined,
) {
  const origin = siteOrigin(new URL(request.url));
  const band = sonolusBandId(song.bandId);
  const cacheControl = "private, max-age=0, must-revalidate";
  const jsonHeaders = { ...SONOLUS_JSON_HEADERS, "Cache-Control": cacheControl };
  if (part === "data" || part === "configuration")
    return sonolusBackgroundJsonResource(request, part === "data"
      ? { aspectRatio: sonolusSongBackgroundAspect, fit: "cover", color: "#03030a" }
      : { blur: 0, mask: "#0000004d" }, cacheControl);
  if (part === "image") {
    const key = new Request(`https://sonolus-cover.haneoka.internal/v${sonolusSongBackgroundImageRevision}/${release.server}/${release.releaseId}/${songId}.png`);
    const cached = await caches.default.match(key);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("Cache-Control", cacheControl);
      return new Response(request.method === "HEAD" ? null : cached.body, { headers });
    }
    const readPng = async (path: string) => {
      const entry = await releaseEntry(env, release, path);
      return entry && entry.bytes <= 4 * 1024 * 1024 && entry.mediaType.startsWith("image/png")
        ? readReleaseBytes(env, release, path)
        : null;
    };
    const [stage, cover] = await Promise.all([
      readPng(`assets/Assets/AddressableResources/Band/${band}/live_stage/lightweight_background.png`),
      jacket ? readPng(`assets/${jacket}`) : null,
    ]);
    const headers = { "Content-Type": "image/png", "Cache-Control": cacheControl };
    let png: Uint8Array | undefined;
    if (stage && cover) {
      try {
        if (request.method === "HEAD") return new Response(null, { headers });
        png = composeSonolusSongBackground(stage, cover);
      } catch (error) {
        console.warn("Could not compose Sonolus song background", release.releaseId, songId, error);
      }
    }
    if (!png) {
      const path = "runtime/sonolus/backgrounds/list/page-0";
      const page = await readGlobalSonolusJson(env, path) ?? await readReleaseJson(env, release, path);
      const fallback = sonolusBandBackground(sonolusThumbnailDocument(page, undefined, origin), band);
      const image = fallback?.image;
      if (isJsonObject(image) && typeof image.url === "string")
        return new Response(null, { status: 302, headers: { Location: new URL(image.url, origin).href, "Cache-Control": cacheControl } });
      return Response.json({ message: "Background image not found" }, { status: 404 });
    }
    const body = new Uint8Array(png).buffer;
    ctx.waitUntil(caches.default.put(key, new Response(body, {
      headers: { ...headers, "Cache-Control": "public, max-age=31536000, immutable" },
    })));
    return new Response(body, { headers });
  }
  const label = song.musicTitle;
  const title = typeof label === "string" ? label :
    Array.isArray(label) ? label.find((value): value is string => typeof value === "string" && value.length > 0) : undefined;
  const thumbnail = jacket ? { url: pinnedSonolusJacketUrl(release, `/assets/${release.server}/${jacket}`, origin) }
    : sonolusBackgroundResource(origin, sonolusBackgroundName("jacket", songId), "image", release, sonolusSongBackgroundImageRevision);
  const item = songBackgroundItem(release, title ?? songId, songId, thumbnail, origin);
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ item, hasCommunity: false, actions: [], leaderboards: [], sections: [] }), { headers: jsonHeaders });
}

function sonolusBackgroundNotFound(request: Request) {
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ message: "Background not found" }), {
    status: 404, headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "no-store" },
  });
}

function sonolusBackgroundVisibility(request: Request, env: Env) {
  return requestContentView(new Request(new URL("/", request.url)), env);
}

function sonolusSnapshotArt(release: Release, card: JsonObject) {
  const images = isJsonObject(card.images) ? card.images : {};
  return {
    full: snapshotArtPath(release.server, images.full, "full"),
    thumbnail: snapshotArtPath(release.server, images.thumbnail, "thumbnail"),
  };
}

function sonolusSnapshotResponse(request: Request, document: JsonObject) {
  const localization = new URL(request.url).searchParams.get("localization");
  return new Response(request.method === "HEAD" ? null : JSON.stringify(
    localizeSonolusDocument(document, localization, OUR_NOTES_SONOLUS_ITEM_LABELS),
  ), {
    headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "private, max-age=0, must-revalidate" },
  });
}

async function handleSonolusSnapshotCatalog(
  request: Request, env: Env, ctx: ExecutionContext, releases: readonly Release[], origin: string,
) {
  const url = new URL(request.url);
  const info = url.pathname.endsWith("/info");
  if (!info && !["snapshot", "quick"].includes(url.searchParams.get("type") ?? "")) return null;
  const view = await sonolusBackgroundVisibility(request, env);
  const sources = await Promise.all(releases.map(async (release) => {
    const [manifest, visibility] = await Promise.all([
      catalogStorageManifest(env, release), resourceContentIndex(env, ctx, release.server, release.releaseId),
    ]);
    const path = manifest?.resources["support-cards"]?.index;
    const catalog = path ? await readReleaseJson(env, release, path) : null;
    return { release, catalog, publications: visibility?.publications };
  }));
  const keywords = (url.searchParams.get("keywords") ?? "").slice(0, 128).normalize("NFKC").toLowerCase().trim().split(/\s+/u);
  const snapshotsById = new Map<string, { release: Release; card: JsonObject; thumbnail: string | undefined; matches: boolean }>();
  for (const { release, catalog, publications } of sources) {
    if (!isJsonObject(catalog)) continue;
    for (const [id, card] of Object.entries(catalog)) {
      const canonical = snapshotsById.get(id);
      if (canonical?.matches || !/^[1-9]\d{0,15}$/u.test(id) || !isJsonObject(card) ||
          !contentVisible(view, "support-cards", { ...card, ...publications?.[`support-cards:${id}`] }, id)) continue;
      const { full, thumbnail } = sonolusSnapshotArt(release, card);
      if (!full) continue;
      const terms = [id, card.prefix, card.cardName, sonolusSnapshotBackgroundTitle].flat()
        .filter((value): value is string => typeof value === "string");
      const searchable = terms.join(" ").normalize("NFKC").toLowerCase();
      const matches = keywords.every((word) => searchable.includes(word));
      if (canonical) canonical.matches = matches;
      else snapshotsById.set(id, { release, card, thumbnail, matches });
    }
  }
  const snapshots = [...snapshotsById].reverse().flatMap(([id, entry]) =>
    entry.matches ? [snapshotBackgroundItem(entry.release, id, entry.card, entry.thumbnail, origin)] : []);
  const loadStages = async () => {
    const path = "runtime/sonolus/backgrounds/list/page-0";
    const bands = await readGlobalSonolusJson(env, path) ?? (releases[0] ? await readReleaseJson(env, releases[0], path) : null);
    const document = sonolusThumbnailDocument(bands, undefined, origin);
    return isJsonObject(document) && Array.isArray(document.items) ? document.items : [];
  };
  if (info) {
    if (!snapshots.length) return null;
    return sonolusSnapshotResponse(request, {
      creates: [],
      searches: [sonolusSnapshotBackgroundSearch],
      sections: [
        { title: "#RECOMMENDED", itemType: "background", items: await loadStages() },
        {
          title: sonolusSnapshotBackgroundTitle,
          itemType: "background",
          items: snapshots.slice(0, 5),
          search: sonolusSnapshotBackgroundSearch,
          searchValues: "type=snapshot",
        },
      ],
    });
  }
  const allItems = url.searchParams.get("type") === "quick"
    ? [...(await loadStages()).filter((stage) => keywords.every((word) =>
      JSON.stringify(stage).normalize("NFKC").toLowerCase().includes(word))), ...snapshots]
    : snapshots;
  const page = Math.max(0, Number.parseInt(url.searchParams.get("page") ?? "0", 10) || 0);
  const pageSize = 20;
  return sonolusSnapshotResponse(request, {
    pageCount: Math.max(1, Math.ceil(allItems.length / pageSize)),
    items: allItems.slice(page * pageSize, (page + 1) * pageSize),
  });
}

async function handleSonolusSnapshotBackground(
  request: Request, env: Env, ctx: ExecutionContext, { id, part }: SonolusBackgroundRoute,
  release: Release, card: JsonObject, full: string, thumbnail: string | undefined,
) {
  const cacheControl = "private, max-age=0, must-revalidate";
  if (part === "data" || part === "configuration")
    return sonolusBackgroundJsonResource(request, part === "data"
      ? { fit: "cover", color: "#000000" }
      : { blur: 0, mask: "#0000004d" }, cacheControl);
  if (part === "image") {
    const key = new Request(`https://sonolus-snapshot.haneoka.internal/v${sonolusSnapshotImageRevision}/${release.server}/${release.releaseId}/${id}.png`);
    const cached = await caches.default.match(key);
    if (cached) {
      if (request.method === "HEAD") {
        await cached.body?.cancel();
        return privateContentResponse(new Response(null, { headers: cached.headers }));
      }
      return privateContentResponse(cached);
    }
    const path = `assets/${full}`;
    const entry = await releaseEntry(env, release, path);
    if (!entry || entry.bytes > 4 * 1024 * 1024 || entry.mediaType !== "image/png") return sonolusBackgroundNotFound(request);
    const headers = { "Content-Type": "image/png", "Cache-Control": cacheControl };
    if (request.method === "HEAD") return new Response(null, { headers });
    const bytes = await readReleaseBytes(env, release, path);
    if (!bytes) return sonolusBackgroundNotFound(request);
    const body = new Uint8Array(buildSonolusSnapshotBackground(bytes)).buffer;
    ctx.waitUntil(caches.default.put(key, new Response(body, {
      headers: { ...headers, "Cache-Control": "public, max-age=31536000, immutable" },
    })));
    return new Response(body, { headers });
  }
  return sonolusSnapshotResponse(request, {
    item: snapshotBackgroundItem(release, id, card, thumbnail, siteOrigin(new URL(request.url))),
    hasCommunity: false,
    actions: [],
    leaderboards: [],
    sections: [],
  });
}

async function handleSonolusCommunityDiscussion(
  env: Env,
  request: Request,
  path: RegExpExecArray,
  resolveTarget: () => Promise<CommunityEntityTarget | null>,
) {
  const url = new URL(request.url);
  const respond = (value: unknown, status = 200) =>
    new Response(request.method === "HEAD" ? null : JSON.stringify(value), {
      status,
      headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "no-store" },
    });
  if (!communityPagesEnabled(url.hostname, env.COMMUNITY_HIDDEN_HOSTS))
    return respond({ message: "Discussion not found" }, 404);
  if (!env.DB) return respond({ message: "Community unavailable" }, 503);

  const overview = path[3] === "info";
  const submit = path[3]?.endsWith("submit") ?? false;
  if (submit ? request.method !== "POST" : !["GET", "HEAD"].includes(request.method))
    return respond({ message: "Method not allowed" }, 405);
  const cursors = overview ? [] : url.searchParams.getAll("cursor");
  if (cursors.length > 1) return respond({ message: "Invalid comments cursor" }, 400);
  const target = await resolveTarget();
  if (!target) return respond({ message: "Discussion not found" }, 404);
  if (submit) return withPrimaryD1(env, async (primary) => {
    const actor = await readSonolusActor(request, primary);
    if (!actor) return respond({ message: "Sign in with a linked Sonolus account." }, 401);
    const discussion = await publicEntityDiscussion(primary, target);
    if (!discussion) return respond({ message: "Discussion not found" }, 404);
    const payload = await readTeamBody(request.clone());
    if (!payload.ok || typeof payload.body.values !== "string")
      return respond({ message: "Invalid community action" }, 422);
    const values = new URLSearchParams(payload.body.values);
    const type = values.get("type"), body = values.get("body"), parent = path[4];
    if (values.getAll("type").length !== 1 || values.getAll("body").length > 1)
      return respond({ message: "Invalid community action" }, 422);
    let result: Response;
    if (body && ((!parent && type === "comment") || (parent && type === "reply"))) {
      result = await submitSonolusEntityComment(request, primary, target, actor, body, parent);
    } else if (!parent && target.entityType === "community-charts" && (type === "like_chart" || type === "unlike_chart")) {
      result = await submitSonolusChartLike(request, primary, target.originalId, actor, type === "like_chart");
    } else if (parent && discussion.postId && (type === "like" || type === "unlike")) {
      result = await submitSonolusCommentReaction(request, primary, parent, discussion.postId, actor, type === "like");
    } else return respond({ message: "Invalid community action" }, 422);
    const resultBody = await result.json<{ error?: { message?: string }; comment?: { moderationStatus?: string } }>();
    if (!result.ok) return respond({ message: resultBody.error?.message ?? "Community action failed" }, result.status);
    if (resultBody.comment?.moderationStatus === "block") return respond({ message: "Comment blocked by moderation." }, 422);
    return respond({ key: "", hashes: [], shouldUpdateCommunity: true, shouldUpdateComments: true });
  });
  const discussion = await publicEntityDiscussion(env, target);
  if (!discussion) return respond({ message: "Discussion not found" }, 404);
  const actor = await readSonolusActor(request, env);
  const page = await readPublicEntityCommentPage(env, discussion.postId, cursors[0] ?? null, overview ? 3 : 10, actor?.id);
  if (!page) return respond({ message: "Invalid comments cursor" }, 400);
  const commentForm = (reply = false) => ({
    type: reply ? "reply" : "comment",
    title: reply ? "#REPLY" : "#COMMENT",
    icon: "comment",
    requireConfirmation: false,
    options: [{
      query: "body", name: "#CONTENT", type: "textArea", required: true, def: "",
      placeholder: reply ? "#REPLY_PLACEHOLDER" : "#COMMENT_PLACEHOLDER", limit: 5000, shortcuts: [],
    }],
  });
  const comments = page.comments.map(({ id, authorName, createdAt, body, parentName, likeCount, liked }) => ({
    name: id,
    author: `##:${authorName}`,
    time: createdAt,
    content: [
      ...(parentName ? [sonolusMetadataLine("#REPLY", parentName)] : []),
      ...body.split("\n").map((line) => `##:${line}`),
    ].join("\n"),
    actions: [commentForm(true), {
      type: liked ? "unlike" : "like",
      title: `${liked ? "#LIKED" : "#LIKE"}:##: (${likeCount})`,
      icon: liked ? "heart" : "heartHollow",
      requireConfirmation: false,
      options: [],
    }],
  }));
  const actions: unknown[] = [commentForm()];
  if (overview && target.entityType === "community-charts") {
    const liked = actor && await env.DB.prepare("SELECT 1 FROM community_chart_like WHERE chart_id=? AND user_id=?")
      .bind(target.originalId, actor.id).first();
    actions.push({
      type: liked ? "unlike_chart" : "like_chart", title: liked ? "#LIKED" : "#LIKE",
      icon: liked ? "heart" : "heartHollow", requireConfirmation: false, options: [],
    });
  }
  return respond(overview ? { actions, topComments: comments } : {
    pageCount: -1,
    ...(page.cursor ? { cursor: page.cursor } : {}),
    comments,
  });
}

async function handleSonolus(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  if (pathname === "/sonolus") return Response.redirect(new URL("/sonolus/", request.url).toString(), 308);
  if (!pathname.startsWith("/sonolus/")) return null;
  if (sonolusAuthRoute(pathname)) return handleSonolusAuthentication(request, env);
  const background = parseSonolusBackgroundRoute(new URL(request.url));
  if (background) return handleSonolusBackground(request, env, ctx, background);
  const discussionPath = sonolusDiscussionPath.exec(pathname);
  if (discussionPath?.[1] === "levels" && sonolusCommunityLevelPath.test(`/sonolus/levels/${discussionPath[2]}`)) {
    return handleSonolusCommunityDiscussion(env, request, discussionPath, async () => {
      const [chart] = await communitySonolusRows(env, discussionPath[2]);
      return chart ? { entityType: "community-charts", originalId: chart.id } : null;
    });
  }
  const itemPath = sonolusItemPath.exec(pathname);
  const assetPathname = pathname;
  const assetUrl = new URL(request.url);
  assetUrl.pathname = assetPathname;
  const isCatalogRoute =
    assetUrl.pathname === "/sonolus/levels" ||
    assetUrl.pathname.startsWith("/sonolus/levels/") ||
    assetUrl.pathname === "/sonolus/playlists" ||
    assetUrl.pathname.startsWith("/sonolus/playlists/");
  const projectCatalog = isCatalogRoute || pathname === "/sonolus/info";
  const catalogUrl = discussionPath ? new URL(`/sonolus/${discussionPath[1]}/${discussionPath[2]}`, assetUrl) : assetUrl;
  const isBestdoriCatalog = projectCatalog && isBestdoriSonolusCatalogRequest(catalogUrl);
  const communityName = sonolusCommunityLevelPath.exec(assetUrl.pathname)?.[1];
  const isCommunityCatalog = !discussionPath && projectCatalog && (
    !!communityName || assetUrl.searchParams.get("source") === "community" ||
    assetUrl.searchParams.get("type") === "community"
  );
  const releases = await activeSonolusReleases(env);
  const canonicalRelease = releases[0];
  const payloadState = await readR2Json(env, "operation/sonolus/revision.json", 30);
  const payloadRevision =
    payloadState &&
    typeof payloadState === "object" &&
    !Array.isArray(payloadState) &&
    typeof payloadState.revision === "string" &&
    /^[a-f0-9]{64}$/u.test(payloadState.revision)
      ? payloadState.revision
      : "unversioned";
  const origin = siteOrigin(assetUrl);
  if (pathname === "/sonolus/backgrounds/info" || pathname === "/sonolus/backgrounds/list") {
    const backgrounds = await handleSonolusSnapshotCatalog(request, env, ctx, releases, origin).catch((error) => {
      console.warn("Could not read Sonolus Snapshot backgrounds", error);
      return null;
    });
    if (backgrounds) return backgrounds;
  }
  const viewRequest = discussionPath ? new Request(catalogUrl) : request;
  const sonolusView = !isBestdoriCatalog && !isCommunityCatalog && (isCatalogRoute || assetUrl.pathname === "/sonolus/info" || assetUrl.pathname.startsWith("/sonolus/repository/")) ? await requestContentView(viewRequest, env) : undefined;
  const visibilityRevisions = sonolusView ? await Promise.all(releases.map(async (release) => contentCacheEpoch(await resourceContentIndex(env, ctx, release.server, release.releaseId), sonolusView.now))) : [];
  const baseRevision = `identity-text-v15-background-${sonolusSongBackgroundImageRevision}-origin:${origin}:${payloadRevision}:${ourNotesSonolusRevision(releases)}`;
  const ourNotesRevision = `${baseRevision}${sonolusView ? `:${sonolusView.key}:${visibilityRevisions.join(",")}` : ""}`;
  const bestdoriRevision = isBestdoriCatalog ? bestdoriSonolusRevision(Date.now(), env.BESTDORI_UPSTREAM_BASE) : "";
  let revision = isBestdoriCatalog
    ? `${ourNotesRevision}:${bestdoriRevision}`
    : ourNotesRevision;
  const cacheRequest = releaseCacheRequest(request, revision);
  if ((sonolusView || isBestdoriCatalog) && request.method === "GET" && !request.headers.has("Range") && !request.headers.has("If-Range") &&
    assetUrl.searchParams.get("type") !== "random" &&
    (pathname === "/sonolus/info" || /^\/sonolus\/(?:levels|playlists)\/(?!info$)[^/]+$/u.test(pathname))) {
    const hit = await caches.default.match(cacheRequest);
    if (hit) return sonolusView ? privateContentResponse(hit) : hit;
  }
  const repositoryHash = /^\/sonolus\/repository\/([a-f0-9]{40})$/u.exec(pathname)?.[1];
  let fallbackThumbnail: JsonObject | undefined;
  let repositoryPublic = false;
  try {
    if (discussionPath) {
      return await handleSonolusCommunityDiscussion(env, request, discussionPath, async () => {
        const catalog = isBestdoriCatalog
          ? bestdoriSonolusCatalogProvider(env.BESTDORI_UPSTREAM_BASE, revision, origin)
          : ourNotesSonolusCatalogProvider(env, ctx, releases, revision, origin, sonolusView!);
        return sonolusSongDiscussion(await catalog.load(), discussionPath[1]!, discussionPath[2]!, isBestdoriCatalog);
      });
    }
    // Runtime documents (engine/template/banner) are server-wide rather than
    // chart data. Choose the first active server slug deterministically; chart
    // data itself remains pinned to the exact release encoded in each data ID.
    const readRawJson = async (releasePath: string) =>
      (await readGlobalSonolusJson(env, releasePath, payloadRevision)) ??
      (canonicalRelease ? readReleaseJson(env, canonicalRelease, releasePath) : null);
    const thumbnail = assetUrl.pathname.startsWith("/sonolus/repository/") ? undefined : await sonolusThumbnailCache.getOrCreate(baseRevision, async () =>
      sonolusFallbackThumbnail(await readRawJson("runtime/sonolus/thumbnail-fallback"), origin),
    );
    fallbackThumbnail = thumbnail;
    const readJson = async (releasePath: string) => {
      const value = await readRawJson(releasePath);
      return value === null ? null : sonolusThumbnailDocument(value, thumbnail, origin);
    };
    const communityRows = isCommunityCatalog ? await communitySonolusRows(env, communityName) : [];
    if (isCommunityCatalog)
      revision += `:community:${[...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(communityRows.map((row) => [row.id, row.revision, row.updatedAt, row.analysisCreatedAt, row.ownerName])))))].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const communityProviders = isCommunityCatalog ? communitySonolusProviders(env, communityRows, revision) : null;
    const catalogProvider = projectCatalog || repositoryHash ? (
      communityProviders?.catalogProvider ??
      (isBestdoriCatalog
        ? bestdoriSonolusCatalogProvider(env.BESTDORI_UPSTREAM_BASE, revision, origin)
        : ourNotesSonolusCatalogProvider(env, ctx, releases, revision, origin, sonolusView ?? (await requestContentView(request, env))))
    ) : null;
    const serverBanner =
      assetUrl.pathname === "/sonolus/info" ? sonolusServerBanner(await readJson("runtime/sonolus/info")) : undefined;
    if (repositoryHash && sonolusView && catalogProvider) {
      const ownership = await sonolusRepositoryOwnership(baseRevision, readRawJson);
      repositoryPublic = ownership.publicHashes.has(repositoryHash);
      if (!repositoryPublic) {
        const publicView: ContentView = { policy: { eventChallengeSongs: true, types: {} }, group: "guest", spoilers: false, override: false, now: sonolusView.now };
        const publicCatalog = await ourNotesSonolusCatalogProvider(env, ctx, releases, `${baseRevision}:published:${visibilityRevisions.join(",")}`, origin, publicView).load();
        const keys = new Set([...publicCatalog.charts, ...(publicCatalog.aliases ?? [])].map((chart) => `${chart.songId}:${chart.difficulty.toLowerCase()}`));
        repositoryPublic = [...(ownership.charts.get(repositoryHash) ?? [])].some((key) => keys.has(key));
        if (!repositoryPublic) {
          const visible: ChartCatalogSnapshot = await catalogProvider.load();
          const allowed = new Set([...visible.charts, ...(visible.aliases ?? [])].map((chart) => `${chart.songId}:${chart.difficulty.toLowerCase()}`));
          const rule = sonolusView.policy.types.songs;
          const allSongs = contentVisible(sonolusView, "songs", { __publicationPending: true }) && (!rule?.hide.length || sonolusView.override && rule.allowOverride);
          if (!allSongs && ![...(ownership.charts.get(repositoryHash) ?? [])].some((key) => allowed.has(key)))
            return new Response(JSON.stringify({ message: "Content is not public" }), { status: 403, headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" } });
        }
      }
    }
    const chartData = /^\/sonolus\/levels\/([^/]+)\/data\/[a-f0-9]{40}$/u.exec(assetUrl.pathname);
    if (chartData && sonolusView && catalogProvider) {
      const visible: ChartCatalogSnapshot = await catalogProvider.load();
      if (![...visible.charts, ...(visible.aliases ?? [])].some((chart) => chart.name === chartData[1]))
        return new Response(JSON.stringify({ message: "Content is not public" }), { status: 403, headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "private, no-store" } });
      const hit = await caches.default.match(releaseCacheRequest(request, baseRevision));
      if (hit) {
        const response = privateContentResponse(hit, 21600), matched = etagMatches(request.headers.get("If-None-Match"), response.headers.get("ETag"));
        if (matched || request.method === "HEAD") { await response.body?.cancel(); return new Response(null, { status: matched ? 304 : response.status, headers: response.headers }); }
        return response;
      }
    }
    const dataProvider = projectCatalog ? (
      communityProviders?.dataProvider ??
      (isBestdoriCatalog
        ? await bestdoriSonolusDataProvider(env.BESTDORI_UPSTREAM_BASE, payloadRevision === "unversioned" ? "unversioned" : `${payloadRevision}:${bestdoriRevision}`)
        : await ourNotesSonolusDataProvider(env, releases, payloadRevision))
    ) : null;
    const projected = dataProvider && catalogProvider ? await sonolusLevelService.handle({
      catalogProvider,
      dataProvider,
      ...(isCommunityCatalog
        ? {
            levelInfoTitle: encodeSonolusLocalizedText(
              {
                en: "Community Charts",
                ja: "コミュニティ譜面",
                ko: "커뮤니티 채보",
                "zh-CN": "社区谱面",
                "zh-TW": "社群譜面",
              },
              "en",
            ),
            quickSearchValues: "source=community",
          }
        : isBestdoriCatalog
          ? {
              levelInfoTitle: "GBP Charts",
              playlistInfoTitle: "GBP Playlists",
              playlistName: (songId: string) => sonolusPlaylistName("gbp", songId),
              quickSearchValues: "source=bestdori",
            }
          : {}),
      levelTemplateProvider: new ReleaseLevelTemplateProvider({
        readJson,
        ...(thumbnail ? { fallbackCover: thumbnail } : {}),
      }),
      pathname: assetUrl.pathname,
      randomIndex: (length) => {
        const random = new Uint32Array(1);
        crypto.getRandomValues(random);
        const value = random[0];
        if (value === undefined || length < 1) throw new Error("The runtime did not return a random value");
        return value % length;
      },
      revision,
      searchParams: assetUrl.searchParams,
      sonolusBaseUrl: origin,
      ...(serverBanner ? { serverBanner } : {}),
    }) : null;
    if (projected) {
      if (isCommunityCatalog) {
        projected.cacheControl = "no-store";
        if (projected.kind === "document" && projected.status === 200)
          await addSonolusCommunityCounts(env, communityRows, projected.body);
      }
      if (projected.kind === "document" && projected.status === 200 && projected.body.item && itemPath) {
        const communityEnabled = env.DB && communityPagesEnabled(assetUrl.hostname, env.COMMUNITY_HIDDEN_HOSTS);
        if (isCommunityCatalog) {
          const communityChart = communityRows[0];
          if (communityEnabled && communityChart && communityName)
            projected.body.hasCommunity = !!(await publicEntityDiscussion(env, {
              entityType: "community-charts",
              originalId: communityChart.id,
            }));
        } else {
          const description = typeof projected.body.description === "string" ? projected.body.description : "";
          const lines = description ? description.split("\n") : [];
          const facts = projected.chart && !isBestdoriCatalog
            ? await releaseSonolusChartFacts(env, releases, projected.chart).catch(() => [])
            : [];
          for (const fact of facts) if (!lines.includes(fact)) lines.push(fact);
          const source = isBestdoriCatalog ? "BanG Dream! Girls Band Party!" : "BanG Dream! Our Notes";
          lines.push(sonolusMetadataLine("#SOURCE", source));
          projected.body.description = lines.join("\n");
          if (communityEnabled && catalogProvider) {
            const target = sonolusSongDiscussion(await catalogProvider.load(), itemPath[1]!, itemPath[2]!, isBestdoriCatalog);
            if (target) projected.body.hasCommunity = !!(await publicEntityDiscussion(env, target));
          }
        }
      }
      if (
        assetUrl.pathname === "/sonolus/info" &&
        projected.kind === "document" &&
        Array.isArray(projected.body.buttons)
      ) {
        if (env.DB) projected.body.buttons.push({ type: "authentication" });
        projected.body.buttons.splice(2, 0, {
          type: "level",
          title: encodeSonolusLocalizedText(
            {
              en: "Community Charts",
              ja: "コミュニティ譜面",
              ko: "커뮤니티 채보",
              "zh-CN": "社区谱面",
              "zh-TW": "社群譜面",
            },
            "en",
          ),
          infoType: "community",
        });
      }
      if (sonolusView?.override && projected.kind === "document") projected.body = sonolusContentLinks(projected.body, origin) as typeof projected.body;
      const produce = async (): Promise<Response> => {
        const headers = new Headers({
          ...(projected.kind === "document" ? SONOLUS_JSON_HEADERS : SONOLUS_REPOSITORY_HEADERS),
          "Cache-Control": projected.cacheControl,
          "Content-Type": projected.contentType,
        });
        if (projected.kind === "data" && projected.etag) headers.set("ETag", projected.etag);
        return new Response(
          request.method === "HEAD"
            ? null
            : projected.kind === "document"
              ? JSON.stringify(
                  localizeSonolusDocument(
                    projected.body,
                    assetUrl.searchParams.get("localization"),
                    OUR_NOTES_SONOLUS_ITEM_LABELS,
                  ),
                )
              : projected.body,
          { status: projected.status, headers },
        );
      };
      const projectedKey = projected.kind === "data" && sonolusView ? releaseCacheRequest(request, baseRevision) : cacheRequest;
      const response = projected.cacheControl === "no-store" || projected.status >= 400
        ? await produce()
        : await edgeCached(projectedKey, ctx, API_CACHE_TTL, produce, projected.cacheControl);
      return sonolusView ? privateContentResponse(response, projected.kind === "data" ? 21600 : 0) : response;
    }
  } catch (error) {
    console.warn("Unable to project the Sonolus chart catalog", error);
    if (isCatalogRoute || sonolusView) {
      return new Response(request.method === "HEAD" ? null : JSON.stringify({ message: "Service unavailable" }), {
        status: 503,
        headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "no-store" },
      });
    }
  }
  if (isCatalogRoute || assetUrl.pathname === "/sonolus/info") {
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ message: "Not found" }), {
      status: 404,
      headers: { ...SONOLUS_JSON_HEADERS, "Cache-Control": "no-store" },
    });
  }
  if (assetUrl.pathname.endsWith("/list")) {
    const page = Math.max(0, Number.parseInt(assetUrl.searchParams.get("page") || "0", 10) || 0);
    assetUrl.pathname = `${assetUrl.pathname}/page-${page}`;
  }
  const localization = assetUrl.searchParams.get("localization");
  assetUrl.search = "";
  const relative = cleanRelativePath(assetUrl.pathname.slice(1));
  if (!relative?.startsWith("sonolus/")) {
    return new Response(JSON.stringify({ message: "Not found" }), { status: 404, headers: SONOLUS_JSON_HEADERS });
  }
  const repository = relative.startsWith("sonolus/repository/");
  const staticDocument = !repository && !relative.startsWith("sonolus/licenses/");
  const contentType = repository ? "application/octet-stream" : "application/json; charset=utf-8";
  const bytesKey = repositoryHash
    ? new Request(`https://release-bytes.haneoka.internal/sonolus-v1/${repositoryHash}`, request)
    : releaseCacheRequest(request, baseRevision);
  const response = await edgeCached(bytesKey, ctx, MEDIA_CACHE_TTL, async () => {
    const sourceRequest = staticDocument ? sonolusDocumentSourceRequest(request) : request;
    const source =
      (await serveGlobalSonolusObject(env, sourceRequest, relative, contentType)) ||
      (canonicalRelease && await serveReleaseObject(env, sourceRequest, canonicalRelease, `runtime/${relative}`, contentType)) ||
      new Response(JSON.stringify({ message: "Not found" }), { status: 404, headers: SONOLUS_JSON_HEADERS });
    return staticDocument ? localizeStaticSonolusDocument(request, source, localization, fallbackThumbnail) : source;
  });
  if (response.status === 404) return response;
  const headers = new Headers(response.headers);
  const extra = repository ? SONOLUS_REPOSITORY_HEADERS : SONOLUS_JSON_HEADERS;
  for (const [key, value] of Object.entries(extra)) if (key !== "Content-Type") headers.set(key, value);
  const outgoing = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  return sonolusView && !repositoryPublic ? privateContentResponse(outgoing, repository ? 21600 : 0) : outgoing;
}

function redirectToHttps(url: URL): Response {
  const target = new URL(url);
  target.protocol = "https:";
  target.port = "";
  return new Response(null, {
    status: 308,
    headers: { "Cache-Control": "public, max-age=86400", Location: target.toString() },
  });
}

async function serveStaticAsset(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const response = env.ASSETS ? await env.ASSETS.fetch(request) : new Response("not found", { status: 404 });
  if (url.pathname.startsWith("/embed/")) {
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    headers.set("Access-Control-Expose-Headers", "Content-Encoding, ETag, Accept-Ranges, Content-Range");
    headers.delete("Access-Control-Allow-Credentials");
    if (response.ok || response.status === 304) {
      const types: Readonly<Record<string, string>> = {
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".map": "application/json; charset=utf-8",
        ".glsl": "text/plain; charset=utf-8",
        ".woff2": "font/woff2",
        ".woff": "font/woff",
        ".ttf": "font/ttf",
        ".otf": "font/otf",
        ".wasm": "application/wasm",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
      };
      const type = types[extension(url.pathname)];
      if (type) headers.set("Content-Type", type);
    }
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  if (!env.ASSETS || response.status !== 404) return response;
  // SPA sub-routes of the tools are served through their entry page. The
  // entry lives under a locale prefix and so do the addresses that reach this
  // fallback (unprefixed ones were redirected earlier), so match the segment
  // anywhere in the path — not only at the root.
  const preferredLocale = (() => {
    const [first = "", second = ""] = url.pathname.replace(/^\/+/, "").split("/");
    const locale = /^(ja|en|zh-TW|zh-CN|ko)$/u;
    return locale.test(first) ? first : locale.test(second) ? second : null;
  })();
  const locales = ["ja", "en", "zh-TW", "zh-CN", "ko"];
  // Ask for the entry's directory, not its /index.html: the asset layer
  // answers an exact /index.html request with a pretty-URL redirect, which
  // would send the visitor to the entry page instead of the SPA route. A
  // redirect that still slips through is followed once, defensively.
  const tryEntry = async (entryDirectory: string): Promise<Response | null> => {
    const order = preferredLocale ? [preferredLocale, ...locales.filter((l) => l !== preferredLocale)] : locales;
    for (const locale of order) {
      const candidate = new URL(`/${locale}${entryDirectory}`, url);
      const hit = await env.ASSETS.fetch(new Request(candidate, request));
      if (hit.status === 404) continue;
      if (hit.status >= 300 && hit.status < 400) {
        const location = hit.headers.get("Location");
        const resolved = location ? new URL(location, candidate) : null;
        const direct =
          resolved && resolved.origin === url.origin ? await env.ASSETS.fetch(new Request(resolved, request)) : null;
        if (direct && direct.status !== 404 && direct.status < 300) return direct;
        continue;
      }
      return hit;
    }
    return null;
  };
  if (url.pathname.includes("/catalog/assets/")) {
    const entry = await tryEntry("/catalog/assets/");
    if (entry) return entry;
  }
  if (url.pathname.includes("/community/")) {
    if (/^\/(?:ja|en|zh-TW|zh-CN|ko)\/community\/forums(?:\/[^/]+)?\/?$/u.test(url.pathname)) {
      const forums = await tryEntry("/community/forums/");
      if (forums) {
        if (!isCommunityForumDetailPath(url.pathname)) return forums;
        const headers = new Headers(forums.headers);
        headers.delete("Content-Length");
        headers.delete("Content-Encoding");
        headers.delete("ETag");
        const body = request.method === "HEAD" ? null : restoreCommunityForumDetailShell(await forums.text());
        return new Response(body, { status: forums.status, statusText: forums.statusText, headers });
      }
    }
    const entry = await tryEntry("/community/feeds/");
    if (entry) return entry;
  }
  if (/^\/(?:ja|en|zh-TW|zh-CN|ko)\/admin\/forums(?:\/[^/]+)?\/?$/u.test(url.pathname)) {
    const forums = await tryEntry("/admin/forums/");
    if (forums) return forums;
  }
  return (await notFoundDocument(request, env, preferredLocale)) ?? response;
}

/** The reader's-language not-found page for a document navigation that matched nothing. */
async function notFoundDocument(request: Request, env: Env, locale: string | null): Promise<Response | null> {
  const url = new URL(request.url);
  if ((request.method !== "GET" && request.method !== "HEAD") || !env.ASSETS) return null;
  if (url.pathname.split("/").pop()?.includes(".") || !request.headers.get("Accept")?.includes("text/html")) return null;
  const page = await env.ASSETS.fetch(new Request(new URL(`/${locale ?? "en"}/404/`, url), request));
  if (!page.ok) return null;
  const headers = new Headers(page.headers);
  headers.set("Cache-Control", "no-store");
  headers.delete("ETag");
  return new Response(request.method === "HEAD" ? null : page.body, { status: 404, headers });
}

async function documentEntityAvailability(
  env: Env,
  route: ResourceRoute & { id: string },
): Promise<DocumentEntityAvailability | null> {
  const resourceName = DOCUMENT_RESOURCE_NAMES[route.kind];
  if (!resourceName) return null;
  const server = await activeResourceServer(env, route.server);
  if (!server) return null;
  const release = await currentRelease(env, server);
  if (!release) return null;
  const manifest = await catalogStorageManifest(env, release);
  const storage = manifest?.resources[resourceName];
  if (!storage?.entities) return null;
  const shard = await readCatalogShard(env, release, storage.entities, route.id);
  const value = ownJsonValue(shard, route.id);
  if (!isJsonObject(value)) return null;
  const availability: DocumentEntityAvailability = { entity: value };
  if (route.kind === "stories") {
    const storyMode = storyModeForEntity(value);
    if (storyMode) availability.storyMode = storyMode;
  }
  return availability;
}

function resourceDetailShell(request: Request, shell: Response, route: ResourceRoute & { id: string }): Response {
  const headers = new Headers(shell.headers);
  for (const key of ["Content-Length", "Content-Encoding", "ETag"]) headers.delete(key);
  const workspace = {
    element(element: Element) {
      element.removeAttribute("data-prerendered");
      element.removeAttribute("data-page-data");
      element.setAttribute("entity-id", route.id);
      if (element.tagName === "catalog-screen") {
        const config = parseHtmlJson(element.getAttribute("config") || "{}");
        element.setAttribute(
          "config",
          JSON.stringify({
            ...config,
            server: route.server,
            entityKind: route.kind,
            entityId: route.id,
            entityContext: true,
            chartPage: route.view === "chart",
          }),
        );
      }
      element.setInnerContent("");
    },
  };
  return new HTMLRewriter()
    .on(
      "catalog-screen, story-workspace, help-workspace, live2d-workspace, spine-workspace, mission-workspace, tgw-card-workspace",
      workspace,
    )
    .on('script[type="application/json"]', {
      element(element) {
        if (element.getAttribute("id") !== "haneoka-i18n-seed") element.remove();
      },
    })
    .on('link[rel="canonical"]', {
      element(element) {
        element.setAttribute("href", siteOrigin(new URL(request.url)) + new URL(request.url).pathname);
      },
    })
    .transform(new Response(shell.body, { status: 200, headers }));
}

/**
 * A server can have a valid entity after the static detail matrix was built.
 * Serve the bounded server-first collection shell in that case, but only
 * after the immutable release index proves that the requested entity exists.
 */
async function serveCanonicalResourceDocument(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  publicationId: string | null,
  pageReady = false,
): Promise<Response | null> {
  const requestedUrl = new URL(request.url);
  const announcement = announcementDocumentRequest(requestedUrl.pathname);
  if (announcement && (request.method === "GET" || request.method === "HEAD")) {
    const direct = await env.ASSETS.fetch(request);
    if (direct.status !== 404) return direct;
    const shellUrl = new URL(requestedUrl);
    shellUrl.pathname = announcement.shellPath;
    const shell = await env.ASSETS.fetch(new Request(shellUrl, { method: "GET", headers: request.headers }));
    if (!shell.ok) return new Response("Not found", { status: 404 });
    const body = rewriteAnnouncementDocument(await shell.text(), announcement.id);
    const headers = new Headers(shell.headers);
    headers.delete("Content-Encoding");
    headers.delete("ETag");
    headers.set("Content-Length", String(new TextEncoder().encode(body).byteLength));
    return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
  }
  const segments = requestedUrl.pathname.split("/").filter(Boolean);
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    isServerFirstDocumentPath(requestedUrl.pathname) &&
    segments[2] === "assets" &&
    segments.length > 3
  ) {
    requestedUrl.pathname = `/${segments[0]}/${segments[1]}/assets/`;
    return env.ASSETS.fetch(new Request(requestedUrl, request));
  }
  const sourceId = requestedUrl.pathname.split("/")[1] || "";
  const allowedSource = await activeResourceServer(env, sourceId);
  const route = allowedSource ? parseResourceRoute(requestedUrl.pathname, [sourceId]) : undefined;
  if (!route || (request.method !== "GET" && request.method !== "HEAD")) return null;

  if (!route.id) {
    const collection = await env.ASSETS.fetch(request);
    return collection.status === 404 ? new Response("Not found", { status: 404 }) : collection;
  }

  // Story sections use a fourth path segment for the collection mode. Keep
  // that namespace separate from numeric/entity story IDs.
  if (route.kind === "stories" && STORY_MODES.has(route.id)) {
    return env.ASSETS.fetch(request);
  }

  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;
  if (route.view === "mv") return direct;

  const availability: DocumentEntityAvailability | null = pageReady
    ? { entity: {} }
    : await documentEntityAvailability(env, route as ResourceRoute & { id: string });
  if (!availability) return new Response("Not found", { status: 404 });

  const url = new URL(request.url);
  const shellServer = route.server;
  url.pathname =
    route.kind === "stories" && availability.storyMode
      ? storyCollectionPath({ server: shellServer, locale: route.locale, mode: availability.storyMode })
      : resourcePath({ server: shellServer, locale: route.locale, kind: route.kind });
  const shellRequest = new Request(url, request);
  const lookup = staticDocumentLookupPath(url.pathname);
  const document = lookup ? await serveStaticDocument(shellRequest, env, ctx, lookup, publicationId) : null;
  const shell = document || (await env.ASSETS.fetch(shellRequest));
  if (pageReady && shell.ok)
    return resourceDetailShell(request, shell, route as ResourceRoute & { id: string });
  return shell.status === 404 ? new Response("Not found", { status: 404 }) : shell;
}

/**
 * Locale-prefixed paths are the canonical, built pages. Anything else that
 * still reaches the worker is a legacy unprefixed page address: send the
 * visitor to their language's copy — cookie first (the site persists the
 * detected locale there), then Accept-Language, then English.
 */
function negotiateLocale(request: Request): "ja" | "en" | "zh-TW" | "zh-CN" | "ko" {
  return negotiateRequestLocale(request.headers.get("cookie") || "", request.headers.get("accept-language") || "");
}

function preferredInterfaceLanguage(request: Request) {
  const value = /(?:^|;\s*)haneoka\.locale=([a-z]{2})(?:;|$)/u.exec(request.headers.get("cookie") || "")?.[1];
  return value ? interfaceLanguageFromPath(`/${value}/`) : undefined;
}


const WORKER_FIRST_PREFIXES = [
  "/tools/stamp-maker/assets/gbp/",
  "/stamp-maker-fonts/",
  "/embed/",
  "/api/",
  "/artifacts/",
  "/assets/",
  "/catalog/assets/",
  "/game-client/",
  "/objects/",
  "/runtime/",
  "/sonolus/",
  "/provider-static/",
  "/static-views/",
  "/asset-static/",
  "/playlist-static/",
];

async function serveGbpStamp(path: string, request: Request, env: Env, ctx: ExecutionContext) {
  const root = "gbp-stamp-maker/v1";
  const legacy = /^\/api\/v1\/garupa\/bestdori\/(jp|en|tw|cn|kr)\/raw\/assets\/\1\/stamp\/01_rip\/(stamp_[A-Za-z0-9_]+)\.png$/u.exec(path);
  if (legacy) {
    const catalog = await readR2Json(env, `${root}/catalog.json`, 300) as GbpCatalog | null;
    const region = legacy[1] as GbpRegion;
    const hash = catalog?.rows[legacy[2]!]?.originals[region];
    if (!hash) return new Response("Not found", { status: 404 });
    return new Response(null, {
      status: 302,
      headers: { ...CORS, Location: gbpAsset(hash), "Cache-Control": "public, max-age=300" },
    });
  }
  const file = /^\/tools\/stamp-maker\/assets\/gbp\/(catalog\.json|[a-f0-9]{64}\.png)$/u.exec(path)?.[1];
  if (!file) return null;
  const catalog = file === "catalog.json";
  const key = `${root}/${catalog ? file : "objects/" + file}`;
  const ttl = catalog ? 300 : 31536000;
  const cacheControl = catalog ? "public, max-age=300" : "public, max-age=31536000, immutable";
  return edgeCached(request, ctx, ttl, async () => {
    const response = await serveR2Object(env, request, key, catalog ? "application/json" : "image/png", { cacheControl });
    return response ?? new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }, cacheControl);
}

async function handleRequest(request: Request, env: Env, ctx: ExecutionContext, interfaceLocale?: InterfaceLanguageId): Promise<Response> {
  const canonicalUrl = new URL(request.url);
  let decodedPath: string;
  try { decodedPath = decodeURIComponent(canonicalUrl.pathname); }
  catch { return errorResponse(request, 400, "invalid_path", "Path encoding is invalid"); }
  if (/[\u0000-\u001f\u007f]/u.test(decodedPath))
    return errorResponse(request, 400, "invalid_path", "Path contains a control character");
  const currentPath = canonicalUrl.pathname;
  canonicalUrl.pathname = decodedPath.replace(/\\/gu, "/").replace(/\/{2,}/gu, "/")
    .split("/").map((part) => encodeURIComponent(part)).join("/");
  if (canonicalUrl.pathname !== currentPath) {
    const readOnly = request.method === "GET" || request.method === "HEAD";
    return new Response(null, {
      status: readOnly ? 308 : 307,
      headers: { Location: canonicalUrl.pathname + canonicalUrl.search, "Cache-Control": readOnly ? "public, max-age=86400" : "no-store" },
    });
  }
  if (isRemovedCatalogPagePath(canonicalUrl.pathname) || isPlayerProfilePagePath(canonicalUrl.pathname))
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (rejectedResourceClient(request)) return new Response("Forbidden", { status: 403, headers: { "Cache-Control": "no-store", Vary: "User-Agent" } });
  const communityUrl = new URL(request.url);
  const accountLink = await handleSonolusAccountLink(request, env);
  if (accountLink) return accountLink;
  if (!communityPagesEnabled(communityUrl.hostname, env.COMMUNITY_HIDDEN_HOSTS)
    && (isCommunityPagePath(communityUrl.pathname) || isCommunityCommentRequest(communityUrl)))
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const restricted = restrictedResourceRequest(request);
  if (restricted)
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (request.method === "GET" || request.method === "HEAD") {
    if (canonicalUrl.pathname.startsWith("/release-static/")) {
      const key = `${PRIORITY_ROOT}/assets${canonicalUrl.pathname}`;
      return edgeCached(request, ctx, IMMUTABLE_R2_TTL, async () => {
        const asset = await env.ASSET_BUCKET.get(key);
        if (!asset) return new Response("Not found", { status: 404 });
        return new Response(asset.body, { headers: {
          "Content-Type": asset.httpMetadata?.contentType || "application/octet-stream",
          "X-Content-Type-Options": "nosniff", ETag: asset.httpEtag,
          "Cache-Control": "public, max-age=31536000, immutable",
        } });
      }, "public, max-age=31536000, immutable");
    }
    const stamp = await serveGbpStamp(canonicalUrl.pathname, request, env, ctx);
    if (stamp) return stamp;
    const cleanedDocument = stripDocumentVersion(canonicalUrl);
    let savedServer: ReturnType<typeof releaseServerFromCookie>;
    let preferredInterface: ReturnType<typeof preferredInterfaceLanguage>;
    const prefix = documentPrefixRedirectTarget(canonicalUrl.pathname, canonicalUrl.search, () => {
      preferredInterface = preferredInterfaceLanguage(request);
      return preferredInterface ? "en" : negotiateLocale(request);
    }, () => savedServer = releaseServerFromCookie(request.headers.get("cookie") || ""));
    if (prefix && !sonolusShareRedirectTarget(canonicalUrl.pathname, canonicalUrl.search, new URL(siteOrigin(canonicalUrl)).host)) {
      const language = interfaceLocale ?? preferredInterface?.value;
      if (language) prefix.href = interfacePath(prefix.href, language);
      return documentPrefixResponse(prefix, savedServer, request.method === "GET" && request.headers.get("accept")?.includes("text/html") === true);
    }
    if (cleanedDocument)
      return new Response(null, { status: 308, headers: { Location: canonicalUrl.pathname + canonicalUrl.search, "Cache-Control": "private, max-age=86400" } });
    if (canonicalUrl.pathname.endsWith(".md") && parseResourceRoute(canonicalUrl.pathname.slice(0, -3))) {
      const markdown = await serveMarkdownEntity(request, canonicalUrl, env.ASSETS);
      return markdown ?? env.ASSETS.fetch(request);
    }
  }
  const latestAlias = /^\/api\/v1\/([^/]+)(?:\/(.*))?$/u.exec(communityUrl.pathname);
  if (latestAlias && visibilityType(latestAlias[1]!) && !(["live2d", "spine"].includes(latestAlias[1]!) && communityUrl.pathname.endsWith("/image.png")) && ["GET", "HEAD"].includes(request.method)) {
    const server = communityUrl.searchParams.get("server") || "intl";
    if (server === "jp" || server === "intl") {
      const target = new URL(communityUrl);
      target.pathname = `/api/v1/servers/${server}/${latestAlias[1]}${latestAlias[2] ? `/${latestAlias[2]}` : ""}`;
      target.searchParams.delete("server");
      return new Response(null, { status: 307, headers: { Location: target.pathname + target.search, "Cache-Control": "no-store" } });
    }
  }
  let response = await contentResourceBoundary(request, env, ctx,
    (server, release, path) => resourceContentIndex(env, ctx, server, release, path),
    (source) => handleScopedRequest(source, env, ctx, Boolean(interfaceLocale)));
  const url = new URL(request.url);
  const origin = siteOrigin(url);
  const chartDocument = parseCommunityChartDocument(url.pathname);
  const storyDocument = parseCommunityStoryDocument(url.pathname);
  const providerDocument = providerEntityFromUrl(url);
  if ((chartDocument || storyDocument || providerDocument?.view) && response.status === 200 && response.headers.get("Content-Type")?.includes("text/html")) {
    const path = (locale: string) => providerDocument?.view
      ? providerEntityRoute({ ...providerDocument, locale: locale as typeof providerDocument.locale })
      : storyDocument ? communityStoryDocumentPath(storyDocument, locale) : chartDocument!.player
      ? communityChartPlayerPath("", locale, chartDocument!.id)
      : communityChartPath("", locale, chartDocument!.id);
    const canonical = `${origin}${path((storyDocument ?? chartDocument ?? providerDocument)!.locale)}`;
    let structuredData = "";
    response = new HTMLRewriter()
      .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", canonical); } })
      .on('meta[property="og:url"]', { element(element) { element.setAttribute("content", canonical); } })
      .on('link[rel="alternate"][hreflang]', { element(element) {
        const tag = element.getAttribute("hreflang");
        const locale = tag === "x-default" ? "en" : tag === "ja-JP" ? "ja" : tag;
        if (locale && SERVER_FIRST_LOCALES.has(locale)) element.setAttribute("href", `${origin}${path(locale)}`);
      } })
      .on('script[type="application/ld+json"]', { text(text) {
        structuredData += text.text;
        text.replace(text.lastInTextNode ? rewriteCommunityStructuredData(structuredData, canonical) : "", { html: true });
        if (text.lastInTextNode) structuredData = "";
      } })
      .transform(response);
  }
  // Community shells describe the item a guest would see.
  const shell = response;
  response = await describeCommunityDocument(request, response, env, (path, viewer) => {
    const headers = new Headers({ accept: "application/json" });
    if (viewer) for (const name of ["cookie", "authorization"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    return handleRequest(new Request(new URL(path, url.origin), { headers }), env, ctx);
  }, async (locale) => (await notFoundDocument(request, env, locale))
    ?? new Response(request.method === "HEAD" ? null : "Not found", { status: 404, headers: { "Cache-Control": "no-store" } }),
  ).catch(() => shell);
  if (isSiteHostname(url.hostname) && response.body && response.headers.get("Content-Type")?.includes("text/html")) {
    let structuredData = "";
    const rewriter = new HTMLRewriter().on('script[type="application/ld+json"]', { text(text) {
      structuredData += text.text;
      if (text.lastInTextNode) {
        text.replace(structuredDataForOrigin(structuredData, origin), { html: true });
        structuredData = "";
      } else text.remove();
    } });
    if (origin !== CANONICAL_ORIGIN) {
      const metadata: HTMLRewriterElementContentHandlers = { element(element) {
        const attribute = element.tagName === "link" ? "href" : "content";
        element.setAttribute(attribute, siteAssetUrl(element.getAttribute(attribute)!, origin));
      } };
      const media: HTMLRewriterElementContentHandlers = { element(element) {
        element.setAttribute("src", siteLink(element.getAttribute("src")!, origin));
      } };
      let hostnameWritten = false;
      rewriter
        .on('link[rel="canonical"][href], link[rel="alternate"][hreflang][href], meta[property="og:url"][content]', metadata)
        .on("a[href]", { element(element) {
          element.setAttribute("href", siteLink(element.getAttribute("href")!, origin));
        } })
        .on("img[src]", media)
        .on("audio[src]", media)
        .on("video[src]", media)
        .on("video[poster]", { element(element) {
          element.setAttribute("poster", siteLink(element.getAttribute("poster")!, origin));
        } })
        .on("source[src]", media)
        .on(".sonolus-hub__server", {
          element() { hostnameWritten = false; },
          text(text) { text.replace(hostnameWritten ? "" : url.hostname); hostnameWritten = true; },
        });
    }
    response = rewriter.transform(response);
  }
  return response;
}

function structuredDataForOrigin(body: string, origin: string): string {
  let changed = false;
  try {
    const value = JSON.parse(body, (key, item) => {
      if (typeof item !== "string" || !/^(?:@id|item|url|(?:content|embed|thumbnail)Url|image|logo)$/u.test(key))
        return item;
      if (!item.startsWith("/") && !/^https:\/\/haneoka\.(?:org|com)(?:\/|$)/u.test(item)) return item;
      const target = siteAssetUrl(item, origin);
      if (target !== item) changed = true;
      return target;
    });
    return changed ? JSON.stringify(value).replaceAll("<", "\\u003c") : body;
  } catch {
    return body;
  }
}

async function handleScopedRequest(request: Request, env: Env, ctx: ExecutionContext, preferAssets = false): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api/v1/story-dialogue/expand" && request.method === "POST")
    return expandStoryDialogueQuery(request, env);
  const officialHost = /^\/api\/internal\/official-host\/(.+)$/u.exec(url.pathname);
  if (officialHost) {
    const path = officialHost[1]!;
    return handleOfficialHost(request, env, path);
  }
  const officialStatus = /^\/api\/v2\/game\/records\/(jp|tw|en|kr)\/status$/u.exec(url.pathname);
  if (officialStatus && (request.method === "GET" || request.method === "HEAD")) {
    const region = officialStatus[1] as "jp" | "tw" | "en" | "kr";
    const status = await officialRankingStatus(env, region, await collectorFor(env, region)!.status(region));
    return new Response(request.method === "HEAD" ? null : JSON.stringify(status), { headers: {
      "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*",
    } });
  }
  const legacyChart = legacyCommunityStoryRedirectTarget(url.pathname, url.search) ?? legacyCommunityChartRedirectTarget(url.pathname, url.search);
  if (legacyChart && (request.method === "GET" || request.method === "HEAD"))
    return new Response(null, { status: 308, headers: { Location: legacyChart, "Cache-Control": "public, max-age=86400" } });
  const rendition = renditionTarget(url.pathname);
  if (rendition && (request.method === "GET" || request.method === "HEAD")) {
    const originalUrl = new URL(rendition.path, url);
    if (rendition.digest) {
      return handleImageRendition(request, env, ctx, rendition.width, {
        digest: rendition.digest.toLowerCase(), public: true, immutable: true,
        load: (method) => env.ASSETS.fetch(new Request(originalUrl, { method })),
      });
    }
    for (const release of url.searchParams.getAll("release")) originalUrl.searchParams.append("release", release);
    const originalRequest = new Request(originalUrl, request);
    const response = await handleReleaseMedia(env, ctx, originalRequest, rendition.path, async (entry, release, path) => {
      const access = await renditionMediaAccess(originalRequest, env, path, () =>
        resourceContentIndex(env, ctx, release.server, release.releaseId, path));
      if (!access) return new Response(null, { status: 307, headers: {
        Location: originalUrl.pathname + originalUrl.search,
        "Cache-Control": "private, no-store",
      } });
      if (!access.allowed) return new Response("not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
      return handleImageRendition(request, env, ctx, rendition.width, {
        digest: entry.key.slice(-64), bytes: entry.bytes, mediaType: entry.mediaType,
        public: access.public, immutable: originalUrl.searchParams.get("release") === release.releaseId,
        load: (method) => serveR2Object(env, new Request(originalUrl, { method }), entry.key, entry.mediaType, { expectedBytes: entry.bytes }),
      });
    });
    if (response) return response;
  }
  const resourceImage = await handleResourceImage(request, env);
  if (resourceImage) return resourceImage;
  if ((request.method === "GET" || request.method === "HEAD") && /^\/(?:assets|runtime|objects)\//u.test(url.pathname)) {
    if (isSiteHostname(url.hostname) && url.protocol !== "https:") return redirectToHttps(url);
    const media = await handleReleaseMedia(env, ctx, request, url.pathname);
    if (media) return media;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const documentSource =
    SERVER_FIRST_LOCALES.has(segments[1] || "") && segments[0] && !isPublicResourceServer(segments[0])
      ? await activeResourceServer(env, segments[0])
      : null;
  const documentSources = documentSource ? [documentSource.slug] : undefined;
  // Sonolus "Share" links address `/{type}/{name}` on the server address.
  const sonolusShareTarget =
    request.method === "GET" || request.method === "HEAD"
      ? sonolusShareRedirectTarget(url.pathname, url.search, new URL(siteOrigin(url)).host)
      : undefined;
  if (sonolusShareTarget) {
    return new Response(null, {
      status: 302,
      headers: { Location: sonolusShareTarget, "Cache-Control": "public, max-age=3600" },
    });
  }
  const stampFonts = await handleStampFontsRequest(request, env, ctx);
  if (stampFonts) return stampFonts;
  if (isReleaseServer(segments[0], documentSources) && (request.method === "GET" || request.method === "HEAD")) {
    if (segments.length === 1) {
      url.pathname = `/${segments[0]}/${preferredInterfaceLanguage(request)?.value ?? negotiateLocale(request)}/`;
      return new Response(null, {
        status: 302,
        headers: { Location: url.toString(), "Cache-Control": "no-store", Vary: "Cookie, Accept-Language" },
      });
    }
    if (!SERVER_FIRST_LOCALES.has(segments[1] || "")) return new Response("Not found", { status: 404 });
    if (segments.length === 2 && !url.pathname.endsWith("/")) {
      url.pathname += "/";
      return new Response(null, { status: 308, headers: { Location: url.toString() } });
    }
  }
  const legacyEntityTarget =
    legacyProviderRedirectTarget(url.pathname, url.search) ??
    legacyPlaylistRedirectTarget(url.pathname, url.search) ??
    legacyStaticViewRedirectTarget(url.pathname, url.search) ??
    legacyAssetRedirectTarget(url.pathname, url.search) ??
    legacyEditorRedirectTarget(url.pathname, url.search) ??
    legacyEntityRedirectTarget(url.pathname, url.search) ??
    legacyCollectionRedirectTarget(url.pathname, url.search) ??
    legacyHomeRedirectTarget(url.pathname, url.search);
  if (legacyEntityTarget && (request.method === "GET" || request.method === "HEAD")) {
    return new Response(null, {
      status: 308,
      headers: { Location: legacyEntityTarget, "Cache-Control": "public, max-age=86400" },
    });
  }
  const hasLocalePrefix = /^\/(?:ja|en|zh-TW|zh-CN|ko)(?:\/|$)/u.test(url.pathname);
  const serverFirstDocument = isServerFirstDocumentPath(url.pathname, documentSources);
  const lastSegment = url.pathname.split("/").pop() || "";
  // The asset explorer's SPA sub-routes are the one worker-first prefix whose
  // unprefixed document addresses still negotiate: no unprefixed page is
  // built, and the shell fallback's fixed locale order cannot honour the
  // visitor's language (nor stay cache-consistent if it tried).
  const assetExplorerRoute = /^\/catalog\/assets(?:\/|$)/u.test(url.pathname);
  if (
    !hasLocalePrefix &&
    !serverFirstDocument &&
    url.pathname !== "/404" &&
    (request.method === "GET" || request.method === "HEAD") &&
    !lastSegment.includes(".") &&
    (!WORKER_FIRST_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) || assetExplorerRoute)
  ) {
    const target = new URL(url);
    if (url.pathname === "/") {
      const server = url.searchParams.get("server");
      target.pathname = `/${isReleaseServer(server) ? server : "intl"}/${preferredInterfaceLanguage(request)?.value ?? negotiateLocale(request)}/`;
      target.searchParams.delete("server");
    } else target.pathname = `/${preferredInterfaceLanguage(request)?.value ?? negotiateLocale(request)}${url.pathname.replace(/\/+$/, "")}/`;
    return new Response(null, {
      status: 302,
      headers: { Location: target.toString(), "Cache-Control": "no-store", Vary: "Cookie, Accept-Language" },
    });
  }
  if (isSiteHostname(url.hostname) && url.protocol !== "https:") return redirectToHttps(url);
  const dynamicHost = isSiteHostname(url.hostname) || isLocalHostname(url.hostname);
  if (dynamicHost) {
    if (["/sitemap-gameplay.xml", "/api/v1/gameplay/search"].includes(url.pathname) &&
        ["GET", "HEAD"].includes(request.method))
      return edgeCached(request, ctx, 30, () => discoverGameplay(request, env, ctx), "public, max-age=30");
    const communitySitemap = await serveCommunitySitemap(request, env, siteOrigin(url));
    if (communitySitemap) return communitySitemap;
    const discovery = await serveSiteDiscovery(request, env);
    if (discovery) return discovery;
    const registration = await handleAccountRegistrationRequest(request, env);
    if (registration) return registration;
    const auth = await handleAuthRequest(request, env);
    if (auth) return auth;
    const contentVisibility = await handleContentVisibilityRequest(request, env);
    if (contentVisibility) return contentVisibility;
    const appAccount = await handleAppAccountRequest(request, env);
    if (appAccount) return appAccount;
    if (url.pathname === "/api/v1/search") {
      const server = url.searchParams.get("server");
      let visibleKeys: string[] | undefined;
      if (server === "jp" || server === "intl") {
        const [view, index] = await Promise.all([requestContentView(request, env), resourceContentIndex(env, ctx, server)]);
        if (index) visibleKeys = Object.entries(index.publications ?? {}).flatMap(([key, publication]) => {
          const colon = key.indexOf(":"), kind = visibilityType(key.slice(0, colon)), id = key.slice(colon + 1);
          return kind && contentVisible(view, kind, publication, id) ? [`${kind}:${encodeURIComponent(id)}`] : [];
        });
      }
      const search = await handleSearchRequest(request, env.DB, visibleKeys);
      if (search) return search;
    }
    const resolveCommunityEntity = createCommunityEntityResolver(
      (catalogEnv, catalogRequest) => handleCatalogApi(catalogEnv, ctx, catalogRequest, new URL(catalogRequest.url).pathname),
      async (catalogEnv, pin, target, match) => {
        const kind = visibilityType(target.entityType.startsWith("missions-") ? "missions" : target.entityType.startsWith("passes-") ? "passes" : target.entityType);
        if (!kind) return true;
        const [view, index] = await Promise.all([
          requestContentView(request, env), resourceContentIndex(catalogEnv, ctx, pin.server, pin.releaseId),
        ]);
        const id = match.routeId ?? target.originalId;
        return contentVisible(view, kind, { ...match.row, ...index?.publications?.[`${kind}:${id}`] }, id);
      },
      async (server, id, locale) => {
        const url = new URL(`/api/v1/announcements/${id}`, request.url);
        url.search = new URLSearchParams({ server, locale }).toString();
        const response = await handleAnnouncementsRequest(new Request(url), env, (slug) => activeResourceServer(env, slug));
        if (!response?.ok) return undefined;
        return response.json<JsonObject>();
      },
      async (entry) => {
        const path = providerEntityJsonPath(entry);
        const response = await serveStaticDocument(new Request(new URL(path, request.url)), env, ctx, path);
        if (response?.ok) {
          const payload = await response.json<ProviderEntityPayload>();
          if (payload.schema === "haneoka-provider-entity-v1" && payload.provider === entry.provider &&
              payload.resource === entry.resource && payload.id === entry.id && payload.section === entry.section)
            return payload.detail;
        }
        await response?.body?.cancel().catch(() => {});
        const url = new URL(`${providerCatalogBase(entry.provider, entry.locale)}/${entry.resource}/${encodeURIComponent(entry.id)}`, request.url);
        const lookup = new Request(url);
        const live = await (entry.provider === "sekai" ? handleSekaiApi(ctx, lookup, url)
          : handleGarupaBestdoriApi(ctx, lookup, url, env.BESTDORI_UPSTREAM_BASE));
        if (!live?.ok) {
          await live?.body?.cancel();
          return undefined;
        }
        const row = await live.json<JsonObject>();
        const field = entry.resource === "songs" ? "musicId" : entry.resource === "cards" ? "cardId" : "storyId";
        return String(row[field]) === entry.id ? row : undefined;
      },
    );
    const bootstrap = await handleCommunityBootstrap(
      request,
      env,
      async (readRequest) =>
        (await handleCommunityEntityRequest(readRequest, env, resolveCommunityEntity)) ??
        (await handleCommunityForumsRequest(readRequest, env)) ??
        (await handlePublicProfileRequest(readRequest, env, ctx)) ??
        (await handleCommunityRequest(readRequest, env)),
    );
    if (bootstrap) return bootstrap;
    const communityEntity = await handleCommunityEntityRequest(request, env, resolveCommunityEntity);
    if (communityEntity) return communityEntity;
    const communityForums = await handleCommunityForumsRequest(request, env);
    if (communityForums) return communityForums;
    const admin = await handleAdminRequest(request, env, ctx);
    if (admin) {
      if (admin.ok && request.method === "POST" && url.pathname.startsWith("/api/v1/admin/story-asset-reviews/"))
        ctx.waitUntil(reconcilePendingCommunityStories(env));
      return admin;
    }
    const profile = await handleProfileRequest(request, env);
    if (profile) return profile;
    const sponsorFeed = await handleSponsorFeedRequest(request, env, ctx);
    if (sponsorFeed) return sponsorFeed;
    const kofiSponsor = await handleKofiSponsorRequest(request, env);
    if (kofiSponsor) return kofiSponsor;
    const accountApiToken = await handleAccountApiTokenRequest(request, env);
    if (accountApiToken) return accountApiToken;
    const teamInventory = await handleTeamInventoryRequest(request, env);
    if (teamInventory) return teamInventory;
    const teamWorkspace = await handleTeamWorkspaceRequest(request, env);
    if (teamWorkspace) return teamWorkspace;
    const privateSaves = await handlePrivateGameSaves(request, env);
    if (privateSaves) return privateSaves;
    const toolAccounts = await handleGameToolAccounts(request, env);
    if (toolAccounts) return toolAccounts;
    const teamBox = await handleTeamBoxRequest(request, env);
    if (teamBox) return teamBox;
    const gachaHistory = await handleGachaHistoryRequest(request, env);
    if (gachaHistory) return gachaHistory;
    const screenshotRecognition = await handleScreenshotRecognitionRequest(request, env, recognitionReferenceProvider);
    if (screenshotRecognition) return screenshotRecognition;
    const publicProfile = await handlePublicProfileRequest(request, env, ctx);
    if (publicProfile) return publicProfile;
    const avatar = await handleAvatarRequest(request, env);
    if (avatar) return avatar;
    const appeal = await handleAppealRequest(request, env);
    if (appeal) return appeal;
    const upload = await handleUploadRequest(request, env);
    if (upload) return upload;
    const communityStories = await handleCommunityStoryRequest(request, env, async (source) => {
      let target: URL;
      try {
        target = new URL(source);
      } catch {
        return null;
      }
      if (target.username || target.password || target.hash) return null;
      if (
        (target.origin === url.origin || isSiteOrigin(target.origin)) &&
        /^\/(?:assets|runtime|objects)\/(?:jp|intl)\//u.test(target.pathname) &&
        target.searchParams.getAll("release").length === 1 &&
        /^r-[a-f0-9]{20}$/u.test(target.searchParams.get("release") || "") &&
        [...target.searchParams.keys()].every((key) => key === "release")
      )
        return handleScopedRequest(new Request(new URL(target.pathname + target.search, url.origin)), env, ctx);
      if (target.origin === "https://bestdori.com" && target.pathname.startsWith("/assets/"))
        return fetch(target, { redirect: "manual" });
      return null;
    });
    if (communityStories) return communityStories;
    const communityCharts = await handleCommunityChartRequest(request, env, async (ref, kind) => {
      const source = await resolveCommunityChartMedia(env, ctx, ref, kind, url.origin, request);
      return source ? handleScopedRequest(new Request(new URL(source, url.origin)), env, ctx) : null;
    });
    if (communityCharts) return communityCharts;
    const communityPlaylists = await handleCommunityPlaylistRequest(request, env);
    if (communityPlaylists) return communityPlaylists;
    const communityActivity = await handleCommunityActivityRequest(request, env);
    if (communityActivity) return communityActivity;
    const community = await handleCommunityRequest(request, env);
    if (community) return community;
  }
  const sonolusRequest = url.pathname === "/sonolus" || url.pathname.startsWith("/sonolus/");
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: sonolusRequest ? SONOLUS_JSON_HEADERS : CORS });
  if (request.method === "POST" &&
      (sonolusAuthRoute(url.pathname) || sonolusDiscussionPath.exec(url.pathname)?.[3]?.endsWith("submit"))) {
    const response = await handleSonolus(env, ctx, request, url.pathname);
    if (response) return negotiateSonolusResponse(response, request);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    const response = url.pathname.startsWith("/api/")
      ? errorResponse(request, 405, "method_not_allowed", "Method not allowed")
      : new Response("method not allowed", { status: 405, headers: CORS });
    const headers = new Headers(response.headers);
    headers.set("Allow", "GET, HEAD, OPTIONS");
    return new Response(response.body, { status: response.status, headers });
  }
  const staticPath =
    staticDocumentLookupPath(url.pathname) ||
    (/^\/provider-static\/data\/[a-f0-9]{64}\.json$/u.test(url.pathname) ? url.pathname : undefined);
  if (staticPath && !staticPath.endsWith(".html")) {
    return (await serveStaticDocument(request, env, ctx, staticPath)) || new Response("Not found", { status: 404 });
  }
  const announcements = await handleAnnouncementsRequest(request, env, (serverSlug) =>
    activeResourceServer(env, serverSlug),
  );
  if (announcements) return announcements;
  const gameClient = await handleGameClient(env, ctx, request, url);
  if (gameClient) return gameClient;
  const sonolus = await handleSonolus(env, ctx, request, url.pathname);
  if (sonolus) return negotiateSonolusResponse(sonolus, request);
  const apiDiscovery = await handleApiDiscovery(request, env.ASSETS);
  if (apiDiscovery) return apiDiscovery;
  const arenaRanking = await handleArenaRankingApi(request, ctx, url, env);
  if (arenaRanking) return arenaRanking;
  const eventPoints = await handleEventPointRankingApi(request, ctx, url, env);
  if (eventPoints) return eventPoints;
  if (/^\/api\/v2\/game\/records\/(?:jp|tw|en|kr)\/events\/[1-9][0-9]{0,18}\/(?:total|points|challenges\/[1-9][0-9]{0,18})\/timeline$/u.test(url.pathname)
    && (request.method === "GET" || request.method === "HEAD")) {
    return edgeCached(request, ctx, 30, async () =>
      (await handleOfficialRankingApi(request, url, env)) ?? new Response(null, { status: 404 }), "public, max-age=30");
  }
  const officialRecords = await handleOfficialRankingApi(request, url, env);
  if (officialRecords) return officialRecords;
  const officialPlayer = await handleOfficialPlayerApi(request, ctx, url, env);
  if (officialPlayer) return officialPlayer;
  const gameRecords = await handleGameRecordsApi(request, url, env);
  if (gameRecords) return gameRecords;
  const bestdori = await handleGarupaBestdoriApi(ctx, request, url, env.BESTDORI_UPSTREAM_BASE);
  if (bestdori) return bestdori;
  const sekai = await handleSekaiApi(ctx, request, url);
  if (sekai) return sekai;
  const garupaPlaylists = await handleGarupaPlaylistApi(env, ctx, request, url);
  if (garupaPlaylists) return garupaPlaylists;
  const releaseRegistry = await handleReleaseRegistryApi(env, ctx, request, url.pathname);
  if (releaseRegistry) return releaseRegistry;
  const releaseHistory = await handleReleaseHistory(request, env, (slug) => activeResourceServer(env, slug));
  if (releaseHistory) return releaseHistory;
  const metaReference = await handleMetaReferenceApi(env, request);
  if (metaReference) return metaReference;
  const teamBuilderData = await handleTeamBuilderDataApi(env, ctx, request);
  if (teamBuilderData) return teamBuilderData;
  const chartImage = await handleChartImageApi(env, ctx, request);
  if (chartImage) return chartImage;
  const latestCatalog = await handleLatestCatalogApi(env, ctx, request, url.pathname);
  if (latestCatalog) return latestCatalog;
  const api = await handleCatalogApi(env, ctx, request, url.pathname);
  if (api) return api;
  const artifact = await handleArtifact(env, ctx, request, url.pathname);
  if (artifact) return artifact;
  const staticViewResponse = await handlePublicStaticViewRequest(request, env, ctx, async (canonical, view) => {
    const target = new URL(canonical.url);
    const regional = /^\/(jp|intl)\//u.exec(target.pathname)?.[1];
    const indexes = await Promise.all((regional ? [regional] : ["jp", "intl"])
      .map((server) => resourceContentIndex(env, ctx, server)));
    const index = regional ? indexes[0] : undefined;
    const route = parseResourceRoute(target.pathname);
    const kind = route && visibilityType(route.kind);
    const publication = route?.id && kind ? index?.publications?.[`${kind}:${route.id}`] : undefined;
    const boundaries = indexes.flatMap((value) => {
      const next = nextContentPublication(value, view.now);
      return next === undefined ? [] : [next];
    });
    return {
      epoch: indexes.map((value) => contentCacheEpoch(value, view.now)).join(":"),
      ...(boundaries.length ? { freshUntil: Math.min(...boundaries) } : {}),
      ...(publication ? { publication } : {}),
      ...(index?.publications ? { publications: index.publications } : {}),
    };
  });
  if (staticViewResponse) return staticViewResponse;
  if (url.pathname.startsWith("/api/")) return errorResponse(request, 404, "route_not_found", "API route not found");
  const documentRequest =
    url.pathname.endsWith("/") || url.pathname.endsWith(".html") || !/\.[^/]+$/u.test(url.pathname);
  if (!documentRequest)
    return restrictedResourceRequest(request)
      ? new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } })
      : serveStaticAsset(request, env);
  // Mirror the English asset-first path for these documents. Paths protected
  // by the Worker-first routing rules still use the existing document pipeline.
  if (
    preferAssets &&
    !segments.some((segment) => /^(?:admin|auth|community|catalog|calendar|announcements|assets|chart-editor|gacha-history|player-profile|404|charts|community-stories)$/u.test(segment))
  ) {
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    void asset.body?.cancel();
  }
  const headers = new Headers(request.headers);
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  headers.delete("Range");
  headers.delete("If-Range");
  const assetRequest = new Request(request, { headers });
  const { publicationId, webBuildId } = await staticPublicationContext(request, env);
  if (request.method === "GET" || request.method === "HEAD") {
    const priority = await priorityDocument(request, env, ctx, webBuildId).catch(() => undefined);
    if (priority) return priority;
  }
  const contentView = await requestContentView(request, env);
  const rawAssetDocument = isAssetBrowserDocument(url);
  const regionalDocument = ["jp", "intl"].includes(segments[0] || "");
  const documentIndexes = await Promise.all(
    (rawAssetDocument ? [] : regionalDocument ? [segments[0]!] : ["jp", "intl"]).map((server) =>
      resourceContentIndex(env, ctx, server),
    ),
  );
  const documentIndex = regionalDocument ? documentIndexes[0] : null;
  const visibilityEpoch = documentIndexes.map((index) => contentCacheEpoch(index, contentView.now)).join(":");
  const publications = documentIndexes.flatMap((index) => {
    const at = nextContentPublication(index, contentView.now);
    return at === undefined ? [] : [at];
  });
  const freshUntil = publications.length ? Math.min(...publications) : undefined;
  const contentRoute = parseResourceRoute(url.pathname);
  const contentKind = contentRoute && visibilityType(contentRoute.kind);
  const currentPublication = contentRoute?.id && contentKind ? documentIndex?.publications?.[`${contentKind}:${contentRoute.id}`] : undefined;
  const guestKey = guestDocumentKey(request, webBuildId, publicationId, `${contentView.key}:public-${Number(anonymousDocument(request, contentView))}:${visibilityEpoch}`);
  const cached = guestKey ? await caches.default.match(guestKey) : undefined;
  const result = cached ? guestDocument(request, cached) : await renderDocument();
  if (
    (result.body || request.method === "HEAD" || result.status === 304) &&
    result.headers.get("Content-Type")?.includes("text/html") &&
    acceptsGzip(request.headers.get("Accept-Encoding")) &&
    !result.headers.has("Content-Encoding")
  ) {
    const compressed = new Headers(result.headers);
    compressed.set("Content-Encoding", "gzip");
    return new Response(result.body, { status: result.status, statusText: result.statusText, headers: compressed });
  }
  return result;

  async function renderDocument(): Promise<Response> {
    const [response] = await Promise.all([
      (async () => {
        const redirect = await staticDocumentRedirect(assetRequest, env, publicationId);
        if (redirect) return redirect;
        let pageReady = false;
        const pageRoute = parseResourceRoute(url.pathname);
        if (
          catalogPageRollout.enabledKinds.length &&
          pageRoute?.id &&
          ["jp", "intl"].includes(pageRoute.server) &&
          ["cards", "support-cards", "events", "songs"].includes(pageRoute.kind)
        ) {
          const query = new URL(`/api/v1/servers/${pageRoute.server}/release`, url);
          query.search = new URLSearchParams({
            projection: "page-data",
            contract: "catalog-page-v1",
            locale: pageRoute.locale,
            resource: pageRoute.kind,
            id: pageRoute.id,
          }).toString();
          const lookup = await handlePageData(new Request(query), catalogPageBindings(env, request));
          if (lookup?.status === 404)
            return (
              (await notFoundDocument(assetRequest, env, pageRoute.locale)) ??
              new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } })
            );
          if (lookup?.ok) pageReady = ((await lookup.json()) as { state?: string }).state === "ready";
        }
        const provider = providerEntityFromUrl(url);
        const playlist = playlistStaticDocumentFromUrl(url);
        const view = staticViewFromUrl(url);
        const corePath = staticDocumentLookupPath(view || url.pathname);
        const document =
          assetStaticDocumentFromUrl(url) ||
          playlist ||
          (provider && !provider.view ? providerEntityHtmlPath(provider) : corePath);
        const documents = document ? [document] : [];
        if ((provider || playlist) && corePath && corePath !== document) documents.push(corePath);
        for (const candidate of documents) {
          const hit = await serveStaticDocument(assetRequest, env, ctx, candidate, publicationId);
          if (hit) return hit;
        }
        if (rawAssetDocument) {
          const location = assetBrowserLocation(url);
          if (location) for (const parts of [location.path, []]) {
            const candidate = assetStaticDocumentPath(location.server, location.locale, parts);
            if (documents.includes(candidate)) continue;
            documents.push(candidate);
            const hit = await serveStaticDocument(assetRequest, env, ctx, candidate, publicationId);
            if (hit) return hit;
          }
        }
        if (provider && provider.resource !== "songs")
          return (
            (await notFoundDocument(assetRequest, env, provider.locale)) ??
            new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } })
          );
        if (view) {
          const hit = await env.ASSETS.fetch(new Request(new URL(view, url), assetRequest));
          if (hit.status !== 404) return hit;
        }
        return (
          (await serveCanonicalResourceDocument(assetRequest, env, ctx, publicationId, pageReady)) ||
          serveStaticAsset(assetRequest, env)
        );
      })(),

    ]);
    const chartEtag = response.headers.get("ETag");
    const chartPath = parseCommunityChartDocument(url.pathname) || parseCommunityStoryDocument(url.pathname);
    const page =
      chartEtag && chartPath && response.headers.get("Content-Type")?.includes("text/html")
        ? new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: new Headers(response.headers),
          })
        : response;
    if (page !== response && chartEtag)
      page.headers.set(
        "ETag",
        communityStoryDocumentEtag(communityChartDocumentEtag(chartEtag, url.pathname), url.pathname),
      );
    const rendered = await applySiteSettings(request, page, webBuildId, env, {
      epoch: visibilityEpoch,
      ...(freshUntil === undefined ? {} : { freshUntil }),
      ...(currentPublication ? { publication: currentPublication } : {}),
      ...(documentIndex?.publications ? { publications: documentIndex.publications } : {}),
    });
    if (
      !guestKey ||
      request.method !== "GET" ||
      rendered.status !== 200 ||
      !rendered.body ||
      !rendered.headers.get("Content-Type")?.includes("text/html")
    )
      return rendered;
    const [body, copy] = rendered.body.tee();
    const stored = new Headers(rendered.headers);
    stored.delete("Vary");
    stored.set("Cache-Control", `public, max-age=${GUEST_DOCUMENT_TTL}`);
    ctx.waitUntil(caches.default.put(guestKey, new Response(copy, { status: 200, headers: stored })).catch(() => undefined));
    return new Response(body, { status: rendered.status, statusText: rendered.statusText, headers: rendered.headers });
  }
}

/** Public resources are readable from any origin; credentialed CORS keeps its own origin. */
function openToEveryOrigin(response: Response): Response {
  if (response.status === 101 || response.webSocket || response.headers.has("Access-Control-Allow-Origin")) return response;
  try {
    response.headers.set("Access-Control-Allow-Origin", "*");
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
      encodeBody: headers.has("Content-Encoding") ? "manual" : "automatic",
    });
  }
}

/** Guest documents differ only by address, build, publication and spoiler preference. */
const GUEST_DOCUMENT_TTL = 600;
const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-|__Host-)?haneoka\.session_/u;
function guestDocumentKey(request: Request, webBuildId: string, publicationId: string | null, contentKey: string): Request | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const cookie = request.headers.get("Cookie") || "";
  if ((request.headers.has("Authorization") || SESSION_COOKIE.test(cookie)) && !/^\/(jp|intl)\/(ja|en|ko|zh-CN|zh-TW)\//u.test(new URL(request.url).pathname)) return null;
  const key = new URL(request.url);
  key.searchParams.set("__guest-document", `v3:${webBuildId}:${publicationId ?? ""}:${contentKey}`);
  return new Request(key, { method: "GET" });
}
function guestDocument(request: Request, cached: Response): Response {
  const headers = new Headers(cached.headers);
  headers.set("Cache-Control", "private, max-age=0, must-revalidate");
  headers.set("Vary", "Accept-Encoding, Cookie, Authorization");
  headers.delete("Age");
  headers.delete("CF-Cache-Status");
  const etag = headers.get("ETag");
  if ((etag && request.headers.get("If-None-Match") === etag) || request.method === "HEAD") {
    void cached.body?.cancel();
    return new Response(null, { status: etag && request.headers.get("If-None-Match") === etag ? 304 : 200, headers });
  }
  return new Response(cached.body, { status: 200, headers });
}

function errorDetails(error: unknown): { message: string; name: string } {
  if (error instanceof Error) return { message: error.message, name: error.name || "Error" };
  return { message: String(error), name: "UnknownError" };
}

function internalErrorResponse(request: Request, error: unknown): Response {
  const url = new URL(request.url);
  const id = requestId(request);
  const details = errorDetails(error);
  console.error(
    JSON.stringify({
      event: "worker.request.error",
      requestId: id,
      method: request.method,
      pathname: url.pathname,
      error: details,
    }),
  );
  if (url.pathname === "/sonolus" || url.pathname.startsWith("/sonolus/")) {
    return new Response(JSON.stringify({ message: "Internal server error" }), {
      status: 500,
      headers: { ...SONOLUS_JSON_HEADERS, "Sonolus-Version": sonolusClientVersion(request.headers.get("User-Agent")), Vary: "User-Agent", "Cache-Control": "no-store", "X-Request-Id": id },
    });
  }
  return errorResponse(request, 500, "internal_error", "Internal server error", id);
}

const CLEANUP_BATCH_SIZE = 250;
const CLEANUP_MAX_BATCHES = 8;
const MODERATION_RECONCILIATION_CRON = "17 * * * *";
const COMMUNITY_UPLOAD_CLEANUP_CRON = "37 */6 * * *";
const DATABASE_CLEANUP_CRON = "23 3 * * *";
const MEDIA_RECONCILIATION_CRON = "*/2 * * * *";
const SEARCH_SYNC_CRON = "41 * * * *";
const ACCOUNT_CLEANUP_CRON = "11 * * * *";

async function cleanupDatabase(env: Env): Promise<void> {
  const now = new Date();
  const rateLimitCutoff = now.getTime() - 7 * 24 * 60 * 60 * 1_000;
  const expiresAt = now.toISOString();
  for (let batch = 0; batch < CLEANUP_MAX_BATCHES; batch += 1) {
    const results = await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM rateLimit WHERE id IN (SELECT id FROM rateLimit WHERE lastRequest < ? ORDER BY lastRequest LIMIT ?)",
      ).bind(rateLimitCutoff, CLEANUP_BATCH_SIZE),
      env.DB.prepare(
        `DELETE FROM "session"
         WHERE id IN (
           SELECT expired.id
           FROM "session" AS expired
           WHERE expired.expiresAt < ?
           ORDER BY expired.expiresAt
           LIMIT ?
         )`,
      ).bind(expiresAt, CLEANUP_BATCH_SIZE),
      env.DB.prepare(
        "DELETE FROM verification WHERE id IN (SELECT id FROM verification WHERE expiresAt < ? ORDER BY expiresAt LIMIT ?)",
      ).bind(expiresAt, CLEANUP_BATCH_SIZE),
    ]);
    if (results.every((result) => Number(result.meta.changes || 0) < CLEANUP_BATCH_SIZE)) return;
  }
}

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      if (new URL(request.url).pathname.startsWith("/api/gekiso-rooms/")) return await handleGekisoRoom(request, env);
      return await withRequestWork(ctx, () =>
        withD1Session(request, env, async (routedEnv) => {
          let communityVisibility = "";
          if (edgeCacheable(request)) {
            const view = await requestContentView(request, routedEnv);
            const epochs = await Promise.all(["jp", "intl"].map(async (server) => contentCacheEpoch(await resourceContentIndex(routedEnv, ctx, server), view.now)));
            communityVisibility = `${view.key}:${epochs.join(",")}`;
          }
          const localized = interfaceDocument(request);
          const response = await cachedCommunityRead(request, ctx,
            () => handleRequest(localized?.request ?? request, routedEnv, ctx, localized?.language.value),
            communityVisibility);
          if (localized) return openToEveryOrigin(await translateInterfaceDocument(localized, response));
          if (
            request.method !== "GET" &&
            request.method !== "HEAD" &&
            request.method !== "OPTIONS" &&
            response.status < 400 &&
            (affectsAnonymousCommunity(new URL(request.url).pathname) ||
             sonolusDiscussionPath.exec(new URL(request.url).pathname)?.[3]?.endsWith("submit"))
          )
            ctx.waitUntil(markCommunityMutation(request.url));
          return openToEveryOrigin(response);
        }),
      );
    } catch (error) {
      return openToEveryOrigin(error instanceof Response ? error : internalErrorResponse(request, error));
    }
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) return;
    if (controller.cron === DATABASE_CLEANUP_CRON) {
      ctx.waitUntil((async () => {
        for (let batch = 0; batch < 3; batch++) if (!(await moveEventHistory(env))) break;
        await pruneEventHistory(env);
      })().catch((error: unknown) => {
        console.warn(JSON.stringify({ event: "event_history_move_failed", error: error instanceof Error ? error.message : "Error" }));
      }));
    }
    const scheduledTask: readonly [string, () => Promise<void>] | null =
      controller.cron === COMMUNITY_RANKING_CRON
          ? ["community_ranking", () => refreshCommunityRanking(env)]
          : controller.cron === MEDIA_RECONCILIATION_CRON
            ? [
                "community_media_reconciliation",
                async () => {
                  await reconcileCommunityMedia(env);
                  const { scheduleStoryResourceChecks } = await import("./community-story-moderation");
                  await scheduleStoryResourceChecks(env);
                  await reconcilePendingCommunityStories(env);
                },
              ]
            : controller.cron === ACCOUNT_CLEANUP_CRON
              ? ["account_cleanup", async () => { if (env.EMAIL && env.AUTH_EMAIL_FROM) await cleanupUnverifiedAccounts(env); }]
            : controller.cron === SEARCH_SYNC_CRON
              ? ["search_sync", () => syncSearchIndex(env.DB, (catalogRequest) => handleCatalogApi(env, ctx, catalogRequest, new URL(catalogRequest.url).pathname))]
            : controller.cron === MODERATION_RECONCILIATION_CRON
              ? [
                  "moderation_reconciliation",
                  async () => {
                    await reconcileModerationState(env);
                    await reconcileStoryAssets(env);
                    await reconcilePendingCommunityStories(env);
                  },
                ]
              : controller.cron === COMMUNITY_UPLOAD_CLEANUP_CRON
                ? [
                    "community_upload_cleanup",
                    async () => {
                      await cleanupCommunityStories(env);
                      await cleanupCommunityCharts(env);
                      await cleanupCommunityUploads(env);
                    },
                  ]
                : controller.cron === DATABASE_CLEANUP_CRON
                  ? ["database_cleanup", () => cleanupDatabase(env)]
                  : null;
    if (!scheduledTask) {
      console.warn(JSON.stringify({ cron: controller.cron, event: "worker.unknown_scheduled_trigger" }));
      return;
    }
    ctx.waitUntil(
      (async () => {
        const [task, run] = scheduledTask;
        try {
          await run();
        } catch (scheduledError) {
          console.error(
            JSON.stringify({
              errorName: scheduledError instanceof Error ? scheduledError.name : "ScheduledTaskError",
              event: "worker.scheduled_task_failed",
              task,
            }),
          );
        }
      })(),
    );
  },
  async queue(batch: MessageBatch, env: Env): Promise<void> {
    if (await handleCommunityMediaQueue(batch, env)) return;
    if (await handleModerationQueue(batch, env)) await reconcilePendingCommunityStories(env);
  },
};

export default worker;
