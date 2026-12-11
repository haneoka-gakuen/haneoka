// L3 — GEB
// Input: Published lot and prize weights and the executed gacha product.
// Output: Fixed pickup weight scales and recognition of the standard SR slot.
// Pos: [Map](L2-2.md); shared by draw simulation and gacha history.
// Effects/Dependencies: Pure calculations over the catalogue.

type Row = Readonly<Record<string, unknown>>;

export const GACHA_DRAW_MODEL_VERSION = 2;

export function drawPrizeWeightScales(lot: number, prizes: number, pickup: number) {
  const regular = prizes - pickup;
  // Legacy assets round regular prize shares down. The advertised UP mass remains fixed.
  if (regular > 0 && prizes <= lot + 1e-12) return { pickup: 1, regular: Math.max(0, lot - pickup) / regular };
  const scale = lot / prizes;
  return { pickup: scale, regular: scale };
}

export function isStandardSrGachaSlot(pool: Row, product: Row) {
  const type = Number(product.guaranteedType);
  return pool.guaranteeRule === "slot" && Number(product.drawCount) === 10 &&
    Number(product.guaranteedCount) === 1 && Number(product.guaranteedRarity) === 3 &&
    (type === 1 || type === 4) && product.guaranteedNew === false;
}
