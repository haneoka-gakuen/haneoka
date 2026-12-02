// L3 — GEB
// Input: The address of the settings page in the reader's language.
// Output: Every site setting in a dialog over the current page; on a phone it fills the screen.
// Pos: [Map](L2-2.md); the only way settings open from the shell and on a first visit.
// Effects/Dependencies: Fetches the settings markup once per page language, binds it with installSettings and unbinds it on close.
import { LitElement, html, nothing } from "lit";
import { createRef, ref } from "lit/directives/ref.js";
import { clientText } from "../i18n/client";
import { installSettings } from "../lib/settings-panel";
import { modal } from "./ui/modal";
import { iconButton } from "./ui/controls";
import { errorState, loadingState } from "./ui/state";
import "../styles/components/accordion.css";
import "../styles/settings.css";

const markup = new Map<string, Promise<string>>();
export const REOPEN = "haneoka.settings.reopen";

export class SettingsDialog extends LitElement {
  static properties = { open: { state: true }, phase: { state: true } };
  declare private open: boolean;
  declare private phase: "loading" | "ready" | "error";
  private source = "";
  private body = createRef<HTMLDivElement>();
  private dispose?: () => void;

  constructor() {
    super();
    this.open = false;
    this.phase = "loading";
  }

  createRenderRoot() {
    return this;
  }

  private text(key: string, fallback: string) {
    return clientText(document.documentElement.dataset.locale || "en", key, fallback);
  }

  /** Opens the dialog with the settings published at `source`. */
  show(source: string) {
    this.source = source;
    this.open = true;
    void this.load();
  }

  close() {
    this.dispose?.();
    this.dispose = undefined;
    this.open = false;
    this.dispatchEvent(new CustomEvent("settings-close", { bubbles: true }));
  }

  private async load() {
    this.phase = "loading";
    let pending = markup.get(this.source);
    if (!pending) {
      pending = fetch(this.source, { headers: { accept: "text/html" } }).then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.text();
      });
      markup.set(this.source, pending);
      pending.catch(() => markup.delete(this.source));
    }
    try {
      const page = new DOMParser().parseFromString(await pending, "text/html");
      const content = page.querySelector<HTMLElement>("main .settings-content");
      if (!content) throw new Error("settings-missing");
      await this.updateComplete;
      const body = this.body.value;
      if (!body || !this.open) return;
      const node = document.importNode(content, true);
      body.replaceChildren(node);
      this.dispose?.();
      // Choosing a language or server opens another page; the dialog reopens there to finish setting up.
      node.addEventListener("change", (event) => {
        const name = (event.target as HTMLInputElement | null)?.name;
        if (name === "locale" || name === "release") {
          try { sessionStorage.setItem(REOPEN, "1"); } catch { /* The reader reopens it from the menu. */ }
        }
      }, true);
      this.dispose = installSettings(node);
      this.phase = "ready";
    } catch {
      this.phase = "error";
    }
  }

  render() {
    if (!this.open) return nothing;
    const title = this.text("navigation.settings", "Settings");
    return html`
      <dialog class="dialog settings-dialog" aria-labelledby="settings-dialog-title" ${modal(() => this.close())}>
        <header class="dialog__header settings-dialog__header">
          <h2 id="settings-dialog-title">${title}</h2>
          ${iconButton({ icon: "close", label: this.text("common.actions.close", "Close"), onClick: () => this.close() })}
        </header>
        <div class="dialog__body settings-dialog__body">
          ${this.phase === "loading" ? loadingState(this.text("common.states.loading", "Loading"), { local: true }) : nothing}
          ${this.phase === "error"
            ? errorState(this.text("common.states.unavailable", "Unavailable"), this.text("common.actions.retry", "Retry"), () => {
                markup.delete(this.source);
                void this.load();
              })
            : nothing}
          <div class="settings-dialog__content" ?hidden=${this.phase !== "ready"} ${ref(this.body)}></div>
        </div>
        <footer class="dialog__actions">
          <button class="button button--filled" type="button" @click=${() => this.close()}>${this.text("common.actions.done", "Done")}</button>
        </footer>
      </dialog>
    `;
  }
}

if (!customElements.get("settings-dialog")) customElements.define("settings-dialog", SettingsDialog);
