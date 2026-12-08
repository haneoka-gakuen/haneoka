import { GBP_CATALOG_URL, type GbpCatalog } from "../lib/stamp-maker/gbp-catalog";
import { GbpStamps, legacyGbpFilename, stampGames, type StampGame } from "../lib/stamp-maker/gbp";
import { pickerField } from "./ui/date-field";
import { fetchCrossServerCatalog } from "../lib/cross-server/fetch";
import type { CrossCatalogDTO } from "../lib/cross-server/catalog";
import { catalogCharacterRelationship } from "./shared/catalog-relationships";
import { catalogServerMark } from "./shared/server-availability";
import { SPOILER_CONTENT_EVENT } from "../lib/spoiler-content";
import { releasedContent } from "../lib/content-release";
import { releasedCatalog } from "../lib/cross-server/releases";
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { hydrateWorkspace as hydrate } from "./shared/hydrate-workspace";
import { readPageData } from "../lib/page-data";
import type { StampMakerPageData } from "../server/tool-page-data";
import { readStampDraft, writeStampDraft, clearStampDraft, type StampDraft } from "../lib/stamp-maker/draft";
import { LitElement, html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import { guard } from "lit/directives/guard.js";
import "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import "@material/web/slider/slider.js";
import "@material/web/menu/menu.js";
import "@material/web/menu/menu-item.js";
import { clientText, getI18nClient } from "../i18n/client";
import { canvasToPngBlob, downloadBlob } from "../lib/canvas-capture";
import { prepareStampCommunityPost } from "../lib/stamp-maker/community";
import { beginLoading, type LoadingReporter } from "../lib/loading-progress";
import { readReleaseServer } from "../lib/release-server";
import {
  stampChoices,
  stampChoicesFromCrossCatalog,
  STAMP_SOURCE_SERVER,
  stampSourceServers,
  mergeTextlessStampManifests,
  textlessChoices,
  textlessManifestUrl,
  loadStampImage,
  stampAssetUrl,
  type StampChoice,
} from "../lib/stamp-maker/catalog";
import {
  clampPosition,
  defaultStampText,
  drawStamp,
  hitStampLayer,
  hitStampTextHandle,
  hitStampRotationHandle,
  stampTextFrameGeometry,
  loadStampFont,
  isStampFontReady,
  STAMP_FONTS,
  type StampText,
} from "../lib/stamp-maker/render";
import { catalogUrl, fetchJson, localizedText, type JsonRecord } from "./shared/catalog";
import { segmented, iconButton, filterChip } from "./ui/controls";
import { chooserFacet, chooserGroup, chooserHeader, chooserFilters } from "./ui/chooser-filters";
import { accordion } from "./ui/accordion";
import { icon } from "./ui/icon";
import { stampGrid } from "./ui/tile";
import { LazyImages } from "./ui/lazy-images";

import {
  createStampLayer,
  createStampImageLayer,
  copyStampText,
  recolorStampTextLayers,
  type StampLayer,
  type StampImageTransform,
} from "../lib/stamp-maker/layers";
import { stampFont } from "../lib/stamp-maker/fonts";
import {
  resizeStampFrame,
  rotateStampLayer,
  type StampRotationStart,
  stampResizeCursor,
  clampFramePercent,
  STAMP_FRAME_MIN,
  type StampResizeStart,
} from "../lib/stamp-maker/frame";

import { stampOutputSize, stampSizeOptions, type StampSize } from "../lib/stamp-maker/sizes";

import { stampCharacterColors } from "../lib/stamp-maker/colors";

import { STAMP_LANGUAGES } from "../lib/stamp-maker/languages";

import { registerImportedFont, removeImportedFont, type StampFont } from "../lib/stamp-maker/fonts";
import { snackbar } from "../lib/snackbar";
import { backdropPress, isBackdropClick } from "./ui/modal";

import { separator } from "../lib/natural-text";
/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  "background": "story.labels.background",
  "backgroundColor": "media.models.labels.backgroundColor",
  "bands": "catalog.fields.bands",
  "catalog": "navigation.catalog",
  "characters": "navigation.characters",
  "close": "common.actions.close",
  "download": "common.actions.download",
  "drag": "media.models.labels.drag",
  "empty": "common.states.empty",
  "export": "common.actions.export",
  "height": "catalog.characters.fields.height",
  "loading": "common.states.loading",
  "preview": "common.actions.preview",
  "reset": "common.actions.reset",
  "retry": "common.actions.retry",
  "scale": "media.models.labels.scale",
  "server": "settings.labels.server",
  "settings": "navigation.settings",
  "size": "common.layout.size",
  "stamp": "story.labels.stamp",
  "stamps": "navigation.stamps",
  "unavailable": "common.states.unavailable",
  "vertical": "common.layout.vertical"
};


type Mode = "original" | "textless";
type ValueControl = HTMLElement & { value: string | number };

export class StampMaker extends LitElement {
  static properties = {
    locale: {},
    server: {},
    textlessSrc: { attribute: "textless-src" },
    textless: { attribute: false },
    catalog: { attribute: false },
    mode: { state: true },
    selected: { state: true },
    settings: { state: true },
    catalogLoading: { state: true },
    imageLoading: { state: true },
    fontLoading: { state: true },
    catalogError: { state: true },
    imageError: { state: true },
    manifestError: { state: true },
    manifestReady: { state: true },
    exportState: { state: true },
    communityState: { state: true },
    outputWidth: { state: true },
    importedFonts: { state: true },
    fontError: { state: true },
    expandedSections: { state: true },
    imageLanguage: { state: true },
    pickerBrowsingLocale: { state: true },
    pickerOriginal: { state: true },
    pickerFiltersOpen: { state: true },
    pickerGames: { state: true },
    pickerBand: { state: true },
    pickerCharacter: { state: true },
    bands: { state: true },
    characters: { state: true },
    characterError: { state: true },
    colorCharacter: { state: true },
    layers: { state: true },
    activeLayerId: { state: true },
    backgroundCharacter: { state: true },
    textOverflow: { state: true },
    draftNotice: { state: true },
    hasDraft: { state: true },
    gbpCatalog: { state: true },
    draftSourceMissing: { state: true },
    catalogSettled: { state: true },
    manifestSettled: { state: true },
  };
  declare locale: string;
  declare server: string;
  declare textlessSrc: string;
  declare textless: unknown;
  declare catalog: JsonRecord;
  declare mode: Mode;
  declare selected: string;
  declare settings: StampText;
  declare catalogLoading: boolean;
  declare imageLoading: boolean;
  declare fontLoading: boolean;
  declare catalogError: boolean;
  declare imageError: boolean;
  declare manifestError: boolean;
  declare exportState: "" | "saving" | "saved" | "failed";
  declare private communityState: "" | "saving" | "failed";
  declare outputWidth: string;
  declare importedFonts: StampFont[];
  declare fontError: boolean;
  declare private expandedSections: Record<"font" | "style" | "background", boolean>;
  private sectionId = `stamp-options-${crypto.randomUUID()}`;
  declare imageLanguage: string;
  declare pickerBrowsingLocale: string;
  declare pickerOriginal: boolean;
  declare pickerFiltersOpen: boolean;
  declare pickerGames: readonly StampGame[];
  declare pickerBand: string;
  declare pickerCharacter: string;
  declare bands: JsonRecord;
  private bandRequest?: AbortController;
  private fontProgress?: LoadingReporter;
  private pendingSelectionColor?: string;
  declare characters: JsonRecord;
  declare characterError: boolean;
  declare colorCharacter: string;
  declare layers: StampLayer[];
  declare activeLayerId: string;
  declare backgroundCharacter: string;
  declare textOverflow: boolean;
  private layerMenuId = `stamp-layer-menu-${crypto.randomUUID()}`;
  private exportFonts = new Set<string>();
  private colorWasChosen = false;
  private characterRequest?: AbortController;
  private importedFaces: FontFace[] = [];
  private fileSequence = 0;
  private image?: HTMLImageElement;
  private crossStampCatalog?: CrossCatalogDTO;
  private activeStampSources: Record<string, string> = {};
  private contentAccessChanged = () => { this.crossStampCatalog = undefined; this.activeStampSources = {}; void this.loadCatalog(); void this.loadManifest(); };
  private catalogRequest?: AbortController;
  private imageRequest?: AbortController;
  private manifestRequest?: AbortController;
  private fontSequence = 0;
  declare private manifestReady: boolean;
  private manualImageLanguage = false;
  private chooserOpener?: HTMLElement;
  private preparedFont = "";
  private paintFrame = 0;
  private glyphTimer?: number;
  private originalsCache?: {
    catalog: JsonRecord;
    locale: string;
    language: string;
    items: StampChoice[];
  };
  private dragCanvas?: HTMLCanvasElement;
  private readonly windowPointerMove = (event: PointerEvent) => {
    if (this.drag?.pointer !== event.pointerId) return;
    if (event.cancelable) event.preventDefault();
    this.pointerMove(event);
    event.stopPropagation();
  };
  private readonly windowPointerEnd = (event: PointerEvent) => {
    if (this.drag?.pointer !== event.pointerId) return;
    if (event.cancelable) event.preventDefault();
    this.pointerEnd(event);
    event.stopPropagation();
  };
  private readonly windowDragBlur = () => this.endPointerDrag();
  private readonly thumbnails = new LazyImages();
  private drag?: {
    pointer: number;
    x: number;
    y: number;
    startX: number;
    startY: number;
    resize?: StampResizeStart;
    rotate?: StampRotationStart;
  };
  private readonly localeReady = () => {
    this.locale = getI18nClient()?.committed || this.locale;
    this.requestUpdate();
  };

