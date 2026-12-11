/** Box file / list import, screenshot recognition and JSON export, bridged to the synced box. */
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import "@material/web/textfield/outlined-text-field.js";
import { html, nothing, type TemplateResult } from "lit";
import { clientText } from "../../i18n/client";
import { beginLoading, type LoadingReporter } from "../../lib/loading-progress";
import { downloadBlob } from "../../lib/canvas-capture";
import type { InventoryV2 } from "../../lib/team-builder/inventory";
import { practiceRanges } from "../../lib/team-builder/inventory";
import { parseBoxLocally } from "../../lib/team-builder/box-import/client";
import { isInventoryListInput, previewInventoryListInput } from "../../lib/team-builder/box-import/list";
import { BoxImportError, type BoxParseResult } from "@haneoka/game-data-exporter";
import { inspectFileImport } from "../../lib/save-workspace/file-import";
import { sendFileImport, takeFileImport } from "../../lib/save-workspace/file-import-transfer";
import { fileImportText, reviewFileImport } from "../shared/file-import-review";
import { previewBoxImport, withTgwRank, type BoxReviewContext } from "../../lib/team-builder/box-import/preview";
import { applyConfirmedBoxImport, type BoxConfirmation } from "../../lib/team-builder/box-import/merge";
import { completeGameToolSaveMerge, gameToolOwner } from "../../lib/game-tool-account-store";
import { buildBoxImportReview } from "../../lib/team-builder/box-review-model";
import { createScreenshotImportSession } from "../../lib/team-builder/screenshot-import-session";
import type { BoxValue } from "../../lib/team-builder/sync/box-doc";
import { inventoryChanges } from "../../lib/team-builder/sync/legacy";
import type { BoxView } from "../../lib/team-builder/sync/box-view";
import { renderBoxImportDialog, type BoxImportDialogState } from "../shared/team-box-import";
import { openGameLogImport, SHOW_LOCAL_GAME_SAVE_IMPORT } from "../shared/game-log-entry";
import { renderScreenshotImportDialog, type ScreenshotImportDialogState } from "../shared/team-screenshot-import";
import { readLocalSource } from "../../lib/team-builder/save-sources/client";
import { icon } from "../ui/icon";
import { selectionPane } from "../ui/selection-pane";
import type { TeamBuilder } from "../team-builder";
import { ANDROID_CHANNELS, readAndroidFiles } from "@haneoka/game-data-exporter";
import { prepareScreenshot, FULL_SCREENSHOT, type ScreenshotCrop } from "../../lib/team-builder/screenshot-image";
import { appImportGuideHref, appSaveImportHref, inApp, type AppBoxImport } from "../../lib/app-bridge";
import { navigationDocumentUrl } from "../../lib/document-url";

import { joinNatural, separator } from "../../lib/natural-text";
/** Message paths for this view's finite control/metadata identifiers. */
const uiLabelPaths: Readonly<Record<string, string>> = {
  bandItems: "navigation.bandItems",
  cancel: "common.actions.cancel",
  clear: "common.actions.clear",
  close: "common.actions.close",
  empty: "common.states.empty",
  support: "navigation.support",
};

/** The legacy document the import tools review against. */
export function viewInventory(host: TeamBuilder, view: BoxView): InventoryV2 {
  const identity = host.data!.identity;
  return {
    schema: "haneoka-team-inventory-v2",
    server: identity.server,
    releaseId: identity.releaseId,
    ...(identity.sourceId ? {} : {}),
    members: [...view.members.values()]
      .filter((row) => host.catalog!.member(row.cardId))
      .map((row) => ({
        instanceId: `m${row.cardId}`,
        cardId: row.cardId,
        level: row.level,
        training: row.awake,
        awakening: row.rank,
        liveSkillLevel: row.skill,
        gekisoSkillLevel: row.gekisoSkill,
        locked: row.lock,
        excluded: !row.use,
      })),
    snapshots: [...view.snaps.values()]
      .filter((row) => host.catalog!.snap(row.cardId))
      .map((row) => ({
        instanceId: `s${row.cardId}`,
        cardId: row.cardId,
        level: row.level,
        awakening: row.rank,
        locked: row.lock,
        excluded: !row.use,
      })),
    bandItems: { ...view.player.bandItems },
    characterRanks: { ...view.player.characterRanks },
    bandRanks: { ...view.bandRanks },
    playerModifiers: {
      characterTotalRank: view.player.characterTotalRank,
      vipRank: view.player.vipRank,
      musicMemoryPoints: { ...view.player.musicMemory },
      characterMemoryPoints: { ...view.player.characterMemory },
    },
  } as InventoryV2;
}

export class ImportController {
  box: BoxImportDialogState | null = null;
  private boxContext: BoxReviewContext | null = null;
  private boxBase: InventoryV2 | null = null;
  private boxText: string | null = null;
  private pendingSave?: { raw: string; account: string; owner: string | null; server: string };
  private boxStore: TeamBuilder["store"] = null;
  private boxOwner: string | null | undefined;
  private boxOwnership = "";
  private loading?: LoadingReporter;
  private generation = 0;
  private sourceStatus = "";
  private parserController: AbortController | null = null;
  private fileController?: AbortController;
  private deviceController: AbortController | null = null;
  private usb: typeof import("@haneoka/game-data-exporter/webusb") | null = null;
  private expanded: Record<string, boolean> = {};
  screenshot: ScreenshotImportDialogState | null = null;
  private session: ReturnType<typeof createScreenshotImportSession> | null = null;
  private screenshotLoadingCleanup: (() => void) | null = null;
  private screenshotBase: InventoryV2 | null = null;
  private screenshotStore: TeamBuilder["store"] = null;
  private screenshotOwner: string | null | undefined;
  private screenshotFrames: ((done: number, total: number) => void) | null = null;
  private imageController: AbortController | null = null;
  private localImages: { blob: Blob; url: string; crop: ScreenshotCrop }[] = [];
  private correcting: { image: number; observation: number; kind: "members" | "snapshots"; query: string } | null =
    null;
  constructor(private readonly host: TeamBuilder) {}
  dispose() {
    this.closeBox();
    this.closeScreenshots();
  }

