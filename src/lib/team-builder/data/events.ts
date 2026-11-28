import type { DataRow } from "../data";

export interface EventBonusRule {
  id: number;
  kind: "points" | "items" | "power" | "unknown";
  resourceTypeConstraint: number;
  memberCardId: number;
  supportCardId: number;
  characterId: number;
  bandId: number;
  attribute: number;
  tagId: number;
  perRank: { rank: number; basisPoints: number | null }[];
  sourceTable: string;
}
/** Detail support tables retain their native groups; challenge never becomes live reward. */
export function projectEventDetail(row: DataRow): DataRow {
  const effects = Array.isArray(row.effects) ? (row.effects as DataRow[]) : [];
  const rules = effects.map((effect): EventBonusRule => {
    const bonusType = Number(effect.eventBonusType ?? effect.bonusType);
    const ranks = Array.isArray(effect.perRank)
      ? (effect.perRank as DataRow[])
      : [1, 2, 3, 4, 5].map((rank) => ({ rank, value: effect[`rank${rank}EffectValue`] }));
    return {
      id: Number(effect.id ?? effect.sourceId),
      kind: ({ 0: "points", 1: "items", 2: "power" } as const)[bonusType as 0 | 1 | 2] ?? "unknown",
      resourceTypeConstraint: Number(effect.resourceTypeConstraint),
      memberCardId: Number(effect.memberCardId ?? 0),
      supportCardId: Number(effect.supportCardId ?? 0),
      characterId: Number(effect.characterId ?? 0),
      bandId: Number(effect.bandId ?? 0),
      attribute: Number(effect.cardType ?? 0),
      tagId: Number(effect.tagId ?? 0),
      perRank: ranks.map((rank) => ({
        rank: Number(rank.rank),
        basisPoints: typeof rank.value === "number" && Number.isFinite(rank.value) ? rank.value : null,
      })),
      sourceTable: String(effect.sourceTable ?? "MasterEventEffect"),
    };
  });
  const support =
    row.support && typeof row.support === "object" && !Array.isArray(row.support) ? (row.support as DataRow) : {};
  return {
    ...row,
    detailStatus: Array.isArray(row.effects) && Object.keys(support).length ? "loaded" : "summary-or-partial",
    bonusRules: {
      points: rules.filter((rule) => rule.kind === "points"),
      items: rules.filter((rule) => rule.kind === "items"),
      power: rules.filter((rule) => rule.kind === "power"),
      unknown: rules.filter((rule) => rule.kind === "unknown"),
    },
    tables: support,
  };
}
