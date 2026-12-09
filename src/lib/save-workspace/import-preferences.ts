// L3 — GEB
// Input: The current site account or App bridge and an import option patch.
// Output: Shared import preferences for the account page and device-log dialog.
// Pos: [Map](../L2-2.md); game save import preferences.
// Effects/Dependencies: Uses existing per-account browser settings or native preferences.
import { appCall, appSupports, DEFAULT_SAVE_IMPORT, type SaveImportOptions } from "../app-bridge";

const storageKey = (owner: string | null) => `haneoka:web-game-save-options:${encodeURIComponent(owner ?? "")}`;
export const GAME_IMPORT_PREFERENCES_CHANGED = "haneoka-game-import-preferences-changed";

export function browserImportPreferences(owner: string | null): SaveImportOptions {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(owner)) ?? "{}") as Partial<SaveImportOptions>;
    return Object.fromEntries(Object.keys(DEFAULT_SAVE_IMPORT).map(key => {
      const action = key as keyof SaveImportOptions;
      return [action, typeof stored?.[action] === "boolean" ? stored[action] : DEFAULT_SAVE_IMPORT[action]];
    })) as unknown as SaveImportOptions;
  } catch {
    return { ...DEFAULT_SAVE_IMPORT };
  }
}

export function setBrowserImportPreferences(owner: string | null, patch: Partial<SaveImportOptions>): SaveImportOptions {
  const next = { ...browserImportPreferences(owner), ...patch };
  localStorage.setItem(storageKey(owner), JSON.stringify(next));
  dispatchEvent(new Event(GAME_IMPORT_PREFERENCES_CHANGED));
  return next;
}

export async function onlineImportPreferences(owner: string | null, patch: Partial<SaveImportOptions> = {}): Promise<SaveImportOptions> {
  const changed = Object.keys(patch).length > 0;
  if (appSupports("saveAutomationV1")) {
    const options = { ...DEFAULT_SAVE_IMPORT, ...await appCall("saveImportOptions", patch) };
    if (changed) dispatchEvent(new Event(GAME_IMPORT_PREFERENCES_CHANGED));
    return options;
  }
  return changed ? setBrowserImportPreferences(owner, patch) : browserImportPreferences(owner);
}
