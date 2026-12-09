// L3 — GEB
// Input: Selected daily income, opening balances, dated grants and the spending ledger in purchase order.
// Output: Daily balances, purchase shortfalls and affordability within each selected recruitment sale window, including dependence on pending Star spending.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure calculation. Each unmet amount is budgeted on its due date.
import { spendingLedger, type BudgetEntry, type BudgetPlan } from "./spending-budget";
import { incomeCategories, type IncomeReceipt, type monthlyIncome } from "./budget-income";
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
const pendingStarPurchase = (entry: BudgetEntry) =>
  entry.state === "unknown" &&
  entry.purchases > 0 &&
  entry.unitPrice === null &&
  (entry.currency === "gems" || entry.currency === "paid");

type Receipts = ReturnType<typeof monthlyIncome>["byDate"];

export function monthlyBalance(
  opening: BalanceSettings,
  entries: readonly BudgetEntry[],
  receipts: Receipts,
  grants: readonly BudgetGrant[] = [],
) {
  return projectBalance(opening, entries, receipts, grants, false);
}

function projectBalance(
  opening: BalanceSettings,
  entries: readonly BudgetEntry[],
  receipts: Receipts,
  grants: readonly BudgetGrant[],
  reserveUnknown: boolean,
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
        if (reserveUnknown && pendingStarPurchase(entry)) {
          paid = 0;
          if (entry.currency === "gems") free = 0;
        }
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

export interface RecruitmentBudget extends BudgetPlan {
  title: string;
  parts?: BudgetPlan[];
  basis: GoalBasis;
  forecast: NonNullable<BudgetPlan["forecast"]>;
  window: RecruitmentWindow;
  exchangeThrough?: number;
}

export interface RecruitmentIncome {
  rows: readonly IncomeReceipt[];
  openingAt?: number;
}

const emptyIncome = () => ({ fixed: 0, announced: 0, estimate: 0 });

export function recruitmentBalance(
  server: string,
  target: RecruitmentBudget,
  plans: readonly BudgetPlan[],
  opening: BalanceSettings,
  receipts: Receipts,
  grants: readonly BudgetGrant[] = [],
  income?: RecruitmentIncome,
) {
  const { cost } = target.forecast;
  const from = budgetGameDay(server, target.window.opens);
  const through = budgetGameDay(server, target.window.closes);
  const openingMonth = from.slice(0, 7);
  if (cost === 0 && target.forecast.draws === 0) return { status: "owned" as const, openingMonth };

  const parts = target.parts ?? [target];
  const others = plans.filter((plan) => !parts.some((p) => p.id === plan.id));
  const snapshot = income?.openingAt;
  const openingDay = snapshot === undefined ? openingMonth + "-01" : from;
  const entries = spendingLedger(others, openingDay, through);
  const relevant = new Map(
    [...receipts]
      .filter(([day]) => day >= openingDay && day <= through)
      .map(([day, totals]) => [day, income ? emptyIncome() : totals]),
  );
  const exact = new Map<string, number>();
  let windowIncome = 0;
  for (const { date, at, amount, category } of income?.rows ?? []) {
    const day = relevant.get(date);
    if (
      !day ||
      (at !== undefined && at > target.window.closes) ||
      (snapshot !== undefined && (at === undefined ? date === openingDay : at <= snapshot))
    )
      continue;
    day[category] += amount;
    if (at !== undefined) exact.set(date, (exact.get(date) ?? 0) + amount);
    if (date >= from && (at === undefined || at >= target.window.opens)) {
      windowIncome += amount;
    }
  }
  const availableGrants = grants.filter(
    ({ date, notBefore }) =>
      (notBefore === undefined || notBefore <= target.window.closes) &&
      (snapshot === undefined || date > openingDay || (notBefore !== undefined && notBefore > snapshot)),
  );
  const days = monthlyBalance(opening, entries, relevant, availableGrants).days;
  const paidOnly = target.product.currency === "paid";
  const margin = (day: BalanceDay) => precision(day.paid + (paidOnly ? 0 : day.free) - cost);
  const saleAvailable = (date: string) => {
    if (!target.product.limit && target.product.firstPrice == null) return true;
    const entry = spendingLedger([...others, { ...target, start: date }], date, date).find(
      (row) => row.planId === target.id,
    );
    return entry?.state === "priced";
  };

  const eligible = days.map(({ date }) => date >= from && saleAvailable(date));
  const closeAvailable = days.at(-1)?.date === through && eligible.at(-1);
  const atSaleStart =
    income?.rows.reduce(
      (sum, row) =>
        sum +
        (row.date === from &&
        row.at !== undefined &&
        row.at <= target.window.opens &&
        (snapshot === undefined || row.at > snapshot)
          ? row.amount
          : 0),
      0,
    ) ?? 0;
  const exactAtClose = exact.get(through) ?? 0;

  const summarize = (projection: BalanceDay[], reserveUnknown: boolean) => {
    const beforeDayReceipts = (index: number, knownIncome: number) => {
      const day = projection[index]!;
      const previous = projection[index - 1] ?? opening;
      return projectBalance(
        { ...opening, paid: previous.paid, free: previous.free },
        entries.filter((entry) => entry.date === day.date),
        new Map([[day.date, { ...emptyIncome(), fixed: knownIncome }]]),
        [],
        reserveUnknown,
      ).days[0]!;
    };
    const firstIndex = projection.findIndex((day, index) => eligible[index] && margin(day) >= 0);
    const first = projection[firstIndex]?.date;
    const close = projection.at(-1)!;
    // Day-only receipts are usable at close only if obtained before the sale ends.
    const beforeReceipts = closeAvailable
      ? margin(
          close.income + close.grantPaid + close.grantFree > exactAtClose
            ? beforeDayReceipts(projection.length - 1, exactAtClose)
            : close,
        )
      : undefined;
    const firstRequiresReceipts =
      income && firstIndex >= 0
        ? margin(beforeDayReceipts(firstIndex, first === from ? atSaleStart : 0)) < 0
        : first === through && beforeReceipts !== undefined && beforeReceipts < 0;
    return {
      first,
      firstRequiresReceipts,
      beforeReceipts,
      atClose: closeAvailable ? margin(close) : undefined,
    };
  };

  // Mixed purchases have different currencies and daily limits. Move the entire
  // sequence together and test each charge on its own game day.
  const mixed = (reserve: boolean) => {
    const span = Math.max(...parts.map((p) => Date.parse(p.start) - Date.parse(target.start)));
    let first: string | undefined,
      atClose: number | undefined,
      firstRequiresReceipts = false;
    for (const { date } of days) {
      if (date < from) continue;
      const shift = Date.parse(date) - span - Date.parse(target.start);
      const shifted = parts.map((p) => ({
        ...p,
        start: new Date(Date.parse(p.start) + shift).toISOString().slice(0, 10),
      }));
      if (shifted.some((p) => p.start < from)) continue;
      const ledger = spendingLedger([...others, ...shifted], openingDay, date);
      const charges = ledger.filter((e) => shifted.some((p) => p.id === e.planId));
      if (charges.length !== parts.length || charges.some((e) => e.state !== "priced")) continue;
      const period = new Map([...relevant].filter(([day]) => day <= date));
      const projection = projectBalance(opening, ledger, period, availableGrants, reserve).days;
      const shortage = projection.reduce((n, d) => n + d.anyGap + d.paidGap, 0);
      const last = projection.at(-1)!;
      if (!shortage && !first) {
        first = date;
        const early = new Map(period);
        for (const p of shifted) early.set(p.start, { ...emptyIncome(), fixed: p.start === from ? atSaleStart : 0 });
        firstRequiresReceipts = !!projectBalance(
          opening,
          ledger,
          early,
          availableGrants.filter((g) => !shifted.some((p) => p.start === g.date)),
          reserve,
        ).first;
      }
      if (date === through) atClose = shortage ? -shortage : last.paid + last.free;
    }
    return { first, atClose, firstRequiresReceipts, beforeReceipts: undefined };
  };
  const known = parts.length > 1 ? mixed(false) : summarize(days, false);
  // Each unknown price could consume all Stars available to that purchase, without carrying debt.
  const minimum = entries.some(pendingStarPurchase)
    ? parts.length > 1
      ? mixed(true)
      : summarize(projectBalance(opening, entries, relevant, availableGrants, true).days, true)
    : known;
  return {
    status: "budget" as const,
    openingMonth,
    ...known,
    firstDependsOnPending:
      known.first !== minimum.first || known.firstRequiresReceipts !== minimum.firstRequiresReceipts,
    closeDependsOnPending: known.atClose !== minimum.atClose,
    beforeReceiptsDependsOnPending: known.beforeReceipts !== minimum.beforeReceipts,
    windowIncome,
  };
}
