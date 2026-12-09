// L3 — GEB
// Input: 官方、GBP、世界计划及社区故事的集合或独立实体载荷。
// Output: 故事集合链接、独立阅读页、共享文本、选段导出与 Vega 播放控制。
// Pos: [Map](L2-2.md)；各来源故事阅读与播放的统一宿主。
// Effects/Dependencies: 按需请求资源与播放器，接管实体应用栏，离开释放媒体和请求。
import { dateField } from "./ui/date-field";
import { normalizeSearchText } from "../lib/search-text";
import { clientText } from "../i18n/client";
import { formatDocumentTitle } from "../lib/document-title";
import { unpublishedState } from "./ui/unpublished-state";
import { communityVisible } from "../lib/site-community";
import { editorDocumentPath } from "../lib/editor-document-route";
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { navigationDocumentUrl, returnLink } from "../lib/document-url";
import { localizedContent, localizedList } from "./ui/localized-content";
import { resolveLocalizedText, resolveRelationshipText } from "../lib/localized-text";
import { story as jaRelationships } from "../../public/i18n/ja.json";
import { story as enRelationships } from "../../public/i18n/en.json";
import { story as zhTWRelationships } from "../../public/i18n/zh-TW.json";
import { story as zhCNRelationships } from "../../public/i18n/zh-CN.json";
import { story as koRelationships } from "../../public/i18n/ko.json";
import { storySourceUrl } from "../lib/story-assets";
import { storyCharacterIds } from "../lib/story-characters";
import { episodeArtwork, episodeIdentityArtwork, spotArtwork } from "../lib/story-artwork";
import "../styles/bestdori-detail.css";
import "./ui/image-gallery";
import { BESTDORI_CATALOG_VERSION } from "@haneoka/bestdori/resources";
import { filterDateBound } from "../lib/filter-date";
import { cardRarityName, cardRarityRank } from "../lib/card-rarity";
import { catalogQueryNames, intersectCatalogFacets, matchesCatalogRarity, parseCatalogQuery } from "../lib/catalog-query";
import { facet } from "./ui/facet";
import { collectionList, collectionView, viewSwitch, type CollectionView } from "./ui/collection-view";
import {
  openDetailLocation,
  closeDetailLocation,
  observeDetailLocation,
  updateEntityHeading,
  updateEntityNeighbors,
  updateProviderLink,
  entityReturnHref,
} from "../lib/detail-navigation";
import { RequestScope } from "../lib/request-scope";
import { LitElement, html, nothing } from "lit";
import {
  catalogUrl,
  currentReleaseServer,
  fetchJson,
  JsonResponseError,
  formatList,
  localizedText,
  preferredLocale,
  recordValues,
  type JsonRecord,
  uiText,
} from "./shared/catalog";
import { renderDetailSectionHeading } from "./shared/detail-section-heading";
import type { HomeSpotStage } from "./runtime/home-spot-stage";
import { projectHaneokaTranscript, type HaneokaTranscriptEntry } from "@haneoka/vega-plugin-haneoka/transcript";
import { advText } from "./ui/adv-text";
import { parseAdvRichText, type AdvRichTextNode } from "@haneoka/vega-plugin-richtext";
import { NATIVE_CHAT_FONT_SIZE } from "../lib/adv-text-size";
import {
  collectionSkeleton,
  filterGroup,
  renderBrowse,
  type BrowseHeading,
  type BrowseRailItem,
} from "./ui/browse";
import { filterChip, inputChip, segmented } from "./ui/controls";
import { icon } from "./ui/icon";
import { LazyImages, localeTaggedCandidates, localizedAssetUrl, nextImageCandidate } from "./ui/lazy-images";
import { PaneFocus } from "./ui/pane";
import { specList } from "./ui/spec";
import { emptyState, errorState, loadingState } from "./ui/state";
import { tile } from "./ui/tile";
import { storyTile } from "./shared/story-tile";
import { storyCastMedia, storyEpisodeGroup, storyCardMedia, storyThumbnailMedia } from "./ui/story-media";
import { catalogCharacterRelationship } from "./shared/catalog-relationships";
import { dialogueRow } from "./ui/dialogue-row";
import { characterPair } from "./ui/character-pair";
import {
  entityHref,
  isStoryMode,
  legacyCollectionRedirectTarget,
  parseEntitySelection,
  parseResourceRoute,
  resourcePath,
  returnStateFromLocation,
} from "../lib/resource-route";
import { isPublicReleaseServer } from "../lib/release-server";
import { fetchCrossServerCatalogs } from "../lib/cross-server/fetch";
import {
  crossCatalogPresentation,
  pinCrossCatalogValue,
  type CrossCatalogPresentation,
} from "../lib/cross-server/presentation";
import { OFFICIAL_CATALOG_SERVERS, type OfficialCatalogServer } from "../lib/cross-server/catalog";
import { catalogServerMark } from "./shared/server-availability";
import { appSupports, type OfflineStoryItem } from "../lib/app-bridge";
import { storyDownload } from "./shared/story-download";
import { clearAppBarActions, setAppBarActions } from "../lib/app-bar";
import { providerDetailHref, providerDiscussionIdentity, providerEntityRoute } from "../lib/provider-entity-data";
import { entityDiscussion } from "./ui/entity-discussion";
import { providerEntityFromUrl } from "../lib/provider-entity-routing";
import { applyCommunityDocumentMetadata } from "../lib/community-document-meta";
import { siteOrigin } from "../lib/site-origin";
import { providerCatalogBase, providerRegionForLocale, type ProviderCollectionPayload } from "../lib/provider-page-data";
import {
  providerEntityJsonPath,
  type ProviderEntityPayload,
  type ProviderEntityResource,
} from "../lib/provider-entity-data";
import { appBarTakeover } from "../lib/app-bar-takeover";
import type { Locale } from "@haneoka/i18n";
import { readPageData, waitForPageData } from "../lib/page-data";
import { SPOILER_CONTENT_EVENT } from "../lib/spoiler-content";
import { isListedContent, isReleasedContent } from "../lib/content-release";
import { contentPublished, eventStoryStarts, withEventStart } from "../lib/content-publication";
import type { StoryPayload } from "../lib/entity-graph";
import type { WorkspaceCollectionPayload } from "../lib/workspace-page-data";
import { loadingIndicator } from "./ui/loading-indicator";
import { downloadBlob } from "../lib/canvas-capture";
import { snackbar } from "../lib/snackbar";
import { formatDate } from "../lib/date-format";
import type { VegaProject } from "@haneoka/vega-protocol";

import type { VegaStoryStage } from "./runtime/vega-story-stage";

import { separator } from "../lib/natural-text";
export interface StoryReaderInput {
  story: JsonRecord;
  project?: VegaProject;
  server: string;
  backHref: string;
  editorHref?: string;
  offlineItem?: OfflineStoryItem;
  comments?: { id: string; type: "community-stories" };
  offline?: {
    releaseId: string;
    chapterTitle?: string;
    provider: boolean;
    live2d?: VegaStoryStage["offlineLive2d"];
    resources: NonNullable<VegaStoryStage["offlineResources"]>;
    progress: NonNullable<VegaStoryStage["offlineProgress"]>;
    playerReady(): void;
  };
}

/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  afterlive: "navigation.afterlive",
  anotherStory: "story.labels.anotherStory",
  attribute: "catalog.fields.attribute",
  background: "story.labels.background",
  band: "catalog.fields.band",
  bandStory: "story.labels.bandStory",
  bands: "catalog.fields.bands",
  birthday: "catalog.characters.fields.birthday",
  cards: "navigation.cards",
  chapter: "story.labels.chapter",
  character: "catalog.fields.character",
  characterRank: "catalog.characters.fields.characterRank",
  characters: "navigation.characters",
  close: "common.actions.close",
  conversation: "story.labels.conversation",
  cover: "media.images.fields.cover",
  duration: "common.fields.duration",
  episode: "story.labels.episode",
  error: "common.states.error",
  eventStory: "story.labels.eventStory",
  extraStory: "story.labels.extraStory",
  grid: "common.layout.grid",
  home: "navigation.home",
  id: "common.fields.id",
  illustration: "story.labels.illustration",
  info: "catalog.fields.info",
  language: "settings.labels.language",
  level: "common.fields.level",
  list: "common.layout.list",
  loading: "common.states.loading",
  order: "common.layout.order",
  pause: "common.actions.pause",
  perspectiveStory: "story.labels.perspectiveStory",
  play: "common.actions.play",
  playback: "media.audio.playback",
  rarity: "catalog.cards.fields.rarity",
  release: "catalog.fields.release",
  sort: "common.actions.sort",
  stamp: "story.labels.stamp",
  stories: "navigation.stories",
  story: "navigation.story",
  storyText: "navigation.storyText",
  subtitle: "common.fields.subtitle",
  table: "common.layout.table",
  title: "common.fields.title",
  tutorial: "navigation.tutorial",
  video: "story.labels.video",
  view: "common.actions.view",
  voice: "navigation.voice",
};

/** Sections of the archive's own story catalogue. */
type ReleaseMode = "event" | "band" | "link" | "birthday" | "home" | "afterlive" | "tutorial";
/** Sections the Bestdori worker serves. */
type BestdoriMode = "event" | "band" | "main" | "afterlive" | "card";
type StoryMode = ReleaseMode | BestdoriMode;
/** "bestdori" and "sekai" are worker providers that project another game's data into the same records. */
type Origin = "release" | "bestdori" | "sekai";
type ViewMode = CollectionView;

const nativeSpeakerNameJoiner = Object.freeze({
  ja: jaRelationships.relationships.speakerNameSeparator,
  en: enRelationships.relationships.speakerNameSeparator,
  "zh-TW": zhTWRelationships.relationships.speakerNameSeparator,
  "zh-CN": zhCNRelationships.relationships.speakerNameSeparator,
  ko: koRelationships.relationships.speakerNameSeparator,
});

let storyWorkspaceOwnerId = 0;

interface FacetOption {
  language?: string;
  value: string;
  label: string;
  image?: string;
}
interface FacetDefinition {
  key: string;
  label: string;
  options: FacetOption[];
  /** One value at a time: picking a second replaces the first. */
  single?: boolean;
}

/** Query keys the screen round-trips, independent of what the data offers. */
const FACET_KEYS = [
  "chapter",
  "spot",
  "lead",
  "second",
  "band",
  "character",
  "level",
  "kind",
  "rarity",
  "attribute",
  "perspective",
  "releaseFrom",
  "releaseTo",
] as const;

