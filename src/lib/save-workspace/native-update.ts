// L3 — GEB
// Input: An App device row or known save slot, import preferences and a signed-in site owner.
// Output: The update receipt for the selected game account.
// Pos: [Map](../L2-2.md); account-page update from the App's current device log.
// Effects/Dependencies: Reads the native log and checks the server-observed player before applying the import.
import { appCall, type DeviceSave, type SaveImportOptions } from "../app-bridge";
import { profileRegion } from "../game-records";
import { gameToolOwner } from "../game-tool-account-store";
import { latestGameLogSession } from "./device-log";
import { importGameLogAccount, readGameLogAccount } from "./game-log-import";
import { gameSaveSlot } from "./schema";

export async function nativeAccountSlot(save: DeviceSave) {
  const region = profileRegion(save.profileId);
  const server = region === "jp" ? "jp" : "intl";
  if (!region || (save.server && save.server !== server)) throw new Error("save_account_mismatch");
  return gameSaveSlot({ schema: "haneoka-game-save-v1", server, savedAt: null, player: { _profileId: save.profileId } });
}

export async function updateAppLogAccount(slot: string, owner: string | null, options: SaveImportOptions, historyOnly = false,
  signal = new AbortController().signal) {
  if (!owner || gameToolOwner() !== owner) throw new Error("account_changed");
  signal.throwIfAborted();
  const log = await appCall("readGameLog", {});
  if (!log) throw new Error("game_log_empty");
  const session = latestGameLogSession(log.text);
  if (!session) throw new Error("game_log_no_session");
  if (owner !== gameToolOwner()) throw new Error("account_changed");
  const result = await readGameLogAccount(session, owner, signal, historyOnly || options.history);
  signal.throwIfAborted();
  return (await importGameLogAccount(result, options, owner, slot, historyOnly, { kind: "log-app" })).update;
}

export async function updateNativeAccount(save: DeviceSave, owner: string | null, options: SaveImportOptions, historyOnly = false,
  signal?: AbortSignal) {
  return updateAppLogAccount(await nativeAccountSlot(save), owner, options, historyOnly, signal);
}
