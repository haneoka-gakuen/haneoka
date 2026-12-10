// L3 — GEB
// Input: Two sanitized snapshots of the same game save slot.
// Output: The latest snapshot with known inventory and lifetime song records retained.
// Pos: [Map](../L2-2.md); shared by local imports and private cloud writes.
// Effects/Dependencies: Pure; newer captures take precedence over older captures.
import type { SaveSnapshot } from "./schema";

type Row = Record<string, unknown>;
const fields: Record<string, readonly string[]> = {
  _memberCards: ["_masterId"], _supportCards: ["_masterId"],
  _characters: ["_masterCharacterId", "_characterId", "_masterId"],
  _bandItems: ["_masterId", "_id"],
  _liveMusicResults: ["_mLiveMusicId", "_masterMusicId", "_masterId"],
};
const first = (row: Row, keys: readonly string[]) => keys.map(key => row[key]).find(value => value != null);
function recordKey(field: string, row: Row): string | undefined {
  if (field === "_missionCounters") {
    const type = first(row, ["_missionType", "missionType", "MissionType", "mission_type", "missionType_"]);
    const p1 = first(row, ["_param1", "param1", "Param1", "param_1", "param1_"]) ?? 0;
    const p2 = first(row, ["_param2", "param2", "Param2", "param_2", "param2_"]) ?? 0;
    return type == null ? undefined : [type, p1, p2].join("/");
  }
  const id = first(row, fields[field]!);
  return id == null ? undefined : String(id);
}
const cumulativeFields = new Set(["_exp", "_rank", "_awakeCount", "_liveSkillLevel", "_performanceSkillLevel", "_level",
  "_easyClearedStatus", "_normalClearedStatus", "_hardClearedStatus", "_expertClearedStatus"]);
function mergeRows(field: string, previous: Row[], incoming: Row[]) {
  const rows = previous.slice();
  const index = new Map<string, number>();
  const unidentified = new Set<string>();
  rows.forEach((row, i) => {
    if (!row || typeof row !== "object") return;
    const key = recordKey(field, row);
    if (key !== undefined) index.set(key, i);
    else unidentified.add(JSON.stringify(row));
  });
  for (const row of incoming) {
    if (!row || typeof row !== "object") continue;
    const key = recordKey(field, row);
    const i = key === undefined ? undefined : index.get(key);
    if (i === undefined) {
      if (key !== undefined) index.set(key, rows.length);
      else {
        const json = JSON.stringify(row);
        if (unidentified.has(json)) continue;
        unidentified.add(json);
      }
      rows.push(row);
      continue;
    }
    const old = rows[i]!;
    const merged = { ...old, ...row };
    for (const [k, value] of Object.entries(row)) {
      if (value == null && old[k] != null) merged[k] = old[k];
      else if (cumulativeFields.has(k) && /^\d{1,19}$/u.test(String(value)) && /^\d{1,19}$/u.test(String(old[k])) &&
        BigInt(String(value)) < BigInt(String(old[k]))) merged[k] = old[k];
    }
    if (field === "_missionCounters") {
      const names = ["progress", "Progress", "progress_", "_progress"];
      const oldCount = first(old, names), newCount = first(row, names);
      if (/^\d{1,19}$/u.test(String(oldCount)) && /^\d{1,19}$/u.test(String(newCount))) {
        const value = BigInt(String(oldCount)) > BigInt(String(newCount)) ? oldCount : newCount;
        for (const name of names) if (Object.hasOwn(merged, name)) merged[name] = value;
      }
    }
    rows[i] = merged;
  }
  return rows;
}

export function olderSnapshot(known: SaveSnapshot, incoming: SaveSnapshot) {
  return known.savedAt !== null && incoming.savedAt !== null && Date.parse(known.savedAt) > Date.parse(incoming.savedAt);
}
export function mergeSaveSnapshot(known: SaveSnapshot, incoming: SaveSnapshot): SaveSnapshot {
  if (olderSnapshot(known, incoming)) return known;
  const undated = incoming.savedAt === null && known.savedAt !== null;
  const player = undated ? { ...incoming.player, ...known.player } : { ...known.player, ...incoming.player };
  for (const field of [...Object.keys(fields), "_missionCounters"]) {
    const old = known.player[field], rows = incoming.player[field];
    if (Array.isArray(old)) player[field] = Array.isArray(rows) ? mergeRows(field, old, rows) : old;
  }
  const snapshot = { ...known, ...incoming, savedAt: incoming.savedAt ?? known.savedAt, player };
  for (const field of ["settings", "persist", "permanent"] as const) {
    if (known[field]) snapshot[field] = undated ? { ...incoming[field], ...known[field] } : { ...known[field], ...incoming[field] };
  }
  return snapshot;
}