  declare draftNotice: string;
  declare hasDraft: boolean;
  declare private gbpCatalog?: GbpCatalog;
  private gbpStamps?: GbpStamps;
  private gbpRequest?: AbortController;
  declare draftSourceMissing: boolean;
  declare catalogSettled: boolean;
  declare manifestSettled: boolean;
  private draftMenuId = `stamp-draft-menu-${crypto.randomUUID()}`;
  private pageData?: StampMakerPageData;
  private staticPreview = false;
  private didReadDraft = false;
  private draftEnabled = false;
  private preserveDraftColors = false;
  private pendingDraft?: StampDraft;
  private draftIdentity?: { selected: string; resourceName: string };
  private draftTimer?: number;
  private readonly pageHide = () => this.saveDraft();
  private restoreDraft() {
    clearTimeout(this.draftTimer);
    const loaded = readStampDraft();
    this.hasDraft = loaded.status === "ready" || loaded.status === "invalid";
    if (loaded.status === "ready") {
      this.pendingDraft = loaded.draft;
      this.draftEnabled = false;
      this.draftIdentity = {
        selected: loaded.draft.selected,
        resourceName: loaded.draft.resourceName,
      };
      if (this.server !== loaded.draft.server) {
        this.catalogSettled = false;
        this.manifestSettled = false;
        this.server = loaded.draft.server;
      }
      this.applyPendingDraft();
    } else {
      this.draftEnabled = loaded.status === "empty";
      this.draftNotice =
        loaded.status === "invalid" ? "draftInvalid" : loaded.status === "unavailable" ? "draftUnavailable" : "";
    }
  }
  private applyPendingDraft() {
    if (!this.pendingDraft || !this.catalogSettled || !this.manifestSettled) return;
    const draft = this.pendingDraft;
    if (draft.selected.startsWith("gbp") && !this.gbpStamps) return;
    this.pendingDraft = undefined;
    this.preserveDraftColors = true;
    this.pendingSelectionColor = undefined;
    this.manualImageLanguage = true;
    this.imageLanguage = draft.imageLanguage === "textless" || draft.imageLanguage === "original"
      ? draft.textlessLanguage || this.defaultImageLanguage : draft.imageLanguage;
    this.mode = draft.imageLanguage === "textless" ? "textless" : "original";
    const migrated = legacyGbpFilename(draft.selected, this.imageLanguage);
    const available = this.choices.find(
      (stamp) => migrated ? stamp.id === `gbp:${migrated}` : stamp.id === draft.selected && stamp.resourceName === draft.resourceName,
    );
    this.draftSourceMissing = !available;
    this.selected = available?.id || this.choices[0]?.id || "";
    this.layers = draft.layers.map((layer) => ({
      ...layer,
      image: layer.image ? { ...layer.image } : undefined,
      settings: copyStampText(layer.settings),
    }));
    this.selectLayer(draft.activeLayerId);
    this.draftEnabled = true;
    this.draftNotice = "draftRestored";
    void this.prepareRestoredFonts(this.layers);
  }
  private async prepareRestoredFonts(layers: readonly StampLayer[]) {
    await this.updateComplete;
    if (!this.isConnected) return;
    const sequence = ++this.fontSequence;
    this.preparedFont = "";
    clearTimeout(this.glyphTimer);
    this.fontLoading = true;
    this.fontError = false;
    const loading = this.startFontProgress();
    try {
      await Promise.all(
        layers.filter((layer) => !layer.image).map((layer) => loadStampFont(layer.settings, this.fallbackFont)),
      );
      if (sequence === this.fontSequence) this.preparedFont = this.settings.font;
    } catch {
      if (sequence === this.fontSequence && this.isConnected) this.fontError = true;
    } finally {
      this.finishFontProgress(loading);
      if (sequence === this.fontSequence && this.isConnected) {
        this.fontLoading = false;
        this.prepareGlyphs();
      }
      this.schedulePaint();
    }
  }
  private scheduleDraft() {
    if (!this.isConnected || !this.draftEnabled || this.pendingDraft) return;
    clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => this.saveDraft(), 450);
  }
  private saveDraft() {
    clearTimeout(this.draftTimer);
    if (!this.draftEnabled || this.pendingDraft) return;
    const source = this.choice
      ? { selected: this.choice.id, resourceName: this.choice.resourceName }
      : this.draftIdentity;
    if (!source) return;
    try {
      writeStampDraft({
        ...source,
        ...(this.mode === "textless" && this.selected.startsWith("gbp:") ? { textlessLanguage: this.imageLanguage } : {}),
        server: this.server,
        imageLanguage:
          this.mode === "textless" ? "textless" : this.imageLanguage || this.originalVariant?.language || "",
        activeLayerId: this.activeLayerId,
        layers: this.layers,
      });
      this.draftIdentity = source;
      this.hasDraft = true;
      if (this.draftNotice !== "draftRestored") this.draftNotice = "draftSaved";
    } catch {
      this.draftNotice = "draftUnavailable";
    }
  }
  private clearDraft() {
    clearTimeout(this.draftTimer);
    try {
      clearStampDraft();
      this.draftEnabled = false;
      this.hasDraft = false;
      this.draftNotice = "draftCleared";
      this.draftSourceMissing = false;
    } catch {
      this.draftNotice = "draftUnavailable";
    }
  }

  constructor() {
    super();
    this.locale = "en";
    this.server = "";
    this.textlessSrc = "";
    this.textless = undefined;
    this.catalog = {};
    this.mode = "textless";
    this.manifestReady = false;
    this.selected = "";
    this.settings = defaultStampText();
    this.catalogLoading = false;
    this.imageLoading = false;
    this.fontLoading = false;
    this.catalogError = false;
    this.imageError = false;
    this.manifestError = false;
    this.exportState = "";
    this.communityState = "";
    this.outputWidth = "512";
    this.importedFonts = [];
    this.fontError = false;
    this.expandedSections = { font: false, style: false, background: false };
    this.imageLanguage = "";
    this.pickerBrowsingLocale = "";
    this.pickerOriginal = false;
    this.pickerFiltersOpen = false;
    this.pickerGames = stampGames;
    this.pickerBand = "";
    this.pickerCharacter = "";
    this.bands = {};
    this.characters = {};
    this.characterError = false;
    this.colorCharacter = "custom";
    this.backgroundCharacter = "custom";
    this.textOverflow = false;
    const layer = createStampLayer(this.settings);
    this.layers = [createStampImageLayer(), layer];
    this.activeLayerId = layer.id;
    this.draftNotice = "";
    this.hasDraft = false;
    this.draftSourceMissing = false;
    this.catalogSettled = false;
    this.manifestSettled = false;
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    const selectedServer = this.server || readReleaseServer();
    const payload = readPageData<StampMakerPageData>(this);
    if (payload?.schema === "haneoka-stamp-maker-page-v1" && !this.hasUpdated) this.preparePage(payload);
    super.connectedCallback();
    this.classList.add("stamp-maker-host");
    void this.loadGbpStamps();
    window.addEventListener("haneoka:locale-ready", this.localeReady);
    if (!this.server) this.server = readReleaseServer();
    if (!this.didReadDraft) {
      this.didReadDraft = true;
      if (this.pageData) void this.updateComplete.then(() => { this.server = selectedServer; this.restoreDraft(); });
      else this.restoreDraft();
    }
    window.addEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.addEventListener("pagehide", this.pageHide);
    if (this.hasUpdated) {
      void this.loadCatalog();
      void this.loadManifest();
      void this.loadCharacters();
      void this.loadBands();
      void this.refreshFont();
    }
  }
  preparePage(payload: StampMakerPageData) {
    this.pageData = payload;
    this.server = payload.server;
    this.catalog = releasedContent(payload.catalog);
    this.characters = payload.characters;
    this.bands = payload.bands;
    this.textless = payload.textless;
    this.catalogSettled = this.manifestSettled = this.manifestReady = true;
    this.imageLanguage = this.defaultImageLanguage;
    if (!this.choices.length) this.mode = "original";
    this.selected = this.choices[0]?.id || "";
    this.sectionId = `stamp-options-${payload.uiId}`;
    this.layerMenuId = `stamp-layer-menu-${payload.uiId}`;
    this.draftMenuId = `stamp-draft-menu-${payload.uiId}`;
    this.layers = this.layers.map((layer, index) => ({ ...layer, id: `stamp-layer-${payload.uiId}-${index}` }));
    this.activeLayerId = this.layers[1]!.id;
    this.staticPreview = true;
    this.defaultCharacterColor();
  }
  protected override willUpdate(changed: Map<string, unknown>) {
    if (this.gbpCatalog && (changed.has("gbpCatalog") || changed.has("characters"))) {
      const names = Object.keys(this.characters).map((id): [string, unknown] => [id, this.characterRecord(id)?.characterName]);
      this.gbpStamps = new GbpStamps(this.gbpCatalog, names);
    }
  }
  protected override update(changed: import("lit").PropertyValues) {
    if (this.hasAttribute("data-prerendered")) {
      hydrate(this.render(), this, this.renderOptions);
      this.removeAttribute("data-prerendered");
    }
    super.update(changed);
  }

  disconnectedCallback() {
    this.gbpRequest?.abort();
    this.endPointerDrag();
    this.saveDraft();
    clearTimeout(this.draftTimer);
    window.removeEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    window.removeEventListener("pagehide", this.pageHide);
    this.catalogRequest?.abort();
    this.characterRequest?.abort();
    this.bandRequest?.abort();
    this.fontProgress?.cancel();
    this.fontProgress = undefined;
    this.imageRequest?.abort();
    this.manifestRequest?.abort();
    this.fontSequence++;
    cancelAnimationFrame(this.paintFrame);
    this.paintFrame = 0;
    clearTimeout(this.glyphTimer);
    this.fileSequence++;
    this.importedFaces.forEach(removeImportedFont);
    this.importedFaces = [];
    this.importedFonts = [];
    this.layers = this.layers.map((layer) =>
      layer.settings.font.startsWith("StampMakerLocal")
        ? {
            ...layer,
            settings: { ...layer.settings, font: "auto", weight: 900 },
          }
        : layer,
    );
    this.selectLayer(this.activeLayerId);
    this.drag = undefined;
    this.image = undefined;
    this.thumbnails.disconnect();
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
    super.disconnectedCallback();
  }

  private announced = { status: "", manifest: false, font: false, character: false };
  private announce() {
    const seen = this.announced;
    const status = [
      this.communityState ? this.t(this.communityState === "saving" ? "saving" : "communityPrepareFailed") : this.exportState ? this.t(this.exportState) : "",
      this.draftNotice ? this.t(this.draftNotice) : "",
      this.draftSourceMissing ? this.t("draftSourceMissing") : "",
      this.layers.some((layer) => layer.localFontLabel) ? this.t("draftFontsMissing") : "",
    ].filter(Boolean).join(separator());
    if (status !== seen.status) {
      seen.status = status;
      if (status) snackbar(status);
    }
    const failure = (key: "manifest" | "font" | "character", on: boolean, text: string, retry: () => void) => {
      if (on === seen[key]) return;
      seen[key] = on;
      if (on) snackbar(text, { error: true, durationMs: 0, action: { label: this.t("retry"), run: retry } });
    };
    failure("manifest", !!this.manifestError, this.t("textlessFailed"), () => void this.loadManifest());
    failure("font", !!this.fontError, this.t("fontFailed"), () => void this.refreshFont());
    failure("character", !!this.characterError, clientText(this.locale, "common.states.error"), () => void this.loadCharacters());
  }
  protected updated(changed: Map<string, unknown>) {
    this.announce();
    if (changed.has("fontError") && this.fontError && !this.expandedSections.font)
      this.expandedSections = { ...this.expandedSections, font: true };
    if (changed.has("locale") && !this.manualImageLanguage) this.imageLanguage = this.defaultImageLanguage;
    if (changed.has("server")) {
      void this.loadCatalog();
      void this.loadManifest();
      void this.loadCharacters();
      void this.loadBands();
    } else if (changed.has("textlessSrc")) void this.loadManifest();
    if (
      changed.has("catalog") ||
      changed.has("textless") ||
      changed.has("gbpCatalog") ||
      changed.has("manifestReady") ||
      changed.has("mode") ||
      changed.has("locale") ||
      changed.has("imageLanguage")
    ) {
      if (
        this.mode === "textless" &&
        this.manifestReady &&
        !this.manifestError &&
        Object.keys(this.catalog).length &&
        !this.choices.length
      ) {
        this.mode = "original";
        this.imageLanguage = this.defaultImageLanguage;
      }
      const choices = this.choices;
      if (!choices.some((stamp) => stamp.id === this.selected)) this.selected = choices[0]?.id || "";
      void this.loadImage();
    } else if (changed.has("selected")) void this.loadImage();
    const previous = changed.get("settings") as StampText | undefined;
    if (changed.has("locale") || (changed.has("settings") && (!previous || previous.font !== this.settings.font)))
      void this.refreshFont();
    else if (
      changed.has("settings") &&
      (previous?.text !== this.settings.text ||
        previous?.weight !== this.settings.weight ||
        previous?.size !== this.settings.size)
    )
      this.prepareGlyphs();
    if (changed.has("selected") || changed.has("characters") || changed.has("catalog")) this.defaultCharacterColor();
    this.applyPendingDraft();
    if (![...changed.keys()].every((key) => ["textOverflow", "expandedSections", "pickerBrowsingLocale", "pickerOriginal", "pickerFiltersOpen", "pickerGames", "pickerBand", "pickerCharacter", "bands"].includes(String(key)))) this.schedulePaint();
    if (["gbpCatalog", "characters", "catalog", "textless", "mode", "locale", "imageLanguage", "pickerBrowsingLocale", "pickerOriginal", "pickerGames", "pickerBand", "pickerCharacter", "selected"].some((key) => changed.has(key)))
      this.thumbnails.observe(this);
    if (["layers", "activeLayerId", "selected", "imageLanguage", "server"].some((key) => changed.has(key)))
      this.scheduleDraft();
  }

  private t(key: string) {
    if (["loading", "retry", "close"].includes(key)) return clientText(this.locale, (uiLabelPaths[key] ?? key));
    return clientText(this.locale, `tools.stampMaker.${key}`);
  }
  private get originals() {
    if (this.crossStampCatalog) return stampChoicesFromCrossCatalog(this.crossStampCatalog, this.locale, this.imageLanguage, this.activeStampSources);
    const cached = this.originalsCache;
    if (
      cached &&
      cached.catalog === this.catalog &&
      cached.locale === this.locale &&
      cached.language === this.imageLanguage
    )
      return cached.items;
    const items = stampChoices(this.catalog, this.locale, this.imageLanguage);
    this.originalsCache = {
      catalog: this.catalog,
      locale: this.locale,
      language: this.imageLanguage,
      items,
    };
    return items;
  }
  private get choices() {
    return this.choicesFor(this.originals, this.imageLanguage || this.defaultImageLanguage, this.mode);
  }
  private choicesFor(originals: StampChoice[], language: string, mode: Mode) {
    const items = mode === "textless"
      ? textlessChoices(originals, this.textless, STAMP_SOURCE_SERVER)
      : originals;
    return [...items, ...(this.gbpStamps?.choices(language, mode === "textless") ?? [])];
  }
  private get pickerPool() {
    const language = this.pickerBrowsingLocale || this.defaultImageLanguage;
    const originals = this.crossStampCatalog ? stampChoicesFromCrossCatalog(this.crossStampCatalog, this.locale, language, this.activeStampSources) : stampChoices(this.catalog, this.locale, language);
    return this.choicesFor(originals, language, this.pickerOriginal ? "original" : "textless")
      .filter((stamp) => this.pickerGames.includes(stamp.game ?? "our-notes"));
  }
  private get pickerChoices() {
    return this.pickerPool.filter((stamp) =>
      (!this.pickerCharacter || stamp.characterIds.includes(this.pickerCharacter)) &&
      (!this.pickerBand || stamp.characterIds.some((id) => String(this.characterRecord(id)?.bandId ?? "") === this.pickerBand)),
    );
  }
  private togglePickerGame(game: StampGame) {
    this.pickerGames = this.pickerGames.includes(game)
      ? this.pickerGames.filter((value) => value !== game)
      : [...this.pickerGames, game];
    this.retainPickerFilters();
  }
  private retainPickerFilters() {
    if (this.pickerBand && !this.pickerBands.some(band => band.id === this.pickerBand)) this.pickerBand = "";
    if (this.pickerCharacter && !this.pickerCharacters.some(character => character.id === this.pickerCharacter)) this.pickerCharacter = "";
  }
  private characterRecord(id: string): JsonRecord | undefined {
    const row = this.characters[id] ?? this.gbpStamps?.characters[id];
    if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
    const record = row as JsonRecord;
    return (record.character && typeof record.character === "object" && !Array.isArray(record.character) ? record.character : record) as JsonRecord;
  }
  private get pickerBands() {
    const present = new Set(this.pickerPool.flatMap(stamp => stamp.characterIds).map(id => String(this.characterRecord(id)?.bandId)));
    return Object.entries({ ...this.bands, ...this.gbpStamps?.bands }).flatMap(([id, value]) => {
      if (!present.has(id) || !value || typeof value !== "object" || Array.isArray(value)) return [];
      const band = value as JsonRecord;
      const name = localizedText(band.bandName ?? band.name, this.locale);
      return name ? [{ id, name, image: stampAssetUrl(band.icon) }] : [];
    });
  }
  private get pickerCharacters() {
    const present = new Set(this.pickerPool.flatMap(stamp => stamp.characterIds));
    return Object.keys({ ...this.characters, ...this.gbpStamps?.characters }).filter(id => present.has(id)).flatMap((id) => {
      const character = this.characterRecord(id);
      if (!character || (this.pickerBand && String(character.bandId ?? "") !== this.pickerBand)) return [];
      const name = localizedText(character.characterName ?? character.name, this.locale);
      return name ? [{ id, name, image: stampAssetUrl(character.faceImage ?? character.thumbnailImage) }] : [];
    });
  }
  private async loadBands() {
    if (this.pageData) { this.bands = this.pageData.bands; return; }
    this.bandRequest?.abort();
    const request = (this.bandRequest = new AbortController());
    try {
      const bands = await fetchJson<JsonRecord>(catalogUrl("bands", "", STAMP_SOURCE_SERVER), { signal: request.signal });
      if (!request.signal.aborted && this.isConnected) this.bands = bands;
    } catch {
      if (!request.signal.aborted) this.bands = {};
    }
  }

  private get choice() {
    const stamp = this.choices.find((stamp) => stamp.id === this.selected);
    const variant = this.originalVariant;
    return this.mode === "original" && stamp && stamp.game !== "gbp" && variant ? { ...stamp, sources: [variant.url] } : stamp;
  }
  private get originalVariant() {
    const stamp = this.originals.find((stamp) => stamp.id === this.selected)
      ?? this.gbpStamps?.choices(this.imageLanguage || this.defaultImageLanguage, false).find((stamp) => stamp.id === this.selected);
    return stamp?.variants.find((version) => version.language === this.imageLanguage && version.url === stamp.sources[0])
      ?? stamp?.variants.find((version) => version.url === stamp.sources[0]);
  }
  private get fallbackFont() {
    return getComputedStyle(this).getPropertyValue("--app-font").trim() || "sans-serif";
  }
  private get effectiveSize(): StampSize | undefined {
    const image = this.image;
    const declared = this.choice?.effectiveSize;
    if (!image) return declared;
    return {
      width: Math.min(image.naturalWidth, declared?.width || image.naturalWidth),
      height: Math.min(image.naturalHeight, declared?.height || image.naturalHeight),
    };
  }
  private get imageTransform() {
    return this.layers.find((layer) => layer.id === this.activeLayerId)?.image;
  }
  private get textLayerCount() {
    return this.layers.filter((layer) => !layer.image).length;
  }
  private layerLabel(layer: StampLayer) {
    return `${this.layers.indexOf(layer) + 1}${separator()}${layer.image ? this.t("imageLayer") : layer.settings.text.trim().slice(0, 24) || this.t("text")}`;
  }
  private changeImage(values: Partial<StampImageTransform>) {
    if (!this.pendingDraft) this.draftEnabled = true;
    this.layers = this.layers.map((layer) =>
      layer.id === this.activeLayerId && layer.image ? { ...layer, image: { ...layer.image, ...values } } : layer,
    );
    if (this.exportState !== "saving") this.exportState = "";
  }
  private changePosition(values: Partial<StampImageTransform>) {
    if (this.imageTransform) this.changeImage(values);
    else this.change(values);
  }

  private get interactive() {
    return !!this.image && !this.imageLoading && !this.imageError;
  }

  private get ready() {
    return !!this.image && !this.imageLoading && !this.fontLoading && !this.fontError && !this.imageError;
  }

  private async loadGbpStamps() {
    if (this.gbpRequest && !this.gbpRequest.signal.aborted) return;
    const request = this.gbpRequest = new AbortController();
    try {
      const catalog = await fetchJson<GbpCatalog>(GBP_CATALOG_URL, { signal: request.signal });
      if (!request.signal.aborted && catalog.schema === "haneoka-gbp-stamps-v1") this.gbpCatalog = catalog;
    } catch {
      // The chooser retries an unavailable catalogue when it opens.
    } finally {
      if (this.gbpRequest === request) this.gbpRequest = undefined;
    }
  }

  private async loadCatalog() {
    if (this.pageData) {
      this.crossStampCatalog = undefined;
      this.catalog = releasedContent(Object.fromEntries(stampSourceServers().flatMap(server =>
        Object.entries(this.pageData!.catalogs[server] ?? {})).reverse()));
      this.catalogSettled = true;
      return;
    }
    this.catalogRequest?.abort();
    const request = new AbortController();
    this.catalogRequest = request;
    this.catalogLoading = true;
    this.catalogSettled = false;
    this.catalogError = false;
    this.catalog = {};
    this.crossStampCatalog = undefined;
    const loading = beginLoading(this.t("choose"), { signal: request.signal });
    try {
      const dto = releasedCatalog(await fetchCrossServerCatalog("stamps", readReleaseServer(), this.locale, { signal: request.signal }));
      if (request.signal.aborted || !this.isConnected) return;
      if (!stampChoicesFromCrossCatalog(dto, this.locale).length) throw new Error("Stamp catalog is empty");
      this.crossStampCatalog = dto;
      this.catalog = Object.fromEntries(dto.entries.map(entry => [entry.key, entry.perServer[entry.displayServer]!.row]));
      void this.loadManifest();
      loading.finish();
    } catch {
      if (!request.signal.aborted) {
        this.catalogError = true;
        loading.fail();
      }
    } finally {
      if (this.catalogRequest === request) {
        this.catalogLoading = false;
        this.catalogSettled = true;
      }
    }
  }

  private get characterColors() {
    return stampCharacterColors(this.characters, this.locale);
  }
  private async loadCharacters() {
    if (this.pageData) { this.characters = this.pageData.characters; return; }
    this.characterRequest?.abort();
    const request = new AbortController();
    this.characterRequest = request;
    this.characters = {};
    this.characterError = false;
    try {
      const catalog = await fetchJson<JsonRecord>(catalogUrl("characters", "", STAMP_SOURCE_SERVER), {
        signal: request.signal,
      });
      if (!request.signal.aborted && this.isConnected) this.characters = catalog;
    } catch {
      if (!request.signal.aborted && this.isConnected) this.characterError = true;
    }
  }
  private defaultCharacterColor() {
    if (this.pendingSelectionColor === this.selected) {
      const stamp = this.originals.find((item) => item.id === this.selected);
      if (stamp) this.applyStampTextColor(stamp);
      return;
    }
    if (this.colorWasChosen || this.preserveDraftColors) return;
    const stamp = this.originals.find((item) => item.id === this.selected);
    const character = this.characterColors.find((item) => stamp?.characterIds.includes(item.id));
    if (character && this.colorCharacter !== character.id) {
      this.colorCharacter = character.id;
      this.change({ fill: character.color }, false);
    }
  }
  private applyStampTextColor(stamp: StampChoice) {
    const character = this.characterColors.find((item) => stamp.characterIds.includes(item.id));
    this.pendingSelectionColor = !character && !this.characterError && !Object.keys(this.characters).length ? stamp.id : undefined;
    if (!character) return;
    this.layers = recolorStampTextLayers(this.layers, character);
    const active = this.layers.find((layer) => layer.id === this.activeLayerId && !layer.image);
    this.settings = active ? copyStampText(active.settings) : copyStampText({ ...this.settings, fill: character.color });
    this.colorCharacter = character.id;
    this.colorWasChosen = false;
  }

  private chooseCharacterColor(id: string) {
    this.pendingSelectionColor = undefined;
    this.colorWasChosen = true;
    this.colorCharacter = id;
    const character = this.characterColors.find((item) => item.id === id);
    this.change(character ? { fill: character.color } : {});
  }

  private async loadManifest() {
    if (this.pageData && !this.textlessSrc) {
      this.textless = mergeTextlessStampManifests(stampSourceServers().map(server => this.pageData!.textlessByServer[server]));
      this.manifestReady = this.manifestSettled = true;
      return;
    }
    this.manifestRequest?.abort();
    this.manifestReady = false;
    this.textless = undefined;
    this.manifestError = false;
    this.manifestSettled = false;
    const sources = this.textlessSrc ? [this.textlessSrc] : stampSourceServers().map((server) => textlessManifestUrl(server));
    const request = new AbortController();
    this.manifestRequest = request;
    try {
      const results = await Promise.allSettled(sources.map((source) => fetchJson(source, { signal: request.signal })));
      if (results.every((result) => result.status === "rejected")) throw new Error("Stamp manifests unavailable");
      const manifest = mergeTextlessStampManifests(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []), this.crossStampCatalog);
      if (!request.signal.aborted && this.isConnected) this.textless = manifest;
    } catch {
      if (!request.signal.aborted) this.manifestError = true;
    } finally {
      if (this.manifestRequest === request) {
        this.manifestReady = true;
        this.manifestSettled = true;
        this.requestUpdate();
      }
    }
  }

  private async loadImage() {
    this.imageRequest?.abort();
    const request = new AbortController();
    this.imageRequest = request;
    this.image = undefined;
    this.imageError = false;
    if (this.exportState !== "saving") this.exportState = "";
    this.endPointerDrag();
    const choice = this.choice;
    this.imageLoading = !!choice;
    this.schedulePaint();
    if (!choice) return;
    const loading = beginLoading(choice.label, { signal: request.signal });
    const deadline = window.setTimeout(
      () => request.abort(new DOMException("Stamp image timed out", "TimeoutError")),
      15000,
    );
    try {
      const image = await loadStampImage(choice.sources, request.signal);
      if (request.signal.aborted || !this.isConnected) return;
      this.image = image;
      loading.finish();
    } catch {
      if (this.imageRequest === request && this.isConnected) {
        this.imageError = true;
        loading.fail();
      }
    } finally {
      clearTimeout(deadline);
      if (this.imageRequest === request) {
        this.imageLoading = false;
        this.requestUpdate();
      }
    }
  }

  private change(values: Partial<StampText>, userEdit = true) {
    if (this.imageTransform) return;
    if (userEdit && values.fill !== undefined) this.pendingSelectionColor = undefined;
    if (userEdit && !this.pendingDraft) this.draftEnabled = true;
    if (values.font && values.weight === undefined)
      values = { ...values, weight: stampFont(values.font)?.weight || 900 };
    this.settings = copyStampText({ ...this.settings, ...values });
    this.layers = this.layers.map((layer) =>
      layer.id === this.activeLayerId
        ? {
            ...layer,
            settings: copyStampText(this.settings),
            localFontLabel: values.font ? undefined : layer.localFontLabel,
            colorCharacter: this.colorCharacter,
            backgroundCharacter: this.backgroundCharacter,
            colorWasChosen: this.colorWasChosen,
          }
        : layer,
    );
    if (this.exportState !== "saving") this.exportState = "";
  }

  private startFontProgress(): LoadingReporter {
    this.fontProgress?.cancel();
    return (this.fontProgress = beginLoading(this.t("font")));
  }
  private finishFontProgress(progress: LoadingReporter) {
    progress.finish();
    if (this.fontProgress === progress) this.fontProgress = undefined;
  }
  private async refreshFont() {
    const sequence = ++this.fontSequence;
    this.preparedFont = "";
    clearTimeout(this.glyphTimer);
    this.fontLoading = true;
    this.fontError = false;
    const loading = this.startFontProgress();
    try {
      await loadStampFont(this.settings, this.fallbackFont);
      if (sequence === this.fontSequence) this.preparedFont = this.settings.font;
    } catch {
      if (sequence === this.fontSequence && this.isConnected) this.fontError = true;
    } finally {
      this.finishFontProgress(loading);
      if (sequence === this.fontSequence && this.isConnected) {
        this.fontLoading = false;
        this.prepareGlyphs();
        this.schedulePaint();
      }
    }
  }

  private schedulePaint() {
    if (!this.isConnected || this.paintFrame) return;
    this.paintFrame = requestAnimationFrame(() => {
      this.paintFrame = 0;
      if (this.isConnected) this.paint();
    });
  }
  /** New unicode-range glyphs prepare quietly; typing never replaces the preview with a loading surface. */
  private prepareGlyphs() {
    if (this.preparedFont !== this.settings.font || isStampFontReady(this.settings, this.fallbackFont)) return;
    clearTimeout(this.glyphTimer);
    const sequence = this.fontSequence;
    this.glyphTimer = window.setTimeout(async () => {
      const settings = { ...this.settings };
      try {
        await loadStampFont(settings, this.fallbackFont);
        if (sequence === this.fontSequence && this.isConnected) {
          this.fontError = false;
          this.schedulePaint();
        }
      } catch {
        if (sequence === this.fontSequence && this.isConnected) this.fontError = true;
      }
    }, 100);
  }

  private paint() {
    const canvas = this.querySelector<HTMLCanvasElement>("canvas");
    if (!canvas) return;
    const width = 512,
      height = 512;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (!this.image) {
      canvas.getContext("2d")?.clearRect(0, 0, width, height);
      return;
    }
    const overflow = drawStamp(
      canvas,
      this.image,
      this.layers,
      this.fallbackFont,
      getComputedStyle(this).getPropertyValue("--md-sys-color-primary").trim(),
      this.activeLayerId,
      this.effectiveSize,
    );
    if (this.staticPreview) { this.staticPreview = false; canvas.style.backgroundImage = ""; }
    if (this.textOverflow !== overflow) this.textOverflow = overflow;
  }

  private beginPointerDrag(event: PointerEvent, canvas: HTMLCanvasElement, drag: NonNullable<StampMaker["drag"]>) {
    this.drag = drag;
    this.dragCanvas = canvas;
    if (event.cancelable) event.preventDefault();
    // Focusing a canvas can close the on-screen keyboard and change the touch coordinate system.
    if (event.pointerType === "mouse") canvas.focus({ preventScroll: true });
    window.addEventListener("pointermove", this.windowPointerMove, { capture: true, passive: false });
    window.addEventListener("pointerup", this.windowPointerEnd, { capture: true, passive: false });
    window.addEventListener("pointercancel", this.windowPointerEnd, { capture: true, passive: false });
    window.addEventListener("blur", this.windowDragBlur);
    // Native capture is useful, but a rejected/lost capture must not erase an active drag.
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {}
  }
  private endPointerDrag() {
    const canvas = this.dragCanvas,
      id = this.drag?.pointer;
    this.drag = undefined;
    this.dragCanvas = undefined;
    window.removeEventListener("pointermove", this.windowPointerMove, true);
    window.removeEventListener("pointerup", this.windowPointerEnd, true);
    window.removeEventListener("pointercancel", this.windowPointerEnd, true);
    window.removeEventListener("blur", this.windowDragBlur);
    if (canvas) {
      canvas.style.cursor = "grab";
      try {
        if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      } catch {}
    }
  }
  private pointerPoint(event: PointerEvent) {
    const canvas = this.dragCanvas || (event.currentTarget as HTMLCanvasElement);
    const rect = canvas.getBoundingClientRect();
    return {
      canvas,
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  }

  private pointerDown(event: PointerEvent) {
    if (!this.interactive || this.drag || (event.pointerType === "mouse" && event.button !== 0)) return;
    const { canvas, x, y } = this.pointerPoint(event);
    const rotation = hitStampRotationHandle(
      canvas,
      this.image!,
      this.settings,
      this.fallbackFont,
      x,
      y,
      this.imageTransform,
      this.effectiveSize,
    );
    if (rotation) {
      this.beginPointerDrag(event, canvas, {
        pointer: event.pointerId,
        x,
        y,
        startX: (this.imageTransform || this.settings).x,
        startY: (this.imageTransform || this.settings).y,
        rotate: { ...rotation, pointerX: x, pointerY: y },
      });
      canvas.style.cursor = "grabbing";
      return;
    }
    if (!this.imageTransform) {
      const handle = hitStampTextHandle(canvas, this.settings, this.fallbackFont, x, y);
      if (handle) {
        const geometry = stampTextFrameGeometry(canvas, this.settings, this.fallbackFont);
        this.beginPointerDrag(event, canvas, {
          pointer: event.pointerId,
          x,
          y,
          startX: this.settings.x,
          startY: this.settings.y,
          resize: { ...geometry, pointerX: x, pointerY: y, handle },
        });
        canvas.style.cursor = stampResizeCursor(handle, this.settings.rotation);
        return;
      }
    }
    const hit = hitStampLayer(canvas, this.layers, this.fallbackFont, x, y, this.image, this.effectiveSize);
    if (!hit) return;
    if (hit !== this.activeLayerId) this.selectLayer(hit);
    this.beginPointerDrag(event, canvas, {
      pointer: event.pointerId,
      x,
      y,
      startX: (this.imageTransform || this.settings).x,
      startY: (this.imageTransform || this.settings).y,
    });
  }

  private pointerMove(event: PointerEvent) {
    const { canvas, x, y } = this.pointerPoint(event);
    if (!this.drag) {
      const rotation =
        this.interactive && this.image
          ? hitStampRotationHandle(
              canvas,
              this.image,
              this.settings,
              this.fallbackFont,
              x,
              y,
              this.imageTransform,
              this.effectiveSize,
            )
          : undefined;
      if (rotation) {
        canvas.style.cursor = "grab";
        return;
      }
      const handle =
        this.interactive && !this.imageTransform
          ? hitStampTextHandle(canvas, this.settings, this.fallbackFont, x, y)
          : undefined;
      canvas.style.cursor = handle ? stampResizeCursor(handle, this.settings.rotation) : "grab";
      return;
    }
    if (this.drag.pointer !== event.pointerId) return;
    if (this.drag.rotate) {
      if (Math.hypot(x - this.drag.rotate.centerX, y - this.drag.rotate.centerY) < 1) return;
      this.changePosition({ rotation: rotateStampLayer(this.drag.rotate, x, y) });
      return;
    }
    if (this.drag.resize) {
      this.change(resizeStampFrame(this.drag.resize, x, y, canvas.width, canvas.height));
      return;
    }
    this.changePosition({
      x: clampPosition(this.drag.startX + ((x - this.drag.x) / canvas.width) * 100),
      y: clampPosition(this.drag.startY + ((y - this.drag.y) / canvas.height) * 100),
    });
  }

  private pointerEnd(event: PointerEvent) {
    if (this.drag?.pointer === event.pointerId) this.endPointerDrag();
  }

  private canvasKey(event: KeyboardEvent) {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!direction || !this.interactive) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    this.changePosition({
      x: clampPosition((this.imageTransform || this.settings).x + direction[0] * step),
      y: clampPosition((this.imageTransform || this.settings).y + direction[1] * step),
    });
  }

  private async exportPng() {
    if (!this.ready || !this.image || this.exportState === "saving" || this.communityState === "saving") return;
    const image = this.image;
    const layers = this.layers.map((layer) => ({
      ...layer,
      image: layer.image ? { ...layer.image } : undefined,
      settings: copyStampText(layer.settings),
    }));
    const fallback = this.fallbackFont;
    const resourceName = `${this.choice?.resourceName || "stamp"}${this.mode === "original" && this.originalVariant ? `-${this.originalVariant.language}` : ""}`;
    const sourceSize = this.effectiveSize;
    if (!sourceSize) return;
    const requestedSize = this.outputWidth;
    this.exportState = "saving";
    this.exportFonts = new Set(layers.filter((layer) => !layer.image).map((layer) => layer.settings.font));
    try {
      const { width, height } = stampOutputSize(sourceSize, requestedSize);
      await Promise.all(layers.filter((layer) => !layer.image).map((layer) => loadStampFont(layer.settings, fallback)));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      drawStamp(canvas, image, layers, fallback, undefined, undefined, sourceSize);
      await downloadBlob(await canvasToPngBlob(canvas), `${resourceName}-${width}x${height}.png`);
      this.exportState = "saved";
    } catch {
      this.exportState = "failed";
    } finally {
      this.exportFonts.clear();
    }
  }

  private async prepareCommunityPost() {
    if (!this.ready || !this.image || !this.effectiveSize || this.communityState === "saving" || this.exportState === "saving") return;
    this.communityState = "saving";
    this.saveDraft();
    this.exportFonts = new Set(this.layers.filter((layer) => !layer.image).map((layer) => layer.settings.font));
    try {
      const href = await prepareStampCommunityPost(
        this.image, this.layers, this.fallbackFont, this.effectiveSize,
        this.locale, `${this.choice?.resourceName || "stamp"}-512x512.png`,
      );
      if (this.isConnected) {
        this.saveDraft();
        window.location.assign(href);
      }
      this.communityState = "";
    } catch {
      this.communityState = "failed";
    } finally {
      this.exportFonts.clear();
    }
  }

  private async importFont(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const sequence = ++this.fileSequence;
    this.fontLoading = true;
    this.fontError = false;
    const loading = this.startFontProgress();
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error("Font file is too large");
      const face = new FontFace(`StampMakerLocal${crypto.randomUUID()}`, await file.arrayBuffer());
      await face.load();
      if (sequence !== this.fileSequence || !this.isConnected) return;
      const font = registerImportedFont(face, file.name);
      this.importedFaces.push(face);
      if (this.importedFaces.length > 16) {
        const unused = this.importedFaces.find(
          (item) =>
            item !== face &&
            !this.layers.some((layer) => layer.settings.font === item.family) &&
            !this.exportFonts.has(item.family),
        );
        if (unused) {
          removeImportedFont(unused);
          this.importedFaces = this.importedFaces.filter((item) => item !== unused);
          this.importedFonts = this.importedFonts.filter((item) => item.family !== unused.family);
        } else {
          removeImportedFont(face);
          this.importedFaces = this.importedFaces.filter((item) => item !== face);
          throw new Error("Imported font capacity reached");
        }
      }
      this.importedFonts = [...this.importedFonts, font];
      await this.updateComplete;
      if (sequence === this.fileSequence && this.isConnected) this.change({ font: font.family });
    } catch {
      if (sequence === this.fileSequence && this.isConnected) this.fontError = true;
    } finally {
      this.finishFontProgress(loading);
      if (sequence === this.fileSequence && this.isConnected) this.fontLoading = false;
    }
  }

  private selectLayer(id: string) {
    if (id !== this.activeLayerId) this.endPointerDrag();
    const layer = this.layers.find((item) => item.id === id);
    if (!layer) return;
    this.activeLayerId = id;
    if (layer.image) return;
    this.colorCharacter = layer.colorCharacter;
    this.backgroundCharacter = layer.backgroundCharacter;
    this.colorWasChosen = layer.colorWasChosen;
    this.settings = copyStampText(layer.settings);
  }
  private async addLayer(duplicate = false) {
    if (this.textLayerCount >= 12 || (duplicate && this.imageTransform)) return;
    this.draftEnabled = true;
    const layer = createStampLayer(
      duplicate
        ? this.settings
        : {
            ...(this.imageTransform ? defaultStampText() : this.settings),
            text: "",
            background: undefined,
          },
    );
    layer.colorCharacter = this.imageTransform ? "custom" : this.colorCharacter;
    layer.colorWasChosen = !this.imageTransform && this.colorWasChosen;
    if (duplicate) {
      layer.backgroundCharacter = this.backgroundCharacter;
      layer.settings.x = clampPosition(layer.settings.x + 3);
      layer.settings.y = clampPosition(layer.settings.y + 3);
    }
    this.layers = [...this.layers, layer];
    await this.updateComplete;
    this.selectLayer(layer.id);
  }
  private deleteLayer() {
    if (this.imageTransform || this.textLayerCount <= 1) return;
    this.draftEnabled = true;
    const index = this.layers.findIndex((item) => item.id === this.activeLayerId);
    this.layers = this.layers.filter((item) => item.id !== this.activeLayerId);
    this.selectLayer(this.layers[Math.min(index, this.layers.length - 1)].id);
  }
  private moveLayer(direction: number) {
    const index = this.layers.findIndex((item) => item.id === this.activeLayerId),
      next = index + direction;
    if (next < 0 || next >= this.layers.length) return;
    this.draftEnabled = true;
    const layers = [...this.layers];
    [layers[index], layers[next]] = [layers[next], layers[index]];
    this.layers = layers;
  }
  private changeBackground(values: Partial<NonNullable<StampText["background"]>>) {
    this.change({
      background: {
        color: "#ffffff",
        alpha: 0,
        padding: 0,
        radius: 0.5,
        ...this.settings.background,
        ...values,
      },
    });
  }
  private chooseBackgroundColor(id: string) {
    this.backgroundCharacter = id;
    const character = this.characterColors.find((item) => item.id === id);
    this.changeBackground(character ? { color: character.color } : {});
  }
  private backgroundSlider(key: "alpha" | "padding" | "radius", max: number, step = 1) {
    const value = this.settings.background?.[key] || 0;
    const scale = key === "alpha" ? 1 : 512 / 100;
    const labels = {
      alpha: "backgroundAlpha",
      padding: "backgroundPadding",
      radius: "backgroundRadius",
    };
    return html`
      <label class="stamp-maker__slider">
        <span>
          ${this.t(labels[key])}
          <output>${Math.round(value * scale * 10) / 10}${key === "alpha" ? "%" : " px"}</output>
        </span>
        <md-slider
          class="md3-slider"
          aria-label=${this.t(labels[key])}
          min="0"
          max=${max * scale}
          step=${key === "alpha" ? step : 0.5}
          .value=${value * scale}
          @input=${(event: Event) => this.changeBackground({ [key]: Number((event.target as ValueControl).value) / scale })}
        ></md-slider>
      </label>
    `;
  }

  private resetText() {
    if (this.imageTransform) {
      this.changeImage({ x: 50, y: 50, scale: 100, rotation: 0 });
      return;
    }
    this.colorWasChosen = false;
    this.colorCharacter = "custom";
    this.backgroundCharacter = "custom";
    this.change({ ...defaultStampText(), text: this.settings.text });
    this.defaultCharacterColor();
  }

  private get defaultImageLanguage() {
    return this.locale === "zh-CN" ? "zh-Hans" : this.locale === "zh-TW" ? "zh-Hant" : this.locale;
  }
  private selectImageLanguage(language: string) {
    this.pickerBrowsingLocale = language || this.defaultImageLanguage;
  }

  private async openChooser() {
    this.pickerBrowsingLocale = this.imageLanguage || this.defaultImageLanguage;
    this.pickerOriginal = this.mode === "original";
    this.retainPickerFilters();
    await this.updateComplete;
    if (!this.gbpStamps) void this.loadGbpStamps();
    this.chooserOpener = this.querySelector<HTMLElement>("[data-open-stamps]") || undefined;
    this.querySelector<HTMLDialogElement>("dialog")?.showModal();
  }

  private select(stamp: StampChoice) {
    const mode = this.pickerOriginal ? "original" : "textless";
    const language = this.pickerBrowsingLocale || this.defaultImageLanguage;
    const changed = this.mode !== mode || this.selected !== stamp.id || this.choice?.sources[0] !== stamp.sources[0];
    const languageChanged = (mode === "original" || stamp.game === "gbp") && this.imageLanguage !== language;
    if (changed) {
      this.pendingDraft = undefined;
      this.preserveDraftColors = false;
      this.draftEnabled = true;
      this.draftSourceMissing = false;
      this.manualImageLanguage = true;
      this.mode = mode;
      this.imageLanguage = language;
      this.selected = stamp.id;
      this.applyStampTextColor(stamp);
    } else if (languageChanged) {
      this.manualImageLanguage = true;
      this.imageLanguage = language;
    }
    this.querySelector<HTMLDialogElement>("dialog")?.close();
  }

  private slider(key: "size" | "rotation" | "strokeWidth", min: number, max: number, step = 1) {
    const sourceWidth = 512;
    const pixels = key === "size" || key === "strokeWidth";
    const displayed = pixels ? (this.settings[key] * sourceWidth) / 100 : this.settings[key];
    return html`
      <label class="stamp-maker__slider">
        <span>
          ${this.t(key)}
          <output>
            ${pixels ? (key === "size" ? Math.round(displayed) : Math.round(displayed * 10) / 10) : displayed}${pixels ? " px" : key === "rotation" ? "°" : "%"}
          </output>
        </span>
        <md-slider
          class="md3-slider"
          aria-label=${this.t(key)}
          min=${pixels ? (key === "size" ? Math.max(1, Math.round((min * sourceWidth) / 100)) : (min * sourceWidth) / 100) : min}
          max=${pixels ? (max * sourceWidth) / 100 : max}
          step=${pixels ? (key === "size" ? 1 : 0.5) : step}
          .value=${displayed}
          @input=${(event: Event) => this.change({ [key]: Number((event.target as ValueControl).value) * (pixels ? 100 / sourceWidth : 1) })}
        ></md-slider>
      </label>
    `;
  }

  private get textFrameDimensions() {
    if (this.settings.frame)
      return { width: (512 * this.settings.frame.width) / 100, height: (512 * this.settings.frame.height) / 100 };
    const canvas = this.querySelector?.<HTMLCanvasElement>("canvas");
    if (canvas) {
      const geometry = stampTextFrameGeometry(canvas, this.settings, this.fallbackFont);
      return { width: geometry.width, height: geometry.height };
    }
    return { width: 204.8, height: 92.16 };
  }

  private positionSlider(axis: "x" | "y") {
    const value = (this.imageTransform || this.settings)[axis];
    return html`
      <label class="stamp-maker__slider">
        <span>
          ${this.t(axis)}
          <output>${Math.round(value * 10) / 10}%</output>
        </span>
        <md-slider
          class="md3-slider"
          aria-label=${this.t(axis)}
          min="0"
          max="100"
          step="0.5"
          .value=${value}
          @input=${(event: Event) => this.changePosition({ [axis]: clampPosition(Number((event.target as ValueControl).value)) })}
        ></md-slider>
      </label>
    `;
  }

  private imageSlider(key: "scale" | "rotation", min: number, max: number) {
    const value = this.imageTransform![key];
    return html`
      <label class="stamp-maker__slider">
        <span>
          ${this.t(key === "scale" ? "imageScale" : "rotation")}
          <output>${value}${key === "scale" ? "%" : "°"}</output>
        </span>
        <md-slider
          class="md3-slider"
          aria-label=${this.t(key === "scale" ? "imageScale" : "rotation")}
          min=${min}
          max=${max}
          step="1"
          .value=${value}
          @input=${(event: Event) => this.changeImage({ [key]: Math.max(min, Math.min(max, Number((event.target as ValueControl).value))) })}
        ></md-slider>
      </label>
    `;
  }

  private renderSourceControls() {
    return html`
        <div class="stamp-maker__source field-stack">
          <div class="stamp-maker__row">
            <button
              class="button button--tonal"
              type="button"
              data-open-stamps
              @click=${this.openChooser}
              ?disabled=${!this.gbpStamps && (this.catalogLoading || this.catalogError)}
            >
              ${icon("image", 20)}
              <span>${this.t("choose")}</span>
            </button>
            <span class="stamp-maker__chosen">${this.choice?.label || ""}</span>

            <div class="stamp-maker__layer-menu">
              <button
                class="icon-button"
                id=${this.draftMenuId}
                type="button"
                aria-label=${this.t("draftActions")}
                title=${this.t("draftActions")}
                aria-haspopup="menu"
                @click=${() => {
                  const menu = this.querySelector<HTMLElement & { open: boolean }>("md-menu[data-draft-menu]");
                  if (menu) menu.open = !menu.open;
                }}
              >
                ${icon("history", 24)}
              </button>
              <md-menu data-draft-menu anchor=${this.draftMenuId} positioning="popover">
                <md-menu-item ?disabled=${!this.hasDraft} @click=${this.restoreDraft}>
                  <div slot="headline">${this.t("restoreDraft")}</div>
                </md-menu-item>
                <md-menu-item ?disabled=${!this.hasDraft} @click=${this.clearDraft}>
                  <div slot="headline">${this.t("clearDraft")}</div>
                </md-menu-item>
              </md-menu>
            </div>
          </div>
        </div>

    `;
  }

  private renderPreview() {
    return html`
        <div class="stamp-maker__preview-pane">
          <div
            class="stamp-maker__preview"
            aria-busy=${String(this.catalogLoading || this.imageLoading || this.fontLoading)}
          >
            <canvas
              width="512"
              height="512"
              style=${`touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none${this.staticPreview ? `;background-image:url(${JSON.stringify(this.choice?.sources[0] || "")});background-size:contain;background-position:center;background-repeat:no-repeat` : ""}`}
              tabindex="0"
              role="img"
              aria-label=${this.t("preview")}
              @pointerdown=${this.pointerDown}
              @pointermove=${this.pointerMove}
              @pointerup=${this.pointerEnd}
              @pointercancel=${this.pointerEnd}
              @keydown=${this.canvasKey}
            ></canvas>
            ${
              (this.catalogError && this.choice?.game !== "gbp") || this.imageError
                ? html`
                    <div class="stamp-maker__overlay">
                      <p role="alert">${this.t("loadFailed")}</p>
                      <button
                        type="button"
                        class="button button--tonal"
                        @click=${() => (this.catalogError && this.choice?.game !== "gbp" ? this.loadCatalog() : this.loadImage())}
                      >
                        ${this.t("retry")}
                      </button>
                    </div>
                  `
                : nothing
            }
          </div>
        </div>

    `;
  }

  private renderLayerControls() {
    return html`
          <div class="stamp-maker__layer-row">
            <md-outlined-select
              label=${this.t("layer")}
              .value=${this.activeLayerId}
              .displayText=${this.layerLabel(this.layers.find((layer) => layer.id === this.activeLayerId)!)}
              @change=${(event: Event) => this.selectLayer(String((event.target as ValueControl).value))}
            >
              ${[...this.layers].reverse().map(
                (layer) => html`
                  <md-select-option value=${layer.id}>
                    <div slot="headline">${this.layerLabel(layer)}</div>
                  </md-select-option>
                `,
              )}
            </md-outlined-select>
            ${iconButton({ label: this.t("addLayer"), icon: "add", disabled: this.textLayerCount >= 12, onClick: () => this.addLayer() })}
            <div class="stamp-maker__layer-menu">
              <button
                class="icon-button"
                id=${this.layerMenuId}
                type="button"
                aria-label=${this.t("layerActions")}
                aria-haspopup="menu"
                @click=${() => {
                  const menu = this.querySelector<HTMLElement & { open: boolean }>("md-menu[data-layer-menu]");
                  if (menu) menu.open = !menu.open;
                }}
              >
                ${icon("more_vert", 24)}
              </button>
              <md-menu data-layer-menu anchor=${this.layerMenuId} positioning="popover">
                <md-menu-item
                  ?disabled=${!!this.imageTransform || this.textLayerCount >= 12}
                  @click=${() => this.addLayer(true)}
                >
                  <div slot="headline">${this.t("duplicateLayer")}</div>
                </md-menu-item>
                <md-menu-item ?disabled=${!!this.imageTransform || this.textLayerCount <= 1} @click=${this.deleteLayer}>
                  <div slot="headline">${this.t("deleteLayer")}</div>
                </md-menu-item>
                <md-menu-item
                  ?disabled=${this.layers.at(-1)?.id === this.activeLayerId}
                  @click=${() => this.moveLayer(1)}
                >
                  <div slot="headline">${this.t("bringForward")}</div>
                </md-menu-item>
                <md-menu-item ?disabled=${this.layers[0]?.id === this.activeLayerId} @click=${() => this.moveLayer(-1)}>
                  <div slot="headline">${this.t("sendBackward")}</div>
                </md-menu-item>
                <md-menu-item @click=${this.resetText}><div slot="headline">${this.t("reset")}</div></md-menu-item>
              </md-menu>
            </div>
          </div>

    `;
  }

  private setSectionExpanded(section: "font" | "style" | "background", expanded: boolean) {
    if (this.expandedSections[section] === expanded) return;
    this.expandedSections = { ...this.expandedSections, [section]: expanded };
  }

  private renderLayerSettings() {
    const frame = this.textFrameDimensions;
    return html`
          ${
            this.imageTransform
              ? html`
                  <div class="field-stack">
                    ${this.positionSlider("x")}${this.positionSlider("y")}
                    ${iconButton({ label: this.t("center"), icon: "center_focus_strong", onClick: () => this.changePosition({ x: 50, y: 50 }) })}
                  </div>
                  ${this.imageSlider("scale", 10, 300)}${this.imageSlider("rotation", -180, 180)}
                `
              : html`
                  <md-outlined-text-field
                    type="textarea"
                    rows="2"
                    maxlength="500"
                    label=${this.t("text")}
                    ?error=${!!(this.settings.frame && this.textOverflow)}
                    title=${this.settings.frame && this.textOverflow ? this.t("frameOverflow") : nothing}
                    .value=${live(this.settings.text)}
                    @input=${(event: Event) => this.change({ text: String((event.target as ValueControl).value).slice(0, 500) })}
                  ></md-outlined-text-field>
                  ${accordion({
                    id: `${this.sectionId}-font`,
                    label: this.t("font"),
                    leading: icon("text_fields", 20),
                    expanded: this.expandedSections.font,
                    onExpandedChange: (expanded) => this.setSectionExpanded("font", expanded),
                    content: html`<div class="field-stack">
                  ${segmented({
                    label: this.t("writingMode"),
                    value: this.settings.writingMode,
                    options: [
                      { value: "horizontal", label: this.t("horizontal") },
                      { value: "vertical-rl", label: `${this.t("vertical")} ←` },
                      { value: "vertical-lr", label: `${this.t("vertical")} →` },
                    ],
                    onSelect: (writingMode) =>
                      this.change({
                        writingMode,
                        ...(writingMode !== "horizontal" && this.settings.y === 18 ? { y: 50 } : {}),
                      }),
                    grow: true,
                  })}
                  <div class="stamp-maker__font-row">
                    <md-outlined-select
                      label=${this.t("font")}
                      .value=${this.settings.font}
                      @change=${(event: Event) => this.change({ font: String((event.target as ValueControl).value) })}
                    >
                      <md-select-option value="auto"><div slot="headline">${this.t("fontAuto")}</div></md-select-option>
                      ${[...STAMP_FONTS, ...this.importedFonts].map(
                        (font) => html`
                          <md-select-option value=${font.family}>
                            <div slot="headline">
                              ${font.family.startsWith("Noto ") ? `${this.t(font.family.startsWith("Noto Sans") ? "fontSans" : "fontSerif")} ${font.family.split(" ")[2]}` : font.family === "Pretendard SemiBold" ? this.t("fontPretendard") : font.label}
                            </div>
                          </md-select-option>
                        `,
                      )}
                    </md-outlined-select>
                    ${iconButton({ label: this.t("importFont"), icon: "upload_file", onClick: () => this.querySelector<HTMLInputElement>("input[data-font-file]")?.click() })}
                    <input
                      hidden
                      data-font-file
                      type="file"
                      accept=".woff2,.woff,.ttf,.otf"
                      @change=${this.importFont}
                    />
                  </div>
                  ${
                    stampFont(this.settings.font)?.weightRange
                      ? html`
                          <label class="stamp-maker__slider">
                            <span>
                              ${this.t("fontWeight")}
                              <output>${this.settings.weight || stampFont(this.settings.font)!.weight}</output>
                            </span>
                            <md-slider
                              class="md3-slider"
                              aria-label=${this.t("fontWeight")}
                              min=${stampFont(this.settings.font)!.weightRange![0]}
                              max=${stampFont(this.settings.font)!.weightRange![1]}
                              step="100"
                              .value=${this.settings.weight || stampFont(this.settings.font)!.weight}
                              @input=${(event: Event) => this.change({ weight: Number((event.target as ValueControl).value) })}
                            ></md-slider>
                          </label>
                        `
                      : nothing
                  }
                    </div>`,
                  })}
                  ${this.slider("size", 3, 25, 0.5)}
                  <md-outlined-select
                    aria-label=${`${this.t("fill")} ${this.settings.fill}`}
                    label=${this.t("fill")}
                    .value=${this.colorCharacter}
                    @change=${(event: Event) => this.chooseCharacterColor(String((event.target as ValueControl).value))}
                  >
                    <span
                      slot="leading-icon"
                      class="stamp-maker__color-swatch"
                      style=${`background:${this.settings.fill}`}
                      aria-hidden="true"
                    ></span>
                    ${this.characterColors.map(
                      (character) => html`
                        <md-select-option value=${character.id}>
                          <span slot="start" class="stamp-maker__character-color">
                            ${
                              character.image
                                ? html`
                                    <img src=${character.image} alt="" width="28" height="28" />
                                  `
                                : nothing
                            }
                            <i style=${`background:${character.color}`}></i>
                          </span>
                          <div slot="headline">${character.name}</div>
                          <div slot="supporting-text">${character.color}</div>
                        </md-select-option>
                      `,
                    )}
                    <md-select-option value="custom">
                      <div slot="headline">${this.t("customColor")}</div>
                    </md-select-option>
                  </md-outlined-select>
                  ${
                    this.colorCharacter === "custom"
                      ? html`
                          <label class="stamp-maker__custom-color">
                            ${this.t("fill")}
                            ${pickerField("", html`<input
                              type="color"
                              aria-label=${this.t("fill")}
                              .value=${this.settings.fill}
                              @input=${(event: Event) => {
                                this.colorWasChosen = true;
                                this.change({
                                  fill: (event.target as HTMLInputElement).value,
                                });
                              }}
                            />`)}
                          </label>
                        `
                      : nothing
                  }
                  ${accordion({
                    id: `${this.sectionId}-style`,
                    label: this.t("positionStyle"),
                    leading: icon("tune", 20),
                    expanded: this.expandedSections.style,
                    onExpandedChange: (expanded) => this.setSectionExpanded("style", expanded),
                    content: html`<div class="field-stack">
                    <div class="field-stack">
                      ${this.positionSlider("x")}${this.positionSlider("y")}
                      ${iconButton({ label: this.t("center"), icon: "center_focus_strong", onClick: () => this.changePosition({ x: 50, y: 50 }) })}
                    </div>
                    <div class="stamp-maker__row stamp-maker__position">
                      ${(["width", "height"] as const).map(
                        (axis) => html`
                          <md-outlined-text-field
                            type="number"
                            inputmode="decimal"
                            min=${(512 * STAMP_FRAME_MIN) / 100}
                            max="512"
                            step="1"
                            label=${this.t(axis === "width" ? "frameWidth" : "frameHeight")}
                            suffix-text="px"
                            .value=${live(String(Math.round(frame[axis] * 10) / 10))}
                            @input=${(event: Event) => {
                              const value = String((event.target as ValueControl).value);
                              if (value.trim())
                                this.change({
                                  frame: {
                                    width: (frame.width * 100) / 512,
                                    height: (frame.height * 100) / 512,
                                    [axis]: clampFramePercent((Number(value) * 100) / 512),
                                  },
                                });
                            }}
                          ></md-outlined-text-field>
                        `,
                      )}
                      ${iconButton({ label: this.t("frameAuto"), icon: "fit_screen", onClick: () => this.change({ frame: undefined }) })}
                    </div>
                    ${this.slider("rotation", -180, 180)}
                    <div class="stamp-maker__row stamp-maker__colors">
                      <label>
                        ${this.t("stroke")}
                        ${pickerField("", html`<input
                          type="color"
                          aria-label=${this.t("stroke")}
                          .value=${this.settings.stroke}
                          @input=${(event: Event) => this.change({ stroke: (event.target as HTMLInputElement).value })}
                        />`)}
                      </label>
                    </div>
                    ${this.slider("strokeWidth", 0, 4, 0.1)}
                    ${accordion({
                      id: `${this.sectionId}-background`,
                      label: this.t("background"),
                      expanded: this.expandedSections.background,
                      onExpandedChange: (expanded) => this.setSectionExpanded("background", expanded),
                      content: html`<div class="field-stack">
                      ${segmented({
                        label: this.t("background"),
                        value: (this.settings.background?.alpha || 0) > 0 ? "on" : "off",
                        options: [
                          { value: "off", label: this.t("noBackground") },
                          { value: "on", label: this.t("background") },
                        ],
                        onSelect: (value) => this.changeBackground({ alpha: value === "on" ? 100 : 0 }),
                      })}
                      ${
                        (this.settings.background?.alpha || 0) > 0
                          ? html`
                              <md-outlined-select
                                label=${this.t("backgroundColor")}
                                .value=${this.backgroundCharacter}
                                @change=${(event: Event) => this.chooseBackgroundColor(String((event.target as ValueControl).value))}
                              >
                                <span
                                  slot="leading-icon"
                                  class="stamp-maker__color-swatch"
                                  style=${`background:${this.settings.background!.color}`}
                                  aria-hidden="true"
                                ></span>
                                ${this.characterColors.map(
                                  (character) => html`
                                    <md-select-option value=${character.id}>
                                      <span slot="start" class="stamp-maker__character-color">
                                        ${
                                          character.image
                                            ? html`
                                                <img src=${character.image} alt="" width="28" height="28" />
                                              `
                                            : nothing
                                        }
                                        <i style=${`background:${character.color}`}></i>
                                      </span>
                                      <div slot="headline">${character.name}</div>
                                    </md-select-option>
                                  `,
                                )}
                                <md-select-option value="custom">
                                  <div slot="headline">${this.t("customColor")}</div>
                                </md-select-option>
                              </md-outlined-select>
                              ${
                                this.backgroundCharacter === "custom"
                                  ? html`
                                      <label class="stamp-maker__custom-color">
                                        ${this.t("backgroundColor")}
                                        ${pickerField("", html`<input
                                          type="color"
                                          aria-label=${this.t("backgroundColor")}
                                          .value=${this.settings.background!.color}
                                          @input=${(event: Event) => this.changeBackground({ color: (event.target as HTMLInputElement).value })}
                                        />`)}
                                      </label>
                                    `
                                  : nothing
                              }
                              ${this.backgroundSlider("alpha", 100)}${this.backgroundSlider("padding", 12, 0.25)}${this.backgroundSlider("radius", 10, 0.25)}
                            `
                          : nothing
                      }
                      </div>`,
                    })}
                    </div>`,
                  })}
                `
          }

    `;
  }

  private renderExportControls() {
    return html`
          <div class="stamp-maker__row stamp-maker__export">
            <md-outlined-select
              label=${this.t("resolution")}
              .value=${this.outputWidth}
              .displayText=${`${this.outputWidth} px`}
              @change=${(event: Event) => (this.outputWidth = String((event.target as ValueControl).value))}
            >
              ${stampSizeOptions().map(
                (size) => html`
                  <md-select-option value=${size.value}>
                    <div slot="headline">${size.width} px</div>
                  </md-select-option>
                `,
              )}
            </md-outlined-select>
            <button
              class="button button--text stamp-maker__community"
              type="button"
              ?disabled=${!this.ready || this.communityState === "saving" || this.exportState === "saving"}
              aria-busy=${this.communityState === "saving" ? "true" : "false"}
              @click=${this.prepareCommunityPost}
            >
              ${icon("edit", 20)}
              <span>${this.t("communityPublish")}</span>
            </button>
            <button
              class="button button--filled"
              type="button"
              ?disabled=${!this.ready || this.exportState === "saving" || this.communityState === "saving"}
              @click=${this.exportPng}
            >
              ${icon("download", 20)}
              <span>${this.t("export")}</span>
            </button>
          </div>

    `;
  }

  private renderPickerGrid() {
    const relationships = new Map<string, ReturnType<typeof catalogCharacterRelationship>>();
    const selectedSource = this.choice?.sources[0];
    return stampGrid(this.pickerChoices.map(stamp => {
      const key = stamp.characterIds.join(",");
      let relation = relationships.get(key);
      if (key && !relation) {
        relation = catalogCharacterRelationship(stamp.characterIds, this.locale, id => this.characterRecord(id));
        relationships.set(key, relation);
      }
      return {
        title: stamp.label,
        titleLanguage: stamp.titleLanguage,
        subtitle: relation?.label ?? "",
        adornment: relation?.adornment,
        image: stamp.sources[0],
        serverMark: catalogServerMark(stamp.sourceEntry, this.locale),
        selected: stamp.id === this.selected && stamp.sources[0] === selectedSource,
        imageCandidates: stamp.sources,
        onOpen: () => this.select(stamp),
      };
    }));
  }

  private renderChooser() {
    return html`
        <dialog
          class="stamp-maker__chooser"
          aria-label=${this.t("choose")}
          @close=${() => {
            if (this.chooserOpener?.isConnected) this.chooserOpener.focus({ preventScroll: true });
          }}
          @pointerdown=${backdropPress}
          @click=${(event: MouseEvent) => {
            if (isBackdropClick(event)) (event.currentTarget as HTMLDialogElement).close();
          }}
        >
          ${chooserHeader({ title: this.t("choose"), filterLabel: clientText(this.locale, "common.actions.filter", "Filter"),
            filtersOpen: this.pickerFiltersOpen, toggleFilters: () => (this.pickerFiltersOpen = !this.pickerFiltersOpen),
            closeLabel: this.t("close"), close: () => this.querySelector<HTMLDialogElement>("dialog")?.close(),
            actions: filterChip({ label: this.t("original"), selected: this.pickerOriginal, onToggle: () => { this.pickerOriginal = !this.pickerOriginal; this.retainPickerFilters(); } }),
          })}
          ${guard(
            [this.gbpStamps, this.catalog, this.textless, this.mode, this.locale, this.imageLanguage, this.pickerBrowsingLocale, this.pickerOriginal, this.pickerFiltersOpen, this.pickerGames, this.pickerBand, this.pickerCharacter, this.bands, this.characters, this.selected],
            () => html`
              ${chooserFilters(this.pickerFiltersOpen, html`
              ${this.gbpStamps ? chooserGroup(clientText(this.locale, "common.fields.source"), html`
                ${stampGames.map((game) => filterChip({
                  label: game === "gbp" ? "GBP" : "Our Notes",
                  selected: this.pickerGames.includes(game),
                  onToggle: () => this.togglePickerGame(game),
                }))}
              `) : nothing}
              <div class="stamp-maker__picker-language">
                <div
                  class="settings-options stamp-maker__language-options"
                  role="radiogroup"
                  aria-label=${clientText(this.locale, "settings.labels.language")}
                >
                  ${Object.entries(STAMP_LANGUAGES)
                    .filter(([language]) =>
                      !!this.gbpStamps || this.originals.some((stamp) => stamp.variants.some((version) => version.language === language)),
                    )
                    .map(
                      ([language, option]) => html`
                        <label class="settings-option" title=${option.label}>
                          <input
                            type="radio"
                            name="stamp-variant-language"
                            value=${language}
                            .checked=${(this.pickerBrowsingLocale || this.defaultImageLanguage) === language}
                            aria-label=${option.label}
                            @change=${() => this.selectImageLanguage(language)}
                          />
                          <span class="settings-option__face" aria-hidden="true">
                            <span class="settings-option__image">
                              <img src=${option.flag} width="28" height="28" alt="" />
                            </span>
                          </span>
                          <span class="settings-option__tooltip" aria-hidden="true">${option.label}</span>
                          <span class="stamp-maker__variant-caption" aria-hidden="true">${option.label}</span>
                        </label>
                      `,
                    )}
                </div>
              </div>
                ${this.pickerGames.length ? html`
                ${chooserFacet({ label: clientText(this.locale, "catalog.fields.bands", "Bands"), allLabel: clientText(this.locale, "common.states.all", "All"), value: this.pickerBand,
                  options: this.pickerBands.map(({id,name,image})=>({value:id,label:name,image})),
                  change: value => { this.pickerBand = value; this.pickerCharacter = ""; } })}
                ${chooserFacet({ label: clientText(this.locale, "navigation.characters", "Characters"), allLabel: clientText(this.locale, "common.states.all", "All"), value: this.pickerCharacter,
                  options: this.pickerCharacters.map(({id,name,image})=>({value:id,label:name,image})), change: value => (this.pickerCharacter = value) })}
                ` : nothing}
              `)}
              <div class="browse__results stamp-maker__results">
                ${this.renderPickerGrid()}
              </div>
            `,
          )}
        </dialog>
    `;
  }

  render() {
    return html`
      <section class="stamp-maker" lang=${this.locale}>
        <div class="stamp-maker__stage">
          ${this.renderSourceControls()}
          ${this.renderPreview()}
          <div class="stamp-maker__output">${this.renderExportControls()}</div>
        </div>
        <section class="stamp-maker__editor" aria-label=${this.t("layer")}>
          ${this.renderLayerControls()}
          <div class="stamp-maker__inspector field-stack">${this.renderLayerSettings()}</div>
        </section>
        ${this.renderChooser()}
      </section>
    `;
  }

}

if (!customElements.get("stamp-maker")) customElements.define("stamp-maker", StampMaker);
