import type { EvidenceGap } from "../model";
import { nativeRow, objectRow, type DataRow, type TeamBuilderData } from "../data";
import { nativeRuleSupports } from "../solver/native-rule-profile";

export interface ChallengeMusicTable {
  identity: TeamBuilderData["identity"] & { sourceId: string };
  sourceTable: "MasterChallengeMusic";
  status: "ready" | "empty" | "missing";
  rows: DataRow[];
  gaps: EvidenceGap[];
}
const gap = (code: string, source: string): EvidenceGap => ({ code, source });

/** Master date strings use the producer's JST clock. Unknown/unset raw strings
 * stay explicit until the native date-loader contract has established them.
 */
function dateMilliseconds(value: unknown, unsetQualified: boolean): unknown {
  if (Array.isArray(value)) return value.map((slot) => dateMilliseconds(slot, unsetQualified));
  if (unsetQualified && value === "") return null;
  if (typeof value !== "string") return value;
  const match = /^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/u.exec(value);
  if (!match) return value;
  const [, year, month, day, hour, minute, second = "00"] = match;
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  const date = new Date(utc);
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month) ||
      date.getUTCDate() !== Number(day) || date.getUTCHours() !== Number(hour) ||
      date.getUTCMinutes() !== Number(minute) || date.getUTCSeconds() !== Number(second)) return value;
  return utc - 9 * 60 * 60 * 1000;
}

/** Optional table transport; an absent mirror never becomes a known-empty playlist. */
export function adaptChallengeMusicTable(identity: TeamBuilderData["identity"], value: unknown): ChallengeMusicTable | undefined {
  if (value === undefined || value === null) return undefined;
  const table = objectRow(value), pin = objectRow(table.identity);
  if (!identity.sourceId || pin.server !== identity.server || pin.releaseId !== identity.releaseId || pin.sourceId !== identity.sourceId)
    throw new Error("Challenge music table identity mismatch");
  if (table.sourceTable !== "MasterChallengeMusic" || !["ready", "empty", "missing"].includes(String(table.status)) ||
      !Array.isArray(table.rows) || table.rows.some((row) => !row || typeof row !== "object" || Array.isArray(row)))
    throw new Error("Challenge music table malformed");
  if ((table.status === "ready" && !table.rows.length) || (table.status !== "ready" && table.rows.length))
    throw new Error("Challenge music table status mismatch");
  const gaps: EvidenceGap[] = [];
  const unsetQualified = nativeRuleSupports(identity, "challenge-context");
  const rows = table.rows.map((value) => {
    const row = nativeRow(value);
    const validTime = (value: unknown) => value === null ||
      (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
    for (const field of ["stratAt", "endAt"] as const) {
      row[field] = dateMilliseconds(row[field], unsetQualified);
      const value = row[field];
      if (!(validTime(value) || (Array.isArray(value) && value.length > 0 && value.length <= 5 && value.every(validTime))))
        gaps.push(gap("native-challenge-music-window-unresolved", `MasterChallengeMusic:${row.id}/${field}`));
    }
    return row;
  });
  return {
    identity: structuredClone({ ...identity, sourceId: identity.sourceId }), sourceTable: "MasterChallengeMusic",
    status: table.status as ChallengeMusicTable["status"], rows, gaps,
  };
}
