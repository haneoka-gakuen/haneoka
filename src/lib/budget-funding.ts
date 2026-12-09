// L3 — GEB
// Input: Regional shop offers, account eligibility and purchases dated by game day.
// Output: The priced combination and dated grants with sale-opening limits where relevant.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure projection over a single server's catalogue.
import { periodOf, type BudgetEntry } from "./spending-budget";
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
  limitPeriod?: "day" | "week" | "month" | "total";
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
  currency?: string;
  price?: number;
  eligibility: "confirmed" | "unknown" | "ineligible";
}

type Status = "included" | "unknown" | "ineligible" | "limited" | "overlap" | "unavailable" | "noPrice";

export const claimDate = (start: string, day: number) =>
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
      const code = choice.currency ?? currency;
      const price = (code === "JPY" ? choice.jpy : undefined) ?? choice.price ?? offer?.prices[code] ?? null;
      const key =
        choice.offerId +
        "/" +
        (offer?.limitPeriod && offer.limitPeriod !== "total" ? periodOf(choice.date, offer.limitPeriod) : "");
      const lastDate = offer?.duration ? claimDate(choice.date, offer.duration) : choice.date;
      let status: Status = "included";
      if (!offer || (offer.from && choice.date < offer.from) || (offer.through && choice.date > offer.through))
        status = "unavailable";
      else if (choice.eligibility !== "confirmed") status = choice.eligibility;
      else if (offer.limit && (used.get(key) ?? 0) >= offer.limit) status = "limited";
      else if (offer.duration && choice.date <= passThrough) status = "overlap";
      else if (price === null) status = "noPrice";
      else {
        used.set(key, (used.get(key) ?? 0) + 1);
        if (offer.duration) passThrough = lastDate;
        cents += Math.round(price * 100);
        const notBefore = choice.date === offer.from ? offer.opensAt : undefined;
        credit(choice.date, offer.paid, offer.free, notBefore);
        for (const claim of offer.claims)
          credit(claimDate(choice.date, claim.day), claim.paid, claim.free, claim.day === 1 ? notBefore : undefined);
      }
      return { choice, offer, status, price, lastDate, code };
    });
  const cash: BudgetEntry[] = rows
    .filter((r) => r.status !== "ineligible")
    .map((r) => ({
      date: r.choice.date,
      planId: r.choice.id,
      kind: "pack",
      currency: "cash:" + r.code,
      quantity: 1,
      purchases: 1,
      unitPrice: r.price,
      amount: r.status === "included" ? r.price : null,
      state: r.status === "included" ? "priced" : "unknown",
    }));
  return {
    cash,
    rows,
    total: cents / 100,
    complete: rows.every((row) => row.status === "included"),
    grants: [...credits.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export interface FundingDeadline {
  date: string;
  paid: number;
  free: number;
}
export interface FundingNeed extends FundingDeadline {
  deadlines?: FundingDeadline[];
}
export interface Basket {
  cost: number;
  paid: number;
  free: number;
  buys: { id: string; date: string; count: number }[];
}

/** Minimise cash under paid-only and total constraints. Keep distinct paid/free mixes.
 * A pass is credited only through the deadline. Recheck stock with existing purchases.
 * The search reports pruning so a large plan never claims unproven optimality. */
export function suggestFunding(
  offers: readonly FundingOffer[],
  existing: FundingChoice[],
  currency: string,
  from: string,
  need: FundingNeed,
  remaining: Record<string, number>,
) {
  const deadlines = need.deadlines?.length ? need.deadlines : [need];
  const total = need.paid + need.free;
  if (!total || from > need.date || deadlines.some((d) => d.date < from))
    return { bounded: false, options: [] as Basket[] };
  type State = Basket & { coverage: number[]; passWindows: [string, string][]; gap: number };
  const required = deadlines.flatMap((d) => [d.paid, d.paid + d.free]);
  const empty: State = {
    cost: 0,
    paid: 0,
    free: 0,
    buys: [],
    coverage: required.map(() => 0),
    passWindows: [],
    gap: required.reduce((s, n) => s + n, 0),
  };
  const states = new Map<string, State>([["", empty]]);
  const selected = fundingProjection(offers, existing, currency).rows.filter((r) => r.status === "included");
  let bounded = false;
  const solutions: State[] = [];
  const candidates = offers
    .filter(
      (o) =>
        o.prices[currency] > 0 &&
        remaining[o.id] !== 0 &&
        (!o.from || o.from <= need.date) &&
        (!o.through || o.through >= from),
    )
    .sort((a, b) => b.duration - a.duration || b.paid + b.free - a.paid - a.free);
  const compare = (a: State, b: State) => a.cost - b.cost || a.paid + a.free - b.paid - b.free;
  const maxStates = Math.min(30000, Math.floor(1500000 / required.length) + 1);
  for (const offer of candidates) {
    let cap = remaining[offer.id] ?? Infinity;
    const first = offer.from && offer.from > from ? offer.from : from;
    const last = offer.through && offer.through < need.date ? offer.through : need.date;
    const period = offer.limitPeriod ?? "total";
    for (let date = first; date <= last && cap > 0; date = claimDate(date, 2)) {
      const through = offer.duration ? claimDate(date, offer.duration) : date;
      if (offer.duration && selected.some((r) => r.offer?.duration && r.choice.date <= through && r.lastDate >= date))
        continue;
      const same = (d: string) => period === "total" || periodOf(d, period) === periodOf(date, period);
      const used = selected.filter((r) => r.offer?.id === offer.id && same(r.choice.date)).length;
      const limit = offer.limit ? Math.max(0, offer.limit - used) : Infinity;
      const contribution = deadlines.flatMap((d) => {
        if (date > d.date) return [0, 0];
        let paid = offer.paid,
          free = offer.free;
        for (const claim of offer.claims)
          if (claimDate(date, claim.day) <= d.date) {
            paid += claim.paid;
            free += claim.free;
          }
        return [paid, paid + free];
      });
      const paid = contribution.at(-2)!,
        free = contribution.at(-1)! - paid;
      if (!paid && !free) continue;
      const useful = Math.max(...required.map((n, i) => (contribution[i] ? Math.ceil(n / contribution[i]) : 0)));
      let count = Math.min(cap, limit, offer.duration ? 1 : Infinity, useful);
      cap -= count;
      for (let chunk = 1; count > 0; chunk *= 2) {
        const n = Math.min(count, chunk);
        count -= n;
        for (const state of [...states.values()]) {
          if (offer.duration && state.passWindows.some(([a, b]) => a <= through && b >= date)) continue;
          const cost = state.cost + n * Math.round(offer.prices[currency] * 100);
          if (solutions.length >= 5 && cost > solutions.at(-1)!.cost) continue;
          let gap = 0;
          const coverage = state.coverage.map((v, i) => {
            const got = Math.min(required[i], v + contribution[i] * n);
            gap += required[i] - got;
            return got;
          });
          if (gap === state.gap) continue;
          const buys = state.buys.slice(),
            previous = buys.at(-1);
          if (previous?.id === offer.id && previous.date === date)
            buys[buys.length - 1] = { ...previous, count: previous.count + n };
          else buys.push({ id: offer.id, date, count: n });
          const next: State = {
            cost,
            paid: state.paid + paid * n,
            free: state.free + free * n,
            buys,
            coverage,
            gap,
            passWindows: state.passWindows.slice(),
          };
          if (offer.duration) next.passWindows.push([date, through]);
          if (!gap) {
            if (!solutions.some((s) => JSON.stringify(s.buys) === JSON.stringify(buys))) {
              solutions.push(next);
              solutions.sort(compare);
              solutions.splice(5);
            }
            continue;
          }
          const key = coverage.join(",") + "/" + next.passWindows.join("/");
          const old = states.get(key);
          if (!old || compare(next, old) < 0) states.set(key, next);
        }
        if (states.size > maxStates) {
          bounded = true;
          const keep = [...states]
            .sort(([, a], [, b]) => a.gap - b.gap || compare(a, b))
            .slice(0, Math.ceil(maxStates / 2));
          states.clear();
          states.set("", empty);
          for (const [k, v] of keep) states.set(k, v);
        }
      }
      if (offer.duration) {
        bounded = true;
        date = through;
      } else if (!offer.limit || period === "total") break;
      else while (date < last && same(claimDate(date, 2))) date = claimDate(date, 2);
    }
  }
  return { bounded, options: solutions.map(({ cost, paid, free, buys }) => ({ cost, paid, free, buys })) };
}
