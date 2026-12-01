// L3 — GEB
// Input: A pool and its release's published point exchanges, optionally with account counters.
// Output: SDK redemption targets for history and featured-card exchange stock for forecasts.
// Pos: [Map](L2-2.md); shared by history and recruitment forecasts.
// Effects/Dependencies: Reads the game-data exporter's fixed-price redemption rules.
import { historyObject } from "@haneoka/game-data-exporter/gacha-history";
import { projectForecastExchanges } from "./gacha-forecast-exchange.ts";
import {
  gachaTargetProgress,
  type GachaPointRegion,
  type HistoryAccountState,
} from "@haneoka/game-data-exporter/gacha-history-points";

export function poolExchangeTargets(
  pool: Record<string, unknown>,
  published: unknown,
  server: GachaPointRegion,
  state?: HistoryAccountState | null,
) {
  const exchanges = historyObject(published);
  if (!exchanges.entries || typeof exchanges.entries !== "object" || Array.isArray(exchanges.entries)) return undefined;
  const entries = historyObject(exchanges.entries);
  const options = Array.isArray(pool.drawOptions) ? pool.drawOptions.map(historyObject) : [];
  const matching = Object.values(entries)
    .map(historyObject)
    .filter((exchange) => {
      const currency = historyObject(exchange.currency);
      return currency.resourceType === 7 && String(currency.resourceId) === pool.id;
    });
  // Older public releases omit product identities and reset/stepped-price fields.
  if (
    !pool.id ||
    !options.length ||
    options.some((option) => option.id == null) ||
    matching.some(
      (exchange) =>
        !Array.isArray(exchange.products) ||
        exchange.products.some((value) => {
          const target = historyObject(value);
          return (
            target.id == null ||
            target.resetType == null ||
            !Array.isArray(target.paymentSteps) ||
            !Array.isArray(target.paymentStepResourceCounts)
          );
        }),
    )
  )
    return undefined;
  if (!matching.length) return [];
  const selected = options
    .filter(
      (option) =>
        typeof option.gachaPoint === "number" &&
        option.gachaPoint > 0 &&
        typeof option.drawCount === "number" &&
        option.drawCount > 0,
    )
    .sort((a, b) => Number(a.drawCount) - Number(b.drawCount))[0];
  if (!selected) return [];
  return gachaTargetProgress(pool, exchanges, state ?? null, {
    server,
    gachaProductId: String(selected.id),
  });
}

export function catalogForecastExchanges(pool: Record<string, unknown>, catalog: unknown, server: GachaPointRegion) {
  const history = historyObject(historyObject(catalog).history);
  return projectForecastExchanges(pool, poolExchangeTargets(pool, history.exchanges, server));
}
