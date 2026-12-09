// L3 — GEB
// Input: A signed-in site's BHK credentials and enabled import actions.
// Output: Updated private save, Box, song progress, history and linked profile.
// Pos: [Map](../L2-2.md); client-side BHK save import.
// Effects/Dependencies: Calls one authenticated site endpoint and reuses existing save consumers.
import { parseHistory } from "@haneoka/game-data-exporter/gacha-history";
import type { SaveImportOptions } from "../app-bridge";
import { gameToolOwner } from "../game-tool-account-store";
import { songProgressProfile } from "../song-progress-profile";
import { BHK_IMPORT_PATH, type BhkImportRequest } from "./bhk-contract";
import { loadCloudGameSave, storeImportedGameSave, uploadCloudGameSave } from "./cloud";
import { gameSaveSlot } from "./schema";
import { parseSnapshot } from "./snapshot";

export async function importBhkAccount(input: BhkImportRequest, options: SaveImportOptions, owner: string, signal: AbortSignal) {
  const result = await fetch(BHK_IMPORT_PATH, {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    headers: { "content-type": "application/json", "x-haneoka-expected-user": owner },
    body: JSON.stringify(input),
  });
  const body = await result.json() as { snapshot?: unknown; history?: unknown; historyError?: boolean; error?: { code?: string } };
  if (!result.ok || !body.snapshot) throw new Error(body.error?.code ?? "bhk_unavailable");
  signal.throwIfAborted();
  if (gameToolOwner() !== owner) throw new Error("account_changed");
  const snapshot = parseSnapshot(JSON.stringify(body.snapshot));
  const profile = songProgressProfile({
    uid: snapshot.player._profileId, name: snapshot.player._name, server: snapshot.server,
    region: input.region,
  });
  const cloudReady = !options.save || await loadCloudGameSave(await gameSaveSlot(snapshot), owner)
    .then(() => true, () => false);
  signal.throwIfAborted();
  if (gameToolOwner() !== owner) throw new Error("account_changed");
  const record = await storeImportedGameSave({ snapshot, profile, label: profile.name }, true);
  let history: ReturnType<typeof parseHistory> | undefined;
  let historyFailed = Boolean(body.historyError);
  if (options.history && body.history) {
    try { history = parseHistory(body.history); } catch { historyFailed = true; }
  }
  const { importOnlineGameTools } = await import("../app-save-import");
  if (gameToolOwner() !== owner) throw new Error("account_changed");
  const results = await Promise.allSettled([
    importOnlineGameTools(record, owner, options, history),
    options.save && cloudReady ? uploadCloudGameSave(record, owner) : Promise.resolve(cloudReady),
  ]);
  dispatchEvent(new Event("haneoka-save-import-complete"));
  return { complete: !historyFailed && results.every(entry => entry.status === "fulfilled" && entry.value) };
}
