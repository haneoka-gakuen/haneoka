// L3 — GEB
// Input: Versioned save snapshots and local storage requests.
// Output: Sanitized, lossless progress snapshots including lifetime mission counters and IndexedDB records.
// Pos: [Map](../L2-2.md); shared save workspace.
// Effects/Dependencies: Filters account credentials and persists independent local copies.
import { profileRegion } from "../game-records";
import { gameToolOwner } from "../game-tool-account-store";
import { mergeSaveSnapshot, olderSnapshot } from "./snapshot-merge";
import type { SaveSnapshot } from "./schema";
export { parseSnapshot, type SaveSnapshot } from "./schema";
import type { SongProgressProfile } from "../song-progress-profile";
export interface StoredSave {
  id: string;
  label: string;
  importedAt: string;
  snapshot: SaveSnapshot;
  profile?: SongProgressProfile;
}
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("haneoka-save-snapshots", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("snapshots", { keyPath: "id" });
    req.onerror = () => reject(new Error("save_storage_failed", { cause: req.error }));
    req.onblocked = () => reject(new Error("save_storage_busy"));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}
// Legacy device-local keys are strings. Array keys group new records by site account.
type ScopedSave = Omit<StoredSave, "id"> & { id: [string, string] };
const scopedKey = (id: string, owner: string | null): [string, string] => [owner ?? "", id];
const fromScoped = (record: ScopedSave): StoredSave => ({ ...record, id: record.id[1] });
function readVisible(store: IDBObjectStore, owner: string | null, receive: (rows: StoredSave[]) => void) {
  const scope = owner ?? "";
  const legacy = store.getAll(IDBKeyRange.upperBound([], true));
  const scoped = store.getAll(IDBKeyRange.bound([scope], [scope, []]));
  scoped.onsuccess = () => {
    const records = new Map((legacy.result as StoredSave[]).map(row => [row.id, row]));
    for (const row of scoped.result as ScopedSave[]) records.set(row.id[1], fromScoped(row));
    receive([...records.values()]);
  };
}

export async function saveRecords(
  action: "list" | "put" | "delete",
  value?: StoredSave | StoredSave[] | string,
  scope?: { owner: string | null; signal: AbortSignal },
): Promise<StoredSave[]> {
  const owner = scope ? scope.owner : gameToolOwner();
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      scope?.signal.throwIfAborted();
      if (scope && owner !== gameToolOwner()) throw new Error("game_tool_account_changed");
      const tx = db.transaction("snapshots", action === "list" ? "readonly" : "readwrite");
      const store = tx.objectStore("snapshots");
      let records: StoredSave[] = [];
      const read = () => readVisible(store, owner, rows => { records = rows; });
      if (action === "delete") {
        const found = store.getKey(scopedKey(value as string, owner));
        found.onsuccess = () => {
          store.delete(found.result ?? value as string);
          read();
        };
      } else {
        if (action === "put") {
          for (const record of Array.isArray(value) ? value : [value as StoredSave])
            store.put({ ...record, id: scopedKey(record.id, owner) });
        }
        read();
      }
      const abort = () => {
        try { tx.abort(); } catch (error) { if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error; }
      };
      scope?.signal.addEventListener("abort", abort, { once: true });
      tx.oncomplete = () => {
        scope?.signal.removeEventListener("abort", abort);
        resolve(records);
      };
      tx.onerror = tx.onabort = () => {
        scope?.signal.removeEventListener("abort", abort);
        reject(scope?.signal.reason ?? tx.error ?? new Error("save_storage_failed"));
      };
    });
  } finally { db.close(); }
}

export async function mergeImportedRecord(incoming: StoredSave, owner: string | null): Promise<StoredSave> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("snapshots", "readwrite");
      const store = tx.objectStore("snapshots");
      let result = incoming;
      const write = (known?: StoredSave) => {
        if (known && olderSnapshot(known.snapshot, incoming.snapshot)) {
          result = { ...known, id: incoming.id };
          if (known.id !== incoming.id) store.put({ ...result, id: scopedKey(incoming.id, owner) });
          return;
        }
        if (known) {
          result = { ...incoming, snapshot: mergeSaveSnapshot(known.snapshot, incoming.snapshot) };
          if (known.profile && incoming.profile)
            result.profile = { ...incoming.profile, rank: incoming.profile.rank || known.profile.rank, name: incoming.profile.name || known.profile.name };
          else if (known.profile) result.profile = known.profile;
        }
        store.put({ ...result, id: scopedKey(result.id, owner) });
      };
      const current = store.get(scopedKey(incoming.id, owner));
      current.onsuccess = () => {
        if (current.result) {
          write(fromScoped(current.result as ScopedSave));
          return;
        }
        readVisible(store, owner, records => {
          const uid = String(incoming.snapshot.player._profileId ?? "");
          const region = profileRegion(uid);
          const stable = region !== null && (region === "jp") === (incoming.snapshot.server === "jp");
          const candidates = records.filter(record => record.id === incoming.id ||
            stable && record.snapshot.server === incoming.snapshot.server && String(record.snapshot.player._profileId) === uid);
          candidates.sort((a, b) => Date.parse(a.snapshot.savedAt ?? a.importedAt) - Date.parse(b.snapshot.savedAt ?? b.importedAt));
          const known = candidates.reduce<StoredSave | undefined>((previous, row) => previous
            ? { ...row, snapshot: mergeSaveSnapshot(previous.snapshot, row.snapshot) } : row, undefined);
          write(known);
        });
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("save_storage_failed"));
    });
  } finally { db.close(); }
}