  private context(): BoxReviewContext | null {
    const data = this.host.data;
    if (!data?.identity.sourceId) return null;
    return {
      ownerId: this.host.snapshot?.owner ?? "local",
      revision: 0,
      server: data.identity.server,
      releaseId: data.identity.releaseId,
      sourceId: data.identity.sourceId,
    };
  }
  private commit(next: unknown, base: InventoryV2, replace = false) {
    const before = new Map(inventoryChanges(base).map((change) => [change.key, JSON.stringify(change.value)]));
    const changes: { key: string; value: BoxValue }[] = inventoryChanges(next).filter(
      (change) => before.get(change.key) !== JSON.stringify(change.value),
    );
    if (replace) {
      const kept = new Set(
        inventoryChanges(next)
          .filter((change) => change.key.endsWith(".own"))
          .map((change) => change.key),
      );
      for (const [key, entry] of Object.entries(this.host.snapshot?.entries ?? {}))
        if (/^[ms]\.[1-9]\d*\.own$/u.test(key) && entry.v === true && !kept.has(key))
          changes.push({ key, value: false });
    }
    if (!this.host.write(changes, true)) throw new BoxImportError("box_review_changed");
    this.host.notice = this.host.t("imported", "Imported {count} changes", { count: changes.length });
  }
  /** The Box a review compares against: the current store, owner and inventory. */
  private captureBase(): boolean {
    const context = this.context();
    if (!context || !this.host.persistentView) return false;
    this.boxContext = context;
    this.boxStore = this.host.store;
    this.boxOwner = this.host.snapshot?.owner;
    this.boxOwnership = JSON.stringify([
      ...this.host.persistentView.members.keys(),
      ...[...this.host.persistentView.snaps.keys()].map((id) => `s${id}`),
    ]);
    this.boxBase = viewInventory(this.host, this.host.persistentView);
    return true;
  }
  /** The Box changed under an open review, as when sign-in sync finishes after a save handoff: review the same text against it. */
  rebase() {
    if (!this.pendingScopeMatches()) { this.closeBox(); return; }
    const text = this.boxText;
    if (!this.box || text === null || !this.host.persistentView) return;
    if (this.host.store === this.boxStore && this.host.snapshot?.owner === this.boxOwner
      && JSON.stringify(viewInventory(this.host, this.host.persistentView)) === JSON.stringify(this.boxBase)) return;
    if (!this.captureBase()) return;
    void this.parse({ text });
  }
  private quickEntry() {
    return {
      label: this.host.t("quickEntry", "Quick add"),
      run: () => {
        this.dispose();
        this.host.openRoster(true);
      },
    };
  }

  openGameLog() {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    this.dispose();
    const host = this.host;
    const account = host.gameAccount?.id;
    const store = host.store;
    const alternatives = [this.quickEntry()];
    if (SHOW_LOCAL_GAME_SAVE_IMPORT) alternatives.unshift({
      label: this.text("screenshots", "Screenshots or screen recording"),
      run: () => this.openScreenshots(),
    });
    openGameLogImport(host.locale, alternatives.map(action => ({
      ...action,
      run: () => {
        if (host.isConnected && host.store === store && host.gameAccount?.id === account) action.run();
      },
    })));
  }

