// L3 — GEB
// Input: A server and game month, documented reward rules, and player-selected conditions.
// Output: Free-star receipts by game day, grouped subtotals, and applicable conditions.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure. Uses the historical JP October ledger and dated regional reward rules.
import { budgetGameDay } from "./budget-gacha-goal";
import jpOctober from "./budget-income-jp-2026-10.json";
import jpSource from "./budget-income-jp-rules.json";
import intlSource from "./budget-income-intl-rules.json";

type RecurringId = "regularLogin" | "dailyMissions" | "dailyLb" | "liveStamps";
export type IncomeCategory = "historical" | "fixed" | "announced" | "estimate";

interface RecurringRule {
  id: RecurringId;
  startDay: string;
  source: string;
}

interface DatedAmount {
  date: string;
  amount: number;
  at?: number;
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
  startsAt?: number;
  endsAt?: number;
  level?: number;
  story?: {
    episode: number;
    extra: boolean;
    unlockPoints: number;
    eventEndsAt: number;
    afterAmount: number;
  };
}

interface IncomeRules {
  asOf: string;
  coverageStartDay?: string;
  coverageEndDay?: string;
  daily: (RecurringRule & { amount: number })[];
  weekly: (RecurringRule & { dayOfWeek: number; steps: number[] })[];
  announced: IncomeAnnouncement[];
}

export interface IncomeChoice {
  previous: number;
  target: number;
  at?: number;
}

export interface IncomeSettings {
  regularLogin: boolean;
  dailyMissions: boolean;
  dailyLb: boolean;
  liveStamps: boolean;
  stampStars: boolean;
  dailyClaimTimes: Record<string, number>;
  campaigns: Record<string, IncomeChoice>;
  estimates: DatedAmount[];
}

export interface IncomeReceipt extends DatedAmount {
  category: IncomeCategory;
  id: string;
}

