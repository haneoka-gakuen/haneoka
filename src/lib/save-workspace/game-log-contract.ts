// L3 — GEB
// Input: A session read from a game device log.
// Output: The bounded import request accepted by the site and collector.
// Pos: [Map](../L2-2.md); shared game-log import contract.
// Effects/Dependencies: Pure input validation.
export const GAME_LOG_IMPORT_PATH = "/api/v1/account/game-log-import";
export const GAME_LOG_REGIONS = ["auto", "jp", "tw", "en", "kr"] as const;
export type GameLogRegion = typeof GAME_LOG_REGIONS[number];

export interface GameLogImportRequest {
  region: GameLogRegion;
  playerId: string;
  credential: string;
  bid: string | null;
  clientVersion: string;
  masterVersion: string | null;
  resourceVersion: string | null;
  history: boolean;
}

const printable = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);

const optional = (value: unknown, max: number): string | null =>
  value === undefined || value === null || value === "" ? null : printable(value, max) ? value : null;

export function parseGameLogImport(input: unknown): GameLogImportRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { region, playerId, credential, bid, clientVersion, masterVersion, resourceVersion, history } =
    input as Partial<GameLogImportRequest>;
  if (!GAME_LOG_REGIONS.includes(region as GameLogRegion) ||
      !printable(playerId, 128) || !/^[0-9A-Za-z-]+$/u.test(playerId) ||
      !printable(credential, 512) || !/^[\x21-\x7e]+$/u.test(credential) ||
      !printable(clientVersion, 32) || !/^\d{1,4}(?:\.\d{1,4}){1,4}$/u.test(clientVersion) ||
      (bid !== undefined && bid !== null && bid !== "" && (!printable(bid, 64) || !/^\d+$/u.test(bid))) ||
      (masterVersion !== undefined && masterVersion !== null && masterVersion !== "" && !printable(masterVersion, 128)) ||
      (resourceVersion !== undefined && resourceVersion !== null && resourceVersion !== "" && !printable(resourceVersion, 128)) ||
      typeof history !== "boolean")
    return null;
  return {
    region: region!, playerId, credential, bid: optional(bid, 64), clientVersion,
    masterVersion: optional(masterVersion, 128), resourceVersion: optional(resourceVersion, 128), history,
  };
}
