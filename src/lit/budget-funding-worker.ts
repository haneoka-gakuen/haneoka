// L3 — GEB
// Input: Full funding catalogue, recorded purchases, region, purchase window, Star need and per-offer stock.
// Output: The cheapest pack combinations from suggestFunding.
// Pos: [Map](L2-2.md); pack funding search worker.
// Effects/Dependencies: Pure calculation; the owning component terminates it on invalidation.
import { suggestFunding, type FundingChoice, type FundingNeed, type FundingOffer } from "../lib/budget-funding";

export interface FundingRequest {
  offers: FundingOffer[];
  existing: FundingChoice[];
  currency: string;
  from: string;
  need: FundingNeed;
  remaining: Record<string, number>;
}
export type FundingResult = ReturnType<typeof suggestFunding>;

self.onmessage = ({ data }: MessageEvent<FundingRequest>) => {
  self.postMessage(suggestFunding(data.offers, data.existing, data.currency, data.from, data.need, data.remaining));
};
