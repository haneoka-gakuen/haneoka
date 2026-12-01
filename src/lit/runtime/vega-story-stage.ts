// L3 — GEB
// Input: 故事资料、媒体地址、舞台选项与本地画面偏好。
// Output: 共用 Our Notes 舞台、供应方故事运镜、Vega 播放及独立于阅读进度的带字幕有声视频下载。
// Pos: [Map](L2-2.md)；故事工作区与外部故事引擎的浏览器桥。
// Effects/Dependencies: 按需加载引擎／资源，创建渲染与媒体状态，清理依赖 dispose／舞台生命周期。
import { BESTDORI_CATALOG_VERSION } from "@haneoka/bestdori/resources";
import { LitElement, html, nothing } from "lit";
import { ref } from "lit/directives/ref.js";
import { resolveStoryRuntimeAssets, storySourceUrl } from "../../lib/story-assets";
import { contentRequestUrl } from "../../lib/content-request";
import { resolveLocalizedText } from "../../lib/localized-text";
import { downloadBlob } from "../../lib/canvas-capture";
import { snackbar } from "../../lib/snackbar";
import { beginLoading, prepareMaterialProgress, type LoadingMetrics } from "../../lib/loading-progress";
import { clientText } from "../../i18n/client";
import { story as jaRelationships } from "../../../public/i18n/ja.json";
import { story as enRelationships } from "../../../public/i18n/en.json";
import { story as zhTWRelationships } from "../../../public/i18n/zh-TW.json";
import { story as zhCNRelationships } from "../../../public/i18n/zh-CN.json";
import { story as koRelationships } from "../../../public/i18n/ko.json";
import { CUBISM_CORE_URLS, loadCubismWebRuntime } from "../../lib/cubism-runtime";
import { fetchJson, JsonResponseError, uiText } from "../shared/catalog";
import { PlaybackControlsController } from "../ui/playback-controls";
import { ViewportFullscreenController } from "./viewport-fullscreen";
import "@material/web/progress/linear-progress.js";
import {
  createVega,
  createVegaPlayerState,
  createVegaWebPlayerHost,
  vegaProjectToAdvStory,
  type AdvStory,
  type VegaEngine,
  type VegaPlayerHandle,
} from "@haneoka/vega/web";
import type { VegaProject } from "@haneoka/vega-protocol";
import { describeSpineModel } from "@haneoka/vega-plugin-spine";
import { createVegaFullPreset } from "@haneoka/vega-preset-full";
import type { StoryResolvedText } from "@haneoka/vega/runtime";
import { iterateAdvCommands, type StoryResourceResolver } from "@haneoka/vega/renderer-kit";
import type { CubismRuntimeAdapter } from "@haneoka/vega-plugin-cubism";
import { hydrateStoryPayload } from "@haneoka/vega-plugin-haneoka";
import { applyRenderQuality, observeRenderQuality } from "../../lib/render-quality";
import "../ui/render-quality-settings";
import { renderStoryTransport } from "../shared/story-transport";
import {
  createHaneokaThemeAssetsPlugin,
  createHaneokaThemeHostPlugin,
  createHaneokaStorySequencePlugin,
  type HaneokaThemeHost,
  type HaneokaThemeHostSnapshot,
} from "@haneoka/vega-theme-haneoka";

import { separator } from "../../lib/natural-text";
/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  collapse: "common.actions.collapse",
  error: "common.states.error",
  expand: "common.actions.expand",
  fullscreen: "common.actions.fullscreen",
  instantText: "story.labels.instantText",
  live2d: "navigation.live2d",
  loading: "common.states.loading",
  pause: "common.actions.pause",
  textSize: "story.labels.textSize",
};

type RecordValue = Record<string, unknown>;
const speakerNameJoiners: Readonly<Record<string, string>> = Object.freeze({
  ja: jaRelationships.relationships.speakerNameSeparator,
  en: enRelationships.relationships.speakerNameSeparator,
  "zh-TW": zhTWRelationships.relationships.speakerNameSeparator,
  "zh-CN": zhCNRelationships.relationships.speakerNameSeparator,
  ko: koRelationships.relationships.speakerNameSeparator,
});
type CubismProvision = {
  createCubismWebRuntimeAdapter(options: RecordValue): CubismRuntimeAdapter;
};

const cubismAdapter = (): CubismRuntimeAdapter => {
  let resolved: CubismRuntimeAdapter | undefined;
  const runtime = async () => {
    const provision = await loadCubismWebRuntime<CubismProvision>();
    resolved ??= provision.createCubismWebRuntimeAdapter({
      id: "haneoka.web-cubism-runtime",
      runtime: CUBISM_CORE_URLS,
    });
    return resolved;
  };
  return {
    id: "haneoka.web-cubism-runtime",
    async prepare(version, signal) {
      await (await runtime()).prepare?.(version, signal);
    },
    async create(context) {
      return (await runtime()).create(context);
    },
    async createForRenderer(context) {
      const adapter = await runtime();
      if (!adapter.createForRenderer) throw new Error("Cubism renderer adapter is unavailable");
      return adapter.createForRenderer(context);
    },
    async disposeRendererModel(model, context) {
      const adapter = await runtime();
      if (adapter.disposeRendererModel) await adapter.disposeRendererModel(model, context);
    },
    getMouthParameterProfile(context) {
      return resolved?.getMouthParameterProfile?.(context) ?? null;
    },
    applyLipSync(context) {
      if (!resolved?.applyLipSync) throw new Error("Cubism lip sync is unavailable");
      resolved.applyLipSync(context);
    },
  };
};

const merge = (base: unknown, authored: unknown): RecordValue => {
  const left = base && typeof base === "object" && !Array.isArray(base) ? (base as RecordValue) : {};
  const right = authored && typeof authored === "object" && !Array.isArray(authored) ? (authored as RecordValue) : {};
  const result: RecordValue = { ...left };
  for (const [key, value] of Object.entries(right))
    result[key] =
      value && typeof value === "object" && !Array.isArray(value) && left[key] && typeof left[key] === "object"
        ? merge(left[key], value)
        : value;
  return result;
};

type StoryTransportKey =
  "auto" | "storyProgress" | "resources" | "preparing" | "sceneIndex" | "preparationTasks" | "collapse" | "expand";

