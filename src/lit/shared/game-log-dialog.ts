// L3 — GEB
// Input: A game device log from USB, a file, or the App, and the reader's account.
// Output: One previewed account import into the save, tools and history.
// Pos: [Map](../L2-2.md); shared game-log import dialog.
// Effects/Dependencies: Reads the log locally; only the extracted session reaches the site endpoint.
import { LitElement, html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import "@material/web/switch/switch.js";
import { SHOW_LOCAL_GAME_SAVE_IMPORT } from "./game-log-entry";
import { appCall, appSupports, DEFAULT_SAVE_IMPORT, type SaveImportAction, type SaveImportOptions } from "../../lib/app-bridge";
import { GAME_REGION_NAMES } from "../../lib/game-records";
import { gameToolOwner, refreshGameToolAccounts } from "../../lib/game-tool-account-store";
import { latestGameLogSession, readAndroidGameLog, readGameLogFiles, type GameLogSession } from "../../lib/save-workspace/device-log";
import { importGameLogAccount, readGameLogAccount, type GameLogImportResult } from "../../lib/save-workspace/game-log-import";
import type { AccountUpdateSource } from "../../lib/save-workspace/account-update";
import { saveItemRows, savedPlayerRank } from "../../lib/save-workspace/schema";
import { onlineImportPreferences } from "../../lib/save-workspace/import-preferences";
import { snackbar } from "../../lib/snackbar";
import { clientText } from "../../i18n/client";
import { preferredLocale } from "./catalog";
import { icon } from "../ui/icon";
import { modal } from "../ui/modal";
import { accordion } from "../ui/accordion";
import { gameHistoryGuide } from "../ui/game-history-help";

const id = "game-log-dialog";
const actions = [
  ["team", "cardInventory", "Card inventory"],
  ["songs", "songProgress", "Song progress"],
  ["history", "gachaHistory", "Gacha History"],
  ["link", "linkAccount", "Link game account"],
  ["save", "syncSave", "Sync game save"],
] as const;
const errors: Record<string, [string, string]> = {
  unauthenticated: ["signIn", "Sign in to Haneoka"],
  account_changed: ["accountChanged", "The signed-in account changed"],
  game_log_session: ["session", "The game session expired. Open the game, read the log again."],
  game_log_empty: ["empty", "No DeviceLogs found on this phone."],
  game_log_no_session: ["noSession", "This log has no player session."],
  game_log_region: ["region", "Could not find this account's server."],
  game_log_unavailable: ["unavailable", "The game service did not answer."],
  game_log_invalid_data: ["invalid", "The account data could not be read."],
  game_log_busy: ["busy", "Try again shortly"],
  too_many_requests: ["busy", "Try again shortly"],
  game_log_too_large: ["tooLarge", "Choose a smaller log file."],
  device_unsupported: ["unsupported", "This browser cannot read USB devices."],
  device_busy: ["busy", "The phone is busy. Close other transfers and try again."],
  device_auth_failed: ["permission", "Approve USB debugging on the phone."],
  device_connect_failed: ["unsupported", "The phone could not be opened. Reconnect it and try again."],
  device_permission: ["permission", "Allow access to the game's files on the phone."],
};

export interface GameLogFallbackAction {
  label: string;
  run: () => void;
}

export function openGameLogImport(locale: string, alternatives: readonly GameLogFallbackAction[] = []) {
  if (!SHOW_LOCAL_GAME_SAVE_IMPORT) return;
  if (document.getElementById(id)) return;
  const dialog = new GameLogDialog();
  dialog.id = id;
  dialog.locale = locale;
  dialog.alternatives = alternatives;
  document.body.append(dialog);
}

class GameLogDialog extends LitElement {
  static properties = {
    guideExpanded: { state: true }, busy: { state: true }, ready: { state: true }, error: { state: true }, step: { state: true },
    result: { state: true }, source: { state: true }, options: { state: true },
  };
  locale = "en";
  alternatives: readonly GameLogFallbackAction[] = [];
  declare private guideExpanded: boolean;
  declare private busy: boolean;
  declare private ready: boolean;
  declare private error: string;
  declare private step: "source" | "preview";
  declare private result: GameLogImportResult | null;
  declare private source: string;
  declare private options: SaveImportOptions;
  private readonly controller = new AbortController();
  private owner: string | null = null;
  private sourceKind: AccountUpdateSource = { kind: "log" };
  private usb?: typeof import("@haneoka/game-data-exporter/webusb");

  constructor() {
    super();
    this.guideExpanded = false;
    this.busy = false;
    this.ready = false;
    this.error = "";
    this.step = "source";
    this.result = null;
    this.source = "";
    this.options = { ...DEFAULT_SAVE_IMPORT };
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    if ("usb" in navigator)
      void import("@haneoka/game-data-exporter/webusb")
        .then(module => { this.usb = module; this.requestUpdate(); })
        .catch(() => {});
    void refreshGameToolAccounts().then(async () => {
      if (!this.isConnected) return;
      this.owner = gameToolOwner();
      if (this.owner) this.options = await onlineImportPreferences(this.owner);
      else this.error = "unauthenticated";
      this.ready = true;
      this.requestUpdate();
    }).catch(() => { this.error = "game_log_unavailable"; this.ready = true; this.requestUpdate(); });
  }

  disconnectedCallback() {
    this.controller.abort();
    super.disconnectedCallback();
  }

  private t(key: string, fallback: string) {
    return clientText(this.locale, `account.page.toolAccounts.gameLog.${key}`, fallback);
  }

  private close = () => { if (!this.busy) this.remove(); };

  private async setOption(action: SaveImportAction, value: boolean) {
    if (gameToolOwner() !== this.owner) { this.error = "account_changed"; return; }
    try { this.options = await onlineImportPreferences(this.owner, { [action]: value }); }
    catch { this.options = { ...this.options }; this.error = "game_log_unavailable"; }
  }

  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    this.requestUpdate();
    try { await action(); }
    catch (error) {
      if (this.isConnected) this.error = error instanceof Error ? error.message : "game_log_unavailable";
    } finally {
      this.busy = false;
      if (this.isConnected) this.requestUpdate();
    }
  }

  private async load(session: GameLogSession, source: string, kind: AccountUpdateSource) {
    if (!this.owner || gameToolOwner() !== this.owner) throw new Error("account_changed");
    const result = await readGameLogAccount(session, this.owner, this.controller.signal);
    if (!this.isConnected) return;
    this.result = result;
    this.source = source;
    this.sourceKind = kind;
    this.step = "preview";
  }

  private readUsb = () => this.run(async () => {
    const reader = this.usb?.createUsbReader();
    if (!reader) throw new Error("device_unsupported");
    try {
      if (!(await reader.open(this.controller.signal))) return;
      const log = await readAndroidGameLog(reader, this.controller.signal);
      if (!log) throw new Error("game_log_empty");
      const session = latestGameLogSession(log.text);
      if (!session) throw new Error("game_log_no_session");
      await this.load(session, `${log.packageId} (${log.name})`, { kind: "log-usb", packageId: log.packageId });
    } finally { await reader.close().catch(() => {}); }
  });

  private readFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) void this.run(async () => {
      const { session, name } = await readGameLogFiles(files, this.controller.signal);
      await this.load(session, name, { kind: "log" });
    });
  };

  private readApp = () => this.run(async () => {
    if (appSupports("gameLogGuideV1")) {
      this.remove();
      await appCall("addGameAccount", { fromAccount: true });
      return;
    }
    if (appSupports("gameLogImportV1")) {
      const imported = await appCall("gameLogImport", {});
      if (imported?.key) {
        this.remove();
        await appCall("openGameAccount", { key: imported.key, fromAccount: true });
      }
      return;
    }
    const log = await appCall("readGameLog", {});
    if (!log) throw new Error("game_log_empty");
    const session = latestGameLogSession(log.text);
    if (!session) throw new Error("game_log_no_session");
    await this.load(session, log.name || "DeviceLogs", { kind: "log-app" });
  });

  private submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (this.busy || !this.result || !this.owner || gameToolOwner() !== this.owner) return;
    this.busy = true;
    try {
      const result = await importGameLogAccount(this.result, this.options, this.owner, undefined, false, this.sourceKind);
      this.remove();
      const older = Object.values(result.update.parts).includes("older");
      snackbar(older ? clientText(this.locale, "account.page.toolAccounts.updateSave.older", "Save is older. Current data kept.")
        : result.complete ? this.t("imported", "Game account imported")
        : clientText(this.locale, "account.page.autoImportFailed", "Some save data could not be imported"),
        { error: !older && !result.complete });
    } catch (error) {
      if (this.isConnected) this.error = error instanceof Error ? error.message : "game_log_unavailable";
    } finally { this.busy = false; }
  };

  private preview() {
    const result = this.result!;
    const player = result.snapshot.player;
    const count = (key: string) => Array.isArray(player[key]) ? player[key].length : 0;
    const rank = savedPlayerRank(player);
    const items = saveItemRows(player._items);
    const vip = (player._vip as { _rank?: unknown } | undefined)?._rank;
    const history = result.history?.batches.reduce((sum, batch) => sum + batch.prizes.length, 0) ?? 0;
    const number = new Intl.NumberFormat(preferredLocale());
    return html`
      <div class="dialog__body stack">
        <span class="md-body-small">${this.source}</span>
        <dl class="spec-list spec-list--split">
          <div><dt>${this.t("account", "Account")}</dt><dd>${String(player._name ?? player._profileId ?? "")}</dd></div>
          <div><dt>${this.t("server", "Server")}</dt><dd>${GAME_REGION_NAMES[result.region]}</dd></div>
          ${rank ? html`<div><dt>${clientText(this.locale, "saveWorkspace.level", "Level")}</dt><dd>${number.format(Number(rank))}</dd></div>` : nothing}
        </dl>
        <dl class="spec-list spec-list--split">
          <div><dt>${this.t("cards", "Cards")}</dt><dd>${number.format(count("_memberCards"))}</dd></div>
          <div><dt>${this.t("snapshots", "Snapshots")}</dt><dd>${number.format(count("_supportCards"))}</dd></div>
          <div><dt>${this.t("characters", "Characters")}</dt><dd>${number.format(count("_characters"))}</dd></div>
          <div><dt>${this.t("bandItems", "Band items")}</dt><dd>${number.format(count("_bandItems"))}</dd></div>
          <div><dt>${this.t("songs", "Songs")}</dt><dd>${number.format(count("_liveMusicResults"))}</dd></div>
          ${player._items !== undefined ? html`<div><dt>${clientText(this.locale, "saveWorkspace._items", "Items")}</dt><dd>${number.format(items.length)}</dd></div>` : nothing}
          <div><dt>${this.t("vip", "TGW CARD")}</dt><dd>${vip === undefined ? "—" : `RANK ${number.format(Number(vip))}`}</dd></div>
          <div><dt>${this.t("gachaHistory", "Gacha History")}</dt><dd>${result.historyError ? "—" : number.format(history)}</dd></div>
        </dl>
        <ul class="detail-object-list" role="list">
          ${actions.map(([action, label, text]) => html`<li><label class="detail-object row row--between">
            <span>${this.t(label, text)}</span>
            <md-switch .selected=${live(this.options[action])} icons ?disabled=${this.busy} aria-label=${this.t(label, text)}
              @change=${(event: Event) => void this.setOption(action, (event.currentTarget as HTMLElement & { selected: boolean }).selected)}></md-switch>
          </label></li>`)}
        </ul>
        <span class="md-body-small" role="status">${this.error ? this.t(...(errors[this.error] ?? ["unavailable", "Import unavailable"])) : "\u00a0"}</span>
      </div>`;
  }

  private sourceStep() {
    const canApp = appSupports("gameLogV1");
    return html`
      <div class="dialog__body stack">
        <ul class="detail-object-list" role="list">
          ${this.usb ? html`<li><button class="detail-object" type="button" ?disabled=${!this.ready || !this.owner || this.busy} @click=${this.readUsb}>
            ${icon("usb", 20)}<span>${this.t("usb", "Connected phone")}</span>${icon("chevron_right", 18)}
          </button></li>` : nothing}
          ${canApp ? html`<li><button class="detail-object" type="button" ?disabled=${!this.ready || !this.owner || this.busy} @click=${this.readApp}>
            ${icon("smartphone", 20)}<span>${this.t("app", "Haneoka App")}</span>${icon("chevron_right", 18)}
          </button></li>` : nothing}
          <li><button class="detail-object" type="button" ?disabled=${!this.ready || !this.owner || this.busy} @click=${() => this.querySelector<HTMLInputElement>("input[type=file]")?.click()}>
            ${icon("upload_file", 20)}<span>${this.t("file", "Log file")}</span>${icon("chevron_right", 18)}
          </button></li>
        </ul>
        <input type="file" accept=".log,text/plain" multiple hidden @change=${this.readFile}>
        <span class="md-body-small" role="status">${this.error ? this.t(...(errors[this.error] ?? ["unavailable", "Import unavailable"])) : "\u00a0"}</span>
        ${accordion({
          id: "game-log-reading-help",
          label: clientText(this.locale, "catalog.gachaHistory.readHelp", "Reading help"),
          leading: icon("help", 20),
          expanded: this.guideExpanded,
          onExpandedChange: expanded => { this.guideExpanded = expanded; },
          content: gameHistoryGuide(key => clientText(this.locale, `catalog.gachaHistory.${key}`, "")),
        })}
      </div>`;
  }

  render() {
    const preview = this.step === "preview" && this.result;
    return html`<dialog class="dialog" aria-labelledby="game-log-title" ${modal(this.close)}
      @cancel=${(event: Event) => { if (this.busy) event.preventDefault(); }}>
      <form class="dialog__surface" @submit=${this.submit}>
        <header class="dialog__header">
          <h2 id="game-log-title" class="row">${icon("login", 22)}${this.t("title", "Read game account")}</h2>
        </header>
        ${preview ? this.preview() : this.sourceStep()}
        <div class="dialog__actions">
          ${!preview && this.error && !this.busy ? this.alternatives.map(action => html`
            <button type="button" class="button button--outlined" @click=${() => {
              this.close();
              action.run();
            }}>${action.label}</button>
          `) : nothing}
          <button type="button" class="button button--text" ?disabled=${this.busy}
            @click=${preview ? () => { this.step = "source"; this.result = null; this.error = ""; } : this.close}>
            ${preview ? this.t("back", "Back") : clientText(this.locale, "common.actions.close", "Close")}
          </button>
          ${preview ? html`<button type="submit" class="button button--filled" ?disabled=${this.busy || !this.owner}
            aria-busy=${String(this.busy)}>${this.busy ? this.t("reading", "Importing") : clientText(this.locale, "common.actions.import", "Import")}</button>` : nothing}
        </div>
      </form>
    </dialog>`;
  }
}
if (!customElements.get("game-log-dialog")) customElements.define("game-log-dialog", GameLogDialog);
