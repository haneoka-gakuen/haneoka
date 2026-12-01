// L3 — GEB
// Input: Selected daily income, opening balances, dated grants and the spending ledger in purchase order.
// Output: Daily receipts, balances and additional paid or unrestricted stars needed at each deadline.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure calculation. Each unmet amount is budgeted on its due date.
import type { BudgetEntry } from "./spending-budget";
import { incomeCategories, type monthlyIncome } from "./budget-income";

export interface BudgetGrant {
  date: string;
  paid: number;
  free: number;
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
