// L3 — GEB
// Input: Owned card growth, the release master and the reader's per-rarity upgrade targets.
// Output: The growth a search assumes for owned cards, and the upgrades a team needs to reach it.
// Pos: [Map](L2-2.md); lets a Box search find teams that cheap upgrades would make better.
// Effects/Dependencies: Pure; raises levels to the current cap, never lowers recorded growth, never assumes training.
import type { EngineMaster } from "./engine/master";
import { maxMemberGrowth, maxSnapGrowth, type MemberInput, type SnapInput } from "./engine/box";
import { memberLevelCap, snapLevelCap } from "./engine/power";

/** Awakening, LIVE Skill and GEKISO Skill targets for one rarity; null keeps the recorded value. */
export type GrowthTargets = readonly [awakening: number | null, liveSkill: number | null, gekisoSkill: number | null];

/** Term keys for the three member columns in the assumed-upgrades table, matching `assumeMember`. */
export const ASSUMED_MEMBER_COLUMN_TERMS = ["awakening", "liveSkill", "gekisouSkill"] as const;

/** Rarity id → targets. Every owned card also reaches the level its training or limit break allows. */
export type AssumedTargets = Readonly<Record<string, GrowthTargets>>;

const raise = (value: number | null, target: number | null, limit: number) =>
  value === null || target === null ? value : Math.max(value, Math.min(target, limit));

export function assumeMember(master: EngineMaster, row: MemberInput, targets: AssumedTargets): MemberInput {
  const card = master.members.get(row.cardId);
  if (!card) return row;
  const max = maxMemberGrowth(master, card);
  const own = targets[String(card.rarity)] ?? [null, null, null];
  return {
    ...row,
    level: row.awake !== null && row.level !== null
      ? Math.max(row.level, memberLevelCap(master, card, Math.min(row.awake, max.awake)))
      : row.level,
    rank: raise(row.rank, own[0], max.rank),
    liveSkillLevel: raise(row.liveSkillLevel, own[1], max.liveSkillLevel),
    gekisoSkillLevel: raise(row.gekisoSkillLevel, own[2], max.gekisoSkillLevel),
  };
}

/** Rarity id → the limit break a Snapshot is assumed to reach; unset rarities keep theirs. */
export type AssumedSnapTargets = Readonly<Record<string, number | null>>;

export function assumeSnap(master: EngineMaster, row: SnapInput, targets: AssumedSnapTargets = {}): SnapInput {
  const card = master.snaps.get(row.cardId);
  if (!card || row.level === null || row.rank === null) return row;
  const max = maxSnapGrowth(master, card).rank;
  const rank = Math.min(raise(row.rank, targets[String(card.rarity)] ?? null, max) ?? row.rank, max);
  return { ...row, rank, level: Math.max(row.level, snapLevelCap(master, card, rank)) };
}

export type GrowthField = "level" | "rank" | "liveSkillLevel" | "gekisoSkillLevel";
export interface NeededUpgrade {
  kind: "members" | "snaps";
  cardId: number;
  field: GrowthField;
  from: number;
  to: number;
}

export function neededUpgradeTerm(kind: NeededUpgrade["kind"], field: GrowthField) {
  if (kind === "snaps" && field === "rank") return "limitBreak" as const;
  if (field === "level") return "level" as const;
  if (field === "rank") return "awakening" as const;
  if (field === "liveSkillLevel") return "liveSkill" as const;
  return "gekisouSkill" as const;
}

/** What raising recorded growth to the assumed growth takes, card by card. */
export function neededUpgrades(
  recorded: { members: readonly MemberInput[]; snaps: readonly SnapInput[] },
  used: { members: readonly MemberInput[]; snaps: readonly SnapInput[] },
): NeededUpgrade[] {
  const out: NeededUpgrade[] = [];
  const compare = (kind: NeededUpgrade["kind"], before: MemberInput | SnapInput | undefined, after: MemberInput | SnapInput) => {
    if (!before) return;
    for (const field of ["level", "rank", "liveSkillLevel", "gekisoSkillLevel"] as const) {
      const from = (before as Partial<Record<GrowthField, number | null>>)[field];
      const to = (after as Partial<Record<GrowthField, number | null>>)[field];
      if (typeof from === "number" && typeof to === "number" && to > from) out.push({ kind, cardId: after.cardId, field, from, to });
    }
  };
  for (const row of used.members) compare("members", recorded.members.find((item) => item.cardId === row.cardId), row);
  for (const row of used.snaps) compare("snaps", recorded.snaps.find((item) => item.cardId === row.cardId), row);
  return out;
}
