// L3 — GEB
// Input: 页面资料、跨服选择、Box 状态与用户设置。
// Output: 配队、成长、活动、导入和结果展示的 Lit 工作区；提供已加载的单服发行资料用于 SS 参考查询。
// Pos: [Map](L2-2.md)；当前配队界面状态所有者，连接子视图与控制器。
// Effects/Dependencies: 创建 BoxStore／EngineClient，加载资料、按命名空间恢复配队默认选项，复用固定谱面缓存按 JUST 覆盖条件更新上限、预取已选谱面、同步账户数据并管理 Worker 与 DOM 生命周期；按活动类型投影刷取目标和 CP 条件，仅为当前挑战演出投影活动属性；本次配队的卡牌参与状态按任务覆盖，临时卡仅覆盖工作视图，离页或切换账号／区服清除；连接期间更新标题栏，按任务隔离结果并恢复滚动。
// 资料页保留来源任务及其参选视图；激奏编辑草稿在资料往返和版式切换中保留，应用后才成为固定阵容。
import { observeDetailLocation, openDetailLocation } from "../lib/detail-navigation";
import { scrollableTabBar } from "./ui/scrollable-tabs";
import { observeSongDisplay } from "../lib/song-display";
import { visibleTeamBuilderData, visibleTeamBox } from "../lib/team-builder/visibility";
import { observeSpoilerContent } from "../lib/spoiler-content";
import { TemporaryCards, type TemporaryCardKind } from "./team-builder/temporary-cards";
import { Planner } from "./team-builder/planner";
import { renderPlanner } from "./team-builder/planner-view";
import { projectPlannerData, plannerMetadata, plannerMaster, PLANNER_ID_START } from "../lib/team-builder/planner-data";
import { renderSkillRoleEditor, type SkillRoleEdit } from "./team-builder/skill-role-controls";
import { ResultAnalysis } from "./team-builder/result-analysis";
import { hasSkillRoleLimits } from "../lib/team-builder/skill-roles";
import { compileRewardPlan, effectiveRewardPlan, legacyRewardPlan, rewardPlan } from "../lib/team-builder/reward-plan";
import { resolveManualEvent } from "../lib/team-builder/manual-event";
import {
  MAX_GEKISO_COUNT,
  teamConstraintLimits,
  validGekisoCount,
  type TeamConstraintLimits,
} from "../lib/team-builder/constraint-feasibility";
import { ptFieldInvalid } from "./team-builder/pt-fields";
import { renderCardPicker } from "./team-builder/card-picker";
import { ResultComparison } from "./team-builder/result-comparison";
import { TeamGrowthComparison, type TeamGrowthPriorityMode, type TeamGrowthPriorityResult } from "./team-builder/team-growth";
import { usesPtResults } from "./team-builder/score-goal";
import { clearManualOrders, manualSettingsFromResult, seedManualOrder } from "./team-builder/manual-results";
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { LitElement, html, nothing, type TemplateResult } from "lit";
import { hydrateWorkspace as hydrate } from "./shared/hydrate-workspace";
import { readPageData, waitForPageData } from "../lib/page-data";
import { navigationDocumentUrl, returnLink } from "../lib/document-url";
import type { TeamBuilderPageData } from "../server/tool-page-data";
import "@material/web/checkbox/checkbox.js";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import "@material/web/slider/slider.js";
import "@material/web/textfield/outlined-text-field.js";
import { clientText } from "../i18n/client";
import { beginLoading } from "../lib/loading-progress";
import { COMPACT, watchMedia } from "./ui/media";
import { isPublicReleaseServer, readReleaseServer } from "../lib/release-server";
import { currentTeamPage } from "../lib/team-builder/data/live-release";
import { fetchCatalogVisuals } from "../lib/catalog-visuals";
import { fetchCrossServerTeamBuilderData, mergeTeamBuilderData } from "../lib/team-builder/data/cross-server";
import { visibleContentServers } from "../lib/content-sources";
import type { TeamBuilderData } from "../lib/team-builder/data";
import { compileFromTeamData, trialSettlementTables, type EngineMaster } from "../lib/team-builder/engine/master";
import { LIVE_BOOST_COSTS, liveBoostRow } from "../lib/team-builder/engine/boosts";
import { maxAccountPlayer, maxMemberGrowth, maxSnapGrowth } from "../lib/team-builder/engine/box";
import { clock, completeResponse, emptyResponse, singleSongRequest } from "../lib/team-builder/engine/execution";
import { ENGINE_MODEL_VERSION, EngineClient, type ProofProgress } from "../lib/team-builder/engine/client";
import type { EngineChart } from "../lib/team-builder/engine/protocol";
import { isPlayerScoreRank } from "../lib/team-builder/engine/api";
import type {
  EngineHit,
  EngineRequest,
  EngineResponse,
  Goal,
  SongRef,
  TeamEvaluation,
} from "../lib/team-builder/engine/api";
import { acquireTeamBox, songFavoriteKey } from "../lib/song-favorites";
import type { BoxStore, BoxSnapshot } from "../lib/team-builder/sync/box-store";
import { cardIdOf, engineInputs, readBox, type BoxView } from "../lib/team-builder/sync/box-view";
import type { BoxValue } from "../lib/team-builder/sync/box-doc";
import { iconButton, rovingKeydown, segmented } from "./ui/controls";
import { clearAppBarActions, setAppBarActions, setAppBarSearch } from "../lib/app-bar";
import { modal } from "./ui/modal";
import { LazyImages } from "./ui/lazy-images";
import { icon } from "./ui/icon";
import {
  type BoxFilters,
  type BuildSettings,
  type FarmingSettings,
  type Tab,
} from "./team-builder/types";
import { cardRarityAtLeast } from "../lib/card-rarity";
import {
  challengeEventForGoal,
  farmingChallenge,
  farmingTrial,
  farmingConditions,
  farmingMode,
  farmingSettings,
  fullManualGrowth,
  parseOpponents,
  justWindowGoal,
  resolveLuckSamples,
  resolveJustWindow,
  skipRecordForEvent,
  validJustWindowInput,
  BUILD_DRAFTS,
  restoreTaskDrafts,
  type BuildDraftKind,
} from "./team-builder/workspace-state";
import { renderGekisoHelp } from "./team-builder/gekiso-help";
import { latestStartedEvent, renderBuildTab } from "./team-builder/build-tab";
import { snackbar } from "../lib/snackbar";
import { renderBoxTab, renderCardEditor, renderUndoAction, renderTemporaryActions } from "./team-builder/box-tab";
import { renderAccountTab } from "./team-builder/account-tab";
import {
  evaluate as evaluateManual,
  manualReady,
  renderTeamsTab,
  renderManualTeamTab,
  renderLiveTeamPicker,
  renderSongComparisonTab,
} from "./team-builder/teams-tab";
import { renderSongPicker, type SongPickerState } from "./team-builder/song-picker";
import { ImportController } from "./team-builder/importers";
import { Catalog, sectionHeading } from "./team-builder/catalog";
import { songMissions } from "../lib/catalog-filters";
import { PtController, renderPtTab } from "./team-builder/pt-tab";
import { SongComparison } from "./team-builder/song-comparison";
import "./team-builder/online-room";
import type { EventRoomDraft } from "../lib/team-builder/cooperative-room";
import { ArenaController, renderArenaTab } from "./team-builder/arena-tab";
import { ChallengeController, renderChallengeTab } from "./team-builder/challenge-tab";
import { gameLogImportLabel, SHOW_LOCAL_GAME_SAVE_IMPORT } from "./shared/game-log-entry";
import { stopParking } from "./team-builder/parking-view";
import { availableOnServer, readFormation, type ComparisonSettings, type Formation } from "../lib/team-builder/song-comparison";
import { activeSongRules, ORIGINAL_SONG_RULES } from "../lib/team-builder/arena";
import { arenaReleased } from "../lib/team-builder/arena";
import { appCall, inApp, type AppBoxImport } from "../lib/app-bridge";
import { isGameToolAccountId, legacyToolAccount, type GameToolAccount } from "../lib/game-tool-accounts";
import {
  captureGameToolSaveByKey,
  gameToolAccountDirectoryKnown,
  gameToolOwner,
  GAME_TOOL_ACCOUNTS_CHANGED,
  getGameToolAccount,
  refreshGameToolAccounts,
  selectedGameToolAccount,
  selectGameToolAccount,
} from "../lib/game-tool-account-store";
import { setGameToolAccountAction } from "./game-tool-account-picker";

import { separator } from "../lib/natural-text";
import { assumeMember, assumeSnap } from "../lib/team-builder/assumed-growth";
import type { MemberInput, SnapInput } from "../lib/team-builder/engine/box";
const sectionFor = {
  build: "build", arena: "arena", live: "live", "song-comparison": "live", room: "live",
  challenge: "challenge", pt: "challenge", box: "box", account: "box", teams: "box",
} as const satisfies Record<Tab, Tab>;

function linkedTab(value: string | null): Tab | undefined {
  return value && Object.hasOwn(sectionFor, value) ? value as Tab : undefined;
}

/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  account: "navigation.account",
  all: "common.states.all",
  challenge: "navigation.challenge",
  error: "common.states.error",
  score: "catalog.analysis.fields.score",
  skip: "common.actions.skip",
  title: "common.fields.title",
};

const BUILD_PREFERENCES = ["pref.build", ...BUILD_DRAFTS.map(key => `pref.${key}`), "pref.arena", "pref.song-comparison", "pref.song-picker"] as const;
const SYNC_OWNER = "team-builder-sync";
const SEARCH_OWNER = "team-builder-search";
const LAYOUT_KEY = "haneoka.team-builder.layout";
export type ManualTeam = Formation;

interface InputIssue {
  field: string;
  fields?: string[];
  validation?: boolean;
  message: string;
  rosterFix?: "add" | "include" | "limits";
}

