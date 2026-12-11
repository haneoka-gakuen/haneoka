// L3 — GEB
// Input: Pool-specific redemption targets from the same release as the lot table.
// Output: Fixed-price stock available at a common redemption time after stopping and per-copy point costs.
// Pos: [Map](L2-2.md); point exchanges for the recruitment forecast.
// Effects/Dependencies: Assumes a fresh point balance and unused stock.
import type { GachaTargetProgress } from "@haneoka/game-data-exporter/gacha-history-points";
import { GACHA_DRAW_MODEL_VERSION } from "./gacha-draw-weights";

export type ForecastExchanges = Record<string, { cost: number; limit: number; through?: number }[]>;

function commonExchangeWindow(pool: Record<string, unknown>, targets: GachaTargetProgress[]) {
  const ends: unknown[] = Array.isArray(pool.endAt) ? pool.endAt : [];
  const periods = ends.flatMap((stamp, index) => (typeof stamp === "number" && stamp > 0 ? [{ index, stamp }] : []));
  return (
    periods.length > 0 &&
    periods.every(({ index, stamp }) => {
      let first = stamp,
        last = Infinity;
      for (const target of targets) {
        for (const [start, end] of [
          [target.exchangeStartAt, target.exchangeEndAt],
          [target.startAt, target.endAt],
        ]) {
          const from = start?.[index],
            until = end?.[index];
          if (from == null || until == null) return false;
          first = Math.max(first, from);
          if (until > 0) last = Math.min(last, until);
        }
      }
      return first <= last;
    })
  );
}

export function projectForecastExchanges(
  pool: Record<string, unknown>,
  targets: GachaTargetProgress[] | undefined,
  mode:"automatic"|"manual"="automatic",
): ForecastExchanges | undefined {
  if (!targets) return undefined;
  const result: ForecastExchanges = {};
  const featured = new Set(
    (Array.isArray(pool.featured) ? pool.featured : [])
      .filter((row) => row.pickup)
      .map((row) => `${row.resourceType}:${row.resourceId}`),
  );
  const offers = targets.filter(({ reward }) => featured.has(`${reward.resourceType}:${reward.resourceId}`));
  if (mode==="automatic" && offers.length && !commonExchangeWindow(pool, offers)) return undefined;
  const index = (Array.isArray(pool.endAt) ? pool.endAt : []).findIndex(
    (stamp) => typeof stamp === "number" && stamp > 0,
  );
  for (const target of offers) {
    const { resourceType, resourceId, count } = target.reward;
    if (resourceType !== 2 && resourceType !== 3) continue;
    if (count !== 1 || target.pointCost === null || target.resetType !== 1) return undefined;
    const key = `${resourceType === 2 ? "member" : "support"}:${resourceId}`;
    const end = Math.min(target.exchangeEndAt?.[index] || Infinity, target.endAt?.[index] || Infinity);
    (result[key] ??= []).push({
      cost: target.pointCost,
      limit: target.limitCount,
      through: Number.isFinite(end) ? end : undefined,
    });
  }
  for (const stock of Object.values(result)) stock.sort((a, b) => a.cost - b.cost);
  return result;
}

export function forecastExchangeCosts(exchanges: ForecastExchanges, key: string, missing: number): number[] {
  const costs: number[] = [];
  for (const offer of exchanges[key] ?? []) {
    const copies = Math.min(missing - costs.length, offer.limit || missing);
    for (let i = 0; i < copies; i++) costs.push(offer.cost);
  }
  return costs;
}

/** Only changes to prices, availability, probabilities or redemption invalidate a saved calculation. */
export function forecastRulesKey(pool: Record<string, unknown>, exchanges?: ForecastExchanges) {
  const rows = (value: unknown) => (Array.isArray(value) ? value : []);
  const rules = JSON.stringify([
    GACHA_DRAW_MODEL_VERSION,
    pool.startAt,
    pool.endAt,
    pool.guaranteeRule,
    pool.pickUpSelectCount,
    pool.ceilings,
    rows(pool.drawOptions).map((o) => [
      o.id,
      o.drawCount,
      o.price,
      o.firstPrice,
      o.gachaPoint,
      o.guaranteedRarity,
      o.guaranteedType,
      o.guaranteedCount,
      o.guaranteedNew,
      o.limitCount,
      o.resetType,
      o.paymentType,
      o.currencyImage?.split("?")[0],
    ]),
    rows(pool.rates).map((r) => [
      r.weight,
      r.rate,
      r.rarity,
      r.resourceType,
      rows(r.prizes).map((p) => [p.resourceType, p.resourceId, p.count, p.rate, p.rarity, p.pickup]),
    ]),
    Object.entries(exchanges ?? {}).sort(([a], [b]) => a.localeCompare(b, "en")),
  ]);
  let hash = 14695981039346656037n;
  for (const c of new TextEncoder().encode(rules)) hash = BigInt.asUintN(64, (hash ^ BigInt(c)) * 1099511628211n);
  return hash.toString(16);
}
