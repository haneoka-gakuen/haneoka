// L3 — GEB
// Input: A session read from the game's device log and the reader's import options.
// Output: An imported save, card/character/band-item progress and Gacha History.
// Pos: [Map](../L2-2.md); client-side game-log import.
// Effects/Dependencies: One authenticated site call; the credential stays in this request only.
import { parseHistory } from "@haneoka/game-data-exporter/gacha-history";
import type { SaveImportOptions } from "../app-bridge";
import { profileRegion } from "../game-records";
import { gameToolOwner } from "../game-tool-account-store";
import { songProgressProfile } from "../song-progress-profile";
import { GAME_LOG_IMPORT_PATH, type GameLogImportRequest } from "./game-log-contract";
import { retryAccountHistorySource, updateAccountSave, type AccountUpdateSource } from "./account-update";
import { parseSnapshot, savedPlayerRank, type SaveSnapshot } from "./schema";
import type { GameLogSession } from "./device-log";

export type GameLogRegion = "jp" | "tw" | "en" | "kr";

export interface GameLogImportResult {
  snapshot: SaveSnapshot;
  history?: ReturnType<typeof parseHistory>;
  region: GameLogRegion;
  historyError: boolean;
}

const regions = new Set<GameLogRegion>(["jp", "tw", "en", "kr"]);

export async function readGameLogAccount(session: GameLogSession, owner: string, signal: AbortSignal, historyRequested = true): Promise<GameLogImportResult> {
  const request: GameLogImportRequest = {
    region: "auto", playerId: session.playerId, credential: session.credential, bid: session.bid,
    clientVersion: session.clientVersion, masterVersion: session.masterVersion, resourceVersion: session.resourceVersion,
    history: historyRequested,
  };
  const response = await fetch(GAME_LOG_IMPORT_PATH, {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    headers: { "content-type": "application/json", "x-haneoka-expected-user": owner },
    body: JSON.stringify(request),
  });
  const body = await response.json() as {
    region?: unknown; snapshot?: unknown; history?: unknown; historyError?: unknown;
    error?: { code?: string };
  };
  if (!response.ok || !body.snapshot) throw new Error(body.error?.code ?? "game_log_unavailable");
  const snapshot = parseSnapshot(JSON.stringify(body.snapshot));
  const region = body.region;
  if (typeof region !== "string" || !regions.has(region as GameLogRegion) ||
      snapshot.server !== (region === "jp" ? "jp" : "intl"))
    throw new Error("game_log_invalid_data");
  const playerRegion = profileRegion(String(snapshot.player._profileId ?? ""));
  if (playerRegion && playerRegion !== region) throw new Error("save_account_mismatch");
  let history: GameLogImportResult["history"], failed = Boolean(body.historyError);
  if (body.history !== undefined && body.history !== null) {
    try {
      const parsed = parseHistory(body.history);
      const expected = { jp: "jp", tw: "global-hmt", en: "global-en", kr: "global-kr" }[region as GameLogRegion];
      if (parsed.source.server === expected) history = parsed;
      else failed = true;
    }
    catch { failed = true; }
  }
  return { snapshot, history, region: region as GameLogRegion, historyError: failed };
}

export async function importGameLogAccount(result: GameLogImportResult, options: SaveImportOptions, owner: string,
  expectedSlot?: string, historyOnly = false, source: AccountUpdateSource = { kind: "log" }) {
  if (gameToolOwner() !== owner) throw new Error("account_changed");
  const snapshot = result.snapshot;
  const uid = String(snapshot.player._profileId ?? "");
  const profile = songProgressProfile({ uid, name: snapshot.player._name, rank: savedPlayerRank(snapshot.player), server: snapshot.server, region: result.region });
  const record = { snapshot, profile, label: profile.name || uid };
  const update = historyOnly && expectedSlot
    ? await retryAccountHistorySource(owner, expectedSlot, record, result.history, result.historyError)
    : await updateAccountSave(record, options, owner, source, {
      expectedSlot, history: result.history, historyError: result.historyError,
    });
  return { complete: !Object.values(update.parts).some(state => state.endsWith("failed")), update };
}
