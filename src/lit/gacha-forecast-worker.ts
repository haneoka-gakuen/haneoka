// L3 — GEB
// Input: Published pool tables, purchase order, exchange stock and optional player scenarios.
// Output: Selected forecast and incremental comparison rows.
// Pos: [Map](L2-2.md); recruitment forecast worker.
// Effects/Dependencies: Pure calculations, posts progress to the owning page.
import {
  FORECAST_MAX_STATES,
  forecastGacha,
  type ForecastSettings,
  type ForecastSource,
  type ForecastTarget,
  type ForecastResult,
} from "../lib/gacha-forecast";
import { forecastExchangeCosts, type ForecastExchanges } from "../lib/gacha-forecast-exchange";

export interface ForecastRequest {
  source: ForecastSource;
  item: Record<string, unknown>;
  option: Record<string, unknown>;
  targets: ForecastTarget[];
  exchanges?: ForecastExchanges;
  settings: ForecastSettings;
  scenarios?: ForecastTarget[][];
}
export interface Comparison {
  targets: ForecastTarget[];
  base: ForecastResult;
  extra: ForecastResult;
}
self.onmessage = ({ data }: MessageEvent<ForecastRequest>) => {
  const { source, item, option, settings, exchanges } = data;
  const stock = { ...exchanges };
  if (exchanges) for (const [key, offer] of Object.entries(settings.manualExchange ?? {})) stock[key] = [offer];
  function solve(targets: ForecastTarget[], bonus: boolean) {
    return forecastGacha(
      item,
      option,
      targets.map((t) => ({
        ...t,
        exchangeCosts: exchanges
          ? forecastExchangeCosts(stock, t.key, Math.min(FORECAST_MAX_STATES, Math.max(0, t.wanted - t.owned)))
          : undefined,
      })),
      source,
      bonus ? settings : { ...settings, rewards: [] },
    );
  }
  const compare = (targets: ForecastTarget[]): Comparison => {
    const base = solve(targets, false);
    return { targets, base, extra: settings.rewards?.length ? solve(targets, true) : base };
  };
  self.postMessage({ selected: compare(data.targets) });
  for (const targets of data.scenarios ?? []) self.postMessage({ row: compare(targets) });
  self.postMessage({ done: true });
};