  openBox() {
    this.dispose();
    this.boxText = null;
    const context = this.context();
    if (!context || !this.captureBase()) return;
    this.box = {
      phase: "select",
      ownedKeys: Object.entries(this.host.snapshot?.entries ?? {})
        .filter(([key, entry]) => /^[ms]\.[1-9]\d*\.own$/u.test(key) && entry.v === true)
        .map(([key]) => key),
      candidates: [],
      selectedCandidateId: "",
      preview: null,
      confirmation: {
        cards: [], maps: [],
        ...(this.host.gameAccount?.settings?.mergeSave ? { ownership: "merge" } : {}),
      },
      serverLabel: "",
      progress: null,
      error: null,
      canConfirm: false,
    };
    this.box.server = context.server;
    this.box.usbChannel = ANDROID_CHANNELS.find((channel) => channel.server === context.server)?.packageId;
    const generation = this.generation;
    void import("@haneoka/game-data-exporter/webusb")
      .then((module) => {
        this.usb = module;
        if (generation !== this.generation || !this.box) return;
        this.box = { ...this.box, usbReady: module.usbAvailable() };
        this.host.requestUpdate();
      })
      .catch(() => {});
    this.host.requestUpdate();
  }
  private async android() {
    this.sourceStatus = "";
    if (!this.box?.usbReady || !this.box.usbChannel || !this.usb) return;
    const controller = (this.deviceController = new AbortController());
    const generation = ++this.generation;
    const channel = this.box.usbChannel;
    this.box = { ...this.box, phase: "parsing", error: null };
    this.host.requestUpdate();
    try {
      const files = await readAndroidFiles(this.usb.createUsbReader(), channel, controller.signal);
      if (generation !== this.generation || !this.box) return;
      if (!files) {
        this.box = { ...this.box, phase: "select" };
        return;
      }
      await this.parse({ files });
    } catch (error) {
      if (generation === this.generation && this.box)
        this.box = {
          ...this.box,
          phase: "select",
          error: error instanceof BoxImportError ? error.code : "device_read_failed",
        };
    } finally {
      if (this.deviceController === controller) this.deviceController = null;
      this.host.requestUpdate();
    }
  }
  private pendingScopeMatches() {
    const pending = this.pendingSave;
    return !pending || (pending.owner === gameToolOwner() && pending.owner === this.host.snapshot?.owner
      && pending.account === this.host.gameAccount?.id && pending.server === this.host.data?.identity.server);
  }
  private closeBox() {
    if (this.pendingSave) {
      if (sessionStorage.getItem("haneoka:pending-save-box") === this.pendingSave.raw)
        sessionStorage.removeItem("haneoka:pending-save-box");
      this.pendingSave = undefined;
    }
    this.fileController?.abort();
    ++this.generation;
    this.parserController?.abort();
    this.parserController = null;
    this.deviceController?.abort();
    this.deviceController = null;
    this.loading?.cancel();
    this.box = null;
    this.boxBase = null;
    this.boxStore = null;
    this.host.requestUpdate();
  }
  private async files(files: File[]) {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    this.fileController?.abort();
    const server = this.box?.server;
    if (!files.length || (server !== "jp" && server !== "intl")) return;
    if (isInventoryListInput({ files })) {
      await this.parse({ files });
      return;
    }

    const controller = this.fileController = new AbortController();
    const signal = controller.signal;
    const { host } = this;
    const store = host.store;
    const account = host.gameAccount;
    const owner = host.snapshot?.owner;
    const current = () => !signal.aborted && !!this.box && host.store === store
      && host.gameAccount?.id === account?.id && host.snapshot?.owner === owner;
    const loading = beginLoading(this.text("parsing", "Reading Box locally"), { signal, scope: "owner" });
    try {
      const value = await inspectFileImport(files, server, signal).catch(() => null);
      loading.finish();
      if (!current()) return;
      if (!value) {
        await this.parse({ files });
        return;
      }
      if (value.kind === "box") {
        await this.parse({ prepared: value.box });
        return;
      }
      const eligible = value.kind === "save" ? value.records.flatMap((save, index) => {
        const { player } = save.snapshot;
        const hasBox = Array.isArray(player._memberCards) || Array.isArray(player._supportCards);
        return hasBox && save.snapshot.server === server && (!account?.uid || save.profile?.uid === account.uid) ? [index] : [];
      }) : [];
      const takeBox = eligible.length > 0;
      const accountName = takeBox && account
        ? joinNatural([account.settings?.alias || account.name, account.uid ? "UID " + account.uid : ""], host.locale)
        : undefined;
      const confirmation = await reviewFileImport(host.locale, value, signal, {
        action: takeBox ? "box" : value.kind,
        forward: !takeBox,
        accountName,
        eligibleSaves: takeBox && value.kind === "save" && value.records.length > 1 ? eligible : undefined,
      });
      if (!confirmation || !current()) return;
      if (takeBox && value.kind === "save") {
        const snapshot = value.records[confirmation.saveIndex]!.snapshot;
        const parsed = await parseBoxLocally({ text: JSON.stringify(snapshot) }, { signal });
        if (current()) await this.parse({ prepared: parsed });
      } else await sendFileImport(host.locale, value, server, signal);
    } catch (error) {
      if (current() && this.box) {
        if (error instanceof BoxImportError) this.box = { ...this.box, error: error.code };
        else this.sourceStatus = fileImportText(host.locale, "transferFailed");
        host.requestUpdate();
      }
    } finally {
      loading.finish();
      if (this.fileController === controller) this.fileController = undefined;
    }
  }

