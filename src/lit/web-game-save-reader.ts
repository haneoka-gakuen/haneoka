// L3 — GEB
// Input: Browser files, readable device sources, account import receipts and private cloud saves.
// Output: Account-scoped save updates, per-section results and retries from the account page.
// Pos: [Map](L2-2.md); web counterpart of the App's save list.
// Effects/Dependencies: IndexedDB, optional WebUSB and private save snapshots.
import { LitElement, html, nothing } from "lit";
import "@material/web/switch/switch.js";
import { ANDROID_CHANNELS, readAndroidFiles } from "@haneoka/game-data-exporter";
import { clientText } from "../i18n/client";
import { APP_IMPORT_GUIDE_ID, appCall, appSupports, type DeviceSave } from "../lib/app-bridge";
import { preferredLocale } from "./shared/catalog";
import { readReleaseServer } from "../lib/release-server";
import { snackbar } from "../lib/snackbar";
import { icon } from "./ui/icon";
import { iconButton } from "./ui/controls";
import { accordion } from "./ui/accordion";
import { gameHistoryGuide } from "./ui/game-history-help";
import { modal } from "./ui/modal";
import { inspectFileImport, type FileImport } from "../lib/save-workspace/file-import";
import { sendFileImport, takeFileImport } from "../lib/save-workspace/file-import-transfer";
import { fileImportServer, reviewFileImport } from "./shared/file-import-review";
import { renderLocalSaveSourcePicker } from "./shared/local-save-source-picker";
import { GAME_TOOL_ACCOUNTS_CHANGED, gameToolOwner, refreshGameToolAccounts } from "../lib/game-tool-account-store";
import { saveRecords, type StoredSave } from "../lib/save-workspace/snapshot";
import { listCloudGameSaves, openCloudGameSave, uploadCloudGameSave, type CloudGameSave } from "../lib/save-workspace/cloud";
import { browserImportPreferences, GAME_IMPORT_PREFERENCES_CHANGED, onlineImportPreferences, setBrowserImportPreferences } from "../lib/save-workspace/import-preferences";
import { gameLogImportLabel, openGameLogImport, SHOW_LOCAL_GAME_SAVE_IMPORT } from "./shared/game-log-entry";

import { gameSaveSlot } from "../lib/save-workspace/schema";
import { profileRegion } from "../lib/game-records";
import { formatDate } from "../lib/date-format";
import type { AccountUpdate, AccountUpdatePart, AccountUpdateSource } from "../lib/save-workspace/account-update";
import { separator } from "../lib/natural-text";
interface UpdateTarget {
  slot: string;
  owner: string | null;
  server: "jp" | "intl";
  historyOnly: boolean;
}

