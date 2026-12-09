// L3 — GEB
// Input: Live2D collection payload or one model page, the Cubism web runtime and the viewer.
// Output: <live2d-workspace>: collection views, and the model studio (Model, Pose, Animation workspaces).
// Pos: [Map](L2-2.md); Live2D route owner; studio state lives in live2d-studio/.
// Effects/Dependencies: owns the viewer lifecycle, canvas gestures, app bar controls and search, model ZIP packaging; ViewerOutput composes the stage and owns media export.
import { pickerField } from "./ui/date-field";
import { normalizeSearchText } from "../lib/search-text";
import { unpublishedState } from "./ui/unpublished-state";
import { SPOILER_CONTENT_EVENT } from "../lib/spoiler-content";
import { isContentListed, isContentVisible } from "../lib/content-release";
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { hydrateWorkspace } from "./shared/hydrate-workspace";
import type { CubismModelMetadata } from "../lib/cubism-model-metadata";
import { readPageData } from "../lib/page-data";
import type { WorkspaceCollectionPayload } from "../lib/workspace-page-data";
import { navigationDocumentUrl } from "../lib/document-url";
import { downloadBlob } from "../lib/canvas-capture";
import { facet } from "./ui/facet";
import { collectionList, collectionTable, collectionView, viewSwitch, type CollectionView } from "./ui/collection-view";
import { LitElement, html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { catalogUrl, fetchJson, localizedText, preferredLocale, readPath, uiText } from "./shared/catalog";
import { collectionSkeleton, filterGroup, renderBrowse } from "./ui/browse";
import {
  modelTile,
  modelTitle,
  modelPreviewSources,
  subCharacterLabel,
  modelFacetValue,
  MODEL_METADATA_FACETS,
  live2dModelTypeLabel,
} from "./ui/model-tile";
import { EXPANDED, matches, watchMedia } from "./ui/media";
import { LazyImages } from "./ui/lazy-images";
import { PaneFocus } from "./ui/pane";
import { errorState, loadingState } from "./ui/state";
import { entityHref, parseEntitySelection, resourcePath, returnStateFromLocation } from "../lib/resource-route";
import { readReleaseServer } from "../lib/release-server";
import { compareLive2dModelKeys } from "../lib/model-name";
import { fetchCrossServerCatalogs } from "../lib/cross-server/fetch";
import { crossCatalogPresentation, type CrossCatalogPresentation } from "../lib/cross-server/presentation";
import { OFFICIAL_CATALOG_SERVERS, type OfficialCatalogServer } from "../lib/cross-server/catalog";
import { catalogServerMark, catalogServerBadge } from "./shared/server-availability";
import { openDetailLocation, updateEntityHeading, entityReturnHref } from "../lib/detail-navigation";
import type { Locale } from "@haneoka/i18n";
import { viewerBufferSize } from "./runtime/viewer-resolution";
import { CUBISM_CORE_URLS, loadCubismWebRuntime } from "../lib/cubism-runtime";
import type { CubismTextureVariant } from "@haneoka/vega-plugin-cubism";
import { loadingIndicator } from "./ui/loading-indicator";
import { StageFullscreen, StageGestures } from "./ui/stage-fullscreen";
import { appBarControls, setAppBarSearch } from "../lib/app-bar";
import { iconButton } from "./ui/controls";
import { separator } from "../lib/natural-text";
import { Live2DStudio } from "./live2d-studio/studio";
import { ViewerOutput } from "./live2d-studio/output";
import {
  dialogs,
  graphPanel,
  inspector,
  library,
  studioActions,
  studioIdentity,
  transport,
  type StudioView,
} from "./live2d-studio/panels";
import type { Parameter, Part, Viewer } from "./live2d-studio/viewer";
import "../styles/live2d-studio.css";

export type { Viewer } from "./live2d-studio/viewer";

/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  band: "catalog.fields.band",
  bands: "catalog.fields.bands",
  blink: "media.models.labels.blink",
  breath: "media.models.labels.breath",
  capture: "common.actions.capture",
  character: "catalog.fields.character",
  characters: "navigation.characters",
  costumeId: "media.models.labels.costumeId",
  error: "common.states.error",
  grid: "common.layout.grid",
  id: "common.fields.id",
  live: "catalog.songs.fields.live",
  live2d: "navigation.live2d",
  loading: "common.states.loading",
  loop: "common.actions.loop",
  model: "media.models.labels.model",
  no: "common.states.no",
  none: "common.states.none",
  order: "common.layout.order",
  pose: "media.models.labels.pose",
  preview: "common.actions.preview",
  quality: "media.models.labels.quality",
  sort: "common.actions.sort",
  subCharacter: "media.models.labels.subCharacter",
  sway: "media.models.labels.sway",
  table: "common.layout.table",
  title: "common.fields.title",
  type: "catalog.fields.type",
  view: "common.actions.view",
  yes: "common.states.yes",
  invalidModelPackage: "media.models.labels.invalidModelPackage",
  emptyModelResource: "media.models.labels.emptyModelResource",
};

type Value = Record<string, unknown>;
type PackagingProgress = {
  stage: "manifest" | "resources" | "archive";
  completed: number;
  total?: number;
  loadedBytes: number;
};
const STUDIO_OWNER = "live2d-studio";
const modelCollators = new Map<string, Intl.Collator>();

export class Live2DWorkspace extends LitElement implements StudioView {
  static properties = {
    locale: { type: String },
    entityId: { type: String, attribute: "entity-id" },
    previewSrc: { type: String, attribute: "preview-src" },
    phase: { state: true },
    modelPhase: { state: true },
    modelError: { state: true },
    packaging: { state: true },
    packagingProgress: { state: true },
    packagingError: { state: true },
    models: { state: true },
    selected: { state: true },
    detail: { state: true },
    paused: { state: true },
    breath: { state: true },
    blink: { state: true },
    sway: { state: true },
    stageFullscreen: { state: true },
    backgroundTransparent: { state: true },
    backgroundColor: { state: true },
    error: { state: true },
    view: { state: true },
    query: { state: true },
    sort: { state: true },
    order: { state: true },
    filtersOpen: { state: true },
    metaFilters: { state: true },
    bandFilter: { state: true },
    characterFilter: { state: true },
    typeFilter: { state: true },
    parameters: { state: true },
    parts: { state: true },
    modelScale: { state: true },
    offsetX: { state: true },
    offsetY: { state: true },
    lookX: { state: true },
    lookY: { state: true },
    docked: { state: true },
    exportOpen: { state: true },
  };
  declare packaging: boolean;
  declare locale: string;
  declare entityId: string;
  declare previewSrc: string;
  declare phase: "loading" | "ready" | "error";
  declare modelPhase: "idle" | "loading" | "ready" | "error";
  declare modelError: string;
  declare models: Value[];
  declare selected: string;
  declare detail: Value | null;
  declare paused: boolean;
  declare breath: boolean;
  declare blink: boolean;
  declare sway: boolean;
  declare stageFullscreen: boolean;
  declare backgroundTransparent: boolean;
  declare backgroundColor: string;
  declare error: string;
  declare view: CollectionView;
  declare query: string;
  declare sort: "id" | "title" | "type" | "character" | "band";
  declare order: "asc" | "desc";
  declare filtersOpen: boolean;
  declare metaFilters: Record<string, string>;
  declare docked: boolean;
  declare packagingProgress: PackagingProgress | null;
  declare packagingError: string;
  declare bandFilter: number;
  declare characterFilter: string;
  declare typeFilter: string;
  declare parameters: Parameter[];
  declare parts: Part[];
  declare modelScale: number;
  declare offsetX: number;
  declare offsetY: number;
  declare lookX: number;
  declare lookY: number;
  declare exportOpen: boolean;
  readonly studio: Live2DStudio = new Live2DStudio(this);
  readonly output: ViewerOutput = new ViewerOutput(this);
  private characters: Value[] = [];
  private unionModels?: CrossCatalogPresentation;
  private bands: Value[] = [];
  private viewer?: Viewer;
  private resizeObserver?: ResizeObserver;
  private generation = 0;
  private catalogAbortController?: AbortController;
  private selectionAbortController?: AbortController;
  private packagingAbortController?: AbortController;
  private releasedViewers = new WeakSet<Viewer>();
  private initialPartOpacities: Record<string, number> = {};
  private readonly paintedParts = new WeakMap<HTMLCanvasElement, string>();
  private thumbnailFrame = 0;
  private disposeSearch?: () => void;
  private dragging = false;
  private fullscreen = new StageFullscreen((active) => (this.stageFullscreen = active));
  /** Drag to pan, wheel and two-finger pinch to zoom: always on once the model is ready. */
  private gestures = new StageGestures({
    enabled: () => this.modelPhase === "ready",
    pan: (dx, dy) => {
      this.offsetX += dx;
      this.offsetY += dy;
      this.applyTransform();
    },
    zoom: (ratio, x, y) => {
      const scale = Math.min(4, Math.max(0.25, this.modelScale * ratio));
      const applied = scale / this.modelScale;
      this.offsetX = x - (x - this.offsetX) * applied;
      this.offsetY = y - (y - this.offsetY) * applied;
      this.modelScale = scale;
      this.applyTransform();
    },
    onDraggingChange: (dragging) => {
      this.dragging = dragging;
      this.requestUpdate();
    },
  });
  private initializationTimer?: number;
  private ssrStageRemoved = false;