  private async parse(input: { files: readonly File[] } | { text: string } | { prepared: BoxParseResult }, tgwPoints?: number | null) {
    if ("files" in input && input.files.length === 1 && /\.(zip|imazingapp)$/i.test(input.files[0]!.name)) {
      return this.importSource(
        (signal, progress) => readLocalSource({ archive: input.files[0]! }, "archive", "", { signal, progress }),
        this.text("readingFolder", "Reading local save files"),
      );
    }
    this.sourceStatus = "";
    if (!this.box || !this.boxBase || !this.boxContext) return;
    this.boxText = "text" in input ? input.text : null;
    const generation = ++this.generation;
    this.parserController?.abort();
    const controller = (this.parserController = new AbortController());
    this.box = { ...this.box, phase: "parsing", candidates: [], preview: null, error: null, canConfirm: false };
    this.loading = beginLoading(this.text("parsing", "Reading Box locally"), {
      signal: controller.signal,
      scope: "owner",
    });
    this.host.requestUpdate();
    try {
      if (!("prepared" in input) && isInventoryListInput(input)) {
        const preview = await previewInventoryListInput(
          input,
          this.boxBase,
          this.host.data!,
          this.boxContext,
          this.host.filters.kind === "members" ? "members" : "snapshots",
          { signal: controller.signal },
        );
        if (generation !== this.generation || !this.box) return;
        this.box = {
          ...this.box,
          phase: "review",
          selectedCandidateId: preview.candidateId,
          preview,
          confirmation: { cards: preview.cards.map((row) => ({ key: row.key, include: true })), maps: [] },
        };
        this.reconfirm(this.box.confirmation);
        return;
      }
      const parsed = "prepared" in input ? input.prepared : await parseBoxLocally(input, {
        signal: controller.signal,
        progress: (completed, total) => {
          if (generation !== this.generation || !this.box) return;
          this.box = { ...this.box, progress: { completed, total } };
          this.loading?.update({ processedTasks: completed, totalTasks: total });
          this.host.requestUpdate();
        },
      });
      if (generation !== this.generation || !this.box) return;
      const candidates = parsed.candidates.length === 1 && tgwPoints != null
        ? [withTgwRank(parsed.candidates[0]!, this.host.data!, tgwPoints)]
        : parsed.candidates;
      this.box = { ...this.box, phase: "choose", candidates, progress: null };
      if (candidates.length === 1) this.select(candidates[0]!.id);
    } catch (error) {
      if (generation === this.generation && this.box)
        this.box = {
          ...this.box,
          phase: "select",
          error: error instanceof BoxImportError ? error.code : "box_worker_failed",
        };
    } finally {
      if (generation === this.generation) {
        this.loading?.finish();
        this.loading = undefined;
        this.parserController = null;
      }
      this.host.requestUpdate();
    }
  }
  private async importSource(
    run: (
      signal: AbortSignal,
      progress: (completed: number, total: number) => void,
    ) => Promise<import("@haneoka/game-data-exporter").BoxParseResult>,
    status: string,
  ) {
    if (!this.box || !this.boxBase || !this.boxContext) return;
    const generation = ++this.generation;
    this.parserController?.abort();
    const controller = new AbortController();
    this.parserController = controller;
    this.sourceStatus = status;
    this.box = {
      ...this.box,
      phase: "parsing",
      candidates: [],
      preview: null,
      progress: null,
      error: null,
      canConfirm: false,
    };
    const loading = beginLoading(status, { signal: controller.signal, scope: "owner" });
    this.host.requestUpdate();
    try {
      const result = await run(controller.signal, (completed, total) => {
        if (generation !== this.generation || !this.box) return;
        this.box = { ...this.box, progress: { completed, total } };
        loading.update({ processedTasks: completed, totalTasks: total });
        this.host.requestUpdate();
      });
      if (generation !== this.generation || !this.box) return;
      this.box = { ...this.box, phase: "choose", candidates: result.candidates, progress: null };
      if (result.candidates.length === 1) this.select(result.candidates[0]!.id);
    } catch (error) {
      if (generation !== this.generation || !this.box || controller.signal.aborted) return;
      this.box = {
        ...this.box,
        phase: "select",
        progress: null,
        error: error instanceof BoxImportError ? error.code : "backup_invalid",
      };
    } finally {
      loading.finish();
      if (this.parserController === controller) this.parserController = null;
      this.host.requestUpdate();
    }
  }
  private folder(files: File[], kind: "folder" | "backup", password: string) {
    if (!files.length) return;
    void this.importSource(
      (signal, progress) => readLocalSource({ files }, kind, password, { signal, progress }),
      this.text(kind === "backup" ? "readingBackup" : "readingFolder", "Reading local save files"),
    );
  }
  private async chooseFolder(event: Event, kind: "folder" | "backup") {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    const generation = this.generation;
    const button = event.currentTarget as HTMLElement;
    const passwordField = button.closest(".tb-save-sources")?.querySelector<MdOutlinedTextField>('md-outlined-text-field[type="password"]');
    const password = passwordField?.value ?? "";
    const picker = (
      window as Window & { showDirectoryPicker?: (options: { mode: "read" }) => Promise<FileSystemDirectoryHandle> }
    ).showDirectoryPicker;
    if (!picker) {
      (button.nextElementSibling as HTMLInputElement).click();
      return;
    }
    if (passwordField) passwordField.value = "";
    try {
      const directory = await picker.call(window, { mode: "read" });
      if (generation !== this.generation || !this.box) return;
      await this.importSource(
        (signal, progress) => readLocalSource({ directory }, kind, password, { signal, progress }),
        this.text(kind === "backup" ? "readingBackup" : "readingFolder", "Reading local save files"),
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (this.box) {
        this.box = { ...this.box, error: "backup_folder_access" };
        this.host.requestUpdate();
      }
    }
  }
  private folderInput(kind: "folder" | "backup") {
    return html`
      <input
        hidden
        type="file"
        webkitdirectory
        multiple
        @change=${(event: Event) => {
          const input = event.target as HTMLInputElement;
          const passwordField = input.closest(".tb-save-sources")?.querySelector<MdOutlinedTextField>('md-outlined-text-field[type="password"]');
          const password = passwordField?.value ?? "";
          if (passwordField) passwordField.value = "";
          this.folder([...(input.files ?? [])], kind, password);
          input.value = "";
        }}
      />
    `;
  }
  private renderBackup(): TemplateResult {
    return html`
      <div class="import-source__extra tb-save-sources">
        <label class="tb-backup-password">
          <span>${this.text("backupPassword", "Backup password (encrypted backups)")}</span>
          <md-outlined-text-field aria-label=${this.text("backupPassword", "Backup password (encrypted backups)")} type="password" autocomplete="off"></md-outlined-text-field>
        </label>
        <button class="button button--tonal" type="button" @click=${(e: Event) => this.chooseFolder(e, "backup")}>
          ${icon("folder_open", 20)}${this.text("chooseBackup", "Choose backup folder")}
        </button>
        ${this.folderInput("backup")}
      </div>
    `;
  }
  private select(id: string) {
    const state = this.box;
    const candidate = state?.candidates.find((row) => row.id === id);
    if (!state || !candidate || !this.boxBase || !this.boxContext) return;
    try {
      const preview = previewBoxImport(candidate, this.boxBase, this.host.data!, this.boxContext);
      // Everything new is pre-selected; the review is about values, not about ticking each card.
      this.box = {
        ...state,
        phase: "review",
        selectedCandidateId: id,
        preview,
        confirmation: {
          ownership: preview.cards.length ? state.confirmation.ownership ?? "replace" : "merge",
          existingValues: state.confirmation.existingValues ?? "overwrite",
          cards: preview.cards.map((row) => ({ key: row.key, include: true })),
          maps: preview.maps.map((row) => ({ key: row.key, include: true })),
          scalars: preview.scalars?.map((row) => ({ key: row.key, include: true })),
        },
      };
      this.reconfirm(this.box.confirmation);
    } catch (error) {
      this.box = {
        ...state,
        phase: "choose",
        error: error instanceof BoxImportError ? error.code : "box_review_context",
      };
    }
    this.host.requestUpdate();
  }
  private reconfirm(confirmation: BoxConfirmation) {
    const state = this.box;
    if (!state?.preview || !this.boxBase || !this.boxContext) return;
    let canConfirm = false,
      error: string | null = null;
    if (
      confirmation.cards.some((row) => row.include) ||
      confirmation.maps.some((row) => row.include) ||
      confirmation.scalars?.some((row) => row.include)
    )
      try {
        if (!buildBoxImportReview(state.preview, confirmation).canConfirm)
          throw new BoxImportError("box_unresolved_values");
        applyConfirmedBoxImport(this.boxBase, state.preview, confirmation, this.host.data!, this.boxContext);
        canConfirm = true;
      } catch (failure) {
        error = failure instanceof BoxImportError ? failure.code : "box_invalid_confirmed_inventory";
      }
    this.box = { ...state, confirmation, canConfirm, error };
    this.host.requestUpdate();
  }
  private confirmBox() {
    if (!this.pendingScopeMatches()) { this.closeBox(); return; }
    const state = this.box;
    if (!state?.canConfirm || !state.preview || !this.boxBase || !this.boxContext) return;
    try {
      const context = this.context();
      if (
        !context ||
        !this.host.persistentView ||
        this.host.store !== this.boxStore ||
        this.host.snapshot?.owner !== this.boxOwner ||
        (state.confirmation.ownership === "replace" &&
          JSON.stringify([
            ...this.host.persistentView.members.keys(),
            ...[...this.host.persistentView.snaps.keys()].map((id) => `s${id}`),
          ]) !== this.boxOwnership)
      )
        throw new BoxImportError("box_review_changed");
      const current = viewInventory(this.host, this.host.persistentView);
      const next = applyConfirmedBoxImport(current, state.preview, state.confirmation, this.host.data!, context);
      this.commit(next, this.boxBase, state.confirmation.ownership === "replace");
      const account = this.host.gameAccount;
      const store = this.boxStore;
      if (account?.settings?.mergeSave && store) {
        const owner = store.snapshot.owner;
        void store.flushPending().then(applied => {
          if (applied) return completeGameToolSaveMerge(account, owner);
        }).catch(() => {});
      }
      const url = new URL(location.href);
      if (url.searchParams.has("saveImport")) {
        url.searchParams.delete("saveImport");
        history.replaceState(history.state, "", url);
      }
      this.closeBox();
    } catch (error) {
      this.box = {
        ...state,
        canConfirm: false,
        error: error instanceof BoxImportError ? error.code : "box_invalid_confirmed_inventory",
      };
      this.host.requestUpdate();
    }
  }
  private text(key: string, fallback: string, params?: Record<string, string | number>) {
    if (key.startsWith("existing"))
      return this.host.t(`importExisting.${key.slice(8).toLowerCase()}`, fallback, params);
    if (["close", "cancel", "clear"].includes(key))
      return clientText(this.host.locale, uiLabelPaths[key] ?? key, fallback, params);
    if (["members", "snapshots", "unknown", "notUnlocked"].includes(key)) return this.host.t(key, fallback, params);
    return this.host.t(`boxImport.${key}`, fallback, params);
  }
  private boxError(code: string) {
    const sourceErrors: Record<string, string> = {
      backup_invalid: "backupInvalid",
      backup_password: "backupWrongPassword",
      backup_password_required: "backupPasswordRequired",
      backup_select_root: "backupSelectRoot",
      backup_no_game: "backupNoGame",
      backup_budget: "sourceTooLarge",
      backup_timeout: "sourceTimeout",
      backup_folder_access: "folderAccess",
    };
    if (sourceErrors[code])
      return this.text(sourceErrors[code], "Could not read this source. Check the selection and try again.");

    if (code === "device_unsupported") return this.text("deviceUnsupported", "This browser cannot use USB devices.");
    if (code === "device_permission" || code === "device_auth_failed")
      return this.text("devicePermission", "Allow USB debugging on the phone.");
    if (code === "device_busy") return this.text("deviceBusy", "Another ADB program is using the phone.");
    if (["device_channel", "device_path", "device_empty"].includes(code))
      return this.text("deviceEmpty", "No game data found on the phone.");
    if (code.startsWith("device_")) return this.text("deviceFailed", "Could not read the phone.");
    if (code === "box_review_changed" || code === "box_review_context")
      return this.text("changed", "Your account, data or inventory changed. Open the import again.");
    if (code === "box_incompatible_server")
      return this.text("incompatibleServer", "Card IDs from this server cannot be matched to the target server.");
    if (code === "box_no_player") return this.text("empty", "No supported Box records found.");
    if (code === "box_linked_save_required")
      return this.text("linkedSave", "This backup links to a separate game save. Import that save file.");
    if (code === "box_profile_requires_json")
      return this.text("originalJson", "Import the original inventory JSON file.");
    if (code === "box_invalid_list")
      return this.text(
        "invalidList",
        "Choose one CSV or TSV file up to 1 MiB, or paste a card list with IDs, names and levels.",
      );
    if (code.endsWith("_budget")) return this.text("tooLarge", "This file exceeds the supported size or record limit.");
    if (
      [
        "box_conflict_required",
        "box_unconfirmed_value",
        "box_unresolved_values",
        "box_invalid_confirmed_inventory",
      ].includes(code)
    )
      return this.text("reviewValues", "Review the selected training values or exclude the affected entries.");
    if (code === "box_timeout" || code === "box_worker_failed")
      return this.text("failed", "Local parsing failed. Check the file and try again.");
    return this.text("invalidFormat", "This file is not a supported Box export.");
  }

  openScreenshots() {
    const context = this.context();
    const view = this.host.persistentView;
    if (!context || !view || !this.host.data) return;
    this.dispose();
    this.screenshotBase = viewInventory(this.host, view);
    this.screenshotStore = this.host.store;
    this.screenshotOwner = this.host.snapshot?.owner;
    let loading: LoadingReporter | undefined;
    let loadingPhase = "";
    const session = createScreenshotImportSession({
      inventory: this.screenshotBase,
      data: this.host.data,
      context,
      onState: (state) => {
        if (this.session !== session) return;
        this.screenshot = state as ScreenshotImportDialogState;
        const busy = ["uploading", "queued", "processing"].includes(state.phase);
        if (busy && loadingPhase !== state.phase) {
          loading?.finish();
          loading = beginLoading(this.host.t(`screenshotImport.${state.phase}`, "Recognizing screenshots"));
          loadingPhase = state.phase;
          this.screenshotFrames = (done, total) => loading?.update({ processedTasks: done, totalTasks: total });
        } else if (!busy) {
          loading?.finish();
          loading = undefined;
          loadingPhase = "";
        }
        this.host.requestUpdate();
      },
      onUploadProgress: (loadedBytes, totalBytes) => {
        if (this.session === session) loading?.update({ loadedBytes, totalBytes, byteBasis: "identity" });
      },
    });
    this.session = session;
    this.screenshotLoadingCleanup = () => {
      loading?.finish();
      loading = undefined;
    };
    this.screenshot = session.state() as ScreenshotImportDialogState;
    this.host.requestUpdate();
  }
  private clearLocalImages() {
    this.localImages.forEach((image) => URL.revokeObjectURL(image.url));
    this.localImages = [];
  }
  private async stageVideo(file: File) {
    const session = this.session;
    if (!session) return;
    this.imageController?.abort();
    this.clearLocalImages();
    await session.video(file, (done, total) => this.screenshotFrames?.(done, total));
    this.host.requestUpdate();
  }
  private async stageImages(files: File[]) {
    const session = this.session;
    if (!session || !files.length) return;
    this.imageController?.abort();
    const controller = (this.imageController = new AbortController());
    this.clearLocalImages();
    this.screenshot = { ...session.state(), phase: "preparing" };
    this.host.requestUpdate();
    try {
      if (files.length > 8) throw new RangeError("image-budget");
      for (const file of files) {
        const blob = await prepareScreenshot(file, FULL_SCREENSHOT, controller.signal);
        controller.signal.throwIfAborted();
        this.localImages.push({ blob, url: URL.createObjectURL(blob), crop: { ...FULL_SCREENSHOT } });
      }
      if (this.session !== session) return;
      this.screenshot = {
        ...session.state(),
        phase: "preview",
        localImages: this.localImages.map(({ url, crop }) => ({ url, crop })),
      };
    } catch (error) {
      if (this.session === session && !controller.signal.aborted) {
        this.clearLocalImages();
        this.screenshot = {
          ...session.state(),
          phase: "failed",
          error: error instanceof RangeError ? error.message : "image-format",
        };
      }
    } finally {
      this.host.requestUpdate();
    }
  }
  private async uploadImages() {
    const session = this.session;
    if (!session || this.screenshot?.phase !== "preview") return;
    const controller = (this.imageController = new AbortController());
    this.screenshot = { ...this.screenshot, phase: "preparing", error: null };
    this.host.requestUpdate();
    try {
      const files: Blob[] = [];
      for (const image of this.localImages)
        files.push(Object.values(image.crop).some(value => value !== 0)
          ? await prepareScreenshot(image.blob, image.crop, controller.signal) : image.blob);
      controller.signal.throwIfAborted();
      if (this.session !== session) return;
      this.clearLocalImages();
      await session.files(files);
    } catch (error) {
      if (this.session === session && !controller.signal.aborted)
        this.screenshot = {
          ...this.screenshot!,
          phase: "preview",
          error: error instanceof RangeError ? error.message : "image-format",
        };
    } finally {
      this.host.requestUpdate();
    }
  }
  private closeScreenshots() {
    this.screenshotLoadingCleanup?.();
    this.screenshotLoadingCleanup = null;
    this.imageController?.abort();
    this.imageController = null;
    this.clearLocalImages();
    const session = this.session;
    this.session = null;
    this.screenshot = null;
    this.correcting = null;
    this.screenshotStore = null;
    if (session) void session.close();
    this.host.requestUpdate();
  }

  exportJson() {
    const view = this.host.persistentView;
    if (!view) return;
    const inventory = viewInventory(this.host, view);
    downloadBlob(
      new Blob([JSON.stringify(inventory, null, 2)], { type: "application/json" }),
      `haneoka-team-box-${inventory.server}.json`,
    );
  }

  /** A local or native save opens the existing review; only confirmation consumes the local handoff. */
  async takePending(appImport: AppBoxImport | null) {
    if (navigationDocumentUrl().searchParams.has("fileImport")) {
      this.openBox();
      const generation = this.generation;
      const store = this.host.store;
      try {
        const received = await takeFileImport("team-builder");
        if (received?.kind !== "box") throw new BoxImportError("box_no_player");
        if (this.box && generation === this.generation && this.host.store === store) await this.parse({ prepared: received.box });
      } catch (error) {
        if (this.box && generation === this.generation) {
          this.box = { ...this.box, error: error instanceof BoxImportError ? error.code : "box_worker_failed" };
          this.host.requestUpdate();
        }
      }
      return;
    }
    const saveId = navigationDocumentUrl().searchParams.get("saveImport");
    if (saveId) {
      this.openBox();
      const raw = sessionStorage.getItem("haneoka:pending-save-box");
      let belongsToRoute = true;
      try {
        if (!raw) throw new BoxImportError("box_no_player");
        const pending = JSON.parse(raw);
        belongsToRoute = pending.id === saveId;
        if (!belongsToRoute || typeof pending.text !== "string") throw new BoxImportError("box_no_player");
        const account = pending.accountId ?? `legacy-${pending.server}`;
        if (pending.server !== this.box?.server) throw new BoxImportError("box_incompatible_server");
        this.pendingSave = { raw, account, owner: pending.owner ?? null, server: pending.server };
        if (!this.pendingScopeMatches())
          throw new BoxImportError("box_review_context");
        await this.parse({ text: pending.text });
        if (!this.pendingScopeMatches()) this.closeBox();
      } catch (error) {
        if (belongsToRoute && sessionStorage.getItem("haneoka:pending-save-box") === raw)
          sessionStorage.removeItem("haneoka:pending-save-box");
        this.pendingSave = undefined;
        if (this.box)
          this.box = { ...this.box, error: error instanceof BoxImportError ? error.code : "box_invalid_json" };
        this.host.requestUpdate();
      }
      return;
    }

    if (!appImport) return;
    this.openBox();
    if (!this.box) return;
    if (appImport.server !== this.box.server) {
      this.box = { ...this.box, error: "box_incompatible_server" };
      this.host.requestUpdate();
      return;
    }
    await this.parse({ text: appImport.text }, appImport.tgwPoints);
  }

  render(): TemplateResult | typeof nothing {
    const host = this.host;
    const serverLabel = (server: string) => this.text(`servers.${server}`, server);
    const targetLabel = (server: string) => {
      const account = host.gameAccount;
      return [serverLabel(server), account?.name || (account?.uid ? `UID …${account.uid.slice(-4)}` : "")]
        .filter(Boolean).join(separator());
    };
    if (this.box) {
      const state = this.box;
      const sourceServer = state.candidates.find((candidate) => candidate.id === state.selectedCandidateId)?.declaredIdentity?.server;
      return renderBoxImportDialog(
        {
          ...state,
          serverLabel: targetLabel(state.server!),
          sourceServerLabel: sourceServer && sourceServer !== state.server ? serverLabel(sourceServer) : undefined,
          error: state.error ? this.boxError(state.error) : null,
        },
        {
          locale: host.locale,
          gameLog: () => this.openGameLog(),
          onOpenHistory: () => {
            this.closeBox();
            location.assign(`/${host.locale}/gacha-history/`);
          },
          appHref: inApp() ? undefined : appImportGuideHref(host.locale),
          appAccount: inApp() ? () => {
            this.closeBox();
            location.assign(appSaveImportHref(host.locale));
          } : undefined,
          folder: { open: (event) => void this.chooseFolder(event, "folder"), input: this.folderInput("folder") },
          backup: this.renderBackup(),
          sourceStatus: this.sourceStatus,
          text: (key, fallback, params) => this.text(key, fallback, params),
          card: (kind, id) => host.catalog!.cardOptions(kind === "members" ? "members" : "snaps", id),
          mapName: (map, id) =>
            host.catalog!.text(
              map === "bandItems"
                ? host.data!.bandItems[String(id)]?.name
                : host.data!.characters[String(id)]?.characterName,
            ) || host.t("unknown", "Unknown or not entered"),
          fieldName: (field) => {
            if (field === "characterTotalRank") return host.t("totalRank", "Total character rank");
            const [map, id] = field.split(".");
            if (map === "characterMemoryPoints")
              return `${host.t("importFlow.characterMemory", "Character memory bonus")}${separator()}${host.catalog!.characterName(Number(id))}`;
            if (map === "musicMemoryPoints")
              return `${host.t("importFlow.musicMemory", "Song memory bonus")}${separator()}${host.catalog!.songTitle(Number(id))}`;
            return host.t(
              field === "liveSkillLevel" ? "liveSkill" : field === "gekisoSkillLevel" ? "gekisoSkill" : field,
              field,
            );
          },
          noticeName: (path) => {
            const fieldNames: Record<string, string> = {
              awake: "training",
              rank: "awakening",
              skillLevel: "liveSkill",
              liveSkillLevel: "liveSkill",
              gekisouSkillLevel: "gekisoSkill",
            };
            const field = path.split(".").at(-1)!;
            const fieldLabel =
              field === "identity"
                ? this.text("cardIdentity", "Card identity")
                : host.t(fieldNames[field] ?? field, field);
            const card = /^inventory\.growth\.(member|support)-card-(\d+)\./u.exec(path);
            if (card) {
              const kind = card[1] === "member" ? "members" : "snaps";
              const name =
                host.catalog!.cardOptions(kind, Number(card[2]))?.label ||
                `${this.text(kind === "members" ? "members" : "snapshots", "Card")} #${card[2]}`;
              return `${name}${separator()}${fieldLabel}`;
            }
            const row = /^cards\[(\d+)\]/u.exec(path);
            if (row) return `${this.text("listRow", "Row {row}", { row: Number(row[1]) + 1 })}${separator()}${fieldLabel}`;
            const entity = /^player\.(characterRanks|bandItems|bandItemStates)\.(\d+)/u.exec(path);
            if (entity)
              return (
                host.catalog!.text(
                  entity[1] === "characterRanks"
                    ? host.data!.characters[entity[2]!]?.characterName
                    : host.data!.bandItems[entity[2]!]?.name,
                ) || host.t("unknown", "Unknown")
              );
            if (path === "player.vipRank" || path === "account.tgwCardRank") return host.t("vipRank", "TGW CARD level");
            if (path === "player.characterTotalRank") return host.t("totalRank", "Total character rank");
            if (path === "player.memory") return this.text("memory", "Memory");
            if (path === "player.eventIds") return clientText(host.locale, "navigation.events");
            if (path === "account.bandItemTotals") return this.text("itemTotals", "Combined instrument bonuses");
            return this.text("accountGrowth", "Account growth");
          },
          files: (files) => void this.files(files),
          screenshots: () => this.openScreenshots(),
          quickEntry: this.quickEntry(),
          android: inApp() ? undefined : () => void this.android(),
          channel: (value) => {
            if (
              this.box &&
              ANDROID_CHANNELS.some((channel) => channel.packageId === value && channel.server === this.box?.server)
            ) {
              this.box = { ...this.box, usbChannel: value };
              host.requestUpdate();
            }
          },
          parseText: (text) => void this.parse({ text }),
          selectCandidate: (id) => this.select(id),
          confirmation: (confirmation) => this.reconfirm(confirmation),
          close: () => this.closeBox(),
          cancel: () => this.closeBox(),
          confirm: () => this.confirmBox(),
          expanded: (id) => this.expanded[id] ?? false,
          expand: (id, value) => {
            this.expanded = { ...this.expanded, [id]: value };
            host.requestUpdate();
          },
        },
      );
    }
    if (this.screenshot && this.session) {
      const session = this.session;
      if (this.correcting) {
        const correcting = this.correcting;
        const kind = correcting.kind === "members" ? "members" : "snaps";
        const catalog = host.catalog!;
        const ids = Object.keys(kind === "members" ? catalog.data.members : catalog.data.snapshots)
          .map(Number)
          .filter(
            (id) =>
              !correcting.query ||
              catalog
                .cardName(kind, id)
                .toLocaleLowerCase(host.locale)
                .includes(correcting.query.toLocaleLowerCase(host.locale)),
          );
        return selectionPane({
          id: "tb-screenshot-correct",
          managed: true,
          title: host.t("correctCard", "Choose the right card"),
          closeLabel: host.common("common.actions.close", "Close"),
          close: () => {
            this.correcting = null;
            host.requestUpdate();
          },
          searchLabel: host.common("common.actions.search", "Search"),
          filterLabel: host.t("filters", "Filters"),
          filtersOpen: false,
          toggleFilters: () => undefined,
          query: correcting.query,
          search: (query) => {
            this.correcting = { ...correcting, query };
            host.requestUpdate();
          },
          filters: nothing,
          kind: kind === "members" ? "member" : "support",
          items: ids.map((id) => ({ ...catalog.cardOptions(kind, id)!, value: String(id) })),
          selected: "",
          select: (value) => {
            session.correct(correcting.image, correcting.observation, Number(value));
            this.correcting = null;
            host.requestUpdate();
          },
          countLabel: host.t("cardCount", "{count} cards", { count: ids.length }),
          emptyLabel: host.t("noMatches", "No cards match"),
          preview: html``,
        });
      }
      return renderScreenshotImportDialog(this.screenshot, {
        targetLabel: targetLabel(host.data!.identity.server),
        quickEntry: this.quickEntry(),
        text: (key, fallback) =>
          key.startsWith("existing") || key === "close" || key === "cancel"
            ? this.text(key, fallback)
            : clientText(host.locale, `tools.teamBuilder.screenshotImport.${key}`, fallback),
        card: (kind, id) => host.catalog!.cardOptions(kind === "members" ? "members" : "snaps", id),
        levels: (kind, id) => practiceRanges(host.data!, kind, id).level ?? [],
        files: (files) => void this.stageImages(files),
        video: (file) => void this.stageVideo(file),
        upload: () => void this.uploadImages(),
        crop: (index, side, value) => {
          const image = this.localImages[index];
          if (!image || this.screenshot?.phase !== "preview") return;
          image.crop = { ...image.crop, [side]: value };
          this.screenshot = {
            ...this.screenshot,
            localImages: this.localImages.map(({ url, crop }) => ({ url, crop })),
          };
          host.requestUpdate();
        },
        close: () => this.closeScreenshots(),
        cancel: () => {
          if (this.screenshot?.phase !== "preparing") return void session.cancel();
          this.imageController?.abort();
          this.clearLocalImages();
          this.screenshot = session.state() as ScreenshotImportDialogState;
          host.requestUpdate();
        },
        correct: (image, observation) => {
          const row = this.screenshot?.results?.[image]?.observations[observation];
          if (row) this.correcting = { image, observation, kind: row.kind, query: "" };
          host.requestUpdate();
        },
        candidate: (image, observation, id) => session.correct(image, observation, id),
        include: (key, value) => session.include(key, value),
        level: (key, value, source) => session.level(key, value, source),
        existingValues: (value) => session.existingValues(value),
        expandedSource: (key) => this.expanded[`s-${key}`] ?? false,
        expandSource: (key, value) => {
          this.expanded = { ...this.expanded, [`s-${key}`]: value };
          host.requestUpdate();
        },
        confirm: () => {
          const context = this.context();
          if (!context || !this.screenshotBase) return;
          try {
            if (!host.view || host.store !== this.screenshotStore || host.snapshot?.owner !== this.screenshotOwner)
              throw new RangeError("screenshot-review-stale");
            const next = session.merge(viewInventory(host, host.persistentView!), host.data!, context);
            this.commit(next, this.screenshotBase);
            this.closeScreenshots();
          } catch (error) {
            this.closeScreenshots();
            host.notice =
              error instanceof RangeError && error.message === "screenshot-review-stale"
                ? this.text("changed", "Your account, data or inventory changed. Open the import again.")
                : host.t("importFailed", "The import could not be applied.");
          }
        },
      });
    }
    return nothing;
  }
}
