// L3 — GEB
// Input: A game-tool import action, the current account and shared import options.
// Output: One localized BHK sign-in dialog reused across game tools.
// Pos: [Map](../L2-2.md); shared BHK account import.
// Effects/Dependencies: Imports to the signed-in account and persists import option changes.
import { LitElement, html } from "lit";
import { live } from "lit/directives/live.js";
import "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import "@material/web/switch/switch.js";
import { clientText } from "../../i18n/client";
import { DEFAULT_SAVE_IMPORT, type SaveImportAction, type SaveImportOptions } from "../../lib/app-bridge";
import { gameToolOwner, refreshGameToolAccounts } from "../../lib/game-tool-account-store";
import { BHK_REGIONS, parseBhkImport } from "../../lib/save-workspace/bhk-contract";
import { onlineImportPreferences } from "../../lib/save-workspace/import-preferences";
import { snackbar } from "../../lib/snackbar";
import { modal } from "../ui/modal";
import { icon } from "../ui/icon";
import { bhkImportLabel } from "./bhk-import-entry";

const id = "bhk-import-dialog";
const actions = [
  ["team", "cards", "Card inventory"],
  ["songs", "songs", "Song progress"],
  ["history", "history", "Gacha History"],
  ["link", "link", "Link game account"],
  ["save", "save", "Sync game save"],
] as const;
const errorLabels: Record<string, [string, string]> = {
  unauthenticated: ["signIn", "Sign in to Haneoka"],
  account_changed: ["accountChanged", "The signed-in account changed"],
  bhk_credentials: ["credentials", "Check your BHK email and password"],
  bhk_no_role: ["noRole", "Choose a server with an existing character"],
  bhk_game_session: ["gameSession", "Game sign-in failed"],
  bhk_busy: ["busy", "Try again shortly"],
};

export function openBhkImport(locale: string) {
  if (document.getElementById(id)) return;
  const dialog = new BhkImportDialog();
  dialog.id = id;
  dialog.locale = locale;
  document.body.append(dialog);
}

class BhkImportDialog extends LitElement {
  static properties = { busy: { state: true }, ready: { state: true }, error: { state: true }, options: { state: true } };
  locale = "en";
  declare private busy: boolean;
  declare private ready: boolean;
  declare private error: string;
  declare private options: SaveImportOptions;
  private readonly controller = new AbortController();
  private owner: string | null = null;

  constructor() {
    super();
    this.busy = false;
    this.ready = false;
    this.error = "";
    this.options = { ...DEFAULT_SAVE_IMPORT };
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    void refreshGameToolAccounts().then(async () => {
      if (!this.isConnected) return;
      this.owner = gameToolOwner();
      if (this.owner) this.options = await onlineImportPreferences(this.owner);
      else this.error = "unauthenticated";
      this.ready = true;
    }).catch(() => { this.error = "bhk_unavailable"; this.ready = true; });
  }

  disconnectedCallback() {
    this.controller.abort();
    super.disconnectedCallback();
  }

  private t(key: string, fallback: string) {
    return clientText(this.locale, `account.page.toolAccounts.bhk.${key}`, fallback);
  }

  private close = () => {
    if (!this.busy) this.remove();
  };

  private async setOption(action: SaveImportAction, value: boolean) {
    if (gameToolOwner() !== this.owner) { this.error = "account_changed"; return; }
    try { this.options = await onlineImportPreferences(this.owner, { [action]: value }); }
    catch { this.options = { ...this.options }; this.error = "bhk_unavailable"; }
  }

  private submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (this.busy || !this.owner || gameToolOwner() !== this.owner) return;
    const form = event.currentTarget as HTMLFormElement;
    const data = new FormData(form);
    const input = parseBhkImport({
      email: String(data.get("email") ?? "").trim(), password: data.get("password"),
      region: data.get("region"), history: this.options.history,
    });
    if (!input) { this.error = "bhk_invalid_request"; return; }
    this.busy = true;
    this.error = "";
    const password = form.querySelector<{ value: string } & Element>('md-outlined-text-field[name="password"]');
    if (password) password.value = "";
    try {
      const { importBhkAccount } = await import("../../lib/save-workspace/bhk-import");
      const result = await importBhkAccount(input, this.options, this.owner, this.controller.signal);
      this.remove();
      snackbar(result.complete ? this.t("imported", "Game account imported") :
        clientText(this.locale, "account.page.autoImportFailed", "Some save data could not be imported"), { error: !result.complete });
    } catch (error) {
      if (this.isConnected) this.error = error instanceof Error ? error.message : "bhk_unavailable";
    } finally { this.busy = false; }
  };

  render() {
    const title = bhkImportLabel(this.locale);
    const [key, fallback] = errorLabels[this.error] ??
      (this.error === "bhk_invalid_request" ? ["invalid", "Enter your email, password and server"] : ["unavailable", "Import unavailable"]);
    const disabled = !this.ready || !this.owner || this.busy;
    return html`<dialog class="dialog" aria-labelledby="bhk-import-title" ${modal(this.close)}
      @cancel=${(event: Event) => { if (this.busy) event.preventDefault(); }}>
      <form @submit=${this.submit}>
        <header class="dialog__header"><h2 id="bhk-import-title">${icon("login", 22)}${title}</h2></header>
        <div class="dialog__body stack">
          <md-outlined-text-field name="email" type="email" label=${this.t("email", "BHK email")}
            autocomplete="username" maxlength="254" required ?disabled=${disabled}></md-outlined-text-field>
          <md-outlined-text-field name="password" type="password" label=${this.t("password", "Password")}
            autocomplete="current-password" maxlength="1024" required ?disabled=${disabled}></md-outlined-text-field>
          <md-outlined-select name="region" label=${this.t("region", "Server")} required ?disabled=${disabled}>
            ${BHK_REGIONS.map(region => html`<md-select-option value=${region}>
              <span slot="headline">${this.t(region, { tw: "Taiwan, Hong Kong and Macau", en: "English", kr: "Korea" }[region])}</span>
            </md-select-option>`)}
          </md-outlined-select>
          <ul class="detail-object-list" role="list">
            ${actions.map(([action, label, text]) => html`<li><label class="detail-object row row--between">
              <span>${this.t(label, text)}</span>
              <md-switch .selected=${live(this.options[action])} icons ?disabled=${disabled} aria-label=${this.t(label, text)}
                @change=${(event: Event) => void this.setOption(action, (event.currentTarget as HTMLElement & { selected: boolean }).selected)}></md-switch>
            </label></li>`)}
          </ul>
          <span class="md-body-small" role="status">${this.error ? this.t(key, fallback) : "\u00a0"}</span>
        </div>
        <div class="dialog__actions">
          <button type="button" class="button button--text" ?disabled=${this.busy} @click=${this.close}>
            ${clientText(this.locale, "common.actions.close", "Close")}
          </button>
          ${this.error === "unauthenticated"
            ? html`<a class="button button--filled" href=${`/${this.locale}/account/`}>${this.t("signIn", "Sign in to Haneoka")}</a>`
            : html`<button type="submit" class="button button--filled" ?disabled=${disabled} aria-busy=${String(this.busy)}>
              ${this.busy ? this.t("reading", "Importing") : clientText(this.locale, "common.actions.import", "Import")}
            </button>`}
        </div>
      </form>
    </dialog>`;
  }
}
if (!customElements.get("bhk-import-dialog")) customElements.define("bhk-import-dialog", BhkImportDialog);
