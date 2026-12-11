// L3 — GEB
// Input: The current locale and an import action.
// Output: The shared label and the lazily loaded device-log dialog.
// Pos: [Map](../L2-2.md); shared device-log import entry.
// Effects/Dependencies: Loads the dialog module only when opened.
import { clientText } from "../../i18n/client";
import { inApp } from "../../lib/app-bridge";

// export const SHOW_LOCAL_GAME_SAVE_IMPORT = true;
export const SHOW_LOCAL_GAME_SAVE_IMPORT = inApp() &&
  typeof (window as Window & { haneokaApp?: { call?: unknown } }).haneokaApp?.call === "function";

export const gameLogImportLabel = (locale: string) =>
  clientText(locale, "account.page.toolAccounts.gameLog.title", "Read game account");

export const openGameLogImport = (
  locale: string,
  alternatives?: readonly import("./game-log-dialog").GameLogFallbackAction[],
) => {
  if (SHOW_LOCAL_GAME_SAVE_IMPORT) void import("./game-log-dialog").then(module => module.openGameLogImport(locale, alternatives));
};
