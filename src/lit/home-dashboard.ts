import { returnLink, rememberReturnLink } from "../lib/document-url";
import { sizedCandidates } from "../lib/image-rendition";
import { decodePageData, pageDataViewCurrent, readPageData, waitForPageData } from "../lib/page-data";
import { communityVisible } from "../lib/site-community";
import { SPOILER_CONTENT_EVENT } from "../lib/spoiler-content";
import { isContentListed, isContentVisible, isReleasedContent } from "../lib/content-release";
import { contentPreview } from "../lib/content-view";
import { needsEventSongRelease } from "../lib/event-song-release";
import { releasedCatalog } from "../lib/cross-server/releases";
import { readCommunityBootstrap } from "../lib/community-bootstrap";
import { communityStickerPreview } from "../lib/community-markup";
import { renderLazyEntityCommentActivity } from "./views/entity-comment-activity-lazy";
import "../styles/home-community-comments.css";
import { CommunityReactions } from "../lib/community-reaction";
import { navigateDetailPage } from "../lib/detail-navigation";
import {
  communityRecommendationItems,
  isEntityCommentRecommendation,
  entityCommentRecommendationHref,
} from "../lib/community-recommendations";
import { initializeI18nClient } from "../i18n/client";
import type { Catalog, MessageParams } from "@haneoka/i18n";
import { readCommunityViewer, type CommunityViewer } from "../lib/community-viewer";
import { resourceCollectionHref, entityHref } from "../lib/resource-route";
import { isPublicReleaseServer, readReleaseServer } from "../lib/release-server";
import { newerCatalogPins, pinnedCollection } from "../lib/gameplay-releases";
import { fetchCrossServerCatalogs } from "../lib/cross-server/fetch";
import { homeEventDisplay } from "../lib/home-event-display";
import { pinCrossCatalogValue } from "../lib/cross-server/presentation";
import { homeSeedCatalog, unpackHomeSeedCatalogs } from "../lib/cross-server/home-seed";
import { crossCatalogRows } from "../lib/cross-server/definitions";
import { announcementText } from "./shared/announcement";
import type { Announcement } from "../lib/announcements";
import type { Locale } from "../i18n/locales";
import {
  ARENA_PROJECTION,
  arenaBoundaries,
  arenaContains,
  arenaCurrentRule,
  arenaPeriods,
  arenaRuleMarkNames,
  compactArenaCatalog,
  type ArenaCatalog,
} from "../lib/arena";
import {
  arenaAttribute,
  arenaMission,
  arenaRuleText,
  type ArenaRuleContext,
  type ArenaRuleView,
} from "./shared/arena-rule";
import { clientText } from "../i18n/client";
import { japanDay, openSeasons } from "../lib/themes";
import { relativeRelease, relativeSpan, relativeTimeWindow, relativeTimestamp } from "../lib/relative-time";
import { setAppBarActions } from "../lib/app-bar";
// import { variants as githubVariants } from "@thesvg/icons/github";
// import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import { sonolusServerLink } from "../config/sonolus";
import { entityDisplayTitle, observeSongDisplay, songTitle } from "../lib/song-display";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { RequestScope } from "../lib/request-scope";
import {
  catalogUrl,
  fetchJson,
  formatList,
  localizedText,
  preferredLocale,
  recordValues,
  uiText,
  type JsonRecord,
} from "./shared/catalog";
import { tile } from "./ui/tile";
import { wavyProgress } from "./ui/wavy-progress";
import { catalogCharacterRelationship } from "./shared/catalog-relationships";
import { catalogServerMark } from "./shared/server-availability";
import {
  crossServerDisplayRow,
  crossServerDetail,
  type CrossCatalogDTO,
  type CrossCatalogIdentity,
  type CrossCatalogEntry,
  type CrossCatalogResource,
  type OfficialCatalogServer,
} from "../lib/cross-server/catalog";
import { eventArtwork } from "./ui/event-artwork";
import { liveMusicTypeMark, songTile } from "./shared/song-tile";
import { createPerformerRegistry, resolveSongPerformer, type PerformerRegistry } from "../lib/song-performer";
import { songPerformerAdornment } from "./shared/song-performer-adornment";
import { resolveRelationshipText } from "../lib/localized-text";
import { LazyImages, localeTaggedCandidates, localizedAssetUrl, retryImageCandidates, nextImageCandidate } from "./ui/lazy-images";
import {
  BIRTHDAY_UTC_OFFSET,
  BIRTHDAY_DAY_MS,
  birthdayDayStart,
  nextBirthdayAt,
  characterBirthdayOccurrence,
  birthdayCharacterChoices,
  birthdayPeriodMatches,
  birthdayRefreshAt,
  type BirthdayGachaPeriod,
} from "../lib/home-birthday";
import { formatDate } from "../lib/date-format";
import { cardRarityName } from "../lib/card-rarity";
import { backdropPress, isBackdropClick } from "./ui/modal";

import { separator } from "../lib/natural-text";
/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  spanDays: "common.time.spanDays",
  spanHours: "common.time.spanHours",
  spanMinutes: "common.time.spanMinutes",
  startsIn: "common.time.startsIn",
  endsIn: "common.time.endsIn",
  endedAgo: "common.time.endedAgo",
  releasedToday: "common.time.releasedToday",
  releasedAgo: "common.time.releasedAgo",
  releasesIn: "common.time.releasesIn",
  banners: "home.events.banners",
  noBanner: "home.events.noBanner",
  noEndDate: "home.events.noEndDate",
  noEvent: "home.events.noEvent",
  voicesRole: "media.voice.role",
  ongoing: "catalog.systems.common.ongoing",
  attribute: "catalog.fields.attribute",
  band: "catalog.fields.band",
  bands: "catalog.fields.bands",
  cards: "navigation.cards",
  character: "catalog.fields.character",
  characters: "navigation.characters",
  community: "navigation.community",
  empty: "common.states.empty",
  error: "common.states.error",
  eventStory: "story.labels.eventStory",
  events: "navigation.events",
  gacha: "navigation.gacha",
  live: "catalog.songs.fields.live",
  loading: "common.states.loading",
  moveDown: "common.actions.moveDown",
  moveUp: "common.actions.moveUp",
  next: "common.actions.next",
  previous: "common.actions.previous",
  server: "settings.labels.server",
  songs: "navigation.songs",
  stories: "navigation.stories",
  support: "navigation.support",
  title: "common.fields.title",
  unavailable: "common.states.unavailable",
};

type ModuleId = "songs" | "cards" | "birthdays" | "community" | "arena" | "fanInfo";
export interface HomeFanInfo {
  status: "ready" | "empty" | "unavailable";
  entries: Array<{
    title: string;
    href: string;
    summary?: string;
    image?: string;
    category?: string;
    publishedAt?: number;
    eventDate?: string;
    allDay?: boolean;
    eventStartAtMs?: number;
    eventStartLocal?: string;
    venue?: string;
  }>;
}
export interface HomeSeed {
  server: import("../lib/release-server").ReleaseServer;
  releaseId: string;
  documents: Record<string, JsonRecord>;
  announcements: Announcement[];
  arena?: { catalog: ArenaCatalog; marks: Record<string, string>; server: string };
  profiles: { characters: JsonRecord[]; cast: JsonRecord[] };
  fanInfo?: HomeFanInfo;
  crossServerCatalogs?: Partial<Record<CrossCatalogResource, CrossCatalogDTO>>;
  serverMarks?: Partial<
    Record<OfficialCatalogServer, { identity: CrossCatalogIdentity; marks: Record<string, string> }>
  >;
}
type Birthday = {
  key: string;
  color: string;
  href: string;
  image: string;
  kind: "character" | "cast";
  name: string;
  greetingName?: string;
  /** For cast birthdays: the characters this person voices. */
  voiceRoles: Array<{ name: unknown; href?: string; image: string }>;
  nextAt: number;
  retainedUntil: number;
  announced: boolean;
  external: boolean;
  characterId: number | null;
  bandName: string;
  bandIcon: string;
};
/** A rotating window (gacha banner, event, live) the game is showing right now. */
type Spotlight = {
  sourceServer: HomeSeed["server"];
  id: string;
  title: string;
  image: string;
  href: string;
  startAt: number;
  endAt: number;
  details: JsonRecord;
};
/** One slide of the home carousel: the game's own MasterHomeBanner rows. */
type Banner = {
  id: string;
  image: string;
  href: string;
  endAt: number;
};

const MODULES: ModuleId[] = ["birthdays", "arena", "cards", "songs", "community", "fanInfo"];
const PROFILE_LOCALES = ["ja", "en", "zh-TW", "zh-CN", "ko"];
const STORAGE_KEY = "haneoka:home-layout:v6";
/* MasterBand colours for the character-profile fallback (profiles use slugs, not ids). */
const PROFILE_BAND_SEED: Record<string, string> = {
  mygo: "var(--md-ref-band-1)",
  avemujica: "var(--md-ref-band-2)",
  yumemita: "var(--md-ref-band-3)",
  millsage: "var(--md-ref-band-4)",
  "ikka-dumb-rock": "var(--md-ref-band-5)",
};
/** Fixed in-repo avatars: the birthday list never depends on release assets. */
const CHARACTER_AVATAR = (id: unknown) => `/images/avatars/characters/${String(id || "")}.png`;
const CAST_AVATAR = (id: string) => `/images/avatars/cast/${id}.jpg?v=official-20261002`;
const icon = (name: string, size = 20) => html`
  <svg class="material-icon" width=${size} height=${size} aria-hidden="true">
    <use href=${`/icons.svg#${name}`}></use>
  </svg>
