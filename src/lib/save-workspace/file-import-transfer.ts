// L3 — GEB
// Input: A parsed import and the receiving page.
// Output: An expiring, one-use transfer within the current browser tab.
// Pos: [Map](../L2-2.md); browser file import.
// Effects/Dependencies: Holds parsed, sanitized data in IndexedDB until the receiving page opens it.
import { navigationDocumentUrl } from "../document-url";
import { gameToolOwner } from "../game-tool-account-store";
import type { FileImport } from "./file-import";

type Target = "account" | "team-builder" | "gacha-history";
type Transfer = { id: string; owner: string | null; target: Target; value: FileImport; expires: number };
const param = "fileImport";
const key = "haneoka:file-import";

async function transfer(action: (store: IDBObjectStore) => IDBRequest | undefined): Promise<Transfer | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("haneoka-file-import", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("transfers", { keyPath: "id" }).createIndex("expires", "expires");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("transfers", "readwrite");
      const store = tx.objectStore("transfers");
      const expired = store.index("expires").openCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      const request = action(store);
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function sendFileImport(locale: string, value: FileImport, server: "jp" | "intl", signal: AbortSignal) {
  const target: Target = value.kind === "save" ? "account" : value.kind === "box" ? "team-builder" : "gacha-history";
  const id = crypto.randomUUID();
  const owner = gameToolOwner();
  const previous = sessionStorage.getItem(key);
  await transfer(store => {
    if (previous) store.delete(previous);
    store.put({ id, owner, target, value, expires: Date.now() + 5 * 60_000 } satisfies Transfer);
    return undefined;
  });
  if (signal.aborted || owner !== gameToolOwner()) {
    await transfer(store => { store.delete(id); return undefined; });
    return;
  }
  sessionStorage.setItem(key, id);
  const path = target === "account" ? "account/games" : target;
  const url = new URL("/" + locale + "/" + path + "/", location.origin);
  url.searchParams.set(param, id);
  if (target === "team-builder") {
    url.searchParams.set("server", server);
    url.searchParams.set("tab", "box");
  }
  location.assign(url);
}

export async function takeFileImport(target: Target): Promise<FileImport | undefined> {
  const id = navigationDocumentUrl().searchParams.get(param);
  if (!id || id !== sessionStorage.getItem(key)) return;
  const row = await transfer(store => {
    const request = store.get(id);
    request.addEventListener("success", () => {
      if (request.result?.target === target) store.delete(id);
    });
    return request;
  });
  if (!row || row.target !== target) return;
  sessionStorage.removeItem(key);
  const url = new URL(location.href);
  url.searchParams.delete(param);
  history.replaceState(history.state, "", url);
  if (row.expires > Date.now() && row.owner === gameToolOwner()) return row.value;
}
