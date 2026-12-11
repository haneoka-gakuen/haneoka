// L3 — GEB
// Input: 本地历史、云同步状态、目录载荷与 UI 事件。
// Output: 抽卡工作区属性、记录合并／原始记录导出和显式云操作。
// Pos: [Map](L2-2.md)；抽卡历史账号同步边界。
// Effects/Dependencies: 管理浏览器生命周期及目录 HTTP；不直接读取游戏凭据。
import type { GachaHistory } from "./gacha-history";
import "./gacha-history";
import { inspectFileImport, type FileImport } from "../lib/save-workspace/file-import";
import { sendFileImport, takeFileImport } from "../lib/save-workspace/file-import-transfer";
import { fileImportServer, fileImportText, reviewFileImport } from "./shared/file-import-review";
import { openGameLogImport, SHOW_LOCAL_GAME_SAVE_IMPORT } from "./shared/game-log-entry";
import { clientText } from "../i18n/client";
import { readPageData } from "../lib/page-data";
import { historyStore, type StoredHistory } from "../lib/gacha-history-store";
import { historyMatchCards } from "../lib/gacha-history-merge";
import { gameHistoryErrorKey } from "../lib/gacha-history-help";
import { snackbar } from "../lib/snackbar";
import { HistoryCloudSync } from "../lib/gacha-history-cloud-sync";
import {
  HISTORY_BYTES,
  parseHistory,
  historyBatchViews,
  historyObject,
  historyPoolViews,
  historyBaseTopUpId,
  historyDefaultGemConversion,
  historyItemArt,
  type HistoryCatalogData,
} from "../lib/gacha-history-data";
import type { GachaHistoryPageData } from "../server/gacha-history-page-data";
import type { GachaHistoryEvents, GachaHistoryImportSource, GachaHistoryConversion } from "../lib/gacha-history-view";
import { fetchJson } from "./shared/catalog";
import { readCompanionHistory } from "../lib/gacha-history-device";
import { downloadBlob } from "../lib/canvas-capture";
import { withUiMarksProjection } from "../lib/ui-marks";
import { DATE_FORMAT_EVENT, formatDate } from "../lib/date-format";
import { appAccountCall, appCall, appSaveImportHref, inApp } from "../lib/app-bridge";
import { gameToolHistoryServer, historyKeyFromGameToolAccount, isGameToolAccountId, legacyToolAccount, type GameToolAccount } from "../lib/game-tool-accounts";
import { associateGameToolHistory, captureGameToolSaveByKey, GAME_TOOL_ACCOUNTS_CHANGED, gameToolAccounts, gameToolOwner, getGameToolAccount, refreshGameToolAccounts, rememberedGameToolAccount, selectedGameToolAccount, selectGameToolAccount } from "../lib/game-tool-account-store";
import { clearAppBarActions, setAppBarActions } from "../lib/app-bar";
import { iconButton } from "./ui/controls";
import { setGameToolAccountAction } from "./game-tool-account-picker";
import { chooseAppAccount } from "./ui/app-account-chooser";