  constructor() {
    super();
    this.packaging = false;
    this.packagingProgress = null;
    this.packagingError = "";
    this.locale = "ja";
    this.entityId = "";
    this.previewSrc = "";
    this.phase = "loading";
    this.modelPhase = "idle";
    this.modelError = "";
    this.models = [];
    this.selected = "";
    this.detail = null;
    this.paused = false;
    // Procedural breathing, blinking and pointer tracking are opt-in.
    this.breath = false;
    this.blink = false;
    this.sway = false;
    this.stageFullscreen = false;
    this.backgroundTransparent = true;
    this.backgroundColor = "#ecf0f1";
    this.error = "";
    this.view = "grid";
    this.query = "";
    this.sort = "id";
    this.order = "asc";
    this.filtersOpen = false;
    this.metaFilters = {};
    this.docked = matches(EXPANDED);
    this.bandFilter = 0;
    this.characterFilter = "";
    this.typeFilter = "";
    this.parameters = [];
    this.parts = [];
    this.modelScale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.exportOpen = false;
  }
  createRenderRoot() {
    return this;
  }
  protected update(changed: import("lit").PropertyValues) {
    if (this.hasAttribute("data-prerendered")) {
      hydrateWorkspace(this.render(), this, this.renderOptions);
      this.removeAttribute("data-prerendered");
    }
    super.update(changed);
  }
  public prepareCollection(payload: WorkspaceCollectionPayload, locale: string, _mode?: string): void {
    if (!this.hasUpdated) this.docked = false;
    this.locale = locale;
    this.unionModels = crossCatalogPresentation(payload.catalogs.live2d!);
    this.models = this.unionModels.items;
    this.characters = crossCatalogPresentation(payload.catalogs.characters!).items;
    this.bands = crossCatalogPresentation(payload.catalogs.bands!).items;
    this.phase = "ready";
  }
  public prepareEntity(model: Value, locale: string, id: string, previewSrc = ""): void {
    if (!this.hasUpdated) this.docked = false;
    this.locale = locale;
    this.entityId = id;
    this.previewSrc = previewSrc;
    this.models = [model];
    this.selected = id;
    this.detail = model;
    const coreMetadata = model.coreMetadata as CubismModelMetadata | undefined;
    if (coreMetadata?.schema === "haneoka-cubism-model-metadata-v1" && this.modelPhase !== "ready") {
      this.parameters = coreMetadata.parameters.map((parameter) => ({ ...parameter }));
      this.parts = coreMetadata.parts.map((part) => ({ ...part }));
    }
    this.phase = "ready";
    if (this.modelPhase === "idle") this.modelPhase = "loading";
  }
  private isAbortError(error: unknown): boolean {
    return (
      (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") ||
      (error instanceof Error && error.name === "AbortError")
    );
  }
  private isActiveSelection(generation: number, controller: AbortController, key: string): boolean {
    return (
      this.isConnected &&
      generation === this.generation &&
      this.selectionAbortController === controller &&
      !controller.signal.aborted &&
      this.selected === key
    );
  }
  private releaseViewer(viewer?: Viewer) {
    const target = viewer ?? this.viewer;
    const ownsObserver = !viewer || this.viewer === viewer;
    if (ownsObserver) {
      delete this.dataset.modelResourceBase;
      delete this.dataset.modelRelease;
      this.resizeObserver?.disconnect();
      this.resizeObserver = undefined;
      if (this.viewer === target) this.viewer = undefined;
    }
    if (target && !this.releasedViewers.has(target)) {
      this.releasedViewers.add(target);
      target.destroy();
    }
  }
  private abortPackaging() {
    this.packagingAbortController?.abort();
    this.packagingAbortController = undefined;
    this.packaging = false;
    this.packagingProgress = null;
    this.packagingError = "";
  }
  private contentAccessChanged = () => {
    this.catalogAbortController?.abort();
    this.catalogAbortController = undefined;
    this.unionModels = undefined;
    if (!this.entityId) {
      this.models = [];
      this.characters = [];
      this.bands = [];
      this.generation += 1;
      this.selectionAbortController?.abort();
      this.selected = "";
      this.releaseViewer();
      this.modelPhase = "idle";
      void this.loadCatalog();
    } else {
    }
    this.requestUpdate();
  };
  connectedCallback() {
    addEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    const selection = parseEntitySelection(navigationDocumentUrl().pathname);
    if (selection?.source === "canonical" && selection.route.kind === "live2d") this.entityId = selection.route.id;
    this.locale = preferredLocale(this.locale);
    const page = readPageData<
      { schema: "haneoka-model-page-v1"; id: string; model: Value } | WorkspaceCollectionPayload
    >(this);
    if (page?.schema === "haneoka-workspace-collection-v1" && page.resource === "live2d" && !this.entityId)
      this.prepareCollection(page, this.locale);
    if (page?.schema === "haneoka-model-page-v1" && page.id === this.entityId)
      this.prepareEntity(page.model, this.locale, page.id, this.previewSrc);
    super.connectedCallback();
    this.fullscreen.connect();
    void this.updateComplete.then(() => {
      if (this.isConnected) this.disposeMedia = watchMedia(EXPANDED, (value) => (this.docked = value));
    });
    void Promise.all([
      import("@material/web/select/outlined-select.js"),
      import("@material/web/select/select-option.js"),
      import("@material/web/textfield/outlined-text-field.js"),
      import("@material/web/slider/slider.js"),
      import("@material/web/switch/switch.js"),
      import("@material/web/progress/circular-progress.js"),
      import("@material/web/menu/menu.js"),
    ]);
    if (this.initializationTimer != null) window.clearTimeout(this.initializationTimer);
    this.initializationTimer = window.setTimeout(() => {
      this.initializationTimer = undefined;
      if (!this.isConnected) return;
      const params = navigationDocumentUrl().searchParams;
      this.selected = this.entityId || params.get("model") || "";
      this.query = params.get("q") || "";
      this.view = collectionView(params.get("view"));
      this.metaFilters = Object.fromEntries(
        ["quality", "costumeId", "subCharacter", "preview"].map((key) => [key, params.get(key) || ""]),
      );
      const sort = params.get("sort");
      this.sort = sort === "title" || sort === "type" || sort === "character" || sort === "band" ? sort : "id";
      this.order = params.get("order") === "desc" ? "desc" : "asc";
      this.bandFilter = Number(params.get("band") || 0);
      const characterParam = params.get("character") || "";
      this.characterFilter = /^\d+$/.test(characterParam) || characterParam.startsWith("key:") ? characterParam : "";
      this.typeFilter = params.get("type") || "";
      void this.loadCatalog();
    }, 0);
  }
  disconnectedCallback() {
    removeEventListener(SPOILER_CONTENT_EVENT, this.contentAccessChanged);
    if (this.initializationTimer != null) {
      window.clearTimeout(this.initializationTimer);
      this.initializationTimer = undefined;
    }
    cancelAnimationFrame(this.thumbnailFrame);
    this.thumbnailFrame = 0;
    this.lazyImages.disconnect();
    this.disposeMedia?.();
    this.paneFocus.detach();
    this.generation += 1;
    this.catalogAbortController?.abort();
    this.catalogAbortController = undefined;
    this.selectionAbortController?.abort();
    this.selectionAbortController = undefined;
    this.abortPackaging();
    this.endDrag();
    this.fullscreen.disconnect();
    this.releaseViewer();
    this.disposeSearch?.();
    this.disposeSearch = undefined;
    this.modelPhase = "idle";
    this.modelError = "";
    super.disconnectedCallback();
  }
  private disposeMedia?: () => void;
  private paneFocus = new PaneFocus();
  private lazyImages = new LazyImages();
  private text(value: unknown): string {
    return localizedText(value, this.locale);
  }
  private key(model: Value) {
    return String(model.live2dKey || model.assetId || "");
  }
  private modelTitle(model: Value) {
    return modelTitle(model, this.locale).text;
  }
  private preview(model: Value) {
    return modelPreviewSources(model)[0] || "";
  }
  private previewSource(detail?: Value | null): string {
    const selected = this.models.find((model) => this.key(model) === this.selected);
    const renderedPreview = [detail, selected]
      .flatMap((model) => (model ? [readPath(model, "preview.image"), readPath(model, "preview.runtime")] : []))
      .find((source): source is string => typeof source === "string" && Boolean(source));
    return (
      renderedPreview || this.previewSrc || (detail && this.preview(detail)) || (selected ? this.preview(selected) : "")
    );
  }
  private previewRatio(detail?: Value | null): string {
    const values = [
      detail?.preview,
      detail?.runtime && typeof detail.runtime === "object" ? (detail.runtime as Value).preview : undefined,
      this.selected ? this.models.find((model) => this.key(model) === this.selected)?.preview : undefined,
    ];
    for (const value of values) {
      if (!value || typeof value !== "object") continue;
      const preview = value as Value;
      const width = Number(preview.width || preview.imageWidth || preview.naturalWidth || 0);
      const height = Number(preview.height || preview.imageHeight || preview.naturalHeight || 0);
      if (width > 0 && height > 0) return `${width} / ${height}`;
      const ratio = Number(preview.aspectRatio || preview.ratio || 0);
      if (ratio > 0) return `${ratio}`;
    }
    return "";
  }
  private defaultMotionName(detail: Value | null, motions: Value[]): string {
    const runtime = detail?.runtime && typeof detail.runtime === "object" ? (detail.runtime as Value) : null;
    return String(
      readPath(detail || {}, "profile.defaultMotionName") ||
        readPath(detail || {}, "runtime.profile.defaultMotionName") ||
        runtime?.defaultMotionName ||
        detail?.defaultMotionName ||
        motions[0]?.name ||
        "",
    );
  }
  private harmonicMotionData(detail: Value | null): unknown {
    const runtime = detail?.runtime && typeof detail.runtime === "object" ? (detail.runtime as Value) : null;
    return (
      runtime?.harmonicMotion ??
      detail?.harmonicMotion ??
      readPath(detail || {}, "profile.harmonicMotion") ??
      readPath(runtime || {}, "profile.harmonicMotion")
    );
  }
  private url(path = "") {
    return catalogUrl("live2d", path);
  }
  /** The model's own page, so the collection links every entity it lists. */
  private modelHref(model: Value) {
    const entry = this.unionModels?.entries.get(model);
    const variant = entry?.perServer[entry.displayServer];
    return resourcePath({
      server: variant?.identity.server || readReleaseServer(),
      locale: preferredLocale(this.locale) as Locale,
      kind: "live2d",
      id: variant?.id || this.key(model),
    });
  }
  private selectModel(model: Value) {
    const entry = this.unionModels?.entries.get(model);
    const variant = entry?.perServer[entry.displayServer];
    return this.select(variant?.id || this.key(model), true, undefined, variant?.identity.server);
  }
  private async loadCatalog() {
    const page = readPageData<
      { schema: "haneoka-model-page-v1"; id: string; model: Value } | WorkspaceCollectionPayload
    >(this);
    if (page?.schema === "haneoka-workspace-collection-v1" && page.resource === "live2d" && !this.entityId) {
      this.prepareCollection(page, this.locale);
      if (this.selected && this.modelPhase !== "ready") void this.select(this.selected, false);
      return;
    }
    if (page?.schema === "haneoka-model-page-v1" && page.id === this.entityId) {
      this.prepareEntity(page.model, this.locale, page.id, this.previewSrc);
      if (this.modelPhase !== "ready") void this.select(page.id, false, page.model);
      return;
    }
    this.catalogAbortController?.abort();
    const controller = new AbortController();
    this.catalogAbortController = controller;
    this.phase = "loading";
    this.error = "";
    // Canonical detail loading does not depend on the collection indexes. Start
    // it now so the catalog, characters, bands, and model detail can arrive in
    // parallel without creating a second viewer instance.
    if (this.selected && this.modelPhase !== "ready") void this.select(this.selected, false);
    try {
      const server = readReleaseServer();
      if (!this.entityId && OFFICIAL_CATALOG_SERVERS.includes(server as OfficialCatalogServer)) {
        const catalogs = await fetchCrossServerCatalogs(
          ["live2d", "characters", "bands"],
          server as OfficialCatalogServer,
          this.locale,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || this.catalogAbortController !== controller || !this.isConnected) return;
        if (Object.values(catalogs.live2d?.sourceAvailability || {}).every((value) => value !== "loaded"))
          throw new Error("Live2D catalog unavailable");
        this.prepareCollection(
          { schema: "haneoka-workspace-collection-v1", resource: "live2d", server, catalogs },
          this.locale,
        );
        return;
      }
      this.unionModels = undefined;
      const [value, characters, bands] = await Promise.all([
        fetchJson<Record<string, Value>>(this.url(), { signal: controller.signal }),
        fetchJson<Record<string, Value>>(catalogUrl("characters"), { signal: controller.signal }),
        fetchJson<Record<string, Value>>(catalogUrl("bands"), { signal: controller.signal }),
      ]);
      if (controller.signal.aborted || this.catalogAbortController !== controller || !this.isConnected) return;
      this.models = Object.values(value);
      this.characters = Object.values(characters);
      this.bands = Object.values(bands);
      this.phase = "ready";
    } catch (error) {
      if (controller.signal.aborted || this.catalogAbortController !== controller || !this.isConnected) return;
      this.phase = "error";
      const message = error instanceof Error ? error.message : String(error);
      this.error = message;
      // A selected detail request is independent of the collection indexes. Do
      // not replace a usable detail view, but keep an unresolved failure
      // visible through the same non-empty model error channel.
    }
  }
  private async select(key: string, updateUrl = true, prepared?: Value, source?: string) {
    if (updateUrl && (key !== this.entityId || (source && source !== readReleaseServer()))) {
      openDetailLocation(
        entityHref({
          server: source || this.unionModels?.byId.get(key)?.displayServer || readReleaseServer(),
          locale: preferredLocale(this.locale) as Locale,
          kind: "live2d",
          id: key,
          returnTo: this.entityId
            ? entityReturnHref()
            : returnStateFromLocation(location.pathname, location.search, "live2d"),
        }),
      );
      return;
    }
    const page = readPageData<{ schema: "haneoka-model-page-v1"; id: string; model: Value }>(this);
    const inline = page?.schema === "haneoka-model-page-v1" && page.id === key ? page.model : undefined;
    const metadata = (prepared || inline)?.coreMetadata as CubismModelMetadata | undefined;
    const generation = ++this.generation;
    this.dataset.entityReady = "false";
    this.selectionAbortController?.abort();
    const controller = new AbortController();
    this.selectionAbortController = controller;
    this.abortPackaging();
    this.endDrag();
    this.releaseViewer();
    this.selected = key;
    this.detail = null;
    this.modelPhase = "loading";
    this.modelError = "";
    this.parameters = metadata?.parameters.map((parameter) => ({ ...parameter })) || [];
    this.parts = metadata?.parts.map((part) => ({ ...part })) || [];
    this.initialPartOpacities = {};
    cancelAnimationFrame(this.thumbnailFrame);
    this.thumbnailFrame = 0;
    this.studio.reset(key);
    if (updateUrl) {
      const params = new URLSearchParams(location.search);
      params.set("model", key);
      history.replaceState(history.state, "", `${location.pathname}?${params}`);
    }
    try {
      const detail = prepared || inline || (await fetchJson<Value>(this.url(key), { signal: controller.signal }));
      if (!this.isActiveSelection(generation, controller, key)) return;
      this.detail = detail;
      await this.loadViewer(detail, generation, controller, key);
    } catch (error) {
      if (!this.isActiveSelection(generation, controller, key) || this.isAbortError(error)) return;
      this.releaseViewer();
      this.modelPhase = "error";
      this.modelError = error instanceof Error ? error.message : String(error);
    }
  }
  private retryModel() {
    if (this.phase === "error") {
      void this.loadCatalog();
      return;
    }
    if (!this.selected) return;
    const key = this.selected;
    void this.select(key, false);
  }
  private async loadViewer(detail: Value, generation: number, controller: AbortController, key: string) {
    await this.updateComplete;
    if (!this.isActiveSelection(generation, controller, key)) return;
    const canvas = this.stageCanvas();
    if (!canvas) throw new Error("Live2D viewer canvas is unavailable");
    const source = detail.runtime && typeof detail.runtime === "object" ? (detail.runtime as Value) : detail;
    const modelUrl = String(source.model || "");
    if (!modelUrl) throw new Error(uiText(this.locale, "media.models.labels.modelDescriptorMissing"));
    const modelSource = new URL(modelUrl, location.href);
    const release = modelSource.searchParams.get("release");
    if (release) {
      this.dataset.modelResourceBase = modelSource.pathname.slice(0, modelSource.pathname.lastIndexOf("/") + 1);
      this.dataset.modelRelease = release;
    }
    const motions = Array.isArray(detail.motions) ? (detail.motions as Value[]) : [];
    const defaultMotion = this.defaultMotionName(detail, motions);
    const defaultExpression = String(
      readPath(detail, "profile.defaultExpressionName") ||
        readPath(detail, "runtime.profile.defaultExpressionName") ||
        readPath(detail, "runtime.defaultExpressionName") ||
        detail.defaultExpressionName ||
        "",
    );
    const runtime = (await loadCubismWebRuntime()) as {
      CubismModelViewer: new (options: {
        canvas: HTMLCanvasElement;
        onFrame?(): void;
        onContextLost?(): void;
        onContextRestored?(): void;
        onError(error: unknown): void;
      }) => Viewer;
      createCubismWebRuntimeAdapter(options: Value): { prepare(version: number, signal: AbortSignal): Promise<void> };
    };
    if (!this.isActiveSelection(generation, controller, key)) return;
    const adapter = runtime.createCubismWebRuntimeAdapter({
      runtime: CUBISM_CORE_URLS,
    });
    await adapter.prepare(3, controller.signal);
    if (!this.isActiveSelection(generation, controller, key)) return;
    let viewer: Viewer | undefined;
    try {
      viewer = new runtime.CubismModelViewer({
        canvas,
        onFrame: () => {
          if (viewer && this.isActiveSelection(generation, controller, key) && this.viewer === viewer) {
            this.studio.tick();
            this.output.draw();
            if (viewer.ready && this.modelPhase === "ready") this.dataset.entityReady = "true";
          }
        },
        onContextLost: () => {
          if (viewer && this.isActiveSelection(generation, controller, key) && this.viewer === viewer) {
            this.modelPhase = "loading";
          }
        },
        onContextRestored: () => {
          if (viewer && this.isActiveSelection(generation, controller, key) && this.viewer === viewer) {
            this.restoreViewerState(viewer, generation, controller, key);
            this.modelPhase = "ready";
          }
        },
        onError: (error) => {
          if (!viewer || !this.isActiveSelection(generation, controller, key) || this.viewer !== viewer) return;
          this.modelPhase = "error";
          this.modelError = error instanceof Error ? error.message : String(error);
          this.releaseViewer(viewer);
        },
      });
      if (!this.isActiveSelection(generation, controller, key)) {
        this.releaseViewer(viewer);
        return;
      }
      this.viewer = viewer;
      const resize = () => {
        if (!this.isActiveSelection(generation, controller, key) || this.viewer !== viewer) return;
        const rect = canvas.getBoundingClientRect();
        const gl = canvas.getContext("webgl2");
        if (!gl || gl.isContextLost()) return;
        const size = viewerBufferSize(rect.width, rect.height, gl);
        viewer!.setSize(size.width, size.height);
      };
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(resize);
      this.resizeObserver.observe(canvas);
      resize();
      await viewer!.load({
        modelUrl,
        textureVariants: Array.isArray(readPath(detail, "runtime.textureVariants"))
          ? (readPath(detail, "runtime.textureVariants") as CubismTextureVariant[])
          : undefined,
        harmonicMotion: this.harmonicMotionData(detail),
        defaultMotionName: defaultMotion || undefined,
        autoIdleMotion: false,
        defaultExpressionName: defaultExpression || undefined,
        signal: controller.signal,
      });
      if (!this.isActiveSelection(generation, controller, key) || this.viewer !== viewer) {
        this.releaseViewer(viewer);
        return;
      }
      this.parameters = viewer.parameters();
      this.parts = viewer.parts();
      this.initialPartOpacities = Object.fromEntries(this.parts.map((part) => [part.id, part.opacity]));
      this.restoreViewerState(viewer, generation, controller, key);
      if (!this.isActiveSelection(generation, controller, key) || this.viewer !== viewer) {
        this.releaseViewer(viewer);
        return;
      }
      this.modelPhase = "ready";
    } catch (error) {
      this.releaseViewer(viewer);
      throw error;
    }
  }
  private restoreViewerState(viewer: Viewer, generation: number, controller: AbortController, key: string) {
    if (!this.isActiveSelection(generation, controller, key) || this.viewer !== viewer) return;
    viewer.setBreathEnabled(this.breath);
    viewer.setEyeBlinkEnabled(this.blink);
    viewer.setPaused(this.paused);
    for (const part of this.parts) {
      if (Math.abs(part.opacity - (this.initialPartOpacities[part.id] ?? part.opacity)) > 1e-4)
        viewer.setPartOpacity(part.id, part.opacity);
    }
    this.refreshStudioBackground();
    viewer.setTransform({ offsetX: this.offsetX, offsetY: this.offsetY, scale: this.modelScale });
    viewer.setLookPosition(this.lookX, this.lookY);
    this.studio.restore(viewer);
    this.parameters = viewer.parameters();
  }

  // ---------------------------------------------------------------- StudioView host

  currentViewer() {
    return this.viewer;
  }
  stageCanvas() {
    return this.querySelector<HTMLCanvasElement>(".viewer-stage > canvas[data-viewer-canvas]");
  }
  setStudioPaused(paused: boolean) {
    this.paused = paused;
    this.viewer?.setPaused(paused);
  }
  setStudioParts(values: Readonly<Record<string, number>>) {
    const changed: Record<string, number> = {};
    const parts = this.parts.map((part) => {
      const value = values[part.id];
      if (!Number.isFinite(value)) return part;
      const opacity = Math.min(1, Math.max(0, value));
      if (opacity === part.opacity) return part;
      changed[part.id] = opacity;
      return { ...part, opacity };
    });
    if (!Object.keys(changed).length) return;
    this.parts = parts;
    this.viewer?.setPartOpacities(changed);
  }
  setStudioPart(id: string, opacity: number) {
    this.applyPartOpacity(id, opacity);
  }
  initialPartOpacity(id: string) {
    return this.initialPartOpacities[id] ?? 1;
  }
  /** Stage composition draws its own backdrop, so the model canvas stays transparent meanwhile. */
  refreshStudioBackground() {
    const match = /^#?([0-9a-f]{6})$/i.exec(this.backgroundColor.trim());
    if (this.output.compositing || this.backgroundTransparent || !match) {
      this.viewer?.setBackgroundColor(null);
      return;
    }
    const hex = match[1];
    this.viewer?.setBackgroundColor({
      r: parseInt(hex.slice(0, 2), 16) / 255,
      g: parseInt(hex.slice(2, 4), 16) / 255,
      b: parseInt(hex.slice(4, 6), 16) / 255,
    });
  }
  zoomBy(ratio: number) {
    this.modelScale = Math.min(4, Math.max(0.25, this.modelScale * ratio));
    this.applyTransform();
  }
  stageExports() {
    return this.output.exports();
  }
  artLabel() {
    return this.output.t("art");
  }
  artPanel() {
    return this.output.panel();
  }

  private applyTransform() {
    this.viewer?.setTransform({ offsetX: this.offsetX, offsetY: this.offsetY, scale: this.modelScale });
  }
  private applyLook() {
    this.viewer?.setLookPosition(this.lookX, this.lookY);
  }
  private toggle(kind: "breath" | "blink" | "sway" | "transparent") {
    if (kind === "breath") {
      this.breath = !this.breath;
      this.viewer?.setBreathEnabled(this.breath);
    }
    if (kind === "blink") {
      this.blink = !this.blink;
      this.viewer?.setEyeBlinkEnabled(this.blink);
    }
    if (kind === "sway") {
      this.sway = !this.sway;
      if (!this.sway) this.applyLook();
    }
    if (kind === "transparent") {
      this.backgroundTransparent = !this.backgroundTransparent;
      this.refreshStudioBackground();
    }
  }
  private applyPartOpacity(id: string, opacity: number) {
    if (!this.parts.some((part) => part.id === id) || !Number.isFinite(opacity)) return;
    opacity = Math.min(1, Math.max(0, opacity));
    this.viewer?.setPartOpacity(id, opacity);
    this.parts = this.parts.map((part) => (part.id === id ? { ...part, opacity } : part));
  }

  /** Thumbnails come from the runtime at the current pose, once per model and part set. */
  private paintPartThumbnails() {
    const viewer = this.viewer;
    if (!viewer || this.modelPhase !== "ready" || this.studio.mode !== "model" || this.studio.leftTab !== "parts")
      return;
    if (this.thumbnailFrame) return;
    const pending = [...this.querySelectorAll<HTMLCanvasElement>("canvas[data-part-thumb]")].filter(
      (canvas) => this.paintedParts.get(canvas) !== this.selected + "/" + canvas.dataset.partThumb,
    );
    if (!pending.length) return;
    const paint = () => {
      this.thumbnailFrame = 0;
      if (viewer !== this.viewer || !this.isConnected) return;
      const start = performance.now();
      while (pending.length && performance.now() - start < 6) {
        const canvas = pending.shift()!;
        if (!canvas.isConnected) continue;
        const id = canvas.dataset.partThumb!;
        const source = viewer.capturePart(id, canvas.width);
        this.paintedParts.set(canvas, this.selected + "/" + id);
        const context = canvas.getContext("2d");
        if (!context) continue;
        context.clearRect(0, 0, canvas.width, canvas.height);
        if (source) context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        canvas.hidden = !pixels.some((value, index) => index % 4 === 3 && value > 0);
      }
      if (pending.length) this.thumbnailFrame = requestAnimationFrame(paint);
      else this.paintPartThumbnails();
    };
    this.thumbnailFrame = requestAnimationFrame(paint);
  }

  displaySettings(): TemplateResult {
    const slider = (label: string, value: number, min: number, max: number, set: (value: number) => void) => html`
      <label class="l2d-setting">
        <span>${label}</span>
        <md-slider
          aria-label=${label}
          min=${min}
          max=${max}
          step="0.01"
          .value=${value}
          @input=${(event: Event) => set(Number((event.target as HTMLElement & { value?: number }).value))}
        ></md-slider>
      </label>
    `;
    return html`
      <section class="l2d-section">
        <h3 class="l2d-section__title">${uiText(this.locale, "navigation.settings")}</h3>
        ${(
          [
            ["sway", this.sway],
            ["breath", this.breath],
            ["blink", this.blink],
          ] as const
        ).map(
          ([key, selected]) => html`
            <label class="l2d-setting l2d-setting--switch">
              <span>${uiText(this.locale, uiLabelPaths[key] ?? key)}</span>
              <md-switch
                .selected=${selected}
                @change=${() => this.toggle(key)}
                aria-label=${uiText(this.locale, uiLabelPaths[key] ?? key)}
              ></md-switch>
            </label>
          `,
        )}
        <label class="l2d-setting l2d-setting--switch">
          <span>${uiText(this.locale, "media.models.labels.backgroundColor")}</span>
          <span class="l2d-setting__controls">
            ${pickerField(
              "",
              html`
                <input
                  type="color"
                  .value=${this.backgroundColor}
                  ?disabled=${this.backgroundTransparent}
                  aria-label=${uiText(this.locale, "media.models.labels.backgroundColor")}
                  @input=${(event: Event) => {
                this.backgroundColor = String((event.target as HTMLInputElement).value || "#ecf0f1");
                this.refreshStudioBackground();
              }}
                />
              `,
            )}
            <md-switch
              .selected=${!this.backgroundTransparent}
              @change=${() => this.toggle("transparent")}
              aria-label=${uiText(this.locale, "media.models.labels.backgroundColor")}
            ></md-switch>
          </span>
        </label>
      </section>
      <section class="l2d-section">
        <div class="l2d-section__head">
          <h3 class="l2d-section__title">${uiText(this.locale, "media.models.labels.transform")}</h3>
          <button class="button button--text button--small" type="button" @click=${this.resetTransform}>
            ${uiText(this.locale, "media.models.labels.resetTransform")}
          </button>
        </div>
        ${slider(uiText(this.locale, "media.models.labels.scale"), this.modelScale, 0.25, 4, (value) => {
          this.modelScale = value || 1;
          this.applyTransform();
        })}
        ${slider(
          uiText(this.locale, "media.models.labels.viewerModelPositionX"),
          this.offsetX,
          Math.min(-2, this.offsetX),
          Math.max(2, this.offsetX),
          (value) => {
            this.offsetX = value || 0;
            this.applyTransform();
          },
        )}
        ${slider(
          uiText(this.locale, "media.models.labels.viewerModelPositionY"),
          this.offsetY,
          Math.min(-2, this.offsetY),
          Math.max(2, this.offsetY),
          (value) => {
            this.offsetY = value || 0;
            this.applyTransform();
          },
        )}
      </section>
    `;
  }
  private endDrag() {
    this.gestures.cancel();
  }
  private resetTransform() {
    this.endDrag();
    this.modelScale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.applyTransform();
  }
  private character(id: number) {
    return this.characters.find((item) => Number(item.characterId) === id);
  }
  private band(id: number) {
    return this.bands.find((item) => Number(item.bandId) === id);
  }
  private characterName(model: Value) {
    const character = this.character(Number(model.characterId || 0));
    return (
      this.text(model.characterName) ||
      this.text(character?.characterName) ||
      subCharacterLabel(String(model.characterKey || ""))
    );
  }
  private bandName(model: Value) {
    return this.text(this.band(Number(model.bandId || 0))?.bandName);
  }
  private modelType(model: Value) {
    return live2dModelTypeLabel(String(model.modelType || ""), this.locale);
  }
  private sync() {
    const params = new URLSearchParams();
    if (this.selected) params.set("model", this.selected);
    if (this.query) params.set("q", this.query);
    if (this.view !== "grid") params.set("view", this.view);
    if (this.sort !== "id") params.set("sort", this.sort);
    if (this.order !== "asc") params.set("order", this.order);
    if (this.bandFilter) params.set("band", String(this.bandFilter));
    if (this.characterFilter) params.set("character", this.characterFilter);
    if (this.typeFilter) params.set("type", this.typeFilter);
    for (const [key, value] of Object.entries(this.metaFilters)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    history.replaceState(history.state, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
  }
  private renderMetadataFilters() {
    return MODEL_METADATA_FACETS.map((key) => {
      const counts = new Map<string, number>();
      for (const model of this.models) {
        const value = modelFacetValue(model, key, "live2d");
        if (value) counts.set(value, (counts.get(value) || 0) + 1);
      }
      if (counts.size < 2) return nothing;
      return facet(
        uiText(this.locale, uiLabelPaths[key] ?? key),
        this.locale,
        [...counts].map(([value, count]) => ({
          value,
          label: ["yes", "no"].includes(value) ? uiText(this.locale, uiLabelPaths[value] ?? value) : value,
          count,
        })),
        this.metaFilters[key] ? [this.metaFilters[key]] : [],
        (value) => {
          this.metaFilters = { ...this.metaFilters, [key]: this.metaFilters[key] === value ? "" : value };
          this.sync();
        },
      );
    });
  }
  private characterFacetItems() {
    const items = this.characters.map((item) => ({
      value: String(Number(item.characterId) || 0),
      label: this.text(item.characterName) || subCharacterLabel(String(item.characterKey || "")),
      image: String(item.faceImage || ""),
      count: this.models.filter((model) => Number(model.characterId) === Number(item.characterId)).length,
    }));
    const subs = new Map<string, number>();
    for (const model of this.models) {
      if (Number(model.characterId) > 0) continue;
      const key = String(model.characterKey || "");
      if (key) subs.set(key, (subs.get(key) || 0) + 1);
    }
    for (const [key, count] of [...subs.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
      items.push({ value: `key:${key}`, label: subCharacterLabel(key), image: "", count });
    }
    return items.filter((item) => item.count > 0);
  }
  private filteredModels() {
    const needle = normalizeSearchText(this.query.trim());
    const direction = this.order === "asc" ? 1 : -1;
    let collator = modelCollators.get(this.locale);
    if (!collator) modelCollators.set(this.locale, (collator = new Intl.Collator(this.locale, { numeric: true })));
    return this.models
      .filter((model) => isContentListed("live2d", model, this.key(model)))
      .filter((model) =>
        Object.entries(this.metaFilters).every(
          ([key, value]) => !value || modelFacetValue(model, key, "live2d") === value,
        ),
      )
      .filter((model) => {
        if (this.bandFilter && Number(model.bandId) !== this.bandFilter) return false;
        if (this.characterFilter) {
          if (this.characterFilter.startsWith("key:")) {
            if (String(model.characterKey || "") !== this.characterFilter.slice(4)) return false;
          } else if (Number(model.characterId) !== Number(this.characterFilter)) return false;
        }
        if (this.typeFilter && String(model.modelType || "") !== this.typeFilter) return false;
        return (
          !needle ||
          normalizeSearchText(
            `${this.key(model)} ${this.modelTitle(model)} ${this.characterName(model)} ${String(model.characterKey || "")} ${this.bandName(model)}`,
          ).includes(needle)
        );
      })
      .sort((left, right) => {
        let result = compareLive2dModelKeys(this.key(left), this.key(right));
        if (this.sort === "title") result = collator.compare(this.modelTitle(left), this.modelTitle(right)) || result;
        if (this.sort === "type")
          result = collator.compare(String(left.modelType || ""), String(right.modelType || "")) || result;
        if (this.sort === "character")
          result = Number(left.characterId || 0) - Number(right.characterId || 0) || result;
        if (this.sort === "band") result = Number(left.bandId || 0) - Number(right.bandId || 0) || result;
        return direction * result;
      });
  }
  updated() {
    if (this.entityId && this.detail && isContentVisible("live2d", this.detail, this.entityId))
      updateEntityHeading(this, this.modelTitle(this.detail));
    this.removeSsrStageWhenOwned();
    // Collection details are modal panes; canonical entity routes are ordinary
    // page flow and must leave focus in the shell/document.
    this.paneFocus.sync(this.entityId ? null : this.querySelector<HTMLElement>("[data-overlay-pane]"), () =>
      this.closeDetail(),
    );
    // tile() defers its artwork as `data-src`; this is what promotes it.
    this.lazyImages.observe(this);
    this.syncParameterSearch();
    this.paintPartThumbnails();
  }
  /** Pose and Animation search parameters from the shell app bar. */
  private syncParameterSearch() {
    const wanted = Boolean(this.selected) && this.studio.mode !== "model" && this.modelPhase === "ready";
    if (!wanted) {
      this.disposeSearch?.();
      this.disposeSearch = undefined;
      return;
    }
    if (this.disposeSearch) return;
    this.disposeSearch = setAppBarSearch(this, STUDIO_OWNER, {
      value: this.studio.query,
      label: uiText(this.locale, "media.models.studio.searchParameters").replace(
        "{count}",
        String(this.parameters.length),
      ),
      onInput: (value) => {
        this.studio.query = value;
        this.requestUpdate();
      },
    });
  }
  private removeSsrStageWhenOwned() {
    if (this.ssrStageRemoved || !this.entityId) return;
    const managedStage = this.querySelector<HTMLElement>(".viewer-detail--page .viewer-detail__runtime");
    const ssrStage = this.querySelector<HTMLElement>(".viewer-ssr-stage");
    if (!managedStage || !ssrStage) return;
    if (!managedStage.querySelector(".viewer-stage__preview, .viewer-stage__placeholder")) return;
    ssrStage.remove();
    this.ssrStageRemoved = true;
  }
  private closeDetail() {
    this.generation += 1;
    this.selectionAbortController?.abort();
    this.selectionAbortController = undefined;
    this.abortPackaging();
    this.endDrag();
    this.releaseViewer();
    this.selected = "";
    this.detail = null;
    this.modelPhase = "idle";
    this.modelError = "";
    this.sync();
  }
  private adjacentModel(offset: number) {
    const models = this.filteredModels();
    const index = models.findIndex((model) => this.key(model) === this.selected);
    const next = models[index + offset];
    if (next) void this.selectModel(next);
  }
  async downloadModelPackage() {
    const selectedKey = this.selected;
    const detail = this.detail;
    if (this.packaging || !detail || !selectedKey) return;
    const source = detail.runtime && typeof detail.runtime === "object" ? (detail.runtime as Value) : detail;
    const modelPath = String(source.model || "");
    if (!modelPath) {
      this.packagingError = uiText(this.locale, "media.models.labels.modelDescriptorMissing");
      return;
    }
    const controller = new AbortController();
    this.packagingAbortController?.abort();
    this.packagingAbortController = controller;
    this.packaging = true;
    this.packagingProgress = { stage: "manifest", completed: 0, loadedBytes: 0 };
    this.packagingError = "";
    let exporter: typeof import("../lib/live2d-export") | undefined;
    try {
      const sourceURL = new URL(modelPath, location.href).toString();
      exporter = await import("../lib/live2d-export");
      if (controller.signal.aborted || this.packagingAbortController !== controller || this.selected !== selectedKey)
        return;
      const result = await exporter.exportLive2DModel({
        modelUrl: sourceURL,
        name: selectedKey,
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            controller.signal.aborted ||
            this.packagingAbortController !== controller ||
            this.selected !== selectedKey
          )
            return;
          this.packagingProgress = { ...progress };
        },
      });
      if (controller.signal.aborted || this.packagingAbortController !== controller || this.selected !== selectedKey)
        return;
      await downloadBlob(new Blob([result.bytes as BlobPart], { type: "application/zip" }), result.fileName);
    } catch (error) {
      if (this.isAbortError(error) || controller.signal.aborted) return;
      if (this.packagingAbortController === controller) {
        this.packagingError =
          exporter && error instanceof exporter.Live2DExportError
            ? uiText(this.locale, uiLabelPaths[error.messageKey] ?? error.messageKey)
            : error instanceof Error
              ? error.message
              : String(error);
      }
    } finally {
      if (this.packagingAbortController === controller) {
        this.packagingAbortController = undefined;
        this.packaging = false;
      }
    }
  }
  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KiB", "MiB", "GiB"];
    let value = bytes;
    let unit = "B";
    for (const next of units) {
      value /= 1024;
      unit = next;
      if (value < 1024) break;
    }
    return `${new Intl.NumberFormat(this.locale, { maximumFractionDigits: 1 }).format(value)} ${unit}`;
  }
  private packagingStatus(): string {
    const progress = this.packagingProgress;
    if (!progress) return uiText(this.locale, "common.states.loading");
    const stage =
      progress.stage === "manifest"
        ? uiText(this.locale, "common.actions.details")
        : progress.stage === "resources"
          ? uiText(this.locale, "media.models.labels.visualAssets")
          : uiText(this.locale, "media.models.labels.downloadModel");
    const count = progress.total == null ? String(progress.completed) : `${progress.completed}/${progress.total}`;
    const bytes = progress.loadedBytes > 0 ? `${separator()}${this.formatBytes(progress.loadedBytes)}` : "";
    return `${uiText(this.locale, "common.fields.progress")}: ${stage} ${count}${bytes}`;
  }
  private renderCatalogWorkspace() {
    const models = this.filteredModels();
    if (this.entityId || this.selected) {
      return this.renderModelDetail();
    }
    const types = [...new Set(this.models.map((model) => String(model.modelType || "")).filter(Boolean))];
    return html`
      ${renderBrowse({
        kind: "model",
        count: { value: this.phase === "ready" ? models.length : null, label: "" },
        modes: viewSwitch(this.locale, this.view, (view) => {
          this.view = view;
          this.sync();
        }),
        results:
          this.phase === "loading"
            ? this.view === "grid"
              ? html`
                  ${collectionSkeleton("model")}${loadingState(uiText(this.locale, "common.states.loading"))}
                `
              : loadingState(uiText(this.locale, "common.states.loading"))
            : this.phase === "error"
              ? errorState(
                  uiText(this.locale, "common.states.unavailable"),
                  uiText(this.locale, "common.actions.retry"),
                  () => void this.loadCatalog(),
                  this.error,
                )
              : this.view === "grid"
                ? this.renderModelGrid(models)
                : this.view === "table"
                  ? this.renderModelList(models)
                  : this.renderSimpleList(models),
        filters: {
          label: uiText(this.locale, "common.actions.filter"),
          open: this.filtersOpen,
          count:
            Number(Boolean(this.query)) +
            Number(Boolean(this.bandFilter)) +
            Number(Boolean(this.characterFilter)) +
            Number(Boolean(this.typeFilter)) +
            Object.values(this.metaFilters).filter(Boolean).length,
          closeLabel: uiText(this.locale, "common.actions.close"),
          resetLabel: uiText(this.locale, "common.actions.reset"),
          onOpen: () => (this.filtersOpen = true),
          onClose: () => (this.filtersOpen = false),
          onReset: () => {
            this.query = "";
            this.metaFilters = {};
            this.bandFilter = 0;
            this.characterFilter = "";
            this.typeFilter = "";
            this.sync();
          },
          body: html`
            <div class="field-stack">
              <md-outlined-text-field
                class="is-search"
                type="search"
                label=${uiText(this.locale, "common.actions.search")}
                .value=${this.query}
                @input=${(event: Event) => {
                  this.query = String((event.target as HTMLElement & { value?: string }).value || "");
                  this.sync();
                }}
              >
                <svg slot="leading-icon" class="material-icon" width="20" height="20" aria-hidden="true">
                  <use href="/icons.svg#search"></use>
                </svg>
              </md-outlined-text-field>
            </div>
            ${this.renderModelFacets(
              uiText(this.locale, "catalog.fields.band"),
              this.bands,
              this.bandFilter,
              (item) => Number(item.bandId),
              (item) => this.text(item.bandName),
              (item) => String(item.icon || item.logo || ""),
              (value) => (this.bandFilter = Number(value)),
            )}
            ${facet(
              uiText(this.locale, "catalog.fields.character"),
              this.locale,
              this.characterFacetItems(),
              this.characterFilter ? [this.characterFilter] : [],
              (value) => {
                this.characterFilter = this.characterFilter === value ? "" : value;
                this.sync();
              },
            )}
            ${facet(
              uiText(this.locale, "catalog.fields.type"),
              this.locale,
              types.map((value) => ({
                value,
                label: this.modelType({ modelType: value }),
                count: this.models.filter((model) => model.modelType === value).length,
              })),
              this.typeFilter ? [this.typeFilter] : [],
              (value) => {
                this.typeFilter = this.typeFilter === value ? "" : value;
                this.sync();
              },
            )}
            ${this.renderMetadataFilters()}
            ${filterGroup(
              uiText(this.locale, "common.actions.sort"),
              html`
                <div class="field-stack">
                  <md-outlined-select
                    label=${uiText(this.locale, "common.actions.sort")}
                    value=${this.sort}
                    @change=${(event: Event) => {
                      this.sort = String(
                        (event.target as HTMLElement & { value?: string }).value || "id",
                      ) as typeof this.sort;
                      this.sync();
                    }}
                  >
                    ${(
                      [
                        ["id", uiText(this.locale, "common.layout.order")],
                        ["title", uiText(this.locale, "common.fields.title")],
                        ["type", uiText(this.locale, "catalog.fields.type")],
                        ["character", uiText(this.locale, "catalog.fields.character")],
                        ["band", uiText(this.locale, "catalog.fields.band")],
                      ] as const
                    ).map(
                      ([value, label]) => html`
                        <md-select-option value=${value} ?selected=${this.sort === value}>
                          <div slot="headline">${label}</div>
                        </md-select-option>
                      `,
                    )}
                  </md-outlined-select>
                </div>
              `,
            )}
          `,
        },
      })}
    `;
  }
  private renderModelFacets(
    label: string,
    items: Value[],
    selected: number,
    id: (item: Value) => number,
    title: (item: Value) => string,
    image: (item: Value) => string,
    update: (value: number) => void,
  ) {
    const key = label === uiText(this.locale, "catalog.fields.band") ? "bandId" : "characterId";
    return facet(
      label,
      this.locale,
      items.map((item) => ({
        value: String(id(item)),
        label: title(item),
        image: image(item),
        count: this.models.filter((model) => Number(model[key]) === id(item)).length,
      })),
      selected ? [String(selected)] : [],
      (value) => {
        update(selected === Number(value) ? 0 : Number(value));
        this.sync();
      },
    );
  }
  private renderModelGrid(models: Value[]) {
    return html`
      <div class="collection collection--model">
        ${models.map((model) => modelTile({ model, character: this.character(Number(model.characterId || 0)), locale: this.locale, href: this.modelHref(model), serverMark: catalogServerMark(this.unionModels?.entries.get(model), this.locale), onOpen: () => this.selectModel(model) }))}
      </div>
    `;
  }
  private renderSimpleList(models: Value[]) {
    return collectionList(
      models.map((model) => ({
        id: this.key(model),
        href: this.modelHref(model),
        title: this.modelTitle(model),
        subtitle: this.characterName(model),
        image: this.preview(model),
        trailing: (() => {
          const entry = this.unionModels?.entries.get(model);
          return catalogServerBadge(entry, this.locale);
        })(),
        onOpen: () => this.selectModel(model),
      })),
    );
  }
  private renderModelList(models: Value[]) {
    return collectionTable(
      uiText(this.locale, "common.layout.table"),
      [
        uiText(this.locale, "media.models.labels.model"),
        uiText(this.locale, "catalog.fields.type"),
        uiText(this.locale, "catalog.fields.character"),
        uiText(this.locale, "catalog.fields.band"),
      ],
      models.map((model) => [
        html`
          <button class="table-entity" type="button" @click=${() => this.selectModel(model)}>
            ${
              this.preview(model)
                ? html`
                    <span class="table-entity__media"><img data-src=${this.preview(model)} alt="" /></span>
                  `
                : nothing
            }
            <span class="table-entity__copy">
              <strong>${this.modelTitle(model)}</strong>
              ${(() => {
                const entry = this.unionModels?.entries.get(model);
                return catalogServerBadge(entry, this.locale);
              })()}
              <small>${this.characterName(model)}</small>
            </span>
          </button>
        `,
        this.modelType(model),
        this.characterName(model),
        this.bandName(model) || "—",
      ]),
    );
  }
  private canvasPointer(event: PointerEvent, phase: "down" | "move" | "up") {
    if (this.output.pointer(event)) return;
    if (phase === "down") this.gestures.down(event);
    else if (phase === "up") this.gestures.up(event);
    else {
      this.gestures.move(event);
      if (!this.dragging && this.sway && this.studio.mode === "model")
        this.viewer?.setLookAtClientPosition(event.clientX, event.clientY);
    }
  }
  private renderStage(detail: Value | null) {
    const previewSrc = this.previewSource(detail);
    const previewRatio = this.previewRatio(detail);
    const modelReady = this.modelPhase === "ready";
    return html`
      <div
        class="viewer-stage viewer-detail__runtime l2d-stage"
        aria-busy=${this.modelPhase === "loading"}
        aria-label=${detail ? this.modelTitle(detail) : uiText(this.locale, "navigation.live2d")}
        style=${previewRatio ? `--viewer-stage-ratio: ${previewRatio};` : nothing}
      >
        ${
          previewSrc
            ? html`
                <img class="viewer-stage__preview" src=${previewSrc} alt="" aria-hidden="true" decoding="async" />
              `
            : html`
                <span class="viewer-stage__preview viewer-stage__placeholder" aria-hidden="true"></span>
              `
        }
        ${keyed(
          this.generation,
          html`
            <canvas
              data-viewer-canvas
              aria-label=${uiText(this.locale, "navigation.live2d")}
              style=${modelReady ? `touch-action: none; cursor: ${this.dragging ? "grabbing" : "grab"}` : ""}
              @pointerdown=${(event: PointerEvent) => this.canvasPointer(event, "down")}
              @pointermove=${(event: PointerEvent) => this.canvasPointer(event, "move")}
              @pointerup=${(event: PointerEvent) => this.canvasPointer(event, "up")}
              @pointercancel=${(event: PointerEvent) => this.canvasPointer(event, "up")}
              @lostpointercapture=${this.gestures.up}
              @wheel=${this.gestures.wheel}
              @pointerleave=${() => {
                if (this.sway && this.studio.mode === "model") this.applyLook();
              }}
            ></canvas>
          `,
        )}
        ${this.output.overlay()}
        ${
          this.modelPhase === "loading"
            ? html`
                <div class="viewer-state" role="status" aria-live="polite">
                  ${loadingIndicator()}
                  <span>${uiText(this.locale, "common.states.loading")}</span>
                </div>
              `
            : nothing
        }
        ${
          this.modelPhase === "error"
            ? html`
                <div class="viewer-state" role="alert">
                  <span>${this.modelError || this.error}</span>
                  <button class="button button--tonal" type="button" @click=${this.retryModel}>
                    ${uiText(this.locale, "common.actions.retry")}
                  </button>
                </div>
              `
            : nothing
        }
        ${
          detail && modelReady
            ? html`
                ${
                this.packaging
                  ? html`
                      <p class="viewer-capture-status l2d-stage__status" role="status" aria-live="polite">
                        ${this.packagingStatus()}
                      </p>
                    `
                  : nothing
              }
                ${
                this.packagingError
                  ? html`
                      <p class="viewer-capture-status" role="alert">${this.packagingError}</p>
                    `
                  : nothing
              }
                ${
                this.modelError
                  ? html`
                      <p class="viewer-capture-status" role="alert">${this.modelError}</p>
                    `
                  : nothing
              }
              `
            : nothing
        }
      </div>
    `;
  }
  private renderModelDetail() {
    const detail = this.detail;
    const page = Boolean(this.entityId);
    const character = detail ? this.character(Number(detail.characterId || 0)) : undefined;
    const models = this.filteredModels();
    const modelIndex = models.findIndex((model) => this.key(model) === this.selected);
    const modelReady = this.modelPhase === "ready";
    const mode = this.studio.mode;
    return html`
      <aside
        class=${page ? "viewer-detail viewer-detail--page l2d-detail" : "viewer-detail pane-layer l2d-detail"}
        role=${page ? nothing : "dialog"}
        aria-modal=${page ? nothing : "true"}
        aria-label=${page ? nothing : uiText(this.locale, "media.models.labels.model")}
        tabindex=${page ? nothing : "-1"}
        data-overlay-pane=${page ? nothing : "true"}
        ${appBarControls(STUDIO_OWNER, studioActions(this), studioIdentity(this))}
      >
        ${
          page
            ? nothing
            : html`
                <header>
                  <button
                    class="icon-button"
                    @click=${this.closeDetail}
                    aria-label=${uiText(this.locale, "common.actions.close")}
                  >
                    <svg class="material-icon" width="24" height="24"><use href="/icons.svg#arrow_back"></use></svg>
                  </button>
                  ${
                  character?.faceImage
                    ? html`
                        <img class="viewer-detail__avatar" src=${String(character.faceImage)} alt="" />
                      `
                    : nothing
                }
                  <span>
                    <strong>${detail ? this.modelTitle(detail) : this.selected}</strong>
                    <small>${detail ? this.characterName(detail) : ""}</small>
                  </span>
                  <nav class="viewer-detail__navigation" aria-label=${uiText(this.locale, "navigation.live2d")}>
                    <button
                      class="icon-button"
                      ?disabled=${modelIndex <= 0}
                      @click=${() => this.adjacentModel(-1)}
                      aria-label=${uiText(this.locale, "common.actions.previous")}
                    >
                      <svg class="material-icon" width="20" height="20"><use href="/icons.svg#chevron_left"></use></svg>
                    </button>
                    <button
                      class="icon-button"
                      @click=${this.closeDetail}
                      aria-label=${uiText(this.locale, "common.layout.grid")}
                    >
                      <svg class="material-icon" width="20" height="20"><use href="/icons.svg#grid_view"></use></svg>
                    </button>
                    <button
                      class="icon-button"
                      ?disabled=${modelIndex < 0 || modelIndex >= models.length - 1}
                      @click=${() => this.adjacentModel(1)}
                      aria-label=${uiText(this.locale, "common.actions.next")}
                    >
                      <svg class="material-icon" width="20" height="20">
                        <use href="/icons.svg#chevron_right"></use>
                      </svg>
                    </button>
                  </nav>
                </header>
              `
        }
        <div class="viewer-detail__body l2d-studio" data-mode=${mode}>
          <section
            class="l2d-panel l2d-studio__inspector"
            aria-label=${uiText(this.locale, `media.models.studio.workspaces.${mode}`)}
            ?inert=${!modelReady}
          >
            ${
              this.phase === "error" && modelReady
                ? html`
                    <div class="viewer-metadata-status" role="alert">
                      <span>${uiText(this.locale, "common.states.metadataUnavailable")}</span>
                      <button class="button button--text" @click=${() => void this.loadCatalog()}>
                        ${uiText(this.locale, "common.actions.retry")}
                      </button>
                    </div>
                  `
                : nothing
            }
            ${inspector(this)}
          </section>
          <div class="l2d-studio__work">
            ${this.renderStage(detail)}
            <div class="l2d-dock" ?inert=${!modelReady}>
              ${transport(this)}
              <span class="l2d-dock__tools">
                ${iconButton({
                  label: uiText(
                    this.locale,
                    this.stageFullscreen ? "common.actions.fullscreenExit" : "common.actions.fullscreen",
                  ),
                  icon: this.stageFullscreen ? "fullscreen_exit" : "fullscreen",
                  pressed: this.stageFullscreen,
                  onClick: () => void this.fullscreen.toggle(this.querySelector<HTMLElement>(".l2d-stage")),
                })}
                ${iconButton({
                  label: uiText(this.locale, "media.models.labels.screenshot"),
                  icon: "photo_camera",
                  onClick: () => void this.output.still(),
                })}
              </span>
            </div>
            ${graphPanel(this)}
          </div>
          <section
            class="l2d-panel l2d-studio__library"
            aria-label=${uiText(this.locale, "media.models.studio.library")}
            ?inert=${!modelReady}
          >
            ${library(this)}
          </section>
        </div>
        ${dialogs(this)}
      </aside>
    `;
  }
  render() {
    if (this.entityId && !isContentVisible("live2d", this.detail || {}, this.entityId))
      return unpublishedState(this.locale);
    return this.renderCatalogWorkspace();
  }
}
customElements.define("live2d-workspace", Live2DWorkspace);
