// L3 — GEB
// Input: 区服、资料版本、卡池、抽取商品、目标持有量和可用兑换档。
// Output: 整个商品结算后的抽齐概率、抽数与消耗。
// Pos: [Map](L2-2.md)；卡池预测的独立计算线程。
// Effects/Dependencies: 通过 Worker 消息返回预测，不读取全局账号或本地存档。
import { FORECAST_MAX_STATES, forecastGacha, type ForecastSource, type ForecastTarget } from "../lib/gacha-forecast";
import { forecastExchangeCosts, type ForecastExchanges } from "../lib/gacha-forecast-exchange";

export interface ForecastRequest {
  source: ForecastSource;
  item: Record<string, unknown>;
  option: Record<string, unknown>;
  targets: ForecastTarget[];
  exchanges?: ForecastExchanges;
}

self.onmessage = ({ data }: MessageEvent<ForecastRequest>) => {
  const targets = data.targets.map((target) => ({
    ...target,
    exchangeCosts: data.exchanges
      ? forecastExchangeCosts(
          data.exchanges,
          target.key,
          Math.min(FORECAST_MAX_STATES - 1, Math.max(0, target.wanted - target.owned)),
        )
      : undefined,
  }));
  self.postMessage(forecastGacha(data.item, data.option, targets, data.source));
};
