// L3 — GEB
// Input: A server and game month, documented reward rules, and player-selected conditions.
// Output: Free-star receipts by game day, grouped subtotals, and applicable conditions.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure. Uses the historical October ledger and dated JP source snapshot.
import jpOctober from "./budget-income-jp-2026-10.json";
import source from "./budget-income-jp-rules.json";

type RecurringId = "regularLogin" | "dailyMissions" | "liveStamps";
export type IncomeCategory = "historical" | "fixed" | "announced" | "estimate";

interface RecurringRule {
  id: RecurringId;
  startDay: string;
  source: string;
}

interface DatedAmount {
  date: string;
  amount: number;
}

interface Tier {
  threshold: number;
  amount: number;
}

export interface IncomeAnnouncement {
  id: string;
  title: string;
  startDay: string;
  endDay: string;
  source: string;
  condition: "points" | "claim";
  tiers: Tier[];
}

interface IncomeRules {
  asOf: string;
  daily: (RecurringRule & { amount: number })[];
  weekly: (RecurringRule & { dayOfWeek: number; steps: number[] })[];
  announced: IncomeAnnouncement[];
}

export interface IncomeChoice {
  previous: number;
  target: number;
}

export interface IncomeSettings {
  regularLogin: boolean;
  dailyMissions: boolean;
  liveStamps: boolean;
  stampStars: boolean;
  campaigns: Record<string, IncomeChoice>;
  estimates: DatedAmount[];
}

interface IncomeReceipt extends DatedAmount {
  category: IncomeCategory;
  id: string;
}

const rules = source as IncomeRules;
export const incomeSourceDate = rules.asOf;
export const incomeCategories = ["historical", "fixed", "announced", "estimate"] as const;
export const initialIncome = (): IncomeSettings => ({
  regularLogin: true,
  dailyMissions: true,
  liveStamps: true,
  stampStars: true,
  campaigns: {},
  estimates: [],
});

function budgetDays(month: string): string[] {
  const dates: string[] = [];
  for (
    const d = new Date(month + "-01T00:00:00Z");
    d.toISOString().startsWith(month + "-");
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

function incomeCoverage(server: string, month: string, dates = budgetDays(month)) {
  const historical = server === jpOctober.server && month === jpOctober.month;
  const supported = server === "jp" && month >= rules.asOf.slice(0, 7);
  return {
    historical,
    recurring: supported ? [...rules.daily, ...rules.weekly].filter((rule) => rule.startDay <= dates.at(-1)!) : [],
    announcements: supported
      ? rules.announced.filter((rule) => rule.startDay <= dates.at(-1)! && rule.endDay >= dates[0]!)
      : [],
  };
}

export function monthlyIncome(server: string, month: string, settings: IncomeSettings | null) {
  const dates = budgetDays(month);
  const coverage = incomeCoverage(server, month, dates);
  const rows: IncomeReceipt[] = [];
  if (coverage.historical) {
    for (const [date, id, amount] of jpOctober.rows as [string, string, number][]) {
      rows.push({ date, id, amount, category: "historical" });
    }
  }

  if (settings) {
    const active = new Set(coverage.recurring.filter(({ id }) => settings[id]).map(({ id }) => id));
    for (const date of dates) {
      for (const rule of rules.daily) {
        if (active.has(rule.id) && date >= rule.startDay) {
          rows.push({ date, id: rule.id, amount: rule.amount, category: "fixed" });
        }
      }
      for (const rule of rules.weekly) {
        if (!active.has(rule.id) || date < rule.startDay) continue;
        const weekday = new Date(date + "T00:00:00Z").getUTCDay();
        const step = (weekday - rule.dayOfWeek + 7) % 7;
        const amount = settings.stampStars || step !== 4 ? (rule.steps[step] ?? 0) : 0;
        if (amount) rows.push({ date, id: rule.id, amount, category: "fixed" });
      }
    }
    for (const rule of coverage.announcements) {
      const choice = settings.campaigns[rule.id];
      if (!choice || !rule.endDay.startsWith(month + "-")) continue;
      const amount = rule.tiers.reduce(
        (sum, tier) => sum + (tier.threshold > choice.previous && tier.threshold <= choice.target ? tier.amount : 0), 0,
      );
      if (amount) rows.push({ date: rule.endDay, id: rule.id, amount, category: "announced" });
    }
    for (const estimate of settings.estimates) rows.push({ ...estimate, id: "estimate", category: "estimate" });
  }

  const byDate = new Map(dates.map((date) => [date, { historical: 0, fixed: 0, announced: 0, estimate: 0 }]));
  const bySource = new Map<string, number>();
  const totals = { historical: 0, fixed: 0, announced: 0, estimate: 0 };
  for (const { date, category, id, amount } of rows) {
    byDate.get(date)![category] += amount;
    bySource.set(id, (bySource.get(id) ?? 0) + amount);
    totals[category] += amount;
  }
  return {
    ...coverage,
    byDate,
    bySource,
    totals,
    hasIncome: coverage.historical || (!!settings && (coverage.recurring.length > 0 || rows.length > 0)),
  };
}

export function readIncome(value: unknown, server: string, month: string): IncomeSettings | null {
  if (typeof value !== "object" || !value) return null;
  const saved = value as Partial<IncomeSettings>;
  const settings = initialIncome();
  for (const key of ["regularLogin", "dailyMissions", "liveStamps", "stampStars"] as const) {
    if (typeof saved[key] === "boolean") settings[key] = saved[key];
  }
  const { announcements } = incomeCoverage(server, month);
  for (const { id, tiers, condition } of announcements) {
    const choice = saved.campaigns?.[id];
    const allowed = [0, ...(condition === "claim" ? [1] : tiers.map(({ threshold }) => threshold))];
    if (choice && allowed.includes(choice.previous) && allowed.includes(choice.target)) {
      settings.campaigns[id] = { previous: choice.previous, target: choice.target };
    }
  }
  const dates = new Set(budgetDays(month));
  if (Array.isArray(saved.estimates)) {
    const seen = new Set<string>();
    for (const entry of saved.estimates) {
      if (entry && dates.has(entry.date) && !seen.has(entry.date) && Number.isInteger(entry.amount) &&
        entry.amount > 0 && entry.amount <= 1_000_000_000) {
        settings.estimates.push({ date: entry.date, amount: entry.amount });
        seen.add(entry.date);
      }
    }
  }
  return settings;
}
