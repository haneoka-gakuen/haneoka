// L3 — GEB
// Input: 页面载荷、资源／实体选择、语言与跨服状态。
// Output: 目录筛选、排序、视图、实体详情、歌曲播放与 Box 收藏、激奏边界时机和关联评论。
// Pos: [Map](L2-2.md)；集合与实体资料的 Lit 协调枢纽。
// Effects/Dependencies: DOM、事件、HTTP／资源加载和页面状态；部分渲染被构建期 SSR 复用。
import { isSongFavoriteRef, SongFavorites } from "../lib/song-favorites";
import { songFavoriteButton } from "./ui/song-favorite";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { dateField } from "./ui/date-field";
import { normalizeSearchText } from "../lib/search-text";
import { unpublishedState } from "./ui/unpublished-state";
import { HANEOKA_CHART_ASSETS_PROJECTION } from "../../packages/api-client/src/chart-assets";
import { communityVisible } from "../lib/site-community";
import { createChartOverviewMeta } from "../lib/public-tools/chart-meta";
import { SPOILER_CONTENT_EVENT } from "../lib/spoiler-content";
import { isContentListed, isContentVisible, showUnreleasedContent } from "../lib/content-release";
import { prerenderViewKey } from "../lib/content-prerender";
import { releasedCatalog } from "../lib/cross-server/releases";
import { needsEventSongRelease, withEventSongRelease, withEventSongReleases } from "../lib/event-song-release";
import { ensureContentVisibility, visibilityPolicyKey } from "../lib/content-policy-browser";
import { withEventStoryVisibility } from "../lib/content-publication";
import { withUiMarksProjection } from "../lib/ui-marks";
import catalogPageRollout from "../../config/catalog-page-rollout.json";
import { CatalogPageRefresh } from "../lib/catalog-page-refresh";
import { validPageSelector } from "../lib/catalog-page-contract";
import { catalogLabelPath } from "../config/catalog-labels";
import { catalogSortOptions, compareCatalogSort, type CatalogSortPresentation } from "../lib/catalog-sort";
import { relativeTimeWindow, relativeTimestamp, TIME_REGIONS, type TimeRegion } from "../lib/relative-time";
import {
  CARD_SKILL_FACETS,
  cardArtwork,
  cardSkills,
  skillFacetValues,
  skillTypeKey,
  skillTypeTitle,
  songMissions,
  matchesSongMissions,
} from "../lib/catalog-filters";
import { ref } from "lit/directives/ref.js";
import { repeat } from "lit/directives/repeat.js";
import { ViewportGrid } from "./ui/viewport-grid";
import { renderCommentsState } from "./ui/comments-state";
import { cardRarityName, rarityIcon } from "./shared/rarity-icon";
import { catalogCardTile } from "./shared/card-tile";
import { announcementLink } from "./shared/announcement";
import { announcementPath, parseAnnouncementRoute } from "../lib/announcements";
import { loadCardAcquisitionSources, readCardAcquisitionCatalogue, type CardAcquisitionSource } from "../lib/card-acquisition";
import { catalogCharacterRelationship } from "./shared/catalog-relationships";
import {
  serverAvailabilityBadge,
  catalogServerMark,
  serverAvailabilityImage,
  serverAvailabilityLabel,
} from "./shared/server-availability";
import {
  OFFICIAL_CATALOG_SERVERS,
  crossServerDetail,
  crossServerDisplayRow,
  type CrossCatalogDTO,
  type CrossCatalogEntry,
  type CrossCatalogIdentity,
  type CrossCatalogResource,
  type OfficialCatalogServer,
} from "../lib/cross-server/catalog";
import { fetchCrossServerCatalogs } from "../lib/cross-server/fetch";
import { crossCatalogRows, isCrossCatalogResource } from "../lib/cross-server/definitions";
import { crossServerPublicCache } from "../lib/cross-server/cache";
import { fetchCrossServerDetail } from "../lib/cross-server/detail";
import { specList } from "./ui/spec";
import {
  fetchNativeMetaSidecar,
  nativeMetaIdentity,
  nativeMetaPublication,
  sameNativeMetaIdentity,
  type NativeMetaIdentity,
} from "./runtime/native-meta-sidecar";
import { gekisouMission, gekisouMissionIcons } from "../lib/gekisou";
import type { GekisoTimingSegment, PerfectTiming } from "../lib/team-builder/gekiso-timing";
import type { SongChartReady } from "./song-skill-points";
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { readPageData, waitForPageData } from "../lib/page-data";
import type { CatalogCollectionPayload } from "../server/catalog-collection";
import { providerCatalogBase, providerRegionForLocale, type ProviderCollectionPayload } from "../lib/provider-page-data";
import { providerDetailHref, providerDiscussionIdentity, providerEntityJsonPath, providerEntityRoute, providerSongRoute, type ProviderEntityPayload } from "../lib/provider-entity-data";
import { providerEntityFromUrl } from "../lib/provider-entity-routing";
import { publicMediaAddress } from "../lib/document-address";
import { eventArtworkIndex } from "../lib/event-artwork-index";
import { releaseChartLevelName } from "@haneoka/sonolus";
import { navigationDocumentUrl, returnLink } from "../lib/document-url";
import { editorDocumentPath } from "../lib/editor-document-route";
import { localizedContent, localizedList } from "./ui/localized-content";
import "../styles/model-tile.css";
import "../styles/character-voices.css";
import { difficultyKey } from "./ui/difficulty-picker";
import { sortControl } from "./ui/sort-control";
import { observeSongDisplay, songTitle, updateSongDocumentTitle } from "../lib/song-display";
import { observeDifficultyDisplay } from "../lib/difficulty-display";
import { resolveLocalizedText } from "../lib/localized-text";
import { SHOP_PAYMENT_KINDS, availableShopCurrencies, formatMoney, jpShopReferencePrice, localeShopCurrency, shopEfficiency, shopPaymentKind, shopPaymentPrices, shopPriceEntries, shopPriceLine, type ShopMetric, type ShopStarRewards } from "../lib/shop-currency";
import "./catalog-table";
import { filterDateBound } from "../lib/filter-date";
import { cardRarityRank } from "../lib/card-rarity";
import { catalogQueryNames, intersectCatalogFacets, matchesCatalogRarity, parseCatalogQuery, type CatalogQueryAlias, type CatalogQueryFacets } from "../lib/catalog-query";
import { facet } from "./ui/facet";
import { fold } from "./game-system-detail";
import { collectionList, collectionView, viewSwitch, type CollectionView } from "./ui/collection-view";
import {
  openDetailLocation,
  closeDetailLocation,
  observeDetailLocation,
  navigateDetailPage,
  entityReturnHref,
  syncEntityNavigation,
  updateEntityHeading,
  updateProviderLink,
} from "../lib/detail-navigation";
import {
  clearAppBarActions,
  clearAppBarIdentity,
  clearAppBarSearch,
  setAppBarActions,
  setAppBarIdentity,
  setAppBarSearch,
} from "../lib/app-bar";
import { appBarTakeover } from "../lib/app-bar-takeover";
import { songDetailActions, chartPageActions } from "./ui/song-actions";
import { RequestScope } from "../lib/request-scope";
import { LitElement, html, nothing, type TemplateResult } from "lit";
import { clientText } from "../i18n/client";
import {
  catalogUrl,
  fetchJson,
  currentReleaseServer,
  formatList as formatLocalizedList,
  gameDateTime,
  localizedText,
  preferredLocale,
  readPath,
  uiText,
} from "./shared/catalog";
import { renderDetailSectionHeading } from "./shared/detail-section-heading";
import { eventArtwork } from "./ui/event-artwork";
import { liveMusicTypeMark, songTile } from "./shared/song-tile";
import { detailLayout, DETAIL_LAYOUT_STACKED } from "./ui/detail-layout";
import { upgradeCost } from "./ui/upgrade-cost";
import {
  resolveSongPerformer,
  type PerformerRegistry,
  type SongPerformer,
  type PerformerPortrait,
} from "../lib/song-performer";
import { songPerformerAdornment } from "./shared/song-performer-adornment";
import { loadPlaylistCatalogSource, auditedCryChicPortraits } from "../lib/playlist-tracks";
import { renderItemRelations, type ItemRelationsController } from "./shared/item-relations";
import type { ItemRelations } from "../server/item-relations";
import "./ui/image-gallery";
import type { GalleryClip } from "./ui/image-gallery";
import "../styles/card-detail.css";
import "../styles/character-detail.css";
import "../styles/character-profile.css";
import "../styles/character-pair.css";
import "../styles/story-media.css";
import { CHARACTER_ART } from "../config/character-art";
import { sonolusServerLink } from "../config/sonolus";
import { type GridIdentityAdornment } from "./shared/grid-identity";
import { DENSITY_EVENT, currentDensity, type Density } from "../lib/density";
import { renderBrowse, filterGroup, collectionSkeleton } from "./ui/browse";
import { LazyImages, localeTaggedCandidates, localizedAssetUrl, nextImageCandidate } from "./ui/lazy-images";
import { iconButton, inputChip, numberField, segmented } from "./ui/controls";
import {
  certainScore,
  eventLiveItems,
  eventLivePoints,
  liveWeights,
  roomRequiredScore,
  slotOrderRates,
  slotPowerNeeded,
  slotReach,
  soloRank,
  type ChartRateTable,
  type DeckSlot,
} from "../lib/chart-rates";
import { DEFAULT_DECK, deckParams, parseDeck, rememberDeck, rememberedDeck, type Deck } from "../lib/deck-state";
import { icon } from "./ui/icon";
import { COMPACT, EXPANDED, matches, watchMedia } from "./ui/media";
import { PaneFocus, renderPane } from "./ui/pane";
import { emptyState, errorState, loadingState } from "./ui/state";
import { stampGrid, tile, type TileOptions } from "./ui/tile";
import {
  chartPath,
  rankingPath,
  songVideoPath,
  entityHref,
  isCharacterDetailSection,
  resourceCollectionHref,
  catalogResourceHref,
  parseEntitySelection,
  parseResourceRoute,
  resourceKindForCollection,
  resourcePath,
  returnStateFromLocation,
  type ResourceKind,
} from "../lib/resource-route";
import { isPublicReleaseServer, normalizeReleaseServer, type ReleaseServer } from "../lib/release-server";
import { isLocale, LOCALES, type Locale } from "../i18n/locales";
import { metaScatter } from "./shared/meta-scatter";

import { separator } from "../lib/natural-text";
/** Collections whose detail is a picture and a few facts: comments go below, full width. */

/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  all: "common.states.all",
  arrangement: "catalog.songs.fields.arrangement",
  arranger: "catalog.songs.fields.arranger",
  artworkCard: "catalog.cards.fields.artworkCard",
  ascending: "common.layout.ascending",
  attribute: "catalog.fields.attribute",
  description: "catalog.fields.description",
  audio: "navigation.audio",
  awakening: "catalog.cards.fields.awakening",
  background: "story.labels.background",
  band: "catalog.fields.band",
  bands: "catalog.fields.bands",
  birthday: "catalog.characters.fields.birthday",
  bpm: "catalog.analysis.fields.bpm",
  cards: "navigation.cards",
  catalog: "navigation.catalog",
  catalogTestServer: "catalog.availability.catalogTestServer",
  category: "common.fields.category",
  challenge: "navigation.challenge",
  character: "catalog.fields.character",
  characterRank: "catalog.characters.fields.characterRank",
  characters: "navigation.characters",
  chart: "navigation.chart",
  circle: "navigation.circle",
  close: "common.actions.close",
  comfortable: "common.layout.comfortable",
  composer: "catalog.songs.fields.composer",
  constellation: "catalog.characters.fields.constellation",
  content: "common.fields.content",
  current: "common.fields.current",
  descending: "common.layout.descending",
  details: "common.actions.details",
  diary: "catalog.characters.fields.diary",
  difficulty: "catalog.songs.fields.difficulty",
  downloadChart: "common.actions.downloadChart",
  eff: "catalog.analysis.fields.eff",
  effects: "catalog.fields.effects",
  effectsByLevel: "catalog.cards.fields.effectsByLevel",
  empty: "common.states.empty",
  error: "common.states.error",
  eventBanner: "catalog.events.banner",
  eventLogo: "catalog.events.logo",
  events: "navigation.events",
  exchange: "navigation.exchange",
  favoriteFood: "catalog.characters.fields.favoriteFood",
  filter: "common.actions.filter",
  friendship: "catalog.characters.fields.friendship",
  friendships: "catalog.characters.fields.friendships",
  gacha: "navigation.gacha",
  gekisouMissionCombo: "catalog.songs.gekisou.gekisouMissionCombo",
  gekisouMissionJustCount: "catalog.songs.gekisou.gekisouMissionJustCount",
  gekisouMissionLuck: "catalog.songs.gekisou.gekisouMissionLuck",
  gekisouSkill: "catalog.cards.fields.gekisouSkill",
  gekisouSupportSkill: "catalog.cards.fields.gekisouSupportSkill",
  gekisouType: "catalog.analysis.fields.gekisouType",
  gekisouTiming: "catalog.analysis.fields.gekisouTiming",
  gekisouTimingOpening: "catalog.analysis.fields.gekisouTimingOpening",
  gekisouTimingEnding: "catalog.analysis.fields.gekisouTimingEnding",
  gekisouTimingNotes: "catalog.analysis.fields.gekisouTimingNotes",
  genre: "catalog.songs.fields.genre",
  grid: "common.layout.grid",
  hatedFood: "catalog.characters.fields.hatedFood",
  height: "catalog.characters.fields.height",
  help: "navigation.help",
  hobby: "catalog.characters.fields.hobby",
  id: "common.fields.id",
  items: "navigation.items",
  justable: "catalog.analysis.fields.justable",
  justableRate: "catalog.analysis.fields.justableRate",
  language: "settings.labels.language",
  leaderSkill: "catalog.cards.fields.leaderSkill",
  level: "common.fields.level",
  list: "common.layout.list",
  live: "catalog.songs.fields.live",
  live2d: "navigation.live2d",
  liveSkill: "catalog.cards.fields.liveSkill",
  loading: "common.states.loading",
  luck: "catalog.analysis.fields.luck",
  lyricist: "catalog.songs.fields.lyricist",
  lyrics: "catalog.songs.fields.lyrics",
  maximum: "common.fields.maximum",
  media: "navigation.media",
  memberCards: "navigation.memberCards",
  metaMode: "catalog.analysis.fields.metaMode",
  metaModeGekisou: "catalog.analysis.fields.metaModeGekisou",
  metaModeLive: "catalog.analysis.fields.metaModeLive",
  metaNativeScore: "catalog.analysis.fields.metaNativeScore",
  metaScore: "catalog.analysis.fields.metaScore",
  metaScoreFactor: "catalog.analysis.fields.metaScoreFactor",
  metaTier: "catalog.analysis.fields.metaTier",
  minimum: "common.fields.minimum",
  missions: "navigation.missions",
  model: "media.models.labels.model",
  musicType: "catalog.songs.fields.musicType",
  cardMovieGacha: "catalog.cards.fields.cardMovieGacha",
  mv: "catalog.songs.fields.mv",
  n: "catalog.analysis.fields.n",
  no: "common.states.no",
  notes: "editors.chart.labels.notes",
  nps: "catalog.analysis.fields.nps",
  order: "common.layout.order",
  performance: "catalog.cards.fields.performance",
  play: "common.actions.play",
  playAll: "media.audio.playAll",
  profile: "catalog.characters.fields.profile",
  rank: "catalog.cards.fields.rank",
  rankUpItem: "catalog.cards.fields.rankUpItem",
  rarity: "catalog.cards.fields.rarity",
  release: "catalog.fields.release",
  remove: "common.actions.remove",
  required: "common.fields.required",
  reset: "common.actions.reset",
  retry: "common.actions.retry",
  rewards: "catalog.fields.rewards",
  school: "catalog.characters.fields.school",
  schoolClass: "catalog.characters.fields.schoolClass",
  score: "catalog.analysis.fields.score",
  search: "common.actions.search",
  section: "navigation.section",
  settingsGlobal: "settings.labels.settingsGlobal",
  settingsJapan: "settings.labels.settingsJapan",
  shop: "navigation.shop",
  simple: "common.layout.simple",
  size: "common.layout.size",
  skills: "catalog.cards.fields.skills",
  songs: "navigation.songs",
  sort: "common.actions.sort",
  source: "common.fields.source",
  spine: "navigation.spine",
  sr: "catalog.analysis.fields.sr",
  stage: "media.models.labels.stage",
  stamp: "story.labels.stamp",
  stamps: "navigation.stamps",
  stories: "navigation.stories",
  story: "navigation.story",
  subtitle: "common.fields.subtitle",
  support: "navigation.support",
  supportSkill: "catalog.cards.fields.supportSkill",
  table: "common.layout.table",
  technique: "catalog.cards.fields.technique",
  time: "common.fields.time",
  title: "common.fields.title",
  total: "common.fields.total",
  training: "catalog.cards.fields.training",
  type: "catalog.fields.type",
  unavailable: "common.states.unavailable",
  unlockConditions: "catalog.cards.fields.unlockConditions",
  video: "story.labels.video",
  view: "common.actions.view",
  visual: "catalog.cards.fields.visual",
  voices: "navigation.voices",
  watch: "common.actions.watch",
  yes: "common.states.yes",
};

const CARD_ACQUISITIONS = ["permanent", "limited", "birthday", "event", "pass", "gift", "dreamfes", "campaign", "unknown"] as const;

const EXTRA_FILTERS = [
  "shopServer",
  "shopPayment",
  "difficulty",
  "composer",
  "lyrics",
  "arrangement",
  "audio",
  "artwork",
  "video",
  "skill",
  ...CARD_SKILL_FACETS.map((facet) => facet.key),
  "gekisouType",
  "gekisouMatch",
  "gekisouTiming",
  "minRarity",
  "maxRarity",
  "minRarityRank",
  "maxRarityRank",
  "acquisition",
  "school",
  "part",
  "birthdayMonth",
  "minLevel",
  "maxLevel",
  "minNotes",
  "maxNotes",
  "minTime",
  "maxTime",
  "minBpm",
  "maxBpm",
  "minTotal",
  "maxTotal",
  "releaseFrom",
  "releaseTo",
];
type Item = Record<string, unknown>;
type Presentation =
  | "member"
  | "support"
  | "character"
  | "comic"
  | "stamp"
  | "background"
  | "song"
  | "band"
  | "band-item"
  | "item"
  | "system";
interface Config {
  resource: string;
  locale: string;
  server?: ReleaseServer;
  entityKind?: ResourceKind;
  entityId?: string;
  entityContext?: boolean;
  chartPage?: boolean;
  songDestination?: "chart" | "ranking";
  labelAliases?: Record<string, string>;
  aspectRatio?: string;
  /**
   * Where the collection comes from. "release" is the Our Notes catalogue;
   * "bestdori" is the community mirror, whose worker projects records into
   * the same shape — so both render through this one screen instead of a
   * second hand-rolled list that drifts out of sync.
   */
  origin?: "release" | "bestdori" | "sekai";
  /** T29's published immutable sidecar receipt, supplied by the page build. */
  nativeMetaReference?: unknown;
}
/** The document lib/entity-graph.ts emits for one entity. */
interface EntityPayload {
  schema: "haneoka-entity-payload-v1";
  resource?: string;
  server?: string;
  releaseId?: string;
  sourceId?: string;
  id: string;
  item: Item;
  characters?: Item[];
  bands?: Item[];
  marks?: Record<string, string>;
  gameItems?: Item[];
  document?: Item;
  songMeta?: Item;
  aux?: Item;
  deferred?: Record<string, { url: string; count: number }>;
  collection?: Item;
  collectionUrl?: string;
}
interface UnionPresentationSnapshot {
  scopeKey: string;
  sourceKey: string;
  complete: boolean;
  dto: CrossCatalogDTO;
  items: Item[];
  itemEntries: WeakMap<Item, CrossCatalogEntry>;
  characters: Partial<Record<OfficialCatalogServer, Map<number, Item>>>;
  bands: Partial<Record<OfficialCatalogServer, Map<number, Item>>>;
  marks: Partial<Record<OfficialCatalogServer, Map<string, string>>>;
  facetKeys: { character: Map<string, string>; collectionBand: Map<string, string> };
}
// Public catalogue data only; the bounded module cache survives Astro document swaps.
const unionPresentations = new Map<string, UnionPresentationSnapshot>();
const unionPresentationMarks = new Map<string, Map<string, string>>();
interface Profile {
  id: string[];
  title: string[];
  image: string[];
  document?: string;
  detail: string[];
  presentation: Presentation;
  defaultSort: string;
  defaultOrder: "asc" | "desc";
  /** Fetch this resource when the route's own resource is a derived view. */
  collection?: string;
  /** One row per song difficulty, each with its own chart metrics. */
  perDifficulty?: boolean;
}

const profiles: Record<string, Profile> = {
  cards: {
    id: ["cardId", "id"],
    title: ["prefix", "cardName", "name"],
    image: ["images.thumbnail", "thumbnail", "image"],
    detail: ["rarity", "cardType", "releasedAt"],
    presentation: "member",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  "support-cards": {
    id: ["supportCardId", "id"],
    title: ["prefix", "cardName", "name"],
    image: ["images.thumbnail", "thumbnail", "image"],
    detail: ["rarity", "cardType", "releasedAt"],
    presentation: "support",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  characters: {
    id: ["characterId", "id"],
    title: ["characterName", "name"],
    image: ["profileImage", "thumbnailImage", "faceImage", "image"],
    detail: [
      "bandId",
      "birthday",
      "height",
      "school",
      "schoolClass",
      "constellation",
      "favoriteFood",
      "hobby",
      "hatedFood",
    ],
    presentation: "character",
    defaultSort: "order",
    defaultOrder: "asc",
  },
  comics: {
    id: ["comicId", "id"],
    title: ["title", "name"],
    image: ["thumbnail", "image"],
    detail: ["subTitle", "characterIds", "publicStartAt"],
    presentation: "comic",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  stamps: {
    id: ["stampId", "id"],
    title: ["name", "title"],
    image: ["image", "thumbnail"],
    detail: ["characterIds", "releasedAt"],
    presentation: "stamp",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  stickers: {
    id: ["stickerId", "id"],
    title: ["name", "title"],
    image: ["image"],
    document: "entries",
    detail: ["description", "characterIds", "releasedAt"],
    presentation: "stamp",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  backgrounds: {
    id: ["backgroundId", "id"],
    title: ["name", "title"],
    image: ["thumbnail", "image"],
    document: "entries",
    detail: ["description"],
    presentation: "background",
    defaultSort: "id",
    defaultOrder: "desc",
  },
  "chat-customizations": {
    id: ["id"],
    title: ["name"],
    image: ["image", "icon"],
    document: "entries",
    detail: ["kind", "releaseCondition", "initialOwnership"],
    presentation: "stamp",
    defaultSort: "id",
    defaultOrder: "asc",
  },
  songs: {
    id: ["musicId", "songId", "id"],
    title: ["musicTitle", "title", "name"],
    image: ["jacketUrl", "jacketThumbUrl", "jacket", "thumbnail", "image"],
    detail: [
      "bandId",
      "vocalCharacterIds",
      "musicType",
      "musicCategories",
      "composer",
      "lyricist",
      "arranger",
      "publishedAt",
    ],
    presentation: "song",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  /**
   * The songs table flattened by difficulty: one row per chart, so the
   * efficiency ranking reads across difficulties without a picker. It browses
   * the songs projection and joins song-meta for the per-chart metrics;
   * detail navigation targets the song's own document.
   */
  "song-meta": {
    id: ["metaId", "musicId", "songId", "id"],
    title: ["musicTitle", "title", "name"],
    image: ["jacketUrl", "jacketThumbUrl", "jacket", "thumbnail", "image"],
    detail: [
      "bandId",
      "vocalCharacterIds",
      "musicType",
      "musicCategories",
      "composer",
      "lyricist",
      "arranger",
      "publishedAt",
    ],
    presentation: "song",
    collection: "songs",
    perDifficulty: true,
    defaultSort: "score",
    defaultOrder: "desc",
  },
  bands: {
    id: ["bandId", "id"],
    title: ["bandName", "name"],
    image: ["logo", "icon", "image"],
    detail: ["bandId", "color"],
    presentation: "band",
    defaultSort: "id",
    defaultOrder: "asc",
  },
  "band-items": {
    id: ["bandItemId", "itemId", "id"],
    title: ["name", "title"],
    image: ["image", "icon", "thumbnail"],
    document: "items",
    detail: ["bandId"],
    presentation: "band-item",
    defaultSort: "order",
    defaultOrder: "asc",
  },
  items: {
    id: ["itemId", "id"],
    title: ["name", "title"],
    image: ["image", "thumbnail"],
    document: "items",
    detail: ["itemTypeName", "max"],
    presentation: "item",
    defaultSort: "id",
    defaultOrder: "asc",
  },
  // The rotating game systems share one presentation: a dated banner whose
  // status is a facet, with availability/date sorting and per-resource sections in
  // the detail pane (rewards, rates, goods, levels).
  events: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["kind", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  gacha: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["category", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "availability",
    defaultOrder: "asc",
  },
  "login-campaigns": {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["kind", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "availability",
    defaultOrder: "asc",
  },
  shop: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["startAt", "endAt"],
    presentation: "system",
    defaultSort: "availability",
    defaultOrder: "asc",
  },
  exchange: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["category", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "availability",
    defaultOrder: "asc",
  },
  circle: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["rank", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  challenge: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["startAt", "endAt"],
    presentation: "system",
    defaultSort: "release",
    defaultOrder: "desc",
  },
  passes: {
    id: ["id"],
    title: ["title"],
    image: ["image"],
    document: "entries",
    detail: ["kind", "startAt", "endAt"],
    presentation: "system",
    defaultSort: "availability",
    defaultOrder: "asc",
  },
};
const fallbackProfile: Profile = {
  id: ["id"],
  title: ["title", "name"],
  image: ["image", "thumbnail"],
  detail: [],
  presentation: "item",
  defaultSort: "id",
  defaultOrder: "asc",
};
/** Normal-live event rewards by the rank every skill order reaches. */
const EVENT_METRICS = ["eventPoints", "eventPointsHour", "eventItemsHour"];
/** Score rank thresholds in the table: solo in Live, the room total in Gekisou. */
const RANK_METRICS = ["rankC", "rankB", "rankA", "rankS", "rankSS"];
/** Live metrics of the deck; the rank thresholds hold in both modes. */
const LIVE_METRICS = ["deckScore", "deckPower", "deckPowerEvery", "deckReach", "deckPerMinute", "deckSkip", ...EVENT_METRICS];
const DECK_METRICS = [...LIVE_METRICS, ...RANK_METRICS];
const DECK_RANKS: [number, string][] = [[3, "C"], [4, "B"], [5, "A"], [6, "S"], [7, "SS"]];
const asItems = (value: unknown, document?: string): Item[] => {
  const source = document ? readPath(value, document) : value;
  if (Array.isArray(source)) return source.filter((item): item is Item => !!item && typeof item === "object");
  return source && typeof source === "object"
    ? Object.entries(source as Record<string, unknown>).flatMap(([key, item]) =>
        item && typeof item === "object" ? [{ _key: key, ...(item as Item) }] : [],
      )
    : [];
};
const cleanMarkup = (value: string) =>
  value
    .replace(/<[^>]+>/g, "")
    .replace(/\[[^\]]+\]/g, "")
    .trim();
const catalogTitleText = (text: string, resource: string) =>
  (resource === "shop" ? text.trim() : cleanMarkup(text)) || "—";
let entityAppBarOwnerSequence = 0;
// Only successful responses enter the cache. Identity includes server, origin
// and language in the data URL; failures and cancelled requests can be retried.
const detailCache = new Map<string, { expires: number; value: unknown }>();
async function cachedDetail(url: string, signal?: AbortSignal): Promise<unknown> {
  const cached = detailCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.value;
  detailCache.delete(url);
  const value = await fetchJson<unknown>(url, { signal });
  if (!signal?.aborted) {
    detailCache.set(url, { expires: Date.now() + 300_000, value });
    if (detailCache.size > 24) detailCache.delete(detailCache.keys().next().value!);
  }
  return value;
}

export class CatalogScreen extends LitElement {
  private detailRequests = new RequestScope();
  static properties = {
    config: { type: String },
    phase: { state: true },
    items: { state: true },
    query: { state: true },
    sort: { state: true },
    order: { state: true },
    view: { state: true },
    filtersOpen: { state: true },
    selected: { state: true },
    activeBand: { state: true },
    facets: { state: true },
    detailAux: { state: true },
    playingSong: { state: true },
    activeMedia: { state: true },
    detailDifficulty: { state: true },
    selectedSongDifficulty: { state: true },
    detailLevel: { state: true },
    detailTraining: { state: true },
    detailAwakening: { state: true },
    detailLiveLevel: { state: true },
    detailGekisouLevel: { state: true },
    detailRank: { state: true },
    chartOpen: { state: true },
    detailVideo: { state: true },
    detailVideoPlaying: { state: true },
    characterSection: { state: true },
    chartMode: { state: true },
    detailReady: { state: true },
    docked: { state: true },
    compact: { state: true },
    commentsCompact: { state: true },
    density: { state: true },
    sim: { state: true },
    gachaOption: { state: true },
  };
  declare config: string;
  declare phase: "loading" | "ready" | "error";
  declare items: Item[];
  declare query: string;
  declare sort: string;
  declare order: "asc" | "desc";
  declare view: CollectionView;
  declare filtersOpen: boolean;
  declare selected: Item | null;
  /**
   * Which band the roster rails are showing. Characters and instruments are
   * authored per band — a character belongs to one, an instrument set is one
   * band's kit — so the band is the axis those two collections are organised
   * along rather than one filter among several.
   */
  declare activeBand: number;
  declare facets: Record<string, string[]>;
  declare detailAux: Item;
  declare playingSong: string;
  declare activeMedia: string;
  declare detailDifficulty: number;
  declare selectedSongDifficulty: string;
  declare detailLevel: number;
  declare detailTraining: number;
  declare detailAwakening: number;
  declare detailLiveLevel: number;
  declare detailGekisouLevel: number;
  declare detailRank: number;
  declare chartOpen: boolean;
  declare detailVideo: number;
  declare detailVideoPlaying: boolean;
  declare characterSection: string;
  declare chartMode: "simple" | "watch";
  declare detailReady: boolean;
  /** Expanded window: the filter panel is docked instead of modal. */
  declare docked: boolean;
  /** Compact window: detail opens as a full-screen dialog. */
  declare compact: boolean;
  declare commentsCompact: boolean;
  private commentsRequested = false;
  private commentsModuleError = false;
  private commentsActivationKey = "";
  private commentsActivated = false;
  private commentsGeneration = 0;
  private commentsAnchor?: HTMLElement;
  private commentsObservers: IntersectionObserver[] = [];
  private commentsNearMain = false;
  private commentsNearLeft = false;
  private onCommentsAuthorityChange = () => {
    this.resetCommentsActivation();
    this.requestUpdate();
  };
  declare density: Density;
  /** Gacha simulator session for the open detail; owned here so the module stays stateless. */
  declare sim: import("./game-system-detail").GachaSimState | null;
  declare gachaOption: string;
  eventBonusRank = 5;
  eventCalc = { pointBonus: 0, itemBonus: 0, live: 0, challenge: 200 };
  /** Real-time FX session for the open shop detail; owned here like sim. */
  declare fx: import("./game-system-detail").ShopFxState | null;
  private paneFocus = new PaneFocus();
  private filterFocus = new PaneFocus();
  private disposeMedia: Array<() => void> = [];
  private settings: Config = { resource: "", locale: "ja", labelAliases: {} };
  private profile = fallbackProfile;
  private readonly favorites = new SongFavorites(this, () =>
    this.settings.resource === "songs" && !this.isProvider() ? this.dataServer() : undefined);
  private characters: Item[] = [];
  private bands: Item[] = [];
  /** song-meta table view state: live/gekisou mode and the reference tier. */
  private metaMode: "live" | "gekisou" = "live";
  private metaTier: "theory" | "current" | "band" = "theory";
  private metaBand = 0;
  /** song-meta draws its rows as a scatter instead of the table. */
  private metaChart = false;
  private chartRates: NonNullable<CatalogCollectionPayload["chartRates"]> = {};
  /** Only charts no other chart beats on both score per live and score per minute. */
  private metaFrontier = false;
  private metaX = "level";
  private deck: Deck = DEFAULT_DECK;
  private restoreMetaReference(params: URLSearchParams) {
    this.metaChart = params.get("view") === "chart";
    this.metaFrontier = params.get("frontier") === "1";
    this.metaX = params.get("metaX") || "level";
    this.deck = parseDeck(params, rememberedDeck());
    if (this.settings.resource === "song-meta" && [...params.keys()].some((key) => key.startsWith("deck"))) rememberDeck(this.deck);
    this.metaMode = params.get("metaMode") === "gekisou" ? "gekisou" : "live";
    const tier = params.get("metaTier");
    this.metaTier = tier === "current" || tier === "band" ? tier : "theory";
    this.metaBand = Math.max(0, Number(params.get("metaBand") || 0));
    if (this.metaMode === "gekisou") {
      this.metaTier = "theory";
      this.metaBand = 0;
    }
    this.metaView = { mode: this.metaMode, tier: this.metaTier, band: this.metaBand };
  }
  /** Reactive snapshot handed to the table so tier switches re-render cells. */
  private metaView: { mode: string; tier: string; band: number } = { mode: "live", tier: "theory", band: 0 };
  private gameMarks = new Map<string, string>();
  private gameItems: Item[] = [];
  private songMeta: Item = {};
  private unionCatalog?: CrossCatalogDTO;
  private unionEntries = new Map<string, CrossCatalogEntry>();
  private unionItems = new WeakMap<Item, CrossCatalogEntry>();
  private unionCharacters: Partial<Record<OfficialCatalogServer, Map<number, Item>>> = {};
  private unionBands: Partial<Record<OfficialCatalogServer, Map<number, Item>>> = {};
  private unionFacetKeys = { character: new Map<string, string>(), collectionBand: new Map<string, string>() };
  private unionMarks: Partial<Record<OfficialCatalogServer, Map<string, string>>> = {};
  private unionSongMeta = new Map<string, Item>();
  private unionSongMetaReads = new Map<string, Promise<void>>();
  private songMissionRequests = new RequestScope();
  private songMissionSignal?: AbortSignal;
  private songMissionBatches = new Set<string>();
  private hasSongMissionFields(item: Item) {
    const value = item.gekisou as Item | undefined;
    const types = value?.missionTypes ?? value?.missionPattern;
    return (
      Array.isArray(types) &&
      types.length === 3 &&
      types.every(
        (type) =>
          type === 0 ||
          type === "0" ||
          type === "None" ||
          ["Combo", "Luck", "JustCount"].includes(String(type)) ||
          ((typeof type === "number" || (typeof type === "string" && type.trim() !== "")) &&
            Number.isInteger(Number(type)) &&
            Number(type) >= 1 &&
            Number(type) <= 3),
      )
    );
  }
  private ensureSongMissions() {
    if (!this.isConnected || this.isProvider() || this.settings.entityContext) return;
    const items = this.items;
    const groups = new Map<string, { identity: CrossCatalogIdentity; rows: Map<string, Item> }>();
    for (const item of items) {
      if (this.hasSongMissionFields(item)) continue;
      const entry = this.unionEntry(item);
      const variant = entry?.perServer[entry.displayServer];
      const identity = variant?.identity || this.nativeCatalogPin;
      if (!identity || !OFFICIAL_CATALOG_SERVERS.includes(identity.server)) continue;
      const pinned: CrossCatalogIdentity = { ...identity, server: identity.server as OfficialCatalogServer };
      const key = JSON.stringify(identity);
      let group = groups.get(key);
      if (!group) {
        group = { identity: pinned, rows: new Map() };
        groups.set(key, group);
      }
      group.rows.set(variant?.id || this.itemId(item), item);
    }
    const signal = (this.songMissionSignal ??= this.songMissionRequests.begin());
    for (const [pin, group] of groups) {
      const ids = [...group.rows.keys()].sort();
      for (let offset = 0; offset < ids.length; offset += 100) {
        const batch = ids.slice(offset, offset + 100);
        const key = JSON.stringify([pin, batch]);
        if (this.songMissionBatches.has(key)) continue;
        this.songMissionBatches.add(key);
        void crossServerPublicCache()
          .readEntities("songs", group.identity, batch, signal)
          .then(
            (value) => {
              if (!this.isConnected || !this.songMissionRequests.current(signal) || this.items !== items) return;
              const entities = (value as { items?: Record<string, Item> }).items || {};
              for (const id of batch) {
                const row = group.rows.get(id)!;
                const entity = entities[id];
                if (entity && this.hasSongMissionFields(entity)) row.gekisou = entity.gekisou;
              }
              this.facetCache = undefined;
              this.expandedCache = undefined;
              this.resultCache = undefined;
              this.requestUpdate();
            },
            () => {
              // Keep the catalogue usable; another explicit table/filter action can retry.
              if (this.songMissionRequests.current(signal)) this.songMissionBatches.delete(key);
            },
          );
      }
    }
  }
  private itemSongMeta(item: Item): Item | undefined {
    const entry = this.unionEntry(item),
      identity = entry?.perServer[entry.displayServer]?.identity;
    if (identity && identity.server !== this.dataServer()) return this.unionSongMeta.get(JSON.stringify(identity));
    return this.songMetaCompatible() ? this.songMeta : undefined;
  }
  private unionDetail?: Awaited<ReturnType<typeof fetchCrossServerDetail>> & {
    exclusive?: OfficialCatalogServer | null;
  };
  /** Browse summary the active in-page union detail was opened from. */
  private unionDetailBase?: Item;
  private unionRequests = new RequestScope();
  private unionResource(): CrossCatalogResource | undefined {
    const resource = this.profile.collection || this.settings.resource;
    return !this.isProvider() &&
      OFFICIAL_CATALOG_SERVERS.includes(this.dataServer()) &&
      isCrossCatalogResource(resource)
      ? resource
      : undefined;
  }
  private unionEntry(item: Item) {
    return this.unionItems.get(item);
  }
  private itemSourceServer(item: Item): ReleaseServer {
    return this.unionEntry(item)?.displayServer || this.dataServer();
  }
  private itemForNativeId(id: string): Item | undefined {
    const matches = this.items.filter(item => this.itemId(item) === id);
    const own = matches.find(item => this.itemSourceServer(item) === this.dataServer());
    return own || (matches.length === 1 ? matches[0] : undefined);
  }
  private itemKey(item: Item): string {
    const entry = this.unionEntry(item);
    return entry
      ? `${entry.resource}:${entry.displayServer}:${entry.perServer[entry.displayServer]!.id}`
      : this.itemId(item);
  }
  private itemCharacter(item: Item, id: number): Item | undefined {
    const server = this.itemSourceServer(item);
    return (
      this.unionCharacters[server as OfficialCatalogServer]?.get(id) ||
      (server === this.dataServer()
        ? this.character(id, asItems(item.characterDetails))
        : asItems(item.characterDetails).find((row) => Number(row.characterId) === id))
    );
  }
  private itemCharacterRelation(item: Item) {
    return catalogCharacterRelationship(this.itemCharacterIds(item), this.settings.locale, (id) =>
      this.itemCharacter(item, id),
    );
  }
  private itemBand(item: Item, id: number): Item | undefined {
    const server = this.itemSourceServer(item);
    const fromUnion = this.unionBands[server as OfficialCatalogServer]?.get(id);
    if (
      this.settings.resource === "characters" &&
      this.unionEntry(item) &&
      this.unionBands[server as OfficialCatalogServer]
    )
      return fromUnion;
    return (
      fromUnion ||
      (server === this.dataServer()
        ? this.band(id)
        : Number((item.bandDetails as Item | undefined)?.bandId) === id
          ? (item.bandDetails as Item)
          : undefined)
    );
  }
  private itemBandName(item: Item, id = Number(item.bandId || 0)): string {
    return this.localized(this.itemBand(item, id)?.bandName) || (id ? `${this.label("band", "Band")} ${id}` : "—");
  }
  private itemMark(item: Item, name: string): string {
    return publicMediaAddress(
      this.unionMarks[this.itemSourceServer(item) as OfficialCatalogServer]?.get(name) ||
      (this.itemSourceServer(item) === this.dataServer() ? this.gameMarks.get(name) || "" : "")
    );
  }
  private itemRarityMark(item: Item): string {
    return this.itemMark(item, `RarityIconCenter_${cardRarityName(item.rarity)}.png`);
  }
  private itemAttributeMark(item: Item, song = false): string {
    const value = Number(song ? item.musicType : item.cardType);
    const color = ["", "Red", "Blue", "Green", "Yellow", "Purple"][value];
    return (
      (song ? this.itemMark(item, `sp_icon_live_music_type_${value}.png`) : "") ||
      this.itemMark(item, `CardType-${color}.png`)
    );
  }
  private itemExclusive(item: Item) {
    const entry = this.unionEntry(item);
    return entry ? serverAvailabilityBadge(entry.sourceIds || (entry.exclusive ? [entry.exclusive] : []), this.settings.locale) : nothing;
  }
  private unionTile(options: TileOptions, item: Item): TileOptions {
    const mark = catalogServerMark(this.unionEntry(item), this.settings.locale);
    return mark ? { ...options, serverMark: mark } : options;
  }
  private pinnedUnionAsset(source: string, identity: { server: string; releaseId: string }): string {
    if (!source) return source;
    const url = new URL(source, "https://asset.invalid");
    if (!/^\/(?:assets|runtime|objects)\//u.test(url.pathname)) return source;
    if (
      !url.pathname.startsWith(`/assets/${identity.server}/`) &&
      !url.pathname.startsWith(`/runtime/${identity.server}/`) &&
      !url.pathname.startsWith(`/objects/${identity.server}/`)
    )
      throw new Error("Union asset server mismatch");
    url.searchParams.set("release", identity.releaseId);
    return url.pathname + url.search;
  }
  private pinUnionRow(row: Item, identity: CrossCatalogIdentity): Item {
    const pin = (value: unknown): unknown => {
      if (typeof value === "string" && /^\/(?:assets|runtime|objects)\//u.test(value))
        return this.pinnedUnionAsset(value, identity);
      if (Array.isArray(value)) return value.map(pin);
      if (value && typeof value === "object")
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, pin(entry)]));
      return value;
    };
    return pin(row) as Item;
  }
  private shopComparison?: { metric: ShopMetric; currency: string };
  private shopCatalog?: {
    source: Item[]; server: string; visibility: string; rows: Item[]; currencies: string[];
    prices: Map<Item, Record<string, number>>; reference: Set<Item>;
  };
  private shopScores = new Map<Item, { price?: number; efficiency?: number; rank?: number }>();

  private restoreShopComparison(params: URLSearchParams) {
    this.shopComparison = undefined;
    if (this.settings.resource !== "shop" || this.settings.entityContext || params.get("compare") !== "1") return;
    const metric = params.get("metric");
    this.shopComparison = {
      metric: metric === "paid" || metric === "free" ? metric : "total",
      currency: params.get("currency")?.toLowerCase() || localeShopCurrency(this.settings.locale),
    };
    this.view = "table";
    this.sort = params.get("sort") === "shopPrice" ? "shopPrice" : "shopEfficiency";
    this.order = params.has("order") ? (params.get("order") === "asc" ? "asc" : "desc") : this.defaultSortOrder();
  }

  private comparisonCatalog() {
    const server = this.dataServer();
    const visibility = prerenderViewKey();
    if (this.shopCatalog?.source === this.items && this.shopCatalog.server === server && this.shopCatalog.visibility === visibility)
      return this.shopCatalog;
    const rows: Item[] = [];
    const prices = new Map<Item, Record<string, number>>();
    const reference = new Set<Item>();
    const currencies: Record<string, number> = {};
    for (const item of this.items) {
      const entry = this.unionEntry(item);
      if (entry ? !entry.perServer[server] : this.itemSourceServer(item) !== server) continue;
      const row = entry && entry.displayServer !== server
        ? this.unionPrimaryRow({ ...entry, displayServer: server }) : item;
      if (!isContentListed("shop", row, this.itemEntityId(row))) continue;
      const table = Object.fromEntries(shopPriceEntries(shopPaymentPrices(row.payment, server)).map(({ code, amount }) => [code, amount]));
      rows.push(row);
      prices.set(row, table);
      if (jpShopReferencePrice(row.payment, server) !== undefined) reference.add(row);
      Object.assign(currencies, table);
    }
    return this.shopCatalog = { source: this.items, server, visibility, rows, prices, reference, currencies: availableShopCurrencies(currencies) };
  }

  private comparisonCurrency() {
    const { currencies } = this.comparisonCatalog();
    const requested = this.shopComparison!.currency;
    return currencies.includes(requested) ? requested : currencies[0] ?? "";
  }

  private shopMetricLabel(metric: ShopMetric, currency: string) {
    return this.label(`catalog.shop.${metric}PerAmount`, metric).replace("{amount}", formatMoney(100, currency, this.settings.locale));
  }

  private renderShopComparison() {
    const comparison = this.shopComparison;
    if (!comparison) return nothing;
    const { currencies } = this.comparisonCatalog();
    const currency = this.comparisonCurrency();
    return html`<div class="cluster shop-comparison">
        <md-outlined-select label=${this.label("catalog.shop.currency", "Currency")} .value=${currency} data-shop-currency ?disabled=${!currencies.length} @change=${(event: Event) => {
          comparison.currency = (event.currentTarget as MdOutlinedSelect).value;
          this.syncUrl();
          this.requestUpdate();
        }}>${currencies.map(code => html`<md-select-option value=${code}><span slot="headline">${code.toUpperCase()}</span></md-select-option>`)}</md-outlined-select>
    </div>`;
  }

  private shopSummaries = new Map<string, Pick<Item, "starRewards" | "limit" | "vipRank">>();
  private restoreShopSummary(row: Item, variant: { identity: CrossCatalogIdentity; id: string }) {
    const { server, releaseId, sourceId } = variant.identity;
    const summary = this.shopSummaries.get(JSON.stringify([server, releaseId, sourceId, variant.id]));
    if (summary) {
      row.starRewards ??= summary.starRewards;
      row.limit ??= summary.limit;
      row.vipRank ??= summary.vipRank;
    }
  }
  private unionPrimaryRow(entry: CrossCatalogEntry, itemEntries = this.unionItems): Item {
    const variant = entry.perServer[entry.displayServer]!;
    const row = crossServerDisplayRow(entry);
    if (entry.resource === "shop") {
      for (const source of Object.values(entry.perServer)) {
        if (!source?.row.starRewards) continue;
        const { server, releaseId, sourceId } = source.identity;
        const key = JSON.stringify([server, releaseId, sourceId, source.id]);
        const { starRewards, limit, vipRank } = source.row;
        this.shopSummaries.set(key, { starRewards, limit: limit ?? this.shopSummaries.get(key)?.limit,
          vipRank: vipRank ?? this.shopSummaries.get(key)?.vipRank });
      }
      this.restoreShopSummary(row, variant);
    }
    // Shared text may supplement this presentation; primary artwork remains on its own source.
    for (const supplement of entry.content.supplements)
      if (supplement.classification === "source-asset") {
        const field = supplement.field.split(".")[0];
        if (variant.row[field] === undefined) delete row[field];
        else row[field] = structuredClone(variant.row[field]);
      }
    const pinned = this.pinUnionRow(row, variant.identity);
    itemEntries.set(pinned, entry);
    return pinned;
  }
  private unionDetailRow(detail: ReturnType<typeof crossServerDetail>): Item {
    const own = detail.perServer[detail.activeServer]!;
    const row = { ...detail.row };
    if (this.settings.resource === "shop") this.restoreShopSummary(row, own);
    for (const supplement of detail.content.supplements)
      if (supplement.classification === "source-asset") {
        const field = supplement.field.split(".")[0];
        if (own.row[field] === undefined) delete row[field];
        else row[field] = own.row[field];
      }
    return this.pinUnionRow(row, own.identity);
  }
  private indexUnionFacets(
    characters?: CrossCatalogDTO,
    bands?: CrossCatalogDTO,
    dto = this.unionCatalog,
    facetKeys = this.unionFacetKeys,
  ) {
    for (const [key, catalog] of [
      ["character", characters],
      ["collectionBand", bands],
    ] as const) {
      const tokens = facetKeys[key];
      tokens.clear();
      for (const entry of catalog?.entries || []) {
        if (entry.association.status !== "verified") continue;
        const selected = entry.perServer[this.dataServer() as OfficialCatalogServer];
        if (!selected) continue;
        const selectedPin = dto?.identities[selected.identity.server];
        if (
          selectedPin?.releaseId !== selected.identity.releaseId ||
          selectedPin.sourceId !== selected.identity.sourceId
        )
          continue;
        for (const variant of Object.values(entry.perServer)) {
          if (!variant) continue;
          const pin = dto?.identities[variant.identity.server];
          if (pin?.releaseId === variant.identity.releaseId && pin.sourceId === variant.identity.sourceId)
            tokens.set(`${variant.identity.server}:${variant.id}`, `${selected.identity.server}:${selected.id}`);
        }
      }
    }
  }
  private unionPresentationScope(): string {
    return JSON.stringify([this.settings.resource, this.settings.locale, this.dataServer(), showUnreleasedContent(), visibilityPolicyKey(), [...OFFICIAL_CATALOG_SERVERS]]);
  }
  private unionPresentationSourceKey(dto: CrossCatalogDTO, scopeKey: string): string {
    return JSON.stringify([
      scopeKey,
      dto.entries.flatMap((entry) => Object.values(entry.perServer).flatMap((variant) => variant?.row.eventPublishedAt ? [[variant.identity.server, variant.id, variant.row.eventPublishedAt]] : [])),
      ...(OFFICIAL_CATALOG_SERVERS).map((server) => {
        const pin = dto.identities[server];
        return [server, pin?.releaseId || "", pin?.sourceId || "", dto.sourceAvailability[server]];
      }),
    ]);
  }
  private applyUnionPresentation(snapshot: UnionPresentationSnapshot) {
    if (this.items !== snapshot.items) {
      this.songMissionRequests.cancel();
      this.songMissionSignal = undefined;
      this.songMissionBatches.clear();
    }
    const restoring = this.phase !== "ready";
    this.unionCatalog = snapshot.dto;
    this.unionItems = snapshot.itemEntries;
    this.unionCharacters = snapshot.characters;
    this.unionBands = snapshot.bands;
    this.unionMarks = snapshot.marks;
    this.catalogDocument = (snapshot.dto.documents[this.dataServer() as OfficialCatalogServer] || {}) as Item;
    // These controller maps are cleared by detail preparation; never alias cached mutable maps.
    this.unionFacetKeys = {
      character: new Map(snapshot.facetKeys.character),
      collectionBand: new Map(snapshot.facetKeys.collectionBand),
    };
    this.items = snapshot.items;
    this.unionEntries = new Map(this.items.map((item) => [this.itemKey(item), this.unionEntry(item)!]));
    const server = this.dataServer() as OfficialCatalogServer;
    this.characters = [...(snapshot.characters[server]?.values() || [])];
    this.bands = [...(snapshot.bands[server]?.values() || [])];
    if (this.settings.resource === "characters") {
      const bandIds = new Set(this.bands.map((band) => Number(band.bandId)));
      for (const peer of OFFICIAL_CATALOG_SERVERS)
        for (const band of snapshot.bands[peer]?.values() || []) {
          if (bandIds.has(Number(band.bandId))) continue;
          this.bands.push(band);
          bandIds.add(Number(band.bandId));
        }
    }
    this.nativeCatalogPin = snapshot.dto.identities[server];
    this.gameMarks = new Map(snapshot.marks[server] || []);
    this.facetCache = undefined;
    this.resultCache = undefined;
    this.expandedCache = undefined;
    this.phase = "ready";
    if (restoring && this.isConnected) {
      this.restoreFacets(navigationDocumentUrl().searchParams);
      this.restoreLocationState();
      const restored = this.selectedId && !this.selected ? this.itemForNativeId(this.selectedId) : undefined;
      // A restricted item has no static page; reopen its in-page detail after reload.
      if (restored && !this.itemEntityLink(restored)) void this.open(restored);
    }
    this.ensureSongMeta();
    if (this.settings.nativeMetaReference) void this.loadNativeMetaReference(this.settings.nativeMetaReference);
    this.requestUpdate();
  }
  private unionCollectionSnapshot(
    catalogs: Partial<Record<CrossCatalogResource, CrossCatalogDTO>>,
    marks: UnionPresentationSnapshot["marks"],
    scopeKey: string,
  ): UnionPresentationSnapshot {
    const dto = catalogs[this.unionResource()!]!;
    const sourceKey = this.unionPresentationSourceKey(dto, scopeKey);
    const characters: UnionPresentationSnapshot["characters"] = {}, bands: UnionPresentationSnapshot["bands"] = {};
    const facetKeys = { character: new Map<string, string>(), collectionBand: new Map<string, string>() };
    this.indexUnionFacets(catalogs.characters, catalogs.bands, dto, facetKeys);
    for (const server of OFFICIAL_CATALOG_SERVERS) {
      const identity = dto.identities[server];
      if (!identity) continue;
      const ownCharacters = new Map<number, Item>(),
        ownBands = new Map<number, Item>();
      const addRows = (
        resource: "characters" | "bands",
        catalog: CrossCatalogDTO | undefined,
        target: Map<number, Item>,
      ) => {
        // A restricted variant shared with a formal source is deduplicated out of
        // the merged entries, but that source's cards still need its own
        // character/band rows; the raw per-source document keeps every row.
        const document = catalog?.documents?.[server];
        if (document !== undefined) {
          for (const [id, row] of Object.entries(crossCatalogRows(resource, document))) {
            const numeric = Number(id);
            if (Number.isSafeInteger(numeric) && numeric >= 0)
              target.set(numeric, this.pinUnionRow(row as Item, identity));
          }
          return;
        }
        for (const entry of catalog?.entries || []) {
          const variant = entry.perServer[server];
          if (
            variant &&
            variant.identity.releaseId === identity.releaseId &&
            variant.identity.sourceId === identity.sourceId
          )
            target.set(Number(variant.id), this.unionDetailRow(crossServerDetail(entry, server)));
        }
      };
      addRows("characters", catalogs.characters, ownCharacters);
      addRows("bands", catalogs.bands, ownBands);
      characters[server] = ownCharacters;
      bands[server] = ownBands;
    }
    const itemEntries = new WeakMap<Item, CrossCatalogEntry>();
    const items = releasedCatalog(dto, isContentListed).entries.map((entry) => this.unionPrimaryRow(entry, itemEntries));
    const complete = (["jp", "intl"] as const).every((server) => {
      const pin = dto.identities[server];
      return Boolean(
        pin &&
        marks[server] &&
        [dto, catalogs.characters, catalogs.bands].every(
        (catalog) =>
          catalog?.sourceAvailability[server] === "loaded" &&
          catalog.identities[server]?.releaseId === pin.releaseId &&
          catalog.identities[server]?.sourceId === pin.sourceId,
        ),
      );
    });
    return {
      scopeKey,
      sourceKey,
      complete,
      dto,
      items,
      itemEntries,
      characters,
      bands,
      marks,
      facetKeys,
    };
  }
  private async loadUnionCollection(signal: AbortSignal): Promise<void> {
    const resource = this.unionResource()!;
    const selectedServer = this.dataServer() as OfficialCatalogServer;
    const scopeKey = this.unionPresentationScope();
    const current = () =>
      this.isConnected && this.catalogRequests.current(signal) && this.unionPresentationScope() === scopeKey;
    const cached = [...unionPresentations.values()].reverse().find((snapshot) => snapshot.scopeKey === scopeKey);
    if (cached && current()) {
      unionPresentations.delete(cached.sourceKey);
      unionPresentations.set(cached.sourceKey, cached);
      this.applyUnionPresentation(cached);
    }
    try {
      const catalogs = await fetchCrossServerCatalogs(
        [resource, "characters", "bands"],
        selectedServer,
        this.settings.locale,
        { signal, revalidate: !!cached },
      );
      if (!current()) return;
      const dto = catalogs[resource];
      if (!dto || (OFFICIAL_CATALOG_SERVERS).every((server) => dto.sourceAvailability[server] !== "loaded"))
        throw new Error("Cross-server catalogue unavailable");
      const sourceKey = this.unionPresentationSourceKey(dto, scopeKey);
      const samePin = unionPresentations.get(sourceKey);
      if (samePin?.complete) {
        if (samePin !== cached) this.applyUnionPresentation(samePin);
        return;
      }
      const marks: UnionPresentationSnapshot["marks"] = {};
      // Both servers' marks are independent: start them together.
      const markReads = new Map(
        (OFFICIAL_CATALOG_SERVERS).map((server) => {
          const identity = dto.identities[server];
          if (!identity || unionPresentationMarks.has(JSON.stringify([server, identity.releaseId, identity.sourceId])))
            return [server, null] as const;
          const read = fetch(withUiMarksProjection(`/api/v1/servers/${server}/ui-marks?release=${encodeURIComponent(identity.releaseId)}`), {
            signal,
          });
          read.catch(() => undefined);
          return [server, read] as const;
        }),
      );
      for (const server of OFFICIAL_CATALOG_SERVERS) {
        const identity = dto.identities[server];
        if (!identity) continue;
        const markKey = JSON.stringify([server, identity.releaseId, identity.sourceId]);
        const cachedMarks = unionPresentationMarks.get(markKey);
        if (cachedMarks) {
          marks[server] = cachedMarks;
          continue;
        }
        try {
          const response = await (markReads.get(server) ??
            fetch(withUiMarksProjection(`/api/v1/servers/${server}/ui-marks?release=${encodeURIComponent(identity.releaseId)}`), { signal }));
          if (
            response.ok &&
            response.headers.get("x-haneoka-release-id") === identity.releaseId &&
            response.headers.get("x-haneoka-source-id") === identity.sourceId
          ) {
            const raw = (await response.json()) as Record<string, string>;
            if (!current()) return;
            const parsed = new Map(
              Object.entries(raw)
                .filter(([, path]) => typeof path === "string")
                .map(([name, path]) => [
                  name,
                  this.pinnedUnionAsset(`/runtime/${server}/${path.replace(/^runtime\//u, "")}`, identity),
                ]),
            );
            marks[server] = parsed;
            unionPresentationMarks.set(markKey, parsed);
            while (unionPresentationMarks.size > 12)
              unionPresentationMarks.delete(unionPresentationMarks.keys().next().value!);
          }
        } catch {
          if (signal.aborted) return;
        }
      }
      if (!current()) return;
      const snapshot = this.unionCollectionSnapshot(catalogs, marks, scopeKey);
      if (cached?.complete && !snapshot.complete) return;
      for (const [key, previous] of unionPresentations)
        if (previous.scopeKey === scopeKey) unionPresentations.delete(key);
      unionPresentations.set(sourceKey, snapshot);
      while (unionPresentations.size > 6) unionPresentations.delete(unionPresentations.keys().next().value!);
      this.applyUnionPresentation(snapshot);
    } catch (error) {
      if (!cached) throw error;
      // Keep the prior immutable public view when a current-pointer observation fails.
    }
  }
  private viewingServerNotice() {
    const detail = this.unionDetail;
    if (!detail?.exclusive || typeof window === "undefined" || !this.isConnected) return nothing;
    let preference: ReleaseServer;
    try {
      preference = normalizeReleaseServer(localStorage.getItem("haneoka.release-server"));
    } catch {
      return nothing;
    }
    if (
      (preference !== "jp" && preference !== "intl") ||
      detail.perServer[preference] ||
      detail.exclusive === preference
    )
      return nothing;
    const server =
      detail.activeServer !== "jp" && detail.activeServer !== "intl"
        ? detail.activeServer.toUpperCase()
        : this.label(detail.activeServer === "jp" ? "settingsJapan" : "settingsGlobal", detail.activeServer);
    return html`
      <p class="detail-copy">
        ${clientText(this.settings.locale, "catalog.availability.catalogViewingServerData", "Viewing {server} data.", { server })}
      </p>
    `;
  }
  private async ensureUnionDetail(payload: EntityPayload): Promise<void> {
    if (!this.unionResource() || this.unionDetail || !this.isConnected || !payload.server || !payload.releaseId) return;
    const signal = this.unionRequests.begin();
    try {
      const resource = this.unionResource()!;
      const catalogs = await fetchCrossServerCatalogs(
        [resource],
        this.dataServer() as OfficialCatalogServer,
        this.settings.locale,
        { signal },
      );
      const dto = catalogs[resource];
      const pin = dto?.identities[this.dataServer() as OfficialCatalogServer];
      if (
        !pin ||
        pin.server !== payload.server ||
        pin.releaseId !== payload.releaseId ||
        (payload.sourceId && payload.sourceId !== pin.sourceId)
      )
        return;
      const entry = dto.entries.find((entry) => entry.perServer[pin.server]?.id === payload.id);
      if (!entry) return;
      const detail = await fetchCrossServerDetail(entry, pin.server, { signal });
      if (
        !this.unionRequests.current(signal) ||
        !this.isConnected ||
        this.payload !== payload ||
        !detail.fullSources.includes(pin.server)
      )
        return;
      this.unionDetail = { ...detail, exclusive: entry.exclusive };
      this.unionDetailBase = payload.item;
      this.unionCatalog = dto;
      const row = { ...payload.item, ...this.unionDetailRow(detail) };
      this.unionItems.set(row, entry);
      this.items = [row];
      this.selected = row;
      this.resultCache = undefined;
      this.requestUpdate();
    } catch {
      /* Keep the trusted source page; a pruned/foreign variant never becomes current. */
    }
  }
  private songMetaPin?: { server: string; releaseId: string; sourceId?: string };
  private songMetaCompatible(): boolean {
    const expected = this.nativeCatalogPin || this.nativeReference?.pin;
    return (
      !expected ||
      Boolean(
        this.songMetaPin &&
        this.songMetaPin.server === expected.server &&
        this.songMetaPin.releaseId === expected.releaseId &&
        (!this.songMetaPin.sourceId || this.songMetaPin.sourceId === expected.sourceId),
      )
    );
  }
  private songMetaUrl(): string {
    const source = this.sourceUrl("song-meta");
    const releaseId = this.nativeCatalogPin?.releaseId || this.payload?.releaseId;
    if (this.isProvider() || !releaseId) return source;
    const url = new URL(source, "https://route.invalid");
    url.searchParams.set("release", releaseId);
    return url.pathname + url.search;
  }
  /** Per-source song meta for a detail opened from another source's row. */
  private ensureDetailSongMeta(identity: CrossCatalogIdentity): Promise<void> {
    const key = JSON.stringify(identity);
    const existing = this.unionSongMetaReads.get(key);
    if (existing) return existing;
    const read = crossServerPublicCache().readCollection("song-meta", identity).then(
      (value) => {
        this.unionSongMeta.set(key, value as Item);
        while (this.unionSongMeta.size > 12) this.unionSongMeta.delete(this.unionSongMeta.keys().next().value!);
        this.expandedCache = undefined;
        this.resultCache = undefined;
        this.requestUpdate();
      },
      () => {
        this.unionSongMetaReads.delete(key);
      },
    );
    this.unionSongMetaReads.set(key, read);
    while (this.unionSongMetaReads.size > 12)
      this.unionSongMetaReads.delete(this.unionSongMetaReads.keys().next().value!);
    return read;
  }
  private async readSongMeta(response: Response): Promise<void> {
    this.songMeta = response.ok ? ((await response.json()) as Item) : {};
    this.songMetaPin = this.isProvider()
      ? undefined
      : nativeMetaIdentity({
          server: this.dataServer(),
          releaseId: response.headers.get("x-haneoka-release-id"),
          sourceId: response.headers.get("x-haneoka-source-id"),
        });
  }
  private nativeReference?: {
    pin: NativeMetaIdentity;
    scores: Map<string, number | null>;
  };
  private nativeCatalogPin?: NativeMetaIdentity;
  private nativeReferenceRequests = new RequestScope();
  private clearNativeMetaReference() {
    this.nativeReference = undefined;
    this.resultCache = undefined;
    this.requestUpdate();
  }
  async loadNativeMetaReference(publication: unknown): Promise<boolean> {
    const signal = this.nativeReferenceRequests.begin();
    this.clearNativeMetaReference();
    const receipt = nativeMetaPublication(publication);
    const server = this.dataServer();
    if (
      !receipt ||
      receipt.server !== server ||
      this.isProvider() ||
      this.profile.presentation !== "song" ||
      (this.payload &&
        (this.payload.server !== receipt.server ||
          this.payload.releaseId !== receipt.releaseId ||
          (this.payload.sourceId && this.payload.sourceId !== receipt.sourceId)))
    )
      return false;
    try {
      let expected = this.nativeCatalogPin;
      if (!expected && this.payload?.server === server && this.payload.releaseId) {
        const url = new URL(catalogUrl("release", "", server), "https://route.invalid");
        url.searchParams.set("release", this.payload.releaseId);
        url.searchParams.set("projection", "identity");
        const response = await fetch(url.pathname + url.search, { method: "HEAD", signal });
        if (!response.ok || response.headers.get("x-haneoka-release-id") !== this.payload.releaseId) return false;
        expected = nativeMetaIdentity({
          server,
          releaseId: response.headers.get("x-haneoka-release-id"),
          sourceId: response.headers.get("x-haneoka-source-id"),
        });
      }
      if (!expected || expected.server !== server || !sameNativeMetaIdentity(receipt, expected)) return false;
      const document = await fetchNativeMetaSidecar(receipt, expected, signal);
      if (!this.nativeReferenceRequests.current(signal) || this.dataServer() !== server) return false;
      return this.setNativeMetaReference(document, expected);
    } catch {
      if (this.nativeReferenceRequests.current(signal)) this.clearNativeMetaReference();
      return false;
    }
  }
  setNativeMetaReference(
    document: unknown,
    expected: { server: string; releaseId: string; sourceId: string },
    profileId = "normal-baseline-explicit-v1",
  ): boolean {
    this.clearNativeMetaReference();
    const value = document && typeof document === "object" ? (document as Item) : {};
    const identity = value.identity as Item | undefined;
    const calculation = value.calculation as Item | undefined;
    const reference = value.reference as Item | undefined;
    const referencePin = reference?.identity as Item | undefined;
    const samePin = (pin: Item | undefined) =>
      pin?.server === expected.server && pin?.releaseId === expected.releaseId && pin?.sourceId === expected.sourceId;
    const payloadPinMatches =
      !this.payload ||
      (this.payload.server === expected.server &&
        this.payload.releaseId === expected.releaseId &&
        (!this.payload.sourceId || this.payload.sourceId === expected.sourceId));
    if (
      value.schema !== "haneoka-meta-reference-v1" ||
      !nativeMetaIdentity(expected) ||
      expected.server !== this.dataServer() ||
      !payloadPinMatches ||
      (this.nativeCatalogPin && !sameNativeMetaIdentity(expected, this.nativeCatalogPin)) ||
      !samePin(identity) ||
      !samePin(referencePin) ||
      calculation?.mode !== "normal" ||
      calculation.model !== "native-normal-nominal-120-order-v1" ||
      calculation.entrypoint !== "prepareEvaluationForSearch" ||
      calculation.scoreKind !== "native-personal-score" ||
      calculation.judgement !== "PERFECT" ||
      reference?.mode !== "normal" ||
      reference.eventId !== null ||
      reference.judgement !== "PERFECT" ||
      calculation.profileVersion !== reference.profileVersion ||
      reference.profileVersion !== 1 ||
      calculation.profileId !== profileId ||
      reference?.profileId !== profileId ||
      (calculation.basis as Item | undefined)?.kind !== "single" ||
      (reference.basis as Item | undefined)?.kind !== "single" ||
      !Array.isArray(value.charts) ||
      !value.charts.length
    ) {
      this.resultCache = undefined;
      this.requestUpdate();
      return false;
    }
    const scores = new Map<string, number | null>();
    const charts = asItems(value.charts);
    if (charts.length !== value.charts.length) return false;
    for (const chart of charts) {
      if (
        !Number.isSafeInteger(chart.songId) ||
        Number(chart.songId) < 1 ||
        !Number.isSafeInteger(chart.difficulty) ||
        Number(chart.difficulty) < 0 ||
        Number(chart.difficulty) > 4
      )
        return false;
      const metric = ((chart.candidate as Item | undefined)?.metrics as Item | undefined)?.score as Item | undefined;
      const known =
        metric &&
        ["verified", "conditional"].includes(String(metric.status)) &&
        typeof metric.value === "number" &&
        Number.isFinite(metric.value) &&
        metric.value >= 0;
      if (scores.has(`${chart.songId}:${chart.difficulty}`)) {
        this.resultCache = undefined;
        this.requestUpdate();
        return false;
      }
      scores.set(`${chart.songId}:${chart.difficulty}`, known ? (metric.value as number) : null);
    }
    this.nativeReference = { pin: { ...expected }, scores };
    this.resultCache = undefined;
    this.requestUpdate();
    return true;
  }
  hasNativeMetaReference(): boolean {
    return Boolean(
      this.nativeReference &&
      this.metaMode === "live" &&
      this.metaTier === "theory" &&
      this.nativeReference.pin.server === this.dataServer() &&
      (!this.nativeCatalogPin || sameNativeMetaIdentity(this.nativeReference.pin, this.nativeCatalogPin)) &&
      (!this.payload || this.payload.releaseId === this.nativeReference.pin.releaseId),
    );
  }
  nativeSongScore(item: Item): number | null | undefined {
    if (this.itemSourceServer(item) !== this.dataServer()) return null;
    if (!this.hasNativeMetaReference()) return undefined;
    const rows = asItems(item.difficulty);
    const index = this.profile.perDifficulty
      ? Number(item.__difficultyIndex ?? 0)
      : rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
    const difficulty = this.profile.perDifficulty ? (rows[0]?.difficulty ?? index) : (rows[index]?.difficulty ?? index);
    return this.nativeReference!.scores.get(`${item.musicId}:${difficulty}`) ?? null;
  }
  private songMetaProvision?: Promise<void>;
  private chartPlayerProvision?: Promise<void>;
  private lazyImages = new LazyImages({
    candidates: (source) => this.localizedImageCandidates(source),
    // CharacterDetailArchive owns its own light-DOM loader; leave those
    // related tiles to it while this screen owns the browse/detail siblings.
    filter: (image) => !image.closest("character-detail-archive"),
    observationTarget: (image) => (this.isProvider() ? (image.closest(".catalog-song-tile") ?? image) : image),
  });
  private readonly viewportGrid = new ViewportGrid();
  private selectedId = "";
  private releaseLocation?: () => void;
  private pendingNavigation = "";
  private locationStateUrl = "";
  private restoredLocationState = "";
  private restoringLocationState = false;
  private readonly entityAppBarOwner = `catalog-screen-entity-${++entityAppBarOwnerSequence}`;
  private restoreLocation = () => {
    const documentUrl = navigationDocumentUrl();
    const providerEntity = providerEntityFromUrl(documentUrl);
    if (providerEntity?.resource === "songs") updateProviderLink(this, providerDetailHref(providerEntity));
    this.locationStateUrl = `${documentUrl.pathname}${documentUrl.search}`;
    const params = documentUrl.searchParams;
    this.view = this.profile.perDifficulty ? "table" : collectionView(params.get("view"));
    if (this.profile.presentation === "song") this.restoreMetaReference(params);
    this.selectedSongDifficulty = params.get("chartDifficulty") || "expert";
    this.query = params.get("q") || "";
    this.restoreFacets(params);
    this.sort = this.normalizeSort(params.get("sort") || this.profile.defaultSort);
    this.order = params.has("order") ? (params.get("order") === "desc" ? "desc" : "asc") : this.defaultSortOrder();
    this.restoreShopComparison(params);
    this.ensureSongMeta();
    const id = (providerEntity?.resource === "songs" && providerEntity.provider === this.settings.origin ? providerEntity.id : "") ||
      this.settings.entityId || params.get(this.selectionParam()) || "";
    if (id === this.selectedId) {
      this.restoreDetailQuery(true);
      this.restoreLocationState();
      return;
    }
    this.detailRequests.cancel();
    this.selectedId = id;
    this.selected = this.itemForNativeId(id) ?? null;
    this.setEntityReady(false);
    this.detailAux = {};
    this.sim = null;
    this.gachaOption = "";
    this.chartOpen = false;
    if (this.selected) {
      if (this.profile.perDifficulty) {
        const index = Number(this.selected.__difficultyIndex);
        if (Number.isFinite(index) && index >= 0) this.detailDifficulty = index;
      }
      this.restoreDetailQuery(true);
      void this.loadEntityDetail(this.selected);
    }
  };
  private restoreFacets(params: URLSearchParams) {
    const bandRail = this.hasBandRail();
    const card = ["member", "support"].includes(this.profile.presentation);
    if (bandRail) {
      const requested = params.get("band");
      this.ensureBandSelection(
        requested === null ? this.activeBand : /^[1-9]\d*$/u.test(requested) ? Number(requested) : NaN,
      );
    } else this.activeBand = 0;
    const typeParam = ["member", "support"].includes(this.profile.presentation)
      ? "cardType"
      : this.profile.presentation === "song"
        ? "musicType"
        : "type";
    this.facets = {
      // The character catalogue uses `character` for the open detail. It is
      // not a facet there; treating it as both collapsed the background list
      // to the selected row whenever a detail was opened.
      character: this.profile.presentation === "character" ? [] : params.getAll("character"),
      collectionBand: bandRail
        ? params.getAll("collectionBand")
        : [...params.getAll("band"), ...params.getAll("collectionBand")],
      type: [
        ...params.getAll(typeParam),
        ...(typeParam === "type"
          ? []
          : params
              .getAll("type")
              .filter((value) => !["member", "support"].includes(this.profile.presentation) || /^[1-5]$/u.test(value))),
      ].filter((value) => !card || /^[1-5]$/u.test(value)),
      rarity: params.getAll("rarity"),
      category: ["member", "support"].includes(this.profile.presentation) ? [] : params.getAll("category"),
      status: card ? [] : params.getAll("status"),
      kind: card ? [] : params.getAll("kind"),
      ...Object.fromEntries(EXTRA_FILTERS.map((key) => [key, params.getAll(key)])),
    };
    if (this.settings.resource === "shop" && params.get("compare") === "1") delete this.facets.shopServer;
    if (this.unionCatalog)
      for (const key of ["character", "collectionBand"] as const)
        this.facets[key] = this.facets[key].map((value) => {
          const token = /^\d+$/u.test(value) ? `${this.dataServer()}:${value}` : value;
          return this.unionFacetKeys[key].get(token) || token;
        });
  }
  private selectionParam() {
    return (
      (
        {
          cards: "card",
          "support-cards": "snap",
          characters: "character",
          comics: "comic",
          stamps: "stamp",
          stickers: "sticker",
          backgrounds: "background",
          "chat-customizations": "entry",
          songs: "song",
          "song-meta": "song",
          events: "entry",
          gacha: "entry",
          "login-campaigns": "entry",
          shop: "entry",
          exchange: "entry",
          circle: "entry",
          challenge: "entry",
          passes: "entry",
        } as Record<string, string>
      )[this.settings.resource] || "item"
    );
  }
  private onKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.key !== "Escape") return;
    const fullscreen = document.fullscreenElement;
    const player = this.querySelector<HTMLElement & { fullscreen?: boolean }>("chart-simulator");
    if ((fullscreen && this.contains(fullscreen)) || player?.fullscreen) {
      event.preventDefault();
      event.stopPropagation();
      if (fullscreen) void document.exitFullscreen().catch((error) => console.warn("[chart] fullscreen exit failed", error));
      return;
    }
    if (this.selected && this.settings.entityContext) {
      event.preventDefault();
      void this.navigateEntityBack();
    } else if (this.selected) this.close();
    else if (this.filtersOpen) this.filtersOpen = false;
  };
  private catalogRequests = new RequestScope();
  private catalogDocument: Item = {};
  private payload?: EntityPayload;
  private skillText?: typeof import("./shared/skill-text");
  private songDetailRewards?: typeof import("./song-detail-rewards");
  private cardDetail?: typeof import("./card-detail");
  private gameSystemDetail?: typeof import("./game-system-detail");
  private onAudioState = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: string; playing?: boolean }>).detail;
    this.playingSong = detail?.playing ? detail.id || "" : "";
  };
  private relativeTimeClock = 0;
  private relativeTimeDeadline = 0;
  private relativeTimeInputs: unknown[] = [];
  private relativeTimeBoundaries: number[] = [];
  private relativeTimeVisible = false;

  constructor() {
    super();
    this.config = "";
    this.phase = "loading";
    this.items = [];
    this.query = "";
    this.sort = "id";
    this.order = "asc";
    this.view = "grid";
    this.filtersOpen = false;
    this.selected = null;
    this.activeBand = 0;
    this.facets = {};
    this.detailAux = {};
    this.playingSong = "";
    this.activeMedia = "full";
    this.detailDifficulty = 3;
    this.selectedSongDifficulty = "expert";
    this.detailLevel = 1;
    this.detailTraining = 1;
    this.detailAwakening = 1;
    this.detailLiveLevel = 1;
    this.detailGekisouLevel = 1;
    this.detailRank = 1;
    this.chartOpen = false;
    this.detailVideo = 0;
    this.detailVideoPlaying = false;
    this.characterSection = "profile";
    this.chartMode = "simple";
    this.detailReady = false;
    this.docked = matches(EXPANDED);
    this.compact = matches(COMPACT);
    this.commentsCompact = matches(DETAIL_LAYOUT_STACKED);
    this.density = "comfortable";
    this.sim = null;
    this.gachaOption = "";
  }
  createRenderRoot() {
    return this;
  }
  private disposeSongDisplay?: () => void;
  private pageChartState?: "pending" | "ready";
  private pageRefresh = new CatalogPageRefresh({
    location: () => navigationDocumentUrl().href,
    selector: () => {
      const selector = { server: this.dataServer(), locale: this.settings.locale, resource: this.settings.resource,
        ...(this.settings.entityContext ? { id: this.selectedId } : {}) };
      return (catalogPageRollout.enabledKinds as readonly string[]).includes(selector.resource) && !this.isProvider() && validPageSelector(selector) ? selector : undefined;
    },
    active: () => this.isConnected && document.visibilityState === "visible" && !this.settings.chartPage && !this.detailVideoPlaying && this.phase !== "loading",
    fetch: (url, init) => fetch(url, init),
    prepare: async (page) => {
      const config = JSON.stringify(this.settings);
      const apply = page.selector.id === undefined
        ? () => this.prepareCollection(page.payload as CatalogCollectionPayload, config)
        : await this.stageEntity(page.payload as EntityPayload, config, true);
      return () => {
        this.catalogRequests.cancel();
        this.detailRequests.cancel();
        this.unionRequests.cancel();
        apply();
        this.resultCache = undefined;
        this.syncEntityChrome();
        this.requestUpdate();
      };
    },
    absent: () => {
      this.catalogRequests.cancel();
      this.detailRequests.cancel();
      this.unionRequests.cancel();
      this.selected = null;
      this.payload = undefined;
      this.items = [];
      this.phase = "error";
      this.setEntityReady(false);
      this.syncEntityChrome();
      this.requestUpdate();
    },
    computed: (state, value) => {
      this.pageChartState = state;
      if (value) {
        const table = value.table as unknown as import("../lib/chart-rates").ChartRateTable;
        if (this.settings.entityContext && this.selected) {
          const musicId = String(this.selected.musicId);
          const charts = Object.fromEntries(Object.entries(table.charts).filter(([key]) => key.split(":")[0] === musicId).map(([key, rates]) => [key.split(":")[1], rates]));
          this.detailAux = { ...this.detailAux, chartRates: { greatFactor: table.greatFactor, charts } };
        } else this.chartRates = { ...this.chartRates, [value.pin.server]: table };
      }
      this.syncEntityChrome();
      this.requestUpdate();
    },
    report: (state, error) => {
      this.dataset.pageRefresh = state;
      if (error) console.warn("Catalog page refresh failed", error);
    },
  });
  private disposeDifficultyDisplay?: () => void;
  private onLocale = () => {
    this.settings = { ...this.settings, locale: preferredLocale() };
    this.requestUpdate();
    queueMicrotask(() => {
      if (this.isConnected) this.syncEntityChrome();
    });
  };
  private contentAccessChanged = () => {
    this.shopCatalog = undefined;
    this.resultCache = undefined;
    void this.load();
  };
  connectedCallback() {
    if (waitForPageData(this, () => this.connectedCallback())) return;
    super.connectedCallback();
    window.addEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.addEventListener("haneoka:session-changed", this.onCommentsAuthorityChange);
    window.addEventListener("haneoka:community-forums-changed", this.onCommentsAuthorityChange);
    this.disposeDifficultyDisplay = observeDifficultyDisplay(() => {
      this.resultCache = undefined;
      this.requestUpdate();
    });
    this.disposeSongDisplay = observeSongDisplay(() => {
      this.resultCache = undefined;
      this.querySelector<LitElement>("catalog-table-view")?.requestUpdate();
      this.requestUpdate();
      queueMicrotask(() => {
        if (this.isConnected) this.syncEntityChrome();
      });
    });
    // A swap-persisted element keeps its OLD attributes: the new document's
    // screen (holding the destination collection's config) is discarded, so
    // without this copy the persisted screen would re-render the previous
    // collection forever. Copy the incoming config before the swap moves us.
    addEventListener("haneoka:locale-ready", this.onLocale);
    this.releaseLocation = observeDetailLocation(this.restoreLocation, this);
    document.addEventListener("astro:before-preparation", this.captureDocumentState);
    document.addEventListener("astro:page-load", this.restoreLocationState);
    void Promise.all([
      import("@material/web/select/outlined-select.js"),
      import("@material/web/select/select-option.js"),
      import("@material/web/slider/slider.js"),
      import("@material/web/textfield/outlined-text-field.js"),
    ]);
    this.density = currentDensity();
    this.commentsCompact = matches(DETAIL_LAYOUT_STACKED);
    this.disposeMedia = [
      watchMedia(EXPANDED, (value) => (this.docked = value)),
      watchMedia(COMPACT, (value) => (this.compact = value)),
      watchMedia(DETAIL_LAYOUT_STACKED, (value) => (this.commentsCompact = value)),
    ];
    window.addEventListener(DENSITY_EVENT, this.onDensity);
    window.addEventListener("keydown", this.onKeydown);
    window.addEventListener("haneoka-audio-state", this.onAudioState);
    // Delegated opening: lit's template-registered listeners have been
    // observed to go silent on some production chunk splits, so the host
    // carries its own imperative listener as the durable path.
    this.addEventListener("click", this.onScreenClick);
    this.settings = JSON.parse(this.config || "{}") as Config;
    const documentUrl = navigationDocumentUrl();
    const providerEntity = providerEntityFromUrl(documentUrl);
    if (providerEntity?.resource === "songs") updateProviderLink(this, providerDetailHref(providerEntity));
    this.locationStateUrl = `${documentUrl.pathname}${documentUrl.search}`;
    const selection = parseEntitySelection(documentUrl.pathname);
    if (
      selection?.source === "canonical" &&
      selection.route.kind === resourceKindForCollection(this.settings.resource)
    ) {
      this.settings = {
        ...this.settings,
        server: selection.route.server,
        entityKind: selection.route.kind,
        entityId: this.settings.entityId || selection.route.id,
        entityContext: true,
        chartPage: selection.route.view === "chart" || this.settings.chartPage,
      };
    }
    this.settings.locale = selection?.route.locale || document.documentElement.dataset.locale || this.settings.locale;
    if (this.settings.origin === "bestdori") void this.loadPerformerPortraits();
    this.dataset.entityReady = "false";
    this.detailReady = false;
    this.profile = profiles[this.settings.resource] ?? fallbackProfile;
    const params = documentUrl.searchParams;
    this.query = params.get("q") ?? "";
    this.selectedSongDifficulty = params.get("chartDifficulty") || "expert";
    this.sort = this.normalizeSort(params.get("sort") ?? this.profile.defaultSort);
    this.order = params.has("order") ? (params.get("order") === "desc" ? "desc" : "asc") : this.defaultSortOrder();
    this.view = this.profile.perDifficulty ? "table" : collectionView(params.get("view"));
    if (this.profile.presentation === "song") this.restoreMetaReference(params);
    this.restoreFacets(params);
    this.restoreShopComparison(params);
    this.selectedId = (providerEntity?.resource === "songs" && providerEntity.provider === this.settings.origin ? providerEntity.id : "") ||
      this.settings.entityId || params.get(this.selectionParam()) || "";
    if (this.isProvider() && this.profile.presentation === "song") {
      if (!this.settings.entityContext && this.selectedId) {
        const href = this.entityLink(this.selectedId);
        if (href) {
          const target = new URL(href, documentUrl);
          const inheritedReturn = entityReturnHref();
          for (const key of new Set(params.keys()))
            if (key !== "song" && key !== "return") target.searchParams.delete(key);
          for (const [key, value] of params)
            if (key !== "song" && key !== "return") target.searchParams.append(key, value);
          void navigateDetailPage(returnLink(`${target.pathname}${target.search}`, inheritedReturn), "replace");
          return;
        }
      }
    }
    this.activeMedia = params.get("media") || "full";
    this.characterSection = selection?.route.section || "profile";
    if (!this.hasAttribute("data-page-data")) this.ensureSongMeta();
    void this.load().finally(() => this.pageRefresh.check());
  }
  disconnectedCallback() {
    this.shopSummaries.clear();
    this.songRateSnapshots.clear();
    this.pageRefresh.cancel();
    window.clearTimeout(this.relativeTimeClock);
    this.relativeTimeClock = 0;
    this.relativeTimeDeadline = 0;
    window.removeEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.removeEventListener("haneoka:session-changed", this.onCommentsAuthorityChange);
    window.removeEventListener("haneoka:community-forums-changed", this.onCommentsAuthorityChange);
    this.resetCommentsActivation();
    this.unionRequests.cancel();
    this.catalogRequests.cancel();
    this.songMissionRequests.cancel();
    this.songMissionSignal = undefined;
    this.songMissionBatches.clear();
    this.nativeReferenceRequests.cancel();
    this.nativeReference = undefined;
    this.disposeSongDisplay?.();
    this.disposeDifficultyDisplay?.();
    this.removeEventListener("click", this.onScreenClick);
    removeEventListener("haneoka:locale-ready", this.onLocale);
    this.detailRequests.cancel();
    for (const controller of this.deferredControllers.values()) controller.abort();
    this.releaseLocation?.();
    document.removeEventListener("astro:before-preparation", this.captureDocumentState);
    document.removeEventListener("astro:page-load", this.restoreLocationState);
    this.paneFocus.detach();
    this.filterFocus.detach();
    this.disposeMedia.forEach((dispose) => dispose());
    this.disposeMedia = [];
    this.lazyImages.disconnect();
    this.viewportGrid.disconnect();
    window.removeEventListener(DENSITY_EVENT, this.onDensity);
    window.removeEventListener("keydown", this.onKeydown);
    window.removeEventListener("haneoka-audio-state", this.onAudioState);
    this.missionIconRequests.cancel();
    super.disconnectedCallback();
  }
  private onDensity = () => (this.density = currentDensity());
  private onScreenClick = (event: Event) => {
    if (this.settings.entityContext) return;
    const target = event.target as Element | null;
    const holder = target?.closest?.("[data-open-item]");
    if (!holder) return;
    if (holder.tagName === "A") {
      const mouse = event as MouseEvent;
      if (mouse.button !== 0 || mouse.ctrlKey || mouse.metaKey || mouse.shiftKey || mouse.altKey) return;
      event.preventDefault();
    }
    const id = holder.getAttribute("data-open-item");
    const rows = this.shopComparison ? this.comparisonCatalog().rows : this.items;
    const item = rows.find((it) => this.itemKey(it) === id);
    if (item) this.open(item);
  };
  private setEntityReady(value: boolean) {
    this.detailReady = value;
    if (this.settings.entityContext) this.dataset.entityReady = String(value);
  }
  private syncEntityChrome() {
    if (!this.isConnected || !this.settings.entityContext) return;
    const item = this.selected;
    if (item && isContentVisible(this.settings.resource, item, this.itemId(item))) {
      const title = this.itemTitleValue(item);
      if (this.profile.presentation === "song") updateSongDocumentTitle(item, title.text);
      updateEntityHeading(this, this.settings.chartPage ? this.chartPageTitle(item) : title.text, title.locale);
    } else if (item) {
      updateEntityHeading(this, uiText(this.settings.locale, "common.states.unpublished"));
    }
    syncEntityNavigation();
    this.renderEntityChrome();
  }
  private renderEntityChrome() {
    const item = this.selected;
    if (item && this.detailReady && isContentVisible(this.settings.resource, item, this.itemId(item))) {
      const favorite = this.settings.chartPage ? nothing : this.renderSongFavorite(item);
      setAppBarIdentity(
        this,
        this.entityAppBarOwner,
        html`
          ${this.renderDetailLeading(item)}
          ${this.settings.resource === "songs" && this.pageChartState === "pending" ? html`<span class="top-app-bar__status" role="status">${this.label("chartPending", "")}</span>` : nothing}
        `,
      );
      setAppBarActions(
        this,
        this.entityAppBarOwner,
        html`
          ${favorite === nothing ? nothing : html`<span data-app-bar-keep>${favorite}</span>`}
          ${this.settings.chartPage ? this.renderChartPageActions(item) : this.renderDetailActions(item)}
        `,
      );
    } else {
      clearAppBarActions(this, this.entityAppBarOwner);
      clearAppBarIdentity(this, this.entityAppBarOwner);
    }
  }
  private async navigateEntityBack() {
    const href = entityReturnHref();
    if (!href) return;
    await navigateDetailPage(href);
  }
  private captureDocumentState = (event: Event) => {
    if (!this.isConnected || this.phase !== "ready") return;
    const from = (event as Event & { from?: URL }).from;
    if (!from || from.origin !== location.origin) return;
    // Astro's source URL can predate our own replaceState query changes.
    this.captureLocationState(this.locationStateUrl || `${from.pathname}${from.search}`);
  };
  private captureLocationState(url: string, focusItemId = "") {
    const main = this.closest<HTMLElement>("#main-content");
    if (!main) return;
    const active = document.activeElement as HTMLElement | null;
    const focusedItemId = active?.closest<HTMLElement>("[data-open-item]")?.dataset.openItem || focusItemId;
    try {
      const stored = JSON.parse(sessionStorage.getItem("haneoka.catalog.locations.v1") || "[]");
      const previous = Array.isArray(stored) ? stored.filter((entry) => entry?.url !== url) : [];
      sessionStorage.setItem(
        "haneoka.catalog.locations.v1",
        JSON.stringify([
          ...previous.slice(-15),
          {
            url,
            scrollTop: main.scrollTop,
            focusedItemId,
            openDetails: [...this.querySelectorAll<HTMLDetailsElement>("details")].flatMap((node, index) =>
              node.open ? [index] : [],
            ),
          },
        ]),
      );
    } catch {}
  }
  private restoreLocationState = () => {
    if (!this.isConnected || this.phase !== "ready" || (this.settings.entityContext && !this.detailReady)) return;
    const documentUrl = navigationDocumentUrl();
    const current = `${documentUrl.pathname}${documentUrl.search}`;
    if (`${location.pathname}${location.search}` !== current) return;
    if (this.restoredLocationState === current || this.restoringLocationState) return;
    type LocationState = { url?: string; scrollTop?: number; focusedItemId?: string; openDetails?: number[] };
    let saved: LocationState | undefined;
    try {
      const positions = JSON.parse(sessionStorage.getItem("haneoka.catalog.locations.v1") || "[]");
      if (Array.isArray(positions)) saved = positions.find((entry) => entry?.url === current);
      if (!saved) {
        const legacy = JSON.parse(sessionStorage.getItem("haneoka.catalog.return.v1") || "null");
        if (legacy?.url === current) saved = legacy;
      }
    } catch {}
    if (!saved) return;
    const snapshot = saved;
    this.restoringLocationState = true;
    void this.updateComplete.then(() => {
      requestAnimationFrame(() => {
        this.restoringLocationState = false;
        // An old controller continuation must never scroll the next document.
        if (!this.isConnected || `${location.pathname}${location.search}` !== current) return;
        const main = this.closest<HTMLElement>("#main-content");
        if (!main) return;
        if (Array.isArray(snapshot.openDetails))
          [...this.querySelectorAll<HTMLDetailsElement>("details")].forEach((node, index) => {
            node.open = snapshot.openDetails!.includes(index);
          });
        if (Number.isFinite(snapshot.scrollTop)) main.scrollTop = Number(snapshot.scrollTop);
        if (snapshot.focusedItemId) {
          [...this.querySelectorAll<HTMLElement>("[data-open-item]")]
            .find((node) => node.dataset.openItem === snapshot.focusedItemId)
            ?.focus({ preventScroll: true });
        }
        this.restoredLocationState = current;
      });
    });
  };
  protected override shouldUpdate(changed: import("lit").PropertyValues): boolean {
    if (
      this.hasAttribute("data-prerendered") &&
      (this.settings.entityContext ? !this.detailReady : this.phase !== "ready") &&
      this.phase !== "error"
    )
      return false;
    return super.shouldUpdate(changed);
  }
  protected override update(changed: import("lit").PropertyValues): void {
    if (this.hasAttribute("data-prerendered")) {
      this.removeAttribute("data-prerendered");
      this.replaceChildren();
    }
    super.update(changed);
  }
  renderStaticChrome() {
    if (this.settings.entityContext) {
      this.renderEntityChrome();
      return;
    }
    setAppBarSearch(this, this.entityAppBarOwner, {
      value: this.query,
      label: this.label("search", "Search"),
      onInput: (value) => {
        this.query = value;
        this.ensureSongMeta();
        this.syncUrl();
      },
    });
  }
  updated() {
    this.scheduleRelativeTimeRefresh();
    this.loadSongChartRates();
    // Focus containment follows whichever overlay is on top: the detail pane
    // wins over the filter panel, and a docked filter panel is not an overlay
    // at all, so it is never trapped.
    this.paneFocus.sync(
      this.selected && !this.settings.entityContext ? this.querySelector<HTMLElement>("[data-detail-pane]") : null,
      () => this.close(),
    );
    this.filterFocus.sync(
      !this.selected && this.filtersOpen && !this.docked ? this.querySelector<HTMLElement>(".browse__filters") : null,
      () => (this.filtersOpen = false),
    );
    if (this.settings.entityContext) {
      clearAppBarSearch(this, this.entityAppBarOwner);
      this.syncEntityChrome();
    } else {
      clearAppBarActions(this, this.entityAppBarOwner);
      clearAppBarIdentity(this, this.entityAppBarOwner);
      this.renderStaticChrome();
    }
    // tile() defers its artwork as `data-src`; this is what promotes it.
    this.lazyImages.observe(this);
    this.viewportGrid.sync(
      this.isProvider() && this.profile.presentation === "song" && this.view === "grid"
        ? this.querySelector<HTMLElement>("#browse-results > .collection--song")
        : null,
      this.closest(".page-stage"),
    );
    this.restoreLocationState();
  }
  private localizedImageCandidates = (source: string) =>
    this.isProvider() ? [source] : localeTaggedCandidates(source, this.settings.locale);
  imageForLocale(source: string) {
    return this.isProvider() ? source : localizedAssetUrl(source, this.settings.locale);
  }
  private imageError = nextImageCandidate;
  /** A worker provider projects another game's data into this screen's records. */
  private isProvider() {
    return this.settings.origin === "bestdori" || this.settings.origin === "sekai";
  }
  private providerCollection() {
    return `/${this.settings.locale}/community/${this.settings.origin === "sekai" ? "sekai/songs" : "gbp/songs"}/`;
  }
  /** A provider's region is chosen by the reading locale, as the worker expects. */
  private bestdoriRegion() {
    return providerRegionForLocale(this.settings.locale);
  }
  /** Resolves a resource against whichever origin this screen was given. */
  private sourceUrl(resource: string, id = "") {
    if (!this.isProvider()) return catalogUrl(resource, id, this.dataServer());
    const base = providerCatalogBase(this.settings.origin === "sekai" ? "sekai" : "bestdori", this.settings.locale);
    const path = id ? `${resource}/${encodeURIComponent(id)}` : resource;
    return `${base}/${path}?lang=${encodeURIComponent(this.settings.locale)}`;
  }
  private dataServer(): ReleaseServer {
    return this.settings.server || (!this.isConnected && this.isProvider() ? "intl" : currentReleaseServer() as ReleaseServer);
  }
  private canonicalKind(): ResourceKind | undefined {
    return this.settings.entityKind || resourceKindForCollection(this.settings.resource);
  }
  resourceHref(value: string): string {
    if (!value.startsWith("/catalog")) return value;
    const server = this.selected ? this.itemSourceServer(this.selected) : this.dataServer();
    const target = catalogResourceHref(value, server, this.settings.locale as Locale);
    if (target !== value) return target;
    const source = new URL(value, "https://route.invalid");
    if (source.pathname === "/catalog/bands") {
      const base = resourceCollectionHref("/catalog", server, this.settings.locale as Locale);
      return base ? `${base}bands/${source.search}` : value;
    }
    return value;
  }
  private entityLink(id: string, difficulty?: number, server: ReleaseServer = this.dataServer()): string | undefined {
    const kind = this.canonicalKind();
    if (!kind) return undefined;
    if (this.isProvider()) {
      if (this.profile.presentation !== "song") return undefined;
      const collection = this.providerCollection();
      const returnTo = this.settings.entityContext
        ? entityReturnHref() || collection
        : this.isConnected ? returnStateFromLocation(location.pathname, location.search, kind) : collection;
      const query = new URLSearchParams();
      if (this.selectedSongDifficulty !== "expert") query.set("chartDifficulty", this.selectedSongDifficulty);
      if (difficulty !== undefined) query.set("difficulty", String(difficulty));
      const path = providerSongRoute(this.settings.origin === "sekai" ? "sekai" : "bestdori", this.settings.locale, id);
      return returnLink(`${path}${query.size ? `?${query}` : ""}`, returnTo);
    }
    const destination = kind === "songs" ? this.settings.songDestination : undefined;
    const directory = destination === "chart" ? "chart-previews"
      : destination === "ranking" ? "song-rankings" : this.settings.resource === "song-meta" ? "song-meta" : kind;
    const locale = this.settings.locale as Locale;
    const returnTo = this.isConnected
      ? returnStateFromLocation(location.pathname, location.search, kind)
      : `/${this.dataServer()}/${locale}/${directory}/`;
    if (destination) {
      const path = destination === "chart" ? chartPath({ server, locale, id }) : rankingPath({ server, locale, id });
      return returnLink(difficulty === undefined ? path : `${path}?difficulty=${difficulty}`, returnTo);
    }
    return entityHref({
      server,
      locale,
      kind,
      id,
      returnTo,
      query: {
        ...(difficulty !== undefined ? { difficulty: String(difficulty) } : {}),
        ...(this.settings.resource === "song-meta"
          ? { metaMode: this.metaMode, metaTier: this.metaTier, metaBand: String(this.metaBand) }
          : {}),
      },
    });
  }
  private itemEntityId(item: Item): string {
    const entry = this.unionEntry(item);
    return entry?.perServer[entry.displayServer]?.id ||
      (this.profile.perDifficulty ? String(item.musicId || "") : "") || this.itemId(item);
  }
  private itemDetailAvailable(item: Item): boolean {
    return item.__contentPreview !== true && isContentVisible(this.settings.resource, item, this.itemEntityId(item));
  }
  private itemEntityLink(item: Item, difficulty?: number): string | undefined {
    if (this.settings.resource !== "gacha" && !this.itemDetailAvailable(item)) return undefined;
    const id = this.itemEntityId(item);
    const server = this.itemSourceServer(item);
    // Restricted sources have no static entity page; open their detail in place.
    if (!isPublicReleaseServer(server)) return undefined;
    return this.entityLink(id, difficulty, server as ReleaseServer);
  }
  private label(key: string, fallback: string) {
    const alias = this.settings.labelAliases?.[key] || catalogLabelPath(key) || key;
    return clientText(this.settings.locale, uiLabelPaths[alias] ?? alias, fallback);
  }
  private defaultSortOrder(): "asc" | "desc" {
    if (this.shopComparison) return this.sort === "shopEfficiency" ? "desc" : "asc";
    return this.sort === "availability" ? "asc" : this.profile.defaultOrder;
  }
  private normalizeSort(value: string) {
    if (value === "type" && ["member", "support"].includes(this.profile.presentation)) return this.profile.defaultSort;
    const aliases: Record<string, string> = {
      releasedAt: "release",
      publishedAt: "release",
      publicStartAt: "release",
      displayOrder: "order",
      "stat.performance": "performance",
      "stat.technique": "technique",
      "stat.visual": "visual",
      lyricist: "lyrics",
      arranger: "arrangement",
    };
    return aliases[value] || value;
  }
  private localized(value: unknown): string {
    if (typeof value === "boolean")
      return uiText(this.settings.locale, value ? "common.states.yes" : "common.states.no");
    return cleanMarkup(localizedText(value, this.settings.locale));
  }
  private formatList(values: unknown[], type: Intl.ListFormatOptions["type"] = "conjunction") {
    return formatLocalizedList(values, this.settings.locale, type);
  }
  private displayValue(value: unknown): string {
    const localized = this.localized(value);
    if (localized) return localized;
    if (Array.isArray(value))
      return this.formatList(value.map((entry) => this.displayValue(entry)).filter(Boolean), "unit");
    if (value && typeof value === "object")
      return this.formatList(
        Object.entries(value as Item)
          .filter(([, entry]) => ["string", "number", "boolean"].includes(typeof entry))
          .map(([key, entry]) => `${key}: ${String(entry)}`),
        "unit",
      );
    return value === 0 ? "0" : typeof value === "string" || typeof value === "number" ? String(value) : "";
  }
  private first(item: Item, paths: string[]): unknown {
    for (const path of paths) {
      const value = readPath(item, path);
      if (value !== undefined && value !== null && value !== "") return value;
    }
  }
  private itemId(item: Item) {
    return String(this.first(item, this.profile.id) ?? item._key ?? "");
  }
  private itemTitle(item: Item) {
    return catalogTitleText(this.itemTitleValue(item).text, this.settings.resource);
  }
  private itemTitleValue(item: Item) {
    if (this.profile.presentation === "song") return songTitle(item, this.settings.locale);
    const value = resolveLocalizedText(this.first(item, this.profile.title), this.settings.locale);
    const number = this.profile.presentation === "comic" ? /^Comic (\d+)$/u.exec(value.text)?.[1] : undefined;
    return number
      ? { text: clientText(this.settings.locale, "catalog.comics.numbered", "Comic {number}", { number }), locale: this.settings.locale }
      : value;
  }
  itemTitleLanguage(item: Item) {
    return this.itemTitleValue(item).locale;
  }
  localizedLanguage(value: unknown) {
    return resolveLocalizedText(value, this.settings.locale).locale;
  }
  private image(item: Item): string {
    if (this.profile.presentation === "band-item") {
      const bandId = Number(item.bandId || 0);
      if (bandId)
        return `/assets/${this.dataServer()}/Assets/AddressableResources/Band/${bandId}/BandItem/${this.itemId(item)}/band_item.png`;
    }
    return this.imageSource(this.first(item, this.profile.image));
  }
  private imageSource(value: unknown): string {
    const source =
      typeof value === "string"
        ? value
        : value && typeof value === "object"
          ? String((value as Item).url ?? (value as Item).path ?? "")
          : "";
    if (!source) return "";
    if (/^(?:https?:|data:|blob:|\/)/.test(source)) return publicMediaAddress(source);
    return `/assets/${source.replace(/^\/+/, "")}`;
  }
  private detailImage(item: Item) {
    if (this.settings.resource === "events") {
      const background = this.imageSource(item.backgroundImage);
      if (background) return background;
    }
    const preferred =
      this.profile.presentation === "member" || this.profile.presentation === "support"
        ? readPath(item, "images.full")
        : this.profile.presentation === "song"
          ? item.jacketUrl
          : this.profile.presentation === "background"
            ? item.image
            : this.profile.presentation === "comic"
              ? item.image
              : undefined;
    return typeof preferred === "string" && preferred ? publicMediaAddress(preferred) : this.image(item);
  }
  private imageFallback(item: Item) {
    if (this.profile.presentation === "song" && typeof item.jacketThumbUrl === "string") return publicMediaAddress(item.jacketThumbUrl);
    return this.image(item);
  }
  async prepareProviderEntity(payload: ProviderEntityPayload, config: string = this.config, signal?: AbortSignal): Promise<void> {
    const source = payload.collection;
    const summary = source.document[payload.id] as Item | undefined;
    const collection = this.isConnected ? readPageData<ProviderCollectionPayload>(this, "data-collection-data") : undefined;
    await this.prepareEntity({
      schema: "haneoka-entity-payload-v1", id: payload.id,
      item: { _key: payload.id, ...summary, ...payload.detail },
      characters: asItems(source.characters), bands: asItems(source.bands),
      marks: {}, gameItems: [], aux: {}, songMeta: source.songMeta || {}, collectionUrl: payload.collectionUrl,
      ...(collection?.schema === "haneoka-provider-collection-v1" && collection.provider === payload.provider && collection.locale === payload.locale && collection.resource === "songs" ? { collection: collection.document } : {}),
    }, config, signal);
  }
  prepareProviderCollection(payload: ProviderCollectionPayload, config: string = this.config): void {
    this.settings = JSON.parse(config || "{}") as Config;
    this.profile = profiles[this.settings.resource] ?? fallbackProfile;
    this.payload = undefined;
    this.nativeCatalogPin = this.songMetaPin = undefined;
    if (!this.isConnected) {
      this.sort = this.profile.defaultSort;
      this.order = this.profile.defaultOrder;
      this.view = this.profile.perDifficulty ? "table" : "grid";
    }
    this.catalogDocument = payload.document;
    this.items = asItems(payload.document, this.profile.document);
    this.characters = asItems(payload.characters);
    this.bands = asItems(payload.bands);
    this.gameItems = [];
    this.gameMarks.clear();
    this.songMeta = payload.songMeta || {};
    this.songMetaProvision = Promise.resolve();
    this.phase = "ready";
    this.ensureBandSelection();
  }
  async adoptPageData(): Promise<boolean> {
    this.catalogRequests.cancel();
    this.unionRequests.cancel();
    this.nativeReferenceRequests.cancel();
    const payload = readPageData<EntityPayload | CatalogCollectionPayload | ProviderCollectionPayload | ProviderEntityPayload>(this);
    if (payload?.schema === "haneoka-collection-payload-v1" && "identity" in payload) this.prepareCollection(payload);
    else if (payload?.schema === "haneoka-entity-payload-v1" && "item" in payload) {
      const commit = await this.stageEntity(payload, this.config, true);
      if (!this.isConnected) return false;
      commit();
    }
    else if (payload?.schema === "haneoka-provider-collection-v1" && "provider" in payload) this.prepareProviderCollection(payload);
    else if (payload?.schema === "haneoka-provider-entity-v1" && "detail" in payload) await this.prepareProviderEntity(payload);
    else return false;
    this.expandedCache = undefined;
    this.resultCache = undefined;
    this.requestUpdate();
    return true;
  }
  prepareCollection(payload: CatalogCollectionPayload, config: string = this.config): void {
    this.settings = JSON.parse(config || "{}") as Config;
    this.profile = profiles[this.settings.resource] ?? fallbackProfile;
    this.payload = undefined;
    if (!this.isConnected) {
      this.sort = this.profile.defaultSort;
      this.order = this.profile.defaultOrder;
      this.view = this.profile.perDifficulty ? "table" : "grid";
    }
    this.nativeCatalogPin = payload.identity;
    this.songMetaPin = payload.identity;
    this.songMeta = payload.songMeta[this.dataServer() as OfficialCatalogServer] || {};
    this.chartRates = payload.chartRates || {};
    this.songMetaProvision = Promise.resolve();
    for (const server of OFFICIAL_CATALOG_SERVERS) {
      const identity = payload.catalogs?.[this.unionResource()!]?.identities[server];
      const meta = payload.songMeta[server];
      if (identity && meta) {
        const key = JSON.stringify(identity);
        this.unionSongMeta.set(key, meta);
        this.unionSongMetaReads.set(key, Promise.resolve());
      }
    }
    this.gameItems = asItems(payload.gameItems, "items");
    if (payload.catalogs) {
      const marks: UnionPresentationSnapshot["marks"] = {};
      for (const server of OFFICIAL_CATALOG_SERVERS) {
        const pin = payload.catalogs[this.unionResource()!]?.identities[server];
        if (!pin) continue;
        marks[server] = new Map(Object.entries(payload.sourceMarks[server] || {}).map(([name, path]) => [
          name, this.pinnedUnionAsset(`/runtime/${server}/${path.replace(/^runtime\//u, "")}`, pin),
        ]));
      }
      this.applyUnionPresentation(this.unionCollectionSnapshot(payload.catalogs, marks, this.unionPresentationScope()));
    } else {
      this.catalogDocument = (payload.document || {}) as Item;
      this.items = asItems(payload.document, this.profile.document);
      this.characters = asItems(payload.characters);
      this.bands = asItems(payload.bands);
      this.gameMarks = new Map(Object.entries(payload.marks).map(([name, path]) => [
        name, this.pinnedUnionAsset(`/runtime/${this.dataServer()}/${path.replace(/^runtime\//u, "")}`, payload.identity),
      ]));
      this.phase = "ready";
    }
    this.ensureBandSelection();
    if (this.isConnected && payload.catalogs?.songs) void this.enrichEventCollection(payload, config);
  }
  private async enrichEventCollection(payload: CatalogCollectionPayload, config: string): Promise<void> {
    const dto = payload.catalogs!.songs!;
    const scope = this.unionPresentationScope();
    const sources = Object.values(dto.identities).filter((identity) => identity && dto.entries.some((entry) => {
      const row = entry.perServer[identity.server]?.row;
      return row && needsEventSongRelease(row);
    }));
    if (!sources.length) return;
    const releases = Object.fromEntries(await Promise.all(sources.map(async (identity) => [identity!.server,
      await crossServerPublicCache().readEventSongReleases(identity!).catch(() => ({}))] as const)));
    if (!this.isConnected || this.unionPresentationScope() !== scope || this.unionCatalog !== dto) return;
    let changed = false;
    const entries = dto.entries.map((entry) => ({ ...entry, perServer: Object.fromEntries(Object.entries(entry.perServer).map(([server, variant]) => {
      if (!variant) return [server, variant];
      const row = withEventSongRelease(variant.row, releases[server] || {});
      changed ||= row !== variant.row;
      return [server, { ...variant, row }];
    })) }));
    if (changed) this.prepareCollection({ ...payload, catalogs: { ...payload.catalogs, songs: { ...dto, entries } } }, config);
  }
  async prepareEntity(payload: EntityPayload, config: string = this.config, signal?: AbortSignal): Promise<void> {
    const commit = await this.stageEntity(payload, config, false, signal);
    if (signal && (!this.isConnected || !this.catalogRequests.current(signal))) return;
    commit();
    if (signal) this.restoreDetailQuery();
    if (this.settings.chartPage && typeof window !== "undefined" && this.isConnected) await this.ensureChartPlayer();
  }
  async stageEntity(payload: EntityPayload, config: string = this.config, preserveInput = false, signal?: AbortSignal): Promise<() => void> {
    const identity = nativeMetaIdentity(payload), relatedSongs = payload.aux?.songs as Record<string, Item> | undefined;
    const frozenRates = payload.aux?.chartRates;
    if (payload.resource === "songs" && identity && frozenRates) {
      this.songRateSnapshots.set(this.songRateKey(identity, payload.id), frozenRates as NonNullable<import("./song-detail-rewards").SongSummaryRenderOptions["chartRates"]>);
      while (this.songRateSnapshots.size > 12) this.songRateSnapshots.delete(this.songRateSnapshots.keys().next().value!);
    }
    if (this.isConnected && identity && payload.resource === "events" && payload.item.story) {
      const stories = await crossServerPublicCache().readCollection("stories",identity).catch(() => ({}));
      payload = {...payload,item:withEventStoryVisibility(payload.item,stories,identity.server)};
    }
    if (this.isConnected && identity && ((payload.resource === "songs" && needsEventSongRelease(payload.item)) || Object.values(relatedSongs || {}).some(needsEventSongRelease))) {
      const releases = await crossServerPublicCache().readEventSongReleases(identity).catch(() => ({}));
      payload = { ...payload, item: payload.resource === "songs" ? withEventSongRelease(payload.item, releases) : payload.item,
        aux: { ...payload.aux, ...(relatedSongs ? { songs: withEventSongReleases(relatedSongs, releases) } : {}) } };
    }
    const settings = JSON.parse(config || "{}") as Config;
    const profile = profiles[settings.resource] ?? fallbackProfile;
    const card = ["member", "support"].includes(profile.presentation);
    const [skill, cards, rewards, systems, , acquisitionSources] = await Promise.all([
      card ? import("./shared/skill-text") : undefined,
      card ? import("./card-detail") : undefined,
      profile.presentation === "song" ? import("./song-detail-rewards") : undefined,
      profile.presentation === "system" ? import("./game-system-detail") : undefined,
      profile.presentation === "character" ? import("./character-detail-archive") : undefined,
      card && this.isConnected && payload.server && !payload.aux?.cardAcquisitionSources
        ? this.readCardAcquisitionSources(payload.item, payload.server, identity, signal)
        : undefined,
    ]);
    return () => {
      this.unionRequests.cancel();
      this.unionCatalog = undefined;
      this.unionCharacters = {};
      this.unionBands = {};
      this.unionMarks = {};
      for (const tokens of Object.values(this.unionFacetKeys)) tokens.clear();
      this.unionItems = new WeakMap();
      this.nativeReferenceRequests.cancel();
      this.nativeReference = undefined;
      this.settings = JSON.parse(config || "{}") as Config;

      this.profile = profiles[this.settings.resource] ?? fallbackProfile;
      this.selectedId = String(payload.id);
      this.payload = payload;
      this.nativeCatalogPin = nativeMetaIdentity(payload);
      this.catalogDocument = payload.document || {};
      this.items = [payload.item];
      this.characters = payload.characters || [];
      this.bands = payload.bands || [];
      this.gameItems = payload.gameItems || [];
      this.songMeta = payload.songMeta || {};
      this.songMetaPin =
        payload.server && payload.releaseId
          ? { server: payload.server, releaseId: payload.releaseId, sourceId: payload.sourceId }
          : undefined;
      this.songMetaProvision = Promise.resolve();
      this.detailAux = { ...(payload.aux || {}), ...(acquisitionSources ? { cardAcquisitionSources: acquisitionSources } : {}) };
      this.unionDetail = undefined;
      this.unionDetailBase = undefined;
      const cross = this.detailAux.crossServer as
        (Awaited<ReturnType<typeof fetchCrossServerDetail>> & { exclusive?: OfficialCatalogServer | null }) | undefined;
      if (
        cross?.schema === "haneoka-cross-server-detail-v1" &&
        cross.activeServer === payload.server &&
        cross.identity.server === payload.server &&
        cross.identity.releaseId === payload.releaseId &&
        (!payload.sourceId || cross.identity.sourceId === payload.sourceId) &&
        cross.fullSources.includes(cross.activeServer)
      ) {
        this.unionDetail = cross;
        this.unionDetailBase = payload.item;
        this.items = [{ ...payload.item, ...this.unionDetailRow(cross) }];
      }
      this.gameMarks.clear();
      for (const [logical, path] of Object.entries(payload.marks || {}))
        this.gameMarks.set(logical, payload.server && payload.releaseId ? this.pinnedUnionAsset(`/runtime/${this.dataServer()}/${path.replace(/^runtime\//u, "")}`, { server: payload.server, releaseId: payload.releaseId }) : `/runtime/${this.dataServer()}/${path.replace(/^runtime\//u, "")}`);
      this.selected = this.items[0];
      this.skillText = skill;
      this.cardDetail = cards;
      this.songDetailRewards = rewards;
      this.gameSystemDetail = systems;
      if (!preserveInput) this.gameSystemDetail?.initializeGameSystemDetail(this, payload.item);
      if (!preserveInput) this.initializeCardDetailState(payload.item);
      if (this.profile.presentation === "band-item" && !preserveInput)
        this.detailLevel = Math.max(
          1,
          ...(Array.isArray(payload.item.levels) ? (payload.item.levels as Item[]) : []).map((row) =>
            Number(row.level || 1),
          ),
        );
      this.phase = "ready";
      this.detailReady = true;
      if (typeof window !== "undefined" && this.isConnected && this.settings.nativeMetaReference)
        void this.loadNativeMetaReference(this.settings.nativeMetaReference);
      if (typeof window !== "undefined") void this.ensureUnionDetail(payload);
    };
  }
  get contentLocale() {
    return this.settings.locale;
  }
  get contentServer() {
    return this.dataServer();
  }
  relatedEntityHref(kind: ResourceKind, id: string, query?: Record<string, string>): string {
    return entityHref({
      server: this.dataServer(),
      locale: this.settings.locale as Locale,
      kind,
      id,
      query,
      ...(typeof window === "undefined" || !this.isConnected
        ? {}
        : { returnTo: returnStateFromLocation(location.pathname, location.search, kind) }),
    });
  }
  private async load() {
    this.songMissionRequests.cancel();
    this.songMissionSignal = undefined;
    this.songMissionBatches.clear();
    if (this.settings.entityContext && this.isProvider() && !this.selectedId) {
      this.phase = "error";
      this.setEntityReady(false);
      return;
    }
    this.unionRequests.cancel();
    this.unionCatalog = undefined;
    this.unionDetail = undefined;
    this.unionDetailBase = undefined;
    this.detailModulesProvision = undefined;
    this.unionCharacters = {};
    this.unionBands = {};
    this.unionMarks = {};
    for (const tokens of Object.values(this.unionFacetKeys)) tokens.clear();
    this.unionItems = new WeakMap();
    this.unionEntries.clear();
    this.nativeReferenceRequests.cancel();
    this.nativeReference = undefined;
    this.nativeCatalogPin = undefined;
    const signal = this.catalogRequests.begin();
    this.phase = "loading";
    this.setEntityReady(false);
    if (this.settings.entityContext && this.settings.resource === "events" &&
        document.getElementById(this.getAttribute("data-page-data") || "") &&
        !document.documentElement.dataset.contentVisibilityPolicy) {
      // Read the inline song and performer data under the initial visibility policy.
      await ensureContentVisibility();
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
    }
    const inline = readPageData<EntityPayload | CatalogCollectionPayload | ProviderCollectionPayload | ProviderEntityPayload>(this);
    if (inline?.schema === "haneoka-provider-entity-v1" && "detail" in inline &&
        inline.provider === this.settings.origin && inline.id === this.selectedId) {
      await this.prepareProviderEntity(inline, this.config);
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      this.restoreDetailQuery();
      this.setEntityReady(true);
      return;
    }
    if (this.settings.chartPage && this.isProvider()) {
      const entry = providerEntityFromUrl(navigationDocumentUrl());
      const payload = entry && await fetchJson<ProviderEntityPayload>(providerEntityJsonPath(entry), { signal }).catch(() => undefined);
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      if (payload?.schema === "haneoka-provider-entity-v1" && payload.resource === "songs" &&
          payload.provider === this.settings.origin && payload.id === this.selectedId) {
        try {
          await this.prepareProviderEntity(payload, this.config, signal);
          if (!this.isConnected || !this.catalogRequests.current(signal)) return;
          this.setEntityReady(true);
        } catch {
          if (!this.isConnected || !this.catalogRequests.current(signal)) return;
          this.phase = "error";
          this.setEntityReady(false);
        }
        return;
      }
    }
    if (inline?.schema === "haneoka-provider-collection-v1" && "provider" in inline &&
        inline.provider === this.settings.origin && inline.resource === this.settings.resource && !this.settings.entityContext) {
      this.prepareProviderCollection(inline, this.config);
      this.restoreLocationState();
      return;
    }
    if (inline?.schema === "haneoka-collection-payload-v1" &&
        "identity" in inline && inline.resource === this.settings.resource && inline.identity.server === this.dataServer() &&
        !this.settings.entityContext) {
      this.prepareCollection(inline, this.config);
      this.restoreLocationState();
      return;
    }
    if (inline?.schema === "haneoka-entity-payload-v1" && inline.item && inline.id === this.selectedId) {
      try {
        await this.prepareEntity(inline, this.config, signal);
        if (!this.isConnected || !this.catalogRequests.current(signal)) return;
        this.restoreDetailQuery();
        this.setEntityReady(true);
      } catch {
        if (!this.isConnected || !this.catalogRequests.current(signal)) return;
        this.phase = "error";
        this.setEntityReady(false);
      }
      return;
    }
    try {
      if (this.unionResource() && !this.settings.entityContext) {
        await this.loadUnionCollection(signal);
        return;
      }
      if (this.profile.presentation === "character") await import("./character-detail-archive");
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      const needsRelations = ["member", "support", "character", "comic", "stamp", "song", "band-item"].includes(
        this.profile.presentation,
      );
      // Character details embed the exact member/support/song tiles, so their
      // rarity, attribute and music-type marks are required there too.
      const needsGameMarks = ["member", "support", "song", "character", "system"].includes(this.profile.presentation);
      const needsItems = ["member", "support"].includes(this.profile.presentation);
      const [response, characters, bands, marks, gameItems] = await Promise.all([
        fetch(this.sourceUrl(this.profile.collection || this.settings.resource), {
          headers: { accept: "application/json" },
          signal,
        }),
        needsRelations
          ? fetch(this.sourceUrl("characters"), { headers: { accept: "application/json" }, signal })
          : null,
        needsRelations ? fetch(this.sourceUrl("bands"), { headers: { accept: "application/json" }, signal }) : null,
        // Game-sprite marks and item tables are release-only projections.
        needsGameMarks && !this.isProvider()
          ? fetch(this.sourceUrl("ui-marks"), { headers: { accept: "application/json" }, signal })
          : null,
        needsItems && !this.isProvider()
          ? fetch(this.sourceUrl("items"), { headers: { accept: "application/json" }, signal })
          : null,
      ]);
      if (!response.ok) throw new Error(String(response.status));
      const [document, characterData, bandData, itemData, markData] = await Promise.all([
        response.json(),
        characters?.ok ? characters.json() : [],
        bands?.ok ? bands.json() : [],
        gameItems?.ok ? gameItems.json() : [],
        marks?.ok ? marks.json() : {},
      ]);
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      let collectionDocument = document && typeof document === "object" ? (document as Item) : {};
      if (this.settings.resource === "events" && !this.isProvider()) {
        const ids = Object.keys((collectionDocument.entries || {}) as Item);
        const batches = new Map(ids.map((id, index) => [id, Math.floor(index / 32)]));
        collectionDocument = await eventArtworkIndex(
          collectionDocument,
          (id) => String(batches.get(id)),
          async (id) => {
            const url = new URL(this.sourceUrl("events"), location.origin);
            for (const key of ids.slice((batches.get(id) || 0) * 32, ((batches.get(id) || 0) + 1) * 32))
              url.searchParams.append("id", key);
            try {
              const batch = await fetchJson<{ items: Item }>(url.pathname + url.search, { signal });
              return batch.items;
            } catch {
              return null;
            }
          },
        );
      }
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      this.nativeCatalogPin = this.isProvider()
        ? undefined
        : nativeMetaIdentity({
            server: this.dataServer(),
            releaseId: response.headers.get("x-haneoka-release-id"),
            sourceId: response.headers.get("x-haneoka-source-id"),
          });
      this.catalogDocument = collectionDocument;
      this.items = asItems(collectionDocument, this.profile.document);
      this.characters = asItems(characterData);
      this.bands = asItems(bandData);
      this.facetCache = undefined;
      this.resultCache = undefined;
      this.gameItems = asItems(itemData, "items");
      this.gameMarks.clear();
      for (const [logical, path] of Object.entries(markData as Record<string, string>))
        this.gameMarks.set(logical, `/runtime/${this.dataServer()}/${path.slice("runtime/".length)}`);
      // A rail always has a destination selected.
      if (this.hasBandRail() && !this.bands.some((band) => Number(band.bandId || 0) === this.activeBand))
        this.activeBand = Number(this.railBands()[0]?.bandId || 0);
      if (this.selectedId) {
        const selected = this.itemForNativeId(this.selectedId);
        if (selected) {
          this.selected = selected;
          this.setEntityReady(false);
          void this.loadEntityDetail(selected);
        } else if (this.settings.entityContext) throw new Error("Entity is not present in this catalog release");
      }
      this.phase = "ready";
      this.restoreLocationState();
      if (this.settings.nativeMetaReference) void this.loadNativeMetaReference(this.settings.nativeMetaReference);
    } catch {
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      this.phase = "error";
      this.setEntityReady(false);
    }
  }
  /**
   * The payload omits the whole collection. Features that act on it from an
   * entity page (the song play queue) load it once, on first use, restoring
   * the state a collection-backed page had.
   */
  private collectionProvision?: Promise<void>;
  private ensureCollection(): Promise<void> {
    if (this.payload?.collection) {
      this.items = asItems(this.payload.collection, this.profile.document);
      this.facetCache = undefined;
      this.resultCache = undefined;
      return Promise.resolve();
    }
    const collectionUrl = this.payload?.collectionUrl;
    this.collectionProvision ??= fetch(collectionUrl || this.sourceUrl(this.profile.collection || this.settings.resource), {
      headers: { accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) return;
        const document = await response.json();
        const items = asItems(collectionUrl ? (document as ProviderCollectionPayload).document : document, this.profile.document);
        if (!items.length || !this.isConnected) return;
        this.items = items;
        this.facetCache = undefined;
        this.resultCache = undefined;
      })
      .catch(() => undefined);
    return this.collectionProvision;
  }
  /** Loads a list the payload deferred (large, only shown when its tab opens). */
  private deferredProvision = new Map<string, Promise<void>>();
  private deferredControllers = new Map<string, AbortController>();
  private deferredErrors = new Set<string>();
  requestDeferred(key: string) {
    const source = this.payload?.deferred?.[key];
    if (
      !source ||
      Object.hasOwn(this.detailAux, key) ||
      this.deferredProvision.has(key) ||
      this.deferredErrors.has(key)
    )
      return;
    const id = this.selectedId;
    const controller = new AbortController();
    this.deferredControllers.set(key, controller);
    const pending = cachedDetail(source.url, controller.signal)
      .then((value) => {
        if (!this.isConnected || controller.signal.aborted || this.selectedId !== id) return;
        this.detailAux = { ...this.detailAux, [key]: key === "voices" ? { entries: value } : value };
      })
      .catch(() => {
        if (this.isConnected && !controller.signal.aborted && this.selectedId === id) {
          this.deferredErrors.add(key);
          this.requestUpdate();
        }
      })
      .finally(() => {
        if (this.deferredProvision.get(key) === pending) this.deferredProvision.delete(key);
        if (this.deferredControllers.get(key) === controller) this.deferredControllers.delete(key);
      });
    this.deferredProvision.set(key, pending);
  }
  deferredFailed(key: string): boolean {
    return this.deferredErrors.has(key);
  }
  retryDeferred(key: string) {
    this.deferredErrors.delete(key);
    this.requestDeferred(key);
    this.requestUpdate();
  }
  deferredCount(key: string): number | undefined {
    return this.payload?.deferred?.[key]?.count;
  }
  private syncUrl() {
    const params = new URLSearchParams(location.search);
    const set = (key: string, value: string, fallback = "") =>
      value && value !== fallback ? params.set(key, value) : params.delete(key);
    set("q", this.query);
    if (this.shopComparison) {
      set("currency", this.comparisonCurrency().toUpperCase());
      set("metric", this.shopComparison.metric);
    }
    set("sort", this.sort, this.shopComparison ? "shopEfficiency" : this.profile.defaultSort);
    set("order", this.order, this.defaultSortOrder());
    set("view", this.view, this.profile.perDifficulty || this.shopComparison ? "table" : "grid");
    if (this.settings.resource === "song-meta") {
      set("view", this.metaChart ? "chart" : "", "");
      set("metaMode", this.metaMode, "live");
      set("metaTier", this.metaTier, "theory");
      set("metaBand", String(this.metaBand), "0");
      set("frontier", this.metaFrontier ? "1" : "", "");
      set("metaX", this.metaX, "level");
      for (const [key, value] of deckParams(this.deck)) set(key, value ?? "");
    }
    const bandRail = this.hasBandRail();
    if (bandRail) set("band", String(this.activeBand), "0");
    else params.delete("band");
    for (const key of ["character", "collectionBand", "type", "rarity", "category", "status", "kind"]) {
      const publicKey =
        key === "collectionBand"
          ? bandRail
            ? "collectionBand"
            : "band"
          : key === "type" && ["member", "support"].includes(this.profile.presentation)
            ? "cardType"
            : key === "type" && this.profile.presentation === "song"
              ? "musicType"
              : key;
      for (const candidate of new Set([
        key,
        publicKey,
        key === "type" ? "cardType" : "",
        key === "type" ? "musicType" : "",
      ]))
        if (candidate) params.delete(candidate);
      for (const value of this.facets[key] || []) params.append(publicKey, value);
    }
    for (const key of EXTRA_FILTERS) {
      params.delete(key);
      for (const value of this.facets[key] || []) params.append(key, value);
    }
    history.replaceState(history.state, "", `${location.pathname}${params.size ? `?${params}` : ""}${location.hash}`);
    this.locationStateUrl = `${location.pathname}${location.search}`;
  }
  /**
   * The rows this screen is showing, and the population they came from.
   *
   * Memoised on every input that affects it. Before this, each render ran the
   * full pipeline — and the text filter JSON.stringifies every record, so on
   * the 6,000-row card catalogue a single keystroke serialised the entire
   * collection several times over (render, then the app-bar sync, then the
   * play-all handler). The search field was the slowest thing on the site.
   */
  private resultCache?: { population: Item[]; key: string; items: Item[]; source: number };
  private results() {
    this.ensureBandSelection();
    const key = [
      prerenderViewKey(),
      this.items.length,
      this.query,
      this.sort,
      this.order,
      this.activeBand,
      this.settings.locale,
      this.shopComparison && [this.dataServer(), this.shopComparison.currency, this.shopComparison.metric].join("|"),
      this.selectedSongDifficulty,
      this.settings.resource === "song-meta" ? `${this.metaMode}|${this.metaTier}|${this.metaBand}|${this.metaFrontier}` : "",
      Object.keys(this.chartRates).join(","),
      JSON.stringify(this.facets),
    ].join("\u0000");
    if (this.resultCache?.population === this.items && this.resultCache.key === key && this.resultCache.items.length <= this.expandedItems().length)
      return this.resultCache;
    const value = this.computeResults();
    if (this.settings.resource === "song-meta" && this.metaFrontier && this.metaMode === "live" && this.hasChartRates())
      value.items = this.frontier(value.items);
    this.resultCache = { population: this.items, key, ...value };
    return this.resultCache;
  }
  private filtered() {
    return this.results().items;
  }
  /**
   * The browse population: songs themselves, or one row per difficulty for
   * the meta table. Each row narrows `difficulty` to its own chart and carries
   * the meta id (`<musicId>-<difficulty>`) and the row's difficulty index, so
   * sorting, filters and song-meta lookups resolve per row. Rows share one
   * search haystack per song by reference — stringifying every row whole would
   * serialise the collection once per difficulty.
   */
  private expandedCache?: { source: Item[]; rows: Item[] };
  private expandedItems(): Item[] {
    if (!this.profile.perDifficulty) return this.items;
    if (this.expandedCache?.source === this.items) return this.expandedCache.rows;
    const rows: Item[] = [];
    for (const song of this.items) {
      const difficulties = Array.isArray(song.difficulty) ? (song.difficulty as Item[]) : [];
      if (!difficulties.length) continue;
      const haystack = `${this.itemId(song)} ${this.itemTitle(song)} ${this.secondary(song)} ${JSON.stringify(song)}`;
      difficulties.forEach((row, index) => {
        const expanded = {
          ...song,
          difficulty: [row],
          metaId: `${this.itemId(song)}-${difficultyKey(row, index)}`,
          __difficultyIndex: index,
          __haystack: haystack,
        };
        const union = this.unionEntry(song);
        if (union) this.unionItems.set(expanded, union);
        rows.push(expanded);
      });
    }
    this.expandedCache = { source: this.items, rows };
    return rows;
  }
  private parsedQuery() {
    const aliases: CatalogQueryAlias[] = [];
    for (const kind of ["character", "band"] as const) {
      const key = kind === "character" ? "character" : "collectionBand";
      const field = kind === "character" ? "characterId" : "bandId";
      const union = kind === "character" ? this.unionCharacters : this.unionBands;
      if (this.unionCatalog) {
        for (const [server, records] of Object.entries(union))
          for (const [id, record] of records ?? []) {
            const token = `${server}:${id}`;
            aliases.push({ key, value: this.unionFacetKeys[key].get(token) || token, names: catalogQueryNames(record, kind) });
          }
      } else {
        for (const record of kind === "character" ? this.characters : this.bands)
          aliases.push({ key, value: String(record[field]), names: catalogQueryNames(record, kind) });
      }
    }
    return parseCatalogQuery(this.query, {
      game: this.settings.origin === "sekai" ? "sekai" : this.isProvider() ? "gbp" : "our-notes",
      kind: this.profile.presentation === "song" ? "song" : "card",
      aliases,
    });
  }
  private currentQuery(): { text: string; facets: CatalogQueryFacets } {
    const query: { text: string; facets: CatalogQueryFacets } = ["song", "member", "support"].includes(this.profile.presentation)
      ? this.parsedQuery() : { text: this.query, facets: {} };
    return { ...query, facets: { ...query.facets, gekisouMatch: query.facets.gekisouMatch?.length
      ? query.facets.gekisouMatch : this.facets.gekisouMatch?.length ? this.facets.gekisouMatch : ["only"] } };
  }
  private queryTextMatches(item: Item, text: string) {
    const needle = normalizeSearchText(text.trim(), this.settings.locale);
    if (!needle) return true;
    return normalizeSearchText(`${this.profile.presentation === "song" ? JSON.stringify([...this.songPerformer(item).names, ...this.songPerformer(item).portraits.map((p) => p.name), ...this.songPerformer(item).unresolvedNames]) : ""} ${
      typeof item.__haystack === "string" && item.__haystack ? item.__haystack
        : `${this.itemId(item)} ${this.itemTitle(item)} ${this.secondary(item)} ${JSON.stringify(item)}`
    }`, this.settings.locale).includes(needle);
  }
  private computeResults() {
    const query = this.currentQuery();
    const facets = intersectCatalogFacets(this.facets, query.facets);
    // A roster shows one band at a time, so that band is the population the
    // result count is measured against — not the whole catalogue.
    const source = this.shopComparison ? this.comparisonCatalog().rows : (this.hasBandRail()
      ? this.items.filter((item) => this.activeBand > 0 && Number(item.bandId) === this.activeBand)
      : this.expandedItems()).filter((item) => isContentListed(this.settings.resource, item, this.itemEntityId(item)));
    let items = source.filter((item) => this.matchesFacets(item, "", facets) && this.queryTextMatches(item, query.text));
    if (this.shopComparison) {
      const { prices } = this.comparisonCatalog();
      const currency = this.comparisonCurrency();
      this.shopScores.clear();
      for (const item of items) {
        const price = prices.get(item)?.[currency];
        const efficiency = shopEfficiency(item.starRewards as ShopStarRewards | undefined, price, this.shopComparison.metric);
        this.shopScores.set(item, { price, efficiency });
      }
      const ranked = [...this.shopScores.values()].filter(value => value.efficiency !== undefined)
        .sort((a, b) => b.efficiency! - a.efficiency!);
      let rank = 0;
      ranked.forEach((row, index) => {
        if (!index || row.efficiency !== ranked[index - 1].efficiency) rank = index + 1;
        row.rank = rank;
      });
    } else if (this.settings.resource === "shop" && (facets.shopServer?.length || facets.shopPayment?.length)) {
      items = items.map((item) => {
        const entry = this.unionEntry(item);
        const server = this.shopVariants(item, facets)[0]?.server;
        return entry && (server === "jp" || server === "intl") && server !== entry.displayServer
          ? this.unionPrimaryRow({ ...entry, displayServer: server }) : item;
      });
    }
    const direction = this.order === "asc" ? 1 : -1;
    const now = Date.now();
    const numeric = Boolean(this.shopComparison) || (this.profile.presentation === "song" &&
      ["level", "time", "nativeScore", "score", "eff", "bpm", "n", "nps", "sr", "justable", "justableRate", "luck", ...DECK_METRICS].includes(this.sort)) ||
      (this.profile.presentation === "system" && (["startAt", "endAt"].includes(this.sort) || this.sort.startsWith("starRewards.")));
    items.sort((a, b) => {
      if (this.sort === "availability") {
        const left = this.availabilityRank(a, now);
        const right = this.availabilityRank(b, now);
        const tie = this.itemId(b).localeCompare(this.itemId(a), "en", { numeric: true });
        return (left[0] - right[0] || left[1] - right[1] || tie) * direction;
      }
      return compareCatalogSort(this.sortValue(a), this.sortValue(b), {
        locale: this.settings.locale,
        order: this.order,
        leftId: this.itemId(a),
        rightId: this.itemId(b),
        numeric,
        text: value => this.displayValue(value),
      });
    });
    return { items, source: source.length };
  }
  private availabilityRank(item: Item, now: number): [number, number] {
    const region = this.windowRegion(item);
    const start = relativeTimestamp(item.startAt, region) ?? 0;
    const end = relativeTimestamp(item.endAt, region);
    if (end === undefined) return [1, -start];
    return end > now ? [0, end] : [2, -start];
  }
  private releaseTimestamp(item: Item) {
    if (this.isProvider() && "releaseAt" in item) {
      const release = Number(item.releaseAt || 0);
      return Number.isFinite(release) ? release : 0;
    }
    const value = item.releasedAt ?? item.publishedAt ?? item.publicStartAt ?? item.startAt;
    if (Array.isArray(value)) return Number(value.find((entry) => Number(entry) > 0) || 0);
    return Number(value || 0);
  }
  /** A rotating entry is in one of three states, measured against the wall clock. */
  private entryState(item: Item): "ongoing" | "upcoming" | "ended" {
    const now = Date.now();
    const region = this.windowRegion(item);
    const start = relativeTimestamp(item.startAt, region);
    const end = relativeTimestamp(item.endAt, region);
    if (start && start > now) return "upcoming";
    if (end && end <= now) return "ended";
    return "ongoing";
  }
  /** A sticker whose acquisition window has closed is retired, for good. */
  private isRetired(item: Item) {
    const value = item.closedAt;
    const closed = Number((Array.isArray(value) ? value.find((entry) => Number(entry) > 0) : value) || 0);
    return closed > 0 && closed < Date.now();
  }
  /** The shop row's price, as one line of text. */
  private shopPriceLabel(item: Item) {
    const payment = (item.payment || {}) as Item;
    const kind = shopPaymentKind(payment);
    if (kind === "ad") return this.label("watchAd", "Watch an ad");
    if (kind === "free") return uiText(this.settings.locale, "catalog.shop.paymentKinds.free");
    // Cash listings lead with the storefront price in the visitor's region's
    // currency (zh-Hans reads the NT$/HK$ tiers first); entries without a
    // regional price keep the game-currency emblem row or the headline.
    const regional = shopPriceLine(this.settings.locale, shopPaymentPrices(payment, this.itemSourceServer(item)));
    if (regional) return regional;
    const price = Number(payment.price || 0);
    if (price) {
      const amount = price.toLocaleString(this.settings.locale, { minimumFractionDigits: price % 1 ? 2 : 0 });
      const currencyImage = String(payment.currencyImage || "");
      // In-game currencies render like every other grant in the archive:
      // emblem ×amount. Cash has no emblem, so it stays word-amount.
      return currencyImage
        ? html`
            <span class="price-inline">
              <img src=${currencyImage} alt="" />
              ${this.localized(payment.currency)} ×${amount}
            </span>
          `
        : `${amount} ${this.localized(payment.currency)}`;
    }
    if (payment.storePurchase) return this.label("inAppPurchase", "In-app purchase");
    return this.systemRelativeSubtitle(item);
  }
  /** Only the existing window subtitle; table status and absolute fields stay unchanged. */
  systemRelativeSubtitle(item: Item) {
    const region = this.windowRegion(item);
    const start = relativeTimestamp(item.startAt, region);
    const end = relativeTimestamp(item.endAt, region);
    if (start !== undefined && end !== undefined && end < start) return this.label("unavailable", "Unavailable");
    if (start === undefined && end === undefined) {
      const state = this.entryState(item);
      return this.label(state, state === "upcoming" ? "Upcoming" : state === "ended" ? "Ended" : "Ongoing");
    }
    return relativeTimeWindow(this.settings.locale, start, end, {
      ongoing: this.label("ongoing", "Ongoing"),
    });
  }
  private windowRegion(item: Item): TimeRegion | undefined {
    if (!this.isProvider()) return;
    return TIME_REGIONS.find((region) => region === item.sourceServer) || (this.bestdoriRegion() as TimeRegion);
  }
  private scheduleRelativeTimeRefresh() {
    const collection = this.profile.presentation === "system" && !this.selected;
    const grid = collection && this.view === "grid";
    const timeOrder = collection && this.sort === "availability";
    const timeStatus = collection && Boolean(this.facets.status?.length);
    const recruitments =
      this.settings.resource === "events" && Array.isArray(this.selected?.recruitments)
        ? (this.selected.recruitments as Item[])
        : [];
    const acquisition = this.detailAux.cardAcquisitionSources as CardAcquisitionSource[] | undefined;
    const sourceRows = acquisition?.flatMap(source => source.resource === "announcement" ? [] : [source.row]) ?? [];
    const clear = () => {
      window.clearTimeout(this.relativeTimeClock);
      this.relativeTimeClock = 0;
      this.relativeTimeDeadline = 0;
      this.relativeTimeInputs = [];
      this.relativeTimeBoundaries = [];
      this.relativeTimeVisible = false;
    };
    if (!this.isConnected || (!grid && !timeOrder && !timeStatus && !recruitments.length && !sourceRows.length)) {
      clear();
      return;
    }
    const inputs = [
      this.items,
      this.selected,
      this.selected?.recruitments,
      acquisition,
      this.query,
      this.facets,
      this.sort,
      this.order,
      this.settings,
      this.view,
      this.resultCache,
    ];
    if (inputs.some((value, index) => value !== this.relativeTimeInputs[index])) {
      const displayed = collection ? this.filtered() : [];
      this.relativeTimeVisible = (grid && displayed.length > 0) || recruitments.length > 0 || sourceRows.length > 0;
      // An empty time-state filter still needs the next real source boundary
      // to reveal a newly matching row. It does not need minute-only repaints.
      const rows = [...(timeStatus ? this.items : displayed), ...recruitments, ...sourceRows];
      this.relativeTimeBoundaries = rows
        .filter((row) => {
          if (timeOrder || timeStatus || recruitments.includes(row)) return true;
          if (this.settings.resource === "challenge") return false;
          if (this.settings.resource !== "shop") return true;
          const payment = (row.payment || {}) as Item;
          return (
            !payment.advertisement &&
            !payment.storePurchase &&
            !Number(payment.price || 0) &&
            !shopPriceLine(this.settings.locale, shopPaymentPrices(payment, this.itemSourceServer(row)))
          );
        })
        .flatMap((row) => [
          relativeTimestamp(row.startAt, this.windowRegion(row)),
          relativeTimestamp(row.endAt, this.windowRegion(row)),
        ])
        .filter((at): at is number => at !== undefined);
      this.relativeTimeInputs = [...inputs.slice(0, -1), this.resultCache];
    }
    if (!this.relativeTimeBoundaries.length) {
      window.clearTimeout(this.relativeTimeClock);
      this.relativeTimeClock = 0;
      this.relativeTimeDeadline = 0;
      return;
    }
    const now = Date.now();
    const deadline = this.relativeTimeBoundaries.reduce(
      (next, at) => (at > now ? Math.min(next, at) : next),
      this.relativeTimeVisible ? now + 60_000 : Infinity,
    );
    if (!Number.isFinite(deadline)) {
      window.clearTimeout(this.relativeTimeClock);
      this.relativeTimeClock = 0;
      this.relativeTimeDeadline = 0;
      return;
    }
    // Other renders may shorten a pending boundary, but never postpone it.
    if (this.relativeTimeClock && this.relativeTimeDeadline <= deadline) return;
    window.clearTimeout(this.relativeTimeClock);
    this.relativeTimeDeadline = deadline;
    this.relativeTimeClock = window.setTimeout(
      () => {
        this.relativeTimeClock = 0;
        this.relativeTimeDeadline = 0;
        if (this.isConnected && document.visibilityState === "visible") {
          this.resultCache = undefined;
          this.requestUpdate();
        }
      },
      Math.max(1, Math.min(2_147_483_647, deadline - now)),
    );
  }
  systemStatusLabel(item: Item) {
    const state = this.entryState(item);
    const start = this.release(item.startAt);
    const end = this.release(item.endAt);
    if (state === "upcoming")
      return start ? `${this.label("starts", "Starts")}${separator()}${start}` : this.label("upcoming", "Upcoming");
    if (state === "ended") return this.label("ended", "Ended");
    return end ? `${this.label("ends", "Ends")}${separator()}${end}` : this.label("ongoing", "Ongoing");
  }
  entryKindLabel(item: Item) {
    const kind = String(item.kind || "");
    return kind ? this.label(kind, kind.replace(/([a-z])([A-Z])/g, "$1 $2")) : "";
  }
  private resolvedSkillName(item: Item, key: string) {
    const skills = item.resolvedSkills && typeof item.resolvedSkills === "object" ? (item.resolvedSkills as Item) : {};
    const raw = skills[key];
    const skill = Array.isArray(raw) ? (raw[0] as Item | undefined) : (raw as Item | undefined);
    return this.localized(skill?.skillName) || this.displayValue(skill?.id) || "";
  }
  private songMetaValue(item: Item, key: string) {
    if (DECK_METRICS.includes(key)) return this.deckValue(item, key);
    const metadata = this.itemSongMeta(item);
    if (!metadata) return Number.NaN;
    const song = metadata[String(item.musicId || "")] as Item | undefined;
    const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    const index = this.profile.perDifficulty
      ? Math.max(0, Number(item.__difficultyIndex ?? 0))
      : rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
    const difficulty = song?.[String(index)] as Item | undefined;
    const chart = difficulty?.chart as Item | undefined;
    if (!chart) return Number.NaN;
    if (key === "bpm") return Number(chart.firstBpm ?? chart.minBpm ?? chart.maxBpm);
    if (key === "n") return Number(chart.n ?? chart.noteCount ?? chart.canonicalNoteCount);
    if (this.settings.resource === "song-meta" && this.metaMode === "gekisou") {
      const gekisou = (difficulty?.gekisou as Item | undefined) || {};
      if (key === "score") return Number(gekisou.score ?? Number.NaN);
      if (key === "eff") return Number(gekisou.eff ?? Number.NaN);
      if (key === "justable") return Number(gekisou.justableTotal ?? Number.NaN);
      if (key === "justableRate") return Number(gekisou.justableRate ?? Number.NaN);
      if (key === "luck")
        return Number(
          (Array.isArray(gekisou.segments) ? (gekisou.segments as Item[]) : []).reduce(
            (total, segment) => total + Number(segment.luckExpected || 0),
            0,
          ) || Number.NaN,
        );
    }
    if (this.settings.resource === "song-meta" && this.metaTier !== "theory") {
      if (this.itemSourceServer(item) !== this.dataServer()) return Number.NaN;
      const profile =
        (chart.profiles as Record<string, Item> | undefined)?.[
          this.metaTier === "band" ? `band:${this.metaBand}` : "current"
        ] || {};
      if (key === "score" || key === "eff" || key === "sr")
        return profile[key] === null || profile[key] === undefined ? Number.NaN : Number(profile[key]);
    }
    return chart[key] === null || chart[key] === undefined ? Number.NaN : Number(chart[key]);
  }
  private orderRateCache = new WeakMap<Item, { deck: Deck; rows: unknown; rates: number[] }>();
  private songTimingSegments(item: Item): Array<GekisoTimingSegment | undefined> {
    const song = this.itemSongMeta(item)?.[String(item.musicId)] as Item | undefined;
    const difficulty = song?.[String(item.__difficultyIndex ?? 0)] as Item | undefined;
    const gekisou = difficulty?.gekisou as Item | undefined;
    const missions = songMissions(item);
    return asItems(gekisou?.segments).map((segment, index) => {
      const timing = segment.timing as GekisoTimingSegment | undefined;
      return missions[index] === "Combo" && (timing?.opening || timing?.ending) ? timing : undefined;
    });
  }
  /** This row's chart rates, its rank thresholds (solo in Live, the room total in Gekisou), and the Live deck's score
   * per unit of power in each skill order. */
  private deckChart(item: Item) {
    const rows = asItems(item.difficulty);
    const difficulty = this.profile.perDifficulty
      ? (rows[0]?.difficulty ?? item.__difficultyIndex)
      : (rows.find((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty)?.difficulty ??
        rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty));
    const table = this.chartRates[this.itemSourceServer(item) as OfficialCatalogServer];
    const rates = table?.charts[`${item.musicId}:${difficulty}`];
    if (!table || !rates) return null;
    const required = (rankId: number) => {
      const rank = rates.ranks.find(([id]) => id === rankId);
      return !rank ? Number.NaN : this.metaMode === "gekisou" ? roomRequiredScore(rank[2], this.deck.room) : rank[1];
    };
    let cached = this.orderRateCache.get(item);
    if (cached?.deck !== this.deck || cached.rows !== rates) {
      cached = { deck: this.deck, rows: rates, rates: slotOrderRates(liveWeights(rates, this.deck.great / 100, table.greatFactor), this.deck.slots) };
      this.orderRateCache.set(item, cached);
    }
    return { table, rates, required, orders: cached.rates };
  }
  private chartRatesRequested = new Set<string>();
  /** The songs table's rank thresholds and power need the chart rates song analysis embeds; load them on demand. */
  private loadSongChartRates() {
    const server = this.dataServer() as OfficialCatalogServer;
    if (
      this.settings.resource !== "songs" || this.settings.entityContext || this.chartRates[server] ||
      this.chartRatesRequested.has(server) || (this.view !== "table" && !DECK_METRICS.includes(this.sort)) ||
      !OFFICIAL_CATALOG_SERVERS.includes(server)
    ) return;
    this.chartRatesRequested.add(server);
    void fetch(`/data/chart-rates/${server}.json`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((table: ChartRateTable) => {
        this.chartRates = { ...this.chartRates, [server]: table };
        this.metaView = { ...this.metaView };
        this.requestUpdate();
      })
      .catch(() => this.chartRatesRequested.delete(server));
  }
  /** The chosen event, or the latest one that has started. */
  private deckEvent(table: ChartRateTable) {
    if (this.deck.event) return table.events.find((event) => event.id === this.deck.event) ?? null;
    const now = Date.now();
    const started = table.events.filter((event) => event.startAt !== null && event.startAt <= now);
    return (started.length ? started : table.events).sort((a, b) => (b.startAt ?? 0) - (a.startAt ?? 0))[0] ?? null;
  }
  private frontier(items: Item[]): Item[] {
    const rows = items
      .map((item) => ({ item, live: this.deckValue(item, "deckScore"), minute: this.deckValue(item, "deckPerMinute") }))
      .filter((row) => Number.isFinite(row.live) && Number.isFinite(row.minute))
      .sort((a, b) => b.live - a.live || b.minute - a.minute);
    const kept = new Set<Item>();
    let best = -Infinity;
    for (const row of rows) {
      if (row.minute > best) kept.add(row.item);
      best = Math.max(best, row.minute);
    }
    return items.filter((item) => kept.has(item));
  }
  hasEventRates(): boolean {
    return Boolean(this.chartRates[this.dataServer() as OfficialCatalogServer]?.events.length);
  }
  hasChartRates(): boolean {
    return Object.keys(this.chartRates).length > 0;
  }
  private setDeck(change: Partial<Deck>) {
    this.deck = { ...this.deck, ...change };
    rememberDeck(this.deck);
    this.resultCache = undefined;
    this.metaView = { ...this.metaView };
    this.requestUpdate();
    this.syncUrl();
  }
  private renderDeckSettings() {
    if (this.settings.resource !== "song-meta" || !this.hasChartRates()) return nothing;
    const text = (key: string, fallback: string) => this.label(`catalog.analysis.fields.${key}`, fallback);
    const players = [1, 2, 3, 4, 5].map((value) => ({ value: String(value), label: String(value) }));
    const choice = (key: string, fallback: string, value: number, options: { value: string; label: string }[], field: "rank" | "room") =>
      filterGroup(
        text(key, fallback),
        segmented({ label: text(key, fallback), value: String(value), grow: true, options, onSelect: (next) => this.setDeck({ [field]: Number(next) }) }),
      );
    if (this.metaMode === "gekisou") return choice("deckRoom", "Players in room", this.deck.room, players, "room");
    const number = (value: number, name: string, max: number, step: string, apply: (value: number) => void) =>
      numberField({ label: name, value: Math.round(value * 100) / 100, min: 0, max, step: Number(step),
        commitOnChange: true, onInput: apply });
    const slot = (index: number, change: Partial<DeckSlot>) =>
      this.setDeck({ slots: this.deck.slots.map((entry, at) => (at === index ? { ...entry, ...change } : entry)) });
    return html`
      ${filterGroup(
        text("deck", "Deck"),
        html`
          <div class="filter-range filter-range--single">
            ${number(this.deck.power, text("deckPower", "Power"), 99999999, "1", (value) => value >= 1 && this.setDeck({ power: Math.round(value) }))}
          </div>
        `,
      )}
      ${filterGroup(
        text("deckSkills", "Score skills (%)"),
        html`
          <div class="filter-range filter-range--five">
            ${this.deck.slots.map((entry, index) =>
              number(entry.score + entry.perfect, String(index + 1), 1000, "any", (value) =>
                slot(index, entry.perfect && !entry.score ? { perfect: value } : { score: value, perfect: 0 }),
              ),
            )}
          </div>
        `,
      )}
      ${filterGroup(
        text("deckExtension", "Snap skill extension (s)"),
        html`
          <div class="filter-range filter-range--five">
            ${this.deck.slots.map((entry, index) =>
              number(entry.extensionMs / 1000, String(index + 1), 6, "0.25", (value) => slot(index, { extensionMs: Math.round(value * 4) * 250 })),
            )}
          </div>
        `,
      )}
      ${filterGroup(
        text("deckPlay", "Play"),
        html`
          <div class="filter-range">
            ${number(this.deck.great, text("deckGreat", "Great (%)"), 100, "1", (value) => this.setDeck({ great: Math.round(value) }))}
            ${number(this.deck.overhead, text("deckOverhead", "Time between plays (s)"), 600, "1", (value) => this.setDeck({ overhead: Math.round(value) }))}
          </div>
        `,
      )}
      ${this.renderDeckEvent(text)}
      ${filterGroup(
        text("frontier", "Charts"),
        segmented({
          label: text("frontier", "Charts"),
          value: this.metaFrontier ? "frontier" : "all",
          grow: true,
          options: [
            { value: "all", label: this.label("all", "All") },
            { value: "frontier", label: text("frontierOnly", "Not outclassed") },
          ],
          onSelect: (value) => {
            this.metaFrontier = value === "frontier";
            this.resultCache = undefined;
            this.requestUpdate();
            this.syncUrl();
          },
        }),
      )}
      ${this.metaChart ? this.renderMetaAxis(text) : nothing}
      ${choice("deckRank", "Target rank", this.deck.rank, DECK_RANKS.map(([value, name]) => ({ value: String(value), label: name })), "rank")}
    `;
  }
  private metaNumeric() {
    return ["score", "eff", "time", "bpm", "n", "nps", "sr", "justable", "justableRate", "luck", "nativeScore", ...DECK_METRICS];
  }
  private renderMetaAxis(text: (key: string, fallback: string) => string) {
    const options = [
      { value: "level", label: this.label("level", "Level") },
      ...this.sortOptions().filter((option) => this.metaNumeric().includes(option.value)),
    ];
    return filterGroup(
      text("scatterX", "Horizontal axis"),
      html`
        <md-outlined-select
          label=${text("scatterX", "Horizontal axis")}
          value=${this.metaX}
          @change=${(event: Event) => {
            this.metaX = (event.target as HTMLSelectElement).value || "level";
            this.requestUpdate();
            this.syncUrl();
          }}
        >
          ${options.map(
            (option) => html`
              <md-select-option value=${option.value} ?selected=${option.value === this.metaX}>
                <div slot="headline">${option.label}</div>
              </md-select-option>
            `,
          )}
        </md-outlined-select>
      `,
    );
  }
  private renderDeckEvent(text: (key: string, fallback: string) => string) {
    const table = this.chartRates[this.dataServer() as OfficialCatalogServer];
    if (!table?.events.length) return nothing;
    const current = this.deckEvent(table);
    const events = [...table.events].sort((a, b) => (b.startAt ?? 0) - (a.startAt ?? 0));
    const field = (key: "boosts" | "pointBonus" | "itemBonus", name: string, max: number) =>
      numberField({ label: name, value: this.deck[key], min: 0, max, commitOnChange: true,
        onInput: (value) => this.setDeck({ [key]: Math.round(value) }) });
    return filterGroup(
      text("deckEvent", "Event"),
      html`
        <div class="stack stack--tight">
          <md-outlined-select
            label=${text("deckEvent", "Event")}
            value=${String(current?.id ?? "")}
            @change=${(event: Event) => this.setDeck({ event: Number((event.target as HTMLSelectElement).value) || 0 })}
          >
            ${events.map(
              (event) => html`
                <md-select-option value=${String(event.id)} ?selected=${event.id === current?.id}>
                  <div slot="headline">${this.localized(event.title) || `#${event.id}`}</div>
                </md-select-option>
              `,
            )}
          </md-outlined-select>
          <div class="filter-range">
            ${field("boosts", text("deckBoosts", "Boosts per live"), 10)}
            ${field("pointBonus", text("deckPointBonus", "Event point bonus (%)"), 100000)}
            ${field("itemBonus", text("deckItemBonus", "Event item bonus (%)"), 100000)}
          </div>
        </div>
      `,
    );
  }
  private deckValue(item: Item, key: string): number {
    const chart = this.deckChart(item);
    if (!chart) return Number.NaN;
    const rank = RANK_METRICS.indexOf(key);
    if (rank >= 0) return chart.required(rank + 3);
    if (this.metaMode === "gekisou") return Number.NaN;
    const { power } = this.deck;
    const { notes, ranks } = chart.rates;
    const mean = (value: (rate: number) => number) => chart.orders.reduce((sum, rate) => sum + value(rate), 0) / chart.orders.length;
    const seconds = () => this.songMetaValue(item, "time");
    if (key === "deckScore") return Math.floor(mean((rate) => power * rate));
    if (key === "deckSkip") return Math.floor(power * chart.rates.skip);
    if (key === "deckPerMinute") return seconds() > 0 ? Math.floor((mean((rate) => power * rate) * 60) / (seconds() + this.deck.overhead)) : Number.NaN;
    if (EVENT_METRICS.includes(key)) {
      const event = this.deckEvent(chart.table);
      if (!event) return Number.NaN;
      const boost = chart.table.boosts.find(([consumed]) => consumed === this.deck.boosts);
      const [rate, itemRate] = this.deck.boosts && boost ? [boost[1], boost[2]] : [1, 1];
      const perPlay = mean((orderRate) => {
        const reached = soloRank(ranks, certainScore(power, orderRate, notes));
        return key === "eventItemsHour"
          ? eventLiveItems(event.items, reached, this.deck.itemBonus, itemRate)
          : eventLivePoints(event.points.find(([id]) => id === reached)?.[1] ?? 0, this.deck.pointBonus, rate);
      });
      if (key === "eventPoints") return perPlay;
      return seconds() > 0 ? (perPlay * 3600) / (seconds() + this.deck.overhead) : Number.NaN;
    }
    const target = chart.required(this.deck.rank);
    if (!Number.isFinite(target)) return Number.NaN;
    if (key === "deckReach") return slotReach(target, power, chart.orders, notes);
    const need = slotPowerNeeded(target, chart.orders, notes);
    return key === "deckPower" ? need.mean : need.every;
  }
  songListMeta(item: Item, key: string) {
    if (key === "nativeScore") {
      const native = this.nativeSongScore(item);
      return native === null || native === undefined
        ? "—"
        : native.toLocaleString(this.settings.locale, { maximumFractionDigits: 2 });
    }

    const value = this.songMetaValue(item, key);
    if (EVENT_METRICS.includes(key) && Number.isFinite(value))
      return value.toLocaleString(this.settings.locale, { maximumFractionDigits: key === "eventPoints" ? 1 : 0 });
    if (key === "deckReach" && Number.isFinite(value))
      return value.toLocaleString(this.settings.locale, { style: "percent", maximumFractionDigits: 1 });
    if (!Number.isFinite(value))
      return this.metaTier !== "theory" && ["score", "eff", "sr"].includes(key)
        ? this.label("unavailable", "Unavailable")
        : "—";
    if (key === "time") {
      const seconds = Math.max(0, Math.round(value));
      return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    }
    // Score factor and efficiency are fractions; the table reads them the same
    // way the song detail does, as whole percent.
    if (key === "score" || key === "eff" || key === "sr" || key === "justableRate")
      return `${(value * 100).toLocaleString(this.settings.locale, { maximumFractionDigits: 0 })}%`;
    if (key === "nps") return value.toFixed(2);
    return Math.round(value).toLocaleString();
  }
  private sortValue(item: Item): unknown {
    if (this.shopComparison) return this.sort === "shopPrice" ? this.shopScores.get(item)?.price : this.shopScores.get(item)?.efficiency;
    if (this.sort === "nativeScore") return this.nativeSongScore(item) ?? Number.NaN;
    if (this.sort === "id") return this.itemId(item);
    if (this.sort === "title") return this.itemTitle(item);
    if (this.sort === "rarity" && !this.isProvider()) return cardRarityRank(item.rarity);
    if (this.sort === "character") return Number(item.characterId || this.itemCharacterIds(item)[0] || 0);
    if (this.sort === "characters") return this.itemCharacterIds(item)[0] || 0;
    if (this.sort === "band")
      return this.profile.presentation === "song"
        ? this.itemArtist(item)
        : Number(item.bandId || this.itemBandIds(item)[0] || 0);
    if (this.sort === "cardType" || this.sort === "musicType") return Number(item[this.sort] || 0);
    if (this.sort === "performance" || this.sort === "technique" || this.sort === "visual")
      return this.stat(item, this.sort);
    if (this.sort === "total") return this.total(item);
    if (this.sort === "leaderSkill") return this.resolvedSkillName(item, "leader");
    if (this.sort === "liveSkill") return this.resolvedSkillName(item, "live");
    if (this.sort === "supportSkill") return this.resolvedSkillName(item, "support");
    if (this.sort === "gekisouSupportSkill") return this.resolvedSkillName(item, "gekisouSupport");
    if (this.sort === "gekisouSkill")
      return this.resolvedSkillName(item, this.profile.presentation === "support" ? "gekisouSupport" : "gekisou");
    if (this.sort === "type") return this.localized(item.type ?? item.itemTypeName);
    if (this.sort === "release") return this.releaseTimestamp(item);
    if (this.sort === "startAt" || this.sort === "endAt")
      return relativeTimestamp(item[this.sort], this.windowRegion(item)) ?? Number.NaN;
    if (this.sort === "subtitle") return this.localized(item.subTitle);
    if (this.sort === "category")
      return Number((Array.isArray(item.musicCategories) ? item.musicCategories[0] : 99) || 99);
    if (this.sort === "lyrics") return this.localized(item.lyricist);
    if (this.sort === "arrangement") return this.localized(item.arranger);
    if (["time", "score", "eff", "bpm", "n", "nps", "sr", "justable", "justableRate", "luck", ...DECK_METRICS].includes(this.sort))
      return this.songMetaValue(item, this.sort);
    if (this.sort === "level") {
      const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
      const row = this.profile.perDifficulty
        ? rows[0]
        : rows.find((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
      return Number(row?.sortLevel ?? row?.displayLevel ?? row?.playLevel ?? Number.NaN);
    }
    if (this.sort === "levels") return Array.isArray(item.levels) ? item.levels.length : 0;
    if (this.sort === "order") return Number(item.displayOrder ?? item.order ?? item.sortOrder ?? this.itemId(item));
    return this.displayValue(readPath(item, this.sort));
  }
  private ensureSongMeta() {
    if (this.profile.presentation !== "song") return;
    if (this.profile.perDifficulty || this.view === "table" || this.filtersOpen || this.facets.gekisouType?.length || this.parsedQuery().facets.gekisouType?.length)
      this.ensureSongMissions();
    // The meta table reads per-chart metrics on every row, so it always needs
    // the join; the songs table only needs it for the table view, filters, or
    // a metric sort.
    if (
      !this.profile.perDifficulty &&
      this.view !== "table" &&
      !this.filtersOpen &&
      !["time", "score", "eff", "bpm", "n", "nps", "sr"].includes(this.sort)
    )
      return;
    for (const server of OFFICIAL_CATALOG_SERVERS) {
      const identity = this.unionCatalog?.identities[server];
      if (!identity || server === this.dataServer()) continue;
      const key = JSON.stringify(identity);
      if (this.unionSongMetaReads.has(key)) continue;
      const read = crossServerPublicCache()
        .readCollection("song-meta", identity)
        .then(
          (value) => {
            this.unionSongMeta.set(key, value as Item);
            while (this.unionSongMeta.size > 12) this.unionSongMeta.delete(this.unionSongMeta.keys().next().value!);
            this.expandedCache = undefined;
            this.resultCache = undefined;
            this.requestUpdate();
          },
          () => {
            this.unionSongMetaReads.delete(key);
          },
        );
      this.unionSongMetaReads.set(key, read);
      while (this.unionSongMetaReads.size > 12)
        this.unionSongMetaReads.delete(this.unionSongMetaReads.keys().next().value!);
    }
    this.songMetaProvision ??= fetch(this.songMetaUrl(), { headers: { accept: "application/json" } }).then(
      async (response) => {
        await this.readSongMeta(response);
        this.resultCache = undefined;
        this.requestUpdate();
      },
      () => {
        this.songMeta = {};
      },
    );
  }
  private performerRegistries = new Map<
    string,
    { characters: unknown; bands: unknown; portraits: unknown; identity: string; registry: PerformerRegistry }
  >();
  private performerPortraits?: PerformerPortrait[];
  private async loadPerformerPortraits() {
    try {
      const source = await loadPlaylistCatalogSource("our-notes", this.dataServer());
      if (!this.isConnected || this.settings.origin !== "bestdori") return;
      this.performerPortraits = auditedCryChicPortraits(source);
      this.performerRegistries.clear();
      this.facetCache = undefined;
      this.resultCache = undefined;
      this.requestUpdate();
    } catch {
      /* Source names remain available when a portrait archive is unavailable. */
    }
  }
  songPerformer(item: Item): SongPerformer {
    const provider = this.isProvider();
    const game = this.settings.origin === "sekai" ? "sekai" : provider ? "gbp" : "our-notes";
    const server = provider ? this.bestdoriRegion() : this.itemSourceServer(item);
    const characters = provider
      ? this.characters
      : (this.unionCharacters[server as OfficialCatalogServer] ?? this.characters);
    const bands = provider ? this.bands : (this.unionBands[server as OfficialCatalogServer] ?? this.bands);
    const entry = this.unionEntry(item);
    const pin = provider
      ? undefined
      : entry
        ? entry.perServer[entry.displayServer]?.identity
        : this.nativeCatalogPin?.server === server
          ? this.nativeCatalogPin
          : undefined;
    const identity = JSON.stringify([game, server, pin?.releaseId, pin?.sourceId]);
    const cached = this.performerRegistries.get(server);
    if (
      cached?.characters === characters &&
      cached.bands === bands &&
      cached.portraits === this.performerPortraits &&
      cached.identity === identity
    )
      return resolveSongPerformer(item, cached.registry);
    const rows = (source: unknown, id: string) =>
      source instanceof Map
        ? (source as Map<number, Item>)
        : new Map(asItems(source).map((row) => [Number(row[id]), row]));
    const registry: PerformerRegistry = {
      game,
      server,
      sourceId: pin?.server === server ? pin.sourceId : undefined,
      characters: rows(characters, "characterId"),
      bands: rows(bands, "bandId"),
      portraitFallbacks: this.performerPortraits,
    };
    this.performerRegistries.set(server, { characters, bands, portraits: this.performerPortraits, identity, registry });
    return resolveSongPerformer(item, registry);
  }
  private itemCharacterIds(item: Item) {
    if (this.profile.presentation === "song") return this.songPerformer(item).participantCharacterIds;
    return [
      ...new Set(
        (Array.isArray(item.characterIds)
          ? item.characterIds
          : Array.isArray(item.characters)
            ? item.characters
            : item.characterId
              ? [item.characterId]
              : Array.isArray(item.vocalCharacterIds)
                ? item.vocalCharacterIds
                : []
        )
          .map(Number)
          .filter(Boolean),
      ),
    ];
  }
  private itemBandIds(item: Item) {
    const direct = Array.isArray(item.bandIds) ? item.bandIds.map(Number) : item.bandId ? [Number(item.bandId)] : [];
    if (this.profile.presentation === "song") return this.songPerformer(item).bandIds;
    return [
      ...new Set([
        ...direct,
        ...this.itemCharacterIds(item)
          .map((id) => Number(this.itemCharacter(item, id)?.bandId || 0))
          .filter(Boolean),
      ]),
    ];
  }
  private creditKey(value: unknown) {
    const values = Array.isArray(value) ? value : [value];
    return String(values.find((entry) => typeof entry === "string" && entry.trim()) || "").normalize("NFKC");
  }
  /**
   * One facet value per credited person, read from the current language's
   * slot. A joint credit is one line — "A・B（…）", "A / B", "A × B",
   * "Lady Gaga,Andrew Watt" — so the composer, lyricist and arranger filters
   * split it on the separators those lines actually use and drop the
   * parenthesised affiliation, making each writer selectable on their own.
   * Whitespace alone never splits: "BUMP OF CHICKEN" stays whole. A middle
   * dot between katakana-only segments is a transliterated artist's own name
   * ("アイナ・ジ・エンド"), not a join, and stays whole too.
   */
  private creditMembers(value: unknown): string[] {
    const text = resolveLocalizedText(value, this.settings.locale).text.normalize("NFKC");
    if (!text) return [];
    const members: string[] = [];
    const push = (part: string) => {
      const member = part.trim();
      if (member && !members.includes(member)) members.push(member);
    };
    const lines = text
      .replace(/([（(])[^（）()]*[)）]/g, "")
      .split(/\s*[、，,;；/／×＋+&＆]\s*|\s+(?:x|feat\.?|with|from)\s+/giu);
    for (const line of lines) {
      if (!line) continue;
      // Katakana with dots is one transliterated name; anything else joins
      // writers on the middle dot.
      if (/^[\u30A1-\u30FC・]+$/u.test(line)) push(line);
      else for (const part of line.split(/\s*・\s*/u)) push(part);
    }
    return members;
  }
  itemArtistContent(item: Item) {
    if (this.profile.presentation === "song") {
      const names = this.songPerformer(item).names;
      if (names.length) return localizedList(names, this.settings.locale);
    }
    for (const value of [item.artistName, item.bandName])
      if (this.localized(value)) return localizedContent(value, this.settings.locale);
    return localizedList(
      this.itemBandIds(item).map((id) => this.itemBand(item, id)?.bandName),
      this.settings.locale,
    );
  }
  private tileDescriptionContent(item: Item, kind: Presentation = this.profile.presentation) {
    if (kind === "song") return this.itemArtistContent(item);
    if (kind === "member" || kind === "support") {
      return catalogCharacterRelationship(this.itemCharacterIds(item), this.settings.locale, (id) =>
        this.itemCharacter(item, id),
      ).content;
    }
    return this.tileDescription(item);
  }
  private itemArtist(item: Item) {
    if (this.profile.presentation === "song") {
      const names = this.songPerformer(item).names;
      if (names.length) return this.formatList(names.map((name) => this.localized(name)));
    }
    return (
      this.localized(item.artistName) ||
      this.localized(item.bandName) ||
      this.formatList(this.itemBandIds(item).map((id) => this.localized(this.itemBand(item, id)?.bandName))) ||
      "—"
    );
  }
  private facetToken(item: Item, id: number, key: "character" | "collectionBand" = "character"): string {
    if (!this.unionEntry(item)) return String(id);
    const token = `${this.itemSourceServer(item)}:${id}`;
    return this.unionFacetKeys[key].get(token) || token;
  }
  private facetEntity(value: string, kind: "character" | "band"): Item | undefined {
    const match = /^(jp|intl):(\d+)$/u.exec(value);
    if (match)
      return (kind === "character" ? this.unionCharacters : this.unionBands)[match[1] as OfficialCatalogServer]?.get(
        Number(match[2]),
      );
    return kind === "character" ? this.character(Number(value)) : this.band(Number(value));
  }
  private cardAcquisition(item: Item) {
    if (this.isProvider() || !["member", "support"].includes(this.profile.presentation)) return undefined;
    return CARD_ACQUISITIONS.find((kind) => item.type === kind);
  }
  private cardAcquisitionLabel(kind: (typeof CARD_ACQUISITIONS)[number]) {
    return uiText(this.settings.locale, `catalog.cards.acquisition.${kind}`);
  }
  private readCardAcquisitionSources(item: Item, server: ReleaseServer, identity?: NativeMetaIdentity, signal?: AbortSignal) {
    const cache = crossServerPublicCache();
    return loadCardAcquisitionSources(item, (resource) => {
      if (identity && identity.server === server && isPublicReleaseServer(server))
        return readCardAcquisitionCatalogue(resource, identity, {
          readIdentity: source => cache.readIdentity(source, signal),
          readCollection: (name, source) => cache.readCollection(name, source, signal),
        }).catch(() => undefined);
      const path = catalogUrl(resource, "", server);
      return cachedDetail(path, signal).catch(() => undefined);
    });
  }
  private renderCardAcquisitionSources(item: Item) {
    if (this.isProvider() || !["member", "support"].includes(this.profile.presentation)) return nothing;
    const labels = {
      events: "navigation.events", gacha: "navigation.gacha", exchange: "navigation.exchange",
      passes: "navigation.systemNavPasses", "login-campaigns": "navigation.loginCampaigns", shop: "navigation.shop",
    } as const;
    const server = this.unionDetail?.activeServer ?? this.itemSourceServer(item);
    const sources = (this.detailAux.cardAcquisitionSources as CardAcquisitionSource[] | undefined) ?? [];
    const groups = new Map<CardAcquisitionSource["resource"], TemplateResult[]>();
    const announcement = uiText(this.settings.locale, "catalog.cards.acquisition.announcement");
    for (const source of sources) {
      let rendered: TemplateResult;
      if (source.resource === "announcement") {
        const url = new URL(source.id);
        const route = url.hostname === "haneoka.org" ? parseAnnouncementRoute(url.pathname) : undefined;
        const locale = this.settings.locale;
        rendered = announcementLink({
          title: source.title, language: "ja", locale, label: announcement, startAt: source.startAt,
          href: route ? announcementPath(route.server, isLocale(locale) ? locale : route.locale, route.id) : source.id,
          external: !route,
        });
      } else {
        const kind = resourceKindForCollection(source.resource);
        if (!kind) continue;
        const href = resourcePath({ server, kind, locale: this.settings.locale as Locale, id: source.id });
        const pin = this.nativeCatalogPin?.server === server ? this.nativeCatalogPin : undefined;
        rendered = this.renderSystemTile(source.row, source.resource, { href }, pin);
      }
      const group = groups.get(source.resource) ?? [];
      group.push(rendered);
      groups.set(source.resource, group);
    }
    return html`
      <section class="detail-section" id="card-acquisition">
        ${renderDetailSectionHeading(uiText(this.settings.locale, "catalog.cards.acquisition.label"), "rewards", { level: 2 })}
        <div class="stack">
          <span>${this.cardAcquisitionLabel(this.cardAcquisition(item) ?? "unknown")}</span>
          ${[...groups].map(([resource, tiles]) => html`
            <div class="stack">
              ${groups.size > 1 ? html`<h3 class="detail-section-title">${resource === "announcement" ? announcement : uiText(this.settings.locale, labels[resource])}</h3>` : nothing}
              ${resource === "announcement"
                ? html`<ul class="list stack">${tiles.map(link => html`<li>${link}</li>`)}</ul>`
                : html`<div class="collection collection--system">${tiles}</div>`}
            </div>
          `)}
          ${!groups.size && asItems(item.acquisitionSources).length ? html`<span>${this.label("unavailable", "Unavailable")}</span>` : nothing}
        </div>
      </section>
    `;
  }
  private shopVariants(item: Item, facets?: CatalogQueryFacets) {
    const entry = this.unionEntry(item);
    const variants = entry && !this.shopComparison
      ? [entry.displayServer, ...entry.sourceIds.filter((server) => server !== entry.displayServer)]
          .map((server) => ({ server, payment: (entry.perServer[server]?.row.payment ?? {}) as Item }))
      : [{ server: this.itemSourceServer(item), payment: (item.payment ?? {}) as Item }];
    return variants.filter(({ server, payment }) =>
      (!facets?.shopServer?.length || facets.shopServer.includes(server))
      && (!facets?.shopPayment?.length || facets.shopPayment.includes(shopPaymentKind(payment))));
  }
  private facetValues(item: Item, key: string, facets?: CatalogQueryFacets): string[] {
    if (this.settings.resource === "shop" && (key === "shopServer" || key === "shopPayment")) {
      return this.shopVariants(item, facets).map(({ server, payment }) => key === "shopServer" ? server : shopPaymentKind(payment));
    }
    if (this.settings.resource === "chat-customizations" && key === "kind") return [String(item.kind)];
    const skillTypes = skillFacetValues(item, key);
    if (skillTypes) return skillTypes;
    if (key === "gekisouType") {
      const missions = songMissions(item);
      return [...new Set(missions.filter(Boolean)), ...(missions.length === 3 && missions.every(Boolean) && new Set(missions).size > 1 ? ["Mix"] : [])];
    }
    if (key === "gekisouTiming") return [...new Set(this.songTimingSegments(item).flatMap((timing) =>
      [timing?.opening ? "opening" : "", timing?.ending ? "ending" : ""].filter(Boolean)))];
    if (key === "character") return this.itemCharacterIds(item).map((id) => this.facetToken(item, id));
    if (this.profile.presentation === "system") {
      if (key === "status") return [this.entryState(item)];
      if (key === "kind") return String(item.kind || "") ? [String(item.kind)] : [];
      if (key === "category") return String(item.category || "") ? [String(item.category)] : [];
    }
    if (key === "collectionBand") {
      const ids = this.itemBandIds(item).map((id) => this.facetToken(item, id, "collectionBand"));
      const credit = String(item.artistId || this.creditKey(item.artistName || item.bandName));
      return ids.length ? ids : credit ? [`credit:${credit}`] : [];
    }
    if (key === "acquisition") {
      const value = this.cardAcquisition(item);
      return value ? [value] : [];
    }
    if (key === "type") return [String(item.cardType ?? item.musicType ?? item.itemTypeName ?? "")].filter(Boolean);
    if (key === "category") return (Array.isArray(item.musicCategories) ? item.musicCategories : []).map(String);
    if (key === "difficulty")
      return (Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : []).map((row) =>
        String(row.difficultyName ?? row.difficulty),
      );
    if (key === "audio") return [item.musicUrl ? "yes" : "no"];
    if (key === "artwork")
      return [
        (["member", "support"].includes(this.profile.presentation) ? cardArtwork(item) : this.image(item))
          ? "yes"
          : "no",
      ];
    if (key === "video") return [item.mvUrl || (Array.isArray(item.videoIds) && item.videoIds.length) ? "yes" : "no"];
    if (key === "skill")
      return Object.entries((item.resolvedSkills as Item) || {})
        .filter(([, value]) => Boolean(value))
        .map(([role]) => role);
    if (key === "birthdayMonth") return [String((item.birthday as Item | undefined)?.month || "")].filter(Boolean);
    const field = key === "lyrics" ? "lyricist" : key === "arrangement" ? "arranger" : key;
    if (key === "composer" || key === "lyrics" || key === "arrangement") return this.creditMembers(item[field]);
    if (["school", "part"].includes(key)) return [this.creditKey(item[field])].filter(Boolean);
    return item[key] == null ? [] : [String(item[key])];
  }
  private rangeValues(item: Item, key: string, facets: CatalogQueryFacets = this.facets): number[] {
    if (key === "Total") return [this.total(item)].filter((value) => value > 0);
    const difficulties = (Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : []).filter(
      (row) =>
        !facets.difficulty?.length ||
        facets.difficulty.includes(String(row.difficultyName ?? row.difficulty)),
    );
    if (key === "Level" || key === "Notes")
      return difficulties
        .map((row) => Number(key === "Level" ? (row.displayLevel ?? row.playLevel ?? row.sortLevel) : row.noteCount))
        .filter(Number.isFinite);
    const value = Number(this.songMetaValue(item, key === "Time" ? "time" : "bpm"));
    return value > 0 ? [value] : [];
  }
  private matchesFacets(item: Item, omitted = "", facets: CatalogQueryFacets = this.facets) {
    for (const [key, values] of Object.entries(facets)) {
      if (
        !values.length ||
        key === omitted ||
        key === "gekisouMatch" ||
        (key === "gekisouType" && this.isProvider()) ||
        /^(min|max|releaseFrom|releaseTo)/.test(key)
      )
        continue;
      if (key === "gekisouType") {
        if (!matchesSongMissions(item, values, facets.gekisouMatch?.[0])) return false;
      } else if (!this.facetValues(item, key, facets).some((value) => values.includes(value))) return false;
    }
    if (!matchesCatalogRarity(item.rarity, facets, !this.isProvider())) return false;
    const chartRanges = [
      ["Level", "displayLevel", "playLevel"],
      ["Notes", "noteCount", "noteCount"],
    ];
    if (chartRanges.some(([key]) => facets[`min${key}`]?.length || facets[`max${key}`]?.length)) {
      const charts = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
      if (
        !charts.some(
          (row) =>
            (!facets.difficulty?.length ||
              facets.difficulty.includes(String(row.difficultyName ?? row.difficulty))) &&
            chartRanges.every(([key, field, fallback]) => {
              const min = facets[`min${key}`]?.[0],
                max = facets[`max${key}`]?.[0];
              if (!min && !max) return true;
              const value = Number(row[field] ?? row[fallback]);
              return Number.isFinite(value) && (!min || value >= Number(min)) && (!max || value <= Number(max));
            }),
        )
      )
        return false;
    }
    for (const key of ["Time", "Bpm", "Total"]) {
      const min = facets[`min${key}`]?.[0],
        max = facets[`max${key}`]?.[0];
      if (!min && !max) continue;
      if (
        !this.rangeValues(item, key, facets).some((value) => (!min || value >= Number(min)) && (!max || value <= Number(max)))
      )
        return false;
    }
    const from = facets.releaseFrom?.[0],
      to = facets.releaseTo?.[0],
      date = this.releaseTimestamp(item);
    const start = filterDateBound(from),
      end = filterDateBound(to, true);
    if (start !== undefined && (!date || date < start)) return false;
    if (end !== undefined && (!date || date >= end)) return false;
    return true;
  }
  private facetCache?: { items: Item[]; locale: string; groups: ReturnType<CatalogScreen["computeFacetGroups"]> };
  private facetGroups() {
    const population = this.shopComparison ? this.comparisonCatalog().rows : this.expandedItems();
    let groups =
      this.facetCache?.items === population && this.facetCache.locale === this.settings.locale
        ? this.facetCache.groups
        : undefined;
    if (!groups) {
      groups = this.computeFacetGroups(population);
      this.facetCache = { items: population, locale: this.settings.locale, groups };
    }
    const query = this.currentQuery();
    return groups.map((group) => {
      const counts = new Map<string, number>();
      const facets = intersectCatalogFacets({ ...this.facets, [group.key]: [] }, query.facets);
      for (const item of population) {
        if (
          !this.matchesFacets(item, "", facets) ||
          !this.queryTextMatches(item, query.text) ||
          (this.hasBandRail() && this.activeBand && Number(item.bandId) !== this.activeBand)
        )
          continue;
        const values = group.key === "gekisouType"
          ? group.options.filter((option) => matchesSongMissions(item, [option.value], facets.gekisouMatch?.[0])).map((option) => option.value)
          : this.facetValues(item, group.key, facets);
        for (const value of new Set(values)) counts.set(value, (counts.get(value) || 0) + 1);
      }
      return {
        ...group,
        options: group.options.map((option) => ({ ...option, count: counts.get(option.value) || 0 })),
      };
    });
  }
  private computeFacetGroups(population: Item[]) {
    const kind = this.profile.presentation;
    const groups: Array<{
      key: string;
      label: string;
      options: Array<{
        id?: number;
        value: string;
        label: string;
        image?: string;
        imageOnly?: boolean;
        count?: number;
      }>;
    }> = [];
    /** How many entries each facet value would leave. Shown on every chip. */
    const tally = (values: (item: Item) => unknown[]) => {
      const counts = new Map<string, number>();
      for (const item of population)
        for (const value of new Set(values(item).map(String))) counts.set(value, (counts.get(value) || 0) + 1);
      return counts;
    };
    // Collections that span every band filter on it. The two rosters do not:
    // there the band is the pane rail's axis, so offering it here as well
    // would be two controls for one choice.
    if (["member", "support", "comic", "stamp", "song"].includes(kind)) {
      const counts = tally((item) => this.facetValues(item, "collectionBand"));
      groups.push({
        key: "collectionBand",
        label: this.label("band", "Band"),
        options: [...counts.keys()].map((value) => ({
          value,
          label: value.startsWith("credit:")
            ? this.itemArtist(this.items.find((item) => this.facetValues(item, "collectionBand").includes(value)) || {})
            : this.localized(this.facetEntity(value, "band")?.bandName),
          image: value.startsWith("credit:") ? "" : String(this.facetEntity(value, "band")?.icon || ""),
          count: counts.get(value),
        })),
      });
    }
    if (["member", "support", "comic", "stamp", "song"].includes(kind)) {
      const counts = tally((item) => this.facetValues(item, "character"));
      groups.push({
        key: "character",
        label: this.label("character", "Character"),
        options: [...counts.keys()].map((value) => ({
          value,
          label:
            this.localized(this.facetEntity(value, "character")?.characterName) ||
            this.localized(this.facetEntity(value, "character")?.englishName),
          image: String(this.facetEntity(value, "character")?.faceImage || ""),
          count: counts.get(value),
        })),
      });
    }
    if (["member", "support"].includes(kind)) {
      const counts = tally((item) => (item.rarity ? [item.rarity] : []));
      const rarities = [...counts.keys()];
      if (!this.isProvider()) rarities.sort((a, b) => cardRarityRank(b) - cardRarityRank(a));
      groups.push({
        key: "rarity",
        label: this.label("rarity", "Rarity"),
        options: rarities.map((value) => ({
          value,
          label: this.fieldValue({ rarity: value }, "rarity"),
          image: this.rarityMark(value),
          imageOnly: true,
          count: counts.get(value),
        })),
      });
    }
    if (["member", "support", "song", "item"].includes(kind)) {
      const counts = tally((item) => {
        const value = String(item.cardType ?? item.musicType ?? item.itemTypeName ?? "");
        return value ? [value] : [];
      });
      groups.push({
        key: "type",
        label: this.label(kind === "item" ? "type" : "attribute", kind === "item" ? "Type" : "Attribute"),
        options: [...counts.keys()].map((value) => ({
          value,
          label:
            kind === "item"
              ? value
              : this.fieldValue(
                  kind === "song" ? { musicType: value } : { cardType: value },
                  kind === "song" ? "musicType" : "cardType",
                ),
          image: kind === "item" ? "" : this.attributeMark(value, kind === "song"),
          count: counts.get(value),
        })),
      });
    }
    if (kind === "song") {
      const counts = tally((item) => (Array.isArray(item.musicCategories) ? item.musicCategories : []));
      groups.push({
        key: "category",
        label: this.label("genre", "Genre"),
        options: [...counts.keys()]
          .filter(Boolean)
          .sort((a, b) => Number(a) - Number(b))
          .map((value) => ({
            value,
            label: this.fieldValue({ musicCategories: [Number(value)] }, "musicCategories"),
            count: counts.get(value),
          })),
      });
    }
    for (const facet of CARD_SKILL_FACETS) {
      if (!(facet.kinds as readonly string[]).includes(kind)) continue;
      const options = new Map<string, { value: string; label: string; image?: string }>();
      for (const item of this.expandedItems())
        for (const skill of cardSkills(item, facet.role)) {
          const value = skillTypeKey(skill);
          if (value && !options.has(value))
            options.set(value, {
              value,
              label: skillTypeTitle(this.localized(skill.skillName)),
              image: String(skill.icon || "") || undefined,
            });
        }
      groups.push({ key: facet.key, label: this.detailLabel(facet.key), options: [...options.values()] });
    }
    if (["member", "support"].includes(kind) && !this.isProvider()) {
      const counts = tally((item) => this.facetValues(item, "acquisition"));
      if (counts.size) groups.push({
        key: "acquisition",
        label: uiText(this.settings.locale, "catalog.cards.acquisition.label"),
        options: CARD_ACQUISITIONS.filter((value) => counts.has(value)).map((value) => ({
          value, label: this.cardAcquisitionLabel(value),
        })),
      });
    }
    if (kind === "song" && !this.isProvider())
      groups.push({
        key: "gekisouType",
        label: this.label("gekisouType", "GEKISO type"),
        options: [
          { value: "Combo", label: this.label("gekisouMissionCombo", "COMBO") },
          { value: "Luck", label: this.label("gekisouMissionLuck", "LUCK") },
          { value: "JustCount", label: this.label("gekisouMissionJustCount", "JUST") },
          { value: "Mix", label: uiText(this.settings.locale, "catalog.songs.gekisou.mixed") },
        ],
      });
    if (this.settings.resource === "song-meta" && !this.isProvider())
      groups.push({
        key: "gekisouTiming",
        label: this.label("gekisouTiming", "Timing"),
        options: [
          { value: "opening", label: this.label("gekisouTimingOpening", "Late start") },
          { value: "ending", label: this.label("gekisouTimingEnding", "Early end") },
        ],
      });
    const fields =
      kind === "song"
        ? ["difficulty", "composer", "lyrics", "arrangement", "audio", "video", "artwork"]
        : ["member", "support"].includes(kind)
          ? ["artwork"]
          : kind === "character"
            ? ["school", "part", "birthdayMonth", "artwork"]
            : kind === "system"
              ? []
              : ["artwork"];
    if (this.settings.resource === "chat-customizations") {
      const counts = tally((item) => this.facetValues(item, "kind"));
      groups.push({
        key: "kind",
        label: this.label("type", "Type"),
        options: [...counts.keys()].map((value) => ({
          value,
          label: uiText(this.settings.locale, `catalog.chatCustomizations.${value}`),
          image: String(this.items.find((item) => item.kind === value)?.icon || ""),
          count: counts.get(value),
        })),
      });
    }
    if (this.settings.resource === "shop") {
      const servers = tally((item) => this.facetValues(item, "shopServer"));
      const payments = tally((item) => this.facetValues(item, "shopPayment"));
      if (!this.shopComparison) groups.push({
        key: "shopServer",
        label: uiText(this.settings.locale, "settings.labels.server"),
        options: ["jp", "intl"].filter((server) => servers.has(server)).map((server) => ({
          value: server,
          label: this.label(server === "jp" ? "settingsJapan" : "settingsGlobal", server),
        })),
      });
      groups.push({
        key: "shopPayment",
        label: uiText(this.settings.locale, "catalog.shop.paymentMethod"),
        options: SHOP_PAYMENT_KINDS.filter((payment) => payments.has(payment)).map((payment) => ({
          value: payment,
          label: uiText(this.settings.locale, `catalog.shop.paymentKinds.${payment}`),
        })),
      });
    }
    if (kind === "system") {
      const keys = ["status", "kind", ...(this.settings.resource === "gacha" ? ["category"] : [])];
      for (const key of keys) {
        const counts = tally((item) => this.facetValues(item, key));
        const labels: Record<string, string> = {
          ongoing: uiText(this.settings.locale, "catalog.systems.common.ongoing"),
          upcoming: uiText(this.settings.locale, "catalog.systems.common.upcoming"),
          ended: uiText(this.settings.locale, "catalog.systems.common.ended"),
          stars: uiText(this.settings.locale, "catalog.recruitments.types.stars"),
          ticket: uiText(this.settings.locale, "catalog.recruitments.types.ticket"),
          ad: uiText(this.settings.locale, "catalog.recruitments.types.ad"),
          pass: uiText(this.settings.locale, "catalog.recruitments.types.pass"),
          bonus: uiText(this.settings.locale, "catalog.recruitments.types.bonus"),
        };
        groups.push({
          key,
          label: this.detailLabel(key === "kind" ? "type" : key),
          options: [...counts.keys()].map((value) => ({
            value,
            label: labels[value] || this.label(value, value.replace(/([a-z])([A-Z])/g, "$1 $2")),
            count: counts.get(value),
          })),
        });
      }
    }
    for (const key of fields) {
      const counts = tally((item) => this.facetValues(item, key));
      const ids = new Map<string, number>();
      if (key === "difficulty") {
        for (const item of this.items) {
          for (const row of (Array.isArray(item.difficulty) ? item.difficulty : []) as Item[]) {
            const id = Number(row.difficulty);
            if (Number.isFinite(id)) ids.set(String(row.difficultyName ?? row.difficulty), id);
          }
        }
      }
      // Person names have no natural order; the most credited writer leads.
      const members = [...counts.keys()].filter(Boolean);
      if (key === "composer" || key === "lyrics" || key === "arrangement")
        members.sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b, this.settings.locale));
      groups.push({
        key,
        label:
          key === "audio"
            ? uiText(this.settings.locale, "media.availability.availableAudio")
            : key === "artwork"
              ? uiText(this.settings.locale, "media.availability.availableImage")
              : this.detailLabel(key),
        options: members.map((value) => ({
          value,
          id: ids.get(value),
          label: ["yes", "no"].includes(value)
            ? uiText(this.settings.locale, uiLabelPaths[value] ?? value)
            : this.label(value, value),
          count: counts.get(value),
        })),
      });
    }
    return groups.filter((group) => group.options.length > 1);
  }
  private toggleFacet(key: string, value: string) {
    const current = this.facets[key] || [];
    this.facets = {
      ...this.facets,
      [key]: current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value],
    };
    this.syncUrl();
  }
  private character(id: number, supplemental: Item[] = []) {
    return (
      this.characters.find((item) => Number(item.characterId) === id) ||
      supplemental.find((item) => Number(item.characterId) === id)
    );
  }
  private characterName(id: number, supplemental: Item[] = []) {
    const item = this.character(id, supplemental);
    return (
      this.localized(item?.characterName) ||
      this.localized(item?.englishName) ||
      `${this.label("character", "Character")} ${id}`
    );
  }
  private band(id: number) {
    return this.bands.find((item) => Number(item.bandId) === id);
  }
  private bandIcon(id: number) {
    const band = this.band(id);
    return String(band?.icon || "");
  }
  private bandName(id: number) {
    return this.localized(this.band(id)?.bandName) || (id ? `${this.label("band", "Band")} ${id}` : "—");
  }
  private release(value: unknown) {
    const raw = Array.isArray(value) ? value.find((entry) => Number(entry) > 0) : value;
    // Game-side instants render with seconds in the viewer's timezone.
    return gameDateTime(this.settings.locale, Number(raw || 0));
  }
  private detailLabel(key: string) {
    const aliases: Record<string, string> = {
      characterId: "character",
      characterIds: "character",
      subTitle: "subtitle",
      bandId: "band",
      cardType: "attribute",
      musicType: "musicType",
      "stat.performance": "performance",
      "stat.technique": "technique",
      "stat.visual": "visual",
      releasedAt: "release",
      publishedAt: "release",
      publicStartAt: "release",
      lyricist: "lyrics",
      arranger: "arrangement",
      rankUpItemId: "rankUpItem",
      vocalCharacterIds: "characters",
      musicCategories: "genre",
      type: "type",
      kind: "type",
      startAt: "starts",
      endAt: "ends",
      attribute: "attribute",
      levels: "level",
      maximum: "size",
      itemTypeName: "type",
      releaseCondition: "unlockConditions",
      initialOwnership: "chatInitialOwnership",
      max: "size",
    };
    const label = aliases[key] || key;
    return this.label(
      label,
      label.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (value) => value.toUpperCase()),
    );
  }
  private rarityMark(value: unknown) {
    const rarity = cardRarityName(value);
    return rarity ? this.gameMarks.get(`RarityIconCenter_${rarity}.png`) || "" : "";
  }
  private attributeMark(value: unknown, live = false) {
    const id = Number(value || 0);
    const cardTypes: Record<number, string> = {
      1: "CardType-Red.png",
      2: "CardType-Blue.png",
      3: "CardType-Green.png",
      4: "CardType-Yellow.png",
      5: "CardType-Purple.png",
    };
    const names = live ? `sp_icon_live_music_type_${id}.png` : cardTypes[id];
    const fallback = cardTypes[id];
    return (names && this.gameMarks.get(names)) || (live && fallback && this.gameMarks.get(fallback)) || "";
  }
  private fieldValue(item: Item, key: string) {
    const raw = readPath(item, key);
    if (this.settings.resource === "chat-customizations") {
      if (key === "kind") return uiText(this.settings.locale, `catalog.chatCustomizations.${String(raw)}`);
      if (key === "initialOwnership") return uiText(this.settings.locale, raw ? "common.states.yes" : "common.states.no");
    }
    if (key === "kind") return this.entryKindLabel(item);
    if (key === "characterId") return this.characterName(Number(raw || 0));
    if (key === "characterIds" || key === "characters" || key === "vocalCharacterIds")
      return this.formatList((Array.isArray(raw) ? raw : []).map(Number).map((id) => this.characterName(id)));
    if (key === "bandId")
      return this.profile.presentation === "song"
        ? this.itemArtist(item)
        : this.profile.presentation === "character"
          ? this.itemBandName(item, Number(raw || 0))
          : this.bandName(Number(raw || 0));
    if (key === "rankUpItemId") {
      const gameItem = this.gameItems.find((entry) => Number(entry.itemId) === Number(raw || 0));
      return this.localized(gameItem?.name) || "—";
    }
    if (key === "musicCategories") {
      const names = ["", "original", "virtual", "jpop", "anime", "game"];
      return this.formatList(
        (Array.isArray(raw) ? raw : [])
          .map(Number)
          .map((id) => this.label(names[id] || "", names[id] || ""))
          .filter(Boolean),
        "unit",
      );
    }
    if (key === "rarity") return cardRarityName(raw);
    if (key === "cardType" || key === "musicType") {
      const name = ["", "red", "blue", "green", "yellow", "purple"][Number(raw || 0)] || "";
      return name ? this.label(name, name) : "";
    }
    if (key === "type" || key === "category") {
      const value = this.displayValue(raw);
      return value ? this.label(value, value) : "";
    }
    if (key.endsWith("At")) return this.release(raw);
    if (key === "birthday" && raw && typeof raw === "object") {
      const birthday = raw as Item;
      return `${birthday.month || "—"}/${birthday.day || "—"}`;
    }
    return this.displayValue(raw);
  }
  private stat(item: Item, key: string) {
    return Number(readPath(item, `stat.${key}`) || readPath(item, key) || 0);
  }
  private total(item: Item) {
    return ["performance", "technique", "visual"].reduce((sum, key) => sum + this.stat(item, key), 0);
  }
  private characterAvatars(ids: number[], supplemental: Item[] = []) {
    return catalogCharacterRelationship(
      ids,
      this.settings.locale,
      (id) => this.character(id, supplemental),
      (id) => this.characterName(id, supplemental),
    ).adornment;
  }
  private stampSubtitle(item: Item) {
    const description = this.settings.resource === "stickers" ? this.plainGameText(item.description) : "";
    const base = description || this.formatList(this.itemCharacterIds(item).map(id => this.characterName(id)));
    return this.isRetired(item) && base ? `${base}${separator()}${this.label("retired", "Retired")}` : base;
  }
  private secondary(item: Item) {
    if (this.settings.resource === "chat-customizations")
      return uiText(this.settings.locale, `catalog.chatCustomizations.${String(item.kind)}`);
    const kind = this.profile.presentation;
    if (["member", "support"].includes(kind))
      return this.formatList(this.itemCharacterIds(item).map((id) => this.characterName(id)));
    if (kind === "character") return this.itemBandName(item);
    if (kind === "band-item") return this.bandName(Number(item.bandId || 0));
    if (kind === "song") return this.itemArtist(item);
    if (kind === "comic")
      return this.formatList(
        (Array.isArray(item.characters) ? item.characters : []).map(Number).map((id) => this.characterName(id)),
      );
    if (kind === "stamp") return this.stampSubtitle(item);
    if (kind === "item") return String(item.itemTypeName || "");
    if (kind === "background") return this.plainGameText(item.description);
    if (kind === "system") return this.systemTileSubtitle(item, this.settings.resource);
    return "";
  }
  private systemTileSubtitle(item: Item, resource: string) {
    if (resource === "challenge") return this.localized(item.band);
    if (resource === "shop") return this.shopPriceLabel(item);
    return this.systemRelativeSubtitle(item);
  }
  private plainGameText(value: unknown) {
    return this.localized(value)
      .replace(/<\/?style(?:=[^>]*)?>/giu, "")
      .replace(/<[^>]+>/gu, "")
      .trim();
  }
  /**
   * The card's subhead: exactly one line naming the one thing that tells two
   * entries apart. Both lines are a closed contract — a card has a headline
   * and a subhead, and dense facts belong in the list and table views.
   */
  private tileDescription(item: Item) {
    const kind = this.profile.presentation;
    if (kind === "item") return this.plainGameText(item.description) || this.secondary(item);
    if (kind === "band")
      return this.plainGameText(item.description) || this.localized(item.englishName) || this.localized(item.shortName);
    return this.secondary(item);
  }
  private tileAdornment(
    item: Item,
    ids: number[],
    kind: Presentation = this.profile.presentation,
  ): GridIdentityAdornment {
    if ((kind === "comic" || kind === "stamp") && ids.length) return this.characterAvatars(ids);
    if (kind === "song") return songPerformerAdornment(this.songPerformer(item), (source) => this.imageForLocale(source));
    if ((kind === "member" || kind === "support") && ids.length)
      return this.characterAvatars(ids, asItems(item.characterDetails));
    return nothing;
  }
  private async open(item: Item) {
    if (this.selected === item && this.selectedId === this.itemId(item) && this.selected) return;
    const id = this.itemId(item);
    // A meta row identifies as `<musicId>-<difficulty>`, which has no page of
    // its own: its canonical entity is the song it belongs to.
    const songId = this.profile.perDifficulty ? String(item.musicId || "") || id : id;
    const rowDifficulty = Number(item.__difficultyIndex);
    const canonical = this.itemEntityLink(
      item,
      this.profile.perDifficulty && Number.isFinite(rowDifficulty) && rowDifficulty >= 0 ? rowDifficulty : undefined,
    );
    if (canonical) {
      if (this.pendingNavigation) return;
      const kind = this.canonicalKind();
      if (!kind) return;
      const returnTo = returnStateFromLocation(location.pathname, location.search, kind);
      this.captureLocationState(returnTo, this.itemKey(item));
      this.pendingNavigation = canonical;
      try {
        // The collection stays untouched until Astro has adopted the
        // canonical document. This prevents its filters, title and modal
        // state from leaking into the entity page during the transition.
        await navigateDetailPage(canonical, "push");
      } finally {
        if (this.pendingNavigation === canonical) this.pendingNavigation = "";
      }
      return;
    }

    if (!this.itemDetailAvailable(item)) return;
    this.selected = item;
    this.selectedId = id;
    this.detailAux = {};
    this.sim = null;
    this.activeMedia = "full";
    const difficulties = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    const preferred = difficulties.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
    this.detailDifficulty = preferred >= 0 ? preferred : Math.min(3, Math.max(0, difficulties.length - 1));
    // A meta row opens the song it belongs to, on that row's own difficulty.
    if (this.profile.perDifficulty) {
      const index = Number(item.__difficultyIndex);
      if (Number.isFinite(index) && index >= 0) this.detailDifficulty = index;
    }
    this.detailLevel = 1;
    this.detailTraining = 1;
    this.detailAwakening = 1;
    this.detailLiveLevel = 1;
    this.detailGekisouLevel = 1;
    this.detailRank = 1;
    this.chartOpen = false;
    this.detailVideo = 0;
    this.detailVideoPlaying = false;
    this.characterSection = "profile";
    this.chartMode = "simple";
    if (!canonical) {
      const params = new URLSearchParams(location.search);
      params.set(this.selectionParam(), id);
      openDetailLocation(`${location.pathname}?${params}`);
    }
    void this.loadEntityDetail(item);
  }
  private detailModulesProvision?: Promise<void>;
  /**
   * Kind-specific detail modules must exist before the pane's first render: a
   * custom element created before its definition keeps its pre-upgrade state,
   * and the body renderers would otherwise run with no module at all.
   */
  private ensureDetailModules(): Promise<void> {
    if (this.detailModulesProvision) return this.detailModulesProvision;
    let failed = false;
    const provision = (async () => {
      const card = ["member", "support"].includes(this.profile.presentation);
      try {
        const [skillText, cardDetail, songDetailRewards, gameSystemDetail] = await Promise.all([
          card ? import("./shared/skill-text") : undefined,
          card ? import("./card-detail") : undefined,
          this.profile.presentation === "song" ? import("./song-detail-rewards") : undefined,
          this.profile.presentation === "system" ? import("./game-system-detail") : undefined,
          this.profile.presentation === "character" ? import("./character-detail-archive") : undefined,
        ]);
        this.skillText = skillText;
        this.cardDetail = cardDetail;
        if (songDetailRewards) this.songDetailRewards = songDetailRewards;
        if (gameSystemDetail) this.gameSystemDetail = gameSystemDetail;
        this.requestUpdate();
      } catch {
        // The pane still renders the summary and its source notice; let the
        // next detail attempt retry a failed chunk.
        failed = true;
      }
    })();
    this.detailModulesProvision = provision;
    void provision.then(() => {
      if (failed && this.detailModulesProvision === provision) this.detailModulesProvision = undefined;
    });
    return provision;
  }
  private async loadEntityDetail(summary: Item) {
    if (!this.isConnected) return;
    const signal = this.detailRequests.begin();
    const id = this.itemId(summary);
    const modulesReady = this.ensureDetailModules();
    const unionEntry = this.unionEntry(summary);
    const unionVariant = unionEntry?.perServer[unionEntry.displayServer];
    let loadedActualDetail = false;
    if (unionEntry && unionVariant && !isPublicReleaseServer(unionVariant.identity.server)) {
      try {
        const detail = await fetchCrossServerDetail(unionEntry, unionEntry.displayServer, { signal });
        if (!this.detailRequests.current(signal) || this.selectedId !== id) return;
        if (detail.fullSources.includes(unionEntry.displayServer)) {
          await modulesReady;
          if (!this.detailRequests.current(signal) || this.selectedId !== id) return;
          const row = { ...summary, ...this.unionDetailRow(detail) };
          // The opened row is a new object; pin it to its entry so artwork,
          // characters, song meta and comments keep reading the variant source.
          this.unionItems.set(row, unionEntry);
          this.unionDetail = { ...detail, exclusive: unionEntry.exclusive };
          this.unionDetailBase = summary;
          this.selected = row;
          this.detailAux = {};
          this.resultCache = undefined;
          loadedActualDetail = true;
        }
      } catch {
        /* Fall back to the pinned collection summary below. */
      }
    }
    // Only the detail opened for this row may scope the reads below; a failed
    // load must not reuse the previous entity's source.
    const detailPin =
      unionEntry && this.unionDetailBase && this.unionEntry(this.unionDetailBase) === unionEntry
        ? this.unionDetail?.perServer[this.unionDetail.activeServer]?.identity
        : undefined;
    const sourcePin = detailPin && !isPublicReleaseServer(detailPin.server) ? detailPin : undefined;
    const detailSourceUrl = (resource: string, entity = "") => {
      if (!sourcePin) return this.sourceUrl(resource, entity);
      const url = new URL(catalogUrl(resource, entity, sourcePin.server), location.origin);
      url.searchParams.set("release", sourcePin.releaseId);
      return url.pathname + url.search;
    };
    const growth = !this.isProvider() && ["member", "support", "band-item"].includes(this.profile.presentation);
    const growthPin =
      sourcePin ??
      (growth && this.nativeCatalogPin?.server === this.dataServer() ? this.nativeCatalogPin : undefined);
    const growthSourceUrl = (resource: string, entity = "") => {
      const source = detailSourceUrl(resource, entity);
      if (!growthPin?.releaseId) return source;
      const url = new URL(source, location.origin);
      url.searchParams.set("release", growthPin.releaseId);
      return url.pathname + url.search;
    };
    if (this.profile.presentation === "song") {
      const rewards = this.songDetailRewards
        ? Promise.resolve()
        : import("./song-detail-rewards").then((module) => {
            this.songDetailRewards = module;
          });
      const meta = sourcePin
        ? this.ensureDetailSongMeta(sourcePin)
        : (this.songMetaProvision ??= fetch(this.songMetaUrl(), { headers: { accept: "application/json" } }).then(
            async (response) => {
              await this.readSongMeta(response);
              this.resultCache = undefined;
            },
            () => {
              this.songMeta = {};
            },
          ));
      void Promise.all([rewards, meta]).then(() => this.requestUpdate());
    }
    const payload = this.payload && String(this.payload.id) === id ? this.payload : undefined;
    await modulesReady;
    if (!this.detailRequests.current(signal) || this.selectedId !== id) return;
    if (this.profile.presentation === "song" && !(payload?.item.gekisou as Item | undefined)?.icons)
      this.ensureMissionIcons();
    if (payload) {
      // The build already merged summary and detail; the page is readable now.
      this.selected = payload.item;
      loadedActualDetail = true;
      if (this.settings.chartPage) {
        await this.ensureChartPlayer();
        if (!this.detailRequests.current(signal) || this.selectedId !== id) return;
      }
      this.setEntityReady(true);
    } else if (!loadedActualDetail)
      try {
        // Meta rows identify as `<musicId>-<difficulty>` but fetch the song
        // they belong to, so the detail keeps the full difficulty picker.
        const value = await cachedDetail(
          growthSourceUrl(
            this.profile.collection || this.settings.resource,
            this.profile.perDifficulty ? String(summary.musicId || id) : id,
          ),
          signal,
        );
        {
          const detail = value && typeof value === "object" && !Array.isArray(value) ? (value as Item) : {};
          if (Object.keys(detail).length && this.detailRequests.current(signal) && this.selectedId === id) {
            this.selected = {
              ...summary,
              ...detail,
              artistName: detail.artistName || summary.artistName,
              bandName: detail.bandName || summary.bandName,
            };
            loadedActualDetail = true;
            if (this.settings.entityContext && this.isProvider()) this.restoreDetailQuery(true);
            if (this.settings.chartPage) {
              await this.ensureChartPlayer();
              // Loading the chart player yields to a dynamic import. The route
              // may have changed while it was loading, so do not let this old
              // entity continuation reveal stale content on the new selection.
              if (!this.detailRequests.current(signal) || this.selectedId !== id) return;
            }
            this.setEntityReady(true);
          }
        }
      } catch {
        // The summary remains a complete offline fallback.
      }
    if (!this.detailRequests.current(signal)) return;
    // Canonical pages keep their SSR article visible while the actual detail
    // is unavailable. A summary row is a browse projection, not a usable
    // replacement for the page's detail payload.
    if (this.settings.entityContext && !loadedActualDetail) {
      // A server-first entity shell has no built article to keep: leaving the
      // page blank would hide both the failure and its retry.
      this.phase = "error";
      return;
    }
    const views: string[] = [];
    if (!payload) {
      if (this.profile.presentation === "member")
        views.push("member-card-levels", "member-card-awake-resources", "skill-level-resources");
      if (this.profile.presentation === "support") views.push("support-card-levels", "skill-level-resources");
      if (this.profile.presentation === "band-item") views.push("skill-level-resources");
    }
    const relations = this.profile.presentation === "character";
    if (relations) void import("./character-detail-archive");
    const card = ["member", "support"].includes(this.profile.presentation);
    try {
      const [viewResults, relationResults, progression, skillReference, skillText, cardDetail, gameSystemDetail, gachaVoice, acquisitionSources] =
        await Promise.all([
          Promise.all(
            views.map(async (view) => {
              const response = await fetch(growthSourceUrl(`progression/views/${view}`), { signal });
              return [view, response.ok ? await response.json() : []] as const;
            }),
          ),
          relations && !payload
            ? Promise.all(
                [
                  "characters",
                  "cards",
                  "support-cards",
                  "stamps",
                  "songs",
                  "live2d",
                  "stories",
                  "voices",
                  "friendships",
                  "character-missions",
                ].map(async (resource) => {
                  const response = await fetch(
                    resource === "voices"
                      ? detailSourceUrl("voices/relations/character", id)
                      : detailSourceUrl(resource),
                    { signal },
                  );
                  const value = response.ok ? await response.json() : {};
                  return [resource, resource === "voices" ? { entries: value } : value] as const;
                }),
              )
            : [],
          card && !payload
            ? fetch(growthSourceUrl("progression"), { signal }).then(async (response) =>
                response.ok ? await response.json() : {},
              )
            : {},
          card && !payload
            ? fetch(growthSourceUrl("skill-reference"), { signal }).then(async (response) =>
                response.ok ? await response.json() : {},
              )
            : {},
          card ? import("./shared/skill-text") : undefined,
          card ? import("./card-detail") : undefined,
          this.profile.presentation === "system" ? import("./game-system-detail") : undefined,
          this.profile.presentation === "member" && !this.isProvider() && !payload
            ? fetch(growthSourceUrl("voices", `member-card:${id}`), { signal }).then(async (response) =>
                response.ok ? await response.json() : undefined,
              )
            : undefined,
          card && !this.isProvider() && !payload && this.selected
            ? this.readCardAcquisitionSources(this.selected, growthPin?.server ?? this.dataServer(), nativeMetaIdentity(growthPin), signal)
            : undefined,
        ]);
      if (this.detailRequests.current(signal) && this.selectedId === id) {
        this.skillText = skillText;
        this.cardDetail = cardDetail;
        this.gameSystemDetail = gameSystemDetail;
        this.gameSystemDetail?.initializeGameSystemDetail(this as unknown as Record<string, unknown>, summary);
        this.detailAux = payload
          ? { ...(payload.aux || {}) }
          : {
              ...Object.fromEntries([...viewResults, ...relationResults]),
              progression,
              gachaVoice,
              cardAcquisitionSources: acquisitionSources,
              "skill-reference": skillReference,
              ...(growthPin ? { growthIdentity: { ...growthPin } } : {}),
            };
        const levelView = this.profile.presentation === "support" ? "support-card-levels" : "member-card-levels";
        const levelGroup = Number(
          this.profile.presentation === "support"
            ? this.selected?.supportCardLevelGroup
            : this.selected?.memberCardLevelGroup,
        );
        const levels = asItems(this.detailAux[levelView]).filter((row) => Number(row.group) === levelGroup);
        if (levels.length) this.detailLevel = Math.max(...levels.map((row) => Number(row.level || 1)));
        if (this.profile.presentation === "band-item")
          this.detailLevel = Math.max(
            1,
            ...(Array.isArray(this.selected?.levels) ? (this.selected.levels as Item[]) : []).map((row) =>
              Number(row.level || 1),
            ),
          );
        this.initializeCardDetailState(this.selected || summary);
        this.restoreDetailQuery();
        if (["member", "support"].includes(this.profile.presentation)) this.persistCardDetailQuery();
        else if (!this.isProvider())
          this.setDetailQueries({
            media: this.activeMedia,
            ...(this.profile.presentation === "song" ? { difficulty: this.detailDifficulty } : {}),
            ...(this.profile.presentation === "band-item" ? { level: this.detailLevel } : {}),
          });
      }
    } catch {
      // Optional detail sections do not replace the core entity detail.
    }
  }
  private close() {
    this.resetCommentsActivation();
    this.detailRequests.cancel();
    this.unionDetail = undefined;
    this.unionDetailBase = undefined;
    this.selected = null;
    this.selectedId = "";
    this.setEntityReady(false);
    this.detailAux = {};
    this.chartOpen = false;
    const params = new URLSearchParams(location.search);
    params.delete(this.selectionParam());
    [
      "media",
      "difficulty",
      "video",
      "level",
      "training",
      "awakening",
      "rank",
      "liveLevel",
      "gekisouLevel",
      "section",
    ].forEach((key) => params.delete(key));
    closeDetailLocation(`${location.pathname}${params.size ? `?${params}` : ""}`);
  }
  private setDetailQuery(key: string, value: string | number) {
    this.setDetailQueries({ [key]: value });
  }
  private setDetailQueries(values: Record<string, string | number>) {
    const documentUrl = navigationDocumentUrl();
    if (documentUrl.pathname !== location.pathname || documentUrl.search !== location.search) return;
    const params = documentUrl.searchParams;
    Object.entries(values).forEach(([key, value]) => params.set(key, String(value)));
    history.replaceState(history.state, "", `${location.pathname}?${params}${location.hash}`);
    this.locationStateUrl = `${location.pathname}${location.search}`;
  }
  private restoreDetailQuery(reset = false) {
    if (reset && this.selected) {
      this.activeMedia = "full";
      this.detailVideo = 0;
      this.detailLevel = this.detailTraining = this.detailAwakening = this.detailRank = 1;
      this.detailLiveLevel = this.detailGekisouLevel = 1;
      this.initializeCardDetailState(this.selected);
      if (this.profile.presentation === "band-item")
        this.detailLevel = Math.max(1, ...asItems(this.selected.levels).map((row) => Number(row.level || 1)));
      const rows = asItems(this.selected.difficulty);
      const preferred = rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
      this.detailDifficulty = preferred >= 0 ? preferred : Math.min(3, Math.max(0, rows.length - 1));
    }
    const params = navigationDocumentUrl().searchParams;
    if (this.profile.presentation === "song") this.restoreMetaReference(params);
    const number = (key: string, fallback: number) => {
      const value = Number(params.get(key));
      return params.has(key) && Number.isFinite(value) ? value : fallback;
    };
    this.activeMedia = params.get("media") || this.activeMedia;
    this.detailDifficulty = number("difficulty", this.detailDifficulty);
    this.detailVideo = number("video", this.detailVideo);
    this.detailLevel = number("level", this.detailLevel);
    this.detailTraining = number("training", this.detailTraining);
    this.detailAwakening = number("awakening", this.detailAwakening);
    this.detailRank = number("rank", this.detailRank);
    this.detailLiveLevel = number("liveLevel", this.detailLiveLevel);
    this.detailGekisouLevel = number("gekisouLevel", this.detailGekisouLevel);
    this.characterSection = parseResourceRoute(navigationDocumentUrl().pathname)?.section || "profile";
  }
  private persistCardDetailQuery() {
    this.setDetailQueries({
      media: this.activeMedia,
      level: this.detailLevel,
      ...(this.profile.presentation === "support"
        ? { rank: this.detailRank }
        : { training: this.detailTraining, awakening: this.detailAwakening }),
      liveLevel: this.detailLiveLevel,
      gekisouLevel: this.detailGekisouLevel,
    });
  }

  render() {
    const { items, source } = this.results();
    const kind = this.profile.presentation;
    if (this.settings.entityContext) {
      if (this.selected && !isContentVisible(this.settings.resource, this.selected, this.itemId(this.selected)))
        return unpublishedState(this.settings.locale);
      if (this.selected && this.detailReady)
        return this.settings.chartPage ? this.renderChartPage(this.selected) : this.renderDetail(this.selected);
      if (this.phase === "error")
        return errorState(
          this.label("unavailable", "Unavailable"),
          this.label("retry", "Retry"),
          () => void this.load(),
        );
      // GBP details load on demand; canonical archive pages retain SSR content.
      // A server-first shell has no SSR content, so it shows the state instead
      // of an empty page while its release documents arrive.
      if (this.isProvider())
        return loadingState(this.label("loading", "Loading"));
      return nothing;
    }
    const appliedCount = Object.values(this.facets).reduce((sum, values) => sum + values.length, 0);
    const shown = this.phase === "ready" ? items.length : null;
    return html`
      ${renderBrowse({
        kind,
        style: `--tile-ratio:${this.settings.aspectRatio || "1"}`,
        // Showing "shown / total" is the cheapest way to make a filtered
        // collection legible: the number alone never said what was hidden.
        count: {
          value: shown,
          label: shown !== null && shown !== source ? `/ ${source.toLocaleString()}` : "",
        },
        rail: this.hasBandRail()
          ? {
              locale: this.settings.locale,
              pending: this.phase === "loading",
              label: this.label("band", "Band"),
              value: String(this.activeBand),
              single: this.railBands().length === 1,
              items: this.railBands().map((band) => {
                const id = Number(band.bandId || 0);
                return {
                  value: String(id),
                  label: this.bandName(id),
                  image: String(band.logo || band.icon || ""),
                };
              }),
              onSelect: (value) => {
                this.ensureBandSelection(Number(value));
                this.syncUrl();
              },
            }
          : undefined,
        heading:
          this.hasBandRail() && this.phase === "loading"
            ? { pending: true, title: "", image: "pending" }
            : this.hasBandRail() &&
                this.activeBand &&
                this.railBands().some((band) => Number(band.bandId) === this.activeBand)
              ? {
                  title: this.bandName(this.activeBand),
                  titleLanguage: this.localizedLanguage(this.band(this.activeBand)?.bandName),
                  image: String(this.band(this.activeBand)?.icon || ""),
                  supporting: this.localized(this.band(this.activeBand)?.description),
                  supportingLanguage: this.localizedLanguage(this.band(this.activeBand)?.description),
                }
              : undefined,
        controls: this.renderBarControls(items),
        modes: this.renderBarModes(),
        applied: appliedCount || this.query ? this.renderApplied() : undefined,
        results: this.renderContent(items),
        filters: {
          label: this.label("filter", "Filter"),
          open: this.filtersOpen,
          count: appliedCount + Number(Boolean(this.query)),
          closeLabel: this.label("close", "Close"),
          resetLabel: this.label("reset", "Reset"),
          onOpen: () => {
            this.filtersOpen = true;
            this.ensureSongMeta();
          },
          onClose: () => (this.filtersOpen = false),
          onReset: () => this.reset(),
          body: this.shopComparison ? html`${this.renderShopComparison()}${this.renderFilters()}` : this.renderFilters(),
        },
      })}
      ${this.selected ? this.renderDetail(this.selected) : nothing}
    `;
  }

  /** Characters and instruments are browsed one band at a time. */
  private hasBandRail() {
    return ["band-item", "character"].includes(this.profile.presentation);
  }
  /** Only bands the collection actually has entries for. */
  private railBands(): Item[] {
    if (this.profile.presentation === "character") {
      const available = new Set(this.items.map((item) => Number(item.bandId)));
      return this.bands.filter((band) => isContentVisible("bands", band)).filter(
        (band) =>
          Number.isSafeInteger(Number(band.bandId)) && Number(band.bandId) > 0 && available.has(Number(band.bandId)),
      );
    }
    const available = new Set(this.items.map((item) => Number(item.bandId || 0)).filter(Boolean));
    return this.bands.filter((band) => available.has(Number(band.bandId || 0)) && isContentVisible("bands", band));
  }
  /** A band rail always has one band selected. */
  private ensureBandSelection(preferred = this.activeBand) {
    if (!this.hasBandRail()) return;
    const bands = this.railBands();
    if (!bands.length) {
      if (this.phase !== "ready" && Number.isSafeInteger(preferred) && preferred > 0) this.activeBand = preferred;
      else if (this.phase === "ready") this.activeBand = 0;
      return;
    }
    const valid = (id: number) => Number.isSafeInteger(id) && bands.some((band) => Number(band.bandId) === id);
    const next = valid(preferred) ? preferred : valid(this.activeBand) ? this.activeBand : Number(bands[0].bandId);
    if (this.activeBand !== next) {
      this.activeBand = next;
      this.resultCache = undefined;
    }
  }

  /**
   * Page actions sit between the view switch and the filter toggle in the
   * browse bar, which the app bar renders. They used to be a second app-bar
   * owner of their own, which meant their order relative to the collection's
   * own controls depended on which component rendered first.
   */
  private renderBarControls(items: Item[]) {
    const first = this.profile.presentation === "song" ? items.find((item) => item.musicUrl) : undefined;
    return html`
      ${
        this.profile.presentation === "song"
          ? iconButton({
              label: this.label("playAll", "Play all"),
              icon: "playlist_play",
              disabled: !first,
              onClick: () => {
                if (first) void this.toggleSong(first, true);
              },
            })
          : nothing
      }
    `;
  }

  /** Reference-tier selector above the meta table — the bond browser's band
   * selector markup (`character-pair__bands`): one row of pill buttons, band
   * logos for the bands, plain labels for theory/current. */
  private renderMetaTierBands() {
    if (this.settings.resource !== "song-meta" || this.metaMode === "gekisou") return nothing;
    const bands = this.bands.length
      ? this.bands
      : Object.values(
          (this.items || []).reduce<Record<number, Item>>((bands, item) => {
            const id = Number(item.bandId || 0);
            if (id && !bands[id]) bands[id] = item;
            return bands;
          }, {}),
        );
    const rows = Array.isArray(this.items) ? this.items : [];
    const select = (tier: "theory" | "current" | "band", band = 0) => {
      this.metaTier = tier;
      this.metaBand = tier === "band" ? band : 0;
      this.metaView = { mode: this.metaMode, tier: this.metaTier, band: this.metaBand };
      this.requestUpdate();
      this.syncUrl();
    };
    const options: Array<{
      key: string;
      label: string;
      image: string;
      tier: "theory" | "current" | "band";
      band: number;
    }> = [
      {
        key: "theory",
        label: this.label("all", "All"),
        image: "",
        tier: "theory",
        band: 0,
      },
      { key: "current", label: this.label("current", "Current"), image: "", tier: "current", band: 0 },
      ...bands.map((band) => ({
        key: `band:${Number(band.bandId)}`,
        label: this.bandName(Number(band.bandId)) || String(band.bandId),
        image: this.imageForLocale(String(band.logo || band.icon || "")),
        tier: "band" as const,
        band: Number(band.bandId),
      })),
    ];
    const current = this.metaTier === "band" ? `band:${this.metaBand}` : this.metaTier;
    return html`
      <div class="character-pair__bands" role="group" aria-label=${this.label("metaTier", "Reference tier")}>
        ${options.map(
          (option) => html`
            <button
              type="button"
              aria-pressed=${option.key === current}
              aria-label=${option.label}
              title=${`${option.label}${option.tier === "band" ? `${separator()}${rows.filter((row) => Number(row.bandId || 0) === option.band).length}` : ""}`}
              @click=${() => select(option.tier, option.band)}
            >
              ${
                option.image
                  ? html`
                      <img src=${option.image} alt=${option.label} />
                    `
                  : option.label
              }
            </button>
          `,
        )}
      </div>
    `;
  }
  private renderBarModes() {
    if (this.shopComparison) return nothing;
    // The meta table swaps its metric columns between the live and gekisou
    // models instead of switching grid/table views.
    if (this.profile.perDifficulty)
      return html`
        ${this.renderMetaModeControls()}${
          this.settings.resource === "song-meta"
            ? segmented({
                label: uiText(this.settings.locale, "common.actions.view"),
                appBarSwitch: "view",
                value: this.metaChart ? "chart" : "table",
                iconOnly: true,
                options: [
                  { value: "table", label: uiText(this.settings.locale, "common.layout.table"), icon: "view_list" },
                  {
                    value: "chart",
                    label: uiText(this.settings.locale, "catalog.analysis.fields.scatter"),
                    icon: "monitoring",
                  },
                ],
                onSelect: (view) => {
                  this.metaChart = view === "chart";
                  this.requestUpdate();
                  this.syncUrl();
                },
              })
            : nothing
        }
      `;
    return viewSwitch(this.settings.locale, this.view, (view) => {
      this.view = view;
      this.ensureSongMeta();
      this.syncUrl();
    });
  }

  private renderMetaModeControls() {
    if (this.settings.resource !== "song-meta") return nothing;
    return segmented({
      label: this.label("metaMode", "Mode"),
      value: this.metaMode,
      options: [
        { value: "live", label: this.label("metaModeLive", "Live") },
        { value: "gekisou", label: this.label("metaModeGekisou", "GEKISO") },
      ],
      onSelect: (mode) => {
        this.metaMode = mode;
        if (mode === "gekisou") {
          this.metaTier = "theory";
          this.metaBand = 0;
        }
        this.metaView = { mode: this.metaMode, tier: this.metaTier, band: this.metaBand };
        this.requestUpdate();
        this.syncUrl();
      },
    });
  }

  /**
   * Applied filters, as removable chips. The old screen computed this count
   * and used it only to decide whether to show a Reset button: the reader
   * could not see what was filtering the collection without opening the
   * panel and reading the controls.
   */
  private renderApplied() {
    const remove = this.label("remove", "Remove");
    const chips = this.facetGroups().flatMap((group) =>
      (this.facets[group.key] || []).flatMap((value) => {
        const option = group.options.find((entry) => entry.value === value);
        return option
          ? [
              inputChip(
                `${group.label}: ${option.label}`,
                remove,
                () => this.toggleFacet(group.key, value),
                group.key === "rarity"
                  ? html`
                      ${group.label}: ${rarityIcon(option.image || "", option.label)}
                    `
                  : undefined,
              ),
            ]
          : [];
      }),
    );
    for (const key of EXTRA_FILTERS.filter((key) => /^(min|max|release)/.test(key))) {
      const value = this.facets[key]?.[0];
      if (!value) continue;
      const field = key.startsWith("release") ? "release" : key.replace(/^(min|max)/, "").toLowerCase();
      const bound = key.startsWith("min") || key.endsWith("From") ? "minimum" : "maximum";
      chips.push(
        inputChip(
          `${this.detailLabel(field)}${separator()}${uiText(this.settings.locale, uiLabelPaths[bound] ?? bound)}: ${value}`,
          remove,
          () => {
            this.facets = { ...this.facets, [key]: [] };
            this.syncUrl();
          },
        ),
      );
    }
    const hasAny = chips.length > 0 || Boolean(this.query);
    return html`
      ${
        this.query
          ? inputChip(`${this.label("search", "Search")}: ${this.query}`, remove, () => {
              this.query = "";
              this.syncUrl();
            })
          : nothing
      }
      ${chips}
      ${
        hasAny
          ? html`
              <button class="button button--text" type="button" @click=${() => this.reset()}>
                ${this.label("reset", "Reset")}
              </button>
            `
          : nothing
      }
    `;
  }

  private renderFilters() {
    return html`
      ${this.renderDeckSettings()}
      ${this.facetGroups().map((group) => html`
        ${facet(group.label, this.settings.locale, group.options, this.facets[group.key] || [], (value) => this.toggleFacet(group.key, value))}
        ${group.key === "gekisouType" ? segmented({
          label: uiText(this.settings.locale, "catalog.songs.gekisou.matchMode"),
          value: this.facets.gekisouMatch?.[0] === "contains" ? "contains" : "only",
          options: [
            { value: "only", label: uiText(this.settings.locale, "catalog.songs.gekisou.only") },
            { value: "contains", label: uiText(this.settings.locale, "catalog.songs.gekisou.contains") },
          ],
          onSelect: (value) => { this.facets = { ...this.facets, gekisouMatch: value === "only" ? [] : [value] }; this.syncUrl(); },
        }) : nothing}
      `)}
      ${(["song", "member", "support"].includes(this.profile.presentation)
        ? this.profile.presentation === "song"
          ? [
              ["Level", "level"],
              ["Notes", "n"],
              ["Time", "time"],
              ["Bpm", "bpm"],
            ]
          : [["Total", "total"]]
        : []
      )
        .filter(([key]) => this.items.some((item) => this.rangeValues(item, key).length))
        .map(([key, label]) =>
          filterGroup(
            this.detailLabel(label),
            html`
              <div class="filter-range">
                ${["min", "max"].map(
                  (bound) => {
                    const field = `${bound}${key}`, value = this.facets[field]?.[0];
                    return numberField({
                      label: uiText(this.settings.locale, bound === "min" ? "common.fields.minimum" : "common.fields.maximum"),
                      min: 0, step: "any", nullable: true, value: value ? Number(value) : null,
                      onInput: (value) => {
                        this.facets = { ...this.facets, [field]: value === null ? [] : [String(value)] };
                        this.syncUrl();
                      },
                    });
                  },
                )}
              </div>
            `,
          ),
        )}
      ${filterGroup(
        this.detailLabel("release"),
        html`
          <div class="filter-range">
            ${["releaseFrom", "releaseTo"].map(
              (key, index) => dateField({
                label: uiText(this.settings.locale, index ? "common.fields.maximum" : "common.fields.minimum"),
                value: this.facets[key]?.[0] || "",
                onChange: (value) => {
                  this.facets = { ...this.facets, [key]: value ? [value] : [] };
                  this.syncUrl();
                },
              }),
            )}
          </div>
        `,
      )}
      ${filterGroup(
        this.label("sort", "Sort"),
        sortControl({
          label: this.label("sort", "Sort"),
          sort: this.sort,
          order: this.order,
          options: this.sortOptions(),
          ascendingLabel: this.label("ascending", "asc"),
          descendingLabel: this.label("descending", "desc"),
          changeSort: (value) => {
            this.sort = value || this.profile.defaultSort;
            if (this.sort === "availability" || this.shopComparison) this.order = this.defaultSortOrder();
            this.ensureSongMeta();
            this.syncUrl();
          },
          changeOrder: (order) => {
            this.order = order;
            this.syncUrl();
          },
        }),
      )}
    `;
  }

  /** Column headers in the table view sort through here. */
  requestSort(value: string) {
    if (this.sort === value) this.order = this.order === "asc" ? "desc" : "asc";
    else {
      this.sort = value;
      this.order = this.defaultSortOrder();
    }
    this.ensureSongMeta();
    this.syncUrl();
  }
  requestShopMetricSort(metric: ShopMetric) {
    const comparison = this.shopComparison;
    if (!comparison) return;
    if (comparison.metric === metric) return this.requestSort("shopEfficiency");
    comparison.metric = metric;
    this.sort = "shopEfficiency";
    this.order = "desc";
    this.syncUrl();
    this.requestUpdate();
  }
  private reset() {
    this.query = "";
    this.facets = {};
    this.sort = this.shopComparison ? "shopEfficiency" : this.profile.defaultSort;
    this.order = this.shopComparison ? "desc" : this.profile.defaultOrder;
    this.syncUrl();
  }
  private sortOptions() {
    if (this.shopComparison) return [
      { value: "shopEfficiency", label: this.shopMetricLabel(this.shopComparison.metric, this.comparisonCurrency()) },
      { value: "shopPrice", label: this.label("catalog.shop.price", "Price") },
    ];
    const presentation = this.profile.presentation;
    if (presentation === "member" || presentation === "support" || presentation === "song")
      return catalogSortOptions(presentation, (key, fallback, alias) => this.label(alias ?? key, fallback), {
        nativeScore: presentation === "song" && this.hasNativeMetaReference(),
        liveDeck: this.settings.resource === "song-meta" && this.metaMode === "live",
        ranks: this.settings.resource === "songs",
      });
    const options: Record<Exclude<Presentation, CatalogSortPresentation>, Array<[string, string, string]>> = {
      character: [
        ["order", "order", "Order"],
        ["id", "id", "ID"],
        ["title", "title", "Title"],
      ],
      comic: [
        ["id", "id", "ID"],
        ["title", "title", "Title"],
        ["subtitle", "subtitle", "Subtitle"],
        ["characters", "characters", "Characters"],
        ["release", "release", "Release"],
      ],
      stamp: [
        ["id", "id", "ID"],
        ["title", "title", "Title"],
        ["characters", "characters", "Characters"],
        ["release", "release", "Release"],
      ],
      background: [["title", "title", "Title"]],
      band: [["title", "title", "Title"]],
      "band-item": [
        ["order", "order", "Order"],
        ["id", "id", "ID"],
        ["title", "title", "Title"],
        ["band", "band", "Band"],
        ["levels", "level", "Levels"],
      ],
      item: [
        ["id", "order", "Order"],
        ["title", "title", "Title"],
        ["itemTypeName", "type", "Type"],
        ["max", "size", "Maximum"],
      ],
      system: [
        ["id", "id", "ID"],
        ["title", "title", "Title"],
        ["availability", "availability", "Availability order"],
        ["startAt", "starts", "Starts"],
        ["endAt", "ends", "Ends"],
        ["release", "release", "Release"],
      ],
    };
    const rows = this.settings.resource === "chat-customizations"
      ? [["id", "id", "ID"], ["title", "title", "Title"], ["kind", "type", "Type"]]
      : [...options[presentation]];
    if (this.settings.resource === "shop") rows.push(
      ["starRewards.paid", "catalog.shop.paidStars", "Paid Stars"],
      ["starRewards.free", "catalog.shop.freeStars", "Free Stars at purchase"],
      ["starRewards.pass", "catalog.shop.passStars", "Pass Stars"],
      ["starRewards.total", "catalog.shop.totalStars", "Total Stars"],
    );
    return rows.map(([value, key, fallback]) => ({
      value,
      label: this.label(key, fallback),
    }));
  }
  private renderMetaScatter(items: Item[]) {
    const numeric = this.metaNumeric();
    const metric = numeric.includes(this.sort) ? this.sort : "score";
    const axis = numeric.includes(this.metaX) ? this.metaX : "level";
    const options = this.sortOptions();
    const option = options.find((entry) => entry.value === metric);
    const formatter = (key: string) => {
      const percent = ["score", "eff", "sr", "justableRate", "deckReach"].includes(key);
      const number = new Intl.NumberFormat(this.settings.locale, { maximumFractionDigits: percent ? 0 : 1, notation: key.startsWith("rank") || ["deckScore", "deckPower", "deckPerMinute", "deckSkip"].includes(key) ? "compact" : "standard" });
      return (value: number) => (percent ? `${number.format(value * 100)}%` : number.format(value));
    };
    const format = formatter(metric);
    const value = (item: Item, key: string) =>
      key === "nativeScore" ? Number(this.nativeSongScore(item) ?? Number.NaN) : this.songMetaValue(item, key);
    return metaScatter({
      label: `${uiText(this.settings.locale, "catalog.analysis.fields.scatter")}${separator()}${option?.label ?? metric}`,
      xLabel: axis === "level" ? this.label("level", "Level") : (options.find((entry) => entry.value === axis)?.label ?? axis),
      yLabel: option?.label ?? metric,
      format,
      ...(axis === "level" ? {} : { xFormat: formatter(axis) }),
      points: items.map((item) => {
        const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
        const row = rows[0] || {};
        const difficulty = difficultyKey(row, Number(item.__difficultyIndex ?? 0));
        const y = value(item, metric);
        return {
          x: axis === "level" ? Number(row.sortLevel ?? row.displayLevel ?? row.playLevel) : value(item, axis),
          y,
          difficulty,
          label: `${this.itemTitle(item)}${separator()}${difficulty.toUpperCase()} ${row.displayLevel ?? row.playLevel ?? ""}${separator()}${format(y)}`,
          href: this.itemEntityLink(item, Number(row.difficulty ?? item.__difficultyIndex ?? 0)),
        };
      }),
    });
  }
  private missionTableIconSource = "";
  private renderStructuredList(items: Item[]) {
    if (
      this.profile.presentation === "song" &&
      !this.isProvider() &&
      this.missionTableIconSource !== this.dataServer()
    ) {
      this.missionTableIconSource = this.dataServer();
      this.ensureMissionIcons();
    }
    return html`
      <catalog-table-view
        .controller=${this}
        .items=${items}
        .difficulty=${this.selectedSongDifficulty}
        .locale=${this.settings.locale}
        .meta=${this.metaView}
        .favoriteVersion=${this.favorites.version}
      ></catalog-table-view>
    `;
  }
  private renderContent(items: Item[]) {
    const kind = this.profile.presentation;
    if (this.phase === "loading")
      return this.view === "grid" || !this.view
        ? html`
            ${collectionSkeleton(kind)}${loadingState(this.label("loading", "Loading"))}
          `
        : loadingState(this.label("loading", "Loading"));
    if (this.phase === "error")
      return errorState(this.label("unavailable", "Unavailable"), this.label("retry", "Retry"), () => void this.load());
    if (!items.length)
      return emptyState({
        title: this.label("empty", "No results"),
        icon: "search_off",
        action: this.items.length
          ? html`
              <button class="button button--tonal" type="button" @click=${() => this.reset()}>
                ${this.label("reset", "Reset")}
              </button>
            `
          : undefined,
      });
    if (this.settings.resource === "stamps" && this.view !== "table" && this.view !== "list") {
      return stampGrid(items.map(item => ({
        ...this.tileLink(item),
        title: this.itemTitle(item),
        titleLanguage: this.itemTitleLanguage(item),
        subtitle: this.stampSubtitle(item),
        adornment: this.tileAdornment(item, this.itemCharacterIds(item)),
        image: this.image(item),
        imageFallback: this.imageFallback(item),
        serverMark: catalogServerMark(this.unionEntry(item), this.settings.locale),
        onImageError: this.imageError,
      })));
    }
    const viewport =
      this.isProvider() && kind === "song" && this.view === "grid"
        ? this.viewportGrid.initialWindow(items.length, this.isConnected ? this.closest(".page-stage") : null)
        : undefined;
    const collection =
      this.view === "table"
        ? this.metaChart && this.settings.resource === "song-meta"
          ? html`
              ${this.renderMetaTierBands()}${this.renderMetaScatter(items)}
            `
          : html`
              ${this.renderMetaTierBands()}${this.renderStructuredList(items)}
            `
        : this.view === "list"
          ? collectionList(
              items.map((item) => {
                const href = this.itemEntityLink(item);
                return {
                  id: this.itemKey(item),
                  title: this.itemTitle(item),
                  titleLanguage: this.itemTitleLanguage(item),
                  subtitle: this.tileDescriptionContent(item),
                  trailing: this.itemExclusive(item),
                  action: this.renderSongFavorite(item),
                  image: this.image(item),
                  href,
                  onOpen: () => this.open(item),
                  static: !href && !this.itemDetailAvailable(item),
                };
              }),
            )
          : html`
              <div
                class=${`collection collection--${kind}`}
                ?data-viewport-grid=${Boolean(viewport)}
                style=${viewport ? `--viewport-grid-item-block-size:${viewport.blockSize}px` : nothing}
              >
                ${
                this.isProvider() && kind === "song"
                  ? repeat(
                      items,
                      (item) => this.itemKey(item),
                      (item, index) => this.renderTile(item, !!viewport && index >= viewport.end),
                    )
                  : items.map((item) => this.renderTile(item))
              }
              </div>
            `;
    return collection;
  }

  /** The catalog card anatomy, also used by linked event member/support cards. */
  cardTileOptions(item: Item, kind: "member" | "support"): TileOptions {
    const name = this.first(item, ["prefix", "cardName", "name"]);
    const resolved = resolveLocalizedText(name, this.settings.locale);
    const title = cleanMarkup(resolved.text) || "—";
    const image = this.imageSource(this.first(item, ["images.thumbnail", "thumbnail", "image"]));
    const attribute = this.itemAttributeMark(item);
    const rarity = this.itemRarityMark(item);
    const relation = this.itemCharacterRelation(item);
    const attributeLabel = this.fieldValue(item, "cardType");
    const rarityLabel = this.fieldValue(item, "rarity");
    return {
      ...catalogCardTile({
        kind,
        title,
        titleLanguage: resolved.locale,
        relation,
        image,
        attributeIcon: attribute,
        attributeLabel,
        rarityIcon: rarity,
        rarityLabel,
      }),
      imageFallback: image,
      onImageError: this.imageError,
    };
  }

  /** Shared catalog song title preference, artist line, jacket and native marks. */
  songTileOptions(item: Item): TileOptions {
    return {
      ...songTile(
        item,
        {
          locale: this.settings.locale,
          title: (entry) => songTitle(entry, this.settings.locale),
          image: (entry) =>
            this.imageSource(this.first(entry, ["jacketUrl", "jacketThumbUrl", "jacket", "thumbnail", "image"])),
          artist: (entry) => {
            const names = this.songPerformer(entry).names;
            return names.length ? localizedList(names, this.settings.locale) : this.itemArtistContent(entry);
          },
          bandIcon: (entry) => String(this.itemBand(entry, Number(entry.bandId || 0))?.icon || ""),
          performerAdornment: (entry) =>
            songPerformerAdornment(this.songPerformer(entry), (source) => this.imageForLocale(source)),
          imageForLocale: (source) => this.imageForLocale(source),
          attributeMark: (entry) => this.itemAttributeMark(entry, true),
          attributeLabel: (entry) => this.fieldValue(entry, "musicType"),
        },
        "",
        [
          this.fieldValue(item, "musicCategories")
            ? { at: "bottom-start", text: this.fieldValue(item, "musicCategories") }
            : null,
        ],
      ),
      aspectRatio: 1,
    };
  }

  private favoriteRef(item: Item) {
    if (this.profile.presentation !== "song" || this.isProvider() || !this.itemDetailAvailable(item)) return;
    const server = (item === this.selected && this.unionDetail?.activeServer) || this.itemSourceServer(item);
    const ref = { server, musicId: String(item.musicId ?? this.itemEntityId(item)) };
    return isSongFavoriteRef(ref) ? ref : undefined;
  }

  renderSongFavorite(item: Item) {
    if (this.settings.resource !== "songs") return nothing;
    const ref = this.favoriteRef(item);
    return ref ? songFavoriteButton(this.favorites, ref, this.settings.locale, this.itemTitle(item)) : nothing;
  }

  private tileLink(item: Item) {
    const href = this.itemEntityLink(item);
    const locked = !href && !this.itemDetailAvailable(item);
    return { href, onOpen: href || locked ? undefined : () => this.open(item), static: locked, itemId: this.itemKey(item) };
  }
  private renderTile(item: Item, offscreen = false) {
    const kind = this.profile.presentation;
    const link = this.tileLink(item);
    if (kind === "system") return this.renderSystemTile(item, this.settings.resource, link);
    const image = this.image(item);
    const title = this.itemTitle(item);
    if (kind === "member" || kind === "support")
      return tile(
        this.unionTile({ ...this.cardTileOptions(item, kind), ...link }, item),
      );
    if (kind === "character")
      return tile(
        this.unionTile(
          {
            kind: "character",
            title,
            titleLanguage: this.itemTitleLanguage(item),
            // A character's band is what tells two of them apart, and it is the
            // same subhead every other card in the archive carries.
            subtitle: this.itemBandName(item),
            label: title,
            image,
            placeholder: icon("person", 32),
            ...link,
            onImageError: this.imageError,
            style: `--entity-accent:${String(item.colorCode || "var(--md-sys-color-primary)")}`,
          },
          item,
        ),
      );
    const ids = this.itemCharacterIds(item);
    if (kind === "song")
      return html`
        <div class="catalog-song-tile" ?data-viewport-grid-offscreen=${offscreen}>
          ${tile(this.unionTile({ ...this.songTileOptions(item), ...link }, item))}
          <div class="catalog-song-tile__actions">
            ${!link.static && item.musicUrl
              ? iconButton({
                  className: "catalog-song-tile__play",
                  variant: "tonal",
                  icon: "play_arrow",
                  label: `${this.label("play", "Play")}: ${title}`,
                  onClick: () => void this.toggleSong(item),
                })
              : nothing}
            ${this.renderSongFavorite(item)}
          </div>
        </div>
      `;
    const attribute = this.itemAttributeMark(item);
    return tile(
      this.unionTile(
        {
          kind,
          title,
          titleLanguage: this.itemTitleLanguage(item),
          subtitle: this.tileDescriptionContent(item),
          adornment: this.tileAdornment(item, ids),
          label: title,
          image,
          imageFallback: this.imageFallback(item),
          placeholder: kind === "band-item" ? icon("piano", 32) : icon("image", 32),
          // Source art is heterogeneous across the catalogue. A stable media
          // box keeps the grid rhythmic, while contain preserves the source when
          // its indexed dimensions do not match the presentation fallback.
          fit: "contain",
          natural: kind === "background",
          ...link,
          onImageError: this.imageError,
          style: kind === "band" ? `--entity-accent:${String(item.color || "var(--md-sys-color-primary)")}` : undefined,
          marks: [
            attribute
              ? {
                  at: "start" as const,
                  image: attribute,
                  label: this.fieldValue(item, "cardType"),
                }
              : null,
            kind === "stamp" && this.settings.resource === "stickers" && this.isRetired(item)
              ? {
                  at: "bottom-end" as const,
                  text: this.label("retired", "Retired"),
                  accent: "var(--md-sys-color-error)",
                }
              : null,
          ],
        },
        item,
      ),
    );
  }
  private renderSystemTile(
    item: Item,
    resource: string,
    link: Pick<TileOptions, "href" | "onOpen" | "itemId" | "static">,
    pin?: { server: string; releaseId: string },
  ) {
    const asset = (value: unknown) => {
      const path = this.imageSource(value);
      return pin ? this.pinnedUnionAsset(path, pin) : path;
    };
    const name = resolveLocalizedText(item.title, this.settings.locale);
    const title = catalogTitleText(name.text, resource);
    const image = asset(item.image);
    const event = resource === "events";
    return tile(this.unionTile({
      ...link,
      kind: "system",
      title,
      titleLanguage: name.locale,
      label: title,
      subtitle: this.systemTileSubtitle(item, resource),
      image,
      imageFallback: image,
      media: event && item.logo ? eventArtwork(asset(item.backgroundImage), asset(item.logo), title, true, this.settings.locale, image) : undefined,
      aspectRatio: event ? "16 / 9" : undefined,
      placeholder: icon("image", 32),
      fit: "contain",
      onImageError: this.imageError,
      marks: this.entryState(item) === "ended"
        ? [{ at: "bottom-end", text: this.label("ended", "Ended"), accent: "var(--md-sys-color-error)" }]
        : undefined,
    }, item));
  }
  private async toggleSong(item: Item, bulk = false) {
    const track = (item: Item) => {
      const rows = asItems(item.difficulty);
      const difficulty = this.profile.perDifficulty
        ? Number(item.__difficultyIndex)
        : this.selected === item
          ? this.detailDifficulty
          : rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
      return {
        id: this.itemKey(item),
        favoriteRef: this.favoriteRef(item),
        songKey: `${this.settings.origin === "sekai" ? "sekai" : this.isProvider() ? "gbp" : "our-notes"}:${this.itemSourceServer(item)}:${item.musicId || this.itemId(item)}`,
        title: this.itemTitle(item),
        titleSource: item.musicTitle || item.title,
        artistSource: item.bandName || item.artist,
        titleLanguage: this.itemTitleLanguage(item),
        artist: this.itemArtist(item),
        cover: String(item.jacketUrl || item.jacketThumbUrl || ""),
        url: String(item.musicUrl || ""),
        detailPath: this.itemEntityLink(item, difficulty >= 0 ? difficulty : undefined),
      };
    };
    if (!this.itemDetailAvailable(item)) return;
    const requested = track(item);
    const { AudioDock } = await import("./runtime/audio-dock");
    const dock = AudioDock.ensure();
    if (bulk) {
      if (this.payload) await this.ensureCollection();
      await dock.playTrack(
        requested,
        this.filtered()
          .filter((entry) => entry.musicUrl && this.itemDetailAvailable(entry))
          .map(track),
      );
    } else await dock.enqueueTrack(requested, true);
  }
  private detailMediaItems(item: Item) {
    const portraits = this.profile.presentation === "character" ? CHARACTER_ART[Number(item.characterId)] : undefined;
    if (portraits?.length)
      return portraits.map((portrait, index) => ({
        ...portrait,
        id: `visual${index + 1}`,
        label: `${uiText(this.settings.locale, "media.images.fields.portrait")} ${String(index + 1).padStart(2, "0")}`,
      }));
    const images = item.images && typeof item.images === "object" ? (item.images as Item) : {};
    const candidates: Array<{
      id: string;
      label: string;
      source: unknown;
      videoSequence?: { clips: GalleryClip[] };
      animatedOverlay?: GalleryClip;
    }> =
      this.profile.presentation === "member"
        ? [
            // The animated card's gacha movie is one gallery entry directly
            // left of the default full-art still; the still stays default.
            ...this.cardMovieGalleryEntries(item),
            {
              id: "full",
              label: this.label("details", "Full"),
              source: images.full || images.thumbnail,
              animatedOverlay: this.cardAnimatedOverlay(item),
            },
            { id: "character", label: this.label("character", "Character"), source: images.character },
            { id: "background", label: this.label("stage", "Background"), source: images.background },
            { id: "skill", label: this.label("skills", "Skill"), source: images.skill },
          ]
        : this.profile.presentation === "character"
          ? [
              {
                id: "sprite",
                label: this.label("character", "Character"),
                source: item.spriteImage || item.profileImage,
              },
              { id: "profile", label: this.label("profile", "Profile"), source: item.profileImage },
              { id: "face", label: this.label("visual", "Visual"), source: item.faceImage },
            ]
          : this.profile.presentation === "support"
            ? [
                { id: "full", label: this.label("details", "Full"), source: images.full || images.thumbnail },
                { id: "skill", label: this.label("skills", "Skill"), source: images.skill },
              ]
            : [
                { id: "full", label: this.label("details", "Preview"), source: this.detailImage(item) },
                ...(this.settings.resource === "events" && item.logo
                  ? [{ id: "logo", label: this.label("eventLogo", "Event logo"), source: item.logo }]
                  : []),
                ...(this.settings.resource === "events" && item.image
                  ? [{ id: "banner", label: this.label("eventBanner", "Event banner"), source: item.image }]
                  : []),
              ];
    const seen = new Set<string>();
    const imageVariants = (item.imageVariants || {}) as Record<string, Record<string, string>>;
    // The current locale's own artwork leads its group; the rest keep a stable order.
    const localeTag = (
      { ja: "ja", en: "en", ko: "ko", "zh-CN": "zh-Hans", "zh-TW": "zh-Hant" } as Record<string, string>
    )[this.settings.locale];
    const languages = ["ja", "en", "zh-Hant", "zh-Hans", "ko"].sort(
      (a, b) => Number(b === localeTag) - Number(a === localeTag),
    );
    const languageNames = new Intl.DisplayNames([this.settings.locale], { type: "language" });
    return candidates.flatMap((entry) => {
      // The gacha-movie entry uses the card thumbnail as its poster; that
      // same URL may legitimately be another entry's still, so it never joins
      // the source de-duplication and never takes image locale variants.
      if (entry.videoSequence) return [entry];
      const source = typeof entry.source === "string" ? entry.source : "";
      if (!source || seen.has(source)) return [];
      seen.add(source);
      // Variant keys are the bare asset paths; sources may carry a release query.
      const variants = imageVariants[source] || imageVariants[source.split("?")[0] || source];
      if (variants)
        return languages.flatMap((language) => {
          const variant = variants[language];
          return variant
            ? [
                {
                  ...entry,
                  id: `${entry.id}:${language}`,
                  label: `${entry.label}${separator()}${languageNames.of(language) || language}`,
                  source: variant,
                },
              ]
            : [];
        });
      return [{ ...entry, source }];
    });
  }
  private renderDetailLeading(item: Item) {
    const song = this.profile.presentation === "song";
    const characterIds = this.itemCharacterIds(item);
    const character = this.character(characterIds[0] || Number(item.characterId || 0));
    const band = this.band(Number(item.bandId || character?.bandId || 0));
    const card = ["member", "support"].includes(this.profile.presentation);
    const rarity = card ? this.rarityMark(item.rarity) : "";
    const attribute = ["member", "support", "song"].includes(this.profile.presentation)
      ? this.attributeMark(
          song ? item.musicType : item.cardType,
          song,
        )
      : "";
    const entity = String((card ? "" : character?.faceImage) || band?.logo || band?.icon || "");
    return html`
      <span class="detail-header-leading">
        ${
          song
            ? this.tileAdornment(item, characterIds)
            : card && characterIds.length
              ? this.characterAvatars(characterIds)
              : entity
                ? html`
                    <img class="detail-header-entity" src=${this.imageForLocale(entity)} alt=${this.secondary(item)} />
                  `
                : nothing
        }${
          rarity
            ? html`
                <img
                  class="detail-header-mark detail-header-mark--rarity"
                  src=${rarity}
                  alt=${this.fieldValue(item, "rarity")}
                />
              `
            : nothing
        }${
          attribute
            ? html`
                <img
                  class="detail-header-mark"
                  src=${attribute}
                  alt=${this.fieldValue(item, song ? "musicType" : "cardType")}
                />
              `
            : nothing
        }
      </span>
    `;
  }
  selectSongDifficulty(key: string) {
    this.selectedSongDifficulty = key;
    this.resultCache = undefined;
    const params = new URLSearchParams(location.search);
    params.set("chartDifficulty", key);
    if (this.selected) {
      const rows = Array.isArray(this.selected.difficulty) ? (this.selected.difficulty as Item[]) : [];
      const index = rows.findIndex((row, index) => difficultyKey(row, index) === key);
      if (index >= 0) {
        this.detailDifficulty = index;
        params.set("difficulty", String(index));
      }
    }
    history.replaceState(history.state, "", `${location.pathname}?${params}${location.hash}`);
    this.locationStateUrl = `${location.pathname}${location.search}`;
  }
  private chartRow(item: Item) {
    const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    return rows[this.detailDifficulty] || rows.find((row) => row.file) || {};
  }
  private songChartMeta(item: Item) {
    const meta = this.itemSongMeta(item);
    if (!meta) return {};
    const song = meta[String(item.musicId || "")] as Item | undefined;
    const difficulty = song?.[String(this.detailDifficulty)] as Item | undefined;
    return (difficulty?.chart as Item | undefined) || {};
  }
  /** Song-level gekisou mission pattern merged with the selected difficulty's
   * per-segment metrics (both live in the song-meta entry). */
  private songGekisouMeta(item: Item) {
    const meta = this.itemSongMeta(item) ?? {};
    const song = meta[String(item.musicId || "")] as Item | undefined;
    const difficulty = song?.[String(this.detailDifficulty)] as Item | undefined;
    const gekisou: Item = {
      icons: this.missionIcons,
      ...((song?.gekisou as Item | undefined) || {}),
      ...((difficulty?.gekisou as Item | undefined) || {}),
    };
    const source = String(this.chartRow(item).file || "");
    const cached = this.detailSongTimings.get(this.songTimingKey(item, source));
    if (cached) gekisou.segments = cached.map((timing, index) => ({ ...asItems(gekisou.segments)[index], timing }));
    return gekisou;
  }
  private detailSongTimings = new Map<string, GekisoTimingSegment[]>();
  private songRateSnapshots = new Map<string, NonNullable<import("./song-detail-rewards").SongSummaryRenderOptions["chartRates"]>>();
  private songRateKey(identity: CrossCatalogIdentity, id: string) {
    return JSON.stringify([identity.server, identity.releaseId, identity.sourceId, id]);
  }
  private detailSongRates(item: Item) {
    const rates = this.detailAux.chartRates as import("./song-detail-rewards").SongSummaryRenderOptions["chartRates"];
    const identity = this.songTimingIdentity(item);
    return rates ?? (identity ? this.songRateSnapshots.get(this.songRateKey(identity, this.itemId(item))) : undefined);
  }
  private songTimingIdentity(item: Item) {
    const entry = this.unionEntry(item);
    return entry?.perServer[entry.displayServer]?.identity ?? this.nativeCatalogPin;
  }
  private songTimingKey(item: Item, source: string) {
    const identity = this.songTimingIdentity(item);
    return JSON.stringify([identity?.server, identity?.releaseId, identity?.sourceId, source]);
  }
  private async ensureDetailSongTiming(item: Item, { source, chart, signal }: SongChartReady) {
    const identity = this.songTimingIdentity(item);
    if (!identity || !OFFICIAL_CATALOG_SERVERS.includes(identity.server) || this.isProvider()) return;
    const key = this.songTimingKey(item, source);
    if (this.detailSongTimings.has(key)) return;
    const meta = this.songGekisouMeta(item), segments = asItems(meta.segments);
    const missions = songMissions(item);
    if (!missions.includes("Combo") || (segments.length === chart.feverMs.length && segments.every(segment => segment.timing !== undefined))) return;
    try {
      const { gekisoTiming, perfectTimings } = await import("../lib/team-builder/gekiso-timing");
      let windows: ReadonlyMap<number, PerfectTiming>;
      if (meta.perfectTimings) windows = new Map(Object.entries(meta.perfectTimings as Record<string, PerfectTiming>).map(([type, value]) => [Number(type), value]));
      else {
        const [{ dataRows, nativeRow }, tools] = await Promise.all([
          import("../lib/team-builder/data"),
          crossServerPublicCache().readCollection("live-tools", { ...identity, server: identity.server as OfficialCatalogServer }, signal),
        ]);
        windows = perfectTimings(dataRows((tools as Item).judgementTiming).map(value => {
          const row = nativeRow(value);
          return { assistLevel: Number(row.assistLevel), noteSimulateJudgement: Number(row.noteSimulateJudgement),
            noteJudgementType: Number(row.noteJudgementType), beforeMs: Number(row.beforeMs ?? row.before), afterMs: Number(row.afterMs ?? row.after) };
        }));
      }
      if (signal.aborted || !this.isConnected || !this.selected || this.songTimingKey(this.selected, String(this.chartRow(this.selected).file || "")) !== key) return;
      this.detailSongTimings.set(key, gekisoTiming(chart, windows));
      while (this.detailSongTimings.size > 12) this.detailSongTimings.delete(this.detailSongTimings.keys().next().value!);
      this.requestUpdate();
    } catch {
      return;
    }
  }
  private missionIconRequests = new RequestScope();
  private missionIconSource = "";
  private missionIcons: Record<string, string> = {};
  private missionIconProvision?: Promise<void>;
  private ensureMissionIcons() {
    if (this.isProvider()) return;
    const server = this.dataServer();
    if (this.missionIconSource !== server) {
      this.missionIconRequests.cancel();
      this.missionIconSource = server;
      this.missionIcons = {};
      this.missionIconProvision = undefined;
    }
    if (Object.keys(this.missionIcons).length || this.missionIconProvision) return;
    const signal = this.missionIconRequests.begin();
    const pending = fetchJson<import("../../packages/api-client/src/chart-assets").HaneokaChartAssets>(
      `${catalogUrl("chart-assets", "", server)}?projection=${HANEOKA_CHART_ASSETS_PROJECTION}`,
      { signal },
    )
      .then((assets) => {
        if (this.isConnected && this.missionIconRequests.current(signal)) {
          const descriptor = Object.entries(assets.sources).find(([path]) => path.endsWith("/LiveAtlas.spriteatlasv2"))![1];
          this.missionIcons = gekisouMissionIcons(descriptor, server);
          this.requestUpdate();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.missionIconProvision === pending) this.missionIconProvision = undefined;
      });
    this.missionIconProvision = pending;
  }
  private sonolusUrl(item: Item) {
    if (this.profile.presentation !== "song" || !this.itemDetailAvailable(item)) return "";
    const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    const selectedDetail = this.selected && this.itemKey(item) === this.itemKey(this.selected);
    const row = this.profile.perDifficulty
      ? rows[0]
      : selectedDetail
        ? this.chartRow(item)
        : rows.find((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty) ||
          rows.find((row) => row.file);
    if (!row?.file) return "";
    const difficulty = difficultyKey(row, rows.indexOf(row));
    if (this.settings.origin === "sekai") return "";
    const source = this.isProvider() ? "gbp" : this.itemSourceServer(item);
    if (source !== "gbp" && source !== "jp" && source !== "intl") return "";
    return `${sonolusServerLink()}/levels/${encodeURIComponent(releaseChartLevelName(source, String(Number(item.musicId || 0)), difficulty))}`;
  }
  private chartPageTitle(item: Item) {
    const chart = this.chartRow(item);
    const difficulty = String(chart.difficultyName || "").trim();
    const level = chart.displayLevel ?? chart.playLevel ?? chart.sortLevel;
    const suffix = [difficulty && difficulty.toUpperCase(), level == null ? "" : String(level)]
      .filter(Boolean)
      .join(" ");
    return suffix ? `${this.itemTitle(item)} — ${suffix}` : this.itemTitle(item);
  }
  private ensureChartPlayer() {
    if (this.selected && !isContentVisible(this.settings.resource, this.selected, this.itemId(this.selected))) return Promise.resolve();
    return (this.chartPlayerProvision ??= import("./runtime/chart-simulator").then(() => undefined));
  }
  private chartPageHref(item: Item) {
    // A meta row identifies as `<musicId>-<difficulty>`; the chart page is
    // the owning song's.
    const fallback = this.itemId(item);
    const id = this.profile.perDifficulty ? String(item.musicId || fallback) : fallback;
    const server = this.itemSourceServer(item);
    const locale = this.settings.locale as Locale;
    const target = new URL(
      this.isProvider()
        ? providerEntityRoute({ provider: this.settings.origin === "sekai" ? "sekai" : "bestdori", locale, resource: "songs", id, view: "chart" })
        : chartPath({ server, locale, id }),
      location.href,
    );
    if (this.isProvider() && this.selectedSongDifficulty !== "expert")
      target.searchParams.set("chartDifficulty", this.selectedSongDifficulty);
    target.searchParams.set("difficulty", String(this.detailDifficulty));
    return returnLink(`${target.pathname}${target.search}`, `${location.pathname}${location.search}`);
  }
  private rankingPageHref(item: Item) {
    const target = new URL(
      rankingPath({
        server: this.dataServer(),
        locale: this.settings.locale as Locale,
        id: String(item.musicId || this.itemId(item)),
      }),
      location.href,
    );
    return returnLink(`${target.pathname}${target.search}`, `${location.pathname}${location.search}`);
  }
  private async openChart() {
    if (this.settings.entityContext && !this.settings.chartPage) {
      await navigateDetailPage(this.chartPageHref(this.selected || {}), "push");
      return;
    }
    await this.ensureChartPlayer();
    this.chartOpen = true;
  }
  /**
   * A catalogue table row opens the canonical chart page directly. open()
   * navigates to the song document first, and any chart state raised on this
   * collection screen is discarded with that navigation — the row's chart
   * never appeared.
   */
  openChartFor(item: Item) {
    if (this.pendingNavigation) return;
    const kind = this.canonicalKind();
    if (!kind) {
      // No canonical chart page from this origin: open the detail inline and
      // raise the chart on it, as the table did before canonical navigation.
      void this.open(item).then(() => this.openChart());
      return;
    }
    const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    const own = Number(item.__difficultyIndex);
    const preferred = rows.findIndex((row, index) => difficultyKey(row, index) === this.selectedSongDifficulty);
    // A meta row speaks for its own difficulty; the songs table keeps the
    // difficulty the catalogue picker has selected.
    this.detailDifficulty =
      this.profile.perDifficulty && Number.isFinite(own) && own >= 0
        ? own
        : preferred >= 0
          ? preferred
          : Math.min(3, Math.max(0, rows.length - 1));
    const returnTo = returnStateFromLocation(location.pathname, location.search, kind);
    const href = this.chartPageHref(item);
    this.captureLocationState(returnTo, this.itemKey(item));
    this.pendingNavigation = href;
    void navigateDetailPage(href, "push").finally(() => {
      if (this.pendingNavigation === href) this.pendingNavigation = "";
    });
  }
  private async downloadChartImage(item: Item) {
    const simulator = this.querySelector<HTMLElement & { downloadOverview: (meta: unknown) => Promise<void> }>(
      "chart-simulator",
    );
    if (!simulator) return;
    const bandId = Number(item.bandId || 0);
    const payload = createChartOverviewMeta({
      title: songTitle(item, this.settings.locale),
      song: item, difficulty: this.chartRow(item), chartMeta: this.songChartMeta(item), locale: this.settings.locale,
      label: key => this.label(key, key), localized: value => this.localized(value),
      jacket: typeof item.jacketUrl === "string" ? item.jacketUrl : undefined,
      attributeIcon: this.attributeMark(item.musicType, true) || undefined,
      bandIcon: this.bandIcon(bandId) || undefined, bandName: this.bandName(bandId) || undefined,
      publishedAt: this.fieldValue(item, "publishedAt"),
    });
    await simulator.downloadOverview(payload);
  }

  private renderDetailActions(item: Item) {
    if (this.profile.presentation !== "song") return nothing;
    return songDetailActions({
      locale: this.settings.locale,
      leading: !this.isProvider() ? html`
        ${this.settings.entityContext ? nothing : this.renderSongFavorite(item)}
        <a class="icon-button" href=${this.rankingPageHref(item)} aria-label=${this.label("catalog.rankings.songs.title", "Song ranking")}>
          <svg class="material-icon" width="24" height="24"><use href="/icons.svg#bar_chart"></use></svg>
        </a>` : nothing,
      onPlay: item.musicUrl ? () => void this.toggleSong(item) : undefined,
      onChart: this.chartRow(item).file ? () => void this.openChart() : undefined,
      sonolus: this.sonolusUrl(item),
      editor: this.chartEditorHref(item),
    });
  }

  private renderChartPageActions(item: Item) {
    if (!this.chartRow(item).file) return nothing;
    return chartPageActions({
      locale: this.settings.locale,
      mode: this.chartMode,
      onMode: mode => { this.chartMode = mode; },
      onDownload: () => void this.downloadChartImage(item),
      editor: this.chartEditorHref(item),
    });
  }
  private chartEditorHref(item: Item): string | undefined {
    if (this.settings.origin !== "bestdori" || !this.chartRow(item).file) return;
    const query = new URLSearchParams({
      provider: "bestdori", region: this.bestdoriRegion(), songId: String(item.musicId),
      difficulty: difficultyKey(this.chartRow(item), this.detailDifficulty),
    });
    return editorDocumentPath(this.settings.locale, "chart-editor", query);
  }
  /** Sekai scores are SUS files; the player reads them through the Sekai plugin. */
  private renderChartPlayer(item: Item, chart: Item, label: string) {
    const sekai = this.settings.origin === "sekai";
    return html`
      <chart-simulator
        source=${String(chart.file)}
        chart-format=${sekai ? "sus" : ""}
        offset-ms=${sekai ? Number(item.chartOffsetMs || 0) : 0}
        audio-url=${String(item.musicUrl || "")}
        band-id=${Number(item.bandId || 1)}
        .performanceSource=${!sekai && this.dataServer() !== "bestdori" && typeof item.musicId === "number"
          ? { musicId: item.musicId, mvUrl: typeof item.mvUrl === "string" ? item.mvUrl : undefined,
              bandId: Number(item.bandId || 0) }
          : undefined}
        .gekisouMissionTypes=${!sekai && item.gekisou && typeof item.gekisou === "object"
          ? (item.gekisou as { missionTypes?: readonly number[] }).missionTypes : undefined}
        .introContent=${{
          title: this.itemTitle(item),
          artist: this.itemArtist(item),
          lyricist: this.localized(item.lyricist),
          composer: this.localized(item.composer),
          arranger: this.localized(item.arranger),
          jacketUrl: typeof item.jacketUrl === "string" ? this.imageForLocale(item.jacketUrl) : undefined,
          difficulty: String(chart.difficultyName || ""),
          level: chart.displayLevel ?? chart.playLevel,
          layoutMode: "lightweight",
          ...(!sekai && item.gekisou && typeof item.gekisou === "object" ? {
            gekisou: {
              enabled: true,
              missions: ((item.gekisou as { missionTypes?: readonly number[] }).missionTypes ?? [])
                .map(value => gekisouMission(value))
                .filter((mission): mission is NonNullable<typeof mission> => Boolean(mission))
                .map(mission => ({ label: this.label(mission.key, mission.fallback),
                  kind: mission.icon as "combo" | "luck" | "just" })),
            },
          } : {}),
        }}
        label=${label}
        locale=${this.settings.locale}
        server=${this.dataServer()}
        .mode=${this.chartMode}
      ></chart-simulator>
    `;
  }
  private renderChartPage(item: Item) {
    const chart = this.chartRow(item);
    if (!chart.file)
      return html`
        <section class="chart-page chart-page--empty" aria-live="polite">
          <p>${this.label("unavailable", "Unavailable")}</p>
        </section>
      `;
    return html`
      <section class="chart-page" aria-label=${this.chartPageTitle(item)}>
        ${this.renderChartPlayer(item, chart, this.chartPageTitle(item))}
      </section>
    `;
  }
  renderDetailMedia(item: Item) {
    const media = this.detailMediaItems(item);
    if (!media.length) return nothing;
    const localeTag = { "zh-TW": "zh-Hant", "zh-CN": "zh-Hans" }[this.settings.locale] || this.settings.locale;
    const active =
      this.activeMedia === "full"
        ? media.find((entry) => entry.id === `full:${localeTag}`)?.id ||
          media.find((entry) => entry.id === "full:ja")?.id ||
          this.activeMedia
        : this.activeMedia;
    return html`
      <image-gallery
        ?natural=${["events", "gacha"].includes(this.settings.resource)}
        .images=${media.map((entry) => ({
          ...entry,
          // detailMediaItems widened source to unknown for the still entries;
          // every entry it emits has verified the source is a string.
          source: entry.source as string,
          candidates: (entry as { videoSequence?: unknown }).videoSequence
            ? undefined
            : entry.id.includes(":")
              ? [entry.source as string]
              : this.localizedImageCandidates(entry.source as string),
        }))}
        .active=${active}
        .locale=${this.settings.locale}
        .title=${this.itemTitle(item)}
        @image-change=${(event: CustomEvent<string>) => {
          this.activeMedia = event.detail;
          this.setDetailQuery("media", this.activeMedia);
        }}
      ></image-gallery>
    `;
  }
  private cardMovieClip(item: Item, key: string, label: string): GalleryClip | undefined {
    const movie = (item.movies as Item | undefined)?.[key] as Item | undefined;
    if (typeof movie?.displayUrl !== "string") return undefined;
    return {
      url: movie.displayUrl,
      label,
      filename: `card-${item.cardId}-${key}.mp4`,
      width: Number(movie.displayWidth),
      height: Number(movie.displayHeight),
    };
  }
  private cardMovieGalleryEntries(item: Item) {
    if (this.profile.presentation !== "member") return [];
    const images = item.images as Item | undefined;
    const poster = String(images?.full || images?.thumbnail || "");
    const clips = [
      this.cardMovieClip(item, "gacha", uiText(this.settings.locale, "catalog.cards.animations.cutIn")),
      this.cardMovieClip(item, "showcase", uiText(this.settings.locale, "catalog.cards.animations.showcase")),
      this.cardMovieClip(item, "gachaIntro", uiText(this.settings.locale, "catalog.cards.animations.intro")),
      this.cardAnimatedOverlay(item),
    ].filter((clip): clip is GalleryClip => Boolean(clip));
    if (clips.length < 2 || !poster) return [];
    return [{
      id: "movie:gacha",
      label: this.label("cardMovieGacha", "Gacha movie"),
      source: poster,
      videoSequence: { clips },
    }];
  }
  private cardAnimatedOverlay(item: Item): GalleryClip | undefined {
    if (this.profile.presentation !== "member") return undefined;
    const clip = this.cardMovieClip(item, "showcaseLoop", uiText(this.settings.locale, "catalog.cards.animations.animated"));
    return clip ? { ...clip, loop: true } : undefined;
  }
  progressionRows(key: string) {
    const document = (this.detailAux.progression as Item | undefined) || {};
    return asItems(document[key]).map((row) => ((row.raw as Item | undefined) || row) as Item);
  }
  itemsFrom(value: unknown) {
    return asItems(value);
  }
  private uniqueNumbers(values: unknown[]) {
    return [...new Set(values.map(Number).filter((value) => Number.isFinite(value) && value > 0))].sort(
      (a, b) => a - b,
    );
  }
  private cardControlData(item: Item) {
    return (
      this.cardDetail?.cardControlData(this, item) || {
        support: this.profile.presentation === "support",
        levelRows: [],
        awakeRows: [],
        rankRows: [],
        supportRankRows: [],
        training: [],
        awakening: [],
        rank: [],
        live: [],
        gekisou: [],
        levels: [],
      }
    );
  }
  private initializeCardDetailState(item: Item) {
    this.cardDetail?.initializeCardDetailState(this, item);
  }
  private renderCardStats(item: Item) {
    return this.cardDetail?.renderCardStats(this, item) ?? nothing;
  }
  private renderCardRelations(item: Item) {
    return this.cardDetail?.renderCardRelations(this, item) ?? nothing;
  }
  private renderAssociatedCost(kind: string, label: string, to: number) {
    const associations = this.detailAux.associations as Item | undefined;
    if (!Array.isArray(associations?.upgrades)) return undefined;
    const steps = (associations.upgrades as Item[]).filter((row) => row.kind === kind);
    if (!steps.length) return undefined;
    const step = steps.find((row) => Number(row.to) === to);
    const costItem = (cost: Item) => {
      const reference = cost.reference as Item | undefined;
      const item = this.gameItems.find((row) => Number(row.itemId) === Number(cost.itemId));
      const resource = resourceKindForCollection(String(reference?.resource || ""));
      return {
        identity:
          reference?.resource && reference.id !== undefined
            ? `${reference.resource}:${reference.id}`
            : cost.itemId !== undefined
              ? `items:${cost.itemId}`
              : "",
        name: this.localized(reference?.name || item?.name) || this.label("required", "Required"),
        image: String(reference?.image || item?.image || ""),
        count:
          typeof cost.count === "number" || (typeof cost.count === "string" && cost.count.trim())
            ? Number(cost.count)
            : Number.NaN,
        ...(resource && reference?.id !== undefined
          ? { href: this.relatedEntityHref(resource, String(reference.id)) }
          : {}),
      };
    };
    return fold(
      this,
      `cost-${kind}`,
      label,
      upgradeCost({
        label,
        from: Number(step?.from ?? Math.max(kind === "level" ? 0 : 1, to - 1)),
        to,
        locale: this.settings.locale,
        scope: `${this.dataServer()}:${this.payload?.releaseId ?? this.nativeCatalogPin?.releaseId ?? ""}:${this.payload?.sourceId ?? this.nativeCatalogPin?.sourceId ?? ""}:${this.settings.resource}:${this.selectedId}:${kind}`,
        initial: kind === "level" ? 0 : 1,
        items: asItems(step?.costs).map(costItem),
        steps: steps.map((row) => ({
          from: Number(row.from),
          to: Number(row.to),
          items: asItems(row.costs).map(costItem),
        })),
      }),
    );
  }
  renderCardCosts(item: Item, data: ReturnType<CatalogScreen["cardControlData"]>) {
    const piece = this.gameItems.find((entry) => Number(entry.itemId) === Number(item.rankUpItemId));
    if (data.support) {
      const images = item.images as Item | undefined;
      const duplicate = { name: item.prefix || item.cardName, image: images?.thumbnail };
      return (
        this.renderAssociatedCost("rank", this.label("rank", "Rank"), this.detailRank) ??
        this.renderCostList(
          "cost-rank",
          this.label("rank", "Rank"),
          data.supportRankRows.map((row: Item) => ({
            level: row._rank,
            count: row._requiredRankUpItemCount,
            item: duplicate,
            resource: "support-cards",
            resourceId: item.supportCardId,
          })),
          { initial: 1, to: this.detailRank },
        )
      );
    }
    const trainingRows = asItems(this.detailAux["member-card-awake-resources"]).filter(
      (row) => Number(row.group) === Number(item.memberCardAwakeResourceGroup),
    );
    return html`
      <div class="card-costs">
        ${
          this.renderAssociatedCost("training", this.label("training", "Training"), this.detailTraining) ??
          this.renderCostList(
            "cost-training",
            this.label("training", "Training"),
            trainingRows.map((row) => ({
              level: row.awakeCount,
              count: row.count,
              item: row.item,
              resourceId: row.itemId,
            })),
            { initial: 1, to: this.detailTraining },
          )
        }
        ${
          this.renderAssociatedCost("awakening", this.label("awakening", "Awakening"), this.detailAwakening) ??
          this.renderCostList(
            "cost-awakening",
            this.label("awakening", "Awakening"),
            data.rankRows.map((row: Item) => ({
              level: row._rank,
              count: row._requiredRankUpItemCount,
              item: piece,
              resourceId: item.rankUpItemId,
            })),
            { initial: 1, to: this.detailAwakening },
          )
        }
      </div>
    `;
  }
  private renderCostList(key: string, label: string, rows: Item[], growth?: { initial: number; to: number }) {
    const identity =
      this.payload && String(this.payload.id) === this.selectedId
        ? nativeMetaIdentity(this.payload)
        : (this.detailAux.growthIdentity as Item | undefined);
    if (growth && !(identity?.server === this.dataServer() && identity?.releaseId && identity?.sourceId)) {
      const target = growth.to;
      rows = rows.filter((row) => Number(row.level) === target);
      growth = undefined;
    }
    if (growth) {
      const steps = new Map<
        number,
        {
          from: number;
          to: number;
          items: Array<{ identity: string; name: string; count: number; image: string; href?: string }>;
        }
      >();
      for (const row of rows) {
        const level = Number(row.level);
        if (!Number.isSafeInteger(level) || level <= growth.initial) continue;
        const step = steps.get(level) || { from: level - 1, to: level, items: [] };
        const item = row.item as Item | undefined;
        const resource = resourceKindForCollection(String(row.resource || "items"));
        const id = row.resourceId ?? item?.itemId;
        const count =
          typeof row.count === "number" || (typeof row.count === "string" && row.count.trim())
            ? Number(row.count)
            : Number.NaN;
        if (count !== 0)
          step.items.push({
            identity: resource && id !== undefined ? `${resource}:${id}` : "",
            name: this.localized(item?.name) || this.label("required", "Required"),
            image: String(item?.image || ""),
            count,
            ...(resource && id !== undefined ? { href: this.relatedEntityHref(resource, String(id)) } : {}),
          });
        steps.set(level, step);
      }
      return fold(
        this,
        key,
        label,
        upgradeCost({
          label,
          from: Math.max(growth.initial, growth.to - 1),
          to: growth.to,
          initial: growth.initial,
          locale: this.settings.locale,
          scope: `${identity!.server}:${identity!.releaseId}:${identity!.sourceId}:${this.settings.resource}:${this.selectedId}:${key}`,
          items: [],
          steps: [...steps.values()],
        }),
      );
    }
    if (!rows.length) return nothing;
    const level = Number(rows[0].level || 1);
    return fold(
      this,
      key,
      label,
      upgradeCost({
        label,
        from: Math.max(0, level - 1),
        to: level,
        locale: this.settings.locale,
        items: rows
          .filter((row) => Number(row.level) === level)
          .map((row) => {
            const item = row.item as Item | undefined;
            return {
              name: this.localized(item?.name) || this.label("required", "Required"),
              count: Number(row.count || 0),
              image: String(item?.image || ""),
            };
          }),
      }),
    );
  }

  private skillDescription(skill: Item, requestedLevel?: number, group?: string, slot = 0) {
    const skills = asItems((this.detailAux.associations as Item | undefined)?.skills);
    const display = skills.find((entry) => entry.group === group && Number(entry.slot) === slot);
    const level = asItems(display?.levels).find((entry) => Number(entry.level) === requestedLevel);
    if (level) return this.localized(level.description);
    const raw = localizedText(skill.description, this.settings.locale);
    if (!raw || !this.skillText) return "";
    const effects = Array.isArray(skill.effects) ? (skill.effects as Item[]) : [];
    const reference = this.skillText.buildSkillReferenceIndex(this.detailAux["skill-reference"] || {});
    const selected = this.skillText.resolveSkillLevelEffects(effects, reference, requestedLevel).effects;
    return this.skillText.stripSkillDescriptionMarkup(
      this.skillText.resolveSkillDescription(raw, selected, (value) => this.localized(value)),
    );
  }
  private skillDescriptionLanguage(skill: Item, level: number, group: string, slot: number) {
    const display = asItems((this.detailAux.associations as Item | undefined)?.skills).find(
      (entry) => entry.group === group && Number(entry.slot) === slot,
    );
    const selected = asItems(display?.levels).find((entry) => Number(entry.level) === level);
    const source = Array.isArray(selected?.descriptionLocales)
      ? selected.descriptionLocales[LOCALES.indexOf(this.settings.locale as Locale)]
      : undefined;
    return typeof source === "string" ? source : this.localizedLanguage(skill.description);
  }
  private skillLevel(group: string, item: Item, slot = 0) {
    const data = this.cardControlData(item);
    if (group === "live") return this.detailLiveLevel;
    if (group === "gekisou") return this.detailGekisouLevel;
    if (group === "leader")
      return Number(
        data.rankRows.find((row: Item) => Number(row._rank) === this.detailAwakening)?._leaderSkillLevel || 1,
      );
    const rank = data.supportRankRows.find((row: Item) => Number(row._rank) === this.detailRank) || {};
    return Number(
      group === "gekisouSupport"
        ? rank[`_gekisouSupportSkill${String(slot + 1).padStart(2, "0")}Level`] ||
            rank._gekisouSupportSkillLevel ||
            this.detailRank
        : rank[`_supportSkill${String(slot + 1).padStart(2, "0")}Level`] || rank._supportSkillLevel || this.detailRank,
    );
  }
  private renderSkillCost(group: string, item: Item) {
    const associated = this.renderAssociatedCost(
      group,
      this.label("required", "Required"),
      this.skillLevel(group, item),
    );
    if (associated !== undefined) return associated;
    const resourceGroup = Number(
      group === "live"
        ? item.liveSkillLevelResourceGroup
        : group === "gekisou"
          ? item.gekisouSkillLevelResourceGroup
          : 0,
    );
    if (!resourceGroup) return nothing;
    const level = this.skillLevel(group, item);
    const rows = asItems(this.detailAux["skill-level-resources"])
      .filter((row) => Number(row.group) === resourceGroup)
      .map((row) => ({ level: row.level, count: row.count, item: row.item, resourceId: row.itemId }));
    return this.renderCostList(`cost-${group}`, this.label("required", "Required"), rows, { initial: 1, to: level });
  }
  private setCharacterSection(section: string) {
    if (!isCharacterDetailSection(section)) return;
    const url = navigationDocumentUrl();
    const route = parseResourceRoute(url.pathname);
    if (route?.kind === "characters" && route.id) {
      url.searchParams.delete("section");
      void navigateDetailPage(resourcePath({ ...route, section }) + url.search);
      return;
    }
    this.characterSection = section;
  }
  private isCommentCataloguePage(item: Item): boolean {
    if (typeof window === "undefined") return false;
    const url = navigationDocumentUrl();
    const kind = resourceKindForCollection(this.settings.resource);
    if (!kind || ["live2d", "spine", "help"].includes(kind)) return false;
    const route = parseResourceRoute(url.pathname) || parseEntitySelection(url.pathname, url.search)?.route;
    if (route) return route.kind === kind && !route.view && (!route.id || route.id === this.itemId(item));
    const parts = url.pathname.replace(/^\/+|\/+$/gu, "").split("/");
    // The native song metadata table opens the ordinary song detail overlay.
    if (
      this.settings.resource === "song-meta" &&
      parts.length === 3 &&
      parts[0] === this.dataServer() &&
      parts[1] === this.settings.locale &&
      parts[2] === "song-meta"
    )
      return true;
    return (
      parts.length === 3 &&
      parts[0] === this.settings.locale &&
      parts[1] === "catalog" &&
      resourceKindForCollection(parts[2]) === kind
    );
  }
  private detailCommentTarget(item: Item): { type: string; id: string } | null {
    if (this.isProvider() && typeof window !== "undefined") {
      const entry = providerEntityFromUrl(navigationDocumentUrl());
      return entry?.resource === "songs" && entry.id === this.itemId(item) ? providerDiscussionIdentity(entry) : null;
    }
    if (
      this.settings.chartPage ||
      !["jp", "intl"].includes(this.dataServer()) ||
      !this.isCommentCataloguePage(item)
    )
      return null;
    const decimal = (value: unknown) => {
      const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
      return typeof text === "string" && /^[1-9]\d{0,15}$/u.test(text) && Number.isSafeInteger(Number(text))
        ? text
        : null;
    };
    const fields: Record<string, string> = {
      cards: "cardId",
      "support-cards": "supportCardId",
      characters: "characterId",
      songs: "musicId",
      "song-meta": "musicId",
      "band-items": "bandItemId",
      items: "itemId",
      comics: "comicId",
      stamps: "stampId",
      stickers: "stickerId",
      backgrounds: "backgroundId",
    };
    const resource = this.settings.resource;
    if ((resource === "arena" || resource === "chat-customizations") && typeof item.id === "string")
      return { type: resource, id: item.id };
    let type = resource === "song-meta" ? "songs" : resource;
    let id: string | null;
    if (fields[resource]) id = decimal(item[fields[resource]]);
    else if (resource === "passes" || resource === "missions") {
      const variants: Record<string, [string, string]> = {
        "season-pass": ["passes-season", "season-"],
        "monthly-pass": ["passes-monthly", "monthly-"],
        "regular-mission": ["missions-regular", "regular-mission-"],
        "limited-mission": ["missions-limited", "limited-mission-"],
      };
      const variant = variants[String(item.kind || "")];
      if (
        !variant ||
        (resource === "passes" && !variant[0].startsWith("passes-")) ||
        (resource === "missions" && !variant[0].startsWith("missions-"))
      )
        return null;
      type = variant[0];
      id =
        typeof item.id === "string" && item.id.startsWith(variant[1])
          ? decimal(item.id.slice(variant[1].length))
          : null;
    } else if (
      ["events", "gacha", "login-campaigns", "exchange", "circle", "challenge", "shop", "tgw-card"].includes(resource)
    ) {
      const kinds: Record<string, string> = {
        events: "game-event",
        gacha: "gacha",
        "login-campaigns": "login",
        exchange: "exchange",
        circle: "circle",
        challenge: "challenge",
        shop: "shop",
      };
      if (kinds[resource] && item.kind !== kinds[resource]) return null;
      if (
        resource === "events" &&
        item.sourceTable !== "MasterEvent" &&
        !(Array.isArray(item.sourceTables) && item.sourceTables.includes("MasterEvent"))
      )
        return null;
      if (resource === "tgw-card" && item.sourceTable !== "MasterVip") return null;
      id = decimal(item[resource === "tgw-card" ? "rank" : "id"]);
    } else return null;
    const raw = item.raw as Item | undefined;
    if (!id || (raw?._id !== undefined && decimal(raw._id) !== id)) return null;
    return { type, id };
  }
  private stopCommentsObservers() {
    for (const observer of this.commentsObservers) observer.disconnect();
    this.commentsObservers = [];
    this.commentsAnchor = undefined;
  }
  private resetCommentsActivation() {
    ++this.commentsGeneration;
    this.stopCommentsObservers();
    this.commentsActivationKey = "";
    this.commentsActivated = false;
    this.commentsNearMain = false;
    this.commentsNearLeft = false;
    this.commentsRequested = false;
    this.commentsModuleError = false;
  }
  private commentsFocusRequested(): boolean {
    const url = navigationDocumentUrl();
    if (url.hash === "#entity-comments") return true;
    const value = url.searchParams.get("commentId") || url.hash.match(/^#comment-(.*)$/u)?.[1] || "";
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
  }
  private commentsTargetCurrent(key: string, generation: number, element?: HTMLElement): boolean {
    if (
      !this.isConnected ||
      generation !== this.commentsGeneration ||
      key !== this.commentsActivationKey ||
      (element && !element.isConnected) ||
      !this.selected
    )
      return false;
    const target = this.detailCommentTarget(this.selected);
    return !!target && JSON.stringify([target.type, target.id, this.unionDetail?.activeServer ?? this.itemSourceServer(this.selected)]) === key;
  }
  private activateComments(key: string, generation: number, element: HTMLElement) {
    if (
      !this.commentsTargetCurrent(key, generation, element) ||
      this.commentsActivated ||
      this.phase !== "ready" ||
      !this.commentsNearMain ||
      !this.commentsNearLeft
    )
      return;
    this.commentsActivated = true;
    this.stopCommentsObservers();
    this.requestUpdate();
  }
  private observeCommentsPlaceholder(element: HTMLElement, key: string, generation: number) {
    if (!this.commentsTargetCurrent(key, generation, element) || this.commentsActivated) return;
    if (this.commentsAnchor === element) {
      this.activateComments(key, generation, element);
      return;
    }
    this.stopCommentsObservers();
    this.commentsAnchor = element;
    const left = element.closest<HTMLElement>(".detail-layout__left");
    this.commentsNearMain = false;
    this.commentsNearLeft = !left;
    if (typeof IntersectionObserver === "undefined") {
      this.commentsNearMain = this.commentsNearLeft = true;
      this.activateComments(key, generation, element);
      return;
    }
    const main = new IntersectionObserver(
      (entries) => {
        if (!this.commentsTargetCurrent(key, generation, element)) return;
        this.commentsNearMain = entries.some((entry) => entry.isIntersecting);
        this.activateComments(key, generation, element);
      },
      { root: this.closest<HTMLElement>("#main-content"), rootMargin: "320px" },
    );
    this.commentsObservers.push(main);
    main.observe(left || element);
    if (left) {
      const inner = new IntersectionObserver(
        (entries) => {
          if (!this.commentsTargetCurrent(key, generation, element)) return;
          this.commentsNearLeft = entries.some((entry) => entry.isIntersecting);
          this.activateComments(key, generation, element);
        },
        { root: left, rootMargin: "240px" },
      );
      this.commentsObservers.push(inner);
      inner.observe(element);
    }
  }
  private renderEntityDiscussion(item: Item) {
    const target = this.detailCommentTarget(item);
    if (!target || typeof window === "undefined" || !this.isConnected || !communityVisible()) return nothing;
    const server = this.unionDetail?.activeServer ?? this.itemSourceServer(item);
    const key = JSON.stringify([target.type, target.id, server]);
    if (this.commentsActivationKey !== key) {
      this.resetCommentsActivation();
      this.commentsActivationKey = key;
    }
    const generation = this.commentsGeneration;
    if (this.commentsFocusRequested()) {
      this.commentsActivated = true;
      this.stopCommentsObservers();
    }
    let content: unknown;
    if (!this.commentsActivated) content = renderCommentsState({ phase: "deferred" });
    else if (!customElements.get("entity-comments")) {
      if (this.commentsModuleError)
        content = renderCommentsState({
          phase: "error",
          title: this.label("unavailable", "Unavailable"),
          retryLabel: this.label("retry", "Retry"),
          onRetry: () => {
            this.commentsModuleError = false;
            this.commentsRequested = false;
            this.requestUpdate();
          },
        });
      else {
        if (!this.commentsRequested) {
          this.commentsRequested = true;
          void import("./entity-comments")
            .then(() => {
              if (this.commentsTargetCurrent(key, generation)) this.requestUpdate();
            })
            .catch(() => {
              if (!this.commentsTargetCurrent(key, generation)) return;
              this.commentsModuleError = true;
              this.commentsRequested = false;
              this.requestUpdate();
            });
        }
        content = renderCommentsState({
          phase: "loading",
          label: clientText(this.settings.locale, "common.states.loading", "Loading"),
        });
      }
    } else
      content = html`
        <entity-comments
          class="detail-comments"
          entity-type=${target.type}
          entity-id=${target.id}
          locale=${this.settings.locale}
          server=${server}
          target-title=${this.itemTitle(item)}
          comment-id=${navigationDocumentUrl().searchParams.get("commentId") || ""}
        ></entity-comments>
      `;
    return html`
      <div
        id="entity-comments"
        ${ref((element) => {
          if (element instanceof HTMLElement)
            queueMicrotask(() => this.observeCommentsPlaceholder(element, key, generation));
        })}
      >
        ${content}
      </div>
    `;
  }
  private detailDiscussion(item: Item) {
    if (!this.detailCommentTarget(item) || typeof window === "undefined" || !this.isConnected) return undefined;
    const hasMedia = this.profile.presentation !== "character" && this.detailMediaItems(item).length > 0;
    return {
      comments: this.renderEntityDiscussion(item),
      hasMedia,
      placement: this.commentsCompact ? ("bottom" as const) : ("media" as const),
    };
  }
  private renderCharacterArchive(item: Item, fields: Array<{ key: string; value: string }>) {
    // An undefined custom element would keep its constructor defaults after
    // upgrade, so the archive only mounts once its definition exists.
    if (typeof customElements !== "undefined" && !customElements.get("character-detail-archive")) return nothing;
    return html`
      <character-detail-archive
        .controller=${this}
        .item=${item}
        .fields=${fields}
        .section=${this.characterSection}
        .selectedRank=${this.detailRank}
        @rank-change=${(event: CustomEvent<number>) => {
          this.detailRank = event.detail;
          this.setDetailQuery("rank", event.detail);
        }}
        @section-change=${(event: CustomEvent<string>) => this.setCharacterSection(event.detail)}
      ></character-detail-archive>
    `;
  }
  /** The subject's identity colour: character, band, or the band it belongs to. */
  private detailAccent(item: Item) {
    const character = this.character(this.itemCharacterIds(item)[0] || Number(item.characterId || 0));
    const bandId = Number(item.bandId || character?.bandId || 0);
    return String(
      item.colorCode || item.color || character?.colorCode || this.band(bandId)?.color || "var(--md-sys-color-primary)",
    );
  }
  private renderDetail(item: Item) {
    const fields = this.profile.detail.flatMap((key) => {
      if (["member", "support"].includes(this.profile.presentation) && key.startsWith("stat.")) return [];
      if (key === "characterIds") {
        const names = this.formatList(
          this.itemCharacterIds(item)
            .map((id) => this.characterName(id))
            .filter(Boolean),
        );
        return names ? [{ key: "characters", value: names }] : [];
      }
      const value = this.fieldValue(item, key);
      return value ? [{ key, value }] : [];
    });
    const skillOrder = ["leader", "live", "gekisou", "support", "gekisouSupport"];
    const skills = (
      item.resolvedSkills && typeof item.resolvedSkills === "object" ? Object.entries(item.resolvedSkills as Item) : []
    ).sort((left, right) => skillOrder.indexOf(left[0]) - skillOrder.indexOf(right[0]));
    const difficulty = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
    const bandLevels = Array.isArray(item.levels) ? (item.levels as Item[]) : [];
    const bandEffects = Array.isArray(item.effects) ? (item.effects as Item[]) : [];
    const bandLevelValues = this.uniqueNumbers([
      ...bandLevels.map((row) => row.level),
      ...bandEffects.map((row) => row.level),
    ]);
    const bandResourceRows = asItems(this.detailAux["skill-level-resources"]).filter(
      (row) => Number(row.group) === Number(item.resourceGroupId || 0),
    );
    const chart = this.chartRow(item);
    const songMeta = this.songChartMeta(item);
    const songGekisou = this.songGekisouMeta(item);
    const videos =
      item.musicVideos && typeof item.musicVideos === "object"
        ? Object.values(item.musicVideos as Item).filter((value): value is Item =>
            Boolean(value && typeof value === "object" && (value as Item).playableUrl),
          )
        : item.mvUrl
          ? [{ id: Array.isArray(item.videoIds) ? item.videoIds[0] : undefined, playableUrl: item.mvUrl, title: "MV" }]
          : [];
    const activeVideo = videos[this.detailVideo] ?? videos[0];
    const videoId = String(activeVideo?.id ?? "");
    const server = this.itemSourceServer(item);
    const locale = this.settings.locale;
    const watchHref = !this.isProvider() && isPublicReleaseServer(server) && isLocale(locale) && /^[1-9]\d*$/u.test(videoId)
      ? songVideoPath({ server, locale, id: String(item.musicId || this.itemId(item)), videoId }) : undefined;
    return html`
      ${renderPane({
        kind: this.profile.presentation,
        open: true,
        hideHeader: Boolean(this.settings.entityContext),
        page: Boolean(this.settings.entityContext),
        // The clef bar on the pane's leading edge takes the subject's own
        // colour — the same mark the home staff uses for a band line.
        style: `--entity-accent:${this.detailAccent(item)}`,
        id: `detail-${this.itemId(item)}`,
        title: this.itemTitle(item),
        titleLanguage: this.itemTitleLanguage(item),
        subtitle: this.profile.presentation === "song" ? this.itemArtistContent(item) : this.secondary(item),
        backLabel: this.label("close", "Close"),
        onClose: () => this.close(),
        leading: this.renderDetailLeading(item),
        actions: this.renderDetailActions(item),
        body: detailLayout(
          this.profile.presentation === "character" ? nothing : this.renderDetailMedia(item),
          html`
            ${
              this.profile.presentation === "character"
                ? this.renderCharacterArchive(item, fields)
                : this.localized(item.description) &&
                    !["item", "band-item"].includes(this.profile.presentation) &&
                    !["events", "gacha"].includes(this.settings.resource)
                  ? html`
                      <p class="detail-description" lang=${this.localizedLanguage(item.description)}>
                        ${this.localized(item.description)}
                      </p>
                    `
                  : nothing
            }
            ${
              this.profile.presentation === "character" ||
              this.profile.presentation === "song" ||
              !fields.length ||
              ["events", "gacha"].includes(this.settings.resource)
                ? nothing
                : html`
                    <section class="detail-section detail-section--facts">
                      ${renderDetailSectionHeading(this.label("details", "Details"), "details")}
                      <dl class="spec-list spec-list--split">
                        ${fields.map(
                          ({ key, value }) => html`
                            <div>
                              <dt>${this.detailLabel(key)}</dt>
                              <dd lang=${this.localizedLanguage(readPath(item, key))}>
                                ${
                                  key === "rarity"
                                    ? rarityIcon(this.rarityMark(item.rarity), value)
                                    : key === "cardType" && this.attributeMark(item.cardType)
                                      ? html`
                                          <img
                                            class="detail-fact-mark"
                                            src=${this.attributeMark(item.cardType)}
                                            alt=${value}
                                          />
                                        `
                                      : value
                                }
                              </dd>
                            </div>
                          `,
                        )}
                      </dl>
                    </section>
                  `
            }
            ${
              this.profile.presentation === "system"
                ? (this.gameSystemDetail?.renderGameSystemDetail(this as unknown as Record<string, unknown>, item) ??
                  nothing)
                : nothing
            }
            ${
              this.profile.presentation === "song"
                ? (this.songDetailRewards?.renderSongSummary({
                    item,
                    meta: songMeta,
                    nativeScore: this.hasNativeMetaReference()
                      ? (this.nativeReference!.scores.get(
                          `${item.musicId}:${difficulty[this.detailDifficulty]?.difficulty ?? this.detailDifficulty}`,
                        ) ?? null)
                      : undefined,
                    gekisou: songGekisou,
                    identity: this.songTimingIdentity(item),
                    metaView: this.metaView,
                    chartRates: this.detailSongRates(item),
                    scoring: this.settings.origin !== "sekai",
                    difficulty,
                    selectedDifficulty: this.detailDifficulty,
                    locale: this.settings.locale,
                    label: (key, fallback) => this.label(key, fallback),
                    detailLabel: (key) => this.detailLabel(key),
                    fieldValue: (source, key) => this.fieldValue(source, key),
                    selectDifficulty: (index) => {
                      this.selectSongDifficulty(difficultyKey(difficulty[index] || {}, index));
                    },
                    onChartReady: (detail) => void this.ensureDetailSongTiming(item, detail),
                  }) ?? nothing)
                : nothing
            }
            ${
              this.profile.presentation === "item" && this.localized(item.description)
                ? html`
                    <section class="detail-section">
                      ${renderDetailSectionHeading(this.label("content", "Content"), "content")}
                      <p class="detail-description" lang=${this.localizedLanguage(item.description)}>
                        ${this.localized(item.description)}
                      </p>
                    </section>
                  `
                : nothing
            }
            ${this.renderCardRelations(item)}${this.renderCardStats(item)}${
              skills.length
                ? html`
                    <section class="detail-section">
                      ${renderDetailSectionHeading(this.label("skills", "Skills"), "skills")}
                      ${skills.flatMap(([group, value]) =>
                        (Array.isArray(value) ? value : [value]).filter(Boolean).map(
                          (skill, slot) => html`
                            <div class="skill-row">
                              ${
                                (skill as Item).icon
                                  ? html`
                                      <img src=${String((skill as Item).icon)} alt="" />
                                    `
                                  : nothing
                              }
                              <span>
                                <small>${this.label(`${group}Skill`, group)}</small>
                                <strong lang=${this.localizedLanguage((skill as Item).skillName)}>
                                  ${this.localized((skill as Item).skillName) || group}
                                </strong>
                                ${
                                  this.skillDescription(skill as Item, this.skillLevel(group, item, slot), group, slot)
                                    ? html`
                                        <p
                                          lang=${this.skillDescriptionLanguage(skill as Item, this.skillLevel(group, item, slot), group, slot)}
                                        >
                                          ${this.skillDescription(skill as Item, this.skillLevel(group, item, slot), group, slot)}
                                        </p>
                                      `
                                    : nothing
                                }${this.renderSkillCost(group, item)}
                              </span>
                            </div>
                          `,
                        ),
                      )}
                    </section>
                  `
                : nothing
            }${
              this.profile.presentation === "band-item" && bandLevelValues.length
                ? html`
                    <section class="detail-section band-item-level-detail">
                      ${renderDetailSectionHeading(this.label("effectsByLevel", "Effects by level"), "effects")}
                      <div class="band-item-upgrade">
                        <md-outlined-select
                          label=${this.label("level", "Level")}
                          .value=${String(this.detailLevel)}
                          @change=${(event: Event) => {
                            this.detailLevel = Number((event.target as HTMLElement & { value: string }).value);
                            this.setDetailQuery("level", this.detailLevel);
                          }}
                        >
                          ${bandLevelValues.map(
                            (level) => html`
                              <md-select-option value=${String(level)}>
                                <span slot="headline">Lv.${Math.max(0, level - 1)} → Lv.${level}</span>
                              </md-select-option>
                            `,
                          )}
                        </md-outlined-select>
                        <p>
                          ${this.plainGameText(item.description).replace(/\{0(?::[^}]*)?\}/gu, String(Number(bandEffects.find((row) => Number(row.level) === this.detailLevel)?.effectValue || 0) / 100))}
                        </p>
                        ${
                          this.renderAssociatedCost("level", this.label("required", "Required"), this.detailLevel) ??
                          this.renderCostList("cost-band-item", this.label("required", "Required"), bandResourceRows, {
                            initial: 0,
                            to: this.detailLevel,
                          })
                        }
                      </div>
                    </section>
                  `
                : nothing
            }${
              difficulty.length && this.profile.presentation !== "song"
                ? html`
                    <section class="detail-section">
                      ${renderDetailSectionHeading(this.label("difficulty", "Difficulty"), "difficulty")}
                      <div class="difficulty-segments">
                        ${difficulty.map(
                          (row, index) => html`
                            <button
                              class=${`difficulty-${index}`}
                              aria-pressed=${this.detailDifficulty === index}
                              @click=${() => {
                                this.detailDifficulty = index;
                                this.setDetailQuery("difficulty", index);
                              }}
                            >
                              <small>${String(row.difficultyName || "")}</small>
                              <b>${row.displayLevel}</b>
                            </button>
                          `,
                        )}
                      </div>
                      <div class="song-difficulty-meta">
                        <span>${String(chart.difficultyName || "").toUpperCase()}</span>
                        <b>${Number(chart.noteCount || 0).toLocaleString()} ${this.label("notes", "notes")}</b>
                      </div>
                    </section>
                  `
                : nothing
            }${this.renderSongRewards(item)}${
              videos.length
                ? html`
                    <section class="detail-section song-detail-section detail-media-controls song-detail-mv-section">
                      <div class="cluster">
                        ${renderDetailSectionHeading(this.label("mv", "MV"), "media", { count: videos.length })}
                        ${watchHref ? html`<a class="button button--text" href=${watchHref}>${icon("open_in_new", 18)}${this.label("watch", "Watch")}</a>` : nothing}
                      </div>
                      ${
                        videos.length > 1
                          ? html`
                              <div class="segmented">
                                ${videos.map(
                                  (video, index) => html`
                                    <button
                                      aria-pressed=${this.detailVideo === index}
                                      @click=${() => {
                                        this.detailVideo = index;
                                        this.detailVideoPlaying = false;
                                        this.setDetailQuery("video", index);
                                      }}
                                    >
                                      ${this.localized(video.title) || `MV ${index + 1}`}
                                    </button>
                                  `,
                                )}
                              </div>
                            `
                          : nothing
                      }
                      <div class="song-detail-mv__stage">
                        <img
                          class="song-detail-mv__poster"
                          src=${item.jacketUrl ? this.imageForLocale(String(item.jacketUrl)) : ""}
                          alt=""
                        />
                        <video
                          class=${this.detailVideoPlaying ? "is-visible" : ""}
                          controls
                          preload="none"
                          playsinline
                          src=${String(activeVideo?.playableUrl || "")}
                          @play=${() => (this.detailVideoPlaying = true)}
                          @ended=${() => (this.detailVideoPlaying = false)}
                        ></video>
                        ${
                          this.detailVideoPlaying
                            ? nothing
                            : html`
                                <button
                                  class="icon-button song-detail-mv__play"
                                  aria-label=${`${this.label("play", "Play")} ${this.label("mv", "MV")}`}
                                  @click=${(event: Event) => {
                                    const stage = (event.currentTarget as HTMLElement).closest(
                                      ".song-detail-mv__stage",
                                    );
                                    void stage?.querySelector("video")?.play();
                                  }}
                                >
                                  <svg class="material-icon" width="24" height="24">
                                    <use href="/icons.svg#play_arrow"></use>
                                  </svg>
                                </button>
                              `
                        }
                      </div>
                    </section>
                  `
                : nothing
            }${
              this.profile.presentation === "support" && this.localized(item.diary)
                ? html`
                    <section class="detail-section">
                      ${renderDetailSectionHeading(this.label("diary", "Diary"), "diary")}
                      <p class="detail-long-copy">${this.localized(item.diary)}</p>
                    </section>
                  `
                : nothing
            }${this.renderExtendedDetail(item)}${this.renderSourceReference(item)}${this.viewingServerNotice()}
            ${this.renderCardAcquisitionSources(item)}
          `,
          this.detailDiscussion(item),
        ),
      })}
      ${
        this.chartOpen && chart.file
          ? html`
              <aside
                class="chart-detail-layer pane-layer"
                role="dialog"
                aria-modal="true"
                aria-label=${this.label("chart", "Chart")}
                tabindex="-1"
                ${appBarTakeover({
                  title:
                    `${this.itemTitle(item)} — ${String(chart.difficultyName || "").toUpperCase()} ${chart.displayLevel || ""}`.trim(),
                  backLabel: this.label("close", "Close"),
                  onBack: () => (this.chartOpen = false),
                  actions: html`
                    <button
                      class="icon-button"
                      @click=${() => void this.downloadChartImage(item)}
                      aria-label=${this.label("downloadChart", "Download chart image")}
                      title=${this.label("downloadChart", "Download chart image")}
                    >
                      ${icon("download", 24)}
                    </button>
                    ${segmented({
                      label: this.label("view", "View"),
                      value: this.chartMode,
                      iconOnly: true,
                      options: [
                        { value: "simple" as const, label: this.label("simple", "Simple"), icon: "view_week" },
                        { value: "watch" as const, label: this.label("watch", "Watch"), icon: "play_circle" },
                      ],
                      onSelect: (mode) => (this.chartMode = mode),
                    })}
                  `,
                })}
              >
                ${this.renderChartPlayer(item, chart, this.itemTitle(item))}
              </aside>
            `
          : nothing
      }
    `;
  }
  private renderSongRewards(item: Item) {
    if (this.profile.presentation !== "song") return nothing;
    return (
      this.songDetailRewards?.renderSongRewards({
        item,
        chart: this.chartRow(item),
        identity: this.songTimingIdentity(item),
        server: this.dataServer(),
        label: (key, fallback) => this.label(key, fallback),
        localized: (value) => this.localized(value),
        locale: this.settings.locale,
        chartRates: this.detailSongRates(item),
        analysisHref: resourceCollectionHref("catalog/song-meta", this.dataServer(), this.settings.locale as Locale),
      }) ?? nothing
    );
  }
  private renderSourceReference(item: Item) {
    const href = item.sourceUrl;
    const source =
      typeof href !== "string" || !this.isProvider()
        ? ""
        : href.startsWith("https://bestdori.com/")
          ? "Bestdori"
          : href.startsWith("https://sekai.best/")
            ? "Sekai Viewer"
            : "";
    if (!source) return nothing;
    return html`
      <section class="detail-section">
        ${renderDetailSectionHeading(this.label("source", "Source"), "details")}
        <ul class="detail-object-list">
          <li>
            <a class="detail-object" href=${href} target="_blank" rel="noopener noreferrer">
              ${icon("open_in_new", 24)}
              <span class="detail-object__copy"><strong class="detail-object__title">${source}</strong></span>
            </a>
          </li>
        </ul>
      </section>
    `;
  }
  private renderExtendedDetail(item: Item) {
    if (this.profile.presentation === "band-item") return nothing;
    if (this.settings.resource === "stickers") {
      const associations = this.detailAux.associations as Item | undefined;
      const card = associations?.artworkCard as Item | undefined;
      const unlocks = asItems(associations?.unlocks);
      return html`
        ${
          unlocks.length
            ? html`
                <section class="detail-section">
                  ${renderDetailSectionHeading(this.label("unlockConditions", "Unlock conditions"), "details")}
                  <div class="reference-list">
                    ${unlocks.map((unlock) => {
                      const character = unlock.character as Item | undefined;
                      return html`
                        <div>
                          ${icon("lock_open", 22)}
                          <span>
                            ${
                              character?.id
                                ? html`
                                    <a href=${this.relatedEntityHref("characters", String(character.id))}>
                                      ${this.localized(character.name)}
                                    </a>
                                  `
                                : nothing
                            }
                            <small>
                              ${this.label(unlock.kind === "friendshipRank" ? "friendship" : "characterRank", unlock.kind === "friendshipRank" ? "Friendship" : "Character rank")}
                              ${unlock.rank}
                            </small>
                          </span>
                        </div>
                      `;
                    })}
                  </div>
                </section>
              `
            : nothing
        }
        ${
          card?.id
            ? html`
                <section class="detail-section">
                  ${renderDetailSectionHeading(this.label("artworkCard", "Artwork card"), "memberCards")}
                  <div class="collection collection--member">
                    ${tile({
                      kind: "member",
                      title: this.localized(card.name),
                      label: this.localized(card.name),
                      image: String(card.image || ""),
                      fit: "contain",
                      href: this.relatedEntityHref("member-cards", String(card.id)),
                    })}
                  </div>
                </section>
              `
            : nothing
        }
      `;
    }
    if (this.profile.presentation === "item") {
      if (this.catalogDocument.itemRelations)
        return renderItemRelations(
          this as unknown as ItemRelationsController,
          this.catalogDocument.itemRelations as ItemRelations,
        );
      const rewards = Object.entries((this.catalogDocument.rewards as Item | undefined) || {}).flatMap(
        ([source, value]) =>
          (Array.isArray(value) ? (value as Item[]) : [])
            .filter(
              (reward) =>
                (reward.resourceTypeName === "Item" || Number(reward.resourceType) === 1) &&
                Number(reward.resourceId) === Number(item.itemId),
            )
            .map((reward) => ({ source, reward })),
      );
      return rewards.length
        ? html`
            <section class="detail-section">
              ${renderDetailSectionHeading(this.label("rewards", "Rewards"), "rewards", {
                count: rewards.length,
              })}
              <div class="reference-list">
                ${rewards.map(
                  ({ source, reward }) => html`
                    <div>
                      <svg class="material-icon" width="22" height="22"><use href="/icons.svg#redeem"></use></svg>
                      <span>
                        <strong>${source.replace(/^Master/u, "").replace(/([a-z])([A-Z])/g, "$1 $2")}</strong>
                        <small>
                          ${this.localized((reward.resolved as Item | undefined)?.name) || String(reward.resourceTypeName || "Reward")}
                        </small>
                      </span>
                      <b>${reward.resourceCount ? `×${Number(reward.resourceCount).toLocaleString()}` : ""}</b>
                    </div>
                  `,
                )}
              </div>
            </section>
          `
        : nothing;
    }
    return nothing;
  }
  relatedId(item: Item, route: string) {
    const paths: Record<string, string[]> = {
      "member-cards": ["cardId"],
      "support-cards": ["supportCardId"],
      stamps: ["stampId"],
      songs: ["musicId"],
      live2d: ["live2dKey", "assetId", "id"],
      stories: ["storyId"],
    };
    return String(this.first(item, paths[route] || ["id"]) || "");
  }
  relatedParam(route: string) {
    return (
      (
        {
          "member-cards": "card",
          "support-cards": "snap",
          stamps: "stamp",
          songs: "song",
          live2d: "model",
          stories: "story",
        } as Record<string, string>
      )[route] || "item"
    );
  }
  relatedTitle(item: Item, route: string) {
    const paths: Record<string, string[]> = {
      "member-cards": ["prefix"],
      "support-cards": ["prefix", "cardName"],
      stamps: ["name"],
      songs: ["musicTitle"],
      live2d: ["live2dName", "name", "assetName", "characterName"],
      stories: ["title"],
    };
    return route === "songs"
      ? songTitle(item, this.settings.locale).text
      : this.localized(this.first(item, paths[route] || ["name", "title"])) || "—";
  }
  imageForRelated(item: Item, route: string) {
    return this.relatedImageCandidates(item, route)[0] || "";
  }
  relatedImageCandidates(item: Item, route: string) {
    const paths: Record<string, string[]> = {
      "member-cards": ["images.thumbnail"],
      "support-cards": ["images.thumbnail"],
      stamps: ["image"],
      songs: ["jacketThumbUrl", "jacketUrl"],
      // Match the Live2D catalogue: rendered model preview first, identity art
      // only when that preview is unavailable.
      live2d: ["preview.image", "preview.runtime", "thumbnailImage", "faceImage"],
      stories: ["image", "banner"],
    };
    const sources = (paths[route] || ["image"]).flatMap((path) => {
      const source = readPath(item, path);
      return typeof source === "string" && source ? [source] : [];
    });
    return sources
      .flatMap((source) => this.localizedImageCandidates(source))
      .filter((value, index, all) => all.indexOf(value) === index);
  }
}
customElements.define("catalog-screen", CatalogScreen);
