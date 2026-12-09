import { clientText } from "../../i18n/client";

// Keep local readers in place while their import entries are hidden.
export const SHOW_LOCAL_GAME_SAVE_IMPORT = false;

export const bhkImportLabel = (locale: string) =>
  clientText(locale, "account.page.toolAccounts.bhk.title", "Import with BHK");

export const openBhkImport = (locale: string) =>
  void import("./bhk-import-dialog").then(module => module.openBhkImport(locale));