export class VegaStoryStage extends LitElement {
  static properties = {
    story: { attribute: false },
    initialCommand: { attribute: false },
    communityProject: { attribute: false },
    server: { type: String },
    locale: { type: String },
    providerBase: { type: String, attribute: "provider-base" },
    releaseId: { type: String, attribute: "release-id", reflect: true },
    phase: { state: true },
    issue: { state: true },
    transportIssue: { state: true },
    autoMode: { state: true },
    ordinal: { state: true },
    maximum: { state: true },
    transportVisible: { state: true },
    fullscreenActive: { state: true },
    transportCollapsed: { state: true },
    started: { state: true },
    completed: { state: true },
    videoExport: { state: true },
  };
  declare story: RecordValue;
  declare initialCommand?: number;
  declare communityProject: VegaProject | undefined;
  declare server: string;
  declare locale: string;
  declare providerBase: string;
  declare releaseId: string;
  declare phase: "loading" | "booting" | "ready" | "error";
  declare issue: string;
  declare transportIssue: string;
  /** AUTO advance, mirrored from the player for the transport button. */
  declare autoMode: boolean;
  /** Current and last reachable story line, the slider's whole range. */
  declare ordinal: number;
  declare maximum: number;
  declare transportVisible: boolean;
  declare fullscreenActive: boolean;
  declare transportCollapsed: boolean;
  declare started: boolean;
  declare completed: boolean;
  declare private videoExport?: AbortController;
  private readonly captureSignals = new WeakMap<HTMLElement, AbortSignal>();
  private loadedKey = "";
  private appliedLocale = "";
  offlineProgress?: { ordinal: number; save(ordinal: number): void };
  offlineResources?: StoryResourceResolver;
  offlineLive2d?: readonly RecordValue[];

  private engine?: VegaEngine;
  private handle?: VegaPlayerHandle;
  private playerState?: ReturnType<typeof createVegaPlayerState>;
  private bootStateTimer = 0;
  private loadController?: AbortController;
  private continuousPlay = false;
  private sequenceListeners = new Set<() => void>();
  private stopCompletionObserver?: () => void;
  private stopSpeakerLocaleObserver?: () => void;
  private stopRenderQuality?: () => void;
  private completionEmitted = false;
  private transportFrame = 0;
  private playbackError = "";
  private scrubbing = false;
  private resumeAfterScrub = false;
  private transportSeekRevision = 0;
  private failedSeek?: { ordinal: number; resume: boolean };
  private viewportFullscreen: ViewportFullscreenController;
  private transportVisibility = new PlaybackControlsController((snapshot) => {
    this.transportCollapsed = snapshot.collapsed;
  });

