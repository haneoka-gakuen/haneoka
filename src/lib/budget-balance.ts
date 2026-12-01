// L3 — GEB
// Input: Selected daily income, opening balances, dated grants and the spending ledger in purchase order.
// Output: Daily balances, purchase shortfalls and affordability within each selected recruitment sale window.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure calculation. Each unmet amount is budgeted on its due date.
import { spendingLedger, type BudgetEntry, type BudgetPlan } from "./spending-budget";
import { incomeCategories, type monthlyIncome } from "./budget-income";
import { budgetGameDay, type GoalBasis, type RecruitmentWindow } from "./budget-gacha-goal";

export interface BudgetGrant {
  date: string;
  paid: number;
  free: number;
  notBefore?: number;
}

export interface BalanceSettings {
  paid: number;
  free: number;
  order: "freeFirst" | "paidFirst";
}

export interface BalanceDay {
  date: string;
  income: number;
  grantPaid: number;
  grantFree: number;
  cost: number;
  paidGap: number;
  anyGap: number;
  paid: number;
  free: number;
  unresolved: number;
}

interface Shortfall {
  entry: BudgetEntry;
  amount: number;
  paidBefore: number;
  freeBefore: number;
}

const precision = (n: number) => Math.round(n * 1e8) / 1e8;

export function monthlyBalance(
  opening: BalanceSettings,
  entries: readonly BudgetEntry[],
  receipts: ReturnType<typeof monthlyIncome>["byDate"],
  grants: readonly BudgetGrant[] = [],
) {
  const days: BalanceDay[] = [];
  const byDate = new Map<string, BalanceDay>();
  for (const [date, receipt] of receipts) {
    const day = {
      date,
      income: incomeCategories.reduce((sum, key) => sum + receipt[key], 0),
      grantPaid: 0,
      grantFree: 0,
      cost: 0,
      paidGap: 0,
      anyGap: 0,
      paid: 0,
      free: 0,
      unresolved: 0,
    };
    days.push(day);
    byDate.set(date, day);
  }
  for (const grant of grants) {
    const day = byDate.get(grant.date);
    if (day) {
      day.grantPaid += grant.paid;
      day.grantFree += grant.free;
    }
  }
  const purchases = new Map<string, BudgetEntry[]>();
  for (const entry of entries) {
    if (entry.currency !== "gems" && entry.currency !== "paid") continue;
    const group = purchases.get(entry.date);
    if (group) group.push(entry);
    else purchases.set(entry.date, [entry]);
  }
  let { paid, free } = opening;
  let first: Shortfall | undefined;
  for (const day of days) {
    paid = precision(paid + day.grantPaid);
    free = precision(free + day.grantFree + day.income);
    for (const entry of purchases.get(day.date) ?? []) {
      if (entry.amount === null) {
        day.unresolved++;
        continue;
      }
      const paidOnly = entry.currency === "paid";
      const paidBefore = paid;
      const freeBefore = free;
      const paidNeeded = paidOnly || opening.order === "paidFirst" ? entry.amount : Math.max(0, entry.amount - free);
      const paidUsed = Math.min(paid, paidNeeded);
      const freeUsed = paidOnly ? 0 : Math.min(free, entry.amount - paidUsed);
      paid = precision(paid - paidUsed);
      free = precision(free - freeUsed);
      const cost = precision(entry.amount - paidUsed - freeUsed);
      day.cost = precision(day.cost + entry.amount);
      if (cost > 0) {
        first ??= { entry, amount: cost, paidBefore, freeBefore };
        const key = paidOnly ? "paidGap" : "anyGap";
        day[key] = precision(day[key] + cost);
      }
    }
    day.paid = paid;
    day.free = free;
  }
  return { days, first };
}

type Receipts = ReturnType<typeof monthlyIncome>["byDate"];

export interface RecruitmentBudget extends BudgetPlan {
  title: string;
  basis: GoalBasis;
  forecast: NonNullable<BudgetPlan["forecast"]>;
  window: RecruitmentWindow;
  exchangeThrough?: number;
}

export function recruitmentBalance(
  server: string,
  target: RecruitmentBudget,
  plans: readonly BudgetPlan[],
  opening: BalanceSettings,
  receipts: Receipts,
  grants: readonly BudgetGrant[] = [],
) {
  const { cost } = target.forecast;
  const from = budgetGameDay(server, target.window.opens);
  const through = budgetGameDay(server, target.window.closes);
  const openingMonth = from.slice(0, 7);
  if (cost === 0 && target.forecast.draws === 0) return { status: "owned" as const, openingMonth };

  const others = plans.filter((plan) => plan.id !== target.id);
  const openingDay = openingMonth + "-01";
  const entries = spendingLedger(others, openingDay, through);
  const relevant = new Map([...receipts].filter(([day]) => day >= openingDay && day <= through));
  const availableGrants = grants.filter((grant) => grant.notBefore === undefined || grant.notBefore <= target.window.closes);
  const days = monthlyBalance(opening, entries, relevant, availableGrants).days;
  const close = days.at(-1)!;
  const hasCloseReceipts = close.income + close.grantPaid + close.grantFree > 0;
  // Day-only receipts on the last day are usable only if obtained before the sale ends.
  const beforeClose = hasCloseReceipts
    ? monthlyBalance(
        { ...opening, paid: days.at(-2)?.paid ?? opening.paid, free: days.at(-2)?.free ?? opening.free },
        entries.filter((entry) => entry.date === through),
        new Map([[through, { historical: 0, fixed: 0, announced: 0, estimate: 0 }]]),
      ).days[0]!
    : close;
  const paidOnly = target.product.currency === "paid";
  const margin = (day: BalanceDay) => precision(day.paid + (paidOnly ? 0 : day.free) - cost);
  const saleAvailable = (date: string) => {
    if (!target.product.limit && target.product.firstPrice == null) return true;
    const entry = spendingLedger([...others, { ...target, start: date }], date, date).find((row) => row.planId === target.id);
    return entry?.state === "priced";
  };

  const eligible = days.filter((day) => day.date >= from && saleAvailable(day.date));
  const first = eligible.find((day) => margin(day) >= 0)?.date;
  const closeAvailable = eligible.at(-1)?.date === through;
  const beforeReceipts = closeAvailable ? margin(beforeClose) : undefined;
  const atClose = closeAvailable ? margin(close) : undefined;
  return {
    status: "budget" as const,
    openingMonth,
    first,
    beforeReceipts,
    atClose,
    firstRequiresReceipts: first === through && beforeReceipts !== undefined && beforeReceipts < 0,
    manualIncome: [...relevant.values()].some((day) => day.estimate > 0),
    unresolved: days.some((day) => day.unresolved > 0),
  };
}
