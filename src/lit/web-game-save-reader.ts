// L3 — GEB
// Input: Browser file and USB reads, device saves and private cloud metadata.
// Output: The account page's reusable save list and import controls.
// Pos: [Map](L2-2.md); web counterpart of the App's save list.
// Effects/Dependencies: IndexedDB, optional WebUSB and private save snapshots.
import { LitElement, html, nothing } from "lit";
import "@material/web/switch/switch.js";
import { ANDROID_CHANNELS, readAndroidFiles } from "@haneoka/game-data-exporter";
import { clientText } from "../i18n/client";
import { APP_IMPORT_GUIDE_ID, type DeviceSave } from "../lib/app-bridge";
import { preferredLocale } from "./shared/catalog";
import { readReleaseServer } from "../lib/release-server";
import { snackbar } from "../lib/snackbar";
import { icon } from "./ui/icon";
import { iconButton } from "./ui/controls";
import { accordion } from "./ui/accordion";
import { modal } from "./ui/modal";
import { renderLocalSaveSourcePicker } from "./shared/local-save-source-picker";
import { GAME_TOOL_ACCOUNTS_CHANGED, gameToolOwner, refreshGameToolAccounts } from "../lib/game-tool-account-store";
import { saveRecords, type StoredSave } from "../lib/save-workspace/snapshot";
import { listCloudGameSaves, openCloudGameSave, storeImportedGameSave, uploadCloudGameSave, type CloudGameSave } from "../lib/save-workspace/cloud";
import { browserImportPreferences, GAME_IMPORT_PREFERENCES_CHANGED, setBrowserImportPreferences } from "../lib/save-workspace/import-preferences";
import { gameLogImportLabel, openGameLogImport, SHOW_LOCAL_GAME_SAVE_IMPORT } from "./shared/game-log-entry";