export class TeamBuilder extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
  };
  declare locale: string;
  declare server: string;

  data: TeamBuilderData | null = null;
  publicData: TeamBuilderData | null = null;
  private sourceData: TeamBuilderData | null = null;
  master: EngineMaster | null = null;
  catalog: Catalog | null = null;
  snapshot: BoxSnapshot | null = null;
  view: BoxView | null = null;
  private participation = new Map<Tab, Record<TemporaryCardKind, Map<number, boolean>>>();
  private persistentBoxView: BoxView | null = null;
  readonly temporary = new TemporaryCards();
  readonly planner = new Planner(this);
  temporaryPicker: TemporaryCardKind | null = null;
  temporaryDraft: { kind: TemporaryCardKind; cardId: number } | null = null;
  get persistentView() {
    return this.persistentBoxView ?? this.view;
  }
  store: BoxStore | null = null;
  private boxBinding?: ReturnType<typeof acquireTeamBox>;
  private favoriteDirectoryReady = false;
  get songFavoritesReady() {
    return this.favoriteDirectoryReady && this.snapshot?.owner === this.gameAccountOwner && this.snapshot?.status !== "signed-out";
  }
  private readonly prepareSongFavorites = async () => {
    this.favoriteDirectoryReady = false;
    this.requestUpdate();
    const binding = this.boxBinding;
    if (!binding) return;
    await Promise.resolve();
    await Promise.all([refreshGameToolAccounts(), binding.started]);
    if (this.boxBinding !== binding) return;
    this.favoriteDirectoryReady = gameToolAccountDirectoryKnown(this.gameAccountOwner);
    this.requestUpdate();
  };
  engine: EngineClient | null = null;
  farmResultMode: "recommendation" | "event" | null = null;
  imports: ImportController = new ImportController(this);
  /** Open a native or browser save review once the target Box is ready. */
  private pendingImportChecked = false;
  private pendingAppBoxImport: AppBoxImport | null = null;
  private pendingBoxAccount = "";
  gameAccount?: GameToolAccount;
  get checkpointOwner() {
    return JSON.stringify([this.snapshot?.owner ?? null, this.gameAccount?.id]);
  }
  private gameAccountOwner: string | null = null;
  private gameAccountsChanged = () => {
    const current = this.gameAccount && getGameToolAccount(this.gameAccount.id, "team");
    const selected = selectedGameToolAccount("team", this.server);
    if (
      this.gameAccount &&
      (this.gameAccountOwner !== gameToolOwner() ||
        !current ||
        (!isGameToolAccountId(current.id) && isGameToolAccountId(selected.id)))
    ) {
      void this.load(selected.server, selected);
    } else if (current) {
      this.gameAccount = current;
      if (!this.favoriteDirectoryReady) void this.prepareSongFavorites();
    }
    this.requestUpdate();
  };
  skillRoleEditor: SkillRoleEdit | null = null;
  analysis = new ResultAnalysis(this);
  pt = new PtController(this);
  songComparison = new SongComparison(this);
  teamGrowth = new TeamGrowthComparison(this);
  arena = new ArenaController(this);
  readonly challenge = new ChallengeController(this);
  private task: { token: symbol; kind: string } | null = null;
  acquireTask(kind: string) {
    if (this.task || this.running || this.manualBusy || this.livePage) return null;
    const token = Symbol(kind);
    this.task = { token, kind };
    this.running = true;
    this.requestUpdate();
    return token;
  }
  ownsTask(token: symbol) {
    return this.task?.token === token;
  }
  get taskKind() {
    return this.task?.kind;
  }
  releaseTask(token: symbol) {
    if (!this.ownsTask(token)) return;
    this.task = null;
    this.running = false;
    this.requestUpdate();
  }
  private confirmReset = false;
  private resetTasks() {
    this.activeSearch = null;
    this.catalog?.dispose();
    this.skillRoleEditor = null;
    this.analysis.close();
    this.teamGrowth.close();
    this.songComparison.dispose();
    this.arena.dispose();
    this.pt.dispose();
    this.challenge.total.dispose();
    this.farmResultMode = null;
    this.engine?.cancel();
    this.task = null;
    this.running = false;
    this.manualBusy = false;
    this.growth = null;
    this.progress = null;
    this.manualResults = null;
    this.manualSuggestions = null;
    this.manualSuggesting = -1;
    this.activeManualContext = "";
    this.submitted = false;
    this.taskResults.clear();
    this.participation.clear();
    this.manualBaseline = null;
    this.manualPin = false;
    this.swapOriginal = null;
    this.autoEvaluated = "";
    clearManualOrders(this);
    this.comparisons.clear();
    this.conditionsOpen = false;
    this.scrollPositions.clear();
    this.results = null;
    this.resultInputs = null;
    this.resultSettings = null;
    this.resultsFor = "";
    this.songPicker?.recommendationRequest?.abort();
    this.songPicker = null;
    this.slotPicker = null;
    this.liveTeamDraft = null;
    this.liveTeamPickerOpen = false;
    this.songPickerPreferences.clear();
  }

  compactConditions = false;
  conditionsOpen = false;
  private layoutObserver?: ResizeObserver;
  private workspaceTool?: HTMLElement;
  private workspaceLayout = "";
  private conditionScroll = 0;
  openConditions() {
    this.conditionScroll = this.closest("#main-content")?.scrollTop ?? 0;
    this.conditionsOpen = true;
    this.requestUpdate();
  }
  closeConditions() {
    this.conditionsOpen = false;
    this.requestUpdate();
    void this.updateComplete.then(() => {
      const main = this.closest("#main-content");
      if (main) main.scrollTop = this.conditionScroll;
      this.querySelector<HTMLElement>("#tb-adjust")?.focus({ preventScroll: true });
    });
  }
  async ensureConditionsVisible() {
    if (
      this.compactConditions &&
      !this.conditionsOpen &&
      sectionFor[this.tab] !== "box"
    )
      this.openConditions();
    await this.updateComplete;
  }
  calculationSubmitted() {
    if (!this.conditionsOpen) return;
    this.conditionsOpen = false;
    this.requestUpdate();
    void this.updateComplete.then(() => {
      const target = this.querySelector<HTMLElement>("#tb-progress");
      target?.scrollIntoView({ block: "start" });
      target?.focus({ preventScroll: true });
    });
  }
  private comparisons = new Map<string, ResultComparison>();
  get comparison() {
    const key = `${this.resultScope}:${usesPtResults(this) ? "pt" : "build"}`;
    if (!this.comparisons.has(key)) this.comparisons.set(key, new ResultComparison());
    return this.comparisons.get(key)!;
  }
  renderCompareTray() {
    return this.comparison.tray(this);
  }
  get resultSession() {
    return this.taskResult.session;
  }
  set resultSession(value: string) {
    this.taskResult.session = value;
  }
  private freeMode: "automatic" | "manual" = "automatic";
  get buildMode() { return this.freeMode; }
  set buildMode(mode: "automatic" | "manual") {
    if (this.freeMode === mode) return;
    if (this.tab === "build") this.activeSearch?.stop();
    this.freeMode = mode;
    if (this.isConnected && this.tab === "build") {
      if (mode === "automatic") this.classicAutoTab = "build";
      const url = navigationDocumentUrl();
      if (mode === "manual") url.searchParams.set("mode", mode);
      else url.searchParams.delete("mode");
      history.replaceState(history.state, "", url);
    }
  }
  tab: Tab = "build";
  buildDrafts = restoreTaskDrafts({});
  private get draftKind(): BuildDraftKind {
    return this.tab === "challenge" || this.tab === "live" || this.tab === "pt" ? this.tab : "free";
  }
  get settings(): BuildSettings {
    return this.visibleSettings(this.buildDrafts[this.draftKind]);
  }
  set settings(settings: BuildSettings) {
    this.buildDrafts[this.draftKind] = settings;
  }
  submitted = false;
  lastTaskTab: Tab = "build";
  songPickerPreferences = new Map<string, Partial<SongPickerState>>();
  get songDifficulties(): number[] {
    const stored = this.view?.prefs["song-picker"] as { difficulties?: number[] } | undefined;
    return Array.isArray(stored?.difficulties)
      ? stored.difficulties.filter((id) => Number.isInteger(id) && id >= 0 && id <= 4)
      : [3];
  }
  get songDifficultyCeiling(): number | null {
    const value = (this.view?.prefs["song-picker"] as { includeThrough?: number } | undefined)?.includeThrough;
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4 ? value : null;
  }
  get songPoolDifficulties(): number[] {
    const through = this.songDifficultyCeiling;
    return through === null
      ? this.songDifficulties
      : [...new Set([...this.songDifficulties, ...Array.from({ length: through + 1 }, (_, index) => index)])];
  }
  setSongPickerPreferences(difficulties: number[], includeThrough: number | null) {
    this.write([{ key: "pref.song-picker", value: { difficulties, includeThrough } }]);
  }
  private favoriteSongKey(songId: number) {
    if (!this.catalog?.data.songs[String(songId)]) return null;
    return songFavoriteKey({ server: this.catalog.songIdentity(songId).server, musicId: songId });
  }
  isFavoriteSong(songId: number): boolean {
    const key = this.favoriteSongKey(songId);
    return key !== null && this.snapshot?.entries[key]?.v != null;
  }
  setFavoriteSong(songId: number, liked: boolean): void {
    if (!this.songFavoritesReady || !gameToolAccountDirectoryKnown(this.gameAccountOwner)) return;
    const key = this.favoriteSongKey(songId);
    if (key && (this.snapshot?.entries[key]?.v != null) !== liked)
      this.store?.set([{ key, value: liked ? { favorite: true } : null }]);
  }
  filters: BoxFilters = {
    kind: "members",
    query: "",
    show: "owned",
    bands: [],
    characters: [],
    attributes: [],
    rarities: [],
    facets: {},
  };
  filtersOpen = false;
  boxQuickEntry = false;
  rosterEntryOpen = false;
  selection = new Set<string>();
  editing: { kind: "members" | "snaps"; cardId: number } | null = null;
  songPicker: SongPickerState | null = null;
  bestDifficultyOnly = false;
  private taskResults = new Map<
    string,
    {
      results: EngineResponse | null;
      settings: BuildSettings | null;
      inputs: EngineRequest | null;
      context: string;
      tab: string;
      session: string;
    }
  >();
  private get resultScope() {
    const tab = sectionFor[this.tab] !== "box" ? this.tab : this.lastTaskTab;
    if (tab === "live" && !this.classicLayout && this.buildDrafts.live.liveFormation) return "live-formation";
    return tab === "pt" ? (this.buildDrafts.pt.rewardMode === "plan" ? "plan" : "farm") : tab;
  }
  private get taskResult() {
    const key = this.resultScope;
    if (!this.taskResults.has(key))
      this.taskResults.set(key, {
        results: null,
        settings: null,
        inputs: null,
        context: "",
        tab: "overall",
        session: "",
      });
    return this.taskResults.get(key)!;
  }
  get results() {
    return this.taskResult.results;
  }
  set results(value: EngineResponse | null) {
    this.taskResult.results = value;
  }
  get resultSettings() {
    return this.taskResult.settings;
  }
  set resultSettings(value: BuildSettings | null) {
    this.taskResult.settings = value;
  }
  get resultInputs() {
    return this.taskResult.inputs;
  }
  set resultInputs(value: EngineRequest | null) {
    this.taskResult.inputs = value;
  }
  get resultsFor() {
    return this.taskResult.context;
  }
  set resultsFor(value: string) {
    this.taskResult.context = value;
  }
  get resultTab() {
    return this.taskResult.tab;
  }
  set resultTab(value: string) {
    this.taskResult.tab = value;
  }
  restoreFarmingResult(
    results: EngineResponse,
    settings: BuildSettings,
    inputs: EngineRequest,
    context: string,
    session: string,
  ) {
    this.taskResults.set("farm", { results, settings, inputs, context, session, tab: "overall" });
  }
  get hasTaskResults() {
    return this.tab === "pt" &&
      this.settings.rewardMode !== "plan" &&
      (this.farmResultMode ?? this.settings.rewardMode) === "recommendation"
      ? !!this.pt.job
      : !!this.results;
  }
  computationStatus() {
    if (this.taskKind === "build" && this.engine?.searchQueued) return this.t("searchQueued", "Queued");
    const phases = this.engine?.phases ?? [];
    return (phases.length ? phases : ["initializationMs"])
      .map((phase) =>
        phase === "networkMs"
          ? this.t("loadingCharts", "Loading charts")
          : phase === "initializationMs"
            ? this.t("preparingEngine", "Preparing")
            : this.t("sc.running", "Calculating"),
      )
      .join(separator());
  }
  running = false;
  progress: { done: number; total: number; started: number; proof?: ProofProgress } | null = null;
  error = "";
  loadError = "";
  expanded = new Set<string>();
  private manualFormation = readFormation();
  comparisonFormation = readFormation();
  liveTeamPickerOpen = false;
  private liveTeamDraft: Formation | null = null;
  get liveTeamEdit() {
    return this.tab === "live" && !this.classicLayout ? this.liveTeamDraft : null;
  }
  get liveFixedTeam() {
    return this.tab === "live" && !this.classicLayout ? this.buildDrafts.live.liveFormation ?? null : null;
  }
  private get fixedSearchTeam() {
    return this.liveFixedTeam ?? this.pt.fixedTeam;
  }
  get manual(): ManualTeam {
    return this.liveTeamEdit ?? (this.tab === "song-comparison" ? this.comparisonFormation : this.manualFormation);
  }
  set manual(formation: ManualTeam) {
    if (this.liveTeamEdit) {
      this.liveTeamDraft = formation;
      return;
    }
    const comparison = this.tab === "song-comparison";
    if (comparison) this.comparisonFormation = formation;
    else this.manualFormation = formation;
    this.write([{ key: comparison ? "pref.comparison-team" : "pref.manual-team", value: { ...formation } }]);
  }
  manualResults: TeamEvaluation[] | null = null;
  manualResultsFor = "";
  manualSuggestions: { slot: number; hits: EngineHit[] } | null = null;
  manualSuggestionsFor = "";
  manualSuggesting = -1;
  activeManualContext = "";
  /** The formation the manual team is compared against, with its evaluation. */
  manualBaseline: { team: ManualTeam; results: TeamEvaluation[]; conditions: string } | null = null;
  /** The next manual evaluation becomes the baseline. */
  manualPin = false;
  swapOriginal: ManualTeam | null = null;
  private autoEvaluated = "";
  /** Training priorities for the searched goal: each owned card raised to full growth on its own. */
  growthMode: TeamGrowthPriorityMode = "next";
  growth: { context: string; hit: EngineHit; mode: TeamGrowthPriorityMode; done: number; total: number; result: TeamGrowthPriorityResult | null } | null = null;
  manualBusy = false;
  slotPicker:
    | { growth: true; kind: "members" | "snaps" }
    | { slot: number; kind: "members" | "snaps" }
    | { target: "manual-event"; kind: "members" | "snaps"; ids: number[] }
    | { target: "selection"; kind: "members" | "snaps"; ids: number[]; change: (ids: number[]) => void }
    | null = null;
  slotFilters: BoxFilters = {
    kind: "members",
    query: "",
    show: "all",
    bands: [],
    characters: [],
    attributes: [],
    rarities: [],
    facets: {},
  };
  slotFiltersOpen = false;
  requiredPicker: "members" | "snaps" | null = null;
  excludedPicker: "members" | "snaps" | null = null;
  notice = "";
  private readonly images = new LazyImages({ filter: (image) => !image.closest("gekiso-online-room") });
  private unsubscribe?: () => void;
  private loadedServer = "";
  private dataController?: AbortController;
  private visualsController?: AbortController;
  catalogMetadataError = false;
  private pageData?: TeamBuilderPageData;
  private loadedReleaseSources: readonly TeamBuilderData[] = [];
  get releaseSources() {
    return this.loadedReleaseSources;
  }
  private pendingPageData?: TeamBuilderPageData;
  private livePage?: TeamBuilderPageData;
  private checkingRelease?: Promise<boolean>;
  private releaseController?: AbortController;
  private releaseTimer?: number;
  private checkedAt = 0;
  private forceRelease = false;
  private seedTime = Date.now();
  private checkVisibleRelease = () => {
    if (document.visibilityState === "visible") void this.ensureCurrentRelease(false);
  };
  private refreshSessionRelease = () => {
    this.forceRelease = true;
    this.stopReleaseCheck();
    this.checkVisibleRelease();
  };
  private stopReleaseCheck() {
    this.releaseController?.abort();
    this.releaseController = undefined;
    this.checkingRelease = undefined;
    this.checkedAt = 0;
    this.livePage = undefined;
  }
  async ensureCurrentRelease(report = true): Promise<boolean> {
    if (!this.isConnected || !this.engine || !this.loadedServer) return false;
    if (!navigator.onLine) return !this.livePage;
    if (this.livePage && this.pageDataBusy) {
      if (report) snackbar(clientText(this.locale, "common.states.updateAvailable"));
      return false;
    }
    if (Date.now() - this.checkedAt < 10000 && !this.forceRelease && !this.livePage) return true;
    if (!this.checkingRelease) {
      const controller = this.releaseController = new AbortController();
      const signal = controller.signal, server = this.server;
      const timeout = window.setTimeout(() => controller.abort(), 30000);
      const pending = this.livePage;
      this.checkingRelease = currentTeamPage(server, pending ?? this.pageData, signal, this.forceRelease, this.seedTime).then(page => {
        if (signal.aborted || !this.isConnected || server !== this.server) return false;
        this.livePage = page ?? pending;
        if (this.livePage && !this.pageDataBusy) this.installLivePage();
        this.checkedAt = Date.now();
        this.forceRelease = false;
        return !this.livePage;
      }).catch(() => false).finally(() => {
        clearTimeout(timeout);
        if (this.releaseController === controller) this.checkingRelease = undefined;
      });
    }
    const ready = await this.checkingRelease;
    if (!ready && report && this.isConnected)
      snackbar(this.livePage ? clientText(this.locale, "common.states.updateAvailable") :
        this.t("loadFailed", "Card data could not be loaded."), { error: !this.livePage });
    return ready && this.isConnected;
  }
  private installLivePage() {
    const page = this.livePage;
    if (!page || page.server !== this.server) return;
    this.applyPageData(page);
    this.livePage = undefined;
    this.pendingPageData = undefined;
    this.activeSearch = null;
    this.analysis.close();
    this.teamGrowth.close();
    this.songComparison.dispose();
    this.arena.dispose();
    this.challenge.total.dispose();
    this.pt.dispose();
    this.taskResults.clear();
    this.comparisons.clear();
    this.manualResults = null;
    this.manualSuggestions = null;
    this.manualBaseline = null;
    this.autoEvaluated = "";
    this.growth = null;
    this.refreshTemporaryView();
    this.imports.rebase();
    void this.pt.restore();
    this.requestUpdate();
  }
  private get pageDataBusy(): boolean {
    return Boolean(
      this.running ||
      this.manualBusy ||
      this.task ||
      this.slotPicker ||
      this.requiredPicker ||
      this.excludedPicker ||
      this.temporaryDraft ||
      this.temporaryPicker ||
      this.editing ||
      this.songPicker ||
      this.querySelector("dialog[open]:not(.tb-conditions)"),
    );
  }
  /** League named by `?tab=arena&league=`, applied once the owner's Arena draft is restored. */
  /** The league a link asked for (?tab=arena&league=); restores apply it until the reader picks another. */
  requestedArenaLeague = 0;

  constructor() {
    super();
    this.locale = "en";
    this.server = "intl";
  }
  createRenderRoot() {
    return this;
  }
  private disposeSongDisplay?: () => void;
  private disposeVisibility?: () => void;
  private disposePickerMedia?: () => void;
  private disposeNavigation?: () => void;
  private sectionTabs = new Map<Tab, Tab>();
  classicLayout = false;
  private classicBuildTab: "build" | "live" = "build";
  private classicAutoTab: "build" | "live" = "build";
  private profileReturn?: Tab;

  get participationTask() {
    return sectionFor[this.tab] === "box" ? this.profileReturn : this.tab;
  }

  get cardCandidateScope() {
    switch (this.participationTask) {
      case "build":
        return this.buildMode === "manual" ? "fixed" : this.buildDrafts.free.scope;
      case "live":
        return !this.classicLayout && (this.liveTeamDraft || this.buildDrafts.live.liveFormation) ? "fixed" : this.buildDrafts.live.scope;
      case "challenge":
        return this.buildDrafts.challenge.scope;
      case "pt": {
        const draft = this.buildDrafts.pt;
        return this.pt.parking || (draft.rewardMode !== "plan" && draft.farming.fixedTeam) ? "fixed" : draft.scope;
      }
      case "arena":
        return this.arena.draft.build.scope;
      case "song-comparison":
        return "fixed";
      case "room":
        return "box";
      default:
        return undefined;
    }
  }

  private requestedTrialScore: { target: number; server: string | null } | null = null;
  private applyTrialScoreRoute() {
    const route = this.requestedTrialScore;
    if (!route || this.tab !== "build" || !this.catalog || !this.snapshot ||
        (route.server && route.server !== this.data?.identity.server)) return;
    this.requestedTrialScore = null;
    const url = navigationDocumentUrl();
    url.searchParams.delete("trialScore");
    history.replaceState(history.state, "", url);
    this.updateSettings({
      goal: "score", challengeRules: false, aggregation: "individual", criterion: "mean",
      scoreTarget: "at-least", targetScore: route.target, targetRank: null, songRules: { ...ORIGINAL_SONG_RULES },
    });
  }

  private requestedTrialFarm: { id: number; server: string | null } | null = null;
  private applyTrialFarmRoute() {
    const route = this.requestedTrialFarm;
    if (!route || this.tab !== "pt" || !this.catalog || !this.snapshot ||
        (route.server && route.server !== this.data?.identity.server)) return;
    const { id } = route;
    this.requestedTrialFarm = null;
    if (!this.challenge.isTrial(id) || !this.catalog.events().some(event => event.id === id)) return;

    this.updateSettings({
      eventId: id,
      manualEventEnabled: false,
      farming: { ...this.settings.farming, play: "solo", skipRecord: skipRecordForEvent(this.settings.farming.skipRecord, id) },
      rewardMode: "recommendation",
    });
  }

  private restoreRoute(params: URLSearchParams) {
    const tab = linkedTab(params.get("tab")) ?? "build";
    const target = Number(params.get("trialScore"));
    this.requestedTrialScore = tab === "build" && params.get("mode") !== "manual" && Number.isSafeInteger(target) && target > 0
      ? { target, server: params.get("server") } : null;
    const farm = Number(params.get("trialFarm"));
    this.requestedTrialFarm = tab === "pt" && Number.isSafeInteger(farm) && farm > 0
      ? { id: farm, server: params.get("server") } : null;
    const origin = linkedTab(params.get("fromTask"));
    this.profileReturn = sectionFor[tab] === "box" && origin && sectionFor[origin] !== "box" ? origin : undefined;
    if (this.profileReturn) this.lastTaskTab = this.profileReturn;
    if (tab === "build" || this.profileReturn === "build")
      this.freeMode = params.get("mode") === "manual" ? "manual" : "automatic";
    const league = Number(params.get("league"));
    this.requestedArenaLeague = (tab === "arena" || this.profileReturn === "arena") && Number.isSafeInteger(league) && league > 0 ? league : 0;
    if (tab === "arena" && this.snapshot && this.requestedArenaLeague && this.requestedArenaLeague !== this.arena.draft.leagueId)
      this.arena.restore(this.arena.draft.build.required);
    this.challenge.readRoute(params);
    if (this.tab === tab && this.participation.size) this.refreshTemporaryView();
    this.setTab(tab, { focusPanel: false, writeHistory: false });
    if (tab === "challenge") this.challenge.applyRoute();
    if (tab === "pt") this.applyTrialFarmRoute();
    if (tab === "build") this.applyTrialScoreRoute();
    this.requestUpdate();
  }
  connectedCallback() {
    if (waitForPageData(this, () => this.connectedCallback())) return;
    const params = navigationDocumentUrl().searchParams;
    this.pendingImportChecked = false;
    const payload = readPageData<TeamBuilderPageData>(this);
    if (payload?.schema === "haneoka-team-builder-page-v1") this.preparePage(payload);
    super.connectedCallback();
    this.disposeSongDisplay = observeSongDisplay(() => this.requestUpdate());
    this.disposeVisibility = observeSpoilerContent(() => {
      this.refreshVisibleData();
      this.refreshSessionRelease();
    });
    this.disposePickerMedia = watchMedia(COMPACT, () => {
      if (this.songPicker) this.requestUpdate();
    });
    this.layoutObserver = new ResizeObserver(() => {
      const surface = this.querySelector<HTMLElement>(".team-builder");
      const style = surface ? getComputedStyle(surface) : null;
      const availableWidth =
        (surface?.clientWidth ?? this.clientWidth) -
        (style ? parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd) : 0);
      const compact =
        availableWidth < 900 || (this.closest<HTMLElement>("#main-content")?.clientHeight ?? innerHeight) < 640;
      if (compact !== this.compactConditions) {
        this.compactConditions = compact;
        this.conditionsOpen = false;
        this.requestUpdate();
      }
      this.measureWorkspace();
    });
    this.layoutObserver.observe(this);
    if (this.closest("#main-content")) this.layoutObserver.observe(this.closest("#main-content")!);
    const linkedServer = params.get("server");
    const server = isPublicReleaseServer(linkedServer) ? linkedServer : readReleaseServer();
    window.addEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.gameAccountsChanged);
    window.addEventListener("haneoka:session-changed", this.prepareSongFavorites);
    const visibility = document.querySelector<HTMLMetaElement>('meta[name="haneoka-static-visibility"]');
    this.seedTime = Number(visibility?.dataset.at) || Date.now();
    document.addEventListener("visibilitychange", this.checkVisibleRelease);
    window.addEventListener("haneoka:session-changed", this.refreshSessionRelease);
    window.addEventListener("online", this.checkVisibleRelease);
    this.releaseTimer = window.setInterval(this.checkVisibleRelease, 60000);
    void this.loadToolEntry(server, params);
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      try {
        this.classicLayout = localStorage.getItem(LAYOUT_KEY) === "classic";
      } catch { /* Keep the in-page choice when device storage is unavailable. */ }
      this.restoreRoute(params);
    });
    this.disposeNavigation = observeDetailLocation(() => {
      const route = new URL(location.href).searchParams;
      const server = route.get("server");
      const account = route.get("gameAccount");
      if ((isPublicReleaseServer(server) && server !== this.server) || (account && account !== this.gameAccount?.id)) {
        location.reload();
        return;
      }
      this.restoreRoute(route);
    }, this);
  }
  private async loadToolEntry(server: string, params: URLSearchParams) {
    const requested = params.get("gameAccount");
    if (requested && !getGameToolAccount(requested, "team")) await refreshGameToolAccounts();
    const fallback = selectedGameToolAccount("team", server, requested);
    const pending =
      inApp() && !params.has("saveImport") && !params.has("fileImport") ? await appCall("pendingBoxImport", {}).catch(() => null) : null;
    if (!this.isConnected) return;
    if (pending && isPublicReleaseServer(pending.server)) {
      const target = pending.key
        ? await captureGameToolSaveByKey(pending.key, "team").catch(() => undefined)
        : legacyToolAccount(pending.server, "team");
      if (!this.isConnected) return;
      if (!target || target.server !== pending.server) {
        this.error = this.t("boxImport.incompatibleServer", "The save account does not match the import target.");
        await this.load(fallback.server, fallback);
        return;
      }
      this.pendingAppBoxImport = pending;
      this.pendingBoxAccount = target.id;
      selectGameToolAccount(target);
      this.requestUpdate();
      await this.load(target.server, target);
    } else if (!this.loadedServer) {
      const target =
        !requested &&
        (isPublicReleaseServer(params.get("server")) || params.has("saveImport")) &&
        fallback.server !== server
          ? legacyToolAccount(server === "jp" ? "jp" : "intl", "team")
          : fallback;
      if (requested && target.id === requested) selectGameToolAccount(target);
      await this.load(target.server, target);
    }
  }
  preparePage(payload: TeamBuilderPageData, server = payload.server, allowedServers?: readonly string[]) {
    const visible =
      allowedServers ??
      payload.sources
        .map((source) => source.identity.server)
        .filter((peer) => !peer.includes("-test") || peer === server);
    const sources = [...payload.sources].filter((source) => visible.includes(source.identity.server));
    sources.sort((a, b) => Number(b.identity.server === server) - Number(a.identity.server === server));
    if (sources[0]?.identity.server !== server) throw new Error("Static team source unavailable");
    const source = mergeTeamBuilderData(sources, payload.unavailableServers);
    const publicData = visibleTeamBuilderData(source);
    const working = this.planner.hasDefinitions && this.snapshot ? this.visiblePlanningData(source, publicData) : publicData;
    const master = compileFromTeamData(working);
    const catalog = new Catalog(this, working, master, source);
    const visuals = payload.visuals[server]!;
    catalog.setVisuals({ ...visuals, marks: new Map(visuals.marks) });
    this.catalog?.dispose();
    this.pageData = payload;
    this.server = server;
    this.sourceData = source;
    this.loadedReleaseSources = sources;
    this.publicData = publicData;
    this.data = working;
    this.master = master;
    this.catalog = catalog;
    this.view = readBox({});
  }
  adoptPageData(): boolean {
    const payload = readPageData<TeamBuilderPageData>(this);
    if (payload?.schema !== "haneoka-team-builder-page-v1") return false;
    if (this.engine && payload.sources.some(source =>
      this.loadedReleaseSources.some(active => active.identity.server === source.identity.server &&
        active.identity.releaseId !== source.identity.releaseId))) {
      this.refreshSessionRelease();
      return true;
    }
    if (this.pageDataBusy) {
      this.pendingPageData = payload;
      return true;
    }
    return this.applyPageData(payload);
  }
  private applyPageData(payload: TeamBuilderPageData): boolean {
    const initialized = Boolean(this.engine && this.view);
    this.dataController?.abort();
    this.visualsController?.abort();
    if (!initialized) {
      this.preparePage(payload, this.server);
      this.loadedServer = "";
      void this.load(this.server);
      return true;
    }
    const view = this.view;
    this.preparePage(payload, this.server);
    this.view = this.snapshot ? this.readVisibleBox(this.temporary.merge(this.planner.merge(this.snapshot.entries))) : view;
    if (this.snapshot) this.persistentBoxView = this.readVisibleBox(this.snapshot.entries);
    this.manualFormation = this.visibleFormation(this.manualFormation);
    this.comparisonFormation = this.visibleFormation(this.comparisonFormation);
    this.engine?.dispose();
    this.engine = new EngineClient(this.data!, () => this.requestUpdate());
    this.engine.prefetch(this.searchSettings.songs);
    this.requestUpdate();
    return true;
  }
  protected override update(changed: import("lit").PropertyValues) {
    if (this.hasAttribute("data-prerendered")) {
      this.removeAttribute("data-prerendered");
      if (this.data === this.sourceData) hydrate(this.render(), this, this.renderOptions, { dates: true, songs: this.locale });
      else this.replaceChildren();
    }
    super.update(changed);
  }
  disconnectedCallback() {
    this.stopReleaseCheck();
    window.clearInterval(this.releaseTimer);
    document.removeEventListener("visibilitychange", this.checkVisibleRelease);
    window.removeEventListener("haneoka:session-changed", this.refreshSessionRelease);
    window.removeEventListener("online", this.checkVisibleRelease);
    this.disposeNavigation?.();
    window.removeEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.gameAccountsChanged);
    window.removeEventListener("haneoka:session-changed", this.prepareSongFavorites);
    this.songPicker?.recommendationRequest?.abort();
    this.planner.dispose();
    this.disposeVisibility?.();
    this.disposePickerMedia?.();
    this.temporary.clear();
    this.temporaryDraft = null;
    this.temporaryPicker = null;
    this.editing = null;
    this.view = this.persistentBoxView;
    this.disposeSongDisplay?.();
    this.layoutObserver?.disconnect();
    clearTimeout(this.noticeTimer);
    super.disconnectedCallback();
    this.releaseSearch?.();
    this.releaseSearch = undefined;
    this.dataController?.abort();
    this.visualsController?.abort();
    this.images.disconnect();
    this.unsubscribe?.();
    this.resetTasks();
    this.boxBinding?.release();
    this.boxBinding = undefined;
    this.favoriteDirectoryReady = false;
    this.engine?.dispose();
    this.store = null;
    this.engine = null;
    this.loadedServer = "";
  }

  /** Choosers and review dialogs from shared renderers open as modals once rendered. */
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private noticeShown = "";
  private errorShown = "";
  /** One snackbar for transient notices and the two standing states that offer an action. */
  private renderSnackbar() {
    const close = html`
      <button
        class="icon-button"
        type="button"
        aria-label=${this.common("common.actions.close", "Close")}
        @click=${() => {
          this.notice = "";
          this.requestUpdate();
        }}
      >
        ${icon("close", 20)}
      </button>
    `;
    if (this.notice)
      return html`
        <div class="snackbar" role="status">
          <span>${this.notice}</span>
          ${renderUndoAction(this)}${close}
        </div>
      `;
    if (this.pt.correcting && this.tab !== "pt")
      return html`
        <div class="snackbar" role="status">
          <span>${this.t("pt.correctionHelp", "Editing an input for event rewards")}</span>
          <button
            class="button button--text"
            type="button"
            @click=${() => {
              this.setTab("pt");
              void this.updateComplete.then(() => this.querySelector<HTMLElement>("#pt-issues")?.focus());
            }}
          >
            ${this.t("pt.back", "Back")}
          </button>
        </div>
      `;
    if (this.catalogMetadataError)
      return html`
        <div class="snackbar" role="status">
          <span>
            ${this.common("catalog.availability.catalogFiltersUnavailable", "Additional card filters could not be loaded. Your cards are still available.")}
          </span>
          <button class="button button--text" type="button" @click=${() => void this.loadCatalogMetadata()}>
            ${this.common("common.actions.retry", "Retry")}
          </button>
        </div>
      `;
    return nothing;
  }
  private releaseSearch?: () => void;
  protected updated() {
    if (this.livePage && !this.pageDataBusy && this.isConnected) {
      if (navigator.onLine && Date.now() - this.checkedAt >= 10000) {
        void this.ensureCurrentRelease(false);
        return;
      }
      try {
        this.installLivePage();
      } catch {
        this.livePage = undefined;
        this.checkedAt = 0;
      }
      return;
    }
    if (this.pendingPageData && !this.pageDataBusy && this.isConnected) {
      const payload = this.pendingPageData;
      this.pendingPageData = undefined;
      this.applyPageData(payload);
      return;
    }
    const appImport = this.pendingAppBoxImport;
    if (
      !this.pendingImportChecked &&
      this.data?.identity.sourceId &&
      this.store &&
      this.view &&
      this.snapshot?.owner !== undefined &&
      (appImport
        ? appImport.server === this.data.identity.server && this.gameAccount?.id === this.pendingBoxAccount
        : ["saveImport", "fileImport"].some(key => navigationDocumentUrl().searchParams.has(key)))
    ) {
      this.pendingImportChecked = true;
      this.pendingAppBoxImport = null;
      if (appImport) this.setTab("box", { focusPanel: false });
      void this.imports.takePending(appImport);
    }
    if (!this.isConnected) return;
    this.challenge.total.sync();
    this.stopChangedSearch();
    this.pt.skipRecordPlan.sync();
    if (
      (this.manualPin || this.manualBaseline) &&
      this.tab === "build" &&
      this.buildMode === "manual" &&
      !this.task &&
      !this.running
    ) {
      const context = this.manualContext();
      if (this.manualResultsFor !== context && this.autoEvaluated !== context && manualReady(this)) {
        this.autoEvaluated = context;
        void evaluateManual(this);
      }
    }
    if ((this.task?.kind === "evaluation" || this.task?.kind === "opponent-timing") && this.activeManualContext && this.activeManualContext !== this.manualContext())
      this.engine?.cancel();
    if (this.manualSuggestions || this.task?.kind === "suggestion") {
      const context = this.manualSuggestionContext();
      if (this.task?.kind === "suggestion" && this.activeManualContext && this.activeManualContext !== context)
        this.engine?.cancel();
      if (this.manualSuggestionsFor !== context) this.manualSuggestions = null;
    }
    this.syncAppBar();
    if (this.error !== this.errorShown) {
      this.errorShown = this.error;
      if (this.error) snackbar(this.error, { error: true, durationMs: 8000 });
    }
    if (this.notice !== this.noticeShown) {
      this.noticeShown = this.notice;
      clearTimeout(this.noticeTimer);
      const shown = this.notice;
      if (shown)
        this.noticeTimer = setTimeout(() => {
          if (this.notice !== shown) return;
          this.notice = "";
          this.requestUpdate();
        }, 6000);
    }
    const invalidFields = new Set(
      this.submitted ? this.inputIssues().flatMap((issue) => issue.fields ?? [issue.field]) : [],
    );
    if (this.tab === "pt" && ptFieldInvalid(this, "minBonus")) invalidFields.add("tb-min-bonus");
    for (const field of this.querySelectorAll<HTMLElement>("[data-tb-field]")) {
      field.toggleAttribute("data-invalid", invalidFields.has(field.id));
      const invalid = invalidFields.has(field.id) ? "true" : null;
      if (field.ariaInvalid !== invalid) field.ariaInvalid = invalid;
    }
    this.pt.markFields();
    this.songComparison.markFields();
    this.images.observe(this);
    const tool = this.querySelector<HTMLElement>(".tb-tool");
    const layout = `${this.tab}:${this.buildMode}:${this.compactConditions}:${this.classicLayout}`;
    if (tool !== this.workspaceTool || layout !== this.workspaceLayout) {
      this.workspaceTool = tool ?? undefined;
      this.workspaceLayout = layout;
      this.measureWorkspace();
    }
    for (const dialog of this.querySelectorAll<HTMLDialogElement>("dialog.selection-pane"))
      if (!dialog.hasAttribute("data-managed-modal") && !dialog.open && dialog.isConnected) dialog.showModal();
  }
  private measureWorkspace() {
    const main = this.closest<HTMLElement>("#main-content"),
      tool = this.querySelector<HTMLElement>(".tb-tool");
    if (!main || !tool) return;
    const offset = tool.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
    const block = `${Math.max(0, main.clientHeight - offset - (this.compactConditions ? 0 : 24))}px`;
    if (this.style.getPropertyValue("--tb-workspace-block") !== block)
      this.style.setProperty("--tb-workspace-block", block);
  }
  t(key: string, fallback: string, params?: Record<string, string | number>) {
    const readable = fallback.replace(/\{([^}]+)\}/gu, (token, name: string) =>
      params?.[name] === undefined ? token : String(params[name]),
    );
    return clientText(this.locale, `tools.teamBuilder.${key}`, readable, params);
  }
  common(key: string, fallback: string) {
    return clientText(this.locale, uiLabelPaths[key] ?? key, fallback);
  }

  async load(
    server: string,
    account = this.gameAccount?.server === server
      ? this.gameAccount
      : legacyToolAccount(server === "jp" ? "jp" : "intl", "team"),
  ) {
    const scopeOwner = gameToolOwner();
    if (this.loadedServer === server && this.gameAccount?.id === account.id && this.gameAccountOwner === scopeOwner)
      return;
    this.stopReleaseCheck();
    this.pendingPageData = undefined;
    if (this.loadedServer) this.challenge.clearOwnerRoute();
    const retained = this.sourceData?.identity.server === server ? this.publicData : null;
    const reuseEngine = !!retained && this.data === retained && !!this.engine;
    this.gameAccount = account;
    this.gameAccountOwner = scopeOwner;
    this.temporary.clear();
    this.temporaryDraft = null;
    this.temporaryPicker = null;
    this.dataController?.abort();
    const loadController = (this.dataController = new AbortController());
    this.visualsController?.abort();
    this.catalogMetadataError = false;
    this.resetTasks();
    if (this.loadedServer) {
      this.imports.dispose();
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.boxBinding?.release();
      this.boxBinding = undefined;
      this.favoriteDirectoryReady = false;
      this.store = null;
      if (!reuseEngine) {
        this.engine?.dispose();
        this.engine = null;
      }
      this.snapshot = null;
      this.view = null;
      this.persistentBoxView = null;
      this.data = retained;
      if (!retained) this.catalog = null;
      this.editing = null;
      this.notice = "";
      this.error = "";
    }
    this.server = server;
    this.loadedServer = server;
    this.loadError = "";
    this.requestUpdate();
    const loading = this.pageData ? undefined : beginLoading(this.t("loadingData", "Loading card data"));
    try {
      if (this.pageData) {
        await this.updateComplete;
        if (loadController.signal.aborted) return;
        const visible = visibleContentServers(this.pageData.sources.map((source) => source.identity.server));
        if (
          this.data?.identity.server !== server ||
          Object.keys(this.data.crossServer?.identities ?? {})
            .sort()
            .join() !== [...visible].sort().join()
        )
          this.preparePage(this.pageData, server, visible);
      }
      const seeded =
        retained ||
        (this.data?.identity.server === server &&
          this.pageData?.sources.every((source) => source.arena !== undefined) &&
          this.catalog?.visuals);
      const fetched = seeded ? undefined : await fetchCrossServerTeamBuilderData(server, loadController.signal);
      const data = fetched?.data ?? this.sourceData!;
      if (loadController.signal.aborted) return;
      this.sourceData = data;
      this.publicData = seeded ? this.publicData! : visibleTeamBuilderData(data);
      const working = seeded ? this.data! : this.publicData;
      this.data = working;
      if (fetched) this.loadedReleaseSources = fetched.sources;
      if (!seeded) {
        const matches = (identity: TeamBuilderData["identity"]) =>
          identity.server === data.identity.server &&
          identity.releaseId === data.identity.releaseId &&
          identity.sourceId === data.identity.sourceId;
        const previous = this.catalog && matches(this.catalog.data.identity) ? this.catalog.visuals : null;
        const embedded = this.pageData?.sources.some((source) => matches(source.identity))
          ? this.pageData.visuals[server]
          : undefined;
        this.master = compileFromTeamData(working);
        this.catalog = new Catalog(this, working, this.master, data);
        if (previous) this.catalog.setVisuals(previous);
        else if (embedded) this.catalog.setVisuals({ ...embedded, marks: new Map(embedded.marks) });
      }
      this.pt = new PtController(this);
      await this.updateComplete;
      if (!this.isConnected || loadController.signal.aborted) return;
      if (!reuseEngine || !this.engine) {
        this.engine?.dispose();
        this.engine = new EngineClient(working, () => this.requestUpdate());
      }
      this.engine.prefetch(this.searchSettings.songs);
      const engine = this.engine;
      const warm = () => {
        if (this.isConnected && this.engine === engine && !loadController.signal.aborted) engine.warm(1);
      };
      if ("requestIdleCallback" in window) requestIdleCallback(warm, { timeout: 2000 });
      else setTimeout(warm, 500);
      this.unsubscribe?.();
      this.boxBinding?.release();
      const binding = this.boxBinding = acquireTeamBox(account, scopeOwner);
      this.store = binding.store;
      void this.prepareSongFavorites();
      this.unsubscribe = this.store.subscribe((snapshot) => this.adopt(snapshot));
      if (!this.catalog?.visuals?.marks.size) void this.loadCatalogMetadata();
      this.checkVisibleRelease();
    } catch {
      if (!loadController.signal.aborted) {
        this.loadError = this.t("loadFailed", "Card data could not be loaded.");
        this.loadedServer = "";
        if (this.pageData) {
          this.data = null;
          this.catalog = null;
          this.view = null;
        }
      }
    } finally {
      loading?.finish();
      this.requestUpdate();
    }
  }
  private async loadCatalogMetadata() {
    const catalog = this.catalog;
    if (!catalog) return;
    this.visualsController?.abort();
    const controller = (this.visualsController = new AbortController());
    this.catalogMetadataError = false;
    this.requestUpdate();
    try {
      // Older immutable team DTOs omitted item display order; recover it under the same release pin.
      const needsItemOrder = Object.values(catalog.data.bandItems).some((item) => item.displayOrder === undefined);
      const visuals = await fetchCatalogVisuals(catalog.data.identity, controller.signal, true, needsItemOrder);
      if (controller.signal.aborted || this.catalog !== catalog) return;
      catalog.setVisuals(visuals);
    } catch {
      if (!controller.signal.aborted && this.catalog === catalog) this.catalogMetadataError = true;
    }
    if (!controller.signal.aborted && this.catalog === catalog) this.requestUpdate();
  }
  private adopt(snapshot: BoxSnapshot) {
    const ownerChanged = !this.snapshot || this.snapshot.owner !== snapshot.owner;
    if (ownerChanged) {
      if (this.snapshot?.owner !== undefined) {
        this.challenge.clearOwnerRoute();
        this.imports.dispose();
      }
      this.resetTasks();
      this.temporary.clear();
      this.temporaryDraft = null;
      this.temporaryPicker = null;
      this.editing = null;
    }
    const versionChanged = this.snapshot?.version !== snapshot.version;
    this.snapshot = snapshot;
    if (ownerChanged) this.planner.restore();
    if (this.planner.cards.some((card) => !this.temporary.has(card.kind, card.id))) this.planner.restoreCards();
    if (versionChanged || ownerChanged) {
      this.persistentBoxView = this.readVisibleBox(snapshot.entries);
      this.refreshTemporaryView();
      this.restoreBuildPreferences(!ownerChanged);
      this.songComparison.restore();
      this.arena.restore(ownerChanged ? undefined : this.arena.draft.build.required);
      if (this.tab === "challenge") this.challenge.applyRoute();
      if (this.tab === "pt") this.applyTrialFarmRoute();
      if (this.tab === "build") this.applyTrialScoreRoute();
      this.engine?.prefetch(this.searchSettings.songs);
      this.imports.rebase();
    }
    this.requestUpdate();
    void this.pt.restore();
  }

  /** Box writes: applied locally at once, synced in the background. */
  write(changes: { key: string; value: BoxValue }[], permanent = false): boolean {
    if (!this.store) return false;
    if (!changes.length) return true;
    try {
      const fictional = changes.flatMap((change) => {
        const match = /^([ms])\.(\d+)\./u.exec(change.key),
          id = Number(match?.[2]);
        return match && id >= PLANNER_ID_START
          ? [{ ...change, id, kind: match[1] === "m" ? ("members" as const) : ("snaps" as const) }]
          : [];
      });
      const removed = fictional
        .filter((change) => change.key.endsWith(".own") && change.value !== true)
        .map((change) => change.id);
      if (removed.length && !this.planner.disableCards(removed)) return false;
      if (removed.length)
        changes = changes.filter(
          (change) => !fictional.some((row) => removed.includes(row.id) && row.key === change.key),
        );
      for (const row of fictional.filter((row) => !removed.includes(row.id))) {
        const card = this.planner.cardById(row.id);
        if (!card) throw new Error("planner-card-missing");
        if (!this.temporary.has(row.kind, row.id)) this.planner.restoreCards([card]);
      }
      const planning = changes.filter((change) => this.planner.owns(change.key, change.value));
      if (!this.planner.write(planning)) return false;
      const rest = changes.filter((change) => !planning.includes(change));
      const isLocal = (key: string) =>
        this.temporary.ownsKey(key) && (!permanent || Number(key.split(".")[1]) >= PLANNER_ID_START);
      const local = rest.filter((change) => isLocal(change.key));
      const stored = rest.filter((change) => !isLocal(change.key));
      if (stored.length) this.store.set(stored);
      if (this.temporary.apply(local)) {
        for (const card of this.planner.cards)
          if (local.some((change) => change.key.startsWith(`${card.kind === "members" ? "m" : "s"}.${card.id}.`)))
            this.planner.saveGrowth(card.kind, card.id);
      }
      if (local.length || planning.length) this.refreshTemporaryView();
      return true;
    } catch {
      this.error = this.t("saveRejected", "That value cannot be saved.");
      this.requestUpdate();
      return false;
    }
  }
  setParticipation(kind: TemporaryCardKind, choices: readonly { id: number; use: boolean }[], task = this.participationTask) {
    if (!task) return;
    let overrides = this.participation.get(task);
    if (!overrides) {
      overrides = { members: new Map(), snaps: new Map() };
      this.participation.set(task, overrides);
    }
    for (const { id, use } of choices) overrides[kind].set(id, use);
    this.refreshTemporaryView();
  }
  private withParticipation(box: BoxView, task: Tab): BoxView {
    const overrides = this.participation.get(task);
    if (!overrides) return box;
    const apply = <Card extends { use: boolean }>(cards: Map<number, Card>, choices: Map<number, boolean>) => {
      let updated: Map<number, Card> | undefined;
      for (const [id, use] of choices) {
        const card = cards.get(id);
        if (card && card.use !== use) (updated ??= new Map(cards)).set(id, { ...card, use });
      }
      return updated ?? cards;
    };
    const members = apply(box.members, overrides.members);
    const snaps = apply(box.snaps, overrides.snaps);
    return members === box.members && snaps === box.snaps ? box : { ...box, members, snaps };
  }
  private readVisibleBox(entries: Parameters<typeof readBox>[0]): BoxView {
    const box = readBox(entries);
    return this.data ? visibleTeamBox(box, this.data) : box;
  }
  refreshTemporaryView() {
    if (!this.snapshot) return;
    const view = this.readVisibleBox(this.temporary.merge(this.planner.merge(this.snapshot.entries)));
    const task = this.participationTask;
    this.view = task ? this.withParticipation(view, task) : view;
    this.requestUpdate();
  }
  removeTemporary(kind: TemporaryCardKind, id: number) {
    if (this.planner.cardById(id)?.active) {
      this.planner.deactivate("card", id);
      return;
    }
    if (this.temporary.remove(kind, id)) this.refreshTemporaryView();
  }
  saveTemporary(kind: TemporaryCardKind, id: number) {
    if (id >= PLANNER_ID_START) return false;
    if (!this.write(this.temporary.changes(kind, id), true)) return false;
    this.removeTemporary(kind, id);
    this.notice = this.t("temporarySaved", "Saved to My cards");
    return true;
  }
  private visiblePlanningData(source: TeamBuilderData, publicData = this.publicData!): TeamBuilderData {
    const projected = projectPlannerData(source, this.planner.document, (id) => this.catalog?.characterFace(id) ?? "");
    return projected === source ? publicData : visibleTeamBuilderData(projected);
  }
  private useWorkingData(data: TeamBuilderData) {
    if (this.activeSearch) this.activeSearch.stop();
    else this.engine?.cancel();
    const visuals = this.catalog?.visuals;
    this.catalog?.dispose();
    this.data = data;
    this.master = compileFromTeamData(data);
    this.catalog = new Catalog(this, data, this.master, this.sourceData!);
    if (visuals) this.catalog.setVisuals(visuals);
    this.engine?.dispose();
    this.engine = new EngineClient(data, () => this.requestUpdate());
    this.engine.prefetch(this.searchSettings.songs);
  }
  applyPlanningData() {
    if (!this.sourceData || this.sourceData.identity.server !== this.server) return;
    const data = this.visiblePlanningData(this.sourceData);
    if (data !== this.data) this.useWorkingData(data);
    this.refreshTemporaryView();
  }
  private refreshVisibleData() {
    const source = this.sourceData;
    if (!source || !this.data || source.identity.server !== this.server) {
      this.requestUpdate();
      return;
    }
    this.resetTasks();
    this.editing = null;
    this.temporaryPicker = null;
    this.manualBaseline = null;
    this.publicData = visibleTeamBuilderData(source);
    this.useWorkingData(this.snapshot ? this.visiblePlanningData(source) : this.publicData);
    if (this.snapshot) this.persistentBoxView = this.readVisibleBox(this.snapshot.entries);
    this.manualFormation = this.visibleFormation(this.manualFormation);
    this.comparisonFormation = this.visibleFormation(this.comparisonFormation);
    this.refreshTemporaryView();
    void this.pt.restore();
  }
  private restoreBuildPreferences(preserveRequired = false) {
    const value = this.view?.prefs.build;
    const stored = value && typeof value === "object" ? (value as Partial<BuildSettings>) : {};
    const legacyChallengeType =
      stored.scopedSongAttribute !== true &&
      (stored.challengeRules || stored.route === "challenge" || stored.farming?.play === "challenge")
        ? this.challengeSongType(stored.eventId ?? null)
        : undefined;
    const next = restoreTaskDrafts(this.view?.prefs ?? {}, legacyChallengeType);
    if (preserveRequired)
      for (const kind of BUILD_DRAFTS) next[kind].required = this.buildDrafts[kind].required;
    this.buildDrafts = next;
    this.restoreFormations();
  }
  visibleFormation(team: Formation): Formation {
    if (!this.master) return team;
    const members = team.members.map((id) => id !== null && this.master!.members.has(id) ? id : null);
    const snaps = team.snaps.map((id) => id !== null && this.master!.snaps.has(id) ? id : null);
    return { ...team, members, snaps };
  }
  restoreFormations() {
    this.comparisonFormation = this.visibleFormation(readFormation(this.view?.prefs["comparison-team"]));
    this.manualFormation = this.visibleFormation(readFormation(this.view?.prefs["manual-team"]));
  }
  restorePlanningPreferences() {
    this.restoreBuildPreferences();
    this.arena.restore();
    this.songComparison.restore();
    this.requestUpdate();
  }
  private restoreDefaultOptions() {
    if (!this.store) return;
    this.confirmReset = false;
    if (!this.planner.clearPreferenceOverrides(BUILD_PREFERENCES)) {
      this.error = this.t("saveRejected", "That value cannot be saved.");
      this.requestUpdate();
      return;
    }
    this.resetTasks();
    this.expanded.clear();
    this.pt.showIssues = false;
    this.songComparison.submitted = false;
    this.requiredPicker = null;
    this.excludedPicker = null;
    this.buildMode = "automatic";
    this.requestedArenaLeague = 0;
    const url = new URL(location.href);
    if (url.searchParams.has("league")) {
      url.searchParams.delete("league");
      history.replaceState(history.state, "", url);
    }
    const changes = BUILD_PREFERENCES.filter((key) => this.persistentView?.prefs[key.slice(5)] != null).map((key) => ({
      key,
      value: null,
    }));
    this.write(changes);
    this.refreshTemporaryView();
    this.restorePlanningPreferences();
    this.engine?.prefetch(this.searchSettings.songs);
    void this.pt.restore();
  }
  private renderResetOptions() {
    if (!this.confirmReset) return nothing;
    const close = () => {
      this.confirmReset = false;
      this.requestUpdate();
    };
    const title = this.t("resetOptions", "Restore default settings");
    return html`
      <dialog class="dialog" aria-labelledby="tb-reset-options-title" ${modal(close)}>
        <header class="dialog__header"><h2 id="tb-reset-options-title">${title}</h2></header>
        <div class="dialog__body">
          <p>
            ${this.t("resetOptionsConfirm", "Team-building options will return to their defaults. Your cards, saved teams and account bonuses will be kept.")}
          </p>
        </div>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${close} autofocus>
            ${this.common("common.actions.cancel", "Cancel")}
          </button>
          <button class="button" type="button" @click=${() => this.restoreDefaultOptions()}>${title}</button>
        </footer>
      </dialog>
    `;
  }
  updateSettings(patch: Partial<BuildSettings>) {
    if (this.tab === "arena") {
      this.arena.updateBuild(patch);
      return;
    }
    const scopeChanged =
      this.tab === "pt" &&
      patch.rewardMode !== undefined &&
      (patch.rewardMode === "plan") !== (this.settings.rewardMode === "plan");
    if (scopeChanged) this.saveScroll();
    // A chosen event stays chosen until a newer event starts.
    if (patch.eventId != null && patch.eventLatestSeen === undefined && this.catalog)
      patch = { ...patch, eventLatestSeen: latestStartedEvent(this.catalog.events())?.id ?? null };
    if (patch.eventId !== undefined) {
      const farming = patch.farming ?? this.settings.farming;
      const skipRecord = skipRecordForEvent(farming.skipRecord, patch.eventId);
      const play = this.farmingPlayForEvent(farming.play, patch.eventId);
      if (skipRecord !== farming.skipRecord || play !== farming.play) {
        const next = { ...farming, skipRecord, play };
        const rewardMode = (patch.rewardMode ?? this.settings.rewardMode) === "plan" ? "plan" : farmingMode(next);
        patch = { ...patch, farming: next, rewardMode };
      }
    }
    this.settings = { ...this.settings, ...patch };
    this.stopChangedSearch();
    if (this.engine) {
      const search = this.searchSettings;
      if (search.goal !== "event" || search.route !== "skip") this.engine.prefetch(search.songs);
    }
    if (Object.keys(patch).some((key) => key !== "required")) this.persistBuildDraft(this.draftKind);
    this.requestUpdate();
    if (scopeChanged) {
      this.submitted = false;
      void this.restoreScroll();
    }
  }
  persistBuildDraft(kind: BuildDraftKind) {
    const { required: _required, ...stored } = this.buildDrafts[kind];
    this.write([{ key: `pref.${kind}`, value: stored as unknown as BoxValue }]);
  }
  updateFarming(patch: Partial<FarmingSettings>) {
    const farming = { ...this.settings.farming, ...patch };
    const rewardMode =
      this.settings.rewardMode === "plan" ? "plan" : farmingSettings({ ...this.settings, farming }).rewardMode;
    if (rewardMode !== this.settings.rewardMode) {
      this.cancel();
      this.pt.showIssues = false;
    }
    this.updateSettings({ farming, rewardMode });
  }
  openSongComparison(formation?: typeof this.manual, source?: Pick<EngineRequest, "goal" | "songRules"> | null,
    conditions?: Partial<ComparisonSettings>) {
    const team = formation ?? this.manual;
    this.setTab("song-comparison");
    this.slotPicker = null;
    this.manual = this.visibleFormation(structuredClone(team));
    this.songComparison.update({ farmingEvent: null,
      ...(source && challengeEventForGoal(source.goal) === null ? { songRules: source.songRules } : {}), ...conditions,
    });
    this.requestUpdate();
  }
  private scrollPositions = new Map<string, { main: number; config: number }>();
  private scrollScope() {
    return `${this.tab}:${this.tab === "pt" ? this.resultScope : this.tab === "build" ? this.buildMode : ""}`;
  }
  private saveScroll() {
    this.scrollPositions.set(this.scrollScope(), {
      main: this.closest("#main-content")?.scrollTop ?? 0,
      config: this.querySelector(".tb-config-body")?.scrollTop ?? 0,
    });
  }
  private async restoreScroll(focusPanel = true) {
    const key = this.scrollScope();
    await this.updateComplete;
    await Promise.all(
      [...this.querySelectorAll("md-outlined-select, md-outlined-text-field, md-slider")].map(
        (element) => (element as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete,
      ),
    );
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (key !== this.scrollScope()) return;
    const saved = this.scrollPositions.get(key);
    const main = this.closest("#main-content"),
      config = this.querySelector(".tb-config-body");
    if (main) main.scrollTop = saved?.main ?? 0;
    if (config) config.scrollTop = saved?.config ?? 0;
    if (focusPanel) this.querySelector<HTMLElement>(".tb-tabpanel")?.focus({ preventScroll: true });
  }
  renderBuildMode() {
    const current = this.tab === "live" ? "automatic" : this.buildMode;
    return segmented({
      label: this.t("buildMode", "Team building"),
      value: current,
      options: [
        { value: "automatic", label: this.t("automaticTeam", "Find a team"), icon: "auto_awesome" },
        { value: "manual", label: this.t("manualTeam", "Build a team by hand"), icon: "edit_square" },
      ],
      onSelect: (mode) => {
        if (mode === current) return;
        if (this.classicLayout) {
          const next = mode === "manual" ? "build" : this.classicAutoTab;
          if (next !== this.tab) {
            if (next === "build") this.buildMode = mode;
            this.setTab(next);
            return;
          }
        }
        this.saveScroll();
        this.buildMode = mode;
        this.submitted = false;
        this.requestUpdate();
        void this.restoreScroll();
      },
    });
  }
  eventRoomDraft?: EventRoomDraft;

  openEventRoom(draft: EventRoomDraft) {
    this.eventRoomDraft = draft;
    this.setTab("room");
  }

  openLiveTeamEditor(team: Formation) {
    this.liveTeamPickerOpen = false;
    this.conditionsOpen = false;
    this.liveTeamDraft = this.visibleFormation(team);
    this.requestUpdate();
    void this.updateComplete.then(() => this.querySelector<HTMLElement>("#sc-formation")?.focus());
  }

  closeLiveTeamEditor(useTeam = false) {
    const team = this.liveTeamDraft;
    this.liveTeamDraft = null;
    this.slotPicker = null;
    if (useTeam && team) this.updateSettings({ liveFormation: team });
    this.requestUpdate();
    void this.updateComplete.then(() => this.querySelector<HTMLElement>("#tb-live-team-edit, #tb-live-team-load")?.focus());
  }

  setTab(tab: Tab, { focusPanel = true, writeHistory = true, keepPanel = false } = {}) {
    if (this.tab === tab) return;
    this.songPicker?.recommendationRequest?.abort();
    this.songPicker = null;
    if (this.running) this.cancel();
    if (!keepPanel) this.conditionsOpen = false;
    this.slotPicker = null;
    this.liveTeamPickerOpen = false;
    this.saveScroll();
    this.boxQuickEntry = false;
    const previous = this.tab;
    if (sectionFor[tab] !== "box") this.lastTaskTab = tab;
    if (writeHistory) {
      if (sectionFor[tab] !== "box") this.profileReturn = undefined;
      else if (sectionFor[previous] !== "box") this.profileReturn = previous;
    }
    this.sectionTabs.set(sectionFor[tab], tab);
    if (tab === "build" || tab === "live") {
      this.classicBuildTab = tab;
      if (tab === "live" || this.buildMode === "automatic") this.classicAutoTab = tab;
    }
    this.tab = tab;
    if (tab !== "room" && this.profileReturn !== "room") this.eventRoomDraft = undefined;
    if (sectionFor[previous] === "box" && tab === "build" && this.buildMode === "manual" && this.manualResults)
      this.autoEvaluated = this.manualContext();
    if (this.participation.size) this.refreshTemporaryView();
    this.submitted = false;
    if (writeHistory) {
      const url = navigationDocumentUrl();
      if (tab === "build") url.searchParams.delete("tab");
      else url.searchParams.set("tab", tab);
      if (this.profileReturn) url.searchParams.set("fromTask", this.profileReturn);
      else url.searchParams.delete("fromTask");
      const task = this.profileReturn ?? tab;
      if (task === "build" && this.buildMode === "manual") url.searchParams.set("mode", "manual");
      else url.searchParams.delete("mode");
      if (task !== "arena") url.searchParams.delete("league");
      if (task !== "room") url.searchParams.delete("room");
      if (task !== "challenge")
        for (const key of ["event", "challenge", "song", "difficulty", "region", "returnEvent", "returnChallenge", "ranking", "returnBoard"]) url.searchParams.delete(key);
      openDetailLocation(url.href);
      if (tab === "challenge") {
        this.challenge.readRoute(url.searchParams);
        this.challenge.applyRoute();
      }
    }
    this.requestUpdate();
    if (!keepPanel) void this.restoreScroll(focusPanel);
  }

  characterCount(members: Iterable<{ cardId: number }>) {
    const ids = new Set<number>();
    for (const { cardId } of members) {
      const card = this.master?.members.get(cardId);
      if (card && plannerMetadata(this.data!.members[String(cardId)]!).active !== false) ids.add(card.characterId);
    }
    return ids.size;
  }

  openRoster(quick: boolean) {
    const origin = this.tab === "box" ? this.profileReturn : this.tab;
    const kind = this.tab === "box" ? this.filters.kind : "members";
    const bands = origin === "arena" ? [this.arena.bandId] : [];
    this.setTab("box");
    this.filters = { kind, query: "", show: "owned", bands, characters: [], attributes: [], rarities: [], facets: {} };
    this.filtersOpen = false;
    this.boxQuickEntry = quick;
    this.editing = null;
    this.requestUpdate();
  }

  private renderRosterEntry() {
    if (!this.rosterEntryOpen) return nothing;
    const close = () => {
      this.rosterEntryOpen = false;
      this.requestUpdate();
    };
    return html`<dialog class="dialog tb-roster-entry" data-managed-modal aria-labelledby="tb-roster-entry-title" ${modal(close)}>
      <div class="row row--between">
        <div id="tb-roster-entry-title">${sectionHeading({ icon: "style", label: this.t("addCards", "Add cards") })}</div>
        ${iconButton({ icon: "close", label: this.common("common.actions.close", "Close"), onClick: close })}
      </div>
      <div class="stack">
        <button class="button button--tonal" type="button" @click=${() => { close(); this.openRoster(true); }}>
          ${icon("add", 18)}${this.t("quickEntry", "Quick add")}
        </button>
        <button class="button button--outlined" type="button" @click=${() => { close(); this.imports.openBox(); }}>
          ${icon("inventory_2", 18)}${this.t("importBox", "Import")}
        </button>
        <button class="button button--outlined" type="button" @click=${() => { close(); this.imports.openGameLog(); }}>
          ${icon("login", 18)}${gameLogImportLabel(this.locale)}
        </button>
        ${SHOW_LOCAL_GAME_SAVE_IMPORT ? html`<button class="button button--outlined" type="button" @click=${() => { close(); this.imports.openScreenshots(); }}>
          ${icon("image", 18)}${this.t("boxImport.screenshots", "Screenshots or screen recording")}
        </button>` : nothing}
      </div>
    </dialog>`;
  }

  private memberAvailableForTask(cardId: number) {
    return this.tab !== "arena" || (
      this.master?.members.get(cardId)?.bandId === this.arena.bandId &&
      availableOnServer(this.data!, "members", cardId) &&
      arenaReleased(this.data!.members[String(cardId)]?.catalogMetadata ?? {})
    );
  }

  /** Cards taking part in a search, after the candidate filters. */
  engineCards() {
    if (!this.master || !this.view) return { members: [], snaps: [] };
    const fixedTeam = this.fixedSearchTeam;
    if (fixedTeam) {
      const settings = this.searchSettings;
      const live = !!this.liveFixedTeam;
      const { members, snaps } = this.manualInputs(fixedTeam, live ? { ...settings, manualFullGrowth: true } : settings);
      return live && settings.scope === "box" ? this.assumedInputs({ members, snaps }, settings) : { members, snaps };
    }
    const s = this.tab === "arena" ? this.searchSettings : this.settings;
    const base =
      s.scope === "theoretical"
        ? {
            members: [...this.master.members.values()].map((card) => ({
              key: `m${card.id}`,
              cardId: card.id,
              ...maxMemberGrowth(this.master!, card),
            })),
            snaps: [...this.master.snaps.values()].map((card) => ({
              key: `s${card.id}`,
              cardId: card.id,
              ...maxSnapGrowth(this.master!, card),
            })),
          }
        : this.assumedInputs(engineInputs(this.view), s);
    const master = this.master;
    const memberOk = (cardId: number) => {
      const card = master.members.get(cardId);
      if (!card) return false;
      const local = plannerMetadata(this.data!.members[String(cardId)]!);
      if (local.active === false) return false;
      return (
        (!s.attributes.length || s.attributes.includes(card.cardType)) &&
        (!s.bands.length || s.bands.includes(card.bandId)) &&
        cardRarityAtLeast(card.rarity, s.minRarity)
      );
    };
    const snapOk = (cardId: number) => {
      const card = master.snaps.get(cardId);
      if (!card) return false;
      const local = plannerMetadata(this.data!.snapshots[String(cardId)]!);
      if (local.active === false) return false;
      return (
        (!s.attributes.length || s.attributes.includes(card.cardType)) && cardRarityAtLeast(card.rarity, s.minRarity)
      );
    };
    const fixedMembers = new Set([
      ...(s.scope === "theoretical"
        ? []
        : [...this.view.members.values()].filter((row) => row.lock && row.use).map((row) => row.cardId)),
      ...s.bindings.map(([member]) => member),
      ...s.required.members,
      ...(s.leader === null ? [] : [s.leader]),
    ]);
    const fixedSnaps = new Set([
      ...(s.scope === "theoretical"
        ? []
        : [...this.view.snaps.values()].filter((row) => row.lock && row.use).map((row) => row.cardId)),
      ...s.bindings.flatMap(([, snap]) => (snap === null ? [] : [snap])),
      ...s.required.snaps,
    ]);
    const excludedMembers = new Set(s.scope === "theoretical" ? s.theoreticalExcluded.members : []);
    const excludedSnaps = new Set(s.scope === "theoretical" ? s.theoreticalExcluded.snaps : []);
    return {
      members: base.members.filter(
        (row) =>
          master.members.has(row.cardId) &&
          !excludedMembers.has(row.cardId) &&
          plannerMetadata(this.data!.members[String(row.cardId)]!).active !== false &&
          this.memberAvailableForTask(row.cardId) &&
          (fixedMembers.has(row.cardId) || memberOk(row.cardId)),
      ),
      snaps: base.snaps.filter(
        (row) =>
          master.snaps.has(row.cardId) &&
          !excludedSnaps.has(row.cardId) &&
          plannerMetadata(this.data!.snapshots[String(row.cardId)]!).active !== false &&
          (this.tab !== "arena" ||
            (availableOnServer(this.data!, "snapshots", row.cardId) &&
              arenaReleased(this.data!.snapshots[String(row.cardId)]?.catalogMetadata ?? {}))) &&
          (fixedSnaps.has(row.cardId) || snapOk(row.cardId)),
      ),
    };
  }
  /** Owned cards as a Box search sees them: recorded growth, raised to the assumed targets when asked. */
  assumedInputs(inputs: { members: MemberInput[]; snaps: SnapInput[] }, s: Pick<BuildSettings, "assumeGrowth" | "assumeTargets" | "assumeSnapTargets">) {
    if (!s.assumeGrowth || !this.master) return inputs;
    return {
      members: inputs.members.map((row) => assumeMember(this.master!, row, s.assumeTargets)),
      snaps: inputs.snaps.map((row) => assumeSnap(this.master!, row, s.assumeSnapTargets ?? {})),
    };
  }
  playerInput(settings = this.searchSettings) {
    return settings.scope === "theoretical" && settings.maxAccountBonuses
      ? maxAccountPlayer(this.master!, this.view!.player)
      : this.view!.player;
  }
  manualInputs(team = this.manual, settings = this.settings) {
    const owned = this.view ? engineInputs(this.view, true) : { members: [], snaps: [] };
    const theoretical = settings.scope === "theoretical";
    const fullGrowth = fullManualGrowth(settings);
    const members = team.members.flatMap((id) => {
      const row = owned.members.find((row) => row.cardId === id);
      const card = id === null ? undefined : this.master?.members.get(id);
      if (!card) return [];
      if (fullGrowth) return [{ key: `m${id}`, cardId: card.id, ...maxMemberGrowth(this.master!, card) }];
      if (row) return [row];
      const planning = id === null ? undefined : this.planner.cardById(id);
      if (card && planning)
        return [{ key: `m${id}`, cardId: card.id, ...maxMemberGrowth(this.master!, card), ...planning.growth }];
      return card && theoretical ? [{ key: `m${id}`, cardId: card.id, ...maxMemberGrowth(this.master!, card) }] : [];
    });
    const snaps = team.snaps.flatMap((id) => {
      const row = owned.snaps.find((row) => row.cardId === id);
      const card = id === null ? undefined : this.master?.snaps.get(id);
      if (!card) return [];
      if (fullGrowth) return [{ key: `s${id}`, cardId: card.id, ...maxSnapGrowth(this.master!, card) }];
      if (row) return [row];
      const planning = id === null ? undefined : this.planner.cardById(id);
      if (card && planning)
        return [{ key: `s${id}`, cardId: card.id, ...maxSnapGrowth(this.master!, card), ...planning.growth }];
      return card && theoretical ? [{ key: `s${id}`, cardId: card.id, ...maxSnapGrowth(this.master!, card) }] : [];
    });
    const cards = this.swapOriginal && this.tab === "build" && this.buildMode === "manual" && !theoretical
      ? this.assumedInputs({ members, snaps }, settings)
      : { members, snaps };
    return {
      ...cards,
      player: this.view ? this.playerInput(settings) : undefined,
      unknownPolicy: fullGrowth ? ("max" as const) : settings.unknownPolicy,
    };
  }
  private manualEventRules(settings: BuildSettings): boolean {
    if (!settings.manualChallengeRules) return false;
    if (this.classicLayout) return true;
    return this.challenge.isTrial(settings.eventId) && settings.songs.length === 1 &&
      !!this.catalog?.eventScoreSongs(settings.eventId).some((track) => track.liveMusicId === settings.songs[0]!.songId);
  }
  manualGoal(): Extract<Goal, { kind: "score" | "gekiso" }> {
    const s = this.compatibleSettings(
      { ...this.settings, challengeRules: this.manualEventRules(this.settings) },
      this.settings.manualScoreMode,
    );
    if (this.settings.manualScoreMode === "gekiso")
      return { ...this.gekisoGoal({ ...s, gekisoPlacementMode: "rank", minComboBonus: 1 }), criterion: "mean" };
    return {
      kind: "score",
      songs: s.songs,
      criterion: "mean",
      play: {
        frameRate: s.frameRate,
        ...(s.playMode === "ap"
          ? { great: 0, good: 0, bad: 0, miss: 0 }
          : { great: s.great / 100, good: s.good / 100, bad: 0, miss: s.miss / 100, missEvery: s.missEvery || 0 }),
      },
      challengeEventId: s.challengeRules ? s.eventId : null,
    };
  }
  /** Everything a manual evaluation depends on except the formation. */
  manualConditions() {
    return JSON.stringify([
      this.snapshot?.owner,
      this.data?.identity,
      this.data?.crossServer?.identities,
      this.view && engineInputs(this.view, true),
      this.settings.scope,
      this.view && this.playerInput(this.settings),
      this.settings.unknownPolicy,
      this.swapOriginal ? [this.settings.assumeGrowth, this.settings.assumeTargets, this.settings.assumeSnapTargets] : null,
      this.manualGoal(),
      this.songRules(this.manualGoal()),
    ]);
  }
  /** Opens a result's formation in the manual editor and pins its evaluation as the baseline. */
  compareTeam(hit: EngineHit) {
    const freeSwap = this.tab === "build" && !this.classicLayout && !!hit.song && !!hit.score && !hit.aggregate;
    const settings = manualSettingsFromResult(this, hit, freeSwap);
    seedManualOrder(this, hit);
    this.buildMode = "manual";
    this.setTab("build");
    this.manual = {
      members: hit.members.map(cardIdOf),
      snaps: hit.snaps.map((snap) => (snap ? cardIdOf(snap) : null)),
      leader: 0,
    };
    this.updateSettings(settings);
    this.manualResults = null;
    this.manualBaseline = null;
    this.manualPin = true;
    this.swapOriginal = freeSwap ? structuredClone(this.manual) : null;
  }
  manualContext() {
    return JSON.stringify([
      this.snapshot?.owner,
      this.data?.identity,
      this.data?.crossServer?.identities,
      this.manual,
      this.manualInputs(),
      this.manualGoal(),
      this.songRules(this.manualGoal()),
    ]);
  }
  manualSuggestionContext() {
    return JSON.stringify([this.manualContext(), this.engineCards(), this.view && engineInputs(this.view, true)]);
  }
  private get workspaceSettings(): BuildSettings {
    if (this.tab === "challenge") return this.challenge.settings;
    const settings =
      this.tab === "arena"
        ? this.arena.settings
        : this.tab === "pt" && this.settings.rewardMode !== "plan"
          ? farmingSettings(this.settings)
          : this.settings;
    if (this.tab === "teams" || (this.tab === "build" && this.buildMode === "manual"))
      return { ...settings, goal: settings.manualScoreMode, challengeRules: this.manualEventRules(settings) };
    return this.tab === "pt" ? { ...settings, goal: settings.rewardMode === "plan" ? "plan" : "event" } : settings;
  }
  get searchSettings(): BuildSettings {
    const settings = this.workspaceSettings;
    // Event challenge scoring lives in its own workspace; Free build scores ordinary lives,
    // so its charts are not narrowed to the event's challenge songs either.
    return this.compatibleSettings(this.tab === "build" && !this.classicLayout && settings.challengeRules ? { ...settings, challengeRules: false } : settings);
  }
  usesTrialSettlement(eventId: number | null) {
    const event = eventId === null ? undefined : this.data?.events[String(eventId)];
    return event?.eventType === 2 && event.kind !== "planner-event";
  }
  trialSettlementScope(eventId: number | null) {
    return eventId !== null && this.data && this.trialFarmingTracks(eventId).length
      ? trialSettlementTables(this.data, eventId) : null;
  }
  trialPayoutAvailable(eventId: number | null, cost: number) {
    const rule = this.trialSettlementScope(eventId);
    return rule && cost > 0 && liveBoostRow(rule.boosts, cost) ? rule : null;
  }
  resourcePlanMode(eventId: number | null) {
    if (eventId === null || !this.master) return null;
    const event = this.master.events.get(eventId);
    if (!event) return null;
    const master = plannerMaster(this.master, eventId);
    if (!this.usesTrialSettlement(eventId) && this.farmingChallengeAvailable(eventId) &&
        master.challengeBoosts.some(row => row.consumed > 0)) return { kind: "challenge" } as const;
    if ((event.eventType !== 2 && !event.plannerRules) || !event.livePoints.size) return null;
    const boosts = LIVE_BOOST_COSTS.filter(cost => cost > 0 && liveBoostRow(master.boosts, cost));
    if (!boosts.length) return null;
    const badges = event.liveRewards.filter(row => row.resourceType === 1 && row.resourceId === event.itemId);
    const itemsKnown = badges.length > 0 && (!!event.plannerRules || [...event.livePoints].every(([rank, points]) =>
      points === 0 || badges.some(row => row.scoreRank === rank)));
    return { kind: "normal", boosts, itemsKnown } as const;
  }
  farmingChallengeAvailable(eventId: number | null) {
    const event = eventId === null ? undefined : this.master?.events.get(eventId);
    return !event || ((event.challengePoints.size > 0 || event.challengeRewards.length > 0) &&
      !!this.catalog?.challengeSongs(eventId).length);
  }
  private farmingPlayForEvent(play: FarmingSettings["play"], eventId: number | null): FarmingSettings["play"] {
    if (play === "trial" && !this.trialFarmingTracks(eventId).length) return "solo";
    if (play === "challenge" && !this.farmingChallengeAvailable(eventId)) return "solo";
    return play;
  }
  trialFarmingTracks(eventId: number | null) {
    if (eventId === null || !this.challenge.isTrial(eventId)) return [];
    const event = this.master?.events.get(eventId);
    const now = Date.now();
    if (!event?.startAt || event.startAt > now || (event.endAt && now >= event.endAt)) return [];
    if ((this.data?.crossServer?.owners.events?.[String(eventId)] ?? this.data?.identity.server) !== this.server) return [];
    return this.challenge.tracks(eventId).filter(track => !("endAt" in track) || typeof track.endAt !== "number" || !track.endAt || now < track.endAt);
  }
  farmingEarnsCp(settings = this.searchSettings) {
    const eventId = settings.manualEventEnabled ? settings.manualEvent.templateId : settings.eventId;
    return !farmingTrial(settings) && !farmingChallenge(settings) && !this.usesTrialSettlement(eventId);
  }
  get settlementMaster() {
    const s = this.searchSettings;
    return this.master ? plannerMaster(this.master, s.eventId, farmingChallenge(s)) : null;
  }
  challengeSongType(eventId: number | null, songId?: number): number | undefined {
    if (eventId === null || !this.catalog) return undefined;
    const songs = this.catalog.eventScoreSongs(eventId);
    if (this.challenge.isTrial(eventId) && songId !== undefined)
      return songs.find((song) => song.liveMusicId === songId)?.musicType;
    const first = songs[0];
    return first ? (songs.every((song) => song.musicType === first.musicType) ? first.musicType : 0) : undefined;
  }
  challengeSongTypeForSettings(s = this.workspaceSettings) {
    const challenge =
      s.goal === "event"
        ? s.route === "challenge"
        : (s.goal === "score" || (s.goal === "power" && s.powerSong)) && s.challengeRules;
    return challenge ? this.challengeSongType(s.eventId, s.songs[0]?.songId) : undefined;
  }
  songRules(goal?: Goal | null) {
    if (this.tab === "arena") return undefined;
    if (this.tab === "song-comparison") return activeSongRules(this.songComparison.settings.songRules, true);
    if (goal !== undefined) {
      if (
        !goal ||
        goal.kind === "potential" ||
        (goal.kind === "power" && !goal.song) ||
        (goal.kind === "event" && (goal.route === "skip" || goal.route === "trial"))
      )
        return undefined;
      const challenge = challengeEventForGoal(goal);
      const song = goal.kind === "power" ? goal.song : "songs" in goal ? goal.songs[0] : null;
      const rule =
        challenge === null
          ? this.settings.songRules
          : { ...ORIGINAL_SONG_RULES, musicType: this.challengeSongType(challenge, song?.songId) ?? 0 };
      return activeSongRules(rule, goal.kind === "gekiso" || (goal.kind === "event" && !!goal.gekiso));
    }
    const s = this.workspaceSettings;
    if (s.goal === "potential" || (s.goal === "power" && !s.powerSong) ||
        (s.goal === "event" && (s.route === "skip" || s.route === "trial")))
      return undefined;
    const type = this.challengeSongTypeForSettings(s);
    const rule = type === undefined ? s.songRules : { ...ORIGINAL_SONG_RULES, musicType: type };
    return activeSongRules(rule, s.goal === "gekiso" || (s.goal === "event" && s.ptMode === "gekiso"));
  }
  hasMission(type: string, songs = this.effectiveSettings().songs, rule = this.tab === "arena" ? this.arena.rule : this.songRules()): boolean {
    if (rule)
      return rule.missions.some((mission, index) =>
        mission === 0
          ? songs.some((song) => songMissions(this.catalog!.song(song.songId))[index] === type)
          : ["", "Combo", "Luck", "JustCount"][mission] === type,
      );
    return songs.some((song) => songMissions(this.catalog!.song(song.songId)).includes(type));
  }
  hasComboSongs(songs = this.effectiveSettings().songs): boolean {
    return this.hasMission("Combo", songs);
  }
  effectiveSettings(mode?: string): BuildSettings {
    return this.compatibleSettings(this.tab === "arena" ? this.arena.settings : this.settings, mode);
  }
  private visibleSettings(settings: BuildSettings): BuildSettings {
    const master = this.master;
    if (!master) return settings;
    const visible = (cards: BuildSettings["required"]) => ({
      members: cards.members.filter((id) => master.members.has(id)),
      snaps: cards.snaps.filter((id) => master.snaps.has(id)),
    });
    const required = visible(settings.required);
    const theoreticalExcluded = visible(settings.theoreticalExcluded);
    const bindings = settings.bindings.filter(([member, snap]) =>
      master.members.has(member) && (snap === null || master.snaps.has(snap)),
    );
    const leader = settings.leader !== null && master.members.has(settings.leader) ? settings.leader : null;
    const eventId = settings.eventId !== null && master.events.has(settings.eventId) ? settings.eventId : null;
    const { manualEvent } = settings;
    const templateId = manualEvent.templateId !== null && master.events.has(manualEvent.templateId) ? manualEvent.templateId : null;
    const members = manualEvent.members.filter(({ cardId }) => master.members.has(cardId));
    const snaps = manualEvent.snaps.filter(({ cardId }) => master.snaps.has(cardId));
    if (leader === settings.leader && eventId === settings.eventId && bindings.length === settings.bindings.length &&
        required.members.length === settings.required.members.length && required.snaps.length === settings.required.snaps.length &&
        theoreticalExcluded.members.length === settings.theoreticalExcluded.members.length &&
        theoreticalExcluded.snaps.length === settings.theoreticalExcluded.snaps.length &&
        templateId === manualEvent.templateId && members.length === manualEvent.members.length && snaps.length === manualEvent.snaps.length)
      return settings;
    return {
      ...settings, leader, eventId, bindings, required, theoreticalExcluded,
      manualEvent: { ...manualEvent, templateId, members, snaps },
    };
  }
  private compatibleSettings(settings: BuildSettings, mode?: string): BuildSettings {
    settings = this.visibleSettings(settings);
    if (mode === "recommendation" || (this.tab === "pt" && settings.rewardMode !== "plan" && !mode))
      settings = farmingSettings(settings);
    if (!this.catalog) return settings;
    const goal =
      mode ??
      (this.tab === "pt"
        ? settings.rewardMode
        : this.tab === "teams" || (this.tab === "build" && this.buildMode === "manual")
          ? settings.manualScoreMode
          : settings.goal);
    const settlementEvent = settings.manualEventEnabled ? settings.manualEvent.templateId : settings.eventId;
    if (goal === "plan") {
      const plan = this.resourcePlanMode(settings.eventId);
      const trialBoosts = plan?.kind === "normal" ? this.trialSettlementScope(settings.eventId)?.boosts : undefined;
      const trialCost = settings.planTrialBoostsPerLive || settings.planBoostsPerLive;
      settings = { ...settings, route: "live" };
      if (plan?.kind === "normal") settings = {
        ...settings,
        planMeasure: plan.itemsKnown && settings.planMeasure === "items" ? "items" : "points",
        planBoostsPerLive: plan.boosts.find(cost => cost === settings.planBoostsPerLive) ?? plan.boosts[0]!,
        planStartingCp: 0,
        challengePoints: 0,
        planChallengeSongs: [],
        planTrialBoostsPerLive: (trialCost > 0 && trialBoosts?.some(row => row.consumed === trialCost))
          ? trialCost : trialBoosts?.find(row => row.consumed > 0)?.consumed ?? 1,
      };
    }
    if ((goal === "event" || goal === "recommendation") && this.usesTrialSettlement(settlementEvent)) {
      const plan = settings.rewardPlan;
      settings = {
        ...settings,
        measure: settings.measure === "challenge-points" ? "points" : settings.measure,
        ptCycle: false,
        weightPoints: settings.weighted && settings.weightCp > 0 && !settings.weightPoints && !settings.weightItems ? 1 : settings.weightPoints,
        weightCp: 0,
        rewardPlan: plan?.primary === "challenge-points" ? { ...plan, ...rewardPlan("points") }
          : plan && effectiveRewardPlan(plan, true),
      };
    }
    const challengeIds = new Set(this.catalog.challengeSongs(settings.eventId).map((row) => row.liveMusicId));
    const trialTracks = goal === "event" && farmingTrial(settings) ? this.trialFarmingTracks(settings.eventId) : [];
    if (goal === "event" && (settings.route === "trial" && !trialTracks.length ||
        settings.route === "challenge" && !this.farmingChallengeAvailable(settings.eventId))) {
      settings = { ...settings, route: "live", farming: { ...settings.farming, play: "solo" } };
    }
    const recordedSkip = this.tab === "pt" && goal === "event" && settings.route === "skip";
    if (recordedSkip) {
      const event = settings.eventId === null ? undefined : this.master?.events.get(settings.eventId);
      const canSkipChallenge = event && !settings.manualEventEnabled && challengeIds.size > 0 &&
        (event.challengePoints.size > 0 || event.challengeRewards.length > 0) &&
        (event.plannerRules?.challengeBoosts ?? this.master!.challengeBoosts).some(row => row.consumed > 10);
      const record = settings.farming.skipRecord;
      const canSkipTrial = !settings.manualEventEnabled && !!this.trialSettlementScope(settings.eventId);
      const skipRecord = (!canSkipChallenge && record.mode === "challenge" || !canSkipTrial && record.mode === "trial")
        ? { mode: "live" as const, chart: null, rank: null }
        : canSkipChallenge && record.mode === "live" && !event.livePoints.size && !event.liveRewards.length
          ? { mode: "challenge" as const, eventId: settings.eventId, chart: null, rank: null } : record;
      if (skipRecord !== record) settings = { ...settings, farming: { ...settings.farming, skipRecord } };
    }
    if (goal === "event" && farmingTrial(settings)) {
      const costs = this.trialSettlementScope(settings.eventId)?.boosts ?? this.master!.boosts;
      const trialCost = settings.farming.trialBoosts ?? settings.boosts;
      const savedCost = recordedSkip ? settings.farming.trialSkipBoosts ?? trialCost : trialCost;
      settings = { ...settings, ptCycle: false, weighted: false, boosts: savedCost > 0 && liveBoostRow(costs, savedCost)
        ? savedCost : costs.find(row => row.consumed > 0)?.consumed ?? 1 };
    }
    const challenge =
      goal === "event"
        ? farmingChallenge(settings)
        : (goal === "score" || goal === "power") && settings.challengeRules;
    const normalEvent = goal === "event" || goal === "plan" || goal === "recommendation";
    if (!["event", "recommendation"].includes(goal)) settings = { ...settings, manualEventEnabled: false };
    const allowed = goal === "event" && farmingTrial(settings) ? new Set(trialTracks.map(row => row.liveMusicId)) : challenge
      ? this.challenge.isTrial(settings.eventId) && (goal === "score" || goal === "power")
        ? new Set(this.catalog.eventScoreSongs(settings.eventId).map((row) => row.liveMusicId))
        : challengeIds
      : normalEvent && !settings.manualEventEnabled && settings.eventId !== null
        ? new Set(this.catalog.normalEventSongIds(settings.eventId))
        : undefined;
    const exists = (song: { songId: number; difficulty: number }) =>
      this.catalog!.difficultyRows(song.songId).some((row) => Number(row.difficulty) === song.difficulty);
    const selected = recordedSkip ? settings.farming.skipRecord.chart : null;
    const trialCharts = settings.farming.trialCharts;
    const draftSongs = settings.route === "trial"
      ? trialCharts?.eventId === settings.eventId ? trialCharts.charts : []
      : settings.songs;
    const availableSongs = (recordedSkip ? selected ? [selected] : [] : draftSongs).filter((song) =>
      exists(song) && (!allowed || allowed.has(song.songId)) &&
      (!recordedSkip || !challenge || this.catalog!.songVisible(song.songId, settings.eventId ?? undefined)));
    const songs =
      goal === "power"
        ? settings.powerSong
          ? availableSongs.slice(0, 1)
          : []
        : goal === "potential" || (goal === "event" && settings.route === "skip" && !recordedSkip)
          ? []
          : availableSongs;
    if (settings.route === "trial") {
      const draft = effectiveRewardPlan(settings.farming.trialRewardPlan ??
        { ...rewardPlan(), minimumRank: settings.farming.trialMinimumRank }, true);
      const supported = this.trialPayoutAvailable(settings.eventId, settings.boosts);
      const plan = supported ? {
        ...draft,
        ...(!draft.bonus && supported.minimumRank !== undefined ? {
          minimumRank: Math.max(draft.minimumRank ?? 0, supported.minimumRank),
        } : {}),
      } : { ...draft, bonus: draft.primary === "items" ? "items" as const : "points" as const };
      settings = { ...settings, rewardPlan: plan, measure: plan.bonus ?? plan.primary };
    }
    if (recordedSkip && farmingTrial(settings)) {
      const plan = effectiveRewardPlan(settings.farming.trialSkipRewardPlan ?? rewardPlan(), true);
      settings = { ...settings, rewardPlan: { ...plan, bonus: undefined }, measure: plan.primary };
    }
    const formation = goal === "gekiso" ? this.liveFixedTeam : null;
    return {
      ...settings,
      ...(formation ? {
        leader: formation.members[formation.leader] ?? null,
        bindings: formation.members.flatMap((member, slot): [number, number | null][] =>
          member === null ? [] : [[member, formation.snaps[slot] ?? null]]),
        required: { members: formation.members.filter(id => id !== null), snaps: [] },
        theoreticalExcluded: { members: [], snaps: [] },
        noSnaps: false,
        k: 1,
        timeLimit: null,
      } : {}),
      ...(settings.aggregation === "mean" && (goal === "score" || goal === "gekiso")
        ? { criterion: "mean" as const, scoreTarget: "none" as const, gekisoPlacementMode: "rank" as const }
        : {}),
      minComboBonus: this.hasComboSongs(songs) ? settings.minComboBonus : 1,
      just: this.hasMission("JustCount", songs) ? settings.just : 100,
      ptJust: this.hasMission("JustCount", songs) ? settings.ptJust : 100,
      justWindowMs:
        this.hasMission("JustCount", songs) && settings.justWindowMode !== "off"
          ? resolveJustWindow(settings, this.data ?? null)
          : 0,
      songs,
      planChallengeSongs: settings.planChallengeSongs.filter((song) => exists(song) && challengeIds.has(song.songId)),
    };
  }
  errorReason(error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);
    if (reason === "engine-init-timeout") return this.t("engineInitTimeout", "Engine preparation timed out");
    if (reason === "engine-start-timeout") return this.t("engineStartTimeout", "Engine start timed out");
    if (reason === "engine-message-error" || reason === "engine-invalid-reply")
      return this.t("engineMessageError", "Engine communication failed");
    if (
      reason.startsWith("native input word search budget exceeded") ||
      reason === "native timing search budget exceeded"
    )
      return this.t("timingIncomplete", "Timing calculation did not finish");
    if (reason.startsWith("unreachable native judgement") || reason === "unreachable native input sequence")
      return this.t("timingUnreachable", "The judgement pattern cannot be reached");
    if (reason.startsWith("missing native")) return this.t("timingDataMissing", "Timing data is missing");
    if (reason === "gekiso-members-total")
      return this.t("missionMemberTotalTooHigh", "Member minimums must add up to 5 or less");
    if (reason === "gekiso-members-input") return this.t("invalidMissionMembers", "Enter a member count from 0 to 5");
    if (reason === "just-window-input") return this.t("invalidCombo", "Enter a positive integer");
    if (reason === "combo-input" || reason === "luck-samples-input")
      return this.t("invalidIntegerRange", "Enter an integer from {min} to {max}", {
        min: reason === "combo-input" ? 1 : 0,
        max: MAX_GEKISO_COUNT,
      });
    if (reason === "just-window-timing") return this.t("justWindowTiming", "JUST tap timing data is missing");
    if (reason === "just-window-coverage-input")
      return this.t("justCoverageInvalid", "Enter coverage from 0% to 100% and nonnegative durations");
    if (reason === "just-window-random")
      return this.t("justWindowRandom", "Window targets are unavailable for this random skill");
    return reason;
  }
  override requestUpdate(...args: Parameters<LitElement["requestUpdate"]>) {
    this.issuesUpdate = null;
    this.limitsUpdate = null;
    super.requestUpdate(...args);
  }
  private issuesUpdate: Promise<boolean> | null = null;
  private readonly issuesCache = new Map<boolean, InputIssue[]>();
  private limitsUpdate: Promise<boolean> | null = null;
  private limitsValue: TeamConstraintLimits | null = null;
  private limitsCharts: { engine: EngineClient; key: string; mode: string; rows: EngineChart[] } | null = null;
  private limitsCache: { master: EngineMaster; key: string; charts: object; value: TeamConstraintLimits } | null = null;
  constraintLimits(): TeamConstraintLimits | null {
    const update = this.updateComplete;
    if (this.limitsUpdate === update) return this.limitsValue;
    this.limitsUpdate = update;
    this.limitsValue = null;
    if (!this.master || !this.data) return null;
    const settings = this.searchSettings;
    const request =
      this.tab === "pt" && settings.rewardMode === "recommendation"
        ? this.pt.request()
        : (this.request() ??
          (settings.goal === "gekiso"
            ? this.request({ ...this.gekisoGoal(settings), ...(settings.arena ? { arena: settings.arena } : {}) })
            : null));
    if (!request) return null;
    const { minBonusPercent: _bonus, ...constraints } = request.constraints;
    const gekiso =
      request.goal.kind === "gekiso" ? request.goal : request.goal.kind === "event" ? request.goal.gekiso : undefined;
    const songs =
      "songs" in request.goal && settings.justWindowMode !== "off" && !(request.goal.kind === "event" && request.goal.route === "skip")
        ? request.goal.songs.filter((song) => this.hasMission("JustCount", [song])).slice(0, 4)
        : [];
    const chartKey = JSON.stringify(songs);
    if (
      this.engine &&
      (this.limitsCharts?.engine !== this.engine ||
        this.limitsCharts.key !== chartKey ||
        (!this.limitsCharts.rows.length && this.limitsCharts.mode !== settings.justWindowMode))
    ) {
      const state = (this.limitsCharts = {
        engine: this.engine,
        key: chartKey,
        mode: settings.justWindowMode,
        rows: [] as EngineChart[],
      });
      if (songs.length)
        void state.engine.constraintCharts(songs).then((rows) => {
          if (this.limitsCharts !== state || this.engine !== state.engine || !this.isConnected) return;
          state.rows = rows;
          this.requestUpdate();
        });
    }
    const charts = this.limitsCharts?.engine === this.engine ? this.limitsCharts.rows : [];
    const key = JSON.stringify([
      request.members,
      request.snaps,
      request.unknownPolicy,
      constraints,
      gekiso?.minComboBonus,
      gekiso?.minJustWindowMs,
      gekiso?.justWindow,
      "songs" in request.goal ? request.goal.songs : null,
      request.songRules,
      request.goal.kind === "gekiso" ? [request.goal.arena?.bandId, request.goal.arena?.missions] : null,
      request.goal.kind === "event"
        ? [request.goal.eventId, request.goal.eventEffects, request.goal.measure, request.goal.rewardPlan]
        : null,
    ]);
    if (this.limitsCache?.master !== this.master || this.limitsCache.key !== key || this.limitsCache.charts !== charts)
      this.limitsCache = {
        master: this.master,
        key,
        charts,
        value: teamConstraintLimits(this.master, this.data, request, charts),
      };
    return (this.limitsValue =
      songs.length && !charts.length ? { ...this.limitsCache.value, justMs: null } : this.limitsCache.value);
  }
  inputIssues(recommendation = false): InputIssue[] {
    const update = this.updateComplete;
    if (this.issuesUpdate !== update) {
      this.issuesUpdate = update;
      this.issuesCache.clear();
    }
    const cached = this.issuesCache.get(recommendation);
    if (cached) return cached;
    const s = this.searchSettings,
      issues: InputIssue[] = [];
    const add = (field: string, key: string, fallback: string, validation = false) =>
      issues.push({ field, message: this.t(key, fallback), validation });
    const countIssue = (field: string, min: number) =>
      issues.push({
        field,
        validation: true,
        message: this.t("invalidIntegerRange", "Enter an integer from {min} to {max}", { min, max: MAX_GEKISO_COUNT }),
      });
    if (this.tab === "arena") issues.push(...this.arena.issues());
    if (this.pt.fixedTeam && s.route !== "skip" && this.settings.songs.length !== s.songs.length)
      add("tb-songs", "farm.replaceCharts", "Choose charts eligible for this event");
    const candidateCards = this.engineCards();
    const count = this.characterCount(candidateCards.members);
    if (count < 5) {
      let rosterFix: InputIssue["rosterFix"] = "limits";
      if (s.scope === "box") {
        const owned = [...(this.view?.members.values() ?? [])].filter(member => this.memberAvailableForTask(member.cardId));
        if (this.characterCount(owned) < 5) rosterFix = "add";
        else if (this.characterCount(owned.filter(member => member.use)) < 5) rosterFix = "include";
      }
      const message = this.t("eligibleCharacters", "{count}/5 eligible characters", { count });
      issues.push({ field: "tb-cards", message, rosterFix });
    }
    if (s.goal === "event" && s.manualEventEnabled && this.master) {
      const issue = resolveManualEvent(this.master, s.manualEvent).issue;
      if (issue) add("tb-manual-" + issue, "manualEvent.need." + issue, "Complete the manual event conditions");
    }
    if (!recommendation) {
      if (
        (s.goal === "event" || s.goal === "plan" || ((s.goal === "score" || s.goal === "power") && s.challengeRules)) &&
        s.eventId === null &&
        !s.manualEventEnabled
      )
        add("tb-event", "needEvent", "Choose an event");
      if (
        (s.goal === "score" ||
          s.goal === "gekiso" ||
          s.goal === "plan" ||
          (s.goal === "power" && s.powerSong) ||
          (s.goal === "event" && s.route !== "skip")) &&
        !s.songs.length
      ) {
        if (this.tab === "challenge" && this.challenge.waitingForDifficulty)
          add("tb-challenge-difficulty", "challenge.chooseDifficulty", "Choose a difficulty");
        else add("tb-songs", "needSongs", "Choose playable charts");
      }
      if (s.goal === "plan" && s.eventId !== null) {
        const mode = this.resourcePlanMode(s.eventId);
        if (mode?.kind === "challenge" && !s.planChallengeSongs.length)
          add("tb-challenge-songs", "needChallengeSongs", "Choose challenge charts");
        if (!mode) add("tb-event", "targetUnavailable", "Calculation unavailable for this mode");
        if (mode?.kind === "normal" && (!Number.isSafeInteger(s.planBudget) || s.planBudget < 0))
          add("tb-plan-budget", "planBudgetInvalid", "Enter a whole LIVE BOOST amount");
        if (s.planIncludeTrial && this.trialSettlementScope(s.eventId)) {
          const chart = s.planTrialChart?.eventId === s.eventId ? s.planTrialChart.chart : undefined;
          if (!chart || !this.trialFarmingTracks(s.eventId).some(row => row.liveMusicId === chart.songId) ||
              !this.catalog!.difficultyRows(chart.songId).some(row => Number(row.difficulty) === chart.difficulty))
            add("tb-plan-trial-songs", "needSongs", "Choose playable charts");
        }
      }
      if (this.tab === "pt" && s.goal === "event" && s.route === "skip") {
        if (!s.songs.length) add("tb-skip-chart", "farm.needSkipChart", "Choose a chart to skip");
        else if (!isPlayerScoreRank(s.farming.skipRecord.rank))
          add("tb-skip-rank", "farm.needSkipRank", "Choose the recorded score rank");
        else if (farmingTrial(s) && s.farming.skipRecord.rank < (this.trialPayoutAvailable(s.eventId, s.boosts)?.minimumRank ?? 0))
          add("tb-skip-rank", "rewardPlan.trialRewardsUnavailable", "Trial PT and badge data unavailable");
        if (farmingChallenge(s) && !this.settlementMaster?.challengeBoosts.some((row) => row.consumed > 10 && row.consumed === s.challengePoints))
          add("tb-skip-consumption", "farm.needSkipCp", "Choose a challenge point cost");
      }
      if (
        s.goal === "score" &&
        s.scoreTarget !== "none" &&
        !(s.scoreTarget === "at-least" && s.targetRank !== null) &&
        !(s.targetScore && Number.isFinite(s.targetScore) && s.targetScore > 0)
      )
        add("tb-target-score", "needTargetScore", "Enter a positive target score");
      if (
        s.goal === "event" &&
        !s.rewardPlan &&
        s.weighted &&
        !(s.weightPoints > 0 || s.weightItems > 0 || (s.route === "live" && s.weightCp > 0))
      )
        add("tb-reward-weights", "needRewardWeight", "Enter at least one positive reward weight");
    }
    if (
      this.tab === "pt" &&
      s.rewardMode !== "plan" &&
      !s.rewardPlan &&
      s.ptCycle &&
      s.rewardMode !== "recommendation"
    ) {
      const f = s.farming;
      const condition = !["solo", "gekiso"].includes(f.play)
        ? this.t("routeLive", "Normal live")
        : f.playMode !== "ap"
          ? this.t("playAp", "All Perfect")
          : !f.requireGrowth
            ? this.t("farm.requireGrowth", "Complete before calculating")
            : f.includeMemory
              ? `${this.t("farm.memory", "Memories")}: ${this.t("farm.excluded", "Excluded")}`
              : f.weighted
                ? this.t("farm.singleReward", "A single reward target")
                : f.fullRanking
                  ? this.t("farm.primaryRanking", "Primary reward ranking")
                  : f.k !== 1
                    ? `${this.t("resultCount", "Results")}: 1`
                    : this.t("noLimit", "Until proven");
      issues.push({
        field: "tb-reward-scope",
        message: this.t("farm.conversionConflict", "CP conversion requires {condition}", { condition }),
      });
    }
    if (
      s.goal === "event" &&
      s.ptMode === "gekiso" &&
      s.route === "live" &&
      s.rewardRoomMode === "battle" &&
      (!Number.isInteger(s.rewardPlayers) ||
        s.rewardPlayers < 1 ||
        s.rewardPlayers > 5 ||
        (s.rewardOtherScore !== null &&
          (!Number.isInteger(s.rewardOtherScore) || s.rewardOtherScore < 0 || s.rewardOtherScore > 2147483647)))
    )
      add("tb-reward-room", "rewardPlan.invalidRoom", "Enter a valid room size and score");
    if (
      s.goal === "event" &&
      s.rewardPlan &&
      !compileRewardPlan(effectiveRewardPlan(s.rewardPlan, !this.farmingEarnsCp(s)), {
        songs: s.planChallengeSongs,
        consumption: s.challengePoints,
      }, s.route === "skip")
    )
      add("tb-reward-plan", "rewardPlan.invalidRate", "Enter conversion rates and challenge charts");
    const gekiso = s.goal === "gekiso" || (s.goal === "event" && s.ptMode === "gekiso" && s.route === "live");
    if (this.tab === "arena" && s.songs.length && hasSkillRoleLimits(s.skillRoles)) {
      const just = this.hasMission("JustCount", s.songs);
      const conversion = just || this.hasMission("Combo", s.songs);
      const { member, snap } = s.skillRoles;
      if (
        (s.noSnaps && Object.values(snap).some(([minimum]) => minimum > 0)) ||
        (!just && (member.window[0] > 0 || snap.window[0] > 0)) ||
        (!conversion && (member.conversion[0] > 0 || snap.conversion[0] > 0))
      )
        add("tb-skill-roles-trigger", "conditionsUnreachable", "These conditions cannot be met together", true);
    }
    if (
      gekiso &&
      s.justWindowMode !== "off" &&
      this.hasMission("JustCount", s.songs) &&
      (!validJustWindowInput(s) || !Number.isFinite(s.justWindowMs) || s.justWindowMs <= 0)
    )
      add("tb-just-window", "justWindowInvalid", "Enter zero or a positive window value", true);
    if (
      gekiso &&
      s.justWindowMode === "partial" &&
      (!Number.isFinite(s.justCoveragePercent) ||
        s.justCoveragePercent < 0 ||
        s.justCoveragePercent > 100 ||
        !Number.isFinite(s.justDurationSeconds) ||
        s.justDurationSeconds < 0 ||
        s.justDurationSeconds * 1000 > MAX_GEKISO_COUNT ||
        !Number.isFinite(s.justContinuousSeconds) ||
        s.justContinuousSeconds < 0 ||
        s.justContinuousSeconds * 1000 > MAX_GEKISO_COUNT)
    )
      add("tb-just-coverage", "justCoverageInvalid", "Enter coverage from 0% to 100% and nonnegative durations", true);
    if (
      s.goal === "gekiso" &&
      !s.minMissionMembers.every((value) => Number.isInteger(value) && value >= 0 && value <= 5)
    )
      add("tb-mission-members", "invalidMissionMembers", "Enter a member count from 0 to 5", true);
    else if (s.goal === "gekiso" && s.minMissionMembers.reduce((sum, count) => sum + count, 0) > 5)
      add("tb-mission-members", "missionMemberTotalTooHigh", "Member minimums must add up to 5 or less", true);
    if (s.goal === "event" && s.minBonus !== null && (!Number.isFinite(s.minBonus) || s.minBonus < 0))
      add("tb-min-bonus", "invalidBonus", "Enter zero or a positive event bonus", true);
    if (gekiso && !validGekisoCount(s.minComboBonus, 1)) countIssue("tb-combo", 1);
    if (s.goal === "gekiso" && s.gekisoSamplingMode === "manual" && !validGekisoCount(resolveLuckSamples(s), 1))
      countIssue("tb-luck-samples", 1);
    if (
      s.goal === "event" &&
      s.ptMode === "gekiso" &&
      s.route === "live" &&
      s.ptSamplingMode === "manual" &&
      !validGekisoCount(resolveLuckSamples(s, "rewards"), 1)
    )
      countIssue("tb-luck-samples", 1);
    if (!recommendation && s.goal === "gekiso" && s.gekisoPlacementMode === "opponents") {
      const parsed = parseOpponents(s.gekisoOpponents);
      if (parsed.empty) add("tb-placement", "needOpponents", "Enter opponent scores");
      if (parsed.invalid.some(Boolean))
        add("tb-placement", "invalidOpponents", "Use up to four positive scores per range");
      if (s.songs.some((song) => this.hasMission("Luck", [song])))
        add("tb-songs", "opponentsLuck", "This chart does not support opponent scores");
    }
    const fixed = new Set([
      ...s.required.members,
      ...(s.scope === "box" && !this.fixedSearchTeam
        ? [...(this.view?.members.values() ?? [])].filter((row) => row.use && row.lock).map((row) => row.cardId)
        : []),
      ...s.bindings.map(([member]) => member),
      ...(s.leader === null ? [] : [s.leader]),
    ]);
    const cards = candidateCards,
      members = new Set(cards.members.map((row) => row.cardId)),
      snaps = new Set(cards.snaps.map((row) => row.cardId));
    const characters = [...fixed].map((id) => this.master?.members.get(id)?.characterId);
    if (fixed.size > 5 || new Set(characters).size !== characters.length)
      add("tb-cards", "fixedConflict", "Fixed members must be at most five different characters");
    const fixedSnaps = new Set([
      ...s.required.snaps,
      ...(s.scope === "box" && !this.fixedSearchTeam
        ? [...(this.view?.snaps.values() ?? [])].filter((row) => row.use && row.lock).map((row) => row.cardId)
        : []),
      ...s.bindings.flatMap(([, snap]) => (snap === null ? [] : [snap])),
    ]);
    if ([...fixed].some((id) => !members.has(id)) || [...fixedSnaps].some((id) => !snaps.has(id)))
      add("tb-cards", "fixedUnavailable", "A fixed card is unavailable in this selection");
    if (
      fixedSnaps.size > 5 ||
      new Set(s.bindings.map(([member]) => member)).size !== s.bindings.length ||
      new Set(s.bindings.flatMap(([, snap]) => (snap === null ? [] : [snap]))).size !==
        s.bindings.filter(([, snap]) => snap !== null).length
    )
      add("tb-cards", "fixedBindingConflict", "Fixed Snapshots or bindings conflict");
    if (s.noSnaps && fixedSnaps.size) add("tb-cards", "fixedSnapConflict", "Remove fixed Snapshots or allow Snapshots");
    if (
      this.master &&
      ((s.minBonus !== null && s.goal === "event") ||
        (gekiso && (s.minComboBonus > 1 || s.justWindowMs > 0)) ||
        (s.goal === "gekiso" && s.minMissionMembers.some(Boolean)))
    ) {
      const request = this.tab === "pt" && s.rewardMode === "recommendation" ? this.pt.request() : this.request();
      if (request) {
        const limits = this.constraintLimits();
        const joint =
          gekiso &&
          limits?.memberConditionsUnreachable &&
          (s.minMissionMembers.some(Boolean) || (s.minComboBonus > 1 && s.justWindowMs > 0));
        if (joint) {
          const fields = [
            ...(s.minMissionMembers.some(Boolean) ? ["tb-mission-members"] : []),
            ...(s.minComboBonus > 1 ? ["tb-combo"] : []),
            ...(s.justWindowMs > 0
              ? ["tb-just-window", ...(s.justWindowMode === "partial" ? ["tb-just-coverage"] : [])]
              : []),
          ];
          if (!issues.some((issue) => fields.includes(issue.field)))
            issues.push({
              field: fields[0]!,
              fields,
              validation: true,
              message: this.t("conditionsUnreachable", "These conditions cannot be met together"),
            });
        }
        if (
          s.minBonus !== null &&
          limits?.eventBonus != null &&
          Math.floor(s.minBonus * 100 + 0.5) > Math.round(limits.eventBonus * 100)
        )
          add("tb-min-bonus", "minBonusUnreachable", "Minimum event bonus cannot be reached", true);
        if (
          gekiso &&
          !joint &&
          validGekisoCount(s.minComboBonus, 1) &&
          limits?.combo !== null &&
          limits?.combo !== undefined &&
          s.minComboBonus > limits.combo
        )
          add("tb-combo", "minComboUnreachable", "Minimum base COMBO BONUS cannot be reached", true);
        if (
          gekiso &&
          !joint &&
          limits?.justMs !== null &&
          limits?.justMs !== undefined &&
          s.justWindowMs > limits.justMs
        )
          issues.push({
            field: "tb-just-window",
            fields: ["tb-just-window", ...(s.justWindowMode === "partial" ? ["tb-just-coverage"] : [])],
            validation: true,
            message: this.t("minJustWindowUnreachable", "Minimum JUST window cannot be reached"),
          });
      }
    }
    const emptyProof =
      this.tab === "pt" && s.rewardMode === "recommendation"
        ? this.pt.noFeasibleTeams
        : this.results?.stopReason === "complete" &&
          this.results.results.length > 0 &&
          this.results.results.every((result) => result.proven && !result.hits.length) &&
          !this.results.overall.length &&
          !this.stale;
    if (!issues.length && emptyProof) {
      const fields = [
        ...(s.arena?.objective === "sections" ? ["tb-section-loss"] : []),
        ...(gekiso && hasSkillRoleLimits(s.skillRoles) ? ["tb-skill-roles-trigger"] : []),
        ...(gekiso && s.minComboBonus > 1 ? ["tb-combo"] : []),
        ...(gekiso && s.justWindowMs > 0 ? ["tb-just-window"] : []),
        ...(s.goal === "gekiso" && s.minMissionMembers.some(Boolean) ? ["tb-mission-members"] : []),
        ...(s.goal === "event" && s.minBonus !== null ? ["tb-min-bonus"] : []),
        "tb-cards",
      ];
      issues.push({
        field: fields[0]!,
        fields,
        validation: true,
        message: this.tab === "pt" ? this.t("noTeams", "No team meets these conditions")
          : this.t("conditionsUnreachable", "These conditions cannot be met together"),
      });
    }
    this.issuesCache.set(recommendation, issues);
    return issues;
  }
  async focusInput(field: string) {
    if (["tb-mission-members", "tb-combo", "tb-just-window", "tb-just-coverage"].includes(field) && this.tab !== "pt") {
      this.expanded.add("gekiso-requirements");
      this.requestUpdate();
      await this.updateComplete;
    }
    if (field === "tb-min-bonus" || field === "tb-candidates-trigger") {
      this.expanded.add("candidates");
      this.requestUpdate();
      await this.updateComplete;
    }
    if (field === "tb-luck-samples") {
      this.expanded.add(this.tab === "pt" ? "farm-advanced" : `sampling-${this.tab}-${this.buildMode}`);
      this.requestUpdate();
      await this.updateComplete;
    }
    if (field === "tb-reward-plan" && !this.classicLayout) {
      this.expanded.add("farm-reward-options");
      this.requestUpdate();
      await this.updateComplete;
    }
    if (field === "tb-manual-cards") {
      this.expanded.add("manual-pickups");
      this.requestUpdate();
      await this.updateComplete;
    }
    if (this.querySelector(`#${field}`)?.closest(".tb-results-column, .tb-condition-summary")) {
      if (this.conditionsOpen) this.closeConditions();
      await this.updateComplete;
    } else await this.ensureConditionsVisible();
    const target = this.querySelector<HTMLElement>(`#${field}`);
    for (let parent = target?.parentElement; parent && parent !== this; parent = parent.parentElement)
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    target?.scrollIntoView({ block: "center" });
    if (field === "tb-mission-members") {
      target
        ?.querySelector<HTMLElement>("[data-tb-role-reset]:not([disabled]), [role=radio]:not([disabled])")
        ?.focus({ preventScroll: true });
      return;
    }
    const control = target?.matches("md-outlined-text-field, md-outlined-select, input, button")
      ? target
      : target?.querySelector<HTMLElement>(".tb-songs__add, input, md-outlined-text-field, md-outlined-select, button");
    (control ?? target)?.focus({ preventScroll: true });
  }
  private revealFocusedControl(event: FocusEvent) {
    const target = event.target as HTMLElement;
    if (!(event.composedPath()[0] as HTMLElement).matches(":focus-visible")) return;
    if (target.closest("dialog") || !target.closest(".tb-config, .sc, .tb-results-column")) return;
    const main = this.closest<HTMLElement>("#main-content");
    if (!main) return;
    const config = target.closest<HTMLElement>(".tb-config-body");
    const scroller = config && getComputedStyle(config).overflowY === "auto" ? config : main;
    const bounds = scroller.getBoundingClientRect(),
      page = main.getBoundingClientRect();
    const header = this.querySelector(".tb-header")!.getBoundingClientRect();
    const field = target.getBoundingClientRect();
    const run = config?.parentElement?.querySelector(".tb-operation");
    const footer = run && !run.contains(target) ? run.getBoundingClientRect() : null;
    const top = Math.max(bounds.top, page.top, header.bottom);
    const bottom = Math.min(bounds.bottom, page.bottom, footer?.top ?? Infinity);
    if (field.height > bottom - top) return;
    if (field.top < top) scroller.scrollTop += field.top - top;
    else if (field.bottom > bottom) scroller.scrollTop += field.bottom - bottom;
  }
  private gekisoGoal(s: BuildSettings): Extract<Goal, { kind: "gekiso" }> {
    return {
      kind: "gekiso",
      songs: s.songs,
      criterion: s.criterion,
      accuracy: {
        great: s.playMode === "ap" ? 0 : s.great / 100,
        just: s.just / 100,
        missEvery: s.playMode === "ap" ? 0 : s.missEvery || 0,
      },
      rank: s.gekisoPlacementMode === "opponents" ? 1 : s.gekisoRanks[0],
      ...(s.gekisoPlacementMode === "rank" ? { ranks: [...s.gekisoRanks] as [number, number, number] } : {}),
      minComboBonus: s.minComboBonus,
      ...justWindowGoal(s),
      ...(s.gekisoPlacementMode === "opponents" ? { opponents: parseOpponents(s.gekisoOpponents).ranges } : {}),
      seeds: resolveLuckSamples(s),
    };
  }
  goal(s = this.searchSettings): Goal | null {
    const play = {
      frameRate: s.frameRate,
      ...(s.playMode === "ap"
        ? { great: 0, good: 0, bad: 0, miss: 0 }
        : { great: s.great / 100, good: s.good / 100, bad: 0, miss: s.miss / 100, missEvery: s.missEvery || 0 }),
    };
    const challengeId = s.challengeRules && s.eventId !== null ? s.eventId : null;
    if ((s.goal === "score" || s.goal === "power") && s.challengeRules && challengeId === null) return null;
    switch (s.goal) {
      case "power":
        if (s.powerSong && !s.songs.length) return null;
        return { kind: "power", song: s.powerSong ? (s.songs[0] ?? null) : null, challengeEventId: challengeId };
      case "score":
        if (!s.songs.length) return null;
        const target =
          s.scoreTarget === "at-least" && s.targetRank !== null
            ? { kind: "at-least" as const, rank: s.targetRank }
            : s.scoreTarget !== "none" && s.targetScore && s.targetScore > 0
              ? { kind: s.scoreTarget, score: s.targetScore }
              : undefined;
        if (s.scoreTarget !== "none" && !target) return null;
        return {
          kind: "score",
          songs: s.songs,
          criterion: s.criterion,
          play: {
            ...play,
            ...(s.criterion === "max" && s.scoreTarget === "none" && s.scoreTiming !== "nominal"
              ? { cumulativeTiming: s.scoreTiming }
              : {}),
          },
          challengeEventId: challengeId,
          ...(target ? { target } : {}),
        };
      case "gekiso":
        return s.songs.length ? { ...this.gekisoGoal(s), ...(s.arena ? { arena: s.arena } : {}) } : null;
      case "event": {
        if (s.eventId === null) return null;
        if (s.route !== "skip" && !s.songs.length) return null;
        const record = s.farming.skipRecord;
        const recordedSkip = this.tab === "pt" && s.route === "skip";
        const skipRank = recordedSkip && isPlayerScoreRank(record.rank) ? record.rank : undefined;
        if (recordedSkip && (!s.songs.length || skipRank === undefined)) return null;
        const challenge = farmingChallenge(s);
        const consumption = challenge ? s.challengePoints : s.boosts;
        const songs = s.route === "skip" && !recordedSkip ? [] : s.songs;
        if (recordedSkip && challenge && consumption <= 10) return null;
        if (
          !s.rewardPlan &&
          s.weighted &&
          !(s.weightPoints > 0 || s.weightItems > 0 || (s.route === "live" && s.weightCp > 0))
        )
          return null;
        if (s.rewardPlan || s.weighted) {
          const plan = effectiveRewardPlan(s.rewardPlan ?? legacyRewardPlan(s), !this.farmingEarnsCp(s));
          const compiled = compileRewardPlan(
            plan,
            { songs: s.planChallengeSongs, consumption: s.challengePoints },
            s.route === "skip",
          );
          if (!compiled) return null;
          const trial = farmingTrial(s) ? this.trialPayoutAvailable(s.eventId, consumption) : null;
          if (recordedSkip && farmingTrial(s) && (!trial || (skipRank ?? 0) < (trial.minimumRank ?? 0))) return null;
          return {
            kind: "event",
            rewardPlan: compiled,
            ...(trial && (trial.minimumRank === undefined || (skipRank ?? compiled.minimumRank ?? 0) >= trial.minimumRank)
              ? { trialSettlement: true as const } : {}),
            measure: compiled.maximizeBonus ? plan.bonus! : plan.primary,
            ...(s.ptMode === "gekiso" && s.route === "live"
              ? {
                  rewardRoom:
                    s.rewardRoomMode === "solo"
                      ? { mode: "solo" as const }
                      : {
                          mode: "battle" as const,
                          players: s.rewardPlayers,
                          ...(s.rewardOtherScore === null ? {} : { otherAverageScore: s.rewardOtherScore }),
                        },
                }
              : {}),
            ranking: s.ptMode === "gekiso" && s.route === "live" ? "pt-only" : "primary",
            route: s.route,
            eventId: s.eventId,
            songs,
            consumption,
            ...(skipRank === undefined ? {} : { skipRank }),
            play,
            ...(s.ptMode === "gekiso" && s.route === "live"
              ? {
                  gekiso: {
                    just: s.ptJust / 100,
                    luckSamples: resolveLuckSamples(s, "rewards"),
                    rank: 1 as const,
                    minComboBonus: s.minComboBonus,
                    ...justWindowGoal(s),
                  },
                }
              : {}),
          };
        }
        return {
          kind: "event",
          ...(s.ptMode === "gekiso" && s.route === "live"
            ? {
                rewardRoom:
                  s.rewardRoomMode === "solo"
                    ? { mode: "solo" as const }
                    : {
                        mode: "battle" as const,
                        players: s.rewardPlayers,
                        ...(s.rewardOtherScore === null ? {} : { otherAverageScore: s.rewardOtherScore }),
                      },
              }
            : {}),
          measure: recordedSkip && challenge && s.measure === "challenge-points" ? "points" : s.weighted
            ? s.weightPoints > 0
              ? "points"
              : s.weightItems > 0
                ? "items"
                : "challenge-points"
            : s.measure,
          ...(s.weighted
            ? {
                weights: {
                  points: s.weightPoints,
                  items: s.weightItems,
                  challengePoints: s.route === "live" ? s.weightCp : 0,
                },
              }
            : {}),
          ...(s.ptMode === "gekiso" && s.route === "live"
            ? {
                gekiso: {
                  just: s.ptJust / 100,
                  luckSamples: resolveLuckSamples(s, "rewards"),
                  rank: 1 as const,
                  minComboBonus: s.minComboBonus,
                  ...justWindowGoal(s),
                },
              }
            : {}),
          ranking: s.ptMode === "gekiso" && s.route === "live" ? "pt-only" : s.fullRanking ? undefined : "primary",
          route: s.route,
          eventId: s.eventId,
          songs,
          consumption,
          ...(skipRank === undefined ? {} : { skipRank }),
          play,
        };
      }
      case "potential":
        return { kind: "potential", windowSeconds: s.window };
      case "plan": {
        const mode = this.resourcePlanMode(s.eventId);
        const trial = s.planIncludeTrial ? this.trialSettlementScope(s.eventId) : null;
        const chart = trial && s.planTrialChart?.eventId === s.eventId ? s.planTrialChart.chart : undefined;
        const track = chart && this.trialFarmingTracks(s.eventId).find(track => track.liveMusicId === chart.songId);
        const boostCost = trial && s.planTrialBoostsPerLive;
        if (!mode || s.eventId === null || !s.songs.length ||
            (mode.kind === "challenge" && !s.planChallengeSongs.length) ||
            (mode.kind === "normal" && (!Number.isSafeInteger(s.planBudget) || s.planBudget < 0)) ||
            (trial && (!chart || !track || !boostCost || !liveBoostRow(trial.boosts, boostCost) ||
              !this.catalog!.difficultyRows(chart.songId).some(row => Number(row.difficulty) === chart.difficulty)))) return null;
        return {
          kind: "plan",
          eventId: s.eventId,
          normalSongs: s.songs,
          challengeSongs: s.planChallengeSongs,
          boostsPerLive: s.planBoostsPerLive,
          boostBudget: s.planBudget,
          startingChallengePoints: s.planStartingCp,
          challengePointsPerLive: s.challengePoints,
          ...(mode.kind === "normal" ? { boostPlan: {
            measure: s.planMeasure, itemsKnown: mode.itemsKnown,
            ...(trial && chart && track && boostCost ? { trial: {
              song: chart, musicType: track.musicType, boostCost, minimumRank: trial.minimumRank,
            } } : {}),
          } } : {}),
          play,
        };
      }
    }
  }
  get canRecommendCharts(): boolean {
    const s = this.searchSettings;
    if (this.tab === "arena" || this.tab === "live") {
      return s.goal === "gekiso" && s.arena?.objective !== "sections";
    }
    return this.tab === "build" && this.buildMode === "automatic" && s.goal === "score"
      && s.aggregation !== "mean" && s.criterion === "mean" && s.scoreTarget === "none" && !s.challengeRules;
  }
  chartRecommendationRequest(songs: SongRef[]): EngineRequest | null {
    if (!this.canRecommendCharts) return null;
    const settings = this.compatibleSettings({ ...this.searchSettings, songs });
    return this.request(this.goal(settings), settings);
  }
  constraintsFor(goal: Goal, s: BuildSettings, view: BoxView): EngineRequest["constraints"] {
    const theoretical = s.scope === "theoretical";
    const locked = (kind: "m" | "s") => [
      ...new Set([
        ...(theoretical || this.fixedSearchTeam
          ? []
          : [...(kind === "m" ? view.members : view.snaps).values()]
              .filter((row) => row.lock && row.use)
              .map((row) => `${kind}${row.cardId}`)),
        ...(kind === "m" ? s.required.members : s.required.snaps).map((id) => `${kind}${id}`),
      ]),
    ];
    return {
      requiredMembers: locked("m"),
      excludedMembers: theoretical ? s.theoreticalExcluded.members.map((id) => `m${id}`) : [],
      requiredSnaps: locked("s"),
      excludedSnaps: theoretical ? s.theoreticalExcluded.snaps.map((id) => `s${id}`) : [],
      leader: s.leader !== null ? `m${s.leader}` : null,
      bindings: s.bindings.map(([member, snap]) => [`m${member}`, snap === null ? null : `s${snap}`]),
      noSnaps: s.noSnaps,
      ...((goal.kind === "gekiso" || (goal.kind === "event" && !!goal.gekiso)) && hasSkillRoleLimits(s.skillRoles)
        ? {
            skillRoles: structuredClone(s.skillRoles),
            skillRoleMissions: ["Combo", "Luck", "JustCount"].flatMap((type, index) =>
              this.hasMission(type, s.songs) ? [index + 1] : [],
            ),
          }
        : {}),
      minBonusPercent: goal.kind === "event" || goal.kind === "plan" ? s.minBonus : null,
      ...(goal.kind === "gekiso" &&
      (this.tab !== "build" || this.buildMode !== "manual") &&
      s.minMissionMembers.some(Boolean)
        ? { minMissionMembers: [...s.minMissionMembers] as [number, number, number] }
        : {}),
    };
  }
  request(goal = this.goal(), s = this.searchSettings): EngineRequest | null {
    if (!goal || !this.view || (this.tab === "pt" && s.rewardMode === "event" && !s.rewardPlan && s.ptCycle))
      return null;
    const cards = this.engineCards();
    if (goal.kind === "event" && s.manualEventEnabled) {
      const resolved = resolveManualEvent(this.master!, s.manualEvent);
      if (!resolved.effects || goal.route === "challenge" || s.ptCycle) return null;
      goal = { ...goal, eventId: s.manualEvent.templateId!, eventEffects: resolved.effects };
    }
    const theoretical = s.scope === "theoretical";
    const player = this.playerInput(s);
    return singleSongRequest({
      songRules: this.songRules(goal),
      ...(s.aggregation === "mean" &&
      this.tab !== "arena" &&
      (goal.kind === "score" || goal.kind === "gekiso" || (goal.kind === "event" && goal.route !== "skip"))
        ? { aggregation: "mean" as const }
        : {}),
      members: cards.members,
      snaps: cards.snaps,
      player:
        this.tab === "pt" &&
        s.rewardMode !== "plan" &&
        (!farmingConditions(s.farming).includeMemory || s.rewardMode === "recommendation")
          ? {
              ...player,
              characterMemory: Object.fromEntries([...(this.master?.characters.keys() ?? [])].map((id) => [id, 0])),
              musicMemory: Object.fromEntries([...(this.master?.songs.keys() ?? [])].map((id) => [id, 0])),
            }
          : player,
      unknownPolicy: theoretical ? "max" : s.unknownPolicy,
      goal,
      constraints: this.constraintsFor(goal, s, this.view),
      k: s.k,
      timeLimitMs: s.timeLimit ? s.timeLimit * 1000 : null,
    });
  }
  private activeSearch: { current: () => boolean; stop: () => void } | null = null;
  private stopChangedSearch() {
    if (this.activeSearch && !this.activeSearch.current()) this.activeSearch.stop();
  }
  get resumable() {
    return !!this.results && !!this.resultInputs && !this.stale && !completeResponse(this.results);
  }
  get searchBudgetSeconds() {
    return this.resultSettings ? this.resultSettings.timeLimit : this.searchSettings.timeLimit;
  }
  calculationContext() {
    const request = this.request();
    if (request) request.timeLimitMs = null;
    return JSON.stringify([
      ENGINE_MODEL_VERSION,
      this.snapshot?.owner,
      this.loadedServer,
      this.data?.identity,
      this.data?.crossServer?.identities,
      request,
    ]);
  }
  async run(mode: boolean | "extend" = false) {
    if (!await this.ensureCurrentRelease()) return;
    if (this.tab === "pt" && this.settings.rewardMode === "recommendation") {
      await this.pt.start(false);
      return;
    }
    this.submitted = true;
    const issues = this.inputIssues();
    if (issues.length) {
      this.requestUpdate();
      await this.updateComplete;
      this.focusInput(issues[0]!.field);
      return;
    }
    if (this.tab === "pt" && this.settings.rewardMode !== "plan") {
      this.pt.sync();
      if (this.pt.issues.length) {
        this.pt.showIssues = true;
        this.requestUpdate();
        await this.updateComplete;
        await this.pt.focusIssue(this.pt.issues[0]!);
        return;
      }
    }
    if (this.tab === "challenge" && this.challenge.total.selected) {
      await this.challenge.total.run(mode);
      return;
    }
    const started = clock();
    const draft = this.request(), engine = this.engine;
    if (!draft || !engine || this.running) return;
    const task = this.acquireTask("build");
    if (!task) return;
    const contextKey = this.calculationContext();
    const slot = this.taskResult;
    const continuing = this.resumable;
    const settings = structuredClone(continuing ? slot.settings! : { ...this.searchSettings, unknownPolicy: draft.unknownPolicy });
    if (mode === false) settings.timeLimit = this.searchSettings.timeLimit;
    const inputs = structuredClone(continuing ? slot.inputs! : draft);
    inputs.timeLimitMs = mode === true || settings.timeLimit === null ? null : settings.timeLimit * 1000;
    const request = { ...inputs, contextKey, deadline: inputs.timeLimitMs === null ? Infinity : started + inputs.timeLimitMs };
    if (continuing) {
      request.seeds = slot.results!.results.flatMap(result => result.hits);
      if (request.goal.kind !== "plan" || request.goal.boostPlan) request.completed = slot.results!.results.filter(result => result.proven);
      slot.results = { ...slot.results!, stopReason: undefined, error: undefined };
    } else {
      slot.session = crypto.randomUUID();
      slot.results = emptyResponse(inputs);
    }
    slot.inputs = inputs;
    slot.settings = settings;
    slot.context = contextKey;
    const current = (): boolean => this.activeSearch?.current === current && this.ownsTask(task) && this.engine === engine && this.taskResult === slot &&
      settings.scope === this.searchSettings.scope && contextKey === this.calculationContext();
    const finish = () => {
      if (!this.ownsTask(task)) return;
      this.activeSearch = null;
      this.progress = null;
      this.releaseTask(task);
    };
    let stopping = false;
    this.activeSearch = { current, stop: () => {
      stopping = true;
      // The client publishes its buffered cancellation checkpoint synchronously.
      engine.cancel();
      if (slot.results && !completeResponse(slot.results)) slot.results = { ...slot.results, stopReason: "cancelled" };
      finish();
    } };
    this.calculationSubmitted();
    this.error = "";
    this.progress = { done: 0, total: 1, started: performance.now() };
    this.expanded = new Set();
    this.requestUpdate();
    const accept = (response: EngineResponse) => {
      if (!current() || (stopping && response.stopReason !== "cancelled")) return;
      if (response.stopReason === "error")
        this.error = this.t("searchFailed", "The search failed: {reason}", {
          reason: this.errorReason(response.error ?? "engine-error"),
        });
      slot.results = response;
      if (settings.goal === "event" && this.tab === "pt") this.farmResultMode = "event";
      if (
        slot.tab !== "overall" &&
        !response.results.some(
          (result) => result.song && `${result.song.songId}:${result.song.difficulty}` === slot.tab,
        )
      )
        slot.tab = "overall";
      this.requestUpdate();
    };
    const loading = beginLoading(this.t("searching", "Searching teams"));
    try {
      accept(
        await engine.run(
          request,
          (done, total, proof) => {
            if (stopping || !current()) return;
            this.progress = { ...this.progress!, done, total, proof };
            this.requestUpdate();
          },
          (snapshot) => {
            if (snapshot.contextKey === contextKey) accept(snapshot.response);
          },
        ),
      );
      if (current() && this.tab === "pt" && settings.goal === "event") await this.pt.rememberResult();
    } catch (error) {
      if (
        current() &&
        !(error instanceof DOMException && error.name === "AbortError")
      ) {
        if (slot.results) slot.results = { ...slot.results, stopReason: "error" };
        this.error = this.t("searchFailed", "The search failed: {reason}", {
          reason: this.errorReason(error),
        });
      }
    } finally {
      loading.finish();
      finish();
    }
  }

  setGrowthMode(mode: TeamGrowthPriorityMode) {
    if (this.taskKind === "growth") return;
    this.growthMode = mode;
    this.requestUpdate();
  }

  async recommendGrowth(hit: EngineHit) {
    if (!this.engine || this.running || this.stale) return;
    const task = this.acquireTask("growth");
    if (!task) return;
    const context = this.calculationContext();
    const mode = this.growthMode;
    this.growth = { context, hit, mode, done: 0, total: 0, result: null };
    this.requestUpdate();
    try {
      const result = await this.teamGrowth.priorities(hit, mode, (done, total) => {
        if (!this.ownsTask(task) || this.growth?.context !== context) return;
        this.growth = { ...this.growth, done, total };
        this.requestUpdate();
      });
      if (this.ownsTask(task) && this.growth?.context === context) this.growth = { ...this.growth, result };
    } catch (error) {
      if (this.ownsTask(task) && this.growth?.context === context) this.growth = null;
      if (this.ownsTask(task) && !(error instanceof DOMException && error.name === "AbortError"))
        this.error = this.t("searchFailed", "The search failed: {reason}", {
          reason: this.errorReason(error),
        });
    }
    this.releaseTask(task);
    this.requestUpdate();
  }

  cancel() {
    if (this.activeSearch) { this.activeSearch.stop(); return; }
    if (this.taskKind === "skip-record-plan") { this.pt.skipRecordPlan.stop(); return; }
    if (this.taskKind === "challenge-total") { this.challenge.total.stop(); return; }
    if (this.taskKind === "parking") { stopParking(this); return; }
    if (this.taskKind === "team-growth") {
      this.teamGrowth.stop();
      return;
    }
    if (this.songComparison.running) {
      this.songComparison.stop();
      return;
    }
    if (this.pt.running) this.pt.stop();
    else this.engine?.cancel();
  }
  get stale() {
    return (
      !!this.results &&
      ((this.tab === "pt" && this.settings.rewardMode === "recommendation") ||
        this.resultSettings?.scope !== this.searchSettings.scope ||
        this.resultsFor !== this.calculationContext())
    );
  }

  private renderTabs(): TemplateResult {
    const section = sectionFor[this.tab];
    const groups = [
      ["build", this.t("nav.free", "Free LIVE"), icon("groups", 20)],
      ["arena", this.t("arena.tab", "GEKISO Arena"), icon("swords", 20)],
      ["live", this.t("nav.gekiso", "GEKISO LIVE"), icon("music_note", 20)],
      ["challenge", this.t("nav.event", "Event"), icon("emoji_events", 20)],
      ["box", this.t("nav.profile", "My profile"), icon("style", 20)],
    ] as const;
    const row = (items: readonly (readonly [Tab, string, TemplateResult?, number?])[], current: Tab, title: string,
      destination = (id: Tab) => id, main = false) => {
      const choose = (id: Tab, focusPanel = false) => this.setTab(destination(id), { focusPanel });
      const tabs = html`
        <nav class=${`tabs tb-tabs ${main ? "tb-sections" : "tabs--secondary"}`} role="tablist" aria-label=${title}
          @keydown=${rovingKeydown(items.map(([id]) => id), current, (id) => choose(id), { preventScroll: true })}>
          ${items.map(([id, name, glyph, count]) => html`<button class="tab" type="button" role="tab"
            data-tb-tab=${id} aria-selected=${String(current === id)} tabindex=${current === id ? "0" : "-1"}
            aria-controls="tb-panel" @click=${() => choose(id, true)}>
            ${glyph ?? nothing}<span>${name}</span>
            ${count ? html`<span class="tab__count">${count}</span>` : nothing}<span class="tab__indicator"></span>
          </button>`)}
        </nav>`;
      return main ? tabs : scrollableTabBar(this.locale, tabs);
    };
    const eventTabs = () => row([["challenge", this.challenge.label(this.settings.eventId)],
      ["pt", this.t("nav.rewards", "Farming recommendations")]], this.tab, this.t("nav.event", "Event"));
    const origin = section === "box" ? this.profileReturn : undefined;
    const returnToTask = origin ? this.renderProfileReturn(origin) : nothing;
    if (this.classicLayout) {
      const current = this.tab === "live" ? "build" : this.tab === "challenge" ? "pt" : this.tab;
      const classic = [
        ["build", this.t("tabBuild", "Build"), icon("groups", 20)],
        ["arena", this.t("arena.tab", "GEKISO Arena"), icon("swords", 20)],
        ["song-comparison", this.t("sc.tab", "GEKISO songs"), icon("music_note", 20)],
        ["pt", this.t("pt.tab", "Event rewards"), icon("emoji_events", 20)],
        ["box", this.t("tabBox", "My cards"), icon("style", 20), this.view!.members.size + this.view!.snaps.size],
        ["account", this.t("tabAccount", "Account bonuses"), icon("trending_up", 20)],
        ["teams", this.t("tabTeams", "Teams"), icon("bookmarks", 20), this.view!.teams.length],
      ] as const;
      return html`${row(classic, current, this.t("title", "Team builder"),
        id => id === current ? this.tab : id === "build" ? this.classicBuildTab : id)}
        ${current === "pt" ? eventTabs() : nothing}${returnToTask}`;
    }
    return html`
      <div class="tb-nav">
        ${row(groups, section, this.t("title", "Team builder"), id => this.sectionTabs.get(id) ?? id, true)}
        ${this.renderSubnav(section)}
      </div>
      ${returnToTask}
    `;
  }

  private renderProfileReturn(origin: Tab) {
    const names: Partial<Record<Tab, string>> = {
      build: this.buildMode === "manual" ? this.t("manualTeam", "Build a team by hand") : this.t("nav.free", "Free LIVE"),
      arena: this.t("arena.tab", "GEKISO Arena"),
      live: this.t("nav.findShort", "Team recommendations"),
      "song-comparison": this.t("nav.pickSong", "Song comparison"),
      room: this.t("nav.coOp", "Co-op rooms"),
      challenge: this.challenge.label(this.buildDrafts.challenge.eventId),
      pt: this.t("nav.rewards", "Farming recommendations"),
    };
    const chart = (origin === "arena" ? this.arena.settings.songs
      : origin === "song-comparison" ? this.songComparison.settings.songs
      : origin === "room" ? []
      : this.buildDrafts[origin === "live" || origin === "challenge" || origin === "pt" ? origin : "free"].songs)[0];
    const catalog = this.catalog!;
    const song = chart && catalog.songTitleContent(chart.songId);
    return html`<button type="button" class="button button--text tb-task-return"
      @click=${() => this.setTab(origin)}>${icon("arrow_back", 20)}<span>
        ${this.t("nav.resumeTask", "Back to {task}", { task: names[origin] ?? "" })}
        ${song && chart ? html`<small>${song}${separator()}${catalog.difficultyLabel(chart.songId, chart.difficulty)}</small>` : nothing}
      </span></button>`;
  }
  /** The related workspaces within each main section. */
  private renderSubnav(section: Tab) {
    const pages: Partial<Record<Tab, readonly (readonly [Tab, string])[]>> = {
      live: [["live", this.t("nav.findShort", "Team recommendations")], ["song-comparison", this.t("nav.pickSong", "Song comparison")],
        ["room", this.t("nav.coOp", "Co-op rooms")]],
      challenge: [["challenge", this.challenge.label(this.settings.eventId)], ["pt", this.t("nav.rewards", "Farming recommendations")]],
      box: [["box", this.t("tabBox", "My cards")], ["account", this.t("tabAccount", "Account bonuses")], ["teams", this.t("nav.teams", "Saved teams")]],
    };
    const options = pages[section];
    if (!options) return nothing;
    return html`<div class="tb-subnav">${segmented({
      label: this.t("title", "Team builder"),
      value: this.tab,
      grow: false,
      options: options.map(([value, label]) => ({ value, label })),
      onSelect: (tab) => this.setTab(tab as Tab),
    })}</div>`;
  }
  /** Register the team builder actions and card search with the shared app bar. */
  private syncAppBar() {
    setGameToolAccountAction(
      {
        tool: "team",
        locale: this.locale,
        account: this.gameAccount,
        onSelect: (account) => {
          const url = navigationDocumentUrl();
          if (this.server !== account.server) {
            for (const key of ["event", "challenge", "song", "difficulty", "region", "returnEvent", "returnChallenge", "league"]) url.searchParams.delete(key);
            this.requestedArenaLeague = 0;
            this.challenge.readRoute(url.searchParams);
          }
          url.searchParams.set("server", account.server);
          url.searchParams.set("gameAccount", account.id);
          history.replaceState(history.state, "", url);
          void this.load(account.server, account);
        },
      },
      this,
    );
    clearAppBarActions(this, "team-builder-planner");
    if (this.tab === "box")
      setAppBarActions(
        this,
        "team-builder-quick-entry",
        html`
          ${this.boxQuickEntry && this.profileReturn ? nothing : html`<button
            class="button button--tonal"
            type="button"
            aria-pressed=${this.boxQuickEntry}
            ?data-app-bar-keep=${this.boxQuickEntry || !this.compactConditions}
            @click=${() => {
          this.boxQuickEntry = !this.boxQuickEntry;
          this.editing = null;
          this.requestUpdate();
        }}
          >
            ${this.boxQuickEntry ? this.t("finishQuickEntry", "Finish adding") : this.t("quickEntry", "Quick add")}
          </button>`}
          ${this.compactConditions ? nothing : renderTemporaryActions(this)}
        `,
      );
    else clearAppBarActions(this, "team-builder-quick-entry");

    const snapshot = this.snapshot;
    const status = snapshot?.status ?? "local";
    const signedOut = !snapshot?.owner || status === "signed-out";
    const map: Record<string, { icon: string; label: string }> = {
      local: { icon: "save", label: this.t("syncLocal", "Saved on this device / sign in to sync") },
      syncing: { icon: "sync", label: this.t("syncing", "Syncing…") },
      pending: { icon: "schedule", label: this.t("syncPending", "Saving…") },
      synced: { icon: "cloud_done", label: this.t("synced", "Synced") },
      offline: { icon: "cloud_off", label: this.t("syncOffline", "Offline / changes are kept and sent later") },
      "signed-out": { icon: "no_accounts", label: this.t("syncSignedOut", "Sign in again to sync") },
      error: { icon: "error", label: this.t("syncError", "Sync paused") },
    };
    const { icon: name, label } = map[status] ?? map.local!;
    setAppBarActions(
      this,
      SYNC_OWNER,
      html`
        <button class="button button--text" type="button" data-tb-layout-switch @click=${() => {
          if (this.liveFixedTeam && this.running) this.cancel();
          if (this.liveTeamEdit) this.slotPicker = null;
          this.liveTeamPickerOpen = false;
          this.classicLayout = !this.classicLayout;
          try {
            localStorage.setItem(LAYOUT_KEY, this.classicLayout ? "classic" : "modern");
          } catch { /* The switch still applies to this visit. */ }
          this.requestUpdate();
        }}>${this.classicLayout ? this.t("nav.switchModern", "Switch to new layout") : this.t("nav.switchClassic", "Switch to classic layout")}</button>
        ${iconButton({
          icon: "restart_alt",
          label: this.t("resetOptions", "Restore default settings"),
          disabled: !this.view,
          onClick: () => {
            this.confirmReset = true;
            this.requestUpdate();
          },
        })}
        <span class=${`tb-sync tb-sync--${status}`} ?data-app-bar-keep=${this.tab !== "box" || !signedOut}>
          ${
            signedOut
              ? html`
                  <a
                    class="button button--tonal"
                    href=${returnLink(`/${this.locale}/account/`, `/${this.locale}/team-builder/`)}
                    title=${label}
                    aria-label=${this.t("syncSignIn", "Sign in to sync")}
                  >
                    ${icon("cloud_sync", 20)}
                    <span class="tb-sync__label">${this.t("syncSignIn", "Sign in to sync")}</span>
                  </a>
                `
              : html`
                  <button
                    class="button button--text"
                    type="button"
                    title=${label}
                    aria-label=${label}
                    @click=${() => void this.store?.refresh()}
                  >
                    ${icon(name, 20)}
                    <span class="tb-sync__label">
                      ${status === "offline" ? this.t("syncOfflineShort", "Offline") : label}
                    </span>
                  </button>
                `
          }
        </span>
      `,
    );
    if (this.tab === "box" && this.data && !this.releaseSearch)
      this.releaseSearch = setAppBarSearch(this, SEARCH_OWNER, {
        value: this.filters.query,
        label: this.common("common.actions.search", "Search"),
        onInput: (query) => {
          this.filters = { ...this.filters, query };
          this.requestUpdate();
        },
      });
    else if (this.tab !== "box" && this.releaseSearch) {
      this.releaseSearch();
      this.releaseSearch = undefined;
    }
  }
  renderStaticChrome() {
    this.syncAppBar();
  }
  render(): TemplateResult {
    if (!this.data || !this.catalog || !this.view) {
      return html`
        <div class="team-builder tb">
          ${
            this.loadError
              ? html`
                  <div class="state state--error">
                    <p class="state__title">${this.loadError}</p>
                    <div class="state__actions">
                      <button class="button button--tonal" type="button" @click=${() => void this.load(this.server)}>
                        ${this.common("common.actions.retry", "Retry")}
                      </button>
                    </div>
                  </div>
                `
              : html`
                  <div class="state"><p class="state__title">${this.t("loadingData", "Loading card data")}</p></div>
                `
          }
        </div>
      `;
    }
    if (this.pt.correcting && this.tab !== "pt") this.pt.sync();
    if (this.tab === "song-comparison" || this.songComparison.running) this.songComparison.sync();
    this.analysis.sync();
    this.teamGrowth.sync();
    this.arena.sync();
    this.comparison.sync(this);
    const buildPanel = () => (this.buildMode === "manual" ? renderManualTeamTab(this) : renderBuildTab(this));
    const panel =
      this.tab === "room" ? html`<gekiso-online-room
        .eventDraft=${this.eventRoomDraft}
        .builder=${this}
        .box=${this.persistentBoxView && this.withParticipation(this.persistentBoxView, "room")}
        .route=${navigationDocumentUrl().searchParams.get("room") ?? ""}
        .server=${this.server}
        .locale=${this.locale}
      ></gekiso-online-room>`
      : this.tab === "challenge" ? renderChallengeTab(this)
      : this.tab === "live" ? this.liveTeamEdit ? renderManualTeamTab(this) : renderBuildTab(this)
      : this.tab === "pt"
        ? renderPtTab(this)
        : this.tab === "build"
          ? buildPanel()
          : this.tab === "box"
            ? renderBoxTab(this)
            : this.tab === "account"
              ? renderAccountTab(this)
              : this.tab === "arena"
                ? renderArenaTab(this)
                : this.tab === "song-comparison"
                  ? renderSongComparisonTab(this)
                  : renderTeamsTab(this);
    return html`
      <div class=${`team-builder tb${this.classicLayout ? " tb--classic" : ""}${this.tab === "box" && this.boxQuickEntry ? " tb--quick-entry" : ""}`}>
        <header class="tb-header">${this.renderTabs()}</header>
        <section
          id="tb-panel"
          class="tb-tabpanel"
          role="tabpanel"
          aria-label=${this.t("title", "Team builder")}
          tabindex="-1"
          @focusin=${this.revealFocusedControl}
        >
          ${panel}
        </section>
        ${renderSkillRoleEditor(this)} ${this.analysis.render()} ${this.comparison.dialog(this)}
        ${this.teamGrowth.render()} ${renderCardPicker(this)} ${renderCardEditor(this)}
        ${this.songPicker ? renderSongPicker(this) : nothing} ${this.renderRosterEntry()} ${this.renderResetOptions()} ${this.imports.render()}
        ${renderLiveTeamPicker(this)} ${renderGekisoHelp(this)} ${renderPlanner(this)} ${this.renderSnackbar()}
      </div>
    `;
  }
}
if (!customElements.get("team-builder")) customElements.define("team-builder", TeamBuilder);