import { readReleaseServer } from "../lib/release-server";
import { joinNatural, separator } from "../lib/natural-text";
class GachaHistoryWorkspace extends HTMLElement {
  private records: StoredHistory[] = [];
  private localKeys = new Set<string>();
  private localIdentities = new Map<string, string | undefined>();
  private cloud = new HistoryCloudSync();
  private selected = "";
  private selectedKind = "";
  private toolAccount?: GameToolAccount;
  private toolOwner: string | null = null;
  private knownHistoryKeys = new Map<string, string>();
  private accountsChanged = () => { void this.reloadToolAccounts(); };
  private catalog?: GachaHistoryPageData;
  private busy = false;
  private error = "";
  private catalogRequests = new Set<string>();
  private catalogErrors = new Map<string, string>();
  private conversion?: GachaHistoryConversion;
  private conversions = new Map<string, GachaHistoryConversion>();
  private controller = new AbortController();
  private usb?: typeof import("@haneoka/game-data-exporter/webusb");
  private get view() {
    return this.querySelector<GachaHistory>("gacha-history")!;
  }
  private t(key: string) {
    return clientText(this.view.locale, `catalog.gachaHistory.${key}`, "");
  }
  private changed = () => {
    void this.reload();
  };
  private appImportsChanged = () => {
    void this.reload();
    void this.cloud.refreshLocalLinks();
  };
  private cloudChanged = () => {
    this.records = this.cloud.visibleRecords();
    this.selectAvailableHistory();
    if (this.isConnected) this.update();
  };
  connectedCallback() {
    this.controller = new AbortController();
    this.catalog = readPageData<GachaHistoryPageData>(this);
    this.configureReconciliation();
    if (import.meta.env.DEV && new URL(location.href).searchParams.get("preview") === "1" && this.catalog) {
      void import("./gacha-history-preview").then(({ mountGachaHistoryPreview }) =>
        mountGachaHistoryPreview(this.view, this.catalog!),
      );
      return;
    }
    window.addEventListener(DATE_FORMAT_EVENT, () => this.update(), { signal: this.controller.signal });
    const requested = new URL(location.href).searchParams.get("gameAccount");
    this.toolOwner = gameToolOwner();
    this.toolAccount = rememberedGameToolAccount("history", requested);
    window.addEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.accountsChanged);
    void refreshGameToolAccounts().then(() => {
      if (!this.isConnected) return;
      this.toolAccount ??= rememberedGameToolAccount("history", requested);
      if (requested && this.toolAccount?.id === requested) selectGameToolAccount(this.toolAccount);
      if (!this.toolAccount && gameToolAccounts("history").length) this.toolAccount = selectedGameToolAccount("history", "intl");
      void this.reloadToolAccounts();
    });
    this.on("gacha-account-change", ({ accountKey }) => {
      this.selected = accountKey;
      this.selectedKind = "";
      this.error = "";
      this.update();
    });
    this.on("gacha-history-merge", ({ accountKeys, confirmIdentity }) => {
      void this.merge(accountKeys, confirmIdentity);
    });
    this.on("gacha-history-originals", ({ accountKey }) => {
      void this.originals(accountKey);
    });
    this.on("gacha-history-kind-change", ({ historyKind }) => {
      this.selectedKind = historyKind;
      this.update();
    });
    this.on("gacha-cloud-link", ({ accountKey, linked }) => {
      void this.cloud.setLinked(accountKey, linked);
    });
    this.on("gacha-cloud-sync", () => {
      void this.cloud.sync();
    });
    this.on("gacha-cloud-refresh", ({ accountKey }) => {
      void this.cloud.requestRefresh(accountKey);
    });
    this.on("gacha-import-source", ({ source }) => this.source(source));
    this.on("gacha-refresh", ({ accountKey }) => void this.game(accountKey));
    this.on("gacha-catalog-retry", () => {
      void this.loadCatalog();
    });
    this.on("gacha-open-app", () => {
      location.href = "haneoka://gacha-history";
    });
    this.on("gacha-conversion-change", (value) => {
      const previous = this.conversion ?? this.view.currencyConversion;
      const current = this.records.find((row) => row.key === this.selected);
      const server = current?.snapshot.source.server === "jp" ? "jp" : "intl";
      this.conversion =
        previous?.currencyCode !== value.currencyCode
          ? (this.conversions.get(value.currencyCode) ??
            historyDefaultGemConversion(this.catalog?.variants[server], value.currencyCode))
          : value;
      this.conversions.set(this.conversion.currencyCode, this.conversion);
      this.view.currencyConversion = this.conversion;
      try {
        localStorage.setItem(
          "haneoka:gacha-history:conversion",
          JSON.stringify({ ...this.conversion, byCurrency: Object.fromEntries(this.conversions) }),
        );
      } catch {
        /* The current view keeps this choice. */
      }
    });
    this.on("gacha-export", ({ accountKey, batches, historyKind }) => {
      const current = this.records.find((row) => row.key === accountKey);
      const snapshot = current?.histories?.find((row) => row.historyKind === historyKind) ?? current?.snapshot;
      if (!snapshot) return;
      const indexes = new Set(batches.map((row) => Number(row.id.split(":").at(-1))));
      const selection = {
        ...snapshot,
        source: { ...snapshot.source, accountKey: snapshot.source.accountKey ?? accountKey },
        coverage: { ...snapshot.coverage, scope: "selected-records" },
        batches: snapshot.batches.filter((_, index) => indexes.has(index)),
      };
      downloadBlob(
        new Blob([JSON.stringify(selection)], { type: "application/json" }),
        `haneoka-gacha-${snapshot.source.server}.json`,
      );
    });
    historyStore.addEventListener("change", this.changed);
    window.addEventListener("haneoka-save-import-complete", this.appImportsChanged);
    this.cloud.addEventListener("change", this.cloudChanged);
    void import("@haneoka/game-data-exporter/webusb")
      .then((usb) => {
        this.usb = usb;
        this.update();
      })
      .catch(() => {});
    try {
      const stored = historyObject(JSON.parse(localStorage.getItem("haneoka:gacha-history:conversion") ?? "null"));
      const price = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
      if (["JPY", "TWD", "HKD", "MOP", "USD", "KRW", "CNY"].includes(String(stored.currencyCode)))
        this.conversion = {
          currencyCode: String(stored.currencyCode),
          freeUnitGemPrice: price(stored.freeUnitGemPrice) ?? 0,
          paidUnitGemPrice: price(stored.paidUnitGemPrice ?? stored.unitGemPrice),
        };
      if (this.conversion) this.conversions.set(this.conversion.currencyCode, this.conversion);
      for (const [currencyCode, value] of Object.entries(historyObject(stored.byCurrency))) {
        if (!["JPY", "TWD", "HKD", "MOP", "USD", "KRW", "CNY"].includes(currencyCode)) continue;
        const row = historyObject(value);
        this.conversions.set(currencyCode, {
          currencyCode,
          freeUnitGemPrice: price(row.freeUnitGemPrice) ?? 0,
          paidUnitGemPrice: price(row.paidUnitGemPrice),
        });
      }
      if (this.conversion) this.conversion = this.conversions.get(this.conversion.currencyCode);
    } catch {
      /* Start with an empty conversion amount. */
    }
    void this.reload().then(async () => {
      if (!this.isConnected) return;
      this.cloud.start();
      const received = await takeFileImport("gacha-history").catch(() => {
        this.error = this.t("errorImportInvalid");
        this.update();
      });
      if (received?.kind === "history" && this.isConnected) await this.reviewLocalFiles(received);
      // History the app's save page read from the game server.
      if (!inApp()) return;
      const pending = await appCall("pendingGachaHistory", {}).catch(() => null);
      if (pending?.files.length) {
        const account = pending.key ? await captureGameToolSaveByKey(pending.key, "history").catch(() => undefined) : undefined;
        if (account) { selectGameToolAccount(account); this.selectToolAccount(account); }
        await this.importFiles(
          pending.files.map((file) => new File([file.text], file.name, { type: "application/json" })),
          true,
          account,
        );
      }
    });
  }
  disconnectedCallback() {
    window.removeEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.accountsChanged);
    this.controller.abort();
    historyStore.removeEventListener("change", this.changed);
    window.removeEventListener("haneoka-save-import-complete", this.appImportsChanged);
    this.cloud.stop();
    this.cloud.removeEventListener("change", this.cloudChanged);
  }
  private on<K extends keyof GachaHistoryEvents>(type: K, callback: (detail: GachaHistoryEvents[K]["detail"]) => void) {
    this.addEventListener(type, ((event: GachaHistoryEvents[K]) => callback(event.detail)) as EventListener, {
      signal: this.controller.signal,
    });
  }
  private configureReconciliation() {
    const variants = this.catalog?.variants;
    const cards = historyMatchCards({ jp: variants?.jp?.metadata, intl: variants?.intl?.metadata });
    historyStore.configure(cards);
    this.cloud.configure(cards);
  }
  private recordMatches(record: StoredHistory, account: GameToolAccount) {
    const observed = [record.key, record.snapshot.source.accountKey, ...(record.aliases ?? [])];
    const verified = [...this.knownHistoryKeys].filter(([, key]) => observed.includes(key));
    if (verified.length) return verified.length === 1 && verified[0]?.[0] === account.id;
    return [...account.historyKeys, this.knownHistoryKeys.get(account.id)]
      .some(key => key !== undefined && observed.includes(key));
  }
  private visibleRecords() {
    const account = this.toolAccount;
    if (!account) return this.records;
    if (isGameToolAccountId(account.id)) return this.records.filter(record => this.recordMatches(record, account));
    const assigned = gameToolAccounts("history", true);
    return this.records.filter(record => (record.snapshot.source.server === "jp" ? "jp" : "intl") === account.server
      && !assigned.some(profile => this.recordMatches(record, profile)));
  }
  private selectAvailableHistory() {
    const records = this.visibleRecords();
    if (!records.some(row => row.key === this.selected))
      this.selected = records.find(row => row.aliases?.includes(this.selected))?.key ?? records[0]?.key ?? "";
  }
  private unassignedHistory(account: GameToolAccount) {
    const known = gameToolHistoryServer(account), assigned = gameToolAccounts("history", true);
    return this.records.filter(record => {
      const server = record.snapshot.source.server;
      return (known ? server === known : (server === "jp" ? "jp" : "intl") === account.server)
        && !assigned.some(profile => this.recordMatches(record, profile));
    });
  }
  private async assignHistory(account: GameToolAccount) {
    const owner = gameToolOwner();
    const records = this.unassignedHistory(account);
    const title = clientText(this.view.locale, "account.page.toolAccounts.assignHistory", "Assign gacha history");
    const key = await chooseAppAccount(this.view.locale, records.map(record => {
      const at = record.snapshot.batches.reduce((latest, batch) => Math.max(latest, batch.executedAt ?? 0), 0);
      return { key: record.key, profileId: record.key.slice(0, 8), name: null, region: record.snapshot.source.server,
        rank: null, savedAt: at ? at * 1000 : null };
    }), `${title}${separator()}${account.name || account.uid || account.server}`);
    if (!key || !this.isConnected || owner !== gameToolOwner() || !this.unassignedHistory(account).some(record => record.key === key)) return;
    try {
      await associateGameToolHistory(account, key, owner);
      if (this.toolAccount?.id === account.id) this.selected = key;
      await this.reloadToolAccounts();
    } catch { snackbar(this.t("mergeIdentityError"), { error: true }); }
  }
  private async reloadToolAccounts() {
    const owner = gameToolOwner();
    if (owner !== this.toolOwner) {
      this.toolOwner = owner;
      this.toolAccount = this.toolAccount && legacyToolAccount(this.toolAccount.server, "history");
      this.selected = this.selectedKind = "";
      this.knownHistoryKeys.clear();
      this.update();
    }
    const accounts = gameToolAccounts("history", true);
    const keys = await Promise.all(accounts.map(async account => [account.id, await historyKeyFromGameToolAccount(account)] as const));
    if (!this.isConnected || owner !== gameToolOwner()) return;
    this.knownHistoryKeys = new Map(keys.filter((entry): entry is readonly [string, string] => !!entry[1]));
    const selected = rememberedGameToolAccount("history");
    if (!this.toolAccount || (!isGameToolAccountId(this.toolAccount.id) && isGameToolAccountId(selected?.id)))
      this.toolAccount = selected ?? this.toolAccount;
    else this.toolAccount = getGameToolAccount(this.toolAccount.id, "history") ?? selectedGameToolAccount("history", this.toolAccount.server);
    this.selectAvailableHistory();
    this.update();
  }
  private selectToolAccount(account: GameToolAccount) {
    this.toolAccount = account;
    this.selected = this.selectedKind = this.error = "";
    this.selectAvailableHistory();
    this.update();
  }
  private async reload() {
    try {
      await historyStore.reconcile().catch(() => {
        this.error = this.t("mergeFailed");
      });
      const records = await historyStore.list();
      this.localKeys = new Set(records.map((row) => row.key));
      this.localIdentities = new Map(records.map((row) => [row.key, row.snapshot.source.accountKey]));
      this.cloud.setLocal(records);
      this.records = this.cloud.visibleRecords();
      this.selectAvailableHistory();
    } catch {
      this.error = this.t("errorImportInvalid");
    }
    if (this.isConnected) this.update();
  }
  private async merge(keys: string[], confirmIdentity = false) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    this.update();
    try {
      const owner = this.cloud.ownerId;
      const linked = keys.some((key) => this.cloud.isLinked(key));
      const preferred = keys.find((key) => this.cloud.isLinked(key)) ?? this.selected;
      const record = await historyStore.merge(
        keys,
        preferred,
        this.records,
        confirmIdentity,
        () => this.cloud.ownerId === owner && this.isConnected,
      );
      this.selected = record.key;
      this.selectedKind = "";
      await this.reload();
      if (this.cloud.ownerId === owner) {
        if (linked && !this.cloud.isLinked(record.key)) await this.cloud.setLinked(record.key, true);
        void this.cloud.sync();
      }
    } catch (error) {
      const key =
        error instanceof Error
          ? (
              {
                history_merge_identity: "mergeIdentityError",
                history_merge_server: "mergeServerError",
                history_merge_selection: "mergeSelectionError",
                history_merge_owner_changed: "mergeOwnerChanged",
                history_merge_budget: "mergeBudgetError",
              } as Record<string, string>
            )[error.message]
          : undefined;
      this.error = this.t(key ?? "mergeFailed");
    } finally {
      this.busy = false;
      if (this.isConnected) this.update();
    }
  }
  private async originals(key: string) {
    try {
      const record = this.records.find((row) => row.key === key);
      const cloud = await this.cloud.originals(key);
      const sources = [
        ...(record?.mergeSources ?? []),
        ...cloud.map((row) => ({ snapshot: row.histories[0], histories: row.histories })),
      ];
      if (!sources.length) return;
      const { strToU8, zipSync } = await import("fflate");
      const files: Record<string, Uint8Array> = {};
      for (const [index, source] of sources.entries())
        for (const history of source.histories ?? [source.snapshot]) {
          const value = parseHistory(history);
          files[`${index + 1}-${value.historyKind.replace(/[^a-z0-9-]/giu, "-")}.json`] = strToU8(
            JSON.stringify(value),
          );
        }
      downloadBlob(new Blob([zipSync(files)], { type: "application/zip" }), "haneoka-gacha-originals.zip");
    } catch {
      this.error = this.t("originalExportFailed");
      if (this.isConnected) this.update();
    }
  }
  private source(source: GachaHistoryImportSource) {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT && source !== "saved") return;
    if (source === "gameLog") {
      openGameLogImport(this.view.locale);
      return;
    }
    if (source === "saved") {
      this.view.openAccountPicker();
      return;
    }
    if (source === "adb") {
      void this.adb();
      return;
    }
    if (source === "game") {
      if (inApp()) location.assign(appSaveImportHref(this.view.locale));
      else void this.game();
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.addEventListener(
      "change",
      () => {
        if (input.files?.length) void this.reviewLocalFiles([...input.files]);
      },
      { once: true },
    );
    input.click();
  }
  private async reviewLocalFiles(input: File[] | FileImport) {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    if (this.busy) return;
    const owner = gameToolOwner();
    const account = this.toolAccount;
    const server = account?.server ?? (readReleaseServer() === "jp" ? "jp" : "intl");
    const signal = this.controller.signal;
    this.busy = true;
    this.error = "";
    this.update();
    try {
      const value = Array.isArray(input) ? await inspectFileImport(input, server, signal, true) : input;
      if (owner !== gameToolOwner() || account?.id !== this.toolAccount?.id) return;
      if (value.kind === "history" && account && isGameToolAccountId(account.id)) {
        const actual = gameToolHistoryServer(account);
        const expected = await historyKeyFromGameToolAccount(account);
        for (const history of value.histories) {
          const { server: region, accountKey } = history.source;
          const matched = accountKey && gameToolAccounts("history").find(profile =>
            profile.historyKeys.includes(accountKey) || this.knownHistoryKeys.get(profile.id) === accountKey);
          if ((region === "jp" ? "jp" : "intl") !== account.server || actual && actual !== region ||
            matched && matched.id !== account.id || expected && accountKey && accountKey !== expected && !account.historyKeys.includes(accountKey))
            throw new Error("history_merge_identity");
        }
      }
      const name = value.kind === "history" && account
        ? joinNatural([account.settings?.alias || account.name, account.uid ? "UID " + account.uid : ""], this.view.locale)
        : undefined;
      if (!await reviewFileImport(this.view.locale, value, signal, { action: value.kind, forward: value.kind !== "history", accountName: name })) return;
      if (signal.aborted || owner !== gameToolOwner() || account?.id !== this.toolAccount?.id) return;
      if (value.kind === "history") await this.importFiles(value.histories, false, account);
      else await sendFileImport(this.view.locale, value, fileImportServer(value, server), signal);
    } catch (error) {
      if (!signal.aborted) this.error = error instanceof Error && error.message === "history_merge_identity"
        ? fileImportText(this.view.locale, "accountMismatch") : this.t("errorImportInvalid");
    } finally {
      this.busy = false;
      if (this.isConnected) this.update();
    }
  }
  private async importFiles(files: readonly (File | Extract<FileImport, { kind: "history" }>["histories"][number])[], companion = false, account = this.toolAccount) {
    const owner = gameToolOwner();
    this.busy = true;
    this.error = "";
    this.update();
    try {
      if (files.length > 128 || files.reduce((sum, file) => sum + (file instanceof File ? file.size : 0), 0) > HISTORY_BYTES * 4)
        throw new Error("history_import_invalid");
      const imported: StoredHistory[] = [];
      for (const file of files) {
        if (owner !== gameToolOwner() || !this.isConnected) return;
        if (file instanceof File && (!file.size || file.size > HISTORY_BYTES * 2)) throw new Error("history_import_invalid");
        const record = await historyStore.import(
          file instanceof File ? JSON.parse(await file.text()) : file,
          file instanceof File && companion ? file.name.replace(/\.json$/u, "") : undefined,
        );
        if (account && isGameToolAccountId(account.id)) {
          const historyServer = record.snapshot.source.server;
          const catalog = historyServer === "jp" ? "jp" : "intl";
          const actual = gameToolHistoryServer(account);
          const matched = gameToolAccounts("history").find(profile => this.recordMatches(record, profile));
          if (catalog !== account.server || actual && historyServer !== actual || matched && matched.id !== account.id)
            throw new Error("history_merge_identity");
          await associateGameToolHistory(account, record.key, owner);
        }
        imported.push(record);
        if (account?.id === this.toolAccount?.id && owner === gameToolOwner()) this.selected = record.key;
      }
      if (owner !== gameToolOwner() || !this.isConnected) return;
      if (owner && account?.uid && imported.length)
        await this.cloud.syncImported(imported, owner, true);
      await this.reload();
      void this.cloud.sync();
    } catch (error) {
      this.error = this.t(
        error instanceof Error && error.message === "history_merge_budget" ? "mergeBudgetError" : "errorImportInvalid",
      );
    } finally {
      this.busy = false;
      if (this.isConnected) this.update();
    }
  }
  private async game(key?: string) {
    if (this.busy) return;
    try {
      const target = this.toolAccount;
      const result = await appAccountCall("gachaHistory", target?.uid ? { account: `${target.server}-${target.uid}` } : key ? { key } : {}, (accounts) =>
        chooseAppAccount(this.view.locale, accounts),
      );
      if (result?.files.length) {
        const account = result.key ? await captureGameToolSaveByKey(result.key, "history").catch(() => undefined) : target;
        if (account && this.toolAccount?.id === target?.id) this.selectToolAccount(account);
        await this.importFiles(
          result.files.map((file) => new File([file.text], file.name, { type: "application/json" })),
          true,
          account,
        );
      }
    } catch (error) {
      const kind = gameHistoryErrorKey(error);
      this.error = this.t(kind);
      if (this.isConnected) {
        this.update();
        const goToAccount = inApp() && (kind === "errorMissingSession" || kind === "errorSessionExpired");
        snackbar(this.error, { error: true, action: goToAccount ? {
          label: clientText(this.view.locale, "account.page.openSaveImport", "Import a save in Account"),
          run: () => location.assign(appSaveImportHref(this.view.locale)),
        } : { label: this.t("readHelp"), run: () => { if (this.isConnected) this.view.openReadHelp(); } } });
      }
    }
  }
  private async adb() {
    if (!this.usb || this.busy) return;
    this.busy = true;
    this.error = "";
    this.update();
    try {
      const files = await readCompanionHistory(this.usb.createUsbReader(), this.controller.signal);
      if (files) await this.importFiles(files, true);
    } catch {
      if (!this.controller.signal.aborted) this.error = this.t("errorImportInvalid");
    } finally {
      this.busy = false;
      if (this.isConnected) this.update();
    }
  }
  private async loadCatalog() {
    const current = this.records.find((row) => row.key === this.selected);
    const server = current?.snapshot.source.server === "jp" ? "jp" : "intl";
    if (this.catalogRequests.has(server)) return;
    this.catalogRequests.add(server);
    this.catalogErrors.delete(server);
    this.update();
    try {
      const pin = historyObject(
        await fetchJson<unknown>(`/api/v1/servers/${server}/release?projection=identity`, {
          signal: this.controller.signal,
        }),
      );
      if (pin.server !== server || typeof pin.releaseId !== "string" || !/^r-[a-f0-9]{20}$/u.test(pin.releaseId))
        throw new Error("history_catalog");
      const [gachaValue, cards, supports, items, marks, baseTopUp] = await Promise.all(
        ["gacha", "cards", "support-cards", "items", "ui-marks", `shop/${historyBaseTopUpId(server)}`].map((name) => {
          const value = fetchJson<unknown>(
            withUiMarksProjection(`/api/v1/servers/${server}/${name}?release=${pin.releaseId}`),
            {
              signal: this.controller.signal,
            },
          );
          return name.startsWith("shop/") ? value.catch(() => undefined) : value;
        }),
      );
      const gacha = historyObject(gachaValue),
        metadata = historyObject(gacha.history);
      if (metadata.schema !== "haneoka-gacha-history-data-v1") throw new Error("history_catalog");
      this.catalog = {
        schema: "haneoka-gacha-history-page-v1",
        variants: {
          ...this.catalog?.variants,
          [server]: {
            server,
            exchanges: historyObject(metadata.exchanges),
            metadata,
            pools: historyObject(gacha.entries),
            cards: historyObject(cards),
            supports: historyObject(supports),
            items: historyObject(historyObject(items).items),
            marks: historyObject(marks),
            baseTopUp: historyObject(baseTopUp),
          },
        },
      };
      this.configureReconciliation();
      await this.reload();
    } catch {
      this.catalogErrors.set(server, this.t("errorCatalogUnavailable"));
    } finally {
      this.catalogRequests.delete(server);
      if (this.isConnected) this.update();
    }
  }
  private update() {
    const view = this.view;
    if (!view) return;
    const visible = this.visibleRecords();
    view.scopedGameAccount = isGameToolAccountId(this.toolAccount?.id);
    view.scopedGameRead = !!this.toolAccount?.uid;
    const current = visible.find((row) => row.key === this.selected),
      snapshot = current?.histories?.find((row) => row.historyKind === this.selectedKind) ?? current?.snapshot;
    const server = snapshot?.source.server === "jp" ? "jp" : "intl";
    const source = this.catalog?.variants[server];
    const catalog: HistoryCatalogData | undefined =
      source?.metadata.schema === "haneoka-gacha-history-data-v1" ? source : undefined;
    if (this.isConnected) {
      setGameToolAccountAction({
        tool: "history", locale: view.locale, account: this.toolAccount,
        legacyServers: (["jp", "intl"] as const).filter(server => this.unassignedHistory(legacyToolAccount(server, "history")).length > 0),
        onSelect: account => this.selectToolAccount(account),
      }, view);
      if (this.toolAccount && isGameToolAccountId(this.toolAccount.id) && this.unassignedHistory(this.toolAccount).length)
        setAppBarActions(view, "gacha-history-assignment", iconButton({
          icon: "link", label: clientText(view.locale, "account.page.toolAccounts.assignHistory", "Assign gacha history"),
          onClick: () => { if (this.toolAccount) void this.assignHistory(this.toolAccount); },
        }));
      else clearAppBarActions(view, "gacha-history-assignment");
    }
    view.accounts = visible.map((row) => {
      let first = Infinity,
        last = -Infinity;
      for (const history of row.histories ?? [row.snapshot])
        for (const batch of history.batches)
          if (batch.executedAt !== null) {
            first = Math.min(first, batch.executedAt);
            last = Math.max(last, batch.executedAt);
          }
      const date = (value: number) => formatDate(view.locale, value * 1000);
      return {
        key: row.key,
        server: row.snapshot.source.server,
        serverLabel: this.t(
          { jp: "regionJp", "global-hmt": "regionHmt", "global-en": "regionEn", "global-kr": "regionKo" }[
            row.snapshot.source.server
          ],
        ),
        label: formatDate(view.locale, row.snapshot.queriedAt, { time: true }),
        identity: this.localKeys.has(row.key) ? this.localIdentities.get(row.key) : row.snapshot.source.accountKey,
        canMerge: true,
        local: this.cloud.hasLocal(row.key),
        sourceCount: row.mergeSources?.length || row.aliases?.length || 0,
        batches: (row.histories ?? [row.snapshot]).reduce((count, history) => count + history.batches.length, 0),
        range: Number.isFinite(first) ? `${date(first)} – ${date(last)}` : undefined,
      };
    });
    view.selectedAccountKey = this.selected;
    view.historyKinds = (current?.histories ?? (snapshot ? [snapshot] : [])).map((row) => row.historyKind);
    view.selectedHistoryKind = snapshot?.historyKind ?? "";
    const currencyCode =
      snapshot?.source.server === "jp"
        ? "JPY"
        : snapshot?.source.server === "global-en"
          ? "USD"
          : snapshot?.source.server === "global-kr"
            ? "KRW"
            : "TWD";
    view.currencyConversion = this.conversion ?? historyDefaultGemConversion(catalog, currencyCode);
    view.gemItems = { free: historyItemArt(catalog, 1, view.locale), paid: historyItemArt(catalog, 2, view.locale) };
    view.pools = catalog
      ? historyPoolViews(
          catalog,
          view.locale,
          (key) => clientText(view.locale, `catalog.recruitments.types.${key}`, key),
          snapshot,
        )
      : [];
    view.batches = snapshot ? historyBatchViews(snapshot, this.selected, catalog, view.locale, this.t("unknown")) : [];
    view.historyLoaded = !!snapshot;
    view.busy = this.busy;
    view.error = this.error;
    view.canImport = SHOW_LOCAL_GAME_SAVE_IMPORT || this.records.length > 0;
    view.canExport = !!snapshot;
    view.canRefresh = inApp() && !!snapshot;
    view.importSources = [
      ...(SHOW_LOCAL_GAME_SAVE_IMPORT ? ["gameLog" as const] : []),
      ...(SHOW_LOCAL_GAME_SAVE_IMPORT && inApp() ? ["game" as const] : []),
      ...(this.records.length ? ["saved" as const] : []),
      ...(SHOW_LOCAL_GAME_SAVE_IMPORT ? ["files" as const] : []),
      ...(SHOW_LOCAL_GAME_SAVE_IMPORT && this.usb?.usbAvailable() ? ["adb" as const] : []),
    ];
    view.showAppLink = SHOW_LOCAL_GAME_SAVE_IMPORT && !inApp();
    view.catalogLoading = this.catalogRequests.has(server);
    view.catalogError =
      this.catalogErrors.get(server) || (snapshot?.batches.length && !catalog ? this.t("errorCatalogUnavailable") : "");
    view.canRetryCatalog = true;
    Object.assign(view, {
      cloudSignedIn: !!this.cloud.ownerId,
      cloudBusy: this.cloud.busy,
      cloudLinked: this.cloud.isLinked(this.selected),
      cloudRefreshPending: this.cloud.refreshPending(this.selected),
      cloudErrorCode: this.cloud.errorCode,
    });
  }
}
if (!customElements.get("gacha-history-workspace"))
  customElements.define("gacha-history-workspace", GachaHistoryWorkspace);