  constructor() {
    super();
    this.story = {};
    this.server = "intl";
    this.locale = "ja";
    this.providerBase = "";
    this.releaseId = "";
    this.phase = "loading";
    this.issue = "";
    this.transportIssue = "";
    this.autoMode = false;
    this.ordinal = 0;
    this.maximum = 0;
    this.transportVisible = false;
    this.fullscreenActive = false;
    this.transportCollapsed = false;
    this.started = false;
    this.completed = false;
    this.viewportFullscreen = new ViewportFullscreenController({
      owner: this,
      onChange: () => this.syncFullscreenState(),
    });
    try {
      this.continuousPlay = localStorage.getItem("haneoka:story-continuous") === "true";
    } catch {
      /* Playback remains available without persistent storage. */
    }
  }
  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    this.stopRenderQuality = observeRenderQuality((settings) => {
      applyRenderQuality(this.handle?.player.SceneRoot, settings);
    });
    addEventListener("haneoka:locale-ready", this.onDocumentLocale);
    document.addEventListener("fullscreenchange", this.fullscreenChanged);
    void import("@material/web/slider/slider.js");
    this.requestUpdate();
  }
  disconnectedCallback() {
    this.stopRenderQuality?.();
    removeEventListener("haneoka:locale-ready", this.onDocumentLocale);
    this.loadController?.abort();
    this.loadedKey = "";
    document.removeEventListener("fullscreenchange", this.fullscreenChanged);
    this.viewportFullscreen.dispose();
    this.transportVisibility.dispose();
    if (document.fullscreenElement === this && typeof document.exitFullscreen === "function") {
      void document.exitFullscreen().catch(() => undefined);
    }
    void this.disposePlayer().catch((error) => console.error("[vega-story] disconnected cleanup failed", error));
    super.disconnectedCallback();
  }
  updated() {
    this.transportVisibility.bind(this.querySelector<HTMLElement>(".playback-controls"));
    // Story controls occupy their own layout row. Explicit expansion persists
    // during fullscreen playback until the user collapses it from the menu.
    if (!this.isConnected || !this.story?.storyId) return;
    // The story/runtime and Live2D resource URLs do not vary by UI locale.
    // Keep one player alive when only the shell language changes; the resolver
    // below reads `this.locale` at call time for the core's locale fallback.
    const key = JSON.stringify([this.server, this.story.storyId, this.providerBase, this.releaseId]);
    if (key !== this.loadedKey) {
      this.loadedKey = key;
      void this.load();
    } else if (this.handle && this.appliedLocale !== this.locale) {
      this.refreshPlayerLocale();
    }
  }
  private onDocumentLocale = () => {
    const next = document.documentElement.dataset.locale || "";
    const known = ["ja", "en", "zh-TW", "zh-CN", "ko"];
    if (next && known.includes(next) && next !== this.locale) this.locale = next;
  };
  private async load() {
    const continuePlayback = this.continuousPlay && this.started && this.handle?.player.state.finished;
    this.started = false;
    this.loadController?.abort();
    const controller = new AbortController();
    this.loadController = controller;
    const { signal } = controller;
    const project = this.communityProject;
    const sourceStory = this.story;
    let story = sourceStory;
    const server = this.server;
    const providerBase = this.providerBase;
    const active = () => !signal.aborted && this.isConnected && this.loadController === controller;
    const url = (resource: string, id = "") => contentRequestUrl(
      `/api/v1/servers/${encodeURIComponent(server)}/${resource}${id ? `/${encodeURIComponent(id)}` : ""}?asset=1${this.releaseId ? `&release=${encodeURIComponent(this.releaseId)}` : ""}`,
    );
    let loadingReporter = beginLoading(uiText(this.locale, "common.states.loading"), { signal });
    let hadCountedProgress = false;
    loadingReporter.update({ stageLabel: this.ui("resources") });
    this.phase = "loading";
    this.issue = "";
    this.playbackError = "";
    try {
      story = project ? ({ ...vegaProjectToAdvStory(project), ...sourceStory } as RecordValue) : sourceStory;
      await this.disposePlayer();
      if (!active()) return;
      const assets = (story.assets as RecordValue | undefined) || {};
      const keys = (Array.isArray(assets.live2d) ? (assets.live2d as RecordValue[]) : [])
        .map((entry) => String(entry.live2dKey || ""))
        .filter(Boolean);
      const loadModel = (key: string) => fetchJson<RecordValue>(url("live2d", key), { signal }).catch((error) => {
        if (error instanceof JsonResponseError && (error.status === 404 || error.status === 410)) return {};
        throw error;
      });
      const [runtime, live2d] = await Promise.all([
        project || providerBase
          ? Promise.resolve(story.runtime || {})
          : fetchJson<RecordValue>(url("story-runtime"), { signal }),
        project
          ? Promise.resolve([])
          : this.offlineLive2d
            ? Promise.resolve(keys.map((key) => this.offlineLive2d?.find((row) => row.id === key) ?? {}))
            : providerBase
            ? keys.length
              ? fetchJson<RecordValue>(
                  `${providerBase}/live2d?projection=${encodeURIComponent(BESTDORI_CATALOG_VERSION)}&${keys.map((key) => `id=${encodeURIComponent(key)}`).join("&")}${story.sourceServer ? `&server=${encodeURIComponent(String(story.sourceServer))}` : ""}`,
                  { signal },
                ).then((payload) => keys.map((key) => (payload.items as RecordValue | undefined)?.[key] || {}))
              : []
            : Promise.all(keys.map(loadModel)),
      ]);
      if (!active()) return;
      const resolvedRuntime = resolveStoryRuntimeAssets(merge(runtime, story.runtime), server);
      Object.assign(resolvedRuntime, { adaptiveRenderScaleEnabled: true, adaptiveRenderScaleMin: 0.5 });
      if (matchMedia("(pointer: coarse)").matches) {
        // Bound speculative residency; the renderer still protects every visible actor.
        Object.assign(resolvedRuntime, {
          characterPreloadInitialCount: 2,
          characterPreloadCacheMax: 4,
          textureCacheMegabytes: 128,
        });
      }
      const payload = {
        ...story,
        assets: { ...assets, live2d: live2d.map((entry, index) => ({ id: keys[index], ...(entry as RecordValue) })) },
        runtime: resolvedRuntime,
      };
      let hydrated = { ...story, runtime: resolvedRuntime } as AdvStory;
      if (!project && providerBase) {
        const { compileProviderStory } = await import("@haneoka/altair-plugin-vega-preview/projection");
        if (!active()) return;
        hydrated = vegaProjectToAdvStory(compileProviderStory(payload));
      } else if (!project) hydrated = hydrateStoryPayload(payload) as AdvStory;
      const preparationPlan: Array<{
        index: number;
        category: "Voice" | "Se";
        sound: NonNullable<NonNullable<AdvStory["commands"]>[number]["se"]>;
      }> = [];
      for (const [index, root] of (hydrated.commands ?? []).entries()) {
        for (const command of iterateAdvCommands([root])) {
          for (const sound of command.voices ?? []) preparationPlan.push({ index, category: "Voice", sound });
          for (const sound of [command.se, command.chatSound]) {
            if (sound?.playableUrl) preparationPlan.push({ index, category: "Se", sound });
          }
        }
      }
      hydrated.runtime ??= {};
      hydrated.runtime.allowMissingMedia = true;
      Object.assign(hydrated.runtime, { audio: { ...hydrated.runtime.audio, preparationPlan } });
      this.phase = "booting";
      this.playerState = createVegaPlayerState();
      this.playerState.paused = true;
      loadingReporter.update({ stageLabel: this.bootStageLabel() });
      await this.updateComplete;
      if (!active()) return;
      const mount = this.querySelector<HTMLElement>(".vega-story-runtime__mount");
      if (!mount) throw new Error("Vega player host is unavailable");
      const continuous = () => this.continuousPlay;
      let spineAdapter;
      if (
        [...iterateAdvCommands(hydrated.commands ?? [])].some(
          (command) => command.characterModel && describeSpineModel(command.characterModel),
        )
      ) {
        const [{ createSpineThreeRuntimeAdapter }, three, spine] = await Promise.all([
          import("@haneoka/vega-plugin-spine/three"),
          import("three"),
          import("@esotericsoftware/spine-threejs"),
        ]);
        if (!active()) return;
        spineAdapter = createSpineThreeRuntimeAdapter({ three, spine });
      }
      const theme = "haneoka";
      const richText = Object.fromEntries(
        ["bbcode", "html", "latex", "markdown", "typst"].map((format) => [
          format,
          project?.plugins?.some((plugin) => plugin.id === `haneoka.vega-richtext-${format}`) ?? false,
        ]),
      );
      const webHost = createVegaWebPlayerHost();
      const engine = createVega({
        playerHost: {
          create: async (context, options) => {
            const signal = options.surface instanceof HTMLElement ? this.captureSignals.get(options.surface) : undefined;
            if (!signal) return webHost.create(context, options);
            // The handle is published after preload; its host lifetime already owns the loader.
            signal.throwIfAborted();
            const cancel = () => context.lifetime.abort(signal.reason);
            signal.addEventListener("abort", cancel, { once: true });
            try {
              return await webHost.create(context, options);
            } finally {
              signal.removeEventListener("abort", cancel);
            }
          },
        },
        plugins: createVegaFullPreset({
          theme,
          ending: false,
          richText,
          cubism: cubismAdapter(),
          ...(spineAdapter ? { spine: spineAdapter } : {}),
          shell: {
            displaySettings: (host) => {
              const settings = host.ownerDocument.createElement("render-quality-settings");
              settings.setAttribute("story", "");
              settings.setAttribute("locale", host.closest<HTMLElement>(".vega-shell")?.lang || this.locale);
              host.append(settings);
              return () => settings.remove();
            },
          },
          additionalPlugins: [
            createHaneokaThemeAssetsPlugin({
              resolveSourceAsset: (path) => (/^(?:Assets|Packages)\//u.test(path) ? contentRequestUrl(storySourceUrl(path, server)) : ""),
            }),
            createHaneokaThemeHostPlugin(this.themeHostAdapter()),
            createHaneokaStorySequencePlugin({
              supportsContinuousPlay: !project,
              get continuous() {
                return continuous();
              },
              toggleContinuous: () => {
                this.continuousPlay = !this.continuousPlay;
                try {
                  localStorage.setItem("haneoka:story-continuous", String(this.continuousPlay));
                } catch {
                  /* Keep the in-memory setting. */
                }
                for (const listener of this.sequenceListeners) listener();
              },
              interrupt: () => this.dispatchEvent(new CustomEvent("haneoka-story-interrupt", { bubbles: true })),
              subscribe: (listener) => {
                this.sequenceListeners.add(listener);
                return {
                  dispose: () => {
                    this.sequenceListeners.delete(listener);
                  },
                };
              },
            }),
          ],
        }),
      });
      this.engine = engine;
      signal.addEventListener(
        "abort",
        () => {
          void engine.dispose().catch((error) => console.error("[vega-story] aborted boot cleanup failed", error));
        },
        { once: true },
      );
      const playerState = this.playerState;
      if (!playerState) throw new Error("Vega player state is unavailable");
      const updateBootProgress = () => {
        const { done, total, determinate, stageLabel } = this.bootProgress();
        // A new CPU-only phase has no resource denominator. Retire the old
        // reporter so its completed counters cannot leave a false 100%.
        if (!determinate && hadCountedProgress) {
          loadingReporter.cancel();
          loadingReporter = beginLoading(uiText(this.locale, "common.states.loading"), { signal });
        }
        hadCountedProgress = determinate;
        const metrics: LoadingMetrics = {
          stageLabel,
          countLabel: this.ui("preparationTasks"),
          processedTasks: done,
          ...(determinate ? { totalTasks: total } : {}),
        };
        loadingReporter.update(metrics);
      };
      this.startBootStateObserver(playerState, active, updateBootProgress);
      const player = await engine.createPlayer({
        mount,
        story: hydrated,
        ...(this.offlineResources ? { resources: this.offlineResources } : {}),
        state: playerState,
        resolveLocalizedText: this.localizedTextResolver(),
        displayNameJoiner: this.speakerNameJoiner(),
        renderBackend: "vega-three-webgl2",
        theme,
        shell: {
          initialScreen: "game",
          projectId: project ? `haneoka:${String(story.storyId)}` : `haneoka:${server}:${String(story.storyId)}`,
          settingsId: "haneoka:story-player",
          initialSettings: this.legacySettings(),
        },
      });
      if (!active()) {
        await engine.dispose().catch((error) => console.error("[vega-story] stale boot cleanup failed", error));
        return;
      }
      this.stopBootStateObserver();
      this.handle = player;
      if (project && typeof hydrated.vegaEntryKey === "string") player.player.navigateToKey(hydrated.vegaEntryKey);
      applyRenderQuality(player.player.SceneRoot);
      player.player.runtime.displayNameJoiner = this.speakerNameJoiner();
      const speakerLocaleSubscription = player.shell?.subscribe(({ settings }) => {
        const separator = this.speakerNameJoiner(settings.uiLanguage === "auto" ? this.locale : settings.uiLanguage);
        if (player.player.runtime.displayNameJoiner === separator) return;
        player.player.runtime.displayNameJoiner = separator;
        player.player.setLocale(settings.language, { refresh: true });
      });
      this.stopSpeakerLocaleObserver = speakerLocaleSubscription
        ? () => {
            if (typeof speakerLocaleSubscription === "function") void speakerLocaleSubscription();
            else if ("dispose" in speakerLocaleSubscription) void speakerLocaleSubscription.dispose();
            else if ("destroy" in speakerLocaleSubscription) void speakerLocaleSubscription.destroy();
            else void speakerLocaleSubscription.close();
          }
        : undefined;
      player.shell?.setSetting("uiLanguage", this.locale);
      player.player.setLocale(this.locale, { refresh: true });
      this.appliedLocale = this.locale;
      loadingReporter.finish();
      if (this.offlineProgress?.ordinal) {
        const { maximum } = player.player.currentSeekProgress();
        if (maximum > 0) {
          const ratio = Math.min(1, this.offlineProgress.ordinal / maximum);
          await player.player.seekTo(player.player.resolveSeekRatio(ratio), { resume: false }).catch(console.warn);
          if (!active()) return;
        }
      } else if (this.initialCommand !== undefined && this.initialCommand > 0 &&
        player.player.reachableSeekBoundaries().includes(this.initialCommand)) {
        await player.player.seekTo(this.initialCommand, { resume: false }).catch(console.warn);
        if (!active()) return;
      }
      this.phase = "ready";
      if (this.offlineProgress) this.dispatchEvent(new Event("vega-offline-ready"));
      if (continuePlayback) this.startPlayback();
      this.completionEmitted = false;
      this.startTransportLoop();
      const completion = () => {
        if (!active() || this.completionEmitted || !player.player.state.finished) return;
        this.completionEmitted = true;
        if (this.continuousPlay)
          this.dispatchEvent(
            new CustomEvent("haneoka-story-finished", {
              bubbles: true,
              detail: { storyId: String(story.storyId) },
            }),
          );
      };
      this.stopCompletionObserver = player.player.subscribePresentationObserver(completion);
      completion();
    } catch (error) {
      if (!active()) {
        if (!(error instanceof Error && error.name === "AbortError"))
          console.error("[vega-story] superseded boot failed", error);
        return;
      }
      console.error(error);
      this.issue = error instanceof Error ? error.message : String(error);
      loadingReporter.fail(error);
      this.phase = "error";
      await this.disposePlayer().catch((error) => console.error("[vega-story] failed boot cleanup failed", error));
    }
  }

  private refreshPlayerLocale() {
    const player = this.handle;
    if (!player) return;
    player.player.runtime.displayNameJoiner = this.speakerNameJoiner();
    player.shell?.setSetting("uiLanguage", this.locale);
    player.player.setLocale(this.locale, { refresh: true });
    this.appliedLocale = this.locale;
    this.requestUpdate();
  }
  private speakerNameJoiner(locale = this.locale): string {
    // Display punctuation follows the UI even when dialogue falls back to
    // another content language. Keep the authored target delimiter intact.
    return speakerNameJoiners[locale] ?? enRelationships.relationships.speakerNameSeparator;
  }
  private legacySettings() {
    const defaults = { autoDelay: 0.5, bgmVolume: 1, voiceVolume: 1, seVolume: 1 };
    try {
      const value = JSON.parse(localStorage.getItem("haneoka:story-player:v1") || "null") as RecordValue | null;
      if (!value) return defaults;
      return {
        ...defaults,
        masterVolume: Number(value.volume ?? 1),
        bgmVolume: Number(value.volumeBgm ?? 1),
        bgmEnabled: value.bgmEnabled !== false,
        autoDelay: Number(value.autoPlayDelaySeconds ?? 0.5),
        instantText: Boolean(value.instantText),
        subtitlesEnabled: value.subtitlesEnabled !== false,
        textSize: Number(value.textSize ?? 1),
      };
    } catch {
      return defaults;
    }
  }
  private localizedTextResolver() {
    const sourceLocales: Record<string, string> = { jp: "ja", en: "en", tw: "zh-TW", cn: "zh-CN", kr: "ko" };
    const sourceLocale = this.providerBase
      ? (typeof this.story.sourceLocale === "string" ? this.story.sourceLocale.trim() : "") ||
        sourceLocales[String(this.story.sourceServer || "").toLowerCase()]
      : undefined;
    return (value: unknown): StoryResolvedText => {
      const resolved = resolveLocalizedText(value, this.locale, sourceLocale);
      return { text: resolved.text, lang: resolved.locale };
    };
  }

  private startBootStateObserver(
    state: ReturnType<typeof createVegaPlayerState>,
    active: () => boolean,
    updateProgress: () => void,
  ) {
    this.stopBootStateObserver();
    this.playerState = state;
    const update = () => {
      if (!active() || this.phase !== "booting" || this.playerState !== state) {
        this.bootStateTimer = 0;
        return;
      }
      // The state object is created by this host and passed through the public
      // engine option; this observes owned preload state, not engine internals.
      this.requestUpdate();
      updateProgress();
      this.bootStateTimer = window.setTimeout(update, 100);
    };
    this.bootStateTimer = window.setTimeout(update, 0);
  }

  private stopBootStateObserver() {
    if (this.bootStateTimer) window.clearTimeout(this.bootStateTimer);
    this.bootStateTimer = 0;
  }

  private bootLoadingLabel() {
    return [uiText(this.locale, "common.states.loading"), this.bootStageLabel()].filter(Boolean).join(separator());
  }

  private bootProgress() {
    const preload = this.playerState?.preload;
    const rawDone = Number(preload?.done);
    const rawTotal = Number(preload?.total);
    const done = Number.isFinite(rawDone) && rawDone >= 0 ? Math.floor(rawDone) : 0;
    const total = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.floor(rawTotal) : 0;
    const stage = String(preload?.label || "").trim();
    const stageLabel = stage === "scene index" ? this.ui("sceneIndex") : stage ? this.ui("resources") : "";
    return {
      done,
      total,
      determinate: total > 0 && done <= total,
      stageLabel: [this.ui("preparing"), stageLabel].filter(Boolean).join(separator()),
    };
  }

  private bootStageLabel() {
    const { done, total, stageLabel } = this.bootProgress();
    const count =
      total > 0
        ? `${done}/${total} ${this.ui("preparationTasks")}`
        : done > 0
          ? `${done} ${this.ui("preparationTasks")}`
          : "";
    return [stageLabel, count].filter(Boolean).join(separator());
  }

  /**
   * The port the site owns: with `externalPlaybackControls` the Haneoka theme
   * keeps its in-game menu but leaves the transport to this element, which
   * renders the shared playback footer the chart player uses.
   */
  private themeHostAdapter(): HaneokaThemeHost {
    const snapshot = (): HaneokaThemeHostSnapshot => {
      const player = this.handle?.player;
      const shell = this.handle?.shell;
      const settings = shell?.currentSettings ?? shell?.snapshot().settings;
      const timeline = player?.currentSeekProgress() ?? { ratio: 0, label: "", ordinal: 0, maximum: 0 };
      return {
        autoAdvance: player?.state.autoPlay ?? false,
        autoAdvanceDisabled: !player?.state.ready,
        instantText: settings?.instantText ?? false,
        subtitlesEnabled: settings?.subtitlesEnabled ?? true,
        videoVisible: player?.state.video.visible ?? false,
        fullscreen: this.fullscreenActive,
        bgmEnabled: settings?.bgmEnabled ?? true,
        volume: settings?.masterVolume ?? 1,
        bgmVolume: settings?.bgmVolume ?? 1,
        autoPlayDelaySeconds: settings?.autoDelay ?? 0.5,
        maximumAutoPlayDelaySeconds: 30,
        textSize: settings?.textSize ?? 1,
        progress: timeline.ratio,
        progressEnabled: timeline.maximum > 0,
        progressLabel: timeline.label || undefined,
        playbackControlsVisible: this.transportVisible && !this.transportCollapsed,
      };
    };
    return {
      externalPlaybackControls: true,
      setPlaybackControlsVisible: (visible) => {
        if (visible) this.transportVisibility.expand();
        else this.transportVisibility.collapse();
      },
      snapshot,
      subscribe: (listener) => {
        const shell = this.handle?.shell;
        if (!shell) return { dispose() {} };
        const subscription = shell.subscribe(() => listener(snapshot()));
        return {
          dispose() {
            if (typeof subscription === "function") void subscription();
            else if ("dispose" in subscription) void subscription.dispose();
            else if ("destroy" in subscription) void subscription.destroy();
            else void subscription.close();
          },
        };
      },
      toggleAutoAdvance: () => {
        if (!this.started) this.startPlayback();
        this.handle?.player.toggleAuto();
      },
      setInstantText: (value) => this.handle?.shell?.setSetting("instantText", value),
      setSubtitlesEnabled: (value) => this.handle?.shell?.setSetting("subtitlesEnabled", value),
      setBgmEnabled: (value) => this.handle?.shell?.setSetting("bgmEnabled", value),
      setVolume: (value) => this.handle?.shell?.setSetting("masterVolume", value),
      setBgmVolume: (value) => this.handle?.shell?.setSetting("bgmVolume", value),
      setAutoPlayDelaySeconds: (value) => this.handle?.shell?.setSetting("autoDelay", value),
      setTextSize: (value) => this.handle?.shell?.setSetting("textSize", value),
      seekProgress: (value) => void this.commitTransportSeek(value * this.maximum),
      skipCurrentVideo: () => this.handle?.player.skipCurrentVideo(),
      toggleFullscreen: () => void this.toggleFullscreen(),
    };
  }

  private ui(key: StoryTransportKey) {
    if (key === "collapse" || key === "expand") return uiText(this.locale, uiLabelPaths[key] ?? key);
    return clientText(this.locale, `story.playback.${key}`, key);
  }

  private collapseTransport = () => {
    this.transportVisibility.collapse();
    void this.updateComplete.then(() => this.querySelector<HTMLElement>(".haneoka-menu-entry")?.focus());
  };

  private startTransportLoop() {
    cancelAnimationFrame(this.transportFrame);
    let previousPaint = -Infinity;
    let preparedCommand = -1;
    let savedOrdinal = this.offlineProgress?.ordinal;
    const paint = (time: number) => {
      const handle = this.handle;
      if (!handle) return;
      if (time - previousPaint < 100) {
        this.transportFrame = requestAnimationFrame(paint);
        return;
      }
      previousPaint = time;
      const state = handle.player.state;
      if (state.error && state.error !== this.playbackError) {
        this.playbackError = state.error;
        console.error("[vega-story] playback failed", state.error);
        this.phase = "error";
        this.issue = uiText(this.locale, "common.states.error");
      }
      if (state.ready && preparedCommand !== state.commandIndex) {
        preparedCommand = state.commandIndex;
        const sounds = handle.player.SoundManager as typeof handle.player.SoundManager & {
          prepareForCommand?(index: number): void;
        };
        sounds.prepareForCommand?.(state.commandIndex);
      }
      if (state.playing && !this.started) this.started = true;
      const shell = handle.shell;
      const screen = shell?.currentScreen ?? shell?.snapshot().screen ?? "game";
      const timeline = handle.player.currentSeekProgress();
      const visible = this.phase === "ready" && screen === "game" && !state.loading && state.ready;
      this.transportVisibility.setPlaying(Boolean(!this.videoExport && state.playing && !state.paused));
      if (visible !== this.transportVisible) this.transportVisible = visible;
      if (state.autoPlay !== this.autoMode) this.autoMode = state.autoPlay;
      if (Boolean(state.finished) !== this.completed) this.completed = Boolean(state.finished);
      if (timeline.maximum !== this.maximum) this.maximum = timeline.maximum;
      if (!this.scrubbing && timeline.ordinal !== this.ordinal) this.ordinal = timeline.ordinal;
      if (visible && this.started && !this.videoExport && !this.scrubbing && this.offlineProgress && timeline.ordinal !== savedOrdinal) {
        this.offlineProgress.save(timeline.ordinal);
        savedOrdinal = timeline.ordinal;
      }
      this.transportFrame = requestAnimationFrame(paint);
    };
    this.transportFrame = requestAnimationFrame(paint);
  }

  private startPlayback = () => {
    if (!this.handle || this.phase !== "ready" || this.videoExport) return;
    this.started = true;
    this.handle.shell?.resume();
  };

  private exportVideo = async () => {
    if (this.videoExport) {
      this.videoExport.abort();
      return;
    }
    const handle = this.handle;
    const engine = this.engine;
    if (!engine || !handle || this.phase !== "ready" || this.scrubbing) return;
    const reader = handle.player;
    const resumeReader = reader.state.playing && !reader.state.paused;
    const controller = new AbortController();
    const { signal } = controller;
    this.videoExport = controller;
    if (resumeReader) reader.pause();
    const restoreReader = () => {
      if (this.videoExport !== controller) return;
      this.videoExport = undefined;
      if (resumeReader && this.handle === handle && this.isConnected) reader.resume();
    };
    signal.addEventListener("abort", restoreReader, { once: true });
    try {
      const video = await this.recordEpisode(engine, handle, signal);
      signal.throwIfAborted();
      await downloadBlob(video, `${this.story.storyId}.webm`);
    } catch (error) {
      if (!signal.aborted) {
        console.error("[vega-story] video export failed", error);
        snackbar(uiText(this.locale, "story.share.videoFailed"), { error: true });
      }
    } finally {
      signal.removeEventListener("abort", restoreReader);
      restoreReader();
    }
  };

  private async recordEpisode(engine: VegaEngine, reader: VegaPlayerHandle, signal: AbortSignal): Promise<Blob> {
    const { FixedStageRecording } = await import("@haneoka/vega/preview");
    signal.throwIfAborted();
    const mount = this.ownerDocument.createElement("div");
    mount.inert = true;
    Object.assign(mount.style, { position: "fixed", left: "-200vw", top: "0", width: "1280px", height: "720px" });
    this.ownerDocument.body.append(mount);
    this.captureSignals.set(mount, signal);
    const removeMount = () => mount.remove();
    signal.addEventListener("abort", removeMount, { once: true });
    let capture: VegaPlayerHandle | undefined;
    try {
      const storage = new Map<string, string>();
      capture = await engine.createPlayer({
        mount,
        story: reader.player.story,
        ...(this.offlineResources ? { resources: this.offlineResources } : {}),
        resolveLocalizedText: reader.player.resolveLocalizedText,
        displayNameJoiner: reader.player.runtime.displayNameJoiner,
        renderBackend: "vega-three-webgl2",
        externalPlaybackControls: true,
        theme: "haneoka",
        shell: {
          initialScreen: "game",
          initialSettings: reader.shell?.snapshot().settings,
          storage: {
            read: async (key) => storage.get(key) ?? null,
            write: async (key, value) => { storage.set(key, value); },
            remove: async (key) => { storage.delete(key); },
            list: async (prefix) => [...storage.keys()].filter((key) => key.startsWith(prefix)),
          },
        },
      });
      signal.throwIfAborted();
      const player = capture.player;
      player.setLocale("auto", { refresh: true });
      player.importSeekDecisions(reader.player.exportSeekDecisions());
      if (typeof player.story.vegaEntryKey === "string") player.navigateToKey(player.story.vegaEntryKey);
      const recording = await FixedStageRecording.start(
        player,
        { width: 1280, height: 720, fps: 24, container: "webm", burnSubtitles: true },
        () => {},
      );
      const cancel = () => recording.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        signal.throwIfAborted();
        player.resume();
        await recording.play();
        signal.throwIfAborted();
        return await recording.stop();
      } finally {
        signal.removeEventListener("abort", cancel);
        await recording.dispose();
      }
    } finally {
      try {
        await capture?.dispose();
      } finally {
        this.captureSignals.delete(mount);
        signal.removeEventListener("abort", removeMount);
        mount.remove();
      }
    }
  }

  private toggleAutoMode() {
    if (this.completed) {
      this.completionEmitted = false;
      void this.handle?.shell?.start();
      return;
    }
    if (!this.started) {
      this.startPlayback();
      return;
    }
    if (this.handle && !this.handle.player.state.playing) this.handle.shell?.resume();
    this.handle?.player.toggleAuto();
  }

  private seekTransportRatio(ratio: number) {
    const handle = this.handle;
    if (!handle) return;
    try {
      const target = handle.player.resolveSeekRatio(ratio);
      // A rejected seek degrades to a no-op: playback never surfaces an error
      // panel mid-episode, the transport simply keeps its previous position.
      void handle.player.seekTo(target, { resume: false }).catch((error) => {
        console.warn("[vega-story] seek failed; keeping the current position", error);
      });
    } catch (error) {
      console.warn("[vega-story] seek rejected; keeping the current position", error);
    }
  }

  private previewTransportSeek(ordinal: number) {
    const handle = this.handle;
    if (!handle) return;
    this.transportSeekRevision++;
    const player = handle.player;
    const maximum = Math.max(1, this.maximum);
    const value = Math.max(0, Math.min(maximum, Math.round(ordinal)));
    const wasScrubbing = this.scrubbing;
    this.scrubbing = true;
    this.transportVisibility.setScrubbing(true);
    if (!wasScrubbing) {
      this.resumeAfterScrub = player.state.playing && !player.state.paused;
    }
    player.pause();
    this.ordinal = value;
    this.seekTransportRatio(value / maximum);
  }

  private async commitTransportSeek(ordinal: number) {
    const handle = this.handle;
    if (!handle) return;
    const player = handle.player;
    const revision = ++this.transportSeekRevision;
    this.transportIssue = "";
    this.failedSeek = undefined;
    // A change-only interaction has the same ownership as a pointer preview.
    if (!this.scrubbing) {
      this.resumeAfterScrub = player.state.playing && !player.state.paused;
      this.scrubbing = true;
      this.transportVisibility.setScrubbing(true);
      player.pause();
    }
    const maximum = Math.max(1, this.maximum);
    const value = Math.max(0, Math.min(maximum, Math.round(ordinal)));
    try {
      await player.seekTo(player.resolveSeekRatio(value / maximum), { resume: false });
      if (this.handle !== handle || !this.isConnected || revision !== this.transportSeekRevision) return;
      player.holdRestoredDialogue();
    } catch (error) {
      if (this.handle !== handle || !this.isConnected || revision !== this.transportSeekRevision) return;
      // Core restores the previous checkpoint after a failed target. Keep its
      // canvas mounted and offer a retry of the requested line and play intent.
      this.transportIssue = error instanceof Error ? error.message : String(error);
      this.failedSeek = { ordinal: value, resume: this.resumeAfterScrub };
      this.resumeAfterScrub = false;
    }
    if (this.resumeAfterScrub && player.state.ready && (!handle.shell || handle.shell.snapshot().screen === "game")) {
      player.resume();
      void player.play().catch(() => undefined);
    }
    this.resumeAfterScrub = false;
    this.scrubbing = false;
    this.transportVisibility.setScrubbing(false);
  }

  private retryTransportSeek = () => {
    const failed = this.failedSeek;
    const player = this.handle?.player;
    if (!failed || !player || this.videoExport) return;
    this.scrubbing = true;
    this.resumeAfterScrub = failed.resume;
    this.transportVisibility.setScrubbing(true);
    player.pause();
    void this.commitTransportSeek(failed.ordinal);
  };

  /**
   * Native element fullscreen where WebKit allows it; on iOS Safari, which has
   * no element fullscreen at all, the detail pane expands over the viewport
   * instead (see [data-story-fullscreen] in story.css).
   */
  async toggleFullscreen(): Promise<boolean> {
    if (this.viewportFullscreen.isActive()) return this.viewportFullscreen.exit();
    if (document.fullscreenElement) return this.exitNativeFullscreen();

    if (
      typeof document.documentElement.requestFullscreen !== "function" ||
      typeof this.requestFullscreen !== "function"
    ) {
      return this.viewportFullscreen.enter();
    }

    try {
      await this.requestFullscreen();
    } catch {
      // Some WebKit/embedded hosts expose the method but reject the element.
      // Only enter the pane fallback when native fullscreen is truly absent.
      if (!document.fullscreenElement) return this.viewportFullscreen.enter();
      return this.syncFullscreenState();
    }

    return this.syncFullscreenState();
  }

  private async exitNativeFullscreen(): Promise<boolean> {
    if (typeof document.exitFullscreen !== "function") {
      this.syncFullscreenState();
      return true;
    }
    try {
      await document.exitFullscreen();
    } catch {
      // The browser still owns the native fullscreen session. Report that
      // state to callers so the exit control remains actionable.
      this.syncFullscreenState();
      return true;
    }
    return this.syncFullscreenState();
  }

  private fullscreenChanged = () => this.syncFullscreenState();

  private syncFullscreenState(): boolean {
    const active = this.viewportFullscreen.isActive() || document.fullscreenElement === this;
    if (active === this.fullscreenActive) return active;
    this.fullscreenActive = active;
    this.dispatchEvent(new CustomEvent("vega-story-fullscreen", { bubbles: true, detail: { active } }));
    return active;
  }

  private async disposePlayer() {
    const exporting = this.videoExport;
    this.videoExport = undefined;
    exporting?.abort();
    this.transportSeekRevision++;
    this.scrubbing = false;
    this.resumeAfterScrub = false;
    this.failedSeek = undefined;
    this.transportIssue = "";
    cancelAnimationFrame(this.transportFrame);
    this.stopBootStateObserver();
    this.stopCompletionObserver?.();
    this.stopCompletionObserver = undefined;
    this.stopSpeakerLocaleObserver?.();
    this.stopSpeakerLocaleObserver = undefined;
    const engine = this.engine;
    const handle = this.handle;
    this.engine = undefined;
    this.handle = undefined;
    this.transportVisible = false;
    this.autoMode = false;
    this.completed = false;
    this.transportVisibility.setPlaying(false);
    this.transportVisibility.setScrubbing(false);
    this.ordinal = 0;
    this.maximum = 0;
    this.playerState = undefined;
    this.appliedLocale = "";
    // Engine finalizers dispose UI before the player. Start the player's
    // idempotent teardown independently so a slow UI/plugin finalizer cannot
    // retain episode file leases, decoded audio or model resources.
    const playerDisposal = Promise.resolve().then(() => handle?.player.dispose({ releaseTextures: true }));
    const engineDisposal = Promise.resolve().then(() => engine?.dispose());
    const results = await Promise.allSettled([playerDisposal, engineDisposal]);
    const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    if (errors.length) throw new AggregateError(errors, "Failed to dispose Vega story player");
  }

  private retryPlayer = () => {
    if (!this.isConnected) return;
    void this.load();
  };

  render() {
    const { done, total, determinate } = this.bootProgress();
    const loadingLabel = this.bootLoadingLabel();
    return html`
      <section
        class="vega-story-runtime"
        data-phase=${this.phase}
        aria-busy=${this.phase === "loading" || this.phase === "booting" ? "true" : "false"}
      >
        ${
          this.phase === "loading" || this.phase === "booting"
            ? html`
                <div class="vega-story-runtime__loading">
                  <div class="state">
                    <md-linear-progress
                      style="inline-size: 100%"
                      ${ref(prepareMaterialProgress)}
                      ?indeterminate=${!determinate}
                      value=${determinate ? done / total : nothing}
                      aria-label=${loadingLabel}
                      aria-valuetext=${loadingLabel}
                    ></md-linear-progress>
                    <span class="state__body" role="status">${loadingLabel}</span>
                  </div>
                </div>
              `
            : ""
        }
        ${
          this.phase === "error"
            ? html`
                <div class="vega-story-runtime__error">
                  <div class="notice" role="alert">
                    <p>${this.issue}</p>
                    <button class="button button--tonal" type="button" @click=${this.retryPlayer}>
                      ${uiText(this.locale, "common.actions.retry")}
                    </button>
                  </div>
                </div>
              `
            : ""
        }
        <div
          class="vega-story-runtime__mount"
          ?inert=${Boolean(this.videoExport)}
          aria-busy=${this.phase === "loading" || this.phase === "booting" ? "true" : "false"}
          @click=${(event: MouseEvent) => {
            if (
              !this.started &&
              !(event.target as Element)?.closest("button, input, select, a, [role=button], [data-vega-ui-slot]")
            )
              this.startPlayback();
          }}
        ></div>
        ${
          this.phase === "ready" && !this.started && !this.videoExport
            ? html`
                <div class="vega-story-runtime__start">
                  <button class="button button--tonal" type="button" @click=${this.startPlayback}>
                    <svg class="material-icon" width="24" height="24" aria-hidden="true">
                      <use href="/icons.svg#play_arrow"></use>
                    </svg>
                    ${uiText(this.locale, "common.actions.play")}
                  </button>
                </div>
              `
            : nothing
        }
        ${this.renderTransport()}
        ${
          this.phase === "ready" && this.transportIssue && !this.videoExport
            ? html`
                <div class="vega-story-runtime__transport-error" role="alert">
                  <p>${this.transportIssue}</p>
                  <button class="button button--tonal" type="button" @click=${this.retryTransportSeek}>
                    ${uiText(this.locale, "common.actions.retry")}
                  </button>
                </div>
              `
            : nothing
        }
      </section>
    `;
  }
  private renderTransport() {
    if (this.phase !== "ready") return nothing;
    return renderStoryTransport({
      visible: this.transportVisible,
      collapsed: this.transportCollapsed && !this.videoExport,
      started: this.started,
      completed: this.completed,
      auto: this.autoMode,
      fullscreen: this.fullscreenActive,
      ordinal: this.ordinal,
      maximum: Math.max(0, this.maximum),
      video: {
        recording: Boolean(this.videoExport),
        label: uiText(this.locale, this.videoExport ? "story.share.cancelVideo" : "story.share.exportStoryVideo"),
        onClick: this.exportVideo,
      },
      labels: {
        controls: uiText(this.locale, "media.audio.morePlaybackControls"),
        play: uiText(this.locale, "common.actions.play"),
        replay: uiText(this.locale, "common.actions.replay"),
        auto: this.ui("auto"),
        progress: this.ui("storyProgress"),
        fullscreen: uiText(this.locale, "common.actions.fullscreen"),
        fullscreenExit: uiText(this.locale, "common.actions.fullscreenExit"),
        collapse: this.ui("collapse"),
      },
      onPlay: () => this.toggleAutoMode(),
      onPreviewSeek: (ordinal) => this.previewTransportSeek(ordinal),
      onSeek: (ordinal) => void this.commitTransportSeek(ordinal),
      onFullscreen: () => void this.toggleFullscreen(),
      onCollapse: this.collapseTransport,
    });
  }
}
if (!customElements.get("vega-story-stage")) customElements.define("vega-story-stage", VegaStoryStage);