`;
const values = (value: unknown, key?: string): JsonRecord[] =>
  (key ? recordValues((value as JsonRecord | undefined)?.[key]) : recordValues(value)).filter(isReleasedContent);
const timestamp = (value: unknown) =>
  Array.isArray(value)
    ? Math.max(0, ...value.map(Number).filter((entry) => Number.isFinite(entry) && entry > 0))
    : Number(value) || 0;
const hideBrokenImage = (event: Event) => {
  const image = event.currentTarget as HTMLImageElement;
  image.hidden = true;
};
let homeActionSequence = 0;
// const githubMark = githubVariants.mono.replace(/^<svg[^>]*>|<\/svg>$/gu, "").replace(/<title>.*?<\/title>/u, "");

export class HomeDashboard extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    phase: { state: true },
    songs: { state: true },
    cards: { state: true },
    announcements: { state: true },
    arena: { state: true },
    announcementsPhase: { state: true },
    fanInfo: { state: true },
    characters: { state: true },
    banners: { state: true },
    events: { state: true },
    counts: { state: true },
    posts: { state: true },
    communityCommentError: { state: true },
    communityPhase: { state: true },
    order: { state: true },
    hiddenModules: { state: true },
    songLimit: { state: true },
    birthdaySelection: { state: true },
  };
  declare locale: string;
  declare server: HomeSeed["server"];
  declare phase: "loading" | "ready" | "error";
  declare songs: JsonRecord[];
  declare cards: JsonRecord[];
  declare announcements: Announcement[];
  declare arena: { catalog: ArenaCatalog; marks: Record<string, string>; server: string } | null;
  declare announcementsPhase: "loading" | "ready" | "error";
  declare fanInfo: HomeFanInfo;
  private birthdayGacha: JsonRecord[] = [];
  private birthdayGachaServer?: HomeSeed["server"];
  private birthdayStories: Record<string, JsonRecord[]> = {};
  private crossServerCatalogs: NonNullable<HomeSeed["crossServerCatalogs"]> = {};
  /** Per-source character and band rows, kept from each source's own document. */
  private sourceRelations: {
    characters: Record<string, Map<number, JsonRecord>>;
    bands: Record<string, Map<number, JsonRecord>>;
  } = { characters: {}, bands: {} };
  private seed?: HomeSeed;
  private catalogRequests = new RequestScope();
  private liveRequests = new RequestScope();
  private communityViewer?: CommunityViewer;
  declare characters: JsonRecord[];
  declare bands: JsonRecord[];
  private marks = new Map<string, string>();
  declare banners: Banner[];
  declare events: Spotlight[];
  declare counts: Record<string, number>;
  declare posts: JsonRecord[];
  declare communityCommentError: string;
  private communityReactions = new CommunityReactions();
  private communityLifetime = new AbortController();
  declare communityPhase: "loading" | "ready" | "error";
  declare order: ModuleId[];
  declare hiddenModules: Record<string, boolean>;
  declare slide: number;
  /** Candidate songs for the single row; available width chooses its visible prefix. */
  declare songLimit: number;
  declare private birthdaySelection: string;
  private readonly appBarOwner = `home-dashboard-${++homeActionSequence}`;
  private characterProfiles: JsonRecord[] = [];
  private castProfiles: JsonRecord[] = [];
  /** Song tiles defer their artwork as data-src; this promotes them. */
  private lazyImages = new LazyImages({ candidates: (source) => localeTaggedCandidates(source, this.locale) });
  private fitObserver?: ResizeObserver;
  private fitFrame = 0;
  private fitObserved = new Set<Element>();
  private slideTimer?: number;
  private clockTimer?: number;
  private contentAccessChanged = () => {
    this.crossServerCatalogs = {};
    void this.load();
  };
  /** False only for the invisible wrap jump between the clone and slide 0. */
  private slideAnimated = true;
  private localeListener = (event: Event) => {
    const locale = String((event as CustomEvent).detail || preferredLocale());
    const changed = locale !== this.locale;
    this.locale = locale;
    this.requestUpdate();
    this.syncAction();
    if (changed) void this.loadLivePanels();
  };
  constructor() {
    super();
    this.locale = "ja";
    this.server = "intl";
    this.phase = "loading";
    this.songs = [];
    this.cards = [];
    this.announcements = [];
    this.announcementsPhase = "loading";
    this.fanInfo = { status: "unavailable", entries: [] };
    this.characters = [];
    this.bands = [];
    this.banners = [];
    this.events = [];
    this.counts = {};
    this.posts = [];
    this.communityCommentError = "";
    this.communityPhase = "loading";
    this.order = [...MODULES];
    this.hiddenModules = {};
    this.slide = 1;
    this.songLimit = 24;
    this.birthdaySelection = "";
  }
  createRenderRoot() {
    return this;
  }
  private disposeSongDisplay?: () => void;
  connectedCallback() {
    if (waitForPageData(this, () => this.connectedCallback())) return;
    if (this.communityLifetime.signal.aborted) this.communityLifetime = new AbortController();
    if (pageDataViewCurrent(this) && !this.adoptPageData()) {
      const seed = this.querySelector<HTMLScriptElement>("script[data-home-seed]");
      if (seed) {
        try {
          this.prepareHome(decodePageData(JSON.parse(seed.textContent || "null")) as HomeSeed, this.locale);
        } catch {
          /* Keep the independent catalog fallback. */
        }
      }
    }
    super.connectedCallback();
    this.disposeSongDisplay = observeSongDisplay(() => this.requestUpdate());
    this.locale = preferredLocale(this.locale);
    this.restoreLayout();
    addEventListener("haneoka:locale-ready", this.localeListener);
    if (!this.seed || this.seed.server !== readReleaseServer()) {
      void this.load();
      void this.loadProfiles();
    } else void this.refreshCatalogs(this.seed).catch(() => undefined);
    window.addEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.addEventListener("haneoka:session-changed", this.onCommunityContextChange);
    window.addEventListener("haneoka:community-posts-changed", this.onCommunityContextChange);
    window.addEventListener("haneoka:community-forums-changed", this.onCommunityContextChange);
    void this.loadLivePanels();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) this.startAuto();
    queueMicrotask(() => this.mountAction());
    this.fitObserver = new ResizeObserver(() => this.queueFit());
    void document.fonts?.ready.then(() => this.queueFit());
  }
  adoptPageData(): boolean {
    const seed = readPageData<HomeSeed>(this);
    if (!seed) return false;
    this.prepareHome(seed, this.locale);
    this.requestUpdate();
    return true;
  }
  disconnectedCallback() {
    this.communityLifetime.abort();
    this.communityReactions.clear();
    window.removeEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.removeEventListener("haneoka:session-changed", this.onCommunityContextChange);
    window.removeEventListener("haneoka:community-posts-changed", this.onCommunityContextChange);
    window.removeEventListener("haneoka:community-forums-changed", this.onCommunityContextChange);
    this.disposeSongDisplay?.();
    if (this.slideTimer) window.clearInterval(this.slideTimer);
    if (this.clockTimer) window.clearTimeout(this.clockTimer);
    this.clockTimer = undefined;
    removeEventListener("haneoka:locale-ready", this.localeListener);
    this.lazyImages.disconnect();
    this.catalogRequests.cancel();
    this.liveRequests.cancel();
    this.fitObserver?.disconnect();
    this.fitObserved.clear();
    cancelAnimationFrame(this.fitFrame);
    this.fitFrame = 0;
    super.disconnectedCallback();
  }
  protected updated(changed: PropertyValues) {
    this.syncGreeting();
    if (
      this.birthdaySelection &&
      !birthdayCharacterChoices(this.birthdays().filter((item) => item.kind === "character")).some(
        (item) => this.birthdayChoiceKey(item) === this.birthdaySelection,
      )
    )
      this.birthdaySelection = "";
    this.scheduleBirthdayRefresh();
    if (changed.has("locale")) {
      this.syncAction();
      this.communityReactions.clear();
      this.communityMessages = undefined;
    }
    this.lazyImages.observe(this);
    this.syncCarousel();
    for (const element of this.fitObserved)
      if (!this.contains(element)) {
        this.fitObserver?.unobserve(element);
        this.fitObserved.delete(element);
      }
    for (const element of this.querySelectorAll(".home-card"))
      if (!this.fitObserved.has(element)) {
        this.fitObserved.add(element);
        this.fitObserver?.observe(element);
      }
    this.queueFit();
  }
  private scheduleBirthdayRefresh() {
    if (this.clockTimer) window.clearTimeout(this.clockTimer);
    if (!this.isConnected) return;
    const now = Date.now();
    const boundaries = [
      ...this.events.flatMap((event) => [event.startAt, event.endAt]),
      ...this.banners.map((banner) => banner.endAt),
    ]
      .map((at) => relativeTimestamp(at))
      .filter((at): at is number => at !== undefined && at > now);
    const refreshAt = boundaries.reduce(
      (next, at) => Math.min(next, at),
      birthdayRefreshAt(now, this.birthdayRecruitments()),
    );
    this.clockTimer = window.setTimeout(
      () => {
        this.clockTimer = undefined;
        if (document.visibilityState === "visible") this.requestUpdate();
      },
      Math.max(1, refreshAt - now),
    );
  }
  private queueFit() {
    if (!this.isConnected || this.fitFrame) return;
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = 0;
      this.fitContent();
    });
  }
  private fitContent() {
    for (const list of this.querySelectorAll<HTMLElement>("[data-home-fit]")) {
      list.dataset.fitReady = "";
      const style = getComputedStyle(list),
        gap = parseFloat(style.rowGap) || 0;
      const available =
        list.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
      let used = 0;
      let full = false;
      for (const [index, child] of [...list.children].entries()) {
        const item = child as HTMLElement;
        item.hidden = false;
        const needed = item.getBoundingClientRect().height + (index ? gap : 0);
        full ||= index > 0 && used + needed > available + 0.5;
        item.hidden = full;
        if (!item.hidden) used += needed;
      }
    }
    for (const list of this.querySelectorAll<HTMLElement>("[data-home-tiles], [data-home-avatars]")) {
      const style = getComputedStyle(list),
        gap = parseFloat(style.columnGap) || 0;
      const available = list.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const minimum = parseFloat(style.getPropertyValue("--home-item-min")) || 132;
      let count = Math.min(list.children.length, Math.max(2, Math.floor((available + gap) / (minimum + gap))));
      if (list.hasAttribute("data-home-avatars")) {
        let used = 0;
        count = 0;
        for (const child of list.children) {
          const item = child as HTMLElement;
          item.hidden = false;
          const needed = item.getBoundingClientRect().width + (count ? gap : 0);
          if (count && used + needed > available + 0.5) break;
          used += needed;
          count++;
        }
      }
      list.dataset.fitReady = "";
      list.style.setProperty("--home-item-count", String(count));
      [...list.children].forEach((child, index) => {
        (child as HTMLElement).hidden = index >= count;
      });
    }
  }
  protected override update(changed: PropertyValues) {
    if (this.hasAttribute("data-prerendered")) {
      this.removeAttribute("data-prerendered");
      this.replaceChildren();
    }
    super.update(changed);
  }
  prepareHome(seed: HomeSeed, locale: string) {
    this.songPerformers.clear();
    if (this.seed?.server !== seed.server || this.seed?.releaseId !== seed.releaseId) this.birthdaySelection = "";
    this.catalogRequests.cancel();
    this.liveRequests.cancel();
    this.locale = locale;
    this.seed = seed;
    this.server = seed.server;
    unpackHomeSeedCatalogs(seed.crossServerCatalogs || {});
    this.crossServerCatalogs = Object.fromEntries(
      Object.entries(seed.crossServerCatalogs || {}).filter(([resource, dto]) => homeSeedCatalog(seed, resource, dto)),
    );
    this.applyDocuments(seed.documents);
    this.announcements = seed.announcements;
    this.announcementsPhase = "ready";
    this.posts = communityRecommendationItems(seed.documents.posts || {});
    this.communityPhase = seed.documents.posts ? "ready" : "loading";
    this.arena = seed.arena ?? null;
    this.fanInfo = seed.fanInfo || { status: "unavailable", entries: [] };
    this.characterProfiles = seed.profiles.characters;
    this.castProfiles = seed.profiles.cast;
  }
  private sourceServer() {
    return this.seed?.server ?? this.server;
  }
  private rowServer(row: JsonRecord): HomeSeed["server"] {
    return (row.homeSourceServer as HomeSeed["server"] | undefined) || this.sourceServer();
  }
  private catalogRows(resource: "cards" | "support-cards" | "songs" | "events", fallback: unknown): JsonRecord[] {
    const catalog = this.crossServerCatalogs[resource];
    if (!catalog) {
      const rows = resource === "events" ? (fallback as JsonRecord | undefined)?.entries : fallback;
      return recordValues(rows).flatMap((row) => {
        if (!isContentListed(resource, row)) return [];
        return [isContentVisible(resource, row) ? row : contentPreview(row, resource)];
      });
    }
    return releasedCatalog(catalog, isContentListed).entries.map((entry) => {
      const variant = entry.perServer[entry.displayServer]!;
      const preview = variant.row.__contentPreview === true || !isContentVisible(resource, variant.row, variant.id);
      const row = resource === "events"
        ? { ...variant.row, ...entry.nameOverrides }
        : crossServerDisplayRow(entry);
      const listed = preview ? contentPreview(row, resource) : row;
      return {
        ...(resource === "events"
          ? (pinCrossCatalogValue(homeEventDisplay(listed), variant.identity) as JsonRecord)
          : listed),
        ...(preview ? { __contentPreview: true } : {}),
        homeCatalogEntry: entry,
        homeSourceServer: entry.displayServer,
      };
    });
  }
  private sameVariant(entry: CrossCatalogEntry, row: JsonRecord) {
    const server = this.rowServer(row) as OfficialCatalogServer;
    const source = (row.homeCatalogEntry as CrossCatalogEntry | undefined)?.perServer[server]?.identity;
    const target = entry.perServer[server]?.identity;
    return !source || (!!target && source.releaseId === target.releaseId && source.sourceId === target.sourceId);
  }
  private relationshipCharacter(id: number, row: JsonRecord) {
    const server = this.rowServer(row);
    const entry = this.crossServerCatalogs.characters?.entries.find(
      (entry) =>
        this.sameVariant(entry, row) &&
        Number(entry.perServer[server as OfficialCatalogServer]?.row.characterId) === id,
    );
    if (entry) return crossServerDetail(entry, server as OfficialCatalogServer).row;
    const source = this.sourceRelations.characters[server]?.get(id);
    if (source) return source;
    return (
      (server === this.sourceServer()
        ? this.characters.find((person) => Number(person.characterId) === id)
        : undefined) || values(row.characterDetails).find((person) => Number(person.characterId) === id)
    );
  }
  private relationshipBand(id: unknown, row: JsonRecord) {
    const server = this.rowServer(row);
    const entry = this.crossServerCatalogs.bands?.entries.find(
      (entry) =>
        this.sameVariant(entry, row) &&
        Number(entry.perServer[server as OfficialCatalogServer]?.row.bandId) === Number(id),
    );
    if (entry) return crossServerDetail(entry, server as OfficialCatalogServer).row;
    const source = this.sourceRelations.bands[server]?.get(Number(id));
    if (source) return source;
    return server === this.sourceServer() ? this.bands.find((band) => Number(band.bandId) === Number(id)) : undefined;
  }
  private readonly songPerformers = new Map<string, PerformerRegistry>();
  private songPerformer(row: JsonRecord) {
    const server = this.rowServer(row);
    const pin = (row.homeCatalogEntry as CrossCatalogEntry | undefined)?.perServer[server as OfficialCatalogServer]
      ?.identity;
    const key = JSON.stringify([server, pin?.releaseId ?? this.seed?.releaseId, pin?.sourceId]);
    let registry = this.songPerformers.get(key);
    if (!registry) {
      const ids = (resource: "bands" | "characters", field: string, fallback: JsonRecord[]) => [
        ...new Set([
          ...fallback.map((entry) => Number(entry[field])),
          ...(this.crossServerCatalogs[resource]?.entries ?? []).map((entry) =>
            Number(entry.perServer[server as OfficialCatalogServer]?.row[field]),
          ),
          ...(this.sourceRelations[resource][server]?.keys() ?? []),
        ]),
      ];
      registry = createPerformerRegistry({
        game: "our-notes",
        server,
        sourceId: pin?.sourceId,
        bands: ids("bands", "bandId", this.bands).flatMap((id) => this.relationshipBand(id, row) ?? []),
        characters: ids("characters", "characterId", this.characters).flatMap(
          (id) => this.relationshipCharacter(id, row) ?? [],
        ),
      });
      this.songPerformers.set(key, registry);
    }
    return resolveSongPerformer(row, registry);
  }
  private marksFor(row?: JsonRecord) {
    const server = row ? this.rowServer(row) : this.sourceServer();
    if (server === this.sourceServer()) return this.marks;
    const document = this.seed?.serverMarks?.[server as OfficialCatalogServer];
    const variant = (row?.homeCatalogEntry as CrossCatalogEntry | undefined)?.perServer[server as OfficialCatalogServer]
      ?.identity;
    if (
      !document ||
      !variant ||
      document.identity.server !== server ||
      document.identity.releaseId !== variant.releaseId ||
      document.identity.sourceId !== variant.sourceId
    )
      return new Map<string, string>();
    return new Map(
      Object.entries(document.marks).map(([logical, path]) => [
        logical,
        `/runtime/${server}/${path.replace(/^runtime\//u, "")}`,
      ]),
    );
  }
  private exclusiveMark(row: JsonRecord) {
    const entry = row.homeCatalogEntry as CrossCatalogEntry | undefined;
    return catalogServerMark(entry, this.locale) || null;
  }
  /** The live music-type emblem, from the same source as its catalogue row. */
  private attributeMark(musicType: unknown, row?: JsonRecord) {
    return liveMusicTypeMark(this.marksFor(row), musicType);
  }

  /* ---------- copy ---------- */
  private text(key: string, fallback: string) {
    return clientText(
      this.locale,
      uiLabelPaths[key] ?? key,
      clientText(this.locale, `home.dashboard.${key}`, fallback),
    );
  }
  private count(value: number) {
    return value.toLocaleString(this.locale);
  }

  private syncGreeting() {
    const title = this.closest(".app-shell")?.querySelector<HTMLElement>(".top-app-bar > h1");
    if (!title) return;
    const day = japanDay();
    const birthday = this.birthdays().find((character) => {
      if (character.kind !== "character" || !character.characterId) return false;
      const birthday = japanDay(new Date(character.nextAt));
      return birthday.month === day.month && birthday.day === day.day;
    });
    const season = openSeasons().at(-1);
    const key = birthday ? "birthday" : season?.key;
    const greeting = key
      ? clientText(this.locale, `home.dashboard.greetings.${key}`, undefined, {
          name: birthday?.greetingName ?? birthday?.name ?? "",
        })
      : this.text("overview", "haneoka");
    title.dataset.homeGreeting = String(!!key);
    title.lang = this.locale;
    if (title.textContent !== greeting) title.textContent = greeting;
  }

  /* ---------- top app bar action ---------- */
  private syncAction() {
    if (!this.isConnected) return;
    const label = this.text("customizeLayout", "Customize layout");
    const docs = this.text("documentation", "API documentation");
    setAppBarActions(
      this,
      this.appBarOwner,
      html`
        <a
          class="icon-button"
          href=${sonolusServerLink()}
          aria-label="Sonolus"
          title="Sonolus"
          target="_blank"
          rel="noopener noreferrer"
        >
          <img src="/images/sonolus-icon.png" width="24" height="24" alt="" />
        </a>
        <a
          class="icon-button"
          href=${`https://docs.haneoka.org/${this.locale === "zh-CN" || this.locale === "zh-TW" ? "zh-cn/" : ""}`}
          aria-label=${docs}
          title=${docs}
          target="_blank"
          rel="noopener noreferrer"
        >
          ${icon("description", 24)}
        </a>
        ${/* html`
        <a
          class="icon-button"
          href="https://github.com/haneoka-gakuen/haneoka"
          aria-label="GitHub"
          title="GitHub"
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg class="material-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            ${unsafeSVG(githubMark)}
          </svg>
        </a>
        ` */ nothing}
        <button
          class="icon-button"
          type="button"
          aria-label=${label}
          title=${label}
          @click=${() => this.querySelector<HTMLDialogElement>(".home-layout-dialog")?.showModal()}
        >
          ${icon("dashboard_customize", 24)}
        </button>
      `,
    );
  }
  private mountAction() {
    this.syncAction();
  }

  /* ---------- data ---------- */
  private applyDocuments(documents: Record<string, JsonRecord>, eventRows = this.catalogRows("events", documents.events)) {
    this.songPerformers.clear();
    const now = Date.now();
    const resources = (documents.summary?.resources || {}) as Record<string, JsonRecord>;
    this.counts = Object.fromEntries(Object.entries(resources).map(([key, entry]) => [key, Number(entry?.count) || 0]));
    this.songs = this.catalogRows("songs", documents.songs);
    this.characters = values(documents.characters);
    this.bands = values(documents.bands);
    this.cards = [
      ...this.catalogRows("cards", documents.cards).map((entry) => ({ ...entry, homeKind: "cards" })),
      ...this.catalogRows("support-cards", documents["support-cards"]).map((entry) => ({
        ...entry,
        homeKind: "support-cards",
      })),
    ];
    this.birthdayGacha = values(documents.gacha, "entries").filter((row) => isContentVisible("gacha", row));
    this.birthdayGachaServer = this.sourceServer();
    const birthdayStories = documents.stories?.birthdayStories;
    this.birthdayStories =
      birthdayStories && typeof birthdayStories === "object" && !Array.isArray(birthdayStories)
        ? Object.fromEntries(Object.entries(birthdayStories).map(([id, rows]) => [id, Array.isArray(rows) ? rows : []]))
        : {};
    this.marks.clear();
    for (const [logical, path] of Object.entries(documents["ui-marks"] || {}))
      if (typeof path === "string")
        this.marks.set(logical, `/runtime/${this.sourceServer()}/${path.replace(/^runtime\//u, "")}`);
    this.banners = this.carousel(documents["home-banners"], now);
    this.events = eventRows.map((entry) => this.spotlightOf(entry, "events"));
    this.indexSourceRelations();
    this.phase = "ready";
  }
  /**
   * The merged entries drop a restricted variant that duplicates a formal
   * source; each source's own document keeps every row that source names, so
   * its cards and songs keep their characters and bands.
   */
  private indexSourceRelations() {
    const relations: HomeDashboard["sourceRelations"] = { characters: {}, bands: {} };
    for (const resource of ["characters", "bands"] as const) {
      const catalog = this.crossServerCatalogs[resource];
      if (!catalog) continue;
      for (const [server, identity] of Object.entries(catalog.identities)) {
        const document = catalog.documents[server];
        if (!identity || document === undefined) continue;
        const rows = new Map<number, JsonRecord>();
        for (const [id, row] of Object.entries(crossCatalogRows(resource, document))) {
          const numeric = Number(id);
          if (Number.isSafeInteger(numeric) && numeric >= 0)
            rows.set(numeric, pinCrossCatalogValue(row, identity) as JsonRecord);
        }
        relations[resource][server] = rows;
      }
    }
    this.sourceRelations = relations;
  }
  private async refreshCatalogs(seed: HomeSeed) {
    const pins = await newerCatalogPins(seed.crossServerCatalogs?.cards?.identities ?? {});
    const own = pins?.[seed.server];
    if (!pins || !own || !this.isConnected || this.seed !== seed) return;
    const signal = this.catalogRequests.begin();
    const resources = ["cards", "support-cards", "songs", "events", "characters", "bands", "gacha"] as const;
    const [catalogs, banners, marks] = await Promise.all([
      fetchCrossServerCatalogs(resources, seed.server, this.locale, { signal, pins, servers: Object.keys(pins) }),
      pinnedCollection<JsonRecord>(own, "home-banners", signal),
      Promise.all(Object.values(pins).map(async identity =>
        [identity.server, { identity, marks: await pinnedCollection<Record<string, string>>(identity, "ui-marks", signal) }] as const)),
    ]);
    if (!this.isConnected || this.seed !== seed || !this.catalogRequests.current(signal) ||
        resources.some(resource => Object.values(pins).some(pin =>
          catalogs[resource]?.sourceAvailability[pin.server] !== "loaded" ||
          catalogs[resource]?.identities[pin.server]?.releaseId !== pin.releaseId))) return;
    const serverMarks = Object.fromEntries(marks);
    const documents: Record<string, JsonRecord> = { ...seed.documents, "home-banners": pinCrossCatalogValue(banners, own) as JsonRecord,
      "ui-marks": serverMarks[seed.server]!.marks };
    for (const resource of resources) {
      const rows = catalogs[resource]?.documents[seed.server];
      if (rows) documents[resource] = pinCrossCatalogValue(rows, own) as JsonRecord;
    }
    this.crossServerCatalogs = catalogs;
    this.seed = { ...seed, documents, serverMarks, releaseId: own.releaseId, crossServerCatalogs: catalogs };
    this.applyDocuments(documents);
    this.requestUpdate();
  }

  private async load() {
    const signal = this.catalogRequests.begin();
    const server = readReleaseServer();
    this.seed = undefined;
    this.crossServerCatalogs = {};
    this.server = server;
    this.birthdaySelection = "";
    this.birthdayGacha = [];
    this.birthdayGachaServer = undefined;
    this.phase = "loading";
    const keys = [
      "catalog/summary",
      "songs",
      "characters",
      "home-banners",
      "events",
      "bands",
      "ui-marks",
      "cards",
      "support-cards",
      "gacha",
      "stories",
    ];
    const results = await Promise.allSettled(
      keys.map((key) => fetchJson<JsonRecord>(catalogUrl(key, "", server), { signal })),
    );
    if (!this.isConnected || !this.catalogRequests.current(signal) || server !== readReleaseServer()) return;
    const documents = Object.fromEntries(
      results.flatMap((result, index) =>
        result.status === "fulfilled"
          ? [[keys[index] === "catalog/summary" ? "summary" : keys[index], result.value]]
          : [],
      ),
    );
    this.seed = undefined;
    if (Object.values(documents.songs || {}).some((row) => needsEventSongRelease(row as JsonRecord))) {
      const catalogs = await fetchCrossServerCatalogs(["songs"], server, this.locale, { signal }).catch(() => ({}));
      if (!this.isConnected || !this.catalogRequests.current(signal)) return;
      this.crossServerCatalogs = { ...this.crossServerCatalogs, ...catalogs };
    }
    let events = this.catalogRows("events", documents.events);
    const featured = this.featuredEvent(events.map((entry) => this.spotlightOf(entry, "events")))?.entry;
    if (featured && featured.details.effects === undefined) {
      const source = featured.sourceServer ?? server;
      const summary = await fetchJson<JsonRecord>(`${catalogUrl("events", featured.id, source)}?projection=home`, { signal })
        .catch(() => undefined);
      if (!this.isConnected || !this.catalogRequests.current(signal) || server !== readReleaseServer()) return;
      if (summary) events = events.map((row) => row === featured.details ? { ...row, ...summary } : row);
    }
    this.applyDocuments(documents, events);
    if (results.every((result) => result.status === "rejected")) this.phase = "error";
  }
  private async loadLivePanels() {
    const server = this.sourceServer();
    const locale = this.locale;
    const signal = this.liveRequests.begin();
    const currentPanel = () =>
      this.isConnected && this.liveRequests.current(signal) && server === this.sourceServer() && locale === this.locale;
    const newsWork = (async () => {
      if (this.arena?.server === server) return;
      const catalog = await fetchJson<ArenaCatalog>(
        `${catalogUrl("arena", "", server)}?projection=${ARENA_PROJECTION}`,
        { signal },
      );
      const marksUrl = new URL(catalogUrl("ui-marks", "", server), location.origin);
      marksUrl.searchParams.set("release", catalog.identity.releaseId);
      const marks = await fetchJson<Record<string, string>>(marksUrl.toString(), { signal });
      if (currentPanel())
        this.arena = { catalog: compactArenaCatalog(catalog), marks: arenaRuleMarkNames(marks), server };
    })().catch(() => undefined);
    try {
      if (!communityVisible()) return;
      const bootstrap = await readCommunityBootstrap<JsonRecord>(
        "/api/v1/community/posts?" +
          new URLSearchParams({ limit: "5", scope: "recommended", kind: "post", server, locale }),
        signal,
      );
      if (!currentPanel()) return;
      const viewer = bootstrap.viewer;
      if (this.communityViewer && this.communityViewer.realm !== viewer.realm) this.posts = [];
      this.communityViewer = viewer;
      const posts = bootstrap.data;
      const current = await readCommunityViewer(signal);
      if (!currentPanel()) return;
      if (current.realm !== viewer.realm) {
        this.posts = [];
        this.communityViewer = current;
        this.communityPhase = "error";
        return;
      }
      this.posts = Array.isArray(posts.posts) ? (posts.posts as JsonRecord[]) : [];
      this.communityPhase = "ready";
    } catch (error) {
      if (!currentPanel()) return;
      this.posts = [];
      this.communityPhase = "error";
    } finally {
      await newsWork;
    }
  }
  private readonly onCommunityContextChange = () => {
    this.liveRequests.cancel();
    this.communityReactions.clear();
    this.communityCommentError = "";
    this.posts = [];
    this.communityViewer = undefined;
    this.communityPhase = "loading";
    void this.loadLivePanels();
  };
  private spotlightOf(entry: JsonRecord, resource: string): Spotlight {
    return {
      sourceServer: this.rowServer(entry),
      id: String(entry.id || ""),
      title: localizedText(entry.title, this.locale) || "—",
      image: String(entry.image || ""),
      href: resource ? `/catalog/${resource}?entry=${String(entry.id || "")}` : "",
      startAt: timestamp(entry.startAt),
      endAt: timestamp(entry.endAt),
      details: entry,
    };
  }
  /** Where a banner leads, by its MasterHomeBanner display type, as a canonical page address. */
  private bannerHref(entry: JsonRecord): string {
    const server = this.sourceServer();
    if (!isPublicReleaseServer(server)) return "";
    const locale = this.locale as Locale;
    const content = String(entry.contentId || "");
    const type = Number(entry.displayType);
    const entity = (kind: Parameters<typeof entityHref>[0]["kind"], id: string) =>
      id ? entityHref({ server, locale, kind, id }) : "";
    if (type === 1) return entity("events", content);
    if (type === 2) return entity("gacha", content);
    if (type === 3) return entity("exchange", content);
    if (type === 4) return entity("shop", content);
    if (type === 11)
      return entity("exchange", /Exchange\/Banner\/Banner_(\d+)/u.exec(String(entry.image || ""))?.[1] ?? "");
    if (type === 16) return `/${server}/${locale}/arena/`;
    if (type === 24) return `/${server}/${locale}/missions/`;
    if (type === 25) return entity("passes", content ? `season-${content}` : "");
    return "";
  }
  /** Active home banners in the game's own display order. */
  private carousel(value: unknown, now: number): Banner[] {
    return values(value, "entries")
      .map<Banner>((entry) => ({
        id: String(entry.id || ""),
        image: String(entry.image || ""),
        href: this.bannerHref(entry),
        endAt: timestamp(entry.endAt),
      }))
      .filter((entry) => entry.image && (!entry.endAt || entry.endAt >= now))
      .sort((a, b) => Number(a.id) - Number(b.id))
      .sort((a, b) => a.endAt - b.endAt);
  }
  /** The carousel is a belt with a clone at each end: track position 1..n are the
   banners, 0 is a copy of the last and n+1 a copy of the first. Stepping onto a
   copy animates as usual; when the move ends the belt jumps, unanimated, to the
   real slide underneath, so it runs on forever in both directions. */
  private startAuto() {
    this.stopAuto();
    this.slideTimer = window.setInterval(() => {
      const bounds = this.querySelector(".home-carousel")?.getBoundingClientRect();
      if (!document.hidden && bounds && bounds.bottom > 0 && bounds.top < innerHeight && this.banners.length > 1)
        this.step(1);
    }, 6000);
  }
  private stopAuto() {
    if (this.slideTimer) window.clearInterval(this.slideTimer);
    this.slideTimer = undefined;
  }
  private step(delta: number) {
    const total = this.banners.length;
    if (total < 2) return;
    // A step during the jump-back frame starts from the settled real slide.
    const position = Math.min(Math.max(this.slide, 0), total + 1);
    this.slideAnimated = true;
    this.slide = Math.min(Math.max(position + delta, 0), total + 1);
    this.syncCarousel();
  }
  /** At the end of a move onto a clone, land on the real slide it copies. */
  private settleCarousel() {
    const total = this.banners.length;
    if (this.slide !== 0 && this.slide !== total + 1) return;
    this.slideAnimated = false;
    this.slide = this.slide === 0 ? total : 1;
    this.syncCarousel();
    this.querySelector(".home-carousel__track")?.getBoundingClientRect();
  }
  private syncCarousel() {
    const total = this.banners.length;
    const position = total > 1 ? Math.min(Math.max(this.slide, 0), total + 1) : 0;
    const track = this.querySelector<HTMLElement>(".home-carousel__track");
    if (!track) return;
    track.classList.toggle("home-carousel__track--snap", !this.slideAnimated);
    track.style.transition = this.slideAnimated ? "" : "none";
    track.style.transform = `translateX(${-100 * position}%)`;
    const selected = total > 1 ? (position - 1 + total) % total : 0;
    this.querySelectorAll(".home-carousel__dots button").forEach((button, index) =>
      button.setAttribute("aria-selected", String(index === selected)),
    );
    track.querySelectorAll<HTMLImageElement>(".home-carousel__slide > img").forEach((image, index) => {
      image.loading = index === position ? "eager" : "lazy";
    });
  }
  private swipeFrom?: number;
  private async loadProfiles() {
    const [characters, cast] = await Promise.all([import("../data/characterProfiles"), import("../data/castProfiles")]);
    if (!this.isConnected) return;
    this.characterProfiles = characters.characterProfiles as unknown as JsonRecord[];
    this.castProfiles = cast.castProfiles as unknown as JsonRecord[];
    this.requestUpdate();
  }

  /* ---------- layout preferences ---------- */
  private restoreLayout() {
    try {
      const current = localStorage.getItem(STORAGE_KEY);
      const state = JSON.parse(
        current ||
          localStorage.getItem("haneoka:home-layout:v5") ||
          localStorage.getItem("haneoka:home-layout:v4") ||
          "null",
      );
      // The announcements module became the Arena module; keep its place and visibility.
      if (Array.isArray(state?.order)) state.order = state.order.map((id: string) => (id === "news" ? "arena" : id));
      if (state?.hidden && typeof state.hidden === "object" && "news" in state.hidden) {
        state.hidden.arena = state.hidden.news;
        delete state.hidden.news;
      }
      if (
        Array.isArray(state?.order) &&
        new Set(state.order).size === state.order.length &&
        state.order.every((id: string) => (MODULES as string[]).includes(id)) &&
        MODULES.filter((id) => id !== "fanInfo").every((id) => state.order.includes(id))
      ) {
        this.order = [...state.order, ...MODULES.filter((id) => !state.order.includes(id))];
      }
      if (state?.hidden && typeof state.hidden === "object" && !Array.isArray(state.hidden))
        this.hiddenModules = state.hidden;
      if (!current) this.order = this.informationOrder(this.order);
    } catch {
      // Storage unavailable; defaults stay in effect.
    }
  }
  private persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ order: this.order, hidden: this.hiddenModules }));
    } catch {
      // Layout changes last for this visit only.
    }
  }
  private informationOrder(order: ModuleId[]): ModuleId[] {
    const rest: ModuleId[] = order.filter((id) => id !== "community" && id !== "fanInfo");
    const position = Math.max(rest.indexOf("cards"), rest.indexOf("songs")) + 1;
    rest.splice(position, 0, "community", "fanInfo");
    return rest;
  }
  private move(id: ModuleId, delta: number) {
    if (!this.canMove(id, delta)) return;
    const order = [...this.order],
      from = order.indexOf(id),
      to = order.indexOf(this.layoutOrder()[this.layoutOrder().indexOf(id) + delta]!);
    [order[from], order[to]] = [order[to]!, order[from]!];
    this.order = order;
    this.persist();
  }
  private layoutOrder() {
    return this.order.filter((id) => id !== "community" || communityVisible());
  }
  private canMove(id: ModuleId, delta: number) {
    const order = this.layoutOrder(),
      from = order.indexOf(id),
      to = from + delta;
    return from >= 0 && to >= 0 && to < order.length;
  }
  private toggle(id: ModuleId) {
    this.hiddenModules = { ...this.hiddenModules, [id]: !this.hiddenModules[id] };
    this.persist();
  }
  private reset() {
    this.order = [...MODULES];
    this.hiddenModules = {};
    this.persist();
  }

  /* ---------- derived ---------- */
  private formatDate(value: number | string, timeZone?: string) {
    return formatDate(this.locale, value, { timeZone }) || "—";
  }
  private songTitle(song: JsonRecord) {
    return songTitle(song, this.locale).text;
  }
  /** "2天13小时"-style spans, from milliseconds. */
  private spanText(ms: number) {
    return relativeSpan(this.locale, ms);
  }
  /** The event card names its moment relatively — "ends in …", "starts in
   *  …", "ended … ago" — never as a full date range. */
  private eventPhrase(startAt: number, endAt: number, options?: { now?: number; compact?: boolean }) {
    return relativeTimeWindow(this.locale, startAt, endAt, { ...options, ongoing: this.text("ongoing", "Ongoing") });
  }
  private countdown(at: number, ending: boolean) {
    return relativeTimeWindow(this.locale, ending ? undefined : at, ending ? at : undefined);
  }
  /** Days since/until a release, e.g. "3 天前上线"; a release inside the
   *  next day counts down in hours and minutes. */
  private releaseLabel(at: number) {
    return relativeRelease(this.locale, at);
  }
  /** Prefer an ongoing event, then the next event, then the latest ended event. */
  private featuredEvent(events = this.events): { entry: Spotlight; resource: string; ending: boolean } | null {
    const now = Date.now();
    const ongoing = events
      .filter((entry) => entry.startAt <= now && entry.endAt && entry.endAt >= now)
      .sort((a, b) => a.endAt - b.endAt)[0];
    if (ongoing) return { entry: ongoing, resource: "events", ending: true };
    const upcoming = events.filter((entry) => entry.startAt > now).sort((a, b) => a.startAt - b.startAt)[0];
    if (upcoming) return { entry: upcoming, resource: "events", ending: false };
    const ended = events
      .filter((entry) => entry.endAt > 0 && entry.endAt < now)
      .sort(
        (a, b) => b.endAt - a.endAt || b.startAt - a.startAt || b.id.localeCompare(a.id, "en", { numeric: true }),
      )[0];
    return ended ? { entry: ended, resource: "events", ending: false } : null;
  }
  private characterFor(slug: string, names: readonly string[]) {
    const normalized = names.map((name) => name.replace(/[\s・]/g, "").normalize("NFKC"));
    return this.characters.find(
      (character) =>
        character.slug === slug ||
        (Array.isArray(character.characterName) &&
          character.characterName.some((name) =>
            normalized.includes(
              String(name)
                .replace(/[\s・]/g, "")
                .normalize("NFKC"),
            ),
          )),
    );
  }
  private birthdays(): Birthday[] {
    const now = Date.now(),
      periods = this.birthdayRecruitments();
    const index = Math.max(0, PROFILE_LOCALES.indexOf(this.locale));
    const characters = this.characterProfiles.flatMap<Birthday>((profile) => {
      const birthdays = profile.birthday as string[] | undefined,
        names = profile.name as string[] | undefined;
      const match = birthdays?.[0]?.match(/^(\d{1,2})月(\d{1,2})日$/);
      if (!match || !names) return [];
      const catalog =
        this.characterFor(String(profile.slug || ""), names) ||
        [...(this.sourceRelations.characters[this.sourceServer()]?.values() || [])].find(
          (row) => Array.isArray(row.characterName) && row.characterName.some((name) => names.includes(String(name))),
        );
      if (!isContentVisible("characters", catalog || {})) return [];
      const band = this.bands.find((entry) => Number(entry.bandId) === Number(catalog?.bandId));
      return [
        {
          color: String(catalog?.colorCode || PROFILE_BAND_SEED[String(profile.band)] || "var(--md-sys-color-primary)"),
          ...characterBirthdayOccurrence(
            Number(match[1]),
            Number(match[2]),
            catalog ? Number(catalog.characterId) : null,
            periods,
            this.sourceServer(),
            now,
          ),
          external: !catalog,
          href: catalog
            ? entityHref({
                server: this.sourceServer(),
                locale: this.locale as Locale,
                kind: "characters",
                id: String(catalog.characterId),
              })
            : "#",
          image: catalog
            ? String(catalog.faceImage || catalog.thumbnailImage || CHARACTER_AVATAR(catalog.characterId))
            : "",
          kind: "character",
          key: `character:${String(profile.id || profile.slug)}`,
          name: names[index] || names[0],
          greetingName: localizedText(catalog?.nickname, this.locale) || names[index] || names[0],
          voiceRoles: [],
          characterId: catalog ? Number(catalog.characterId) : null,
          bandName: localizedText(band?.bandName || profile.bandName, this.locale),
          bandIcon: String(band?.icon || ""),
        },
      ];
    });
    const cast = this.castProfiles.flatMap<Birthday>((person) => {
      const birthday = (person.birthday as JsonRecord | undefined)?.value as JsonRecord | undefined;
      if (!birthday) return [];
      const slugs = person.characterSlugs as string[] | undefined,
        personNames = person.name as string[] | undefined;
      const profiles = this.characterProfiles.filter((entry) => slugs?.includes(String(entry.id)));
      const voiceRoles = profiles.map((profile) => {
        const character = this.characterFor(String(profile.slug || ""), (profile.name as string[]) || []);
        return {
          name: profile.name,
          image: String(
            character?.faceImage ||
              character?.thumbnailImage ||
              (character ? CHARACTER_AVATAR(character.characterId) : ""),
          ),
          href: character
            ? entityHref({
                server: this.sourceServer(),
                locale: this.locale as Locale,
                kind: "characters",
                id: String(character.characterId),
              })
            : undefined,
        };
      });
      const catalog = profiles
        .map((profile) => this.characterFor(String(profile.slug || ""), (profile.name as string[]) || []))
        .find(Boolean);
      return [
        {
          color: String(
            catalog?.colorCode ||
              (profiles[0] ? PROFILE_BAND_SEED[String(profiles[0].band)] : "") ||
              "var(--md-sys-color-tertiary)",
          ),
          nextAt: nextBirthdayAt(Number(birthday.month), Number(birthday.day), now),
          retainedUntil: nextBirthdayAt(Number(birthday.month), Number(birthday.day), now) + BIRTHDAY_DAY_MS,
          announced: false,
          external: !catalog,
          href: catalog
            ? entityHref({
                server: this.sourceServer(),
                locale: this.locale as Locale,
                kind: "characters",
                id: String(catalog.characterId),
              })
            : "#",
          image: CAST_AVATAR(String(person.id || "")),
          kind: "cast",
          key: `cast:${String(person.id)}`,
          characterId: null,
          bandName: "",
          bandIcon: "",
          name: personNames?.[index] || personNames?.[0] || "—",
          voiceRoles,
        },
      ];
    });
    return [...characters, ...cast]
      .filter((item) => Number.isFinite(item.nextAt))
      .sort(
        (a, b) =>
          a.nextAt - b.nextAt || Number(a.kind === "cast") - Number(b.kind === "cast") || a.key.localeCompare(b.key),
      );
  }

  /* ---------- render: spotlight (banners + event) ---------- */
  private renderSpotlight() {
    const banners = this.banners;
    const looping = banners.length > 1;
    const track = looping ? [banners.at(-1)!, ...banners, banners[0]!] : banners;
    const position = looping ? Math.min(Math.max(this.slide, 0), banners.length + 1) : 0;
    const slide = looping ? (position - 1 + banners.length) % banners.length : 0;
    const slideBody = (banner: Banner, index: number) => {
      const countdown = banner.endAt ? this.countdown(banner.endAt, true) : nothing;
      const candidates = sizedCandidates(localeTaggedCandidates(banner.image, this.locale), 960);
      const body = html`
        <img
          src=${candidates[0] || banner.image}
          alt=""
          loading=${index === position ? "eager" : "lazy"}
          decoding="async"
          @error=${(event: Event) => retryImageCandidates(event, candidates)}
        />
        <span class="home-carousel__copy">
          ${
            countdown
              ? html`
                  <small>${countdown}</small>
                `
              : nothing
          }
        </span>
      `;
      return banner.href
        ? html`
            <a class="home-carousel__slide" href=${banner.href} aria-label=${this.text("banners", "Banner")}>${body}</a>
          `
        : html`
            <div class="home-carousel__slide">${body}</div>
          `;
    };
    return html`
      <section class="home-spotlight" aria-label=${this.text("banners", "Banners")}>
        <div
          class="home-carousel"
          role="group"
          aria-roledescription="carousel"
          aria-label=${this.text("banners", "Current banners")}
          @pointerenter=${() => this.stopAuto()}
          @pointerleave=${() => !matchMedia("(prefers-reduced-motion: reduce)").matches && this.startAuto()}
        >
          ${
            track.length
              ? html`
                  <div
                    class="home-carousel__track${this.slideAnimated ? "" : " home-carousel__track--snap"}"
                    style=${`transform: translateX(${-100 * position}%)`}
                    @transitionend=${(event: TransitionEvent) => {
                      if (event.target === event.currentTarget) this.settleCarousel();
                    }}
                    @pointerdown=${(event: PointerEvent) => {
                      this.swipeFrom = event.clientX;
                    }}
                    @pointerup=${(event: PointerEvent) => {
                      const from = this.swipeFrom;
                      if (from !== undefined && Math.abs(event.clientX - from) > 40)
                        this.step(event.clientX < from ? 1 : -1);
                    }}
                    @pointercancel=${() => {
                      this.swipeFrom = undefined;
                    }}
                    @click=${(event: MouseEvent) => {
                      // A swipe is not a tap on the banner link.
                      const from = this.swipeFrom;
                      this.swipeFrom = undefined;
                      if (from !== undefined && Math.abs(event.clientX - from) > 40) event.preventDefault();
                    }}
                  >
                    ${track.map((banner, index) => slideBody(banner, index))}
                  </div>
                  ${
                    banners.length > 1
                      ? html`
                          <div class="home-carousel__dots" role="tablist">
                            ${banners.map(
                              (_banner, index) => html`
                                <button
                                  role="tab"
                                  type="button"
                                  aria-selected=${String(index === slide)}
                                  aria-label=${`${this.text("banners", "Banner")} ${index + 1}`}
                                  @click=${() => {
                                    if ((this.slide - 1 + banners.length) % banners.length === index) return;
                                    this.slideAnimated = true;
                                    this.slide =
                                      index === 0 && this.slide === banners.length ? banners.length + 1 : index + 1;
                                    this.syncCarousel();
                                  }}
                                ></button>
                              `,
                            )}
                          </div>
                          <button
                            class="icon-button home-carousel__nav home-carousel__nav--prev"
                            type="button"
                            aria-label=${this.text("previous", "Previous")}
                            @click=${() => this.step(-1)}
                          >
                            ${icon("chevron_left", 22)}
                          </button>
                          <button
                            class="icon-button home-carousel__nav home-carousel__nav--next"
                            type="button"
                            aria-label=${this.text("next", "Next")}
                            @click=${() => this.step(1)}
                          >
                            ${icon("chevron_right", 22)}
                          </button>
                        `
                      : nothing
                  }
                `
              : html`
                  <div class="home-carousel__empty" role="status">
                    <span>${icon("redeem", 28)}</span>
                    <p>
                      ${
                        this.phase === "loading"
                          ? this.text("loading", "Loading…")
                          : this.text("noBanner", "No banner is currently listed.")
                      }
                    </p>
                  </div>
                `
          }
        </div>
        ${this.renderEvents()}
      </section>
    `;
  }

  private renderEvents() {
    const featured = this.featuredEvent();
    const event = featured?.entry;
    const eventServer = event?.sourceServer ?? this.sourceServer();
    // A restricted edition has no page of its own; its spotlight stays unlinked.
    const eventPage = isPublicReleaseServer(eventServer) ? eventServer : undefined;
    const eventHref =
      event && eventPage
        ? entityHref({ server: eventPage, locale: this.locale as Locale, kind: "events", id: event.id })
        : "";
    const trackerHref = eventPage ? `/${eventPage}/${this.locale}/events/tracker/` : "";
    const storyHref =
      eventPage && event
        ? event.details.__contentPreview !== true && event.details.homeStoryId
          ? entityHref({
              server: eventPage,
              locale: this.locale as Locale,
              kind: "stories",
              id: String(event.details.homeStoryId),
            })
          : resourceCollectionHref("/catalog/stories/event", eventPage, this.locale as Locale)
        : "";
    const mark = event ? this.exclusiveMark(event.details) : null;
    const markImage = mark
      ? html`
          <img
            class="catalog-server-availability"
            src=${mark.image}
            alt=${mark.label}
            title=${mark.label}
            width="18"
            height="18"
          />
        `
      : nothing;
    const title = event ? localizedText(event.details.title, this.locale) || event.title : "";
    const artwork = event
      ? eventArtwork(String(event.details.backgroundImage || ""), String(event.details.logo || ""), title, false, this.locale, event.image)
      : nothing;
    const now = Date.now();
    const countdown = event ? this.eventPhrase(event.startAt, event.endAt, { now }) : "";
    const countdownBadge =
      event && countdown
        ? html`
            <span
              class="home-event__countdown tabular"
              role="timer"
              aria-live="off"
              aria-label=${countdown}
              title=${countdown}
            >
              ${this.eventPhrase(event.startAt, event.endAt, { now, compact: true })}
            </span>
          `
        : nothing;
    const targets = event
      ? values(event.details.effects).flatMap((effect) =>
          Object.values((effect.targets || {}) as Record<string, JsonRecord>),
        )
      : [];
    const unique = [
      ...new Map(
        targets
          .filter((target) => target && typeof target === "object")
          .map((target) => [
            String(target.homeTargetKind || target.kind) +
              String(
                target.resourceId ||
                  target.bandId ||
                  target.characterId ||
                  target.cardType ||
                  localizedText(target.name, this.locale),
              ),
            target,
          ]),
      ).values(),
    ];
    const bonusTargets = unique
      .filter((target) => target.homeTargetKind === "band" || target.homeTargetKind === "attribute")
      .map((target) => {
        const band = event
          ? this.relationshipBand(target.bandId, event.details)
          : this.bands.find((entry) => Number(entry.bandId) === Number(target.bandId));
        const source = String(
          (target.homeTargetKind === "band"
            ? band?.icon || target.icon
            : target.image ||
              this.marksFor(event?.details).get(
                (
                  {
                    1: "CardType-Red.png",
                    2: "CardType-Blue.png",
                    3: "CardType-Green.png",
                    4: "CardType-Yellow.png",
                    5: "CardType-Purple.png",
                  } as Record<number, string>
                )[Number(target.cardType)] || "",
              )) || "",
        );
        const name = localizedText(target.name || band?.bandName, this.locale);
        const image = source
          ? html`
              <img src=${source} width="24" height="24" alt="" loading="lazy" />
            `
          : nothing;
        return html`
          <span class="home-event__target" data-target=${target.homeTargetKind} aria-label=${name} title=${name}>
            ${image}
            <span>${name}</span>
          </span>
        `;
      });
    // A restricted edition's characters are deduplicated out of the merged
    // entries when a formal source also names them; that source's document keeps them.
    const sourceCharacters = eventPage
      ? (this.crossServerCatalogs.characters?.entries.flatMap((entry) => {
          const variant = entry.perServer[eventServer as OfficialCatalogServer];
          return variant ? [variant.row] : [];
        }) ?? this.characters)
      : [...(this.sourceRelations.characters[eventServer]?.values() ?? [])];
    const characterRows = sourceCharacters.filter((character) =>
      unique.some(
        (target) =>
          (target.homeTargetKind === "band" && Number(target.bandId) === Number(character.bandId)) ||
          (target.homeTargetKind === "character" &&
            Number(target.characterId || target.resourceId) === Number(character.characterId)),
      ),
    );
    const stackedCharacters = characterRows.length > 5;
    const bonusCharacters = characterRows.map((character) => {
      const name = localizedText(character.characterName, this.locale);
      const content = html`
        <img
          src=${String(character.faceImage || character.thumbnailImage || CHARACTER_AVATAR(character.characterId))}
          width="32"
          height="32"
          alt=""
          loading="lazy"
        />
        ${
            stackedCharacters
              ? nothing
              : html`
                  <span>${name}</span>
                `
          }
      `;
      return eventPage
        ? html`
            <a
              class=${stackedCharacters ? nothing : "home-event__character"}
              aria-label=${name}
              title=${name}
              href=${entityHref({ server: eventPage, locale: this.locale as Locale, kind: "characters", id: String(character.characterId) })}
            >
              ${content}
            </a>
          `
        : html`
            <span class=${stackedCharacters ? nothing : "home-event__character"} aria-label=${name} title=${name}>
              ${content}
            </span>
          `;
    });
    const bonusContents = html`
      <div class=${"home-event__targets" + (bonusTargets.length > 2 ? " home-event__targets--many" : "")}>
        ${bonusTargets}
      </div>
      <div
        class=${"home-event__characters" + (stackedCharacters ? " avatar-stack home-event__characters--many" : "")}
        style=${stackedCharacters ? "--avatar-stack-count:" + characterRows.length : nothing}
      >
        ${bonusCharacters}
      </div>
    `;
    return html`
      <section class="home-card home-event" aria-labelledby="home-event-title">
        <h2 id="home-event-title" class="sr-only">${uiText(this.locale, "navigation.events")}</h2>
        ${
          event
            ? html`
                <div class="home-event__card">
                  ${
                    eventHref
                      ? html`
                          <a
                            class="home-event__media media-loading"
                            href=${eventHref}
                            aria-label=${`${title}${separator()}${countdown}`}
                          >
                            ${artwork}
                            ${countdownBadge}
                          </a>
                        `
                      : html`
                          <span class="home-event__media media-loading">
                            ${artwork}
                            ${countdownBadge}
                          </span>
                        `
                  }
                  <div class="home-event__body">
                    <header class="home-event__heading">
                      <h3>
                        ${
                          eventHref
                            ? html`
                                <a href=${eventHref}>${title}${markImage}</a>
                              `
                            : html`
                                <span>${title}${markImage}</span>
                              `
                        }
                      </h3>
                      <p class="home-event__range">
                        ${event.startAt
                          ? html`<time datetime=${new Date(event.startAt).toISOString()}>${this.formatDate(event.startAt)}</time>`
                          : nothing}
                        ${event.startAt && event.endAt ? "–" : nothing}
                        ${event.endAt
                          ? html`<time datetime=${new Date(event.endAt).toISOString()}>${this.formatDate(event.endAt)}</time>`
                          : nothing}
                      </p>
                      ${
                        event.endAt > event.startAt
                          ? html`
                              <div class="home-event__progress">
                                ${wavyProgress({
                                  value: (now - event.startAt) / (event.endAt - event.startAt),
                                  thickness: 4,
                                  amplitude: 3,
                                  wavelength: 28,
                                  label: countdown,
                                })}
                              </div>
                            `
                          : nothing
                      }
                    </header>
                    <div class="home-event__bonuses">${bonusContents}</div>
                    ${
                      eventHref
                        ? html`
                            <nav
                              class="button-group home-event__links"
                              aria-label=${uiText(this.locale, "navigation.events")}
                            >
                              <a
                                class="button button--tonal home-event__action"
                                href=${eventHref}
                                aria-label=${this.text("viewDetails", "View details")}
                                title=${this.text("viewDetails", "View details")}
                              >
                                ${icon("event_note", 20)}
                                <span>${this.text("viewDetails", "View details")}</span>
                              </a>
                              <a
                                class="button button--tonal home-event__action"
                                href=${trackerHref}
                                aria-label=${this.text("eventTracker", "Event tracker")}
                                title=${this.text("eventTracker", "Event tracker")}
                              >
                                ${icon("monitoring", 20)}
                                <span>${this.text("eventTracker", "Event tracker")}</span>
                              </a>
                              ${
                                storyHref
                                  ? html`
                                      <a
                                        class="button button--tonal home-event__action"
                                        href=${storyHref}
                                        aria-label=${this.text("eventStory", "Event story")}
                                        title=${this.text("eventStory", "Event story")}
                                      >
                                        ${icon("auto_stories", 20)}
                                        <span>${this.text("eventStory", "Event story")}</span>
                                      </a>
                                    `
                                  : nothing
                              }
                            </nav>
                          `
                        : nothing
                    }
                  </div>
                </div>
              `
            : html`
                <div class="home-event__empty" role="status">
                  ${icon("event", 28)}
                  <p>
                    ${this.phase === "loading" ? this.text("loading", "Loading…") : this.text("noEvent", "No event is currently listed.")}
                  </p>
                </div>
              `
        }
      </section>
    `;
  }
  private renderCards() {
    const cards = [...this.cards]
      .sort(
        (a, b) =>
          timestamp(b.releasedAt) - timestamp(a.releasedAt) ||
          Number(b.homeKind === "support-cards") - Number(a.homeKind === "support-cards") ||
          Number(b.cardId || b.supportCardId) - Number(a.cardId || a.supportCardId),
      )
      .slice(0, 12);
    return html`
      <section class="home-card home-cards" aria-labelledby="home-cards-title">
        ${this.moduleHeader(
          icon("style"),
          this.text("latestCards", "Latest cards"),
          "home-cards-title",
          html`
            <div class="home-card__actions">
              ${["member-cards", "support-cards"].map(
                (kind) => html`
                  <a
                    class="button button--text"
                    href=${resourceCollectionHref(`/catalog/${kind}`, this.sourceServer(), this.locale as Locale)}
                  >
                    ${uiText(this.locale, kind === "member-cards" ? "navigation.memberCards" : "navigation.supportCards")}
                  </a>
                `,
              )}
            </div>
          `,
          ".home-cards__grid",
        )}
        <div class="collection collection--rail home-cards__grid">
          ${
            cards.length
              ? cards.map((card) => {
                  const kind = card.homeKind === "cards" ? "member-cards" : "support-cards";
                  const id = String(card.cardId || card.supportCardId);
                  const ids = [
                    ...new Set(
                      (Array.isArray(card.characterIds) ? card.characterIds : [card.characterId])
                        .map(Number)
                        .filter(Boolean),
                    ),
                  ];
                  const related = catalogCharacterRelationship(ids, this.locale, (id) =>
                    this.relationshipCharacter(id, card),
                  );
                  const names = related.label;
                  const title =
                    localizedText(card.prefix, this.locale) ||
                    localizedText(card.cardName, this.locale) ||
                    names ||
                    "—";
                  const attribute =
                    this.marksFor(card).get(
                      (
                        {
                          1: "CardType-Red.png",
                          2: "CardType-Blue.png",
                          3: "CardType-Green.png",
                          4: "CardType-Yellow.png",
                          5: "CardType-Purple.png",
                        } as Record<number, string>
                      )[Number(card.cardType)] || "",
                    ) || "";
                  const rarityName = cardRarityName(card.rarity);
                  const rarity = this.marksFor(card).get(`RarityIconCenter_${rarityName}.png`) || "";
                  const images = (card.images || {}) as JsonRecord;
                  const releasedAt = timestamp(card.releasedAt);
                  const cardServer = this.rowServer(card);
                  // A restricted edition has no page of its own; its card stays a picture here.
                  const cardHref = isPublicReleaseServer(cardServer)
                    ? entityHref({ server: cardServer, locale: this.locale as Locale, kind, id })
                    : undefined;
                  return tile({
                    title,
                    subtitle: related.content,
                    label: [
                      title,
                      names,
                      uiText(
                        this.locale,
                        kind === "member-cards" ? "navigation.memberCards" : "navigation.supportCards",
                      ),
                      rarityName,
                      this.releaseLabel(releasedAt),
                    ]
                      .filter(Boolean)
                      .join(separator()),
                    kind: kind === "member-cards" ? "member" : "support",
                    fit: "contain",
                    adornment: related.adornment,
                    serverMark: this.exclusiveMark(card) ?? undefined,
                    image: String(images.thumbnail || card.thumbnail || card.image || ""),
                    href: cardHref,
                    static: !cardHref,
                    aspectRatio: 1,
                    marks: [
                      attribute ? { at: "start", image: attribute, label: this.text("attribute", "Attribute") } : null,
                      rarity ? { at: "end", image: rarity, label: rarityName } : null,
                      releasedAt
                        ? {
                            at: "bottom-start",
                            text: this.releaseLabel(releasedAt),
                            label: this.releaseLabel(releasedAt),
                          }
                        : null,
                    ],
                  });
                })
              : Array.from(
                  { length: 8 },
                  () => html`
                    <div class="home-tile-placeholder" aria-hidden="true"></div>
                  `,
                )
          }
        </div>
      </section>
    `;
  }

  /* ---------- render: modules ---------- */
  private moduleHeader(leading: unknown, title: string, id: string, aside: unknown = nothing, rail?: string) {
    return html`
      <header class="home-card__header">
        <h2 id=${id}>
          ${leading}
          <span>${title}</span>
        </h2>
        ${aside} ${rail ? this.railButtons(rail) : nothing}
      </header>
    `;
  }
  /**
   * A horizontal rail is a carousel: on pointer devices (no swipe) it gets
   * a previous/next pair that pages it by most of its width, and each button
   * disables at its end so the rail's extent is visible before scrolling.
   */
  private railButtons(selector: string) {
    const page = (direction: -1 | 1) => {
      const rail = this.querySelector<HTMLElement>(selector);
      if (!rail) return;
      rail.scrollBy({ left: direction * Math.max(160, rail.clientWidth * 0.8), behavior: "smooth" });
    };
    return html`
      <span class="home-card__rail-buttons">
        <button
          class="icon-button"
          type="button"
          aria-label=${uiText(this.locale, "common.actions.previous")}
          title=${uiText(this.locale, "common.actions.previous")}
          @click=${() => page(-1)}
        >
          ${icon("chevron_left", 24)}
        </button>
        <button
          class="icon-button"
          type="button"
          aria-label=${uiText(this.locale, "common.actions.next")}
          title=${uiText(this.locale, "common.actions.next")}
          @click=${() => page(1)}
        >
          ${icon("chevron_right", 24)}
        </button>
      </span>
    `;
  }
  /** Latest songs, in the same grid the catalogue uses — difficulty gives way to recency. */
  private renderSongs() {
    const songs = this.songs
      .map((song) => ({ song, time: timestamp(song.publishedAt) }))
      // Release date first; same-day releases fall back to ID, both newest first.
      .sort((a, b) => b.time - a.time || Number(b.song.musicId) - Number(a.song.musicId))
      .slice(0, this.songLimit);
    const actions = [
      { route: "/catalog/song-rankings", label: clientText(this.locale, "navigation.songRankings", "Song Rankings"), mark: icon("leaderboard", 20) },
      { route: "/catalog/chart-previews", label: clientText(this.locale, "navigation.chartPreviews", "Chart Previews"), mark: icon("music_note", 20) },
    ];
    const all = this.text("viewAll", "View all");
    const server = this.sourceServer();
    return html`
      <section class="home-card home-songs" aria-labelledby="home-songs-title">
        ${this.moduleHeader(
          icon("library_music"),
          this.text("latestSongs", "Songs"),
          "home-songs-title",
          html`
            <div class="home-card__actions">
              ${actions.map(({ route, label, mark }) => html`
                <a class="button button--text" href=${resourceCollectionHref(route, server, this.locale as Locale)}
                  aria-label=${label} title=${label}>${mark}<span>${label}</span></a>
              `)}
              <a class="button button--text" href=${resourceCollectionHref("/catalog/songs", server, this.locale as Locale)}
                aria-label=${all} title=${all}>${icon("grid_view", 20)}<span>${all}</span></a>
            </div>
          `,
          ".home-songs__grid",
        )}
        ${
          songs.length
            ? html`
                <div class="collection collection--rail collection--song home-songs__grid">
                  ${songs.map(({ song }) => {
                    // The catalogue's own song tile, built by the same shared
                    // code — identical anatomy; only the date mark is added.
                    const release = this.releaseLabel(timestamp(song.publishedAt));
                    const songServer = this.rowServer(song);
                    // A restricted edition has no page of its own; its song stays a picture here.
                    const songHref = isPublicReleaseServer(songServer)
                      ? entityHref({
                          server: songServer,
                          locale: this.locale as Locale,
                          kind: "songs",
                          id: String(song.musicId || song.id),
                        })
                      : "";
                    const options = songTile(
                      song,
                      {
                        locale: this.locale,
                        title: (entry) => ({
                          text: this.songTitle(entry),
                          locale: songTitle(entry, this.locale).locale,
                        }),
                        image: (entry) => String(entry.jacketUrl || entry.jacketThumbUrl || ""),
                        artist: (entry) => resolveRelationshipText(this.songPerformer(entry).names, this.locale).text,
                        bandIcon: (entry) => String(this.relationshipBand(entry.bandId, entry)?.icon || ""),
                        performerAdornment: (entry) =>
                          songPerformerAdornment(this.songPerformer(entry), (source) =>
                            localizedAssetUrl(source, this.locale),
                          ),
                        imageForLocale: (source) => localizedAssetUrl(source, this.locale),
                        attributeMark: (entry) => this.attributeMark(entry.musicType, entry),
                        attributeLabel: () => String(song.musicType || ""),
                      },
                      songHref,
                      [release ? { at: "bottom-start" as const, text: release } : null],
                    );
                    return tile({
                      ...options,
                      label: [options.label, release].filter(Boolean).join(separator()),
                      serverMark: this.exclusiveMark(song) ?? undefined,
                      static: !songHref,
                    });
                  })}
                </div>
              `
            : html`
                <div class="collection collection--rail home-songs__grid">
                  ${Array.from(
                    { length: 8 },
                    () => html`
                      <div class="home-tile-placeholder" aria-hidden="true"></div>
                    `,
                  )}
                </div>
              `
        }
      </section>
    `;
  }
  private birthdayCountdown(item: Birthday) {
    const today = birthdayDayStart();
    if (item.nextAt < today) {
      const recruitment = this.birthdayRecruitment(item);
      return recruitment && recruitment.start > Date.now()
        ? this.text("upcoming", "Upcoming")
        : this.text("ongoing", "Ongoing");
    }
    const days = Math.round((item.nextAt - today) / 86400000);
    return days === 0
      ? this.text("birthdayGreeting", "Happy birthday")
      : this.text(days === 1 ? "daysAwayOne" : "daysAway", "{count} days").replace("{count}", this.count(days));
  }
  private birthdayShortCountdown(item: Birthday) {
    if (item.nextAt < birthdayDayStart()) return this.spanText(item.retainedUntil - Date.now());
    const days = Math.round((item.nextAt - birthdayDayStart()) / 86400000);
    return days === 0
      ? this.text("birthdayGreeting", "Happy birthday")
      : this.text("spanDays", "{count}d").replace("{count}", this.count(days));
  }
  private birthdayRecruitments(): Array<BirthdayGachaPeriod & { gacha: JsonRecord; artwork: string }> {
    if (this.birthdayGachaServer !== this.sourceServer()) return [];
    return this.birthdayGacha.flatMap((gacha) => {
      const server = String(gacha.sourceServer || this.sourceServer());
      if (server !== this.sourceServer()) return [];
      return values(gacha.featured).flatMap((prize) => {
        if (Number(prize.resourceType) !== 2 || prize.pickup === false) return [];
        const card =
          this.cards.find(
            (entry) =>
              entry.homeKind === "cards" &&
              this.rowServer(entry) === server &&
              Number(entry.cardId) === Number(prize.resourceId),
          ) || (this.seed?.documents.cards?.[String(prize.resourceId)] as JsonRecord | undefined);
        if (Number(prize.rarity ?? card?.rarity) !== 20) return [];
        const characterId = Number(prize.characterId ?? card?.characterId);
        if (!Number.isSafeInteger(characterId) || characterId <= 0) return [];
        const cardYear = Number(prize.cardYear ?? card?.cardYear);
        const images = card?.images as JsonRecord | undefined;
        return [
          {
            server,
            characterId,
            ...(Number.isSafeInteger(cardYear) && cardYear > 0 ? { cardYear } : {}),
            cardReleasedAt: timestamp(card?.releasedAt),
            start: timestamp(gacha.startAt),
            end: timestamp(gacha.endAt),
            gacha,
            artwork: String(
              (prize.cardImages as JsonRecord | undefined)?.full ||
                prize.cardImage ||
                images?.full ||
                images?.thumbnail ||
                "",
            ),
          },
        ];
      });
    });
  }
  private birthdayRecruitment(item: Birthday) {
    if (!item.characterId) return undefined;
    const now = Date.now();
    const candidates = this.birthdayRecruitments().filter(
      (period) =>
        period.characterId === item.characterId && birthdayPeriodMatches(period, item.nextAt, this.sourceServer()),
    );
    const state = (row: (typeof candidates)[number]) =>
      row.start > now ? 1 : row.end <= 0 ? 3 : row.end <= now ? 2 : 0;
    return candidates.sort(
      (a, b) => state(a) - state(b) || Math.abs(a.start - item.nextAt) - Math.abs(b.start - item.nextAt),
    )[0];
  }
  private birthdayChoiceKey(item: Birthday) {
    return `${this.sourceServer()}:${item.key}:${item.nextAt}`;
  }
  private birthdayCard(item: Birthday) {
    if (!item.characterId) return undefined;
    return this.cards
      .filter(
        (card) =>
          card.homeKind === "cards" &&
          this.rowServer(card) === this.sourceServer() &&
          Number(card.characterId) === item.characterId &&
          Number(card.rarity) === 20 &&
          timestamp(card.releasedAt) > 0 &&
          Math.abs(timestamp(card.releasedAt) - item.nextAt) <= 45 * 86400000,
      )
      .sort(
        (a, b) => Math.abs(timestamp(a.releasedAt) - item.nextAt) - Math.abs(timestamp(b.releasedAt) - item.nextAt),
      )[0];
  }
  private birthdayStory(item: Birthday) {
    if (!item.characterId) return undefined;
    const date = new Date(item.nextAt + BIRTHDAY_UTC_OFFSET);
    return (this.birthdayStories[String(item.characterId)] || [])
      .filter((story) => {
        const birthday = story.birthday as JsonRecord | undefined;
        return (
          story.sourceServer === this.sourceServer() &&
          Number(story.characterId) === item.characterId &&
          Number(birthday?.characterId) === item.characterId &&
          Number(birthday?.month) === date.getUTCMonth() + 1 &&
          Number(birthday?.day) === date.getUTCDate() &&
          Boolean(story.storyKey || story.storyId)
        );
      })
      .sort((a, b) => timestamp(b.publishedAt) - timestamp(a.publishedAt))[0];
  }
  private renderBirthdays() {
    const items = this.birthdays();
    const choices = birthdayCharacterChoices(items.filter((item) => item.kind === "character"));
    const featured = choices.find((item) => this.birthdayChoiceKey(item) === this.birthdaySelection) || choices[0];
    const nextFeatured =
      featured && choices.length > 1 ? choices[(choices.indexOf(featured) + 1) % choices.length] : undefined;
    const recruitment = featured ? this.birthdayRecruitment(featured) : undefined;
    const recruitmentStatus = recruitment
      ? this.text(
          recruitment.start > Date.now()
            ? "upcoming"
            : recruitment.end && recruitment.end <= Date.now()
              ? "ended"
              : "ongoing",
          "",
        )
      : "";
    const recruitmentTime = recruitment ? this.eventPhrase(recruitment.start, recruitment.end) : "";
    const recruitmentLabel = [recruitmentStatus, recruitmentTime !== recruitmentStatus ? recruitmentTime : ""]
      .filter(Boolean)
      .join(separator());
    const story = featured ? this.birthdayStory(featured) : undefined;
    const card = featured ? this.birthdayCard(featured) : undefined;
    const sourceCard = card ? (this.seed?.documents.cards?.[String(card.cardId)] as JsonRecord | undefined) : undefined;
    const cardImages = {
      ...((sourceCard?.images as JsonRecord | undefined) || {}),
      ...((card?.images as JsonRecord | undefined) || {}),
    };
    const cardArt = String(cardImages?.full || cardImages?.thumbnail || "");
    const art = String(recruitment?.gacha.image || recruitment?.artwork || cardArt || featured?.image || "");
    const artHref = recruitment
      ? entityHref({
          server: this.sourceServer(),
          locale: this.locale as Locale,
          kind: "gacha",
          id: String(recruitment.gacha.id),
        })
      : card && cardArt
        ? entityHref({
            server: this.sourceServer(),
            locale: this.locale as Locale,
            kind: "member-cards",
            id: String(card.cardId),
          })
        : featured?.characterId
          ? featured.href
          : "";
    const artLabel = recruitment
      ? localizedText(recruitment.gacha.title, this.locale)
      : card && cardArt
        ? localizedText(card.prefix || card.cardName, this.locale)
        : featured?.name || "";
    const artCandidates = sizedCandidates(localeTaggedCandidates(art, this.locale), 640);
    const artContent = art
      ? html`
          <img
            src=${artCandidates[0]}
            alt=""
            decoding="async"
            @error=${(event: Event) => {
              const image = event.currentTarget as HTMLImageElement;
              image.dataset.candidates = JSON.stringify(artCandidates);
              image.dataset.candidateIndex = String(
                artCandidates.findIndex((source) => new URL(source, document.baseURI).href === image.src),
              );
              nextImageCandidate(event);
            }}
          />
        `
      : html`
          ${icon("cake", 40)}
        `;
    const avatars = featured
      ? html`
          <ul class="home-birthday-avatars" data-home-avatars>
            ${items
              .filter((item) => item.key !== featured.key)
              .slice(0, 12)
              .map((item) => {
                const role = item.voiceRoles.find((entry) => entry.href);
                const href = item.kind === "cast" ? role?.href : item.characterId ? item.href : undefined;
                const label = [
                  item.name,
                  this.text(item.kind, item.kind),
                  item.kind === "cast"
                    ? formatList(
                        item.voiceRoles.map((value) => localizedText(value.name, this.locale)),
                        this.locale,
                      )
                    : "",
                  this.formatDate(item.nextAt, "Asia/Tokyo"),
                  this.birthdayCountdown(item),
                ]
                  .filter(Boolean)
                  .join(separator());
                const content = html`
                  <span class="home-birthday-portrait" style=${`--member:${item.color}`}>
                    ${
                      item.image
                        ? html`
                            <img
                              class="home-birthday-portrait__main"
                              src=${item.image}
                              alt=""
                              loading="lazy"
                              @error=${hideBrokenImage}
                            />
                          `
                        : Array.from(item.name)[0]
                    }
                    ${
                      item.kind === "cast" && role?.image
                        ? html`
                            <img
                              class="home-birthday-portrait__role"
                              src=${role.image}
                              alt=""
                              loading="lazy"
                              @error=${hideBrokenImage}
                            />
                          `
                        : nothing
                    }
                  </span>
                  <span class="home-birthday-avatar-days tabular">${this.birthdayShortCountdown(item)}</span>
                `;
                return html`
                  <li>
                    ${
                      href
                        ? html`
                            <a href=${href} aria-label=${label} title=${label}>${content}</a>
                          `
                        : html`
                            <span aria-label=${label} title=${label}>${content}</span>
                          `
                    }
                  </li>
                `;
              })}
          </ul>
        `
      : nothing;
    return html`
      <section
        class="home-card home-info home-birthdays"
        data-recruitment=${!!recruitment}
        aria-labelledby="home-birthdays-title"
      >
        <h2 class="home-birthday-eyebrow" id="home-birthdays-title">
          ${icon("cake", 16)}${this.text("birthdaysTitle", "Birthday countdown")}
        </h2>
        ${
          featured
            ? html`
                <div class="home-birthday-feature">
                  ${
                    artHref
                      ? html`
                          <a
                            class=${`home-birthday-art${recruitment || cardArt ? "" : " home-birthday-art--portrait"}`}
                            href=${artHref}
                            aria-label=${artLabel}
                          >
                            ${artContent}
                          </a>
                        `
                      : html`
                          <div class="home-birthday-art home-birthday-art--portrait">${artContent}</div>
                        `
                  }
                  <div class="home-birthday-copy">
                    ${
                      featured.characterId
                        ? html`
                            <a class="home-birthday-name" href=${featured.href}>
                              ${
                                featured.image
                                  ? html`
                                      <img
                                        src=${featured.image}
                                        width="32"
                                        height="32"
                                        alt=""
                                        decoding="async"
                                        @error=${hideBrokenImage}
                                      />
                                    `
                                  : nothing
                              }
                              <span>${featured.name}</span>
                            </a>
                          `
                        : html`
                            <strong class="home-birthday-name">
                              ${
                                featured.image
                                  ? html`
                                      <img
                                        src=${featured.image}
                                        width="32"
                                        height="32"
                                        alt=""
                                        decoding="async"
                                        @error=${hideBrokenImage}
                                      />
                                    `
                                  : nothing
                              }
                              <span>${featured.name}</span>
                            </strong>
                          `
                    }
                    <span class="home-birthday-due">
                      <b class="tabular" aria-label=${this.birthdayCountdown(featured)}>
                        ${
                          choices.length > 1 && featured.nextAt > birthdayDayStart()
                            ? this.birthdayShortCountdown(featured)
                            : this.birthdayCountdown(featured)
                        }
                      </b>
                    </span>
                  </div>
                </div>
                ${
                  recruitment
                    ? html`
                        <span class="home-birthday-recruitment">${recruitmentLabel}</span>
                      `
                    : nothing
                }
                <div class="home-birthday-bottom">
                  ${avatars}
                  <nav class="home-birthday-actions" aria-label=${this.text("birthdaysTitle", "Birthday countdown")}>
                    <a
                      class="icon-button"
                      href=${resourceCollectionHref("/calendar", this.sourceServer(), this.locale as Locale)}
                      aria-label=${clientText(this.locale, "tools.calendar.title", "Calendar")}
                      title=${clientText(this.locale, "tools.calendar.title", "Calendar")}
                    >
                      ${icon("event", 20)}
                    </a>
                    ${
                      nextFeatured
                        ? html`
                            <button
                              class="icon-button"
                              type="button"
                              aria-label=${`${clientText(this.locale, "common.actions.next", "Next")}: ${nextFeatured.name}`}
                              title=${nextFeatured.name}
                              @click=${() => {
                          this.birthdaySelection = this.birthdayChoiceKey(nextFeatured);
                        }}
                            >
                              ${icon("chevron_right", 20)}
                            </button>
                          `
                        : nothing
                    }
                    ${
                      story
                        ? html`
                            <a
                              class="icon-button"
                              href=${entityHref({ server: this.sourceServer(), locale: this.locale as Locale, kind: "stories", id: String(story.storyKey || story.storyId) })}
                              aria-label=${clientText(this.locale, "story.labels.birthdayStory", uiText(this.locale, "navigation.story"))}
                              title=${clientText(this.locale, "story.labels.birthdayStory", uiText(this.locale, "navigation.story"))}
                            >
                              ${icon("auto_stories", 20)}
                            </a>
                          `
                        : nothing
                    }
                  </nav>
                </div>
              `
            : html`
                <div class="state state--inline" role="status">${this.text("loading", "Loading…")}</div>
              `
        }
      </section>
    `;
  }
  private renderCommunity() {
    return html`
      <section
        class=${`home-card home-info home-community${this.posts.slice(0, 2).some(isEntityCommentRecommendation) ? " home-community--comments" : ""}`}
        aria-labelledby="home-community-title"
      >
        ${this.moduleHeader(
          icon("forum"),
          this.text("communityTitle", "Trending community"),
          "home-community-title",
          html`
            <a
              class="icon-button"
              href="/community/feeds"
              aria-label=${this.text("openCommunity", "Open community")}
              title=${this.text("openCommunity", "Open community")}
            >
              ${icon("arrow_forward", 20)}
            </a>
          `,
        )}
        ${
          this.communityCommentError
            ? html`
                <div class="inline-message error" role="alert">${this.communityCommentError}</div>
              `
            : nothing
        }
        ${
          this.posts.length
            ? html`
                <ol class="community-hot-list home-info__body" data-home-fit role="list">
                  ${this.posts.slice(0, this.posts.some(isEntityCommentRecommendation) ? 2 : 8).map((post, index) =>
                    isEntityCommentRecommendation(post)
                      ? html`
                          <li>${this.renderRecommendedComment(post)}</li>
                        `
                      : html`
                          <li class=${index === 0 ? "home-community-lead" : ""}>
                            <a class="list-item list-item--interactive" href=${`/community/posts/${post.id}`}>
                              <span class="list-item__marker tabular" aria-hidden="true">${index + 1}</span>
                              <span class="list-item__body">
                                <span class="list-item__headline">${String(post.title || post.excerpt || "—")}</span>
                                ${
                              index === 0 && post.excerpt && post.excerpt !== post.title
                                ? html`
                                    <span class="home-community-excerpt">${String(post.excerpt)}</span>
                                  `
                                : nothing
                            }
                                <span class="list-item__supporting">
                                  ${String(post.authorName || "")}${post.createdAt ? `${separator()}${this.formatDate(String(post.lastEditedAt || post.createdAt))}` : ""}
                                </span>
                              </span>
                              <span class="list-item__meta community-hot-list__score tabular">
                                ${icon("favorite", 16)}${Number(post.likeCount || 0)}
                                ${icon("chat_bubble", 16)}${Number(post.commentCount || 0)}
                              </span>
                            </a>
                          </li>
                        `,
                  )}
                </ol>
              `
            : html`
                <div class="state state--inline" role="status">
                  <span class="state__icon">${icon("forum", 28)}</span>
                  <p class="state__body">
                    ${this.communityPhase === "loading" ? this.text("loading", "Loading…") : this.communityPhase === "error" ? this.text("sourceUnavailable", "Unavailable") : this.text("communityEmpty", "There are no public community posts yet.")}
                  </p>
                </div>
              `
        }
      </section>
    `;
  }
  /** The current Arena season: every league's live stage attribute and sections, and when they change. */
  /** One rule on one line: attribute, section icons where the words do not fit, then the words. */
  private renderArenaRule(context: ArenaRuleContext, rule: ArenaRuleView, next: boolean) {
    const words = arenaRuleText(this.locale, rule);
    return html`
      <span
        class=${`home-arena__rule${next ? " home-arena__rule--next" : ""}`}
        title=${next ? `${clientText(this.locale, "catalog.arena.nextRotation", "Next rotation")}: ${words}` : words}
      >
        ${next ? icon("arrow_forward", 12) : nothing} ${arenaAttribute(context, rule.musicType, next ? 16 : 18)}
        <span class="home-arena__rule-icons">
          ${[...new Set(rule.missions)].map((mission) => arenaMission(context, mission, 16))}
        </span>
        <span class="home-arena__rule-words">${words}</span>
      </span>
    `;
  }
  private renderArena() {
    const server = this.sourceServer();
    const link = isPublicReleaseServer(server) ? `/${server}/${this.locale}/arena/` : "";
    const arena = this.arena;
    const now = Date.now();
    const seasons = Object.values(arena?.catalog.entries || {})
      .filter((season) => isContentListed("arena", season, season.id))
      .sort((a, b) => a.startAt - b.startAt);
    const season =
      seasons.find((entry) => arenaContains(entry, now)) ||
      seasons.find((entry) => entry.startAt > now) ||
      seasons.at(-1);
    const context =
      arena && season
        ? { locale: this.locale, server: arena.server, catalog: arena.catalog, marks: arena.marks }
        : null;
    const span = (until: number) => {
      const minutes = Math.max(0, Math.round((until - now) / 60000));
      const days = Math.floor(minutes / 1440),
        hours = Math.floor((minutes % 1440) / 60);
      return days
        ? clientText(this.locale, "catalog.arena.remainingDays", "{days}d {hours}h", { days, hours })
        : clientText(this.locale, "catalog.arena.remainingHours", "{hours}h {minutes}m", {
            hours,
            minutes: minutes % 60,
          });
    };
    const live = season ? arenaContains(season, now) : false;
    const nextChange = season
      ? arenaBoundaries(season)
          .filter((at) => at > now)
          .sort((a, b) => a - b)[0]
      : undefined;
    const rotation = live && season ? arenaPeriods(season).find((period) => period.startAt > now) : undefined;
    return html`
      <section class="home-card home-info home-arena" aria-labelledby="home-arena-title">
        ${this.moduleHeader(
          icon("emoji_events"),
          clientText(this.locale, "catalog.arena.title", "Arena"),
          "home-arena-title",
          link
            ? html`
                <a
                  class="icon-button"
                  href=${link}
                  aria-label=${this.text("viewAll", "View all")}
                  title=${this.text("viewAll", "View all")}
                >
                  ${icon("arrow_forward", 20)}
                </a>
              `
            : nothing,
        )}
        ${
          season && context
            ? html`
                <div class="home-arena__season md-label-large">
                  <strong>${localizedText(season.title, this.locale)}</strong>
                  <span class="home-arena__status${live ? " is-live" : ""}">
                    ${clientText(this.locale, live ? "catalog.arena.status.current" : "catalog.arena.status.upcoming", live ? "Live" : "Upcoming")}
                  </span>
                  <span class="home-arena__times md-body-small">
                    <span class="home-arena__remaining">
                      ${
                        live
                          ? html`
                              ${icon("hourglass_bottom", 16)}${span(season.endAt + 1000)}
                            `
                          : html`
                              ${icon("event", 16)}${formatDate(this.locale, season.startAt, { time: true })}
                            `
                      }
                    </span>
                    ${
                      live && nextChange
                        ? html`
                            <span>${icon("autorenew", 16)}${span(nextChange)}</span>
                          `
                        : nothing
                    }
                  </span>
                </div>
                <ul class="home-arena__leagues" role="list">
                  ${season.leagues.map((league, index) => {
                    const rule = arenaCurrentRule(season, league, live ? now : season.startAt);
                    const upcoming = rotation?.rules[index];
                    return html`
                      <li>
                        <a
                          class="home-arena__league state-layer"
                          href=${link ? `${link}?band=${league.bandId}` : nothing}
                          title=${localizedText(league.name, this.locale)}
                          aria-label=${localizedText(league.name, this.locale)}
                        >
                          ${
                            league.image
                              ? html`
                                  <img
                                    class="home-arena__band"
                                    src=${league.image}
                                    alt=""
                                    width="28"
                                    height="28"
                                    loading="lazy"
                                  />
                                `
                              : nothing
                          }
                          ${rule ? this.renderArenaRule(context, rule, false) : nothing}
                          ${upcoming ? this.renderArenaRule(context, upcoming, true) : nothing}
                        </a>
                      </li>
                    `;
                  })}
                </ul>
              `
            : html`
                <div class="state state--inline home-info__body" role="status">
                  <p class="state__body">${this.text("loading", "Loading…")}</p>
                </div>
              `
        }
      </section>
    `;
  }
  private safeFanUrl(value: string) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" &&
        ["bandori.fans", "www.bandori.fans"].includes(url.hostname) &&
        !url.username &&
        !url.password
        ? url.href
        : "";
    } catch {
      return "";
    }
  }
  private fanSummary(entry: HomeFanInfo["entries"][number]) {
    const instant =
      entry.allDay !== true && entry.eventStartAtMs && Number.isFinite(entry.eventStartAtMs)
        ? entry.eventStartAtMs
        : undefined;
    let date = "";
    if (instant) date = formatDate(this.locale, instant, { time: true });
    else if (entry.eventDate && /^\d{4}-\d{2}-\d{2}$/u.test(entry.eventDate))
      date = formatDate(this.locale, `${entry.eventDate}T00:00:00Z`, { timeZone: "UTC" });
    return date
      ? [date, entry.venue].filter(Boolean).join(separator())
      : entry.summary ||
          (["live", "real-live"].includes(entry.category || "")
            ? clientText(this.locale, "tools.calendar.live", "Live")
            : "");
  }
  private renderFanInfo() {
    const entries = this.fanInfo.entries.filter((entry) => entry.title && this.safeFanUrl(entry.href)).slice(0, 8);
    const rows = entries.map(
      (entry, index) => html`
        <li class=${index === 0 ? "home-fan-lead" : ""}>
          <a
            class="list-item list-item--two-line list-item--interactive"
            href=${this.safeFanUrl(entry.href)}
            target="_blank"
            rel="noopener noreferrer"
          >
            ${
              entry.image && /^\/images\/calendar-lives\/[a-f0-9]{64}\.png$/u.test(entry.image)
                ? html`
                    <span class="list-item__leading">
                      <img
                        class="home-fan-info__image"
                        src=${entry.image}
                        width="56"
                        height="32"
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    </span>
                  `
                : nothing
            }
            <span class="list-item__body">
              <strong class="list-item__headline">${entry.title}</strong>
              <span class="list-item__supporting">
                ${this.fanSummary(entry)}${entry.publishedAt ? `${separator()}${announcementText(this.locale, "published", "Published")} ${this.formatDate(entry.publishedAt)}` : ""}
              </span>
            </span>
            <span class="list-item__trailing">${icon("open_in_new", 18)}</span>
          </a>
        </li>
      `,
    );
    return html`
      <section class="home-card home-info home-fan-info" aria-labelledby="home-fan-info-title">
        ${this.moduleHeader(
          icon("feed"),
          "bandori.fans",
          "home-fan-info-title",
          html`
            <a
              class="icon-button"
              href="https://bandori.fans/"
              aria-label="bandori.fans"
              target="_blank"
              rel="noopener noreferrer"
            >
              ${icon("open_in_new", 20)}
            </a>
          `,
        )}
        ${
          rows.length
            ? html`
                <ul class="list home-info__body home-fan-info__list" data-home-fit>
                  ${rows}
                </ul>
              `
            : html`
                <div class="state state--inline home-info__body" role="status">
                  <p class="state__body">
                    ${this.text(this.fanInfo.status === "empty" ? "fanInfoEmpty" : "sourceUnavailable", this.fanInfo.status === "empty" ? "No current updates." : "Unavailable")}
                  </p>
                </div>
              `
        }
      </section>
    `;
  }
  private renderModule(id: ModuleId) {
    if (id === "songs") return this.renderSongs();
    if (id === "cards") return this.renderCards();
    if (id === "birthdays") return this.renderBirthdays();
    if (id === "community") return this.renderCommunity();
    if (id === "fanInfo") return this.renderFanInfo();
    return this.renderArena();
  }
  private moduleLabel(id: ModuleId) {
    return {
      songs: this.text("latestSongs", "Songs"),
      cards: this.text("latestCards", "Latest cards"),
      birthdays: this.text("birthdaysTitle", "Birthday countdown"),
      community: this.text("communityTitle", "Trending community"),
      fanInfo: "bandori.fans",
      arena: clientText(this.locale, "catalog.arena.title", "Arena"),
    }[id];
  }
  private renderDialog() {
    const close = (event: Event) => (event.currentTarget as HTMLElement).closest("dialog")?.close();
    return html`
      <dialog
        class="dialog home-layout-dialog"
        aria-labelledby="home-layout-title"
        @pointerdown=${backdropPress}
        @click=${(event: MouseEvent) => {
          if (isBackdropClick(event)) (event.currentTarget as HTMLDialogElement).close();
        }}
      >
        <div class="dialog__surface">
          <header class="dialog__header">
            ${icon("dashboard_customize", 24)}
            <h2 id="home-layout-title">${this.text("customizeLayout", "Customize layout")}</h2>
          </header>
          <ul class="layout-list" role="list">
            ${this.order.map(
              (id, index) => html`
                <li
                  class=${this.hiddenModules[id] ? "is-hidden" : ""}
                  data-community-feature=${id === "community" ? "" : nothing}
                >
                  <button
                    class="icon-button"
                    type="button"
                    aria-pressed=${String(!this.hiddenModules[id])}
                    aria-label=${`${this.hiddenModules[id] ? this.text("showModule", "Show") : this.text("hideModule", "Hide")}: ${this.moduleLabel(id)}`}
                    @click=${() => this.toggle(id)}
                  >
                    ${icon(this.hiddenModules[id] ? "visibility_off" : "visibility", 22)}
                  </button>
                  <span>${this.moduleLabel(id)}</span>
                  <button
                    class="icon-button"
                    type="button"
                    ?disabled=${!this.canMove(id, -1)}
                    aria-label=${this.text("moveUp", "Move up")}
                    @click=${() => this.move(id, -1)}
                  >
                    ${icon("arrow_upward", 22)}
                  </button>
                  <button
                    class="icon-button"
                    type="button"
                    ?disabled=${!this.canMove(id, 1)}
                    aria-label=${this.text("moveDown", "Move down")}
                    @click=${() => this.move(id, 1)}
                  >
                    ${icon("arrow_downward", 22)}
                  </button>
                </li>
              `,
            )}
          </ul>
          <footer class="dialog__actions">
            <button class="button button--text" type="button" @click=${() => this.reset()}>
              ${this.text("resetLayout", "Restore default layout")}
            </button>
            <button class="button button--text" type="button" @click=${close}>
              ${this.text("closeLayout", "Close")}
            </button>
          </footer>
        </div>
      </dialog>
    `;
  }
  render() {
    const visible = this.order.filter((id) => !this.hiddenModules[id]);
    return html`
      <div class="home">
        ${this.renderSpotlight()}
        <div class="home-board">
          ${repeat(
            visible,
            (id) => id,
            (id) => html`
              <div class=${`home-board__slot home-board__slot--${id}`} data-home-module=${id}>${this.renderModule(id)}</div>
            `,
          )}
        </div>
        ${this.renderDialog()}
      </div>
    `;
  }

  private communityMessages?: Catalog;
  private communityLabel(key: string, fallback: string, params?: MessageParams) {
    for (const candidate of ["community.page." + key, ...(uiLabelPaths[key] ? [uiLabelPaths[key]!] : [key])])
      if (this.communityMessages?.has(candidate)) return this.communityMessages.text(candidate, params, fallback);
    return fallback;
  }
  private entityCommentHref(entry: JsonRecord, reply = false) {
    return isEntityCommentRecommendation(entry)
      ? entityCommentRecommendationHref(
          entry,
          this.sourceServer(),
          location.pathname + location.search + location.hash,
          reply,
        )
      : "";
  }
  private openRecommendedComment(entry: JsonRecord, action: "reply" | "edit" | "delete" | "report" | "appeal") {
    const href = this.entityCommentHref(entry, action === "reply");
    if (!href) return;
    const target = new URL(href, location.origin);
    if (action !== "reply") target.searchParams.set("commentAction", action);
    void navigateDetailPage(target.pathname + target.search + target.hash);
  }
  private likeRecommendedComment(entry: JsonRecord) {
    if (!isEntityCommentRecommendation(entry)) return;
    if (!this.communityViewer?.userId) {
      location.assign(
        rememberReturnLink("/" + this.locale + "/account/", location.pathname + location.search + location.hash),
      );
      return;
    }
    const id = entry.comment.id,
      realm = this.communityViewer.realm,
      locale = this.locale,
      server = this.sourceServer(),
      lifetime = this.communityLifetime;
    const find = () => this.posts.find((item) => isEntityCommentRecommendation(item) && item.comment.id === id);
    const current = () =>
      this.isConnected &&
      !lifetime.signal.aborted &&
      lifetime === this.communityLifetime &&
      realm === this.communityViewer?.realm &&
      locale === this.locale &&
      server === this.sourceServer() &&
      !!find();
    if (entry.comment.viewer.canLike === false) return;
    this.communityCommentError = "";
    this.communityReactions.toggle(
      id,
      { active: Boolean(entry.comment.viewer.liked), likeCount: Number(entry.comment.likeCount || 0) },
      {
        current,
        terminal: (error) =>
          !!error &&
          typeof error === "object" &&
          "status" in error &&
          Number(error.status) >= 400 &&
          Number(error.status) < 500,
        send: async (active, signal) => {
          const result = await fetchJson<JsonRecord>(
            "/api/v1/community/comments/" + encodeURIComponent(id) + "/reaction",
            {
              method: "PUT",
              body: JSON.stringify({ active }),
              headers: { "content-type": "application/json" },
              credentials: "same-origin",
              cache: "no-store",
              signal: AbortSignal.any([signal, lifetime.signal]),
            },
          );
          return { active: Boolean(result.active), likeCount: Number(result.likeCount) };
        },
        apply: (state) => {
          if (!current()) return;
          this.posts = this.posts.map((item) =>
            isEntityCommentRecommendation(item) && item.comment.id === id
              ? {
                  ...item,
                  comment: {
                    ...item.comment,
                    likeCount: state.likeCount,
                    viewer: { ...item.comment.viewer, liked: state.active },
                  },
                }
              : item,
          );
        },
        reject: (error) => {
          if (!current()) return;
          this.communityCommentError = this.communityLabel("reactionFailed", "Could not save like. Try again.");
          if (error && typeof error === "object" && "status" in error && [401, 404].includes(Number(error.status)))
            this.posts = this.posts.filter((item) => !(isEntityCommentRecommendation(item) && item.comment.id === id));
        },
      },
    );
  }
  private renderRecommendedComment(entry: JsonRecord) {
    if (!isEntityCommentRecommendation(entry)) return nothing;
    const href = this.entityCommentHref(entry);
    return renderLazyEntityCommentActivity(
      {
        contextLabel: this.communityLabel("comments", "Comments"),
        ...entityDisplayTitle(entry.entityRef, this.locale),
        targetHref: href,
        privateLabel: entry.adminOnlyContext ? this.communityLabel("visibilityPrivate", "Private") : undefined,
        comment: {
          record: entry.comment,
          locale: this.locale,
          label: (key, fallback, params?: MessageParams) => this.communityLabel(key, fallback, params),
          authorHref: returnLink(
            `/${this.locale}/community/users/${encodeURIComponent(entry.comment.authorUid)}`,
            location.pathname + location.search + location.hash,
          ),
          canReply: Boolean(href),
          allowStickers: true,
          preview: true,
          previewStickers: communityStickerPreview(entry.comment.body, 1),
          actions: {
            like: () => this.likeRecommendedComment(entry),
            reply: href ? () => this.openRecommendedComment(entry, "reply") : undefined,
            edit: href ? () => this.openRecommendedComment(entry, "edit") : undefined,
            report: href ? () => this.openRecommendedComment(entry, "report") : undefined,
            appeal: href ? () => this.openRecommendedComment(entry, "appeal") : undefined,
            remove: href ? () => this.openRecommendedComment(entry, "delete") : undefined,
          },
        },
      },
      () => this.requestUpdate(),
    );
  }
}
if (!customElements.get("home-dashboard")) customElements.define("home-dashboard", HomeDashboard);
