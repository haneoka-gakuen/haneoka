import { html, nothing } from "lit";
import { appImportGuideHref, inApp } from "../../lib/app-bridge";
import { clientText } from "../../i18n/client";
import type { GachaHistoryImportSource } from "../../lib/gacha-history-view";
import { iconButton } from "../ui/controls";
import { icon } from "../ui/icon";
import { modal } from "../ui/modal";
import "../../styles/components/selection-pane.css";
import { fileImportText } from "./file-import-review";
import { gameLogImportLabel } from "./game-log-entry";

type SaveSource = GachaHistoryImportSource | "folder";
export function renderLocalSaveSourcePicker<T extends SaveSource>(options: {
  locale: string;
  historyGuidance?: boolean;
  title?: string;
  sources: readonly T[];
  onSelect: (source: T) => void;
  onClose: () => void;
}) {
  const t = (key: string) => clientText(options.locale, `catalog.gachaHistory.${key}`, "");
  const accountImport = inApp();
  const sources = {
    gameLog: { label: gameLogImportLabel(options.locale), icon: icon("login") },
    game: { label: accountImport ? clientText(options.locale, "account.page.openSaveImport", "Import a save in Account") : t("gameSource"), icon: icon("sports_esports") },
    saved: { label: t("savedSource"), icon: icon("account_circle") },
    files: { label: fileImportText(options.locale, "file"), icon: icon("upload_file") },
    folder: { label: clientText(options.locale, "account.page.toolAccounts.folder", "Choose a folder"), icon: icon("folder_open") },
    adb: { label: options.title ? clientText(options.locale, "account.page.toolAccounts.usbRead", "USB / ADB") : t("adbSource"), icon: icon("usb") },
  };
  return html`
    <dialog class="selection-pane" aria-label=${options.title ?? t("importSource")} ${modal(options.onClose)}>
      <header class="sheet__header">
        <strong>${options.title ?? t("importSource")}</strong>
        ${iconButton({ icon: "close", label: clientText(options.locale, "common.actions.close", "Close"), onClick: options.onClose })}
      </header>
      <div class="selection-pane__body">
        <ul class="list">
          ${accountImport ? nothing : html`
            <li>
              <a class="list-item list-item--interactive" href=${appImportGuideHref(options.locale)} @click=${options.onClose}>
                <span class="list-item__leading">${icon("install_mobile")}</span>
                <span class="list-item__body">
                  <span class="list-item__headline">${clientText(options.locale, "account.page.appImportGuide.open", "Import with the Haneoka App")}</span>
                  <span class="list-item__supporting">${clientText(options.locale, "account.page.appImportGuide.brief", "Download the app and follow the steps for your device.")}</span>
                </span>
                <span class="list-item__trailing">${icon("chevron_right")}</span>
              </a>
            </li>
          `}
          ${options.sources.map(
            (source) => html`
              <li>
                <button type="button" class="list-item list-item--interactive" @click=${() => options.onSelect(source)}>
                  <span class="list-item__leading">${sources[source].icon}</span>
                  <span class="list-item__body">
                    <span class="list-item__headline">${sources[source].label}</span>
                    ${
                      source === "game" && accountImport
                        ? html`<span class="list-item__supporting">${clientText(options.locale, "account.page.saveImportGuide", "Read the game save in Account.")}</span>`
                        : source === "files" || options.historyGuidance && source === "adb"
                        ? html`
                            <span class="list-item__supporting">
                              ${source === "adb" ? t("usbHistoryHelp") : fileImportText(options.locale, "fileHint")}
                            </span>
                          `
                        : ""
                    }
                  </span>
                  <span class="list-item__trailing">${icon("chevron_right")}</span>
                </button>
              </li>
            `,
          )}
        </ul>
      </div>
    </dialog>
  `;
}