export class StoryWorkspace extends LitElement {
  static properties = {
    reader: { attribute: false },
    locale: { type: String },
    entityId: { type: String, attribute: "entity-id" },
    mode: { type: String },
    origin: { type: String },
    phase: { state: true },
    chapters: { state: true },
    episodes: { state: true },
    storyEvents: { state: true },
    spots: { state: true },
    characters: { state: true },
    bands: { state: true },
    facets: { state: true },
    query: { state: true },
    view: { state: true },
    filtersOpen: { state: true },
    sort: { state: true },
    order: { state: true },
    error: { state: true },
    detailEpisode: { state: true },
    detailCard: { state: true },
    detailLoading: { state: true },
    detailError: { state: true },
    detailMode: { state: true },
    transcriptQuery: { state: true },
    excerptSelection: { state: true },
    excerptExporting: { state: true },
    homeVideoReady: { state: true },
    homeVideoRecording: { state: true },
    transcriptSpeakers: { state: true },
    storyCommentsReady: { state: true },
    storyCommentsFailed: { state: true },
    limit: { state: true },
  };
  declare locale: string;
  declare reader: StoryReaderInput | undefined;
  declare entityId: string;
  declare mode: StoryMode;
  declare origin: Origin;
  declare phase: "loading" | "ready" | "error";
  declare chapters: JsonRecord[];
  declare episodes: Record<string, JsonRecord>;
  /** Release events that own a story chapter, oldest first. */
  declare storyEvents: JsonRecord[];
  declare spots: JsonRecord[];
  declare characters: JsonRecord[];
  declare bands: JsonRecord[];
  declare facets: Record<string, string[]>;
  declare query: string;
  declare view: ViewMode;
  declare filtersOpen: boolean;
  declare sort: string;
  declare order: "asc" | "desc";
  declare error: string;
  declare detailEpisode: JsonRecord | null;
  declare detailCard: JsonRecord | null;
  declare detailLoading: boolean;
  declare detailError: string;
  declare detailMode: "text" | "play";
  declare private transcriptQuery: string;
  declare private excerptSelection?: { episode: JsonRecord; start?: string; end?: string };
  declare private excerptExporting?: boolean;
  declare private transcriptSpeakers: string[];
  declare private storyCommentsReady: boolean;
  declare private storyCommentsFailed: boolean;
  private storyCommentsImport?: Promise<void>;
  private storyCommentsTextChoice = false;
  declare limit: number;
  private detailRequests = new RequestScope();
  private catalogRequests = new RequestScope();
  private unionStories?: CrossCatalogPresentation;
  private unionChapters = new Map<OfficialCatalogServer, Map<string, JsonRecord>>();
  /** Source of the variant shown in the detail pane; empty means the page's source. */
  private detailSource = "";
  private readonly appBarOwner = `story-workspace-${++storyWorkspaceOwnerId}`;
  private pageServer = "";
  private pageReleaseId = "";
  private homeStage?: HomeSpotStage;
  declare private homeVideoReady?: boolean;
  declare private homeVideoRecording?: boolean;
  private homeStageSpot = "";
  private storyAudio?: HTMLAudioElement;
  private providerPlayer = false;
  private releaseLocation?: () => void;
  private initializationTimer?: number;
  private restoreLocation = () => {
    if (!this.providerPlayer && this.storyCommentFocus()) {
      this.storyCommentsTextChoice = true;
      this.detailMode = "text";
      this.stopStoryPlayback();
    }
    this.requestUpdate();
    const params = new URLSearchParams(location.search);
    this.view = collectionView(params.get("view"));
    this.facets = Object.fromEntries(
      this.facetKeys()
        .map((key) => [key, params.getAll(key)])
        .filter(([, values]) => values.length),
    );
    this.ensureRailSelection();
    const cardId = params.get("card") || "";
    const id = this.entityId || params.get("story") || "";
    if (
      id === (this.detailEpisode ? this.episodeId(this.detailEpisode) : "") &&
      cardId === String(this.detailCard?.cardId || "")
    )
      return;
    const card = cardId
      ? String(this.detailCard?.cardId) === cardId
        ? this.detailCard
        : this.episodeForId(cardId) || { cardId }
      : null;
    this.detailRequests.cancel();
    this.stopStoryPlayback();
    this.detailEpisode = null;
    this.detailCard = card;
    this.detailLoading = false;
    this.detailError = "";
    if (id) void this.openScenario(id);
    else if (card && (!Array.isArray(card.episodes) || (card.hasStory && !card.episodes.length)))
      void this.openBestdoriCard(card);
  };
  private transcriptCache = new WeakMap<JsonRecord, readonly HaneokaTranscriptEntry[]>();
  private paneFocus = new PaneFocus();
  /**
   * Story banners exist in localized variants for the band and tutorial
   * sections — `banner(zh-Hans).png` beside `banner.png` — so the loader is
   * given the candidate list and falls back to Japanese artwork rather than
   * showing an empty frame.
   */
  private lazyImages = new LazyImages({ candidates: (source) => this.localizedImages(source) });
  private bestdoriDetail?: typeof import("./bestdori-community-detail");
  private onKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.key !== "Escape") return;
    if (this.detailEpisode || this.detailCard) this.closeDetail();
    else if (this.filtersOpen) this.filtersOpen = false;
  };

  constructor() {
    super();
    this.locale = "ja";
    this.entityId = "";
    this.mode = "band";
    this.origin = "release";
    this.phase = "loading";
    this.chapters = [];
    this.episodes = {};
    this.spots = [];
    this.characters = [];
    this.bands = [];
    this.storyEvents = [];
    this.facets = {};
    this.query = "";
    this.view = "grid";
    this.filtersOpen = false;
    this.sort = "id";
    this.order = "asc";
    this.error = "";
    this.detailEpisode = null;
    this.detailCard = null;
    this.detailLoading = false;
    this.detailMode = "text";
    this.transcriptQuery = "";
    this.transcriptSpeakers = [];
    this.storyCommentsReady = false;
    this.storyCommentsFailed = false;
    this.detailError = "";
    this.limit = 120;
  }
  createRenderRoot() {
    return this;
  }
  protected shouldUpdate(): boolean {
    return !this.hasAttribute("data-prerendered") || this.phase === "ready" || this.phase === "error";
  }
  protected update(changed: Map<string, unknown>): void {
    if (changed.has("reader") && this.reader) {
      this.stopStoryPlayback();
      this.detailEpisode = this.reader.story;
      this.entityId = this.episodeId(this.reader.story);
      this.pageServer = this.reader.server;
      this.detailMode = "text";
      this.detailError = "";
      this.phase = "ready";
      if (this.storyAutoPlayRequested()) void this.updateComplete.then(() => this.openVegaPlayer());
    }
    if (changed.has("locale")) {
      this.transcriptQuery = "";
      this.transcriptSpeakers = [];
    }
    if (this.hasAttribute("data-prerendered")) {
      this.removeAttribute("data-prerendered");
      this.replaceChildren();
    }
    super.update(changed);
  }
  public prepareEntity(payload: StoryPayload, locale: string): void {
    this.detailSource = "";
    this.transcriptQuery = "";
    this.transcriptSpeakers = [];
    this.locale = locale;
    this.entityId = payload.id;
    this.mode = payload.mode as ReleaseMode;
    this.pageServer = payload.server;
    this.pageReleaseId = payload.releaseId;
    this.chapters = recordValues(payload.chapters);
    this.unionStories = undefined;
    this.unionChapters.clear();
    const payloadStarts = eventStoryStarts(payload);
    this.episodes = Object.fromEntries(Object.entries(payload.episodes).map(([id, episode]) => [id, withEventStart(episode, payloadStarts)]));
    this.storyEvents = payload.storyEvents;
    this.spots = payload.homeSpots;
    this.characters = payload.characters;
    this.bands = payload.bands;
    this.detailEpisode = this.episodeForId(payload.id) || null;
    this.detailLoading = false;
    this.detailError = "";
    this.phase = "ready";
  }
  public prepareCollection(payload: WorkspaceCollectionPayload, locale: string, mode = "band"): void {
    this.detailSource = "";
    this.pageReleaseId = "";
    this.locale = locale;
    this.pageServer = payload.server;
    this.mode = mode as ReleaseMode;
    this.applyReleaseCatalogs(payload.catalogs);
    this.sort = this.defaultSort();
    this.order = this.defaultOrder();
    this.ensureRailSelection();
    this.phase = "ready";
  }
  public prepareProviderCollection(payload: ProviderCollectionPayload, locale: string, mode: string): void {
    this.locale = locale;
    this.origin = payload.provider;
    this.mode = mode as ReleaseMode;
    this.applyProviderCollection(payload.document, payload.bands, payload.characters);
    this.sort = this.defaultSort();
    this.order = this.defaultOrder();
    this.ensureRailSelection();
    this.phase = "ready";
  }
  public async prepareProviderEntity(
    payload: ProviderEntityPayload,
    collection: ProviderCollectionPayload,
  ): Promise<void> {
    if (payload.resource === "cards" || payload.card) this.bestdoriDetail = await import("./bestdori-community-detail");
    this.prepareProviderCollection(collection, payload.locale, payload.section || "card");
    this.entityId = payload.id;
    this.detailError = "";
    this.detailLoading = false;
    this.detailMode = "text";
    this.detailEpisode =
      payload.resource === "stories"
        ? { ...(payload.collection.document[payload.id] as JsonRecord), ...payload.detail }
        : null;
    this.detailCard = payload.resource === "cards" ? payload.detail : payload.card || null;
  }
  private applyReleaseCatalogs(catalogs: WorkspaceCollectionPayload["catalogs"]): void {
    const dto = catalogs.stories!;
    const server = dto.selectedServer;
    this.unionStories = crossCatalogPresentation(dto);
    this.episodes = Object.fromEntries(
      [...this.unionStories.allItems, ...this.unionStories.items].map((row) => [this.unionStories!.entries.get(row)!.key, row]),
    );
    this.unionChapters.clear();
    const chapters = new Map<string, JsonRecord>(),
      spots = new Map<string, JsonRecord>(),
      events = new Map<string, JsonRecord>();
    for (const source of [server, ...OFFICIAL_CATALOG_SERVERS.filter((value) => value !== server)]) {
      const identity = dto.identities[source],
        document = dto.documents[source] as JsonRecord | undefined;
      if (!identity || !document) continue;
      const ownChapters = new Map<string, JsonRecord>();
      for (const chapter of recordValues(document.chapters)) {
        const id = String(chapter.chapterId);
        const pinned = pinCrossCatalogValue(chapter, identity) as JsonRecord;
        ownChapters.set(id, pinned);
        if (!chapters.has(id)) chapters.set(id, pinned);
      }
      this.unionChapters.set(source, ownChapters);
      for (const spot of recordValues(document.homeSpots)) {
        const id = String(spot.homeSpotId || spot.spotId || spot.id);
        if (!spots.has(id)) spots.set(id, pinCrossCatalogValue(spot, identity) as JsonRecord);
      }
      for (const event of recordValues(document.storyEvents)) {
        const id = String(event.eventId || event.id || event.chapterId);
        if (!events.has(id)) events.set(id, event);
      }
    }
    this.chapters = [...chapters.values()];
    this.spots = [...spots.values()];
    this.storyEvents = [...events.values()];
    this.characters = crossCatalogPresentation(catalogs.characters!).items;
    this.bands = crossCatalogPresentation(catalogs.bands!).items;
  }
  private dataServer(): string {
    return this.pageServer || currentReleaseServer();
  }
  private detailServer(): string {
    return this.detailSource || this.dataServer();
  }
  private storyCommentFocus(): string {
    const url = navigationDocumentUrl();
    const query = url.searchParams.get("commentId")?.trim();
    if (query) return query;
    const match = /^#comment-(.+)$/u.exec(url.hash);
    try {
      return match ? decodeURIComponent(match[1]!) : "";
    } catch {
      return "";
    }
  }
  private storyAutoPlayRequested(): boolean {
    if (this.isProvider()) return this.providerPlayer;
    if (!this.reader && parseResourceRoute(navigationDocumentUrl().pathname)?.view === "story") return true;
    return (
      !this.storyCommentsTextChoice &&
      !this.storyCommentFocus() &&
      (navigationDocumentUrl().searchParams.get("playback") === "play" ||
        (this.reader !== undefined && navigationDocumentUrl().searchParams.get("view") === "play"))
    );
  }
  private storyCommentsTarget(episode: JsonRecord) {
    if (this.reader) return this.reader.comments ? { ...this.reader.comments, server: this.reader.server } : undefined;
    if (this.isProvider()) {
      const entry = providerEntityFromUrl(navigationDocumentUrl());
      return entry?.resource === "stories" && entry.id === this.episodeId(episode)
        ? { ...providerDiscussionIdentity(entry), server: "intl" } : undefined;
    }
    const server = this.detailServer(),
      id = episode.advId;
    if (
      this.origin !== "release" ||
      !["jp", "intl"].includes(server) ||
      episode.sourceTable !== "MasterAdv" ||
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id <= 0
    )
      return undefined;
    return { id: String(id), server, type: "stories" };
  }
  private storyCommentsRouteAllowed(): boolean {
    if (this.reader?.offline || !communityVisible()) return false;
    const view = this.ownerDocument.defaultView;
    if (!view || view.top !== view) return false;
    if (this.reader) return true;
    if (this.isProvider()) return providerEntityFromUrl(navigationDocumentUrl())?.resource === "stories";
    const logical = this.closest<HTMLElement>("[data-shell]")?.dataset.route;
    if (
      logical !== "/catalog/stories" &&
      !(logical?.startsWith("/catalog/stories/") && isStoryMode(logical.slice("/catalog/stories/".length)))
    )
      return false;
    const url = navigationDocumentUrl();
    const route = parseResourceRoute(url.pathname);
    if (route?.kind === "stories" && ["jp", "intl"].includes(route.server)) return true;
    const legacy = parseEntitySelection(url.pathname, url.search);
    if (legacy?.source === "legacy" && legacy.route.kind === "stories" && ["jp", "intl"].includes(legacy.route.server))
      return true;
    const redirected = legacyCollectionRedirectTarget(url.pathname, url.search);
    const archive = redirected ? parseResourceRoute(new URL(redirected, url).pathname) : undefined;
    return archive?.kind === "stories" && ["jp", "intl"].includes(archive.server);
  }
  private canActivateStoryComments(): boolean {
    return (
      this.isConnected &&
      this.storyCommentsRouteAllowed() &&
      this.detailMode === "text" &&
      !this.detailLoading &&
      !this.detailError &&
      Boolean(this.detailEpisode && this.storyCommentsTarget(this.detailEpisode)) &&
      !this.storyAutoPlayRequested()
    );
  }
  private async ensureStoryComments(): Promise<void> {
    if (this.storyCommentsReady || this.storyCommentsFailed || !this.canActivateStoryComments()) return;
    if (this.storyCommentsImport) return this.storyCommentsImport;
    this.storyCommentsImport = (async () => {
      try {
        await Promise.all([import("./entity-comments"), import("./views/entity-comments-view")]);
        if (this.isConnected) this.storyCommentsReady = true;
      } catch {
        if (this.isConnected) this.storyCommentsFailed = true;
      } finally {
        this.storyCommentsImport = undefined;
      }
    })();
    return this.storyCommentsImport;
  }
  private renderStoryComments(episode: JsonRecord) {
    if (!this.canActivateStoryComments()) return nothing;
    const target = this.storyCommentsTarget(episode)!;
    return html`
      <div class="detail-layout__comments" id="entity-comments">
        ${
          this.storyCommentsReady
            ? html`
                <entity-comments
                  entity-type=${target.type}
                  entity-id=${target.id}
                  server=${target.server}
                  locale=${this.locale}
                  comment-id=${this.storyCommentFocus()}
                  target-title=${this.episodeTitle(episode)}
                ></entity-comments>
              `
            : this.storyCommentsFailed
              ? errorState(
                  uiText(this.locale, "common.states.unavailable"),
                  uiText(this.locale, "common.actions.retry"),
                  () => {
                    this.storyCommentsFailed = false;
                    void this.ensureStoryComments();
                  },
                )
              : loadingState(uiText(this.locale, "common.states.loading"))
        }
      </div>
    `;
  }
  private contentAccessChanged = () => {
    if (this.isProvider()) return;
    this.catalogRequests.cancel();
    this.unionStories = undefined;
    this.unionChapters.clear();
    this.requestUpdate();
    if (!this.entityId) {
      this.detailRequests.cancel();
      if (this.detailEpisode || this.detailCard) this.closeDetail();
      this.episodes = {};
      this.chapters = [];
      this.spots = [];
      this.storyEvents = [];
      this.characters = [];
      this.bands = [];
      void this.load();
    }
  };
  private onLocale = () => {
    const locale = preferredLocale(this.locale);
    if (locale === this.locale) return;
    this.locale = locale;
    if (this.isProvider() && !this.reader) void this.load();
  };
  connectedCallback() {
    const seed = this.getAttribute("data-page-data");
    if (seed && this.ownerDocument.getElementById(seed)?.hasAttribute("data-src") &&
        waitForPageData(this, () => this.connectedCallback())) return;
    super.connectedCallback();
    if (this.reader) {
      addEventListener("haneoka:locale-ready", this.onLocale);
      this.locale = preferredLocale(this.locale);
      void import("@material/web/textfield/outlined-text-field.js");
      return;
    }
    const documentUrl = navigationDocumentUrl();
    const providerEntity = this.isProvider() ? providerEntityFromUrl(documentUrl) : undefined;
    this.providerPlayer = this.hasAttribute("data-provider-player");
    if (providerEntity && providerEntity.resource !== "songs") {
      this.entityId = providerEntity.id;
      if (!this.providerPlayer && this.hasAttribute("data-provider-entity-shell"))
        applyCommunityDocumentMetadata(
          document,
          providerEntity.locale,
          (locale) => providerEntityRoute({ ...providerEntity, locale: locale as Locale }),
          siteOrigin(documentUrl),
        );
    }
    const selection = parseEntitySelection(documentUrl.pathname);
    if (this.origin === "release" && selection?.source === "canonical" && selection.route.kind === "stories")
      this.entityId = selection.route.id;
    const mode = documentUrl.searchParams.get("mode");
    if (
      this.origin === "release" &&
      mode &&
      ["event", "band", "link", "birthday", "home", "afterlive", "tutorial"].includes(mode)
    )
      this.mode = mode as ReleaseMode;
    addEventListener("haneoka:locale-ready", this.onLocale);
    addEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    this.releaseLocation = observeDetailLocation(this.restoreLocation, this);
    this.locale = preferredLocale(this.locale);
    void Promise.all([
      import("@material/web/textfield/outlined-text-field.js"),
      import("@material/web/progress/circular-progress.js"),
    ]);
    if (!this.entityId) window.addEventListener("keydown", this.onKeydown);
    this.initializationTimer = window.setTimeout(() => {
      this.initializationTimer = undefined;
      if (!this.isConnected) return;
      const p = new URLSearchParams(location.search);
      this.view = collectionView(p.get("view"));
      this.query = p.get("q") || "";
      this.sort = p.get("sort") || this.defaultSort();
      this.order = p.has("order") ? (p.get("order") === "desc" ? "desc" : "asc") : this.defaultOrder();
      this.facets = Object.fromEntries(
        this.facetKeys()
          .map((key) => [key, p.getAll(key)] as const)
          .filter(([, values]) => values.length),
      );
      void this.load();
    }, 0);
  }
  disconnectedCallback() {
    this.revealedLine = "";
    this.excerptSelection = undefined;
    if (this.initializationTimer !== undefined) window.clearTimeout(this.initializationTimer);
    this.initializationTimer = undefined;
    removeEventListener("haneoka:locale-ready", this.onLocale);
    removeEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    this.catalogRequests.cancel();
    this.detailRequests.cancel();
    this.releaseLocation?.();
    this.lazyImages.disconnect();
    this.homeStage?.dispose();
    this.homeStage = undefined;
    this.homeStageSpot = "";
    this.homeVideoReady = false;
    this.homeVideoRecording = false;
    this.storyAudio?.pause();
    this.paneFocus.detach();
    window.removeEventListener("keydown", this.onKeydown);
    super.disconnectedCallback();
  }
  updated() {
    if (!this.isConnected) return;
    if (this.canActivateStoryComments()) void this.ensureStoryComments();
    this.dataset.playerActive = String(Boolean(this.entityId && this.detailEpisode && this.detailMode === "play"));
    if (this.entityId && this.detailEpisode && this.detailMode === "text") this.revealRequestedLine();
    this.classList.toggle("story-player-host", this.dataset.playerActive === "true");
    if (this.entityId && this.detailEpisode) {
      const title = isReleasedContent(this.detailEpisode) ? this.episodeTitleValue(this.detailEpisode) : {text: uiText(this.locale, "common.states.unpublished"), locale: this.locale};
      updateEntityHeading(this, title.text, title.locale);
      if (this.reader) {
        const back = this.closest("[data-shell]")?.querySelector<HTMLAnchorElement>("[data-entity-back]");
        if (back) back.href = this.reader.backHref;
      }
    }
    this.syncProviderShellNavigation();
    if (this.entityId && !this.detailLoading && this.isProvider()) {
      const target = providerEntityFromUrl(navigationDocumentUrl());
      if (target) updateProviderLink(this, providerDetailHref({
        ...target, ...(this.detailCard ? { cardId: String(this.detailCard.cardId) } : {}),
      }, this.detailEpisode ?? {}));
    }
    this.syncAppBarActions();
    // Focus stays inside a detail while it is open.
    this.paneFocus.sync(
      this.entityId ? null : this.querySelector<HTMLElement>("[data-overlay-pane], [data-detail-pane]"),
      () => this.closeDetail(),
    );
    // tile() defers its artwork as `data-src`; this is what promotes it.
    this.lazyImages.observe(this);
    this.syncHomeStage();
  }

  public renderStaticChrome(): void {
    this.syncAppBarActions();
  }

  /* ---------------------------------------------------------------- source */

  private isProvider() {
    return this.origin !== "release";
  }
  /** Card "stories" are a card collection; their detail is a card, not a scenario. */
  private isCardSection() {
    return this.origin === "bestdori" && this.mode === "card";
  }
  private providerBase() {
    return providerCatalogBase(this.origin === "sekai" ? "sekai" : "bestdori", this.locale);
  }
  private async providerEntity(
    resource: ProviderEntityResource,
    id: string,
    signal: AbortSignal,
  ): Promise<ProviderEntityPayload | undefined> {
    const provider = this.origin === "sekai" ? "sekai" : "bestdori";
    const payload = await fetchJson<ProviderEntityPayload>(
      providerEntityJsonPath({
        provider,
        locale: this.locale as Locale,
        resource,
        id,
        ...(resource === "stories" ? { section: this.mode } : {}),
      }),
      { signal },
    ).catch((error: unknown) => {
      if (error instanceof JsonResponseError && error.status === 404) return undefined;
      throw error;
    });
    if (payload === undefined) return undefined;
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      payload.schema !== "haneoka-provider-entity-v1" ||
      payload.provider !== provider ||
      payload.locale !== this.locale ||
      payload.resource !== resource ||
      payload.id !== id ||
      !payload.detail ||
      typeof payload.detail !== "object" ||
      Array.isArray(payload.detail) ||
      (resource === "stories" && payload.section !== this.mode)
    )
      throw new Error(`Invalid provider entity ${id}`);
    return payload;
  }
  private text(value: unknown) {
    return localizedText(value, this.locale);
  }
  /** Any release artwork may have a localized sibling; the media endpoint falls back to the base. */
  private localizedImages(source: string): string[] {
    return this.origin === "release" ? localeTaggedCandidates(source, this.locale) : [source];
  }
  private imageForLocale(source: string): string {
    return this.origin === "release" ? localizedAssetUrl(source, this.locale) : source;
  }
  private localizedEpisodeArtwork(episode: JsonRecord) {
    if (this.origin !== "release") return nothing;
    const source = this.episodeImage(episode);
    const own = (episode.imageVariants || {}) as Record<string, Record<string, string>>;
    const chapter = (this.chapterOf(episode)?.imageVariants || {}) as Record<string, Record<string, string>>;
    const variants = own[source] || chapter[source];
    if (!variants || Object.keys(variants).length < 2) return nothing;
    const languageNames = new Intl.DisplayNames([this.locale], { type: "language" });
    const images = ["ja", "en", "zh-Hant", "zh-Hans", "ko"].flatMap((language) =>
      variants[language]
        ? [{ id: language, source: variants[language], label: languageNames.of(language) || language }]
        : [],
    );
    const preferred =
      ({ "zh-TW": "zh-Hant", "zh-CN": "zh-Hans" } as Record<string, string>)[this.locale] || this.locale;
    return html`
      <image-gallery
        natural
        .images=${images}
        .active=${variants[preferred] ? preferred : "ja"}
        .locale=${this.locale}
        .title=${this.episodeTitle(episode)}
      ></image-gallery>
    `;
  }
  private async load() {
    const signal = this.catalogRequests.begin();
    const active = () => this.isConnected && this.catalogRequests.current(signal);
    const page = readPageData<
      StoryPayload | WorkspaceCollectionPayload | ProviderCollectionPayload | ProviderEntityPayload
    >(this);
    if (this.hasAttribute("data-provider-entity-shell")) {
      await this.loadProviderEntityShell(signal);
      return;
    }
    if (page?.schema === "haneoka-provider-entity-v1" && page.provider === this.origin) {
      try {
        const payload = page.locale === this.locale ? page : await this.providerEntity(page.resource, page.id, signal);
        if (payload) {
          const collection = payload.collection;
          if (!active()) return;
          const { sort, order } = this;
          await this.prepareProviderEntity(payload, collection);
          if (!active()) return;
          this.sort = sort;
          this.order = order;
          await this.updateComplete;
          if (active() && this.detailEpisode) {
            this.dataset.entityReady = "true";
            if (this.storyAutoPlayRequested()) await this.openVegaPlayer();
          }
          return;
        }
      } catch (error) {
        if (active()) {
          this.phase = "error";
          this.detailError = error instanceof Error ? error.message : String(error);
        }
        return;
      }
    }
    if (page?.schema === "haneoka-provider-collection-v1" && page.provider === this.origin && !this.entityId) {
      const { sort, order } = this;
      this.prepareProviderCollection(page, this.locale, this.mode);
      this.sort = sort;
      this.order = order;
      await this.updateComplete;
      if (!active()) return;
      const params = new URLSearchParams(location.search);
      const cardId = params.get("card");
      if (cardId && this.isCardSection()) await this.openBestdoriCard(this.episodeForId(cardId) || { cardId });
      const openId = params.get("story");
      if (openId) void this.openStory(openId);
      return;
    }
    if (
      page?.schema === "haneoka-workspace-collection-v1" &&
      page.resource === "stories" &&
      !this.entityId
    ) {
      const { sort, order } = this;
      this.prepareCollection(page, this.locale, this.mode);
      this.sort = sort;
      this.order = order;
      await this.updateComplete;
      if (!active()) return;
      const openId = new URLSearchParams(location.search).get("story");
      if (openId) void this.openStory(openId);
      return;
    }
    if (page?.schema === "haneoka-story-payload-v1" && page.id === this.entityId) {
      this.prepareEntity(page, this.locale);
      const play = this.storyAutoPlayRequested();
      if (play) this.detailMode = "play";
      await this.updateComplete;
      if (!active()) return;
      this.dataset.entityReady = "true";
      if (play) await this.openVegaPlayer();
      return;
    }
    this.phase = "loading";
    this.error = "";
    // A canonical story can open independently of its collection indexes.
    if (this.entityId) {
      void this.openStory(this.entityId);
    }
    try {
      if (this.isProvider()) await this.loadBestdori(signal);
      else await this.loadRelease(signal);
      if (!active()) return;
      this.ensureRailSelection();
      this.phase = "ready";
      const params = new URLSearchParams(location.search);
      const cardId = params.get("card");
      if (cardId && this.isCardSection()) await this.openBestdoriCard(this.episodeForId(cardId) || { cardId });
      const openId = this.entityId || new URLSearchParams(location.search).get("story");
      if (openId && !this.entityId) void this.openStory(openId);
    } catch (error) {
      if (!active()) return;
      this.phase = "error";
      this.error = error instanceof Error ? error.message : String(error);
      this.catalogRequests.cancel();
    }
  }
  private async loadProviderEntityShell(signal: AbortSignal) {
    const active = () => this.isConnected && this.catalogRequests.current(signal);
    this.detailRequests.cancel();
    this.dataset.entityReady = "false";
    this.phase = "loading";
    this.error = "";
    this.detailError = "";
    this.detailLoading = true;
    this.detailMode = "text";
    this.stopStoryPlayback();
    this.detailEpisode = null;
    this.detailCard = null;
    try {
      if (this.providerPlayer) {
        const payload = await this.providerEntity("stories", this.entityId, signal).catch(() => undefined);
        if (!active()) return;
        if (payload) {
          const collection = payload.card ? payload.collection
            : await fetchJson<ProviderCollectionPayload>(payload.collectionUrl, { signal }).catch(() => payload.collection);
          if (!active()) return;
          await this.prepareProviderEntity(payload, collection);
          if (!active()) return;
          this.dataset.entityReady = "true";
          await this.openVegaPlayer();
          return;
        }
      }
      await this.loadBestdori(signal);
      if (!active()) return;
      this.phase = "ready";
      if (this.isCardSection() && this.entityId.startsWith("card.")) {
        const card = recordValues(this.episodes).find((item) => item.resourceSetName === this.entityId.split(".")[1]);
        if (card) {
          const detail = await fetchJson<JsonRecord>(
            `${this.providerBase()}/cards/${encodeURIComponent(String(card.cardId))}?lang=${encodeURIComponent(this.locale)}`,
            { signal },
          );
          if (!active()) return;
          this.detailCard = detail;
        }
      }
      if (this.isCardSection() && !this.entityId.startsWith("card."))
        await this.openBestdoriCard(this.episodeForId(this.entityId) || { cardId: this.entityId });
      else await this.openScenario(this.entityId);
      if (active() && !this.detailError) this.dataset.entityReady = "true";
    } catch (error) {
      if (active()) {
        this.phase = "error";
        this.error = error instanceof Error ? error.message : String(error);
        this.detailLoading = false;
      }
    }
  }
  private syncProviderShellNavigation() {
    if (!this.hasAttribute("data-provider-entity-shell") || this.detailLoading || this.detailError) return;
    const episode = this.detailEpisode;
    const value = episode
      ? this.episodeTitleValue(episode)
      : this.detailCard
        ? resolveLocalizedText(this.detailCard.prefix, this.locale)
        : undefined;
    if (!value?.text) return;
    updateEntityHeading(this, value.text, value.locale);
    const siteTitle = uiText(this.locale, "common.seo.siteTitle");
    document.title = formatDocumentTitle(value.text, siteTitle);
    if (episode && this.detailCard && !this.providerPlayer) {
      const back = this.closest("[data-shell]")?.querySelector<HTMLAnchorElement>("[data-entity-back]");
      if (back) {
        back.dataset.entityFallbackHref = providerEntityRoute({
          provider: "bestdori",
          locale: this.locale as Locale,
          resource: "cards",
          id: String(this.detailCard.cardId),
        });
        back.href = entityReturnHref()!;
      }
    }
    const chapter = episode ? this.chapterOf(episode) : undefined;
    const sequence =
      this.isCardSection() && this.detailCard
        ? (this.detailCard.episodes as JsonRecord[]).map((row) => ({
            ...row,
            storyId: `card.${row.resourceSetName || this.detailCard!.resourceSetName}.${row.scenarioId}`,
          }))
        : chapter
          ? this.chapterEpisodes(chapter)
          : this.allEpisodes();
    const index = episode ? sequence.findIndex((row) => this.episodeId(row) === this.entityId) : -1;
    const neighbor = (row: JsonRecord | undefined) =>
      row ? { href: this.storyHref(row, this.providerPlayer)!, title: this.episodeTitle(row) } : undefined;
    const previous = index > 0 ? neighbor(sequence[index - 1]) : undefined;
    const next = index >= 0 ? neighbor(sequence[index + 1]) : undefined;
    updateEntityNeighbors(this, this.locale, { ...(previous ? { previous } : {}), ...(next ? { next } : {}) });
  }
  private async loadRelease(signal: AbortSignal) {
    // Live source choices share the collection's pinned catalogue bundle.
    if (!this.isConnected || !this.catalogRequests.current(signal)) return;
    const server = this.dataServer() as OfficialCatalogServer;
    if (!this.entityId && OFFICIAL_CATALOG_SERVERS.includes(server)) {
      const catalogs = await fetchCrossServerCatalogs(["stories", "characters", "bands"], server, this.locale, {
        signal,
      });
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      const dto = catalogs.stories!;
      if (Object.values(dto.sourceAvailability).every((value) => value !== "loaded"))
        throw new Error("Story catalog unavailable");
      this.applyReleaseCatalogs(catalogs);
      return;
    }
    this.unionStories = undefined;
    this.unionChapters.clear();
    const [stories, characters, bands] = await Promise.all([
      fetchJson<JsonRecord>(catalogUrl("stories"), { signal }),
      fetchJson<Record<string, JsonRecord>>(catalogUrl("characters"), { signal }),
      fetchJson<Record<string, JsonRecord>>(catalogUrl("bands"), { signal }),
    ]);
    if (!this.isConnected || !this.catalogRequests.current(signal)) return;
    this.chapters = recordValues(stories.chapters);
    const starts = eventStoryStarts(stories);
    this.episodes = Object.fromEntries(Object.entries((stories.episodes as Record<string, JsonRecord>) || {}).map(([id, episode]) => [id, withEventStart(episode, starts)]));
    this.storyEvents = Array.isArray(stories.storyEvents) ? stories.storyEvents : [];
    this.spots = recordValues(stories.homeSpots);
    this.characters = recordValues(characters);
    this.bands = recordValues(bands);
  }
  /**
   * The Bestdori worker serves a bare record of episodes, each carrying its
   * own chapter fields — the same shape the archive's `/stories` collection
   * uses for `episodes`, minus the `chapters` index. So the index is rebuilt
   * here from the episodes rather than asking the worker for a second view of
   * data it already sent.
   */
  private async loadBestdori(signal: AbortSignal) {
    const resource = this.isCardSection() ? "cards" : `stories/${this.mode}`;
    const [items, bands, characters] = await Promise.all([
      fetchJson<JsonRecord | JsonRecord[]>(
        `${this.providerBase()}/${resource}?lang=${encodeURIComponent(this.locale)}&projection=${BESTDORI_CATALOG_VERSION}`,
        { signal },
      ),
      // Sekai stories carry no cast index; only Bestdori has bands and characters to facet by.
      this.origin === "bestdori"
        ? fetchJson<JsonRecord | JsonRecord[]>(`${this.providerBase()}/bands`, { signal }).catch(
            () => ({}) as JsonRecord,
          )
        : {},
      this.origin === "bestdori"
        ? fetchJson<JsonRecord | JsonRecord[]>(`${this.providerBase()}/characters`, { signal }).catch(
            () => ({}) as JsonRecord,
          )
        : {},
    ]);
    if (!this.isConnected || !this.catalogRequests.current(signal)) return;
    this.applyProviderCollection(items, bands, characters);
  }
  private applyProviderCollection(items: unknown, bands: unknown, characters: unknown): void {
    const records = (Array.isArray(items) ? items : recordValues(items)).filter(
      (item) => !this.isCardSection() || item.hasStory !== false,
    );
    this.episodes = Object.fromEntries(records.map((item) => [this.episodeId(item), item]));
    this.bands = Array.isArray(bands) ? bands : recordValues(bands);
    this.characters = Array.isArray(characters) ? characters : recordValues(characters);
    this.chapters = this.isCardSection() ? [] : this.chaptersFromEpisodes(records);
  }
  private chaptersFromEpisodes(records: JsonRecord[]) {
    const groups = new Map<string, JsonRecord>();
    records.forEach((episode) => {
      const key = String(episode.chapterId ?? episode.chapterKey ?? episode.eventId ?? "");
      if (!key) return;
      const existing = groups.get(key);
      if (existing) {
        (existing.episodes as string[]).push(this.episodeId(episode));
        return;
      }
      groups.set(key, {
        chapterId: key,
        chapterKey: episode.chapterKey,
        chapterName: episode.chapterName || episode.eventName,
        chapterSort: episode.chapterSort ?? 0,
        bandId: episode.bandId,
        banner: episode.thumbnail || episode.image,
        episodes: [this.episodeId(episode)],
      });
    });
    return [...groups.values()].sort((a, b) => Number(a.chapterSort || 0) - Number(b.chapterSort || 0));
  }

  /* ---------------------------------------------------------------- shaping */

  private episodeId(episode: JsonRecord) {
    return String(episode.storyId || episode.cardId || episode.storyKey || episode.id || "");
  }
  private episodeEntry(episode: JsonRecord) {
    if (this.isProvider()) return undefined;
    return (
      this.unionStories?.entries.get(episode) ||
      this.unionStories?.byId.get(this.dataServer() + ":" + this.episodeId(episode))
    );
  }
  private episodeCandidates(id: string): JsonRecord[] {
    if (!this.unionStories && Object.hasOwn(this.episodes, id)) return [this.episodes[id]!];
    return Object.values(this.episodes).filter((episode) => this.episodeId(episode) === id);
  }
  private episodeForId(id: string): JsonRecord | undefined {
    const matches = this.episodeCandidates(id);
    if (!this.isProvider() && this.unionStories) {
      const own = matches.filter((episode) => this.episodeEntry(episode)?.perServer[this.dataServer()]);
      if (own.length === 1) return own[0];
    }
    return matches.length === 1 ? matches[0] : undefined;
  }
  private episodeKey(episode: JsonRecord): string {
    return this.episodeEntry(episode)?.key || this.dataServer() + ":" + this.episodeId(episode);
  }
  private defaultSort() {
    if (this.mode === "event") return "id";
    return ["link", "birthday", "afterlive"].includes(this.mode) ? "release" : "id";
  }
  private defaultOrder(): "asc" | "desc" {
    if (this.origin === "release" && this.mode === "event") return "asc";
    return this.isCardSection() || this.defaultSort() === "release" ? "desc" : "asc";
  }
  private chapterKind(chapter: JsonRecord) {
    return String(chapter.chapterKey || "").toLowerCase();
  }
  /** The band section names its episode kinds directly; the event section
   *  follows the game: main run, Extra stories, Another stories. */
  private kindFacetLabel(mode: string, kind: string): string {
    if (mode === "event") {
      if (kind === "bandStory") return "eventStory";
      if (kind === "perspectiveStory") return "anotherStory";
    }
    return kind;
  }
  /** Chapters an event owns; empty until the release ships storyEvents. */
  private eventChapterIds(): Set<string> {
    return new Set(this.storyEvents.map((event) => String(event.chapterId)));
  }
  private eventForChapter(chapter: JsonRecord | undefined): JsonRecord | undefined {
    if (!chapter) return undefined;
    return this.storyEvents.find((event) => String(event.chapterId) === String(chapter.chapterId));
  }
  private eventStartAt(chapter: JsonRecord): number {
    const event = this.eventForChapter(chapter);
    return event ? this.releaseValue(event) : 0;
  }
  private relevantChapters(): JsonRecord[] {
    if (this.isProvider())
      return this.mode === "event"
        ? [...this.chapters].sort(
            (a, b) =>
              Number(b.chapterSort || 0) - Number(a.chapterSort || 0) || Number(b.chapterId) - Number(a.chapterId),
          )
        : this.chapters;
    const eventIds = this.eventChapterIds();
    if (this.mode === "event") {
      // Events own their rail destination and run newest first; the chapter
      // itself (banner, episodes, description) renders exactly like a band's.
      return this.chapters
        .filter((c) => eventIds.has(String(c.chapterId)) && this.visibleChapterEpisodes(c).length > 0)
        .sort((a, b) => this.eventStartAt(b) - this.eventStartAt(a) || Number(b.chapterId) - Number(a.chapterId));
    }
    if (this.mode === "band")
      return this.chapters
        .filter(
          (c) =>
            Number(c.chapterId) < 900000 && !eventIds.has(String(c.chapterId)) && this.visibleChapterEpisodes(c).length > 0,
        )
        .sort((a, b) => Number(a.chapterSort) - Number(b.chapterSort));
    if (this.mode === "birthday")
      return this.chapters
        .filter((c) => !eventIds.has(String(c.chapterId)) && this.visibleChapterEpisodes(c).length > 0)
        .sort((a, b) => this.releaseValue(b) - this.releaseValue(a) || Number(b.chapterId) - Number(a.chapterId));
    const key = this.mode === "link" ? "asset_linkstory" : `asset_${this.mode}`;
    return this.chapters.filter((c) => this.chapterKind(c) === key);
  }
  private chapterEpisodes(chapter: JsonRecord | undefined) {
    const episodes = this.unionStories
      ? Object.values(this.episodes).filter((episode) => String(episode.chapterId) === String(chapter?.chapterId))
      : (Array.isArray(chapter?.episodes) ? chapter.episodes : []).map(String).flatMap((id) => {
          const episode = this.episodeForId(id);
          return episode ? [episode] : [];
        });
    return episodes.filter(
      (episode) =>
        episode &&
        (this.origin !== "release" ||
          (this.mode === "birthday"
            ? episode.storyCategory === "birthday"
            : this.mode === "band"
              ? episode.storyCategory !== "birthday"
              : true)),
    );
  }
  private visibleChapterEpisodes(chapter: JsonRecord | undefined) {
    return this.chapterEpisodes(chapter).filter(isListedContent);
  }
  private chapterOf(episode: JsonRecord) {
    if (this.isProvider())
      return this.chapters.find(
        (item) => String(item.chapterId) === String(episode.chapterId ?? episode.chapterKey ?? episode.eventId ?? ""),
      );
    const entry = this.episodeEntry(episode);
    return (
      (entry && this.unionChapters.get(entry.displayServer)?.get(String(episode.chapterId))) ||
      this.chapters.find((item) => String(item.chapterId) === String(episode.chapterId))
    );
  }
  /**
   * A chapter's authored name, or nothing. It used to fall back to
   * `chapterKey`, so the friendship and home sections — which ship that field
   * empty — printed the raw asset key ("asset_linkstory") wherever a chapter
   * name was shown.
   */
  private chapterName(chapter: JsonRecord | undefined) {
    return chapter ? this.text(chapter.chapterName) : "";
  }
  /** Every episode in the section, across every chapter. */
  private allEpisodes(): JsonRecord[] {
    return this.sectionEpisodes().filter(isListedContent);
  }
  private sectionEpisodes(): JsonRecord[] {
    if (this.isCardSection()) return Object.values(this.episodes);
    if (this.origin === "release" && this.mode === "home") {
      const active = this.activeSpots();
      const spotId = (spot: JsonRecord) => String(spot.homeSpotId || spot.spotId || spot.id);
      const ids = new Set(active.map(spotId));
      const spots = this.unionStories
        ? Object.values(this.unionStories.dto.documents).flatMap((document) =>
            recordValues((document as JsonRecord | undefined)?.homeSpots).filter((spot) => ids.has(spotId(spot))),
          )
        : active;
      const seen = new Set<string>();
      return spots
        .flatMap((spot) =>
          (Array.isArray(spot.talks) ? (spot.talks as JsonRecord[]) : []).flatMap((talk) =>
            this.episodeCandidates(String(talk.storyKey)),
          ),
        )
        .filter((episode) => {
          const key = this.episodeKey(episode);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    }
    const chapters = this.relevantChapters();
    if (!chapters.length) {
      // A release section with no chapters is simply empty — the event
      // section before any event ships its story. The everything fallback
      // below only serves the Bestdori worker's bare, chapter-less records.
      if (this.origin === "release" && ["event", "band", "birthday"].includes(this.mode)) return [];
      return Object.values(this.episodes);
    }
    const seen = new Set<string>();
    return chapters.flatMap((chapter) =>
      this.chapterEpisodes(chapter).filter((episode) => {
        const id = this.episodeKey(episode);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      }),
    );
  }
  private activeSpots() {
    const chosen = this.facets.spot || [];
    if (!chosen.length) return this.spots.slice(0, 1);
    return this.spots.filter((spot) => chosen.includes(String(spot.spotId)));
  }
  private bandName(id: number) {
    const band = this.bands.find((item) => Number(item.bandId) === id);
    return this.text(band?.bandName) || "";
  }
  private characterName(character: JsonRecord) {
    return this.text(character.characterName) || this.text(character.englishName) || "—";
  }
  private character(id: number) {
    return this.characters.find((item) => Number(item.characterId) === id);
  }
  private characterIds(episode: JsonRecord) {
    return storyCharacterIds(episode);
  }
  private releaseValue(item: JsonRecord) {
    const value = item.releaseAt || item.publishedAt || item.startAt;
    return Array.isArray(value) ? Number(value[0] || 0) : Number(value || 0);
  }
  private releaseDate(item: JsonRecord) {
    const value = this.releaseValue(item);
    return formatDate(this.locale, value);
  }
  private duration(item: JsonRecord) {
    const seconds = Math.round(Number(item.playTime || 0));
    return seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";
  }
  private episodeTitleValue(episode: JsonRecord) {
    const sourceLocale = this.isProvider()
      ? ({ jp: "ja", en: "en", tw: "zh-TW", cn: "zh-CN", kr: "ko" } as Record<string, string>)[
          String(episode.sourceServer)
        ]
      : undefined;
    for (const value of [episode.titleText, episode.title, episode.prefix]) {
      const resolved = resolveLocalizedText(value, this.locale, sourceLocale);
      if (resolved.text.trim()) return resolved;
    }
    return { text: this.episodeId(episode) || uiText(this.locale, "navigation.story"), locale: this.locale };
  }
  private episodeTitle(episode: JsonRecord) {
    return this.episodeTitleValue(episode).text;
  }
  private episodeGroup(episode: JsonRecord): string {
    return episode.isAnotherEpisode === true
      ? "perspectiveStory"
      : episode.isExtraEpisode === true
        ? "extraStory"
        : "bandStory";
  }
  /** The game's own Image/Spot thumbnail first; the rendered preview backs it up. */
  private spotPreview(spot: JsonRecord | undefined | null) {
    return spotArtwork(spot);
  }
  private episodeSpot(episode: JsonRecord) {
    return this.spots.find((spot) =>
      (Array.isArray(spot.talks) ? (spot.talks as JsonRecord[]) : []).some(
        (talk) => String(talk.storyKey) === this.episodeId(episode),
      ),
    );
  }
  private episodeMedia(episode: JsonRecord) {
    if (this.isCardSection()) return storyCardMedia(episode);
    if (this.isProvider() && this.mode !== "afterlive") return storyThumbnailMedia(this.episodeImage(episode));
    if (!["home", "afterlive"].includes(this.mode)) return undefined;
    const spot = this.episodeSpot(episode);
    const image = this.spotPreview(spot);
    const ids = this.characterIds(episode);
    return storyCastMedia(
      ids.map((id) => {
        const character = this.character(id) || {};
        return {
          name: this.characterName(character),
          image: String(character.faceImage || character.thumbnailImage || ""),
        };
      }),
      this.mode === "home" ? image : "",
    );
  }

  private episodeImage(item: JsonRecord) {
    if (this.origin === "release" && this.mode === "home") {
      const spot = this.episodeSpot(item);
      return this.spotPreview(spot);
    }
    if (this.mode === "afterlive") return "";
    return episodeArtwork(item, this.chapterOf(item));
  }

  /* ---------------------------------------------------------------- facets */

  /**
   * Every axis this screen understands, whether or not the loaded data
   * happens to offer it. The URL is read before the fetch resolves, so
   * deriving these from `facetDefinitions()` — which needs the episodes to
   * know what values exist — silently dropped every deep link: a shared
   * `?band=5&character=3` arrived with nothing selected.
   */
  private facetKeys(): string[] {
    return [this.railAxis(), ...FACET_KEYS.filter((key) => key !== this.railAxis())];
  }
  /**
   * The axis the pane rail owns. It never appears in the filter sheet as
   * well: one choice, one control.
   */
  private railAxis() {
    if (this.origin === "release" && this.mode === "home") return "spot";
    if (this.mode === "link") return "lead";
    return "chapter";
  }
  private facetDefinitions(): FacetDefinition[] {
    const groups: FacetDefinition[] = [];
    const episodes = this.allEpisodes();
    const usedCharacters = [...new Set(episodes.flatMap((episode) => this.characterIds(episode)))].filter(Boolean);
    const usedBands = [
      ...new Set([
        ...usedCharacters.map((id) => Number(this.character(id)?.bandId)),
        ...episodes.map((episode) => Number(episode.bandId || 0)),
      ]),
    ]
      .filter(Boolean)
      .sort((a, b) => a - b);
    usedCharacters.sort((a, b) => a - b);
    if (usedBands.length > 1)
      groups.push({
        key: "band",
        label: uiText(this.locale, "catalog.fields.bands"),
        options: usedBands.map((id) => ({
          value: String(id),
          label: this.bandName(id) || String(id),
          language: resolveLocalizedText(this.bands.find((item) => Number(item.bandId) === id)?.bandName, this.locale)
            .locale,
          image: String(this.bands.find((item) => Number(item.bandId) === id)?.icon || ""),
        })),
      });
    if (usedCharacters.length > 1)
      groups.push({
        key: "character",
        label: uiText(this.locale, "navigation.characters"),
        options: usedCharacters.map((id) => ({
          value: String(id),
          label: this.characterName(this.character(id) || {}),
          language: resolveLocalizedText(this.character(id)?.characterName, this.locale).locale,
          image: String(this.character(id)?.faceImage || ""),
        })),
      });
    for (const [key, label, values] of [
      [
        "kind",
        uiText(this.locale, "catalog.fields.type"),
        this.origin === "release" && (this.mode === "band" || this.mode === "event")
          ? ["bandStory", "extraStory", "perspectiveStory"].filter((kind) =>
              episodes.some((episode) => this.episodeGroup(episode) === kind),
            )
          : [],
      ],
      [
        "perspective",
        uiText(this.locale, "story.labels.perspectiveCharacter"),
        this.origin === "release" && this.mode === "band"
          ? [...new Set(episodes.map((episode) => Number(episode.perspectiveCharacterId)).filter(Boolean))].map(String)
          : [],
      ],
      [
        "rarity",
        uiText(this.locale, "catalog.cards.fields.rarity"),
        this.isCardSection()
          ? [...new Set(episodes.map((episode) => String(episode.rarity || "")).filter(Boolean))]
          : [],
      ],
      [
        "attribute",
        uiText(this.locale, "catalog.fields.attribute"),
        this.isCardSection()
          ? [...new Set(episodes.map((episode) => String(episode.attribute || "")).filter(Boolean))]
          : [],
      ],
    ] as Array<[string, string, string[]]>) {
      if (key === "rarity" && this.origin === "release")
        values.sort((a, b) => cardRarityRank(b) - cardRarityRank(a));
      if (values.length)
        groups.push({
          key,
          label,
          options: values.map((value) => ({
            value,
            label: key === "kind"
              ? uiText(this.locale, this.kindFacetLabel(this.mode, value))
              : key === "rarity" && this.origin === "release" ? cardRarityName(value) || value : value,
          })),
        });
    }
    const usedLevels = [
      ...new Set(episodes.map((episode) => Number(episode.unlockCharacterFriendshipLevel || 0)).filter(Boolean)),
    ].sort((a, b) => a - b);
    if (usedLevels.length > 1)
      groups.push({
        key: "level",
        label: uiText(this.locale, "catalog.characters.fields.friendship"),
        options: usedLevels.map((level) => ({ value: String(level), label: `Lv.${level}` })),
      });
    return groups;
  }
  private toggleFacet(key: string, value: string, single = false) {
    const current = this.facets[key] || [];
    const next = single
      ? current.includes(value)
        ? []
        : [value]
      : current.includes(value)
        ? current.filter((entry) => entry !== value)
        : [...current, value];
    this.facets = { ...this.facets, [key]: next };
    this.limit = 120;
    this.sync();
  }
  private reset() {
    this.facets = {};
    this.query = "";
    this.limit = 120;
    this.sync();
  }
  /** Applied filters, not counting the rail — the rail is always set. */
  private appliedCount() {
    const axis = this.railAxis();
    return Object.entries(this.facets).reduce(
      (sum, [key, values]) => sum + (key === axis || key === "second" ? 0 : values.length),
      0,
    );
  }

  /* ------------------------------------------------------------------ rail */

  /**
   * The rail: chapters for a story section, characters for the friendship
   * stories, scenes for the home talks. Each is the axis its section is
   * authored along, which is why it gets a persistent companion pane rather
   * than a chip in a sheet a reader has to open.
   */
  private railItems(): BrowseRailItem[] {
    if (this.origin === "release" && this.mode === "home")
      return this.spots.map((spot) => ({
        value: String(spot.spotId),
        label: this.text(spot.name) || this.text(spot.spotName) || String(spot.assetName || ""),
        image: this.spotPreview(spot),
        meta: this.text(spot.bandName) || this.bandName(Number(spot.bandId)),
      }));
    if (this.mode === "link")
      return this.characters.map((character) => ({
        value: String(character.characterId),
        label: this.characterName(character),
        image: String(character.faceImage || character.thumbnailImage || ""),
        meta: this.bandName(Number(character.bandId)),
      }));
    return this.relevantChapters().map((chapter) => {
      const event = this.eventForChapter(chapter);
      const name = event?.name;
      return {
        value: String(chapter.chapterId),
        label: (event ? this.text(name) : "") || this.chapterName(chapter) || String(chapter.chapterId || ""),
        language: resolveLocalizedText(event ? name : chapter.chapterName, this.locale).locale,
        image: String(chapter.banner || chapter.image || chapter.icon || ""),
        meta: `${this.visibleChapterEpisodes(chapter).length} ${uiText(this.locale, "story.labels.episodes")}`,
      };
    });
  }
  private railValue() {
    return (this.facets[this.railAxis()] || [])[0] || "";
  }
  private railLabel() {
    if (this.origin === "release" && this.mode === "home") return uiText(this.locale, "story.labels.scenes");
    if (this.mode === "link") return uiText(this.locale, "navigation.characters");
    return uiText(this.locale, "story.labels.chapters");
  }
  /**
   * A rail is a set of destinations, so one of them is always current: a
   * collection headed by nothing is what "42 results" with no chapter name
   * used to be.
   */
  private ensureRailSelection() {
    const axis = this.railAxis();
    const items = this.railItems();
    if (!items.length) return;
    if (items.some((item) => item.value === this.railValue())) return;
    // The first group whose stories are already public, so published pages never open on an empty upcoming one.
    const published = items.find((item) => {
      const chapter = this.relevantChapters().find((candidate) => String(candidate.chapterId) === item.value);
      return !chapter || this.visibleChapterEpisodes(chapter).some((episode) => contentPublished(episode));
    });
    this.facets = { ...this.facets, [axis]: [(published ?? items[0]).value] };
  }
  private selectRail(value: string) {
    this.facets = { ...this.facets, [this.railAxis()]: [value], ...(this.mode === "link" ? { second: [] } : {}) };
    this.limit = 120;
    this.sync();
  }
  /** The heading: the rail's current destination, named. */
  private heading(): BrowseHeading | undefined {
    if (this.origin === "release" && this.mode === "birthday") return undefined;
    const value = this.railValue();
    if (!value) return undefined;
    if (this.origin === "release" && this.mode === "home") {
      const spot = this.spots.find((item) => String(item.spotId) === value);
      if (!spot) return undefined;
      return {
        title: this.text(spot.name) || this.text(spot.spotName) || String(spot.assetName || ""),
        supporting: this.text(spot.bandName) || this.bandName(Number(spot.bandId)),
      };
    }
    if (this.mode === "link") {
      // The pair picker immediately below names and pictures the lead already.
      return undefined;
    }
    const chapter = this.relevantChapters().find((item) => String(item.chapterId) === value);
    const event = this.eventForChapter(chapter);
    const title = (event ? this.text(event.name) : "") || this.chapterName(chapter);
    // A section with a single chapter (after-live, tutorial) or an unnamed one
    // (friendship, home) has nothing to head: the page title already says where you are.
    if (!chapter || !title || this.relevantChapters().length < 2) return undefined;
    // Chapter captions carry the game's own size and colour tags.
    const description = (this.text(chapter.description) || this.text(chapter.caption) || "").replace(/<\/?(?:size|color|b|i)(?:=[^>]*)?>/giu, "");
    return {
      title,
      titleLanguage: resolveLocalizedText(event ? event.name : chapter.chapterName, this.locale).locale,
      supportingLanguage: resolveLocalizedText(chapter.description || chapter.caption, this.locale).locale,
      supporting: description,
      image: String(chapter.icon || ""),
    };
  }

  /* ---------------------------------------------------------------- results */

  private visibleEpisodes(omitted = "", sorted = true) {
    const query = this.isCardSection()
      ? parseCatalogQuery(this.query, {
          game: "gbp",
          kind: "card",
          attributeKey: "attribute",
          aliases: [
            ...this.characters.map((character) => ({
              key: "character",
              value: String(character.characterId),
              names: catalogQueryNames(character, "character"),
            })),
            ...this.bands.map((band) => ({
              key: "band",
              value: String(band.bandId),
              names: catalogQueryNames(band, "band"),
            })),
          ],
        })
      : { text: this.query, facets: {} };
    const combined = intersectCatalogFacets(this.facets, query.facets);
    const facets = omitted ? { ...combined, [omitted]: [] } : combined;
    const needle = normalizeSearchText(query.text.trim());
    const chapters = facets.chapter || [];
    const bands = (facets.band || []).map(Number);
    const characters = (facets.character || []).map(Number);
    const levels = (facets.level || []).map(Number);
    const rangeStart = filterDateBound(facets.releaseFrom?.[0]) ?? -Infinity;
    const rangeEnd = filterDateBound(facets.releaseTo?.[0], true) ?? Infinity;
    const lead = Number((facets.lead || [])[0] || 0);
    const partner = Number((facets.second || [])[0] || 0);
    const list = this.allEpisodes().filter((episode) => {
      const ids = this.characterIds(episode);
      if (facets.kind?.length && !facets.kind.includes(this.episodeGroup(episode))) return false;
      if (facets.perspective?.length && !facets.perspective.includes(String(episode.perspectiveCharacterId || "")))
        return false;
      if (facets.rarity?.length && !facets.rarity.includes(String(episode.rarity))) return false;
      if (!matchesCatalogRarity(episode.rarity, facets, this.origin === "release")) return false;
      if (facets.attribute?.length && !facets.attribute.includes(String(episode.attribute))) return false;
      if (
        (rangeStart !== -Infinity || rangeEnd !== Infinity) &&
        (!this.releaseValue(episode) ||
          this.releaseValue(episode) < rangeStart ||
          this.releaseValue(episode) >= rangeEnd)
      )
        return false;
      if (lead && !ids.includes(lead)) return false;
      if (partner && !ids.includes(partner)) return false;
      if (chapters.length && !chapters.includes(String(this.chapterOf(episode)?.chapterId ?? ""))) return false;
      if (characters.length && !characters.some((id) => ids.includes(id))) return false;
      if (
        bands.length &&
        !bands.includes(Number(episode.bandId || 0)) &&
        !ids.some((id) => bands.includes(Number(this.character(id)?.bandId)))
      )
        return false;
      if (levels.length && !levels.includes(Number(episode.unlockCharacterFriendshipLevel || 0))) return false;
      if (!needle) return true;
      return normalizeSearchText(`${this.episodeTitle(episode)} ${this.chapterName(this.chapterOf(episode))} ${ids
        .map((id) => this.characterName(this.character(id) || {}))
        .join(" ")}`).includes(needle);
    });
    if (!sorted) return list;
    const direction = this.order === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      if (this.isProvider() && this.mode === "event" && this.sort === "id") {
        const chapter =
          Number(b.chapterSort || 0) - Number(a.chapterSort || 0) || Number(b.chapterId) - Number(a.chapterId);
        return chapter || direction * (Number(a.episodeNumber || 0) - Number(b.episodeNumber || 0));
      }
      if (this.origin === "release" && this.mode === "event") {
        // Main episodes read in authored order; Extra stories and Another
        // stories follow as their own runs, mirroring the band section.
        const order = ["bandStory", "extraStory", "perspectiveStory"];
        const group = order.indexOf(this.episodeGroup(a)) - order.indexOf(this.episodeGroup(b));
        return (
          direction *
          (group ||
            Number(a.episodeNumber || 0) - Number(b.episodeNumber || 0) ||
            this.episodeId(a).localeCompare(this.episodeId(b), "en", { numeric: true }))
        );
      }
      if (this.origin === "release" && this.mode === "band") {
        const order = ["bandStory", "extraStory", "perspectiveStory"];
        const group = order.indexOf(this.episodeGroup(a)) - order.indexOf(this.episodeGroup(b));
        if (group) return group;
      }
      let result = this.episodeId(a).localeCompare(this.episodeId(b), "en", { numeric: true });
      if (this.sort === "title") result = this.episodeTitle(a).localeCompare(this.episodeTitle(b), this.locale);
      if (this.sort === "release") result = this.releaseValue(a) - this.releaseValue(b);
      if (this.sort === "duration") result = Number(a.playTime || 0) - Number(b.playTime || 0);
      if (this.sort === "level")
        result = Number(a.unlockCharacterFriendshipLevel || 0) - Number(b.unlockCharacterFriendshipLevel || 0);
      return direction * (result || Number(a.storySort || 0) - Number(b.storySort || 0));
    });
  }
  private sync() {
    const p = new URLSearchParams(location.search);
    for (const key of ["q", "view", "sort", "order", "story", "card", ...this.facetKeys()]) p.delete(key);
    if (this.query) p.set("q", this.query);
    if (this.view !== "grid") p.set("view", this.view);
    if (this.sort !== this.defaultSort()) p.set("sort", this.sort);
    if (this.order !== this.defaultOrder()) p.set("order", this.order);
    Object.entries(this.facets).forEach(([key, values]) => values.forEach((value) => p.append(key, value)));
    const open = this.detailEpisode ? this.episodeId(this.detailEpisode) : "";
    if (open && !this.entityId) p.set("story", open);
    if (this.detailCard?.cardId && !this.entityId) p.set("card", String(this.detailCard.cardId));
    history.replaceState(history.state, "", `${location.pathname}${p.size ? `?${p}` : ""}`);
  }

  /* ---------------------------------------------------------------- detail */

  private episodeDetailAvailable(episode: JsonRecord): boolean {
    return this.isProvider() || (episode.__contentPreview !== true && isReleasedContent(episode));
  }
  private episodeLink(episode: JsonRecord) {
    return this.episodeDetailAvailable(episode)
      ? { href: this.storyHref(episode), onOpen: () => void this.openStory(this.episodeId(episode), episode) }
      : { static: true };
  }
  /**
   * Opens what the collection holds. In the card section that is a card, not
   * a scenario — a card's own episodes are opened from inside its detail,
   * which is what `openScenario` is for.
   */
  private async openStory(id: string, source?: JsonRecord) {
    const episode = source ?? this.episodeForId(id);
    if (episode && !this.episodeDetailAvailable(episode)) return;
    if (this.isCardSection() && !id.startsWith("card.")) {
      void this.openBestdoriCard(source || this.episodeForId(id) || { cardId: id });
      return;
    }
    void this.openScenario(id, source);
  }
  private storyHref(episode: JsonRecord, player = false): string | undefined {
    const id = this.episodeId(episode);
    const url = navigationDocumentUrl();
    const collectionPath =
      this.isProvider() && url.pathname.startsWith("/community/")
        ? `/${this.locale}${url.pathname.replace(/\/+$/u, "")}/`
        : url.pathname;
    const returnTo =
      this.isProvider() && this.detailCard && !this.detailEpisode && id.startsWith("card.")
        ? `${url.pathname}${url.search}`
        : this.entityId
          ? entityReturnHref()
          : returnStateFromLocation(collectionPath, url.search, "stories");
    if (this.isProvider()) {
      const entry = {
        provider: this.origin === "sekai" ? "sekai" : "bestdori",
        locale: this.locale as Locale,
        resource: this.isCardSection() && !id.startsWith("card.") ? "cards" : "stories",
        section: this.mode,
        id,
      } as const;
      return returnLink(providerEntityRoute({ ...entry, view: player ? "story" : undefined }), player ? undefined : returnTo);
    }
    const server = this.episodeEntry(episode)?.displayServer || this.dataServer();
    return isPublicReleaseServer(server)
      ? entityHref({ server, locale: this.locale as Locale, kind: "stories", id, returnTo })
      : undefined;
  }
  private async openScenario(id: string, source?: JsonRecord, variantSource?: string) {
    if (this.isProvider() && id !== this.entityId) {
      openDetailLocation(this.storyHref({ ...source, storyId: id })!);
      return;
    }
    const resolved = source || this.episodeForId(id);
    if (!source && this.unionStories && this.episodeCandidates(id).length && !resolved) return;
    const sourceEntry = resolved ? this.episodeEntry(resolved) : undefined;
    const sourceServer = variantSource || sourceEntry?.displayServer || this.dataServer();
    // A restricted edition has no page of its own, so it opens in this pane.
    if (
      !this.isProvider() &&
      isPublicReleaseServer(sourceServer) &&
      (id !== this.entityId || sourceServer !== this.dataServer())
    ) {
      openDetailLocation(
        entityHref({
          server: sourceServer,
          locale: preferredLocale(this.locale) as Locale,
          kind: "stories",
          id,
          returnTo: this.entityId
            ? entityReturnHref()
            : returnStateFromLocation(location.pathname, location.search, "stories"),
        }),
      );
      return;
    }
    if (!this.entityId && new URLSearchParams(location.search).get("story") !== id) {
      const params = new URLSearchParams(location.search);
      params.set("story", id);
      openDetailLocation(`${location.pathname}?${params}`);
    }
    this.detailSource = sourceServer;
    const signal = this.detailRequests.begin();
    if (!this.detailEpisode || this.episodeId(this.detailEpisode) !== id) {
      this.transcriptQuery = "";
      this.transcriptSpeakers = [];
    }
    this.dataset.entityReady = "false";
    this.detailError = "";
    const cardEpisode = (
      Array.isArray(this.detailCard?.episodes) ? (this.detailCard.episodes as JsonRecord[]) : []
    ).find(
      (episode) => `card.${episode.resourceSetName || this.detailCard?.resourceSetName}.${episode.scenarioId}` === id,
    );
    const known = { ...(resolved || cardEpisode || {}), storyId: id };
    if (sourceEntry) this.unionStories?.entries.set(known, sourceEntry);
    this.storyCommentsTextChoice = false;
    this.storyCommentsFailed = false;
    this.detailMode = "text";
    this.stopStoryPlayback();
    this.detailEpisode = known || null;
    this.detailLoading = true;
    this.sync();
    try {
      const payload =
        this.isProvider() && !this.hasAttribute("data-provider-entity-shell")
          ? await this.providerEntity("stories", id, signal)
          : undefined;
      const detail = payload
        ? payload.detail
        : await fetchJson<JsonRecord>(
            this.isProvider()
              ? `${this.providerBase()}/stories/${encodeURIComponent(id)}?lang=${encodeURIComponent(this.locale)}`
              : catalogUrl("stories", id, this.detailServer()),
            { signal },
          );
      if (this.detailRequests.current(signal)) {
        this.detailEpisode = { ...(known || {}), ...detail };
        const entry = sourceEntry || this.unionStories?.byId.get(`${sourceServer}:${id}`);
        if (entry) this.unionStories?.entries.set(this.detailEpisode, entry);
        if (payload?.card) this.detailCard = payload.card;
      }
    } catch (error) {
      if (this.detailRequests.current(signal)) {
        this.detailEpisode = known || { id, title: id };
        this.detailError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (this.detailRequests.current(signal)) {
        this.detailLoading = false;
        await this.updateComplete;
        if (this.detailRequests.current(signal) && !this.detailError && this.isConnected) {
          this.dataset.entityReady = "true";
          if (this.storyAutoPlayRequested()) await this.openVegaPlayer();
        }
      }
    }
  }
  private async openBestdoriCard(item: JsonRecord) {
    if (String(item.cardId) !== this.entityId) {
      openDetailLocation(this.storyHref(item)!);
      return;
    }
    const cardId = String(item.cardId || "");
    const signal = this.detailRequests.begin();
    this.bestdoriDetail ??= await import("./bestdori-community-detail");
    if (!this.detailRequests.current(signal)) return;
    this.detailLoading = true;
    this.detailCard = item;
    try {
      const payload = this.hasAttribute("data-provider-entity-shell")
        ? undefined
        : await this.providerEntity("cards", String(item.cardId || ""), signal);
      const detail =
        payload?.detail ||
        (await fetchJson<JsonRecord>(
          `${this.providerBase()}/cards/${encodeURIComponent(cardId)}?lang=${encodeURIComponent(this.locale)}`,
          { signal },
        ));
      if (this.detailRequests.current(signal)) this.detailCard = detail;
    } catch {
      /* Keep the available card summary when detail loading fails. */
    } finally {
      if (this.detailRequests.current(signal)) this.detailLoading = false;
    }
  }
  /** One step back: a scenario returns to its card, a card to the collection. */
  private closeDetail() {
    if (this.reader?.offline) {
      location.assign(this.reader.backHref);
      return;
    }
    if (this.reader) {
      this.stopStoryPlayback();
      this.dispatchEvent(new CustomEvent("story-reader-close", { bubbles: true }));
      return;
    }
    if (this.entityId) {
      const back = this.closest("[data-shell]")?.querySelector<HTMLAnchorElement>("[data-entity-back]");
      if (back) openDetailLocation(back.href);
      return;
    }
    this.detailSource = "";
    this.detailRequests.cancel();
    this.stopStoryPlayback();
    const params = new URLSearchParams(location.search);
    if (this.detailEpisode) params.delete("story");
    else {
      params.delete("card");
      params.delete("story");
    }
    closeDetailLocation(`${location.pathname}${params.size ? `?${params}` : ""}`);
  }
  private stopStoryPlayback() {
    this.storyAudio?.pause();
    this.querySelectorAll<HTMLVideoElement>(".story-transcript video").forEach((video) => video.pause());
    this.requestUpdate();
  }
  private playStoryAudio(url: string) {
    if (this.storyAudio?.src === new URL(url, location.href).href && !this.storyAudio.paused) {
      this.storyAudio.pause();
      this.requestUpdate();
      return;
    }
    this.stopStoryPlayback();
    document.querySelector<HTMLElement & { pausePlayback?: () => void }>("audio-dock")?.pausePlayback?.();
    this.storyAudio = new Audio(url);
    this.storyAudio.addEventListener("ended", () => this.requestUpdate(), { once: true });
    void this.storyAudio
      .play()
      .then(() => this.requestUpdate())
      .catch(() => this.requestUpdate());
  }
  private async openVegaPlayer() {
    const episode = this.detailEpisode;
    if (episode && !isReleasedContent(episode)) return;
    this.storyCommentsTextChoice = false;
    this.detailMode = "play";
    this.stopStoryPlayback();
    document.querySelector<HTMLElement & { pausePlayback?: () => void }>("audio-dock")?.pausePlayback?.();
    try {
      await import("./runtime/vega-story-stage");
      this.requestUpdate();
    } catch (error) {
      if (this.detailEpisode === episode && this.detailMode === "play") {
        this.detailMode = "text";
        this.detailError = error instanceof Error ? error.message : String(error);
      }
    }
  }

  private async continueStory(event: CustomEvent<{ storyId: string }>) {
    if (this.reader) return;
    const current = this.detailEpisode;
    if (!current || this.detailMode !== "play" || this.episodeId(current) !== event.detail.storyId) return;
    if (this.isProvider() && this.entityId) {
      const next = this.closest("[data-shell]")?.querySelector<HTMLAnchorElement>('[data-entity-navigation="next"]');
      if (next) openDetailLocation(next.href);
      return;
    }
    const chapter = this.chapterOf(current);
    const candidates = chapter ? this.chapterEpisodes(chapter) : this.allEpisodes();
    const group = this.episodeGroup(current);
    const sourceServer = this.detailServer();
    const sequence = candidates.filter(
      (episode) =>
        this.episodeGroup(episode) === group &&
        (!this.episodeEntry(episode) || this.episodeEntry(episode)!.perServer[sourceServer]),
    );
    const index = sequence.findIndex((episode) => this.episodeKey(episode) === this.episodeKey(current));
    if (index < 0) return;
    const next = sequence[index + 1];
    if (!next) return;
    const id = this.episodeId(next);
    const nextServer = this.episodeEntry(next)?.displayServer || sourceServer;
    // A restricted edition continues in this pane; a public page keeps its own URL.
    if (this.entityId && !this.isProvider() && isPublicReleaseServer(nextServer)) {
      openDetailLocation(
        entityHref({
          server: nextServer,
          locale: preferredLocale(this.locale) as Locale,
          kind: "stories",
          id,
          view: "story",
        }),
      );
      return;
    }
    const params = new URLSearchParams(location.search);
    params.set("story", id);
    history.replaceState(history.state, "", `${location.pathname}?${params}`);
    await this.openScenario(id, next, sourceServer);
    if (this.episodeId(this.detailEpisode || {}) === id) await this.openVegaPlayer();
  }

  /* ---------------------------------------------------------------- render */

  render() {
    if (this.entityId) {
      if (this.detailEpisode && !isReleasedContent(this.detailEpisode))
        return unpublishedState(this.locale);
      if (this.detailLoading) return loadingState(uiText(this.locale, "common.states.loading"));
      if (this.detailError)
        return errorState(
          uiText(this.locale, "common.states.unavailable"),
          uiText(this.locale, "common.actions.retry"),
          () => void this.openScenario(this.entityId),
          this.detailError,
        );
      return this.detailEpisode || this.detailCard
        ? this.renderDetailLayer()
        : this.phase === "error"
          ? errorState(
              uiText(this.locale, "common.states.unavailable"),
              uiText(this.locale, "common.actions.retry"),
              () => void this.load(),
              this.error,
            )
          : loadingState(uiText(this.locale, "common.states.loading"));
    }
    const episodes = this.phase === "ready" ? this.visibleEpisodes() : [];
    const total = this.phase === "ready" ? this.allEpisodes().length : 0;
    return html`
      ${renderBrowse({
        kind: "story",
        style: "--tile-ratio:16 / 9",
        count: {
          value: this.phase === "ready" ? episodes.length : null,
          label: episodes.length !== total ? `/ ${total.toLocaleString()}` : "",
        },
        rail: {
          locale: this.locale,
          // Sections organised by a rail draw its column while loading.
          pending:
            this.phase === "loading" && this.origin === "release" && !["tutorial", "afterlive"].includes(this.mode),
          label: this.railLabel(),
          value: this.railValue(),
          items: this.railItems(),
          onSelect: (value) => this.selectRail(value),
          single: this.origin === "release" && ["event", "birthday"].includes(this.mode),
        },
        heading:
          this.phase === "loading" && this.origin === "release" && !["tutorial", "birthday"].includes(this.mode)
            ? { pending: true, title: "", image: this.mode === "event" ? "pending" : undefined }
            : this.heading(),
        modes: viewSwitch(this.locale, this.view, (view) => {
          this.view = view;
          this.sync();
        }),
        applied: this.appliedCount() || this.query ? this.renderApplied() : undefined,
        controls: appSupports("offlineQueueV1") ? storyDownload(this.locale, episodes.flatMap(episode =>
          this.offlineItems(episode, this.episodeEntry(episode)?.displayServer || this.dataServer())), true) : nothing,
        results: this.renderResults(episodes),
        filters: {
          label: uiText(this.locale, "common.actions.filter"),
          open: this.filtersOpen,
          count: this.appliedCount() + Number(Boolean(this.query)),
          closeLabel: uiText(this.locale, "common.actions.close"),
          resetLabel: uiText(this.locale, "common.actions.reset"),
          onOpen: () => (this.filtersOpen = true),
          onClose: () => (this.filtersOpen = false),
          onReset: () => this.reset(),
          body: this.renderFilters(),
        },
      })}
      ${this.renderDetailLayer()}
    `;
  }
  private renderApplied() {
    const remove = uiText(this.locale, "common.actions.remove");
    const chips = this.facetDefinitions().flatMap((group) =>
      (this.facets[group.key] || []).flatMap((value) => {
        const option = group.options.find((entry) => entry.value === value);
        return option
          ? [
              inputChip(`${group.label}: ${option.label}`, remove, () =>
                this.toggleFacet(group.key, value, group.single),
              ),
            ]
          : [];
      }),
    );
    for (const key of ["releaseFrom", "releaseTo"]) {
      const value = this.facets[key]?.[0];
      if (value)
        chips.push(
          inputChip(
            `${uiText(this.locale, "catalog.fields.release")}${separator()}${uiText(this.locale, key.endsWith("From") ? "common.fields.minimum" : "common.fields.maximum")}: ${value}`,
            remove,
            () => {
              this.facets = { ...this.facets, [key]: [] };
              this.sync();
            },
          ),
        );
    }
    return html`
      ${
        this.query
          ? inputChip(`${uiText(this.locale, "common.actions.search")}: ${this.query}`, remove, () => {
              this.query = "";
              this.sync();
            })
          : nothing
      }
      ${chips}
      <button class="button button--text" type="button" @click=${() => this.reset()}>
        ${uiText(this.locale, "common.actions.reset")}
      </button>
    `;
  }
  private renderResults(episodes: JsonRecord[]) {
    if (this.phase === "loading")
      return this.view === "grid"
        ? html`
            ${collectionSkeleton("story")}${loadingState(uiText(this.locale, "common.states.loading"))}
          `
        : loadingState(uiText(this.locale, "common.states.loading"));
    if (this.phase === "error")
      return errorState(
        uiText(this.locale, "common.states.unavailable"),
        uiText(this.locale, "common.actions.retry"),
        () => void this.load(),
        this.error,
      );
    const stage = this.renderStage();
    if (!episodes.length)
      return html`
        ${stage}
        ${emptyState({
          title: uiText(this.locale, "common.states.empty"),
          icon: "search_off",
          action:
            this.appliedCount() || this.query
              ? html`
                  <button class="button button--tonal" type="button" @click=${() => this.reset()}>
                    ${uiText(this.locale, "common.actions.reset")}
                  </button>
                `
              : undefined,
        })}
      `;
    const shown = episodes.slice(0, this.limit);
    return html`
      ${stage}
      ${
        this.origin === "release" && (this.mode === "band" || this.mode === "event")
          ? ["bandStory", "extraStory", "perspectiveStory"].map((kind) => {
              const group = shown.filter((episode) => this.episodeGroup(episode) === kind);
              return group.length
                ? storyEpisodeGroup(
                    uiText(
                      this.locale,
                      this.mode === "event" && kind === "bandStory"
                        ? "story.labels.eventStory"
                        : (uiLabelPaths[kind] ?? kind),
                    ),
                    episodes.filter((episode) => this.episodeGroup(episode) === kind).length,
                    this.renderEpisodeCollection(group),
                  )
                : nothing;
            })
          : this.renderEpisodeCollection(shown)
      }
      ${
        episodes.length > shown.length
          ? html`
              <div class="load-more">
                <button class="button button--tonal" type="button" @click=${() => (this.limit += 120)}>
                  ${uiText(this.locale, "common.actions.loadMore")}
                </button>
              </div>
            `
          : nothing
      }
    `;
  }
  private renderEpisodeCollection(episodes: JsonRecord[]) {
    return this.view === "table"
      ? this.renderTable(episodes)
      : this.view === "list"
        ? collectionList(
            episodes.map((episode) => ({
              id: this.episodeKey(episode),
              title: this.episodeTitle(episode),
              titleLanguage: this.episodeTitleValue(episode).locale,
              subtitle: this.tileSubtitleContent(episode),
              image: this.episodeImage(episode),
              media: this.episodeMedia(episode),
              ...this.episodeLink(episode),
            })),
          )
        : html`
            <div class="collection collection--story">${episodes.map((episode) => this.renderTile(episode))}</div>
          `;
  }
  private cast(episode: JsonRecord) {
    return formatList(
      this.characterIds(episode).map((id) => this.characterName(this.character(id) || {})),
      this.locale,
    );
  }
  private castContent(episode: JsonRecord) {
    return localizedList(
      this.characterIds(episode).map((id) => this.character(id)?.characterName || this.character(id)?.englishName),
      this.locale,
    );
  }
  private tileSubtitleContent(episode: JsonRecord) {
    if (this.origin === "release" && this.mode === "birthday") {
      const relationship = catalogCharacterRelationship(this.characterIds(episode), this.locale, (id) =>
        this.character(id),
      );
      return html`
        ${relationship.adornment}${relationship.content}
      `;
    }
    const subtitle = this.tileSubtitle(episode);
    if (subtitle && subtitle === this.cast(episode)) return this.castContent(episode);
    for (const value of [
      episode.description,
      episode.caption,
      this.chapterOf(episode)?.chapterName,
      this.episodeSpot(episode)?.name,
    ]) {
      if (subtitle && this.text(value) === subtitle) return localizedContent(value, this.locale);
    }
    return subtitle;
  }
  private tileSubtitle(episode: JsonRecord) {
    if (this.mode === "afterlive") {
      const level = episode.unlockCharacterFriendshipLevel ?? episode.friendshipLevel;
      return `${uiText(this.locale, "catalog.characters.fields.friendship")} ${level == null ? "—" : `Lv.${Number(level)}`}`;
    }
    if (this.origin === "release") {
      // The level that unlocks it — the one thing that orders a pair's
      // stories. Their names are already the rail's selection and the page's
      // heading, so repeating them here says nothing.
      if (this.mode === "link") {
        const level = Number(episode.unlockCharacterFriendshipLevel || 0);
        return level ? `${uiText(this.locale, "catalog.characters.fields.friendship")} Lv.${level}` : "";
      }
      // Home talks are the same scene over and over; who is in it is the
      // only thing that differs.
      if (["home", "afterlive"].includes(this.mode))
        return this.cast(episode) || this.text(this.episodeSpot(episode)?.name);
      // Band and tutorial episodes carry their own opening line, which is
      // the synopsis the game itself shows. Never the cast: five identical
      // member lists down a chapter distinguish nothing.
      return (
        this.text(episode.description) ||
        this.text(episode.caption) ||
        this.chapterName(this.chapterOf(episode)) ||
        this.cast(episode)
      );
    }
    return this.text(episode.description) || this.text(episode.caption) || this.cast(episode);
  }
  private renderTile(episode: JsonRecord) {
    const title = this.episodeTitle(episode);
    const chapter = this.chapterOf(episode);
    const band = Number(episode.bandId || chapter?.bandId || 0);
    const bandIcon = band ? String(this.bands.find((item) => Number(item.bandId) === band)?.icon || "") : "";
    const identityImage = episodeIdentityArtwork(episode, this.characters, bandIcon);
    return tile(
      storyTile(episode, {
        title,
        titleLanguage: this.episodeTitleValue(episode).locale,
        subtitle: this.tileSubtitleContent(episode),
        identityImage: identityImage ? this.imageForLocale(identityImage) : "",
        image: this.episodeImage(episode),
        imageFallback: String(chapter?.banner || ""),
        media: this.episodeMedia(episode),
        fit: this.isProvider() && !this.isCardSection() ? "fill" : this.isCardSection() ? "contain" : "cover",
        natural: this.origin === "release" && !["home", "afterlive"].includes(this.mode),
        ...this.episodeLink(episode),
        serverMark: catalogServerMark(this.unionStories?.entries.get(episode), this.locale),
        onImageError: this.imageError,
        duration: this.duration(episode),
      }),
    );
  }

  private renderTable(episodes: JsonRecord[]) {
    const columns: Array<{ label: string; numeric?: boolean; sticky?: boolean }> = [
      { label: "#", numeric: true },
      { label: uiText(this.locale, "common.fields.title"), sticky: true },
      { label: uiText(this.locale, "story.labels.chapter") },
      { label: uiText(this.locale, "navigation.characters") },
      { label: uiText(this.locale, "common.fields.duration"), numeric: true },
      { label: uiText(this.locale, "catalog.characters.fields.friendship"), numeric: true },
      { label: uiText(this.locale, "catalog.fields.release"), numeric: true },
    ];
    return html`
      <div
        class="table-scroll"
        role="region"
        tabindex="0"
        aria-label=${uiText(this.locale, "common.layout.table")}
        data-scroll-region
      >
        <table class="data-table">
          <thead>
            <tr>
              ${columns.map(
                (column) => html`
                  <th
                    scope="col"
                    class=${
                      [column.numeric ? "is-numeric" : "", column.sticky ? "is-sticky" : ""]
                        .filter(Boolean)
                        .join(" ") || nothing
                    }
                  >
                    ${column.label}
                  </th>
                `,
              )}
            </tr>
          </thead>
          <tbody>
            ${episodes.map((episode) => {
              const level = Number(episode.unlockCharacterFriendshipLevel || 0);
              const link = this.episodeLink(episode);
              const identity = html`
                <span
                  class=${`table-entity__media ${this.isCardSection() ? "story-table-media--cards" : "story-table-media"}`}
                >
                  ${
                    this.episodeMedia(episode) ??
                    (this.episodeImage(episode)
                      ? html`
                          <img
                            data-src=${this.episodeImage(episode)}
                            data-fallback=${String(this.chapterOf(episode)?.banner || "")}
                            alt=""
                            decoding="async"
                            @error=${this.imageError}
                          />
                        `
                      : icon("auto_stories", 24))
                  }
                </span>
                <span class="table-entity__copy">
                  <span class="table-entity__name" lang=${this.episodeTitleValue(episode).locale}>
                    ${this.episodeTitle(episode)}
                  </span>
                </span>
              `;
              return html`
                <tr>
                  <td class="is-numeric">
                    ${episode.episodeNumber ? String(episode.episodeNumber).padStart(2, "0") : "—"}
                  </td>
                  <!-- The identity cell holds the row's one real control, and
                       stays put while the rest of the table scrolls sideways:
                       the same contract as every catalogue table. -->
                  <th scope="row" class="is-sticky">
                    ${
                      link.static
                        ? html`<span class="table-entity">${identity}</span>`
                        : link.href
                          ? html`<a class="table-entity state-layer" href=${link.href}>${identity}</a>`
                          : html`<button class="table-entity state-layer" type="button" @click=${link.onOpen}>${identity}</button>`
                    }
                  </th>
                  <td>${localizedContent(this.chapterOf(episode)?.chapterName, this.locale)}</td>
                  <td>${this.castContent(episode)}</td>
                  <td class="is-numeric">${this.duration(episode) || "—"}</td>
                  <td class="is-numeric">${level ? `Lv.${level}` : "—"}</td>
                  <td class="is-numeric">${this.releaseDate(episode) || "—"}</td>
                </tr>
              `;
            })}
          </tbody>
        </table>
      </div>
    `;
  }
  private imageError = nextImageCandidate;
  private renderFilters() {
    return html`
      <div class="field-stack">
        <md-outlined-text-field
          class="is-search"
          type="search"
          label=${uiText(this.locale, "story.labels.searchStories")}
          .value=${this.query}
          @input=${(event: Event) => {
            this.query = String((event.target as HTMLElement & { value?: string }).value || "");
            this.limit = 120;
            this.sync();
          }}
        >
          <svg slot="leading-icon" class="material-icon" width="20" height="20" aria-hidden="true">
            <use href="/icons.svg#search"></use>
          </svg>
        </md-outlined-text-field>
      </div>
      ${this.facetDefinitions().map((group) =>
        facet(
          group.label,
          this.locale,
          group.options.map((option) => ({
            ...option,
            count: this.visibleEpisodes(group.key, false).filter((episode) => {
              if (group.key === "kind") return this.episodeGroup(episode) === option.value;
              if (group.key === "perspective") return String(episode.perspectiveCharacterId) === option.value;
              if (group.key === "character") return this.characterIds(episode).includes(Number(option.value));
              if (group.key === "band")
                return (
                  Number(episode.bandId || this.chapterOf(episode)?.bandId) === Number(option.value) ||
                  this.characterIds(episode).some((id) => Number(this.character(id)?.bandId) === Number(option.value))
                );
              if (group.key === "level") return Number(episode.unlockCharacterFriendshipLevel) === Number(option.value);
              return String(episode[group.key]) === option.value;
            }).length,
          })),
          this.facets[group.key] || [],
          (value) => this.toggleFacet(group.key, value, group.single),
        ),
      )}
      ${filterGroup(
        uiText(this.locale, "catalog.fields.release"),
        html`
          <div class="filter-range">
            ${["releaseFrom", "releaseTo"].map(
              (key, index) => dateField({
                label: uiText(this.locale, index ? "common.fields.maximum" : "common.fields.minimum"),
                value: this.facets[key]?.[0] || "",
                onChange: (value) => {
                  this.facets = { ...this.facets, [key]: value ? [value] : [] };
                  this.sync();
                },
              }),
            )}
          </div>
        `,
      )}
      ${filterGroup(
        uiText(this.locale, "common.actions.sort"),
        html`
          ${segmented({
            label: uiText(this.locale, "common.actions.sort"),
            value: this.sort,
            grow: true,
            options: [
              { value: "id", label: uiText(this.locale, "common.layout.order") },
              { value: "title", label: uiText(this.locale, "common.fields.title") },
              { value: "release", label: uiText(this.locale, "catalog.fields.release") },
              { value: "duration", label: uiText(this.locale, "common.fields.duration") },
            ],
            onSelect: (sort) => {
              this.sort = sort;
              this.sync();
            },
          })}
          ${segmented({
            label: uiText(this.locale, "common.layout.order"),
            value: this.order,
            iconOnly: true,
            options: [
              { value: "asc" as const, label: uiText(this.locale, "common.layout.ascending"), icon: "arrow_upward" },
              {
                value: "desc" as const,
                label: uiText(this.locale, "common.layout.descending"),
                icon: "arrow_downward",
              },
            ],
            onSelect: (order) => {
              this.order = order;
              this.sync();
            },
          })}
        `,
      )}
    `;
  }

  /* ------------------------------------------------------- staged features */

  /** Native scene and pair selection above their matching stories. */
  private renderStage() {
    if (this.origin !== "release") return nothing;
    if (this.mode === "link") return this.renderFriendshipBoard();
    if (this.mode === "home") return this.renderHomeScene();
    return nothing;
  }
  private renderFriendshipBoard() {
    const lead = this.railValue();
    if (!lead) return nothing;
    const partner = this.facets.second?.[0] || "";
    return characterPair({
      locale: this.locale,
      server: this.dataServer(),
      characters: this.characters.map((character) => ({
        value: String(character.characterId),
        label: this.characterName(character),
        image: String(character.faceImage || ""),
        bandId: Number(character.bandId),
      })),
      bands: this.bands.map((band) => ({
        id: Number(band.bandId),
        label: this.bandName(Number(band.bandId)),
        image: this.imageForLocale(String(band.logo || band.icon || "")),
      })),
      first: lead,
      second: partner,
      onSecond: (value) => {
        this.facets = { ...this.facets, second: value && value !== lead ? [value] : [] };
        this.limit = 120;
        this.sync();
      },
    });
  }
  private renderHomeScene() {
    const spot = this.activeSpots()[0];
    if (!spot) return nothing;
    const preview = this.spotPreview(spot);
    return html`
      <section
        class=${`story-scene ${preview ? "media-loading" : ""}`}
        @pointermove=${(event: PointerEvent) => this.scenePointerMove(event)}
        @pointerleave=${() => this.scenePointerLeave()}
      >
        ${
          preview
            ? html`
                <img
                  class="story-scene__tilt"
                  src=${this.imageForLocale(preview)}
                  alt=${this.text(spot.name)}
                  @load=${(event: Event) => (event.currentTarget as HTMLImageElement).classList.add("is-loaded")}
                />
              `
            : nothing
        }
        <div class="story-scene__runtime" data-home-spine-stage>${loadingIndicator()}</div>
        <div class="story-scene__actions">
          <button class="icon-button icon-button--tonal" type="button" @click=${() => this.homeStage?.replay()}
            ?disabled=${this.homeVideoRecording}
            aria-label=${uiText(this.locale, "common.actions.replay")} title=${uiText(this.locale, "common.actions.replay")}>
            ${icon("replay", 20)}
          </button>
          <button class="icon-button icon-button--tonal" type="button"
            ?disabled=${!this.homeVideoReady}
            aria-label=${uiText(this.locale, this.homeVideoRecording ? "story.share.cancelVideo" : "story.share.exportVideo")}
            title=${uiText(this.locale, this.homeVideoRecording ? "story.share.cancelVideo" : "story.share.exportVideo")}
            @click=${() => this.homeVideoRecording ? this.homeStage?.cancelRecording() : void this.exportHomeVideo(spot)}>
            ${this.homeVideoRecording ? icon("stop_circle", 20) : icon("movie", 20)}
          </button>
        </div>
        <div class="story-scene__label">
          <strong>${this.text(spot.name)}</strong>
          <small>${this.text(spot.bandName) || this.bandName(Number(spot.bandId))}</small>
        </div>
      </section>
    `;
  }
  /** The scene follows the pointer: the Spine runtime turns its camera, and
   the flat preview tilts the same way while the runtime loads. */
  private scenePointerMove(event: PointerEvent) {
    this.homeStage?.pointerMove(event.clientX, event.clientY);
    const scene = event.currentTarget as HTMLElement;
    const image = scene.querySelector<HTMLElement>(".story-scene__tilt");
    if (!image) return;
    const rect = scene.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1));
    const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1));
    image.style.setProperty("--tilt-x", `${(-y * 3).toFixed(2)}deg`);
    image.style.setProperty("--tilt-y", `${(x * 3).toFixed(2)}deg`);
  }
  private scenePointerLeave() {
    this.homeStage?.pointerLeave();
    const image = this.querySelector<HTMLElement>(".story-scene__tilt");
    if (image) {
      image.style.removeProperty("--tilt-x");
      image.style.removeProperty("--tilt-y");
    }
  }
  private async exportHomeVideo(spot: JsonRecord) {
    const stage = this.homeStage;
    if (!stage?.ready || this.homeVideoRecording) return;
    this.homeVideoRecording = true;
    try {
      const video = await stage.exportVideo();
      if (this.isConnected && this.homeStage === stage)
        await downloadBlob(video.blob, `haneoka - ${this.text(spot.name)}.${video.extension}`);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError") && this.isConnected && this.homeStage === stage)
        snackbar(uiText(this.locale, "story.share.videoFailed"), { error: true });
    } finally {
      if (this.homeStage === stage) this.homeVideoRecording = false;
    }
  }

  private async syncHomeStage() {
    if (!(this.origin === "release" && this.mode === "home" && this.phase === "ready")) return;
    const host = this.querySelector<HTMLElement>("[data-home-spine-stage]");
    const spot = this.activeSpots()[0];
    const key = String(spot?.spotId || "");
    if (!host || !spot || !key || this.homeStageSpot === key) return;
    this.homeStage?.dispose();
    this.homeVideoReady = false;
    this.homeVideoRecording = false;
    this.homeStageSpot = key;
    const { HomeSpotStage } = await import("./runtime/home-spot-stage");
    if (!this.isConnected || this.homeStageSpot !== key || !host.isConnected) return;
    const stage = new HomeSpotStage(host);
    this.homeStage = stage;
    host.classList.remove("ready", "failed");
    void stage.load(spot).then(() => {
      if (this.homeStage !== stage || !stage.ready) return;
      host.classList.add("ready");
      this.homeVideoReady = typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";
    }).catch(() => {
      if (this.homeStage === stage) host.classList.add("failed");
    });
  }
  /* ---------------------------------------------------------- detail layer */

  private renderDetailLayer() {
    // A scenario opened from inside a card's detail sits on top of it, and
    // its back action returns to the card rather than to the collection.
    if (this.detailEpisode) return this.renderDetail(this.detailEpisode);
    if (this.detailCard)
      return (
        this.bestdoriDetail?.renderBestdoriDetail(
          {
            locale: this.locale,
            busy: this.detailLoading,
            card: this.detailCard,
            downloads: storyDownload(this.locale, this.offlineItems(this.detailCard, this.detailServer()), true),
            page: Boolean(this.entityId),
              comments: this.entityId && !this.detailLoading ? entityDiscussion({
                type: "provider-cards",
                id: `bestdori:${this.detailCard.cardId}`,
                server: "intl",
                locale: this.locale,
                title: this.text(this.detailCard.prefix),
              }) : undefined,
            // uiText returns the key itself when it has no entry, which would
            // print "close" as a button label; the caller's fallback wins.
            label: (key, fallback) => {
              const value = uiText(this.locale, uiLabelPaths[key] ?? key);
              return value === key ? fallback : value;
            },
          },
          {
            closeCard: () => this.closeDetail(),
            storyHref: (id) => this.storyHref({ storyId: id })!,
          },
        ) ?? nothing
      );
    return nothing;
  }
  private offlineItems(episode: JsonRecord, server: string): OfflineStoryItem[] {
    if (!isReleasedContent(episode)) return [];
    const id = this.episodeId(episode);
    if (!id) return [];
    if (this.isProvider()) {
      const provider = this.origin === "sekai" ? "sekai" : "gbp";
      const source = `${provider}.${providerRegionForLocale(this.locale)}` as const;
      if (this.isCardSection() && !id.startsWith("card.")) {
        if (!Array.isArray(episode.episodes)) return [];
        return episode.episodes.flatMap((entry: JsonRecord) => {
          const resource = entry.resourceSetName || episode.resourceSetName;
          if (!resource || !entry.scenarioId) return [];
          const chapter = `card.${resource}.${entry.scenarioId}`;
          return [{ server: source, chapter, episode: chapter, title: this.text(entry.title) || this.episodeTitle(episode) }];
        });
      }
      return [{ server: source, chapter: id, episode: id, title: this.episodeTitle(episode) }];
    }
    if (server !== "jp" && server !== "intl") return [];
    return [{ server, chapter: `chapter-${episode.chapterId || episode.chapterKey || id}`, episode: id, title: this.episodeTitle(episode) }];
  }
  private renderDetailActions() {
    const episode = this.detailEpisode;
    const items = this.reader ? (this.reader.offlineItem ? [this.reader.offlineItem] : []) :
      episode ? this.offlineItems(episode, this.detailServer()) : [];
    return html`
      ${storyDownload(this.locale, items)}
      ${this.detailEpisode && (!this.reader || this.reader.editorHref)
        ? html`<a class="icon-button" href=${this.storyEditorHref()}
            title=${uiText(this.locale, "community.stories.editor")}
            aria-label=${uiText(this.locale, "community.stories.editor")}>${icon("edit_note")}</a>`
        : nothing}
      ${this.renderDetailModes()}
    `;
  }
  private storyEditorHref(): string {
    if (this.reader) return this.reader.editorHref ?? "";
    const episode = this.detailEpisode!,
      server = this.detailServer();
    const params = new URLSearchParams();
    params.set("importStory", this.episodeId(episode));
    params.set(
      "importServer",
      this.isProvider() ? String(episode.sourceServer || (server === "intl" ? "en" : server)) : server,
    );
    if (this.isProvider()) params.set("importProvider", this.origin);
    return editorDocumentPath(this.locale, "story-editor", params);
  }
  private renderDetailModes() {
    return segmented({
      label: uiText(this.locale, "media.audio.playback"),
      appBarSwitch: "view",
      value: this.providerPlayer ? "play" : this.detailMode,
      iconOnly: true,
      options: [
        { value: "text" as const, label: uiText(this.locale, "navigation.storyText"), icon: "article" },
        { value: "play" as const, label: uiText(this.locale, "navigation.player"), icon: "play_circle" },
      ],
      onSelect: (mode) => this.selectDetailMode(mode),
    });
  }
  private selectDetailMode(mode: "text" | "play") {
    if (!this.reader && this.isProvider() && this.entityId) {
      const entry = providerEntityFromUrl(navigationDocumentUrl());
      if (entry?.resource === "stories" && (mode === "play") !== this.providerPlayer) {
        const parent = returnLink(providerEntityRoute({ ...entry, view: undefined }));
        const previous = entityReturnHref();
        const href = mode === "play"
          ? returnLink(providerEntityRoute({ ...entry, view: "story" }), location.pathname + location.search)
          : previous && new URL(previous, location.href).pathname === parent ? previous : parent;
        openDetailLocation(href);
      }
      return;
    }
    const url = navigationDocumentUrl();
    const route = !this.reader && parseResourceRoute(url.pathname);
    if (route && route.kind === "stories" && route.id) {
      if ((mode === "play") !== (route.view === "story"))
        openDetailLocation(resourcePath({ ...route, view: mode === "play" ? "story" : undefined }) + url.search);
      return;
    }
    if (mode === "play") void this.openVegaPlayer();
    else {
      this.storyCommentsTextChoice = true;
      this.detailMode = "text";
      this.stopStoryPlayback();
    }
  }
  private syncAppBarActions() {
    // An episode over the collection hands its modes to its own takeover of the bar.
    if (this.entityId && this.detailCard && !this.detailEpisode && !this.detailLoading && !this.detailError && appSupports("offlineQueueV1")) {
      const downloads = storyDownload(this.locale, this.offlineItems(this.detailCard, this.detailServer()), true);
      if (downloads !== nothing) {
        setAppBarActions(this, this.appBarOwner, downloads);
        return;
      }
    }
    const visible = Boolean(this.entityId && this.detailEpisode && isReleasedContent(this.detailEpisode) && !this.detailLoading && !this.detailError);
    if (!visible) {
      clearAppBarActions(this, this.appBarOwner);
      return;
    }
    setAppBarActions(this, this.appBarOwner, this.renderDetailActions());
  }
  private storyUnlockRows(episode: JsonRecord) {
    const conditions = Array.isArray(episode.unlockConditions) ? (episode.unlockConditions as JsonRecord[]) : [];
    return conditions.flatMap((condition) => {
      const kind = String(condition.kind || "");
      const reference = condition.reference as JsonRecord | undefined;
      const rank = Number(condition.rank || 0);
      const number = Number(condition.episodeNumber || 0);
      const label =
        kind === "episode"
          ? `${uiText(this.locale, "common.fields.required")}${separator()}${uiText(this.locale, "story.labels.episode")}`
          : `${uiText(this.locale, kind === "playerRank" ? "navigation.player" : kind === "bandRank" ? "catalog.fields.band" : "catalog.fields.character")}${separator()}${uiText(this.locale, "catalog.cards.fields.rank")}`;
      if (kind !== "episode" && (!["playerRank", "bandRank", "characterRank"].includes(kind) || rank <= 0)) return [];
      if (kind === "episode" && number <= 0) return [];
      const band = condition.band as JsonRecord | undefined;
      const name = reference?.name || band?.name;
      const canLink =
        reference?.id &&
        ((kind === "characterRank" && reference.resource === "characters") ||
          (kind === "episode" && condition.status === "resolved" && reference.resource === "stories"));
      const identity = html`
        ${name ? localizedContent(name, this.locale) : nothing}${name ? separator() : ""}${kind === "episode" ? `${uiText(this.locale, "story.labels.episode")} ${number}` : `${uiText(this.locale, "catalog.cards.fields.rank")} ${rank}`}
      `;
      // A restricted edition's references have no pages of their own.
      const server = this.detailServer();
      const linkable = !this.reader?.offline && isPublicReleaseServer(server);
      const returnTo =
        this.entityId && linkable
          ? entityHref({
              server,
              locale: this.locale as Locale,
              kind: "stories",
              id: this.entityId,
            })
          : undefined;
      return [
        {
          label,
          value:
            canLink && linkable
              ? html`
                  <a
                    href=${entityHref({
                      server,
                      locale: this.locale as Locale,
                      kind: reference.resource as "stories" | "characters",
                      id: String(reference.id),
                      returnTo,
                    })}
                  >
                    ${identity}
                  </a>
                `
              : identity,
        },
      ];
    });
  }
  private renderDetail(episode: JsonRecord) {
    const ids = this.characterIds(episode);
    const commands = this.transcript(episode);
    const selecting = this.excerptSelection?.episode === episode;
    const visibleCommands = selecting ? commands : this.searchTranscript(commands);
    const range = selecting ? this.excerptRange(commands) : undefined;
    const dialogueCount = (entries: readonly HaneokaTranscriptEntry[]) =>
      entries.filter((entry) => ["dialogue", "message", "subtitle"].includes(entry.kind)).length;
    return html`
      <section
        class=${this.entityId ? `story-detail story-detail--page${this.detailMode === "play" ? " story-player-layout" : ""}` : "story-detail pane-layer"}
        data-view=${this.detailMode}
        role=${this.entityId ? nothing : "dialog"}
        aria-modal=${this.entityId ? nothing : "true"}
        aria-label=${uiText(this.locale, "navigation.story")}
        tabindex="-1"
        data-overlay-pane=${this.entityId ? nothing : ""}
        ${appBarTakeover(
          this.entityId
            ? null
            : {
                title: this.episodeTitle(episode),
                titleLanguage: this.episodeTitleValue(episode).locale,
                backLabel: uiText(this.locale, "common.actions.back"),
                ...(this.reader ? { backHref: this.reader.backHref } : {}),
                onBack: () => this.closeDetail(),
                identity: this.reader
                  ? nothing
                  : html`
                      <div class="browse__crumbs">
                        ${icon("chevron_right", 20)}
                        <span>
                          ${localizedContent(this.chapterOf(episode)?.chapterName || episode.chapterName, this.locale)}
                        </span>
                      </div>
                    `,
                actions: this.detailLoading || this.detailError ? nothing : this.renderDetailActions(),
              },
        )}
      >
        ${
          this.detailMode === "play"
            ? html`
                ${
                  customElements.get("vega-story-stage")
                    ? html`
                        <vega-story-stage
                          .story=${episode}
                          .initialCommand=${this.requestedStoryLine()}
                          .communityProject=${this.reader?.project}
                          .providerBase=${this.reader?.offline?.provider ? "/offline" : this.isProvider() ? this.providerBase() : ""}
                          .offlineLive2d=${this.reader?.offline?.live2d}
                          .offlineProgress=${this.reader?.offline?.progress}
                          .offlineResources=${this.reader?.offline?.resources}
                          @vega-offline-ready=${this.reader?.offline?.playerReady}
                          server=${this.detailServer()}
                          .releaseId=${this.reader?.offline?.releaseId ?? (this.isProvider() || this.reader ? "" : this.episodeEntry(episode)?.perServer[this.detailServer()]?.identity.releaseId || this.pageReleaseId)}
                          .locale=${this.locale}
                          @open-text=${() => this.selectDetailMode("text")}
                          @haneoka-story-finished=${(event: CustomEvent<{ storyId: string }>) => void this.continueStory(event)}
                          @haneoka-story-interrupt=${() => this.closeDetail()}
                        ></vega-story-stage>
                      `
                    : loadingState(uiText(this.locale, "common.states.loading"))
                }
              `
            : html`
                <div class="story-detail__body">
                   ${this.localizedEpisodeArtwork(episode)}
                  ${
                    this.text(episode.description)
                      ? html`
                          <p
                            class="story-detail__lede"
                            lang=${resolveLocalizedText(episode.description, this.locale).locale}
                          >
                            ${this.text(episode.description)}
                          </p>
                        `
                      : nothing
                  }
                  ${
                    this.reader && (!this.reader.offline || this.reader.project)
                      ? nothing
                      : html`
                          <details class="story-reading-info">
                            <summary class="state-layer">
                              ${icon("info", 20)}
                              <strong>${uiText(this.locale, "common.actions.details")}</strong>
                              <span>${this.duration(episode)}</span>
                              ${icon("expand_more", 24)}
                            </summary>
                            ${specList([
                              {
                                label: uiText(this.locale, "story.labels.chapter"),
                                value: localizedContent(this.chapterOf(episode)?.chapterName || episode.chapterName || this.reader?.offline?.chapterTitle, this.locale),
                              },
                              { label: uiText(this.locale, "common.fields.duration"), value: this.duration(episode) },
                              {
                                label: uiText(this.locale, "catalog.fields.release"),
                                value: this.releaseDate(episode),
                              },
                              episode.unlockCharacterFriendshipLevel
                                ? {
                                    label: uiText(this.locale, "catalog.characters.fields.friendship"),
                                    value: `Lv.${episode.unlockCharacterFriendshipLevel}`,
                                  }
                                : null,
                              ids.length
                                ? {
                                    label: uiText(this.locale, "navigation.characters"),
                                    value: this.castContent(episode),
                                    wide: true,
                                  }
                                : null,
                              ...this.storyUnlockRows(episode),
                            ])}
                          </details>
                        `
                  }
                  ${this.detailError ? errorState(uiText(this.locale, "common.states.unavailable"), uiText(this.locale, "common.actions.retry"), () => void this.openScenario(this.episodeId(episode), episode), this.detailError) : nothing}
                  ${
                    commands.length
                      ? html`
                          <section class="story-detail__transcript">
                            <div class="story-transcript__toolbar" data-selecting=${selecting ? "" : nothing}>
                              ${renderDetailSectionHeading(uiText(this.locale, "navigation.storyText"), "storyText", {
                                count: dialogueCount(visibleCommands),
                                level: 2,
                              })}
                              ${this.renderExcerptActions(episode, range)}
                            </div>
                            <div class="field-stack">
                              <md-outlined-text-field
                                class="is-search"
                                type="search"
                                label=${`${uiText(this.locale, "common.actions.search")}${separator()}${uiText(this.locale, "navigation.storyText")}`}
                                supporting-text=${`${dialogueCount(visibleCommands)} / ${dialogueCount(commands)}`}
                                .value=${this.transcriptQuery}
                                @input=${(event: Event) => {
                                  this.transcriptQuery = String(
                                    (event.target as HTMLElement & { value?: string }).value || "",
                                  );
                                }}
                              >
                                <svg
                                  slot="leading-icon"
                                  class="material-icon"
                                  width="20"
                                  height="20"
                                  aria-hidden="true"
                                >
                                  <use href="/icons.svg#search"></use>
                                </svg>
                                ${
                                  this.transcriptQuery
                                    ? html`
                                        <button
                                          slot="trailing-icon"
                                          class="icon-button"
                                          type="button"
                                          aria-label=${uiText(this.locale, "common.actions.reset")}
                                          @click=${(event: Event) => {
                                            this.transcriptQuery = "";
                                            (event.currentTarget as HTMLElement)
                                              .closest<HTMLElement>("md-outlined-text-field")
                                              ?.focus();
                                          }}
                                        >
                                          ${icon("close", 20)}
                                        </button>
                                      `
                                    : nothing
                                }
                              </md-outlined-text-field>
                            </div>
                            ${filterGroup(
                              uiText(this.locale, "story.reading.speakers"),
                              html`
                                <div class="cluster">
                                  ${this.transcriptSpeakerOptions(commands).map((option) =>
                                    filterChip({
                                      label: option.label,
                                      selected: this.transcriptSpeakers.includes(option.value),
                                      onToggle: () => {
                                        this.transcriptSpeakers = this.transcriptSpeakers.includes(option.value)
                                          ? this.transcriptSpeakers.filter((value) => value !== option.value)
                                          : [...this.transcriptSpeakers, option.value];
                                      },
                                    }),
                                  )}
                                </div>
                              `,
                              this.transcriptSpeakers.length || this.transcriptQuery
                                ? html`
                                    <button
                                      class="button button--text"
                                      type="button"
                                      @click=${() => {
                                        this.transcriptQuery = "";
                                        this.transcriptSpeakers = [];
                                      }}
                                    >
                                      ${uiText(this.locale, "common.actions.clear")}
                                    </button>
                                  `
                                : nothing,
                            )}
                            ${
                              visibleCommands.length
                                ? html`
                                    <div class="story-transcript dialogue-list">
                                      ${this.renderTranscript(visibleCommands, episode, range)}
                                    </div>
                                  `
                                : emptyState({ title: uiText(this.locale, "common.states.empty"), icon: "search_off" })
                            }
                          </section>
                        `
                      : this.detailLoading
                        ? html`
                            <div class="state state--inline">${loadingIndicator()}</div>
                          `
                        : nothing
                  }
                  ${this.renderStoryComments(episode)}
                </div>
              `
        }

      </section>
    `;
  }
  private selectExcerptLine(episode: JsonRecord, id: string) {
    const selection = this.excerptSelection;
    this.excerptSelection =
      selection?.episode === episode && selection.start && !selection.end
        ? { ...selection, end: id }
        : { episode, start: id };
  }

  private excerptRange(entries: readonly HaneokaTranscriptEntry[]) {
    const { start, end } = this.excerptSelection ?? {};
    const first = entries.findIndex((entry) => entry.id === start);
    if (first < 0) return;
    const last = end ? entries.findIndex((entry) => entry.id === end) : first;
    if (last < 0) return;
    return entries
      .slice(Math.min(first, last), Math.max(first, last) + 1)
      .filter((entry) => ["dialogue", "message", "subtitle"].includes(entry.kind) &&
        resolveLocalizedText(entry.command.text, this.locale).text);
  }

  private renderExcerptActions(episode: JsonRecord, range?: readonly HaneokaTranscriptEntry[]) {
    if (this.excerptSelection?.episode !== episode)
      return html`<button class="button button--tonal" type="button" @click=${() => {
        this.excerptSelection = { episode };
      }}>${icon("image", 20)}${uiText(this.locale, "story.share.selectExcerpt")}</button>`;
    const count = range?.length ?? 0;
    return html`<div class="cluster story-transcript__excerpt-actions">
      <span role="status">${count > 60
        ? uiText(this.locale, "story.share.tooLong")
        : count
          ? clientText(this.locale, this.excerptSelection.end ? "story.share.selected" : "story.share.chooseEnd", "{count}", { count })
          : uiText(this.locale, "story.share.chooseStart")}</span>
      <button class="button button--text" type="button" @click=${() => {
        this.excerptSelection = undefined;
      }}>${uiText(this.locale, "common.actions.cancel")}</button>
      <button class="button" type="button" ?disabled=${!count || count > 60 || this.excerptExporting}
        @click=${() => range && void this.exportExcerpt(episode, range)}>
        ${icon("download", 20)}${uiText(this.locale, "story.share.exportImage")}
      </button>
    </div>`;
  }

  private async exportExcerpt(episode: JsonRecord, entries: readonly HaneokaTranscriptEntry[]) {
    const selection = this.excerptSelection;
    if (!selection || this.excerptExporting) return;
    this.excerptExporting = true;
    try {
      const { exportStoryExcerpt } = await import("../lib/story-excerpt-image");
      const current = navigationDocumentUrl();
      const url = this.entityId ? new URL(current) : new URL(this.storyHref(episode) || current, current);
      for (const key of ["playback", "view", "commentId", "return", "spoiler"]) url.searchParams.delete(key);
      url.hash = "";
      const lines = entries.map((entry) => {
        const row = this.querySelector(`.story-transcript [data-dialogue-key="${CSS.escape(entry.id)}"]`);
        const portraits = Array.from(row?.querySelectorAll<HTMLImageElement>(".dialogue-row__avatar img") ?? [])
          .filter((source) => source.complete && source.naturalWidth && !source.hidden);
        return {
          speaker: this.transcriptVisibleText(this.transcriptSpeaker(entry.command).text),
          text: this.transcriptVisibleText(resolveLocalizedText(entry.command.text, this.locale).text, "\n"),
          portraits,
        };
      });
      await exportStoryExcerpt({
        title: this.episodeTitle(episode),
        chapter: this.text(this.chapterOf(episode)?.chapterName || episode.chapterName),
        source: url.href,
        lines,
        style: getComputedStyle(this),
        locale: this.locale,
        active: () => this.isConnected && this.excerptSelection === selection && isReleasedContent(episode),
      });
    } catch (error) {
      if (this.isConnected && this.excerptSelection === selection)
        snackbar(uiText(this.locale, error instanceof RangeError ? "story.share.tooLong" : "common.states.captureFailed"), { error: true });
    } finally {
      this.excerptExporting = false;
    }
  }

  private transcript(episode: JsonRecord) {
    let entries = this.transcriptCache.get(episode);
    if (!entries) {
      entries = projectHaneokaTranscript(episode);
      this.transcriptCache.set(episode, entries);
    }
    return entries;
  }
  private revealedLine = "";
  private requestedStoryLine(): number | undefined {
    if (this.reader || this.isProvider()) return undefined;
    const line = navigationDocumentUrl().searchParams.get("line");
    return line && /^(?:0|[1-9][0-9]{0,6})$/u.test(line) ? Number(line) : undefined;
  }
  private revealRequestedLine() {
    const line = this.requestedStoryLine();
    if (line === undefined) return;
    const identity = `${this.entityId}/${line}`;
    if (this.revealedLine === identity) return;
    const target = this.querySelector<HTMLElement>(`[data-command-index="${line}"]`);
    if (!target) return;
    this.revealedLine = identity;
    target.scrollIntoView({ block: "center" });
  }
  private transcriptVisibleText(value: string, lineBreak = " "): string {
    const visibleText = (nodes: readonly AdvRichTextNode[]): string =>
      nodes
        .map((node): string => {
          if (node.type === "text") return node.value;
          if (node.type === "ruby") return node.base;
          if (node.type === "break") return lineBreak;
          if (node.type === "space") return " ";
          return visibleText(node.children);
        })
        .join("");
    return visibleText(parseAdvRichText(value));
  }
  private searchTranscript(entries: readonly HaneokaTranscriptEntry[]): readonly HaneokaTranscriptEntry[] {
    const normalize = (value: string) => normalizeSearchText(value).replace(/\s+/gu, " ").trim();
    const query = normalize(this.transcriptQuery);
    if (!query && !this.transcriptSpeakers.length) return entries;
    return entries.filter(
      (entry) =>
        ["dialogue", "message", "subtitle"].includes(entry.kind) &&
        (!this.transcriptSpeakers.length ||
          this.transcriptSpeakerKeys(entry.command).some((key) => this.transcriptSpeakers.includes(key.value))) &&
        (!query ||
          normalize(
            [
              this.transcriptVisibleText(this.transcriptSpeaker(entry.command).text),
              this.transcriptVisibleText(resolveLocalizedText(entry.command.text, this.locale).text),
            ].join(" "),
          ).includes(query)),
    );
  }
  private renderTranscript(
    entries: readonly HaneokaTranscriptEntry[],
    episode: JsonRecord,
    range?: readonly HaneokaTranscriptEntry[],
  ) {
    const selected = range ? new Set(range) : undefined;
    const textKinds = new Set(["dialogue", "message", "location", "conversation", "subtitle", "choices"]);
    const content = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (textKinds.has(entry.kind)) {
        content.push(this.renderTranscriptEntry(entry, episode, selected?.has(entry) ?? false));
        continue;
      }
      const media = [entry];
      while (entries[index + 1]?.kind === entry.kind && entries[index + 1]?.mediaKind === entry.mediaKind)
        media.push(entries[++index]!);
      const kind =
        entry.kind === "image" ? (entry.mediaKind === "background" ? "background" : "illustration") : entry.kind;
      const mediaIcon =
        entry.kind === "video"
          ? icon("movie", 20)
          : entry.kind === "voice"
            ? icon("volume_up", 20)
            : entry.kind === "stamp"
              ? icon("emoji_emotions", 20)
              : icon("image", 20);
      content.push(html`
        <details
          class="story-transcript__media"
          @toggle=${(event: Event) => {
            const details = event.currentTarget as HTMLDetailsElement;
            if (!details.open) details.querySelectorAll<HTMLVideoElement>("video").forEach((video) => video.pause());
          }}
        >
          <summary>
            ${mediaIcon}
            <span>
              ${uiText(this.locale, uiLabelPaths[kind] ?? kind)}${media.length > 1 ? `${separator()}${media.length}` : ""}
            </span>
            ${icon("expand_more", 20)}
          </summary>
          <div class="story-transcript__media-body">${media.map((item) => this.renderTranscriptEntry(item, episode, false))}</div>
        </details>
      `);
    }
    return content;
  }
  private transcriptAvatars(entry: HaneokaTranscriptEntry) {
    const command = entry.command;
    if (Number(command.targetStatus) > 0) return nothing;
    const iconAsset = typeof command.chatIconAssetName === "string" ? command.chatIconAssetName : "";
    const targets = Array.isArray(command.targets) ? (command.targets as JsonRecord[]) : [];
    const images =
      iconAsset && ["message", "stamp"].includes(entry.kind)
        ? [storySourceUrl(`Assets/AddressableResources/Adv/Chat/Icon/${iconAsset}.png`, this.detailServer())]
        : targets
            .map((target) => String(target.faceImage || this.character(Number(target.characterId))?.faceImage || ""))
            .filter(Boolean);
    if (!images.length) return nothing;
    return html`
      <span
        class=${entry.kind === "stamp" ? "story-transcript__avatars" : "dialogue-row__avatar-stack"}
        aria-hidden="true"
      >
        ${[...new Set(images)].map(
          (image) => html`
            <img
              data-src=${image}
              alt=""
              loading="lazy"
              decoding="async"
              width="48"
              height="48"
              @error=${nextImageCandidate}
            />
          `,
        )}
      </span>
    `;
  }
  private transcriptSpeakerNames(command: JsonRecord) {
    const body = resolveLocalizedText(command.text, this.locale);
    const locale = !this.isProvider() && body.text ? body.locale : this.locale;
    const resolve = (value: unknown) => resolveLocalizedText(value, locale);
    const authoredNames = Array.isArray(command.targetTextNames) ? command.targetTextNames : [];
    const targets = (Array.isArray(command.targets) ? command.targets : []) as JsonRecord[];
    const targetNames = targets.map((target) => {
      const value = target as JsonRecord;
      return resolve(value.name).text ? value.name : this.character(Number(value.characterId))?.characterName;
    });
    const names = authoredNames.some((value) => resolve(value).text)
      ? authoredNames
      : targetNames.some((value) => resolve(value).text)
        ? targetNames
        : [command.targetName];
    return { names, locale };
  }
  private transcriptSpeakerKeys(command: JsonRecord): { value: string; label: string }[] {
    const status = Number(command.targetStatus);
    if (status === 1) return [{ value: "anonymous", label: uiText(this.locale, "story.reading.anonymous") }];
    const { names, locale } = this.transcriptSpeakerNames(command);
    const labels =
      status === 2
        ? []
        : names.map((name) => this.transcriptVisibleText(resolveLocalizedText(name, locale).text)).filter(Boolean);
    if (!labels.length) return [{ value: "unnamed", label: uiText(this.locale, "story.reading.unnamed") }];
    return labels.map((label) => ({ value: JSON.stringify(["name", label]), label }));
  }
  private transcriptSpeakerOptions(entries: readonly HaneokaTranscriptEntry[]) {
    const options = new Map<string, { value: string; label: string }>();
    for (const entry of entries) {
      if (!["dialogue", "message", "subtitle"].includes(entry.kind)) continue;
      for (const option of this.transcriptSpeakerKeys(entry.command)) options.set(option.value, option);
    }
    return [...options.values()];
  }
  private transcriptSpeaker(command: JsonRecord) {
    const { names, locale } = this.transcriptSpeakerNames(command);
    const resolve = (value: unknown) => resolveLocalizedText(value, locale);
    const targets = (Array.isArray(command.targets) ? command.targets : []) as JsonRecord[];
    const runtime = this.detailEpisode?.runtime as JsonRecord | undefined;
    const speaker = resolveRelationshipText(names, locale, {
      separator: this.isProvider() ? undefined : (runtime?.displayNameJoiner ?? nativeSpeakerNameJoiner),
    });
    const status = Number(command.targetStatus);
    if (status === 2) return { ...speaker, text: "", content: nothing };
    if (status === 1) return { ...speaker, text: "???", lang: "und", content: "???" };
    // Keep authored names aligned with their own command targets, including
    // empty slots; an unmatched group label has no individual destination.
    const members = names
      .map((name, index) => ({
        name: resolve(name),
        target: names.length === targets.length ? targets[index] : undefined,
      }))
      .filter(({ name }) => name.text);
    // Reuse the resolved parts; empty/single speakers need no second formatter.
    const aligned =
      speaker.parts.length === members.length * 2 - 1 &&
      members.every(({ name }, index) => {
        const part = speaker.parts[index * 2];
        return part?.text === name.text && part.lang === name.lang;
      });
    const server = this.detailServer();
    const content = speaker.parts.map((part, index) => {
      const target = aligned && index % 2 === 0 ? members[index / 2]?.target : undefined;
      const id = Number(target?.characterId);
      const href =
        !this.reader?.offline && !this.isProvider() && isPublicReleaseServer(server) && Number.isSafeInteger(id) && id > 0 && this.character(id)
          ? entityHref({ server, locale: this.locale as Locale, kind: "characters", id: String(id) })
          : "";
      // Preserve the authored separator without adding template whitespace.
      // prettier-ignore
      return href ? html`<a href=${href} lang=${part.lang}>${advText(part.text)}</a>` : html`<span lang=${part.lang}>${advText(part.text)}</span>`;
    });
    return { ...speaker, content };
  }
  private renderTranscriptEntry(entry: HaneokaTranscriptEntry, episode: JsonRecord, selected: boolean) {
    const command = entry.command;
    const speaker = this.transcriptSpeaker(command);
    const names = speaker.text;
    const resolved = resolveLocalizedText(command.text, this.locale);
    const text = resolved.text || (entry.kind === "voice" ? uiText(this.locale, "navigation.voice") : "");
    if (entry.kind === "image")
      return html`
        <figure class="story-transcript__scene" data-command-index=${entry.commandIndex}>
          <image-gallery
            natural
            lazy
            .images=${[
              {
                id: String(entry.commandIndex),
                source: entry.source!,
                label: uiText(
                  this.locale,
                  entry.mediaKind === "background" ? "story.labels.background" : "story.labels.illustration",
                ),
                candidates: this.localizedImages(entry.source!),
              },
            ]}
            .active=${String(entry.commandIndex)}
            .locale=${this.locale}
          ></image-gallery>
        </figure>
      `;
    if (entry.kind === "video")
      return html`
        <figure class="story-transcript__scene" data-command-index=${entry.commandIndex}>
          <video
            src=${entry.source!}
            controls
            preload="none"
            playsinline
            @play=${(event: Event) => {
              this.storyAudio?.pause();
              this.querySelectorAll<HTMLVideoElement>(".story-transcript video").forEach((video) => {
                if (video !== event.currentTarget) video.pause();
              });
              document.querySelector<HTMLElement & { pausePlayback?: () => void }>("audio-dock")?.pausePlayback?.();
            }}
          ></video>
        </figure>
      `;
    if (entry.kind === "location" || entry.kind === "conversation") {
      const mode = entry.kind === "conversation" && Array.isArray(command.params) ? Number(command.params[1]) : 0;
      const screen = mode === 1
        ? uiText(this.locale, "story.labels.incomingCall")
        : mode === 2
          ? uiText(this.locale, "story.labels.lockScreen")
          : "";
      const title = text || (entry.kind === "conversation" && /^advchat_/iu.test(names) ? "" : names);
      return html`
        <div class="story-transcript__chapter" data-command-index=${entry.commandIndex}>
          ${icon(entry.kind === "conversation" ? "chat" : "location_on", 20)}
          <h3 lang=${resolved.locale}>${advText([screen, title].filter(Boolean).join(separator(this.locale)) || uiText(this.locale, "story.labels.conversation"))}</h3>
        </div>
      `;
    }
    if (entry.kind === "choices")
      return html`
        <section class="story-transcript__choices" data-command-index=${entry.commandIndex}>
          <h3>${uiText(this.locale, "choices")}</h3>
          <ul>
            ${(command.choices as JsonRecord[]).map(
              (choice) => html`
                <li lang=${resolveLocalizedText(choice.text, this.locale).locale}>
                  ${advText(this.text(choice.text))}
                </li>
              `,
            )}
          </ul>
        </section>
      `;
    const isDialogueRow = ["dialogue", "message", "subtitle"].includes(entry.kind);
    if (isDialogueRow) {
      if (!text) return nothing;
      const actions = entry.voices.length
        ? html`
            <div class="story-transcript__voices">
              ${entry.voices.map((voice, index) => {
                const url = String(voice.playableUrl || voice.url || "");
                const playing = Boolean(
                  url && this.storyAudio?.src === new URL(url, location.href).href && !this.storyAudio.paused,
                );
                return url
                  ? html`
                      <button
                        class="icon-button dialogue-row__play"
                        type="button"
                        @click=${() => this.playStoryAudio(url)}
                        aria-pressed=${String(playing)}
                        aria-label=${`${uiText(this.locale, playing ? "common.actions.pause" : "story.labels.playVoice")}${names ? `${separator()}${names}` : ""}${entry.voices.length > 1 ? `${separator()}${index + 1}` : ""}`}
                      >
                        ${icon(playing ? "pause" : "play_arrow", 24)}
                      </button>
                    `
                  : nothing;
              })}
            </div>
          `
        : nothing;
      const selecting = this.excerptSelection?.episode === episode;
      const selectLabel = uiText(this.locale, "story.share.selectLine");
      return dialogueRow({
        key: selecting ? entry.id : undefined,
        className: `story-transcript__entry story-transcript__entry--${entry.kind}${selected ? " is-excerpt-selected" : ""}`,
        commandIndex: entry.commandIndex,
        avatar: this.transcriptAvatars(entry),
        speaker: names,
        speakerContent: speaker.content,
        speakerLanguage: speaker.lang,
        text: advText(text, entry.kind === "message" ? NATIVE_CHAT_FONT_SIZE : undefined),
        textLanguage: resolved.locale,
        action: selecting
          ? html`${actions}
              <button class="icon-button" type="button" aria-pressed=${selected} aria-label=${selectLabel}
                title=${selectLabel} @click=${() => this.selectExcerptLine(episode, entry.id)}>
                ${selected ? icon("check_circle", 20) : icon("add_circle", 20)}
              </button>`
          : actions,
        state: entry.voices.some((voice) => {
          const url = String(voice.playableUrl || voice.url || "");
          return url && this.storyAudio?.src === new URL(url, location.href).href && !this.storyAudio.paused;
        })
          ? "playing"
          : "idle",
      });
    }
    const media =
      entry.kind === "stamp"
        ? html`
            <div class="story-transcript__stamp">
              ${
                entry.source
                  ? html`
                      <img
                        src=${this.imageForLocale(entry.source)}
                        alt=${uiText(this.locale, "story.labels.stamp")}
                        loading="lazy"
                      />
                    `
                  : html`
                      ${icon("sentiment_satisfied", 24)}
                      <span>${uiText(this.locale, "story.labels.stamp")}</span>
                    `
              }
            </div>
          `
        : nothing;
    if (!text && entry.kind !== "stamp") return nothing;
    return html`
      <article
        class=${`story-transcript__entry story-transcript__entry--${entry.kind}`}
        data-command-index=${entry.commandIndex}
      >
        ${entry.kind === "stamp" ? this.transcriptAvatars(entry) : nothing}
        <div class="story-transcript__line">
          ${
            names
              ? html`
                  <strong class="story-transcript__speaker" lang=${speaker.lang} dir="auto">${speaker.content}</strong>
                `
              : nothing
          }
          ${
            text
              ? html`
                  <p class="story-transcript__text" lang=${resolved.locale} dir="auto">${advText(text)}</p>
                `
              : nothing
          }${media}
        </div>
      </article>
    `;
  }
}
customElements.define("story-workspace", StoryWorkspace);