import { separator } from "../lib/natural-text";
export class WebGameSaveReader extends LitElement {
  static properties = { native: { type: Boolean }, deviceSaves: { attribute: false } };
  declare native: boolean;
  declare deviceSaves: DeviceSave[];
  private local: StoredSave[] = [];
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
  private changed = () => { void this.reload(); };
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
    void refreshGameToolAccounts().then(this.changed);
    if (!this.native && "usb" in navigator)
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
  private async reload() {
    if (!this.isConnected) return;
    const iteration = ++this.generation, owner = gameToolOwner();
    const [local, cloud] = await Promise.all([
      saveRecords("list").catch(() => []),
      owner ? listCloudGameSaves(owner).catch(() => []) : Promise.resolve([]),
    ]);
    if (!this.isConnected || iteration !== this.generation || owner !== gameToolOwner()) return;
    this.local = local;
    this.cloud = cloud;
    this.requestUpdate();
  }
  private async accept(files: File[], server: "jp" | "intl") {
    const owner = gameToolOwner();
    const options = this.options();
    const { importSaves } = await import("../lib/save-workspace/import");
    const records = await importSaves(files, server, this.abort.signal);
    let failed = false;
    for (const record of records) {
      this.abort.signal.throwIfAborted();
      const saved = await storeImportedGameSave(record);
      if (owner !== gameToolOwner()) continue;
      const tasks: Promise<boolean>[] = [];
      if (owner && options.save) tasks.push(uploadCloudGameSave(saved, owner));
      if (options.team || options.songs)
        tasks.push(import("../lib/app-save-import").then(({ importBrowserSaveToGameTools }) =>
          importBrowserSaveToGameTools(saved, owner, options)));
      if ((await Promise.allSettled(tasks)).some(task => task.status !== "fulfilled" || !task.value)) failed = true;
    }
    await this.reload();
    if (failed) snackbar(clientText(preferredLocale(), "account.page.autoImportFailed", "Some save data could not be imported"), { error: true });
  }
  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true; this.requestUpdate();
    try { await action(); }
    catch {
      if (!this.abort.signal.aborted) snackbar(this.t("saveReadFailed", "Could not read game save"), { error: true });
    } finally {
      this.busy = false; this.requestUpdate();
    }
  }
  private files = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const files = [...input.files ?? []];
    input.value = "";
    if (files.length) void this.run(() => this.accept(files, readReleaseServer() === "jp" ? "jp" : "intl"));
  };
  private select(source: "files" | "folder" | "adb") {
    this.source = false;
    if (source === "adb") this.usbChoice = true;
    else this.querySelector<HTMLInputElement>(`[data-source="${source}"]`)?.click();
    this.requestUpdate();
  }
  private readUsb(channel: typeof ANDROID_CHANNELS[number]) {
    const reader = this.usb?.createUsbReader();
    if (!reader) return;
    this.usbChoice = false;
    void this.run(async () => {
      const files = await readAndroidFiles(reader, channel.packageId, this.abort.signal);
      if (files?.length) await this.accept(files, channel.server);
    });
  }
  private open(id: string, local?: StoredSave, cloud?: CloudGameSave) {
    const owner = gameToolOwner();
    const open = (record: StoredSave) => location.assign(`/${preferredLocale()}/saves/#${encodeURIComponent(record.id)}`);
    if (cloud && owner && (!local || Date.parse(cloud.savedAt ?? "1970-01-01") > Date.parse(local.snapshot.savedAt ?? "1970-01-01"))) {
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
        <p class="md-body-medium">${t("intro")}</p>
        <div class="row row--wrap">
          <a class="button button--filled" href=${`/${locale}/download/`}>${icon("download", 18)}${t("download")}</a>
        </div>
        <h4 class="md-title-medium">${t("startTitle")}</h4>
        ${steps(["start1", "start2"])}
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
        ${details("history", "history", ["history1", "history2"])}
      </section>
    `;
  }
  render() {
    const locale = preferredLocale();
    const title = this.t(this.native ? "cloudSaves" : "browserSaves", this.native ? "Cloud game saves" : "Game saves");
    const read = this.t("readSave", "Read game save");
    const options = this.options();
    const shownCloud = this.native ? this.cloud.filter(row => !this.deviceSaves.some(save =>
      !!row.profile?.uid && save.profileId === row.profile.uid && save.server === row.server)) : this.cloud;
    const ids = new Set([...this.native ? [] : this.local.map(row => row.id), ...shownCloud.map(row => row.id)]);
    if (this.native && !ids.size) return nothing;
    return html`<section id="browser-game-saves" class="surface stack account-block" aria-busy=${String(this.busy)}>
      <div class="row row--between row--wrap">
        <h2 class="detail-section-title">${icon(this.native ? "cloud_done" : "save", 22)}${title}</h2>
        ${!this.native ? html`<button class="button button--tonal" type="button" ?disabled=${this.busy}
          @click=${() => openGameLogImport(locale)}>${icon("login", 18)}${gameLogImportLabel(locale)}</button>` : nothing}
        ${SHOW_LOCAL_GAME_SAVE_IMPORT && !this.native ? html`
          <div class="row row--wrap">
            <a class="button button--filled" href=${`#${APP_IMPORT_GUIDE_ID}`}>
              ${icon("install_mobile", 18)}${clientText(locale, "account.page.appImportGuide.open", "Import with the Haneoka App")}
            </a>
            <button class="button button--tonal" type="button" ?disabled=${this.busy}
              @click=${() => { this.source = true; this.requestUpdate(); }}>${icon("download", 18)}${read}</button>
          </div>
        ` : nothing}
      </div>
      ${ids.size ? html`<ul class="detail-object-list" role="list">${[...ids].map(id => {
        const local = this.local.find(row => row.id === id);
        const cloud = shownCloud.find(row => row.id === id);
        const server = cloud?.server ?? local?.snapshot.server;
        const profile = cloud?.profile ?? local?.profile;
        return html`<li class="row">
          <button class="detail-object" type="button" ?disabled=${this.busy} @click=${() => this.open(id, local, cloud)}>
            <span class="account-avatar">${icon(cloud ? "cloud_done" : "save", 20)}</span>
            <span>${profile?.name || cloud?.label || local?.label || title}<small class="md-body-small">
              ${[profile?.region || (server === "jp" ? "JP" : "Global"), profile?.rank ? `RANK ${profile.rank}` : "",
                profile?.uid ? `UID ${profile.uid}` : ""].filter(Boolean).join(separator())}</small></span>
          </button>
          ${!this.native && !cloud && local && gameToolOwner() ? iconButton({ icon: "cloud_upload", label: this.t("syncSave", "Sync game save"),
            disabled: this.busy, onClick: () => void this.run(async () => {
              const owner = gameToolOwner(); if (!owner || !await uploadCloudGameSave(local, owner)) throw new Error("save_sync_failed");
              await this.reload();
            }) }) : nothing}
        </li>`;
      })}</ul>` : nothing}
      ${!this.native ? html`<ul class="detail-object-list" role="list">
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
      </ul>` : nothing}
      ${SHOW_LOCAL_GAME_SAVE_IMPORT && !this.native ? this.renderImportGuide(locale) : nothing}
      <input hidden type="file" data-source="files" multiple @change=${this.files} />
      <input hidden type="file" data-source="folder" webkitdirectory multiple @change=${this.files} />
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
