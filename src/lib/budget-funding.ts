// L3 — GEB
// Input: Regional shop offers, account eligibility and purchases dated by game day.
// Output: The priced combination and dated grants with sale-opening limits where relevant.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure projection over a single server's catalogue.
import type { BudgetGrant } from "./budget-balance";

export interface FundingOffer {
  id: string;
  title: string;
  prices: Record<string, number>;
  paid: number;
  free: number;
  claims: { day: number; paid: number; free: number }[];
  duration: number;
  limit: number;
  from?: string;
  through?: string;
  opensAt?: number;
  rank: number;
  vip: number;
}

export interface FundingChoice {
  id: string;
  offerId: string;
  date: string;
  jpy?: number;
  eligibility: "confirmed" | "unknown" | "ineligible";
}

type Status = "included" | "unknown" | "ineligible" | "limited" | "overlap" | "unavailable" | "noPrice";

const claimDate = (start: string, day: number) =>
  new Date(Date.parse(start) + (day - 1) * 86_400_000).toISOString().slice(0, 10);

export function fundingProjection(
  offers: readonly FundingOffer[],
  choices: readonly FundingChoice[],
  currency: string,
) {
  const byId = new Map(offers.map((offer) => [offer.id, offer]));
  const used = new Map<string, number>();
  const credits = new Map<string, BudgetGrant>();
  let passThrough = "";
  let cents = 0;
  function credit(date: string, paid: number, free: number, notBefore?: number) {
    const key = notBefore === undefined ? date : date + "/" + notBefore;
    const grant = credits.get(key) ?? { date, paid: 0, free: 0, ...(notBefore === undefined ? {} : { notBefore }) };
    grant.paid += paid;
    grant.free += free;
    credits.set(key, grant);
  }
  const rows = [...choices]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((choice) => {
      const offer = byId.get(choice.offerId);
      const price = (currency === "JPY" ? choice.jpy : undefined) ?? offer?.prices[currency] ?? null;
      const lastDate = offer?.duration ? claimDate(choice.date, offer.duration) : choice.date;
      let status: Status = "included";
      if (!offer || (offer.from && choice.date < offer.from) || (offer.through && choice.date > offer.through))
        status = "unavailable";
      else if (choice.eligibility !== "confirmed") status = choice.eligibility;
      else if (offer.limit && (used.get(offer.id) ?? 0) >= offer.limit) status = "limited";
      else if (offer.duration && choice.date <= passThrough) status = "overlap";
      else if (price === null) status = "noPrice";
      else {
        used.set(offer.id, (used.get(offer.id) ?? 0) + 1);
        if (offer.duration) passThrough = lastDate;
        cents += Math.round(price * 100);
        const notBefore = choice.date === offer.from ? offer.opensAt : undefined;
        credit(choice.date, offer.paid, offer.free, notBefore);
        for (const claim of offer.claims) credit(claimDate(choice.date, claim.day), claim.paid, claim.free, claim.day === 1 ? notBefore : undefined);
      }
      return { choice, offer, status, price, lastDate };
    });
  return {
    rows,
    total: cents / 100,
    complete: rows.every((row) => row.status === "included"),
    grants: [...credits.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
