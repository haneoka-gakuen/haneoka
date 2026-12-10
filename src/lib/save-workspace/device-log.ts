// L3 — GEB
// Input: A game DeviceLogs file or a USB-connected phone's latest log.
// Output: The latest player session, with no credential written anywhere.
// Pos: [Map](../L2-2.md); game-log account import source.
// Effects/Dependencies: Reads only the release's DeviceLogs folder; formats stay in memory.
import { ANDROID_CHANNELS, type DeviceReader } from "@haneoka/game-data-exporter";

export interface GameLogSession {
  playerId: string;
  credential: string;
  bid: string | null;
  clientVersion: string;
  masterVersion: string | null;
  resourceVersion: string | null;
}

export interface DeviceGameLog {
  text: string;
  name: string;
  packageId: string;
  server: "jp" | "intl";
}

const LOG_BYTES = 32 * 1024 * 1024;
const header = /^[ \t]*h=(\{.*\})[ \t]*\r?$/gmu;
const player = /^[0-9A-Za-z-]{1,128}$/u;
const credential = /^[\x21-\x7e]{8,512}$/u;
const version = /^\d{1,4}(?:\.\d{1,4}){1,4}$/u;
const optional = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value)
    ? value : null;

/** The last complete request block with a player identity and credential. */
export function latestGameLogSession(text: string): GameLogSession | null {
  let found: GameLogSession | null = null;
  for (const match of text.matchAll(header)) {
    let values: Record<string, unknown>;
    try { values = JSON.parse(match[1]!) as Record<string, unknown>; }
    catch { continue; }
    const id = values["x-player-id"], secret = values["x-player-credential"], client = values["x-client-version"];
    if (typeof id !== "string" || !player.test(id) || typeof secret !== "string" || !credential.test(secret) ||
        typeof client !== "string" || !version.test(client)) continue;
    const bid = optional(values["x-player-bid"], 64);
    const masterVersion = optional(values["x-master-version"], 128);
    const resourceVersion = optional(values["x-resource-version"], 128);
    if (!found || found.playerId !== id)
      found = { playerId: id, credential: secret, bid, clientVersion: client, masterVersion, resourceVersion };
    else
      found = {
        playerId: id, credential: secret, bid: bid ?? found.bid, clientVersion: client,
        masterVersion: masterVersion ?? found.masterVersion, resourceVersion: resourceVersion ?? found.resourceVersion,
      };
  }
  return found;
}

/** A multi-file picker can contain partial logs. Prefer the newest complete session. */
export async function readGameLogFiles(files: readonly File[], signal: AbortSignal) {
  const date = (file: File) => /(?:^|[^\d])(\d{8})\.log$/iu.exec(file.name)?.[1] ?? "";
  const sorted = [...files].sort((a, b) => date(b).localeCompare(date(a)) || b.lastModified - a.lastModified);
  let oversized = false;
  for (const file of sorted) {
    signal.throwIfAborted();
    if (file.size > LOG_BYTES) { oversized = true; continue; }
    const session = latestGameLogSession(await file.text());
    if (session) { signal.throwIfAborted(); return { session, name: file.name }; }
  }
  throw new Error(oversized ? "game_log_too_large" : "game_log_no_session");
}

async function readText(port: DeviceReader, path: string, signal: AbortSignal): Promise<string> {
  const reader = port.read(path), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > LOG_BYTES) throw new Error("game_log_too_large");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

/** Reads the newest `.log` from the selected package or all installed games. */
export async function readAndroidGameLog(port: DeviceReader, signal: AbortSignal, packageId?: string): Promise<DeviceGameLog | null> {
  const found: { channel: typeof ANDROID_CHANNELS[number]; root: string; name: string }[] = [];
  for (const channel of ANDROID_CHANNELS) {
    if (packageId && channel.packageId !== packageId) continue;
    signal.throwIfAborted();
    const root = `/sdcard/Android/data/${channel.packageId}/files/DeviceLogs`;
    try {
      if (await port.type(root) !== "directory") continue;
    } catch (error) {
      if (String(error).includes("device_permission")) throw error;
      continue;
    }
    const names: string[] = [];
    for await (const entry of port.list(root)) {
      signal.throwIfAborted();
      if (entry.type === "file" && /^\d{8}\.log$/u.test(entry.name)) names.push(entry.name);
    }
    names.sort();
    for (const name of names.slice(-3)) found.push({ channel, root, name });
  }
  if (!found.length) return null;
  found.sort((a, b) => b.name.localeCompare(a.name));
  for (const entry of found) {
    const text = await readText(port, `${entry.root}/${entry.name}`, signal);
    if (latestGameLogSession(text)) {
      return { text, name: entry.name, packageId: entry.channel.packageId, server: entry.channel.server };
    }
  }
  throw new Error("game_log_no_session");
}