const jpRules = jpSource as IncomeRules;
const intlRules = {
  ...intlSource,
  announced: intlSource.announced.map(({ startsAt, endsAt, story, ...rule }) => ({
    ...rule,
    startsAt: Date.parse(startsAt),
    endsAt: Date.parse(endsAt),
    ...(story && { story: { ...story, eventEndsAt: Date.parse(story.eventEndsAt) } }),
  })),
} as IncomeRules;
export const incomeCategories = ["historical", "fixed", "announced", "estimate"] as const;
export const initialIncome = (server = "jp"): IncomeSettings => ({
  regularLogin: server !== "intl",
  dailyMissions: server !== "intl",
  dailyLb: false,
  liveStamps: true,
  stampStars: true,
  dailyClaimTimes: {},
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
  const rules = server === "jp" && month >= jpRules.asOf.slice(0, 7)
    ? jpRules
    : server === intlSource.server && dates[0]! <= intlSource.coverageEndDay && dates.at(-1)! >= intlSource.coverageStartDay
      ? intlRules
      : undefined;
  return {
    historical,
    sourceDate: rules?.asOf,
    recurring: rules ? [...rules.daily, ...rules.weekly].filter((rule) => rule.startDay <= dates.at(-1)!) : [],
    announcements: rules
      ? rules.announced.filter((rule) => rule.startDay <= dates.at(-1)! && rule.endDay >= dates[0]!)
      : [],
    rules,
  };
}

function timedChoice(rule: IncomeAnnouncement, choice: IncomeChoice | undefined) {
  if (!choice || choice.at === undefined || !Number.isSafeInteger(choice.at) ||
      choice.at < rule.startsAt! || choice.at > rule.endsAt!) return;
  const allowed = [0, ...rule.tiers.map(({ threshold }) => threshold)];
  if (allowed.includes(choice.previous) && allowed.includes(choice.target) && choice.target > choice.previous) {
    return { previous: choice.previous, target: choice.target, at: choice.at };
  }
}

export function readIntlCampaigns(value: unknown): Record<string, IncomeChoice> {
  if (!value || typeof value !== "object") return {};
  const saved = value as Record<string, IncomeChoice>;
  const choices: Record<string, IncomeChoice> = {};
  for (const rule of intlRules.announced) {
    const choice = timedChoice(rule, saved[rule.id]);
    if (choice) choices[rule.id] = choice;
  }
  return choices;
}

export function monthlyIncome(
  server: string,
  month: string,
  settings: IncomeSettings | null,
  intlCampaigns?: Record<string, IncomeChoice>,
) {
  const dates = budgetDays(month);
  const { rules, ...coverage } = incomeCoverage(server, month, dates);
  const rows: IncomeReceipt[] = [];
  if (coverage.historical) {
    for (const [date, id, amount] of jpOctober.rows as [string, string, number][]) {
      rows.push({ date, id, amount, category: "historical" });
    }
  }

  if (settings && rules) {
    const active = new Set(coverage.recurring.filter(({ id }) => settings[id]).map(({ id }) => id));
    for (const date of dates) {
      if ((rules.coverageStartDay && date < rules.coverageStartDay) ||
          (rules.coverageEndDay && date > rules.coverageEndDay)) continue;
      for (const rule of rules.daily) {
        if (active.has(rule.id) && date >= rule.startDay) {
          const at = server === "intl" ? settings.dailyClaimTimes[date] : undefined;
          rows.push({ date, id: rule.id, amount: rule.amount, category: "fixed", ...(at === undefined ? {} : { at }) });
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
  }
  const timed = server === "intl";
  const campaigns = timed ? intlCampaigns ?? settings?.campaigns : settings?.campaigns;
  for (const rule of coverage.announcements) {
    const choice = timed ? timedChoice(rule, campaigns?.[rule.id]) : campaigns?.[rule.id];
    if (!choice) continue;
    const { at } = choice;
    const date = timed && at !== undefined ? budgetGameDay(server, at) : rule.endDay;
    if (!date.startsWith(month + "-")) continue;
    const amount = rule.story && at !== undefined && at > rule.story.eventEndsAt
      ? rule.story.afterAmount
      : rule.tiers.reduce(
          (sum, tier) => sum + (tier.threshold > choice.previous && tier.threshold <= choice.target ? tier.amount : 0), 0,
        );
    if (amount) rows.push({ date, id: rule.id, amount, category: "announced", ...(at === undefined ? {} : { at }) });
  }
  for (const estimate of settings?.estimates ?? []) rows.push({ ...estimate, id: "estimate", category: "estimate" });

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
    rows,
    totals,
    hasIncome: coverage.historical || rows.length > 0 || (!!settings && coverage.recurring.length > 0),
  };
}

function withinGameDay(date: string, at: number | undefined): at is number {
  const starts = Date.parse(date + "T04:00:00+09:00");
  return at !== undefined && Number.isSafeInteger(at) && at >= starts && at < starts + 86_400_000;
}

export function readIncome(value: unknown, server: string, month: string): IncomeSettings | null {
  if (typeof value !== "object" || !value) return null;
  const saved = value as Partial<IncomeSettings>;
  const settings = initialIncome(server);
  if (server !== "intl" || typeof saved.dailyLb === "boolean") {
    for (const key of ["regularLogin", "dailyMissions", "dailyLb", "liveStamps", "stampStars"] as const) {
      if (typeof saved[key] === "boolean") settings[key] = saved[key];
    }
  }
  if (server === "jp") {
    const { announcements } = incomeCoverage(server, month);
    for (const { id, tiers, condition } of announcements) {
      const choice = saved.campaigns?.[id];
      const allowed = [0, ...(condition === "claim" ? [1] : tiers.map(({ threshold }) => threshold))];
      if (choice && allowed.includes(choice.previous) && allowed.includes(choice.target)) {
        settings.campaigns[id] = { previous: choice.previous, target: choice.target };
      }
    }
  }
  const dates = new Set(budgetDays(month));
  if (server === "intl") {
    for (const date of dates) {
      const at = saved.dailyClaimTimes?.[date];
      if (withinGameDay(date, at)) {
        settings.dailyClaimTimes[date] = at;
      }
    }
  }
  if (Array.isArray(saved.estimates)) {
    const seen = new Set<string>();
    for (const entry of saved.estimates) {
      if (entry && dates.has(entry.date) && !seen.has(entry.date) && Number.isInteger(entry.amount) &&
        entry.amount > 0 && entry.amount <= 1_000_000_000) {
        const at = server === "intl" && withinGameDay(entry.date, entry.at) ? entry.at : undefined;
        settings.estimates.push({ date: entry.date, amount: entry.amount, ...(at === undefined ? {} : { at }) });
        seen.add(entry.date);
      }
    }
  }
  return settings;
}
