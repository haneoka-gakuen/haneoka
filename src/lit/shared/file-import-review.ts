// L3 — GEB
// Input: Validated local file data and the receiving action.
// Output: The player's confirmation or cancellation before any import writes.
// Pos: [Map](../L2-2.md); shared browser file review.
// Effects/Dependencies: Opens an abortable modal using existing site controls.
import { html, nothing, render } from "lit";
import { clientText } from "../../i18n/client";
import { saveClearMarks } from "../../lib/song-progress-counts";
import { GAME_REGION_NAMES } from "../../lib/game-records";
import type { FileImport } from "../../lib/save-workspace/file-import";
import { modal } from "../ui/modal";
import "../../styles/components/overlay.css";

export const fileImportText = (locale: string, key: string) => clientText(locale, "common.fileImport." + key, "");

export function reviewFileImport(
  locale: string,
  input: FileImport,
  signal: AbortSignal,
  options: { action: FileImport["kind"]; forward?: boolean; accountName?: string; eligibleSaves?: readonly number[] },
): Promise<{ saveIndex: number } | undefined> {
  signal.throwIfAborted();
  const t = (key: string) => fileImportText(locale, key);
  const { action, forward, accountName, eligibleSaves } = options;
  let saveIndex = eligibleSaves?.[0] ?? 0;
  const region = (server: string) => server === "jp" ? GAME_REGION_NAMES.jp
    : server === "global-hmt" ? GAME_REGION_NAMES.tw
      : server === "global-en" ? GAME_REGION_NAMES.en : server === "global-kr" ? GAME_REGION_NAMES.kr
        : server === "intl" ? t("intl") : "";
  const status = (label: string, provided: boolean) => html
    `<div><dt>${t(label)}</dt><dd>${t(provided ? "provided" : "absent")}</dd></div>`;
  const summary = (name: unknown, server: string, uid: string, box: boolean, songs: boolean, history: boolean) => html
    `<li class="stack stack--tight">
      ${name ? html`<strong>${name}</strong>` : nothing}
      ${server || uid ? html`<div class="row row--wrap"><span>${server}</span>${uid ? html`<span>UID ${uid}</span>` : nothing}</div>` : nothing}
      <dl class="spec-list">${status("box", box)}${status("songs", songs)}${status("history", history)}</dl>
    </li>`;
  const rows = input.kind === "save" ? input.records.map((record, index) => {
    const player = record.snapshot.player;
    const name = eligibleSaves ? html`<label class="row">
      <input type="radio" name="file-import-save" .checked=${index === saveIndex}
        ?disabled=${!eligibleSaves.includes(index)} @change=${() => { saveIndex = index; }} />
      ${record.label}
    </label>` : record.label;
    return summary(name, record.profile?.region || region(record.snapshot.server), record.profile?.uid ?? "",
      Array.isArray(player._memberCards) || Array.isArray(player._supportCards),
      saveClearMarks(player) !== null || Array.isArray(player._missionCounters), false);
  }) : input.kind === "box" ? input.box.candidates.map(candidate =>
    summary("", region(candidate.declaredIdentity?.server ?? ""), "", true, false, false))
    : input.histories.map(history => summary("", region(history.source.server), "", false, false, true));
  return new Promise(resolve => {
    const container = document.createElement("div");
    const finish = (confirmed: boolean) => {
      signal.removeEventListener("abort", abort);
      render(nothing, container);
      container.remove();
      resolve(confirmed ? { saveIndex } : undefined);
    };
    const abort = () => finish(false);
    signal.addEventListener("abort", abort, { once: true });
    document.body.append(container);
    const label = t(forward ? "open-" + action : "import-" + action);
    render(html`
      <dialog class="dialog" aria-labelledby="file-import-title" ${modal(() => finish(false))}>
          <header class="dialog__header"><h2 id="file-import-title">${t(input.kind === "box" ? "box" : input.kind)}</h2></header>
          <div class="dialog__body stack">
            ${accountName ? html`<div class="md-body-medium">${t("destination")} · ${accountName}</div>` : nothing}
            <ul class="stack detail-object-list" role="list">${rows}</ul>
          </div>
          <footer class="dialog__actions">
            <button type="button" class="button button--text" @click=${() => finish(false)}>
              ${clientText(locale, "common.actions.cancel", "Cancel")}
            </button>
            <button type="button" class="button button--filled" @click=${() => finish(true)}>${label}</button>
          </footer>
      </dialog>
    `, container);
  });
}

export function fileImportServer(input: FileImport, fallback: "jp" | "intl") {
  if (input.kind !== "box") return fallback;
  const declared = new Set(input.box.candidates.map(candidate => candidate.declaredIdentity?.server));
  if (declared.size === 1 && declared.has("jp")) return "jp";
  if (declared.size === 1 && declared.has("intl")) return "intl";
  return fallback;
}