export class WebGameSaveReader extends LitElement {
  static properties = { native: { type: Boolean }, deviceSaves: { attribute: false } };
  declare native: boolean;
  declare deviceSaves: DeviceSave[];
  private deviceSlots = new Map<string, string>();
  private local = new Map<string, StoredSave>();
  private reports = new Map<string, AccountUpdate | undefined>();
  private loadedOwner: string | null = null;
  private target?: UpdateTarget;
  private cloud: CloudGameSave[] = [];
  private source = false;
  private usbChoice = false;
  private guideSections = new Set<string>();
  private usb?: typeof import("@haneoka/game-data-exporter/webusb");
  private busy = false;
  private abort = new AbortController();
  private generation = 0;
  private options() {
    return browserImportPreferences(gameToolOwner());
  }
  private setOption(key: keyof ReturnType<typeof browserImportPreferences>, enabled: boolean) {
    setBrowserImportPreferences(gameToolOwner(), { [key]: enabled });
    this.requestUpdate();
  }
  private changed = () => {
    if (this.loadedOwner !== gameToolOwner()) {
      this.local.clear();
      this.cloud = [];
      this.reports.clear();
      this.requestUpdate();
    }
    void this.reload();
  };
  private preferencesChanged = () => this.requestUpdate();
  constructor() {
    super();
    this.native = false;
    this.deviceSaves = [];
  }
  createRenderRoot() { return this; }
  protected firstUpdated() {
    if (location.hash === `#${APP_IMPORT_GUIDE_ID}`) this.querySelector(`#${APP_IMPORT_GUIDE_ID}`)?.scrollIntoView();
  }
  connectedCallback() {
    super.connectedCallback();
    this.abort = new AbortController();
    window.addEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.changed);
    window.addEventListener("haneoka-save-import-complete", this.changed);
    window.addEventListener(GAME_IMPORT_PREFERENCES_CHANGED, this.preferencesChanged);
    void refreshGameToolAccounts().then(async () => {
      if (!this.isConnected) return;
      this.changed();
      const owner = gameToolOwner();
      await this.run(async () => {
        const received = await takeFileImport("account");
        if (this.isConnected && received?.kind === "save") await this.review(received, owner);
      });
    });
    if ("usb" in navigator)
      void import("@haneoka/game-data-exporter/webusb").then(module => { this.usb = module; this.requestUpdate(); }).catch(() => {});
  }
  disconnectedCallback() {
    this.abort.abort();
    window.removeEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.changed);
    window.removeEventListener("haneoka-save-import-complete", this.changed);
    window.removeEventListener(GAME_IMPORT_PREFERENCES_CHANGED, this.preferencesChanged);
    super.disconnectedCallback();
  }
  private t(key: string, fallback: string) { return clientText(preferredLocale(), `account.page.toolAccounts.${key}`, fallback); }
  protected updated(changed: Map<PropertyKey, unknown>) {
    if (this.native && changed.has("deviceSaves")) void this.indexDevices();
  }
  private async indexDevices() {
    const saves = this.deviceSaves;
    const { nativeAccountSlot } = await import("../lib/save-workspace/native-update");
    const slots = await Promise.all(saves.map(async save => {
      const region = profileRegion(save.profileId);
      if (!region || (save.server && save.server !== (region === "jp" ? "jp" : "intl"))) return undefined;
      return [save.key, await nativeAccountSlot(save)] as const;
    }));
    if (!this.isConnected || saves !== this.deviceSaves) return;
    this.deviceSlots = new Map(slots.filter(row => row !== undefined));
    this.requestUpdate();
    await this.reload();
  }
  private async reload() {
    if (!this.isConnected) return;
    const iteration = ++this.generation, owner = gameToolOwner();
    const [local, cloud] = await Promise.all([
      saveRecords("list").catch(() => []),
      owner ? listCloudGameSaves(owner).catch(() => []) : Promise.resolve([]),
    ]);
    const bySlot = new Map<string, StoredSave>();
    for (const [slot, row] of await Promise.all(local.map(async row => [await gameSaveSlot(row.snapshot), row] as const))) {
      const known = bySlot.get(slot);
      if (!known || (row.snapshot.savedAt ?? row.importedAt) >= (known.snapshot.savedAt ?? known.importedAt))
        bySlot.set(slot, row);
    }
    const slots = new Set([...this.deviceSlots.values(), ...bySlot.keys(), ...cloud.map(row => row.id)]);
    const { getAccountUpdate } = await import("../lib/save-workspace/account-update");
    const reports = await Promise.all([...slots].map(async slot => [slot, await getAccountUpdate(owner, slot)] as const));
    if (!this.isConnected || iteration !== this.generation || owner !== gameToolOwner()) return;
    this.reports = new Map(reports);
    this.loadedOwner = owner;
    this.local = bySlot;
    this.cloud = cloud;
    this.requestUpdate();
  }
  private async accept(records: Extract<FileImport, { kind: "save" }>["records"], source: AccountUpdateSource,
    owner: string | null, target?: UpdateTarget) {
    if (owner !== gameToolOwner()) throw new Error("account_changed");
    const options = (target && this.reports.get(target.slot)?.options) ?? await onlineImportPreferences(owner);
    const { updateAccountSave } = await import("../lib/save-workspace/account-update");
    const matching = target
      ? (await Promise.all(records.map(async record => await gameSaveSlot(record.snapshot) === target.slot ? record : undefined)))
        .filter(record => record !== undefined)
      : records;
    if (!matching.length) throw new Error("save_account_mismatch");
    let older = false;
    for (const record of matching) {
      this.abort.signal.throwIfAborted();
      const update = await updateAccountSave(record, options, owner, source, { expectedSlot: target?.slot });
      older ||= Object.values(update.parts).includes("older");
    }
    await this.reload();
    if (older && owner === gameToolOwner()) snackbar(this.t("updateSave.older", "Save is older. Current data kept."));
  }
  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true; this.requestUpdate();
    try { await action(); }
    catch (error) {
      if (!this.abort.signal.aborted) {
        const message = error instanceof Error ? error.message : "";
        const label = message === "save_account_mismatch" ? this.t("updateSave.mismatch", "Choose a file for this game account and server")
          : message === "account_changed" ? this.t("gameLog.accountChanged", "The signed-in account changed")
          : this.t("saveReadFailed", "Could not read game save");
        snackbar(label, { error: true });
      }
    } finally {
      this.busy = false; this.requestUpdate();
    }
  }
  private async review(value: FileImport, owner: string | null, source: AccountUpdateSource = { kind: "files" }) {
    const locale = preferredLocale();
    const signal = this.abort.signal;
    if (owner !== gameToolOwner()) throw new Error("account_changed");
    if (!await reviewFileImport(locale, value, signal, { action: value.kind, forward: value.kind !== "save" })) return;
    if (signal.aborted || owner !== gameToolOwner()) return;
    if (value.kind === "save") await this.accept(value.records, source, owner);
    else await sendFileImport(locale, value, fileImportServer(value, readReleaseServer() === "jp" ? "jp" : "intl"), signal);
  }
  private files = (event: Event) => {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    const input = event.currentTarget as HTMLInputElement;
    const files = [...input.files ?? []], target = this.target;
    this.target = undefined;
    input.value = "";
    if (!files.length) return;
    if (input.dataset.source === "log") {
      if (target) void this.run(async () => this.updateLog(await files[0]!.text(), target, { kind: "log" }));
      return;
    }
    const source = { kind: input.dataset.source === "folder" ? "folder" : "files" } as const;
    const server = target?.server ?? (readReleaseServer() === "jp" ? "jp" : "intl");
    const owner = target ? target.owner : gameToolOwner();
    void this.run(async () => {
      if (target || source.kind === "folder") {
        const { importSaves } = await import("../lib/save-workspace/import");
        const records = await importSaves(files, server, this.abort.signal);
        if (target) await this.accept(records, source, owner, target);
        else await this.review({ kind: "save", records }, owner, source);
      } else await this.review(await inspectFileImport(files, server, this.abort.signal), owner);
    });
  };
  private pick(kind: "files" | "folder" | "log", target?: UpdateTarget) {
    this.target = target;
    this.querySelector<HTMLInputElement>(`[data-source="${kind}"]`)?.click();
  }
  private select(source: "files" | "folder" | "adb") {
    this.source = false;
    if (source === "adb") this.usbChoice = true;
    else this.pick(source);
    this.requestUpdate();
  }
  private readUsb(channel: typeof ANDROID_CHANNELS[number], target?: UpdateTarget) {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    const owner = target ? target.owner : gameToolOwner();
    const reader = this.usb?.createUsbReader();
    if (!reader) return;
    this.usbChoice = false;
    void this.run(async () => {
      const files = await readAndroidFiles(reader, channel.packageId, this.abort.signal);
      if (files?.length) {
        const { importSaves } = await import("../lib/save-workspace/import");
        const records = await importSaves(files, channel.server, this.abort.signal);
        const source = { kind: "adb", packageId: channel.packageId } as const;
        if (target) await this.accept(records, source, owner, target);
        else await this.review({ kind: "save", records }, owner, source);
      }
    });
  }
  private async updateLog(text: string, target: UpdateTarget, source: AccountUpdateSource) {
    const { owner, slot, historyOnly } = target;
    if (!owner || owner !== gameToolOwner()) throw new Error("account_changed");
    const [{ latestGameLogSession }, { importGameLogAccount, readGameLogAccount }] = await Promise.all([
      import("../lib/save-workspace/device-log"), import("../lib/save-workspace/game-log-import"),
    ]);
    const session = latestGameLogSession(text);
    if (!session) throw new Error("game_log_no_session");
    const options = this.reports.get(slot)?.options ?? await onlineImportPreferences(owner);
    const result = await readGameLogAccount(session, owner, this.abort.signal, historyOnly || options.history);
    const { update } = await importGameLogAccount(result, options, owner, slot, historyOnly, source);
    await this.reload();
    if (owner === gameToolOwner() && Object.values(update.parts).includes("older"))
      snackbar(this.t("updateSave.older", "Save is older. Current data kept."));
  }
  private updateSave(slot: string, server: "jp" | "intl", historyOnly = false) {
    if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
    const target = { slot, server, owner: this.loadedOwner, historyOnly };
    if (target.owner !== gameToolOwner()) return;
    const report = this.reports.get(slot);
    const source = historyOnly ? report?.historySource ?? report?.source : report?.source;
    const device = !historyOnly && this.native &&
      this.deviceSaves.find(save => this.deviceSlots.get(save.key) === slot && save.canRefresh);
    if (target.owner && appSupports("gameLogV1") && (device || source?.kind === "log-app")) {
      const owner = target.owner;
      void this.run(async () => {
        const { updateAppLogAccount, updateNativeAccount } = await import("../lib/save-workspace/native-update");
        const options = report?.options ?? await onlineImportPreferences(owner);
        const update = device ? await updateNativeAccount(device, owner, options, false, this.abort.signal)
          : await updateAppLogAccount(slot, owner, options, historyOnly, this.abort.signal);
        await this.reload();
        if (owner === gameToolOwner() && Object.values(update.parts).includes("older"))
          snackbar(this.t("updateSave.older", "Save is older. Current data kept."));
      });
      return;
    }
    if (!historyOnly && source?.kind === "adb" && this.usb?.usbAvailable()) {
      const channel = ANDROID_CHANNELS.find(ch => ch.packageId === source.packageId);
      if (channel) { this.readUsb(channel, target); return; }
    }
    if (source?.kind === "log-usb" && this.usb?.usbAvailable()) {
      const reader = this.usb.createUsbReader();
      void this.run(async () => {
        const { readAndroidGameLog } = await import("../lib/save-workspace/device-log");
        try {
          if (!await reader.open(this.abort.signal)) return;
          const log = await readAndroidGameLog(reader, this.abort.signal, source.packageId);
          if (!log) throw new Error("game_log_empty");
          await this.updateLog(log.text, target, { kind: "log-usb", packageId: log.packageId });
        } finally { await reader.close().catch(() => {}); }
      });
      return;
    }
    this.pick(historyOnly || (target.owner && source?.kind.startsWith("log")) ? "log" : source?.kind === "folder" ? "folder" : "files", target);
  }
  private renderResults(report: AccountUpdate, server: "jp" | "intl") {
    const labels: Record<AccountUpdatePart, string> = {
      team: this.t("gameLog.cardInventory", "Card inventory"), songs: this.t("updateSave.songs", "Song results"),
      history: this.t("gameLog.gachaHistory", "Gacha History"), save: this.t("syncSave", "Sync game save"),
      link: this.t("gameLog.linkAccount", "Link game account"),
    };
    return html`<dl class="spec-list">${(Object.keys(labels) as AccountUpdatePart[]).map(part => {
      const state = report.parts[part];
      if ((part === "save" || part === "link") && state === "off") return nothing;
      return html`<div data-update-part=${part}><dt>${labels[part]}</dt>
        <dd class="cluster">${this.t(`updateSave.${state}`, state)}
          ${["failed", "local-failed", "source-failed"].includes(state) ? html`<button type="button"
            class="button button--text" data-retry-part=${part} ?disabled=${this.busy}
            @click=${() => {
              if (state === "source-failed") { this.updateSave(report.slot, server, true); return; }
              const owner = this.loadedOwner;
              void this.run(async () => {
                const { retryAccountUpdate } = await import("../lib/save-workspace/account-update");
                await retryAccountUpdate(owner, report.slot, part);
                await this.reload();
              });
            }}>${this.t("updateSave.retry", "Retry")}</button>` : nothing}
        </dd></div>`;
    })}</dl>`;
  }
  private open(id: string, local?: StoredSave, cloud?: CloudGameSave) {
    const owner = gameToolOwner();
    const open = (record: StoredSave) => location.assign(`/${preferredLocale()}/saves/#${encodeURIComponent(record.id)}`);
    if (cloud && owner && (!local || Date.parse(cloud.updatedAt ?? cloud.savedAt ?? "") > Date.parse(local.importedAt)
      || Date.parse(cloud.savedAt ?? "") > Date.parse(local.snapshot.savedAt ?? ""))) {
      void this.run(async () => {
        const record = await openCloudGameSave(id, owner);
        if (this.isConnected && owner === gameToolOwner()) open(record);
      });
    } else if (local) open(local);
  }
  private renderImportGuide(locale: string) {
    const t = (key: string) => clientText(locale, `account.page.appImportGuide.${key}`, "");
    const steps = (keys: string[]) => html`
      <ol class="stack stack--tight md-body-medium">${keys.map(key => html`<li>${t(key)}</li>`)}</ol>
    `;
    const details = (key: string, glyph: string, stepKeys: string[], links: unknown = nothing) => accordion({
      id: `${APP_IMPORT_GUIDE_ID}-${key}`,
      label: t(`${key}Title`),
      leading: icon(glyph, 20),
      expanded: this.guideSections.has(key),
      onExpandedChange: expanded => {
        if (expanded) this.guideSections.add(key);
        else this.guideSections.delete(key);
        this.requestUpdate();
      },
      content: html`<div class="stack">${steps(stepKeys)}${links}</div>`,
    });
    return html`
      <section id=${APP_IMPORT_GUIDE_ID} class="stack" aria-labelledby="game-save-import-title">
        <h3 id="game-save-import-title" class="detail-section-title">${icon("install_mobile", 22)}${t("title")}</h3>
        <div class="row row--wrap">
          <a class="button button--filled" href=${`/${locale}/download/`}>${icon("download", 18)}${t("download")}</a>
        </div>
        ${gameHistoryGuide(key => clientText(locale, `catalog.gachaHistory.${key}`, ""))}
        ${details("android", "phone_android", [
          "android1", "developer1", "developer2", "android2", "android3", "android4", "android5", "android6", "android7", "android8",
        ], html`
          <div class="row row--wrap">
            <a class="button button--text" href="https://shizuku.rikka.app/download/" target="_blank" rel="noopener noreferrer">${t("shizukuDownload")}</a>
            <a class="button button--text" href="https://shizuku.rikka.app/guide/setup/" target="_blank" rel="noopener noreferrer">${t("shizukuSetup")}</a>
            <a class="button button--text" href="https://developer.android.com/studio/debug/dev-options" target="_blank" rel="noopener noreferrer">${t("developerDocs")}</a>
          </div>
        `)}
        ${details("usb", "usb", ["developer1", "developer2", "usb1", "usb2", "usb3", "usb4"])}
        ${details("ios", "phone_iphone", ["ios1", "ios2"], html`
          <div class="row row--wrap">
            <a class="button button--text" href="https://support.apple.com/108796" target="_blank" rel="noopener noreferrer">${t("appleBackupMac")}</a>
            <a class="button button--text" href="https://support.apple.com/108967" target="_blank" rel="noopener noreferrer">${t("appleBackupWindows")}</a>
          </div>
        `)}
        ${details("files", "folder_open", ["files1", "files2"])}
        ${details("after", "check_circle", ["after1", "after2", "after3"])}
      </section>
    `;
  }
  render() {
    const locale = preferredLocale();
    const title = this.t(this.native ? "cloudSaves" : "browserSaves", this.native ? "Cloud game saves" : "Game saves");
    const read = this.t("readSave", "Read game save");
    const options = this.options();
    const devices = new Map(this.deviceSaves.map(save => [this.deviceSlots.get(save.key) ?? `device:${save.key}`, save]));
    const ids = new Set([...this.local.keys(), ...this.cloud.map(row => row.id)]);
    const rows = (entries: string[]) => entries.length ? html`<ul class="detail-object-list" role="list">${entries.map(id => {
        const local = this.local.get(id);
        const device = devices.get(id);
        const cloud = this.cloud.find(row => row.id === id);
        const server = cloud?.server ?? local?.snapshot.server ?? (profileRegion(device?.profileId ?? "") === "jp" ? "jp" : "intl");
        const profile = local?.profile ?? cloud?.profile;
        const report = this.reports.get(id);
        const webUpdated = [report?.updatedAt, cloud?.updatedAt].filter(Boolean).sort().at(-1) ?? local?.importedAt ?? cloud?.savedAt;
        const captured = Math.max(Date.parse(local?.snapshot.savedAt ?? "") || 0, Date.parse(cloud?.savedAt ?? "") || 0);
        const hasWebSave = Boolean(local || cloud);
        const openDevice = !!device && (!hasWebSave || (captured || Date.parse(webUpdated ?? "") || 0) <= (device.savedAt ?? 0));
        const updated = openDevice ? device.savedAt : webUpdated;
        const open = (native: boolean) => native && device
          ? void appCall("openGameAccount", { key: device.key, fromAccount: true }) : this.open(id, local, cloud);
        const uid = device?.profileId || profile?.uid || String(local?.snapshot.player._profileId ?? "");
        const region = profileRegion(uid);
        const rank = openDevice ? device.rank : profile?.rank;
        const canUpdate = SHOW_LOCAL_GAME_SAVE_IMPORT && (!device || this.deviceSlots.get(device.key) === id) && region && ((region === "jp") === (server === "jp"));
        return html`<li class="stack stack--tight" data-save-slot=${id}><div class="row row--wrap">
          <button class="detail-object" type="button" data-open-save=${openDevice ? "native" : "web"} ?disabled=${this.busy} @click=${() => open(openDevice)}>
            <span class="account-avatar">${icon(openDevice ? "sports_esports" : cloud ? "cloud_done" : "save", 20)}</span>
            <span>${(openDevice ? device.name : profile?.name || cloud?.label || local?.label) || uid || title}<small class="md-body-small">
              ${[device?.region || profile?.region || (server === "jp" ? "JP" : "Global"), rank ? clientText(locale, "account.page.gameRank", "Rank {value}", { value: rank }) : "",
                uid ? `UID ${uid}` : "", report ? "" : cloud ? this.t("updateSave.cloud", "Synced") : this.t("updateSave.local", "Saved on this device")].filter(Boolean).join(separator())}</small>
              ${updated != null ? html`<small class="md-body-small">${clientText(locale, "account.page.toolAccounts.updateSave.updated",
                "Last updated {date}", { date: formatDate(locale, updated, { time: true }) })}</small>` : nothing}
            </span>
          </button>
          ${device && hasWebSave ? html`<button class="button button--text" type="button" data-open-other=${openDevice ? "web" : "native"}
            ?disabled=${this.busy} @click=${() => open(!openDevice)}>
            ${openDevice ? this.t("updateSave.web", "Web save") : this.t("updateSave.device", "App save")}
          </button>` : nothing}
          ${canUpdate ? html`<button class="button button--tonal" type="button" data-update-save ?disabled=${this.busy || !this.reports.has(id) || this.loadedOwner !== gameToolOwner()}
            @click=${() => this.updateSave(id, server)}>${this.t("updateSave.action", "Update save")}</button>` : nothing}
          ${!this.native && ((!report && !cloud) || report?.parts.save === "local") && local && gameToolOwner() ? iconButton({ icon: "cloud_upload", label: this.t("syncSave", "Sync game save"),
            disabled: this.busy, onClick: () => void this.run(async () => {
              const owner = this.loadedOwner;
              if (!owner || owner !== gameToolOwner()) throw new Error("account_changed");
              if (report) {
                const { syncAccountSave } = await import("../lib/save-workspace/account-update");
                await syncAccountSave(owner, id);
              } else if (!await uploadCloudGameSave(local, owner)) throw new Error("save_sync_failed");
              await this.reload();
            }) }) : nothing}
        </div>${report ? this.renderResults(report, server) : nothing}</li>`;
      })}</ul>` : nothing;
    const inputs = SHOW_LOCAL_GAME_SAVE_IMPORT ? html`<input hidden type="file" data-source="log" accept=".log,text/plain" @change=${this.files} />
      <input hidden type="file" data-source="files" multiple @change=${this.files} />
      <input hidden type="file" data-source="folder" webkitdirectory multiple @change=${this.files} />` : nothing;
    if (this.native) {
      const cloudOnly = this.cloud.filter(record => !devices.has(record.id)).map(record => record.id);
      return html`<div id="browser-game-saves" class="stack" aria-busy=${String(this.busy)}>
        ${rows([...devices.keys()])}
        ${cloudOnly.length ? html`<h3 class="detail-section-title">${title}</h3>${rows(cloudOnly)}` : nothing}
        ${inputs}
      </div>`;
    }
    return html`<section id="browser-game-saves" class="surface stack account-block" aria-busy=${String(this.busy)}>
      <div class="row row--between row--wrap">
        <h2 class="detail-section-title">${icon("save", 22)}${title}</h2>
        ${SHOW_LOCAL_GAME_SAVE_IMPORT ? html`<button class="button button--tonal" type="button" ?disabled=${this.busy}
          @click=${() => openGameLogImport(locale)}>${icon("login", 18)}${gameLogImportLabel(locale)}</button>` : nothing}
        ${SHOW_LOCAL_GAME_SAVE_IMPORT ? html`
          <div class="row row--wrap">
            <a class="button button--filled" href=${`#${APP_IMPORT_GUIDE_ID}`}>
              ${icon("install_mobile", 18)}${clientText(locale, "account.page.appImportGuide.open", "Import with the Haneoka App")}
            </a>
            <button class="button button--tonal" type="button" ?disabled=${this.busy}
              @click=${() => { this.source = true; this.requestUpdate(); }}>${icon("download", 18)}${read}</button>
          </div>
        ` : nothing}
      </div>
      ${rows([...ids])}
      <ul class="detail-object-list" role="list">
        ${([
          ["save", this.t("syncSave", "Sync game save"), "cloud_upload"],
          ["team", clientText(locale, "account.page.autoTeam", "Automatically import cards"), "groups"],
          ["songs", clientText(locale, "account.page.autoSongs", "Automatically import song progress"), "checklist"],
          ["history", clientText(locale, "account.page.toolAccounts.gameLog.gachaHistory", "Gacha History"), "history"],
          ["link", clientText(locale, "account.page.toolAccounts.gameLog.linkAccount", "Link game account"), "link"],
        ] as const).map(([key, label, glyph]) => html`<li><label class="detail-object row row--between">
          ${icon(glyph, 20)} <span>${label}</span>
          <md-switch .selected=${options[key]} icons aria-label=${label} ?disabled=${this.busy}
            @change=${(event: Event) => this.setOption(key, (event.currentTarget as HTMLElement & { selected: boolean }).selected)}></md-switch>
        </label></li>`)}
      </ul>
      ${SHOW_LOCAL_GAME_SAVE_IMPORT ? this.renderImportGuide(locale) : nothing}
      ${inputs}
      ${this.source ? renderLocalSaveSourcePicker({
        locale, title: read, sources: this.usb?.usbAvailable() ? ["files", "folder", "adb"] as const : ["files", "folder"] as const,
        onSelect: source => this.select(source), onClose: () => { this.source = false; this.requestUpdate(); },
      }) : nothing}
      ${this.usbChoice ? html`<dialog class="dialog" aria-label=${read} ${modal(() => { this.usbChoice = false; this.requestUpdate(); })}>
        <header class="dialog__header"><h2>${icon("usb", 22)}${read}</h2></header>
        <div class="dialog__body stack">${ANDROID_CHANNELS.map((channel, index) => html`
          <button class="button button--tonal" type="button" @click=${() => this.readUsb(channel)}>
            ${icon("sports_esports", 20)}${["Global", "Global (Google Play)", "JP"][index]}
          </button>`)}</div>
      </dialog>` : nothing}
    </section>`;
  }
}
if (!customElements.get("web-game-save-reader")) customElements.define("web-game-save-reader", WebGameSaveReader);
