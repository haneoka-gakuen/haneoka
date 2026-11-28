import type { MetricValue } from "./contracts.ts";
import { unavailableMetric } from "./score.ts";

export { battleScoreThreshold } from "./solver/score-ranks.ts";

export interface RewardRow {
  count: number;
  probability: number;
}

export function eventRewardMetrics(): { points: MetricValue; items: MetricValue } {
  return {
    points: unavailableMetric(
      "event-point-formula-and-active-event-inputs",
      "MasterEvent/MasterLiveEventPoint + event result service",
    ),
    items: unavailableMetric(
      "event-item-conversion-and-lottery",
      "active event reward/conversion tables + event result service",
    ),
  };
}
