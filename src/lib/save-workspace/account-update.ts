// L3 — GEB
// Input: A decoded save, its acquisition method and the selected import preferences.
// Output: An owner/slot-scoped receipt with independent tool and cloud results.
// Pos: [Map](../L2-2.md); browser account update and retry.
// Effects/Dependencies: Retains retry inputs in IndexedDB and uses existing save and tool stores.
import type { HistorySnapshot } from "@haneoka/game-data-exporter/gacha-history";
import type { SaveImportOptions } from "../app-bridge";
import { profileRegion } from "../game-records";
import { hashGameToolKey } from "../game-tool-accounts";
import { gameToolOwner } from "../game-tool-account-store";
import { loadCloudGameSave, storeImportedGameSave, uploadCloudGameSave } from "./cloud";
import { olderSnapshot } from "./snapshot-merge";
import { gameSaveSlot, saveSections } from "./schema";
import { saveRecords, type StoredSave } from "./snapshot";

export type AccountUpdateSource = { kind: "files" | "folder" | "log" | "log-app" }
  | { kind: "adb"; packageId: string } | { kind: "log-usb"; packageId?: string };
export type AccountUpdatePart = keyof SaveImportOptions;
export type AccountUpdateStatus = "local" | "cloud" | "missing" | "off" | "failed" | "local-failed" | "source-failed" | "older";
export interface AccountUpdate {
  slot: string;
  updatedAt: string;
  source: AccountUpdateSource;
  historySource?: AccountUpdateSource;
  options: SaveImportOptions;
  parts: Record<AccountUpdatePart, AccountUpdateStatus>;
}
interface Receipt extends AccountUpdate {
  importKey?: string;
  history?: HistorySnapshot;
  historyKey?: string;
  countsOnly?: boolean;
}
type Input = Pick<StoredSave, "label" | "snapshot" | "profile">;
const parts = ["save", "team", "songs", "history", "link"] as const;
const keyOf = (owner: string | null, slot: string) => JSON.stringify([owner, slot]);
const lockOf = (owner: string | null, slot: string) => "haneoka-save-update:" + keyOf(owner, slot);

function checkOwner(owner: string | null) {
  if (gameToolOwner() !== owner) throw new Error("account_changed");
}

async function receipt(owner: string | null, slot: string, value?: Receipt): Promise<Receipt | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("haneoka-account-save-updates", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("updates");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<Receipt | undefined>((resolve, reject) => {
      const tx = db.transaction("updates", value ? "readwrite" : "readonly");
      const store = tx.objectStore("updates"), key = keyOf(owner, slot);
      const get = value ? undefined : store.get(key);
      if (value) store.put(value, key);
      tx.oncomplete = () => resolve(get?.result ?? value);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("save_storage_failed"));
    });
  } finally { db.close(); }
}

export function getAccountUpdate(owner: string | null, slot: string): Promise<AccountUpdate | undefined> {
  return navigator.locks.request(lockOf(owner, slot), { mode: "shared" }, () => receipt(owner, slot));
}

async function runPart(report: Receipt, part: AccountUpdatePart, record: StoredSave, owner: string | null): Promise<AccountUpdateStatus> {
  checkOwner(owner);
  if (part === "save") {
    if (!owner) return "local";
    const saved = await uploadCloudGameSave(record, owner);
    if (saved === "older") return "older";
    return saved ? "cloud" : "local-failed";
  }
  const tools = await import("../app-save-import");
  if (part === "link") {
    if (!owner) return "off";
    const linked = await tools.linkBrowserSave(record, owner);
    return linked === "off" ? "off" : linked ? "cloud" : "failed";
  }
  if (part !== "history") {
    const state = await tools.importBrowserTool(record, part, owner);
    return part === "songs" && report.countsOnly && (state === "local" || state === "cloud") ? "missing" : state;
  }
  const { historyStore } = await import("../gacha-history-store");
  const history = report.history
    ? await tools.storeBrowserHistory(record, report.history)
    : (await historyStore.list()).find(row => row.key === report.historyKey || row.aliases?.includes(report.historyKey!));
  if (!history) return "source-failed";
  report.historyKey = history.key;
  delete report.history;
  // A sync retry can start from the committed local history even after a reload.
  report.parts.history = "local-failed";
  await receipt(owner, report.slot, report);
  return tools.syncBrowserHistory(record, history, owner, report.options.link);
}

async function run(report: Receipt, record: StoredSave, owner: string | null, selected: readonly AccountUpdatePart[]) {
  for (const part of selected) {
    checkOwner(owner);
    try { report.parts[part] = await runPart(report, part, record, owner); }
    catch { report.parts[part] = (part === "history" && report.historyKey) || part === "save" ? "local-failed" : "failed"; }
    checkOwner(owner);
    if (part === "save" && report.parts.save === "older") {
      for (const remaining of selected) report.parts[remaining] = "older";
      delete report.history;
      await receipt(owner, report.slot, report);
      break;
    }
    await receipt(owner, report.slot, report);
  }
  dispatchEvent(new Event("haneoka-save-import-complete"));
  return report;
}

