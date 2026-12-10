// L3 — GEB
// Input: Local files and the default game server.
// Output: Validated game saves, Box candidates or recruitment histories.
// Pos: [Map](../L2-2.md); browser file import.
// Effects/Dependencies: Reuses the existing save and Box Workers and recruitment parser.
import type { BoxParseResult } from "@haneoka/game-data-exporter";
import { HISTORY_BYTES, parseHistory, type HistorySnapshot } from "@haneoka/game-data-exporter/gacha-history";
import { parseBoxLocally } from "../team-builder/box-import/client";
import { importSaves } from "./import";

export type FileImport =
  | { kind: "save"; records: Awaited<ReturnType<typeof importSaves>> }
  | { kind: "box"; box: BoxParseResult }
  | { kind: "history"; histories: HistorySnapshot[] };

async function readHistoryFiles(files: readonly File[], signal: AbortSignal): Promise<HistorySnapshot[] | null> {
  if (files.length > 128 || files.reduce((sum, file) => sum + file.size, 0) > HISTORY_BYTES * 4) return null;
  const histories: HistorySnapshot[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    if (!file.size || file.size > HISTORY_BYTES * 2) return null;
    const text = await file.text();
    signal.throwIfAborted();
    try { histories.push(parseHistory(JSON.parse(text))); }
    catch { return null; }
  }
  return histories.length ? histories : null;
}

export async function inspectFileImport(
  files: File[],
  server: "jp" | "intl",
  signal: AbortSignal,
  preferHistory = false,
): Promise<FileImport> {
  if (preferHistory) {
    const histories = await readHistoryFiles(files, signal);
    if (histories) return { kind: "history", histories };
  }
  try {
    return { kind: "save", records: await importSaves(files, server, signal) };
  } catch (error) {
    signal.throwIfAborted();
    const code = error instanceof Error ? error.message : "";
    if (code === "save_worker_failed" || code === "box_timeout" || code === "save_file_unreadable") throw error;
    if (!preferHistory) {
      const histories = await readHistoryFiles(files, signal);
      if (histories) return { kind: "history", histories };
    }
    try { return { kind: "box", box: await parseBoxLocally({ files }, { signal }) }; }
    catch {
      signal.throwIfAborted();
      throw error;
    }
  }
}