export async function updateAccountSave(input: Input, options: SaveImportOptions, owner: string | null, source: AccountUpdateSource,
  extra: { expectedSlot?: string; history?: HistorySnapshot; historyError?: boolean } = {}): Promise<AccountUpdate> {
  const region = profileRegion(String(input.snapshot.player._profileId ?? ""));
  if (region && (region === "jp") !== (input.snapshot.server === "jp")) throw new Error("save_account_mismatch");
  const slot = await gameSaveSlot(input.snapshot);
  if (extra.expectedSlot && extra.expectedSlot !== slot) throw new Error("save_account_mismatch");
  const importKey = await hashGameToolKey(JSON.stringify([input.snapshot, input.profile, input.label,
    source, parts.map(part => options[part]), extra.history, Boolean(extra.historyError)]));
  return navigator.locks.request(lockOf(owner, slot), async () => {
    checkOwner(owner);
    const previous = await receipt(owner, slot);
    if (previous?.importKey === importKey) {
      const stored = (await saveRecords("list")).find(row => row.id === slot);
      checkOwner(owner);
      if (stored) return previous;
    }
    const cloudReady = !owner || !options.save || await loadCloudGameSave(slot, owner).then(() => true, () => false);
    checkOwner(owner);
    const record = await storeImportedGameSave(input);
    checkOwner(owner);
    const { inventory, charts, counters } = saveSections(input.snapshot.player);
    const report: Receipt = {
      slot, importKey, updatedAt: record.importedAt, source, options, countsOnly: !charts && counters,
      parts: {
        save: owner && options.save ? "local-failed" : "local",
        team: !options.team ? "off" : inventory ? "failed" : "missing",
        songs: !options.songs ? "off" : charts || counters ? "failed" : "missing",
        history: !options.history ? "off" : extra.history ? "failed" : extra.historyError ? "source-failed" : "missing",
        link: options.link && owner ? "failed" : "off",
      },
    };
    if (olderSnapshot(record.snapshot, input.snapshot)) {
      for (const part of parts) if (report.parts[part] !== "off" && report.parts[part] !== "missing") report.parts[part] = "older";
      return report;
    }
    if (options.history && extra.history) report.history = extra.history;
    const selected = parts.filter(part => (part !== "save" || cloudReady) &&
      (report.parts[part] === "failed" || report.parts[part] === "local-failed"));
    if (report.parts.history === "missing") {
      if (previous?.parts.history.endsWith("failed")) {
        report.parts.history = previous.parts.history;
        report.history = previous.history;
        report.historyKey = previous.historyKey;
        report.historySource = previous.historySource ?? previous.source;
      }
    }
    await receipt(owner, slot, report);
    return run(report, record, owner, selected);
  });
}

async function retry(owner: string | null, slot: string, part: AccountUpdatePart,
  source?: { history?: HistorySnapshot; failed: boolean }, manualSave = false): Promise<AccountUpdate> {
  return navigator.locks.request(lockOf(owner, slot), async () => {
    checkOwner(owner);
    const report = await receipt(owner, slot);
    if (!report) throw new Error("save_missing");
    if (manualSave && part === "save" && report.parts.save === "local") {
      report.parts.save = "local-failed";
      await receipt(owner, slot, report);
    }
    if (!report.parts[part].endsWith("failed")) return report;
    if (part === "save" && owner) {
      try { await loadCloudGameSave(slot, owner); }
      catch { checkOwner(owner); return report; }
    }
    const record = (await saveRecords("list")).find(row => row.id === slot);
    if (!record) throw new Error("save_missing");
    if (source) {
      if (report.parts.history !== "source-failed") return report;
      if (!source.history) {
        report.parts.history = source.failed ? "source-failed" : "missing";
        await receipt(owner, slot, report);
        return report;
      }
      report.history = source.history;
    }
    return run(report, record, owner, [part]);
  });
}

export const syncAccountSave = (owner: string, slot: string) => retry(owner, slot, "save", undefined, true);

export const retryAccountUpdate = (owner: string | null, slot: string, part: AccountUpdatePart) => retry(owner, slot, part);

export async function retryAccountHistorySource(owner: string, slot: string, input: Input, history: HistorySnapshot | undefined, failed: boolean) {
  if (await gameSaveSlot(input.snapshot) !== slot) throw new Error("save_account_mismatch");
  return retry(owner, slot, "history", { history, failed });
}
