// L3 — GEB
// Input: Release-pinned reward rules, a game month and the player's saved conditions.
// Output: Free-star receipts by game day, grouped subtotals and available rewards.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure. Reads the selected server's budget catalogue.
import { budgetGameDay } from "./budget-gacha-goal";
import { calendarDateUtc } from "./calendar-model";

type DailyId = "regularLogin" | "dailyMissions" | "dailyLb";
export type IncomeCategory = "fixed" | "announced" | "estimate";

export interface DailyIncome {
  id: DailyId;
  title: string;
  source: string;
  startDay: string;
  endDay?: string;
  amount: number;
}

interface DatedAmount {
  date: string;
  amount: number;
  at?: number;
}

export interface IncomeAnnouncement {
  id: string;
  title: string;
  source: string;
  condition: "points" | "level" | "mission" | "claim" | "story";
  tiers: { threshold: number; amount: number }[];
  startsAt: number;
  endsAt?: number;
  level?: number;
  story?: { eventTitle: string; eventEndsAt: number; unlockPoints: number; afterAmount: number };
}

export interface IncomeCatalog {
  daily: DailyIncome[];
  startDash?: StartDashIncome;
  stamps?: { startDay: string; steps: number[]; source: string };
  campaigns: IncomeAnnouncement[];
  legacyIds: Record<string, string>;
}

export const emptyIncomeCatalog: IncomeCatalog = { daily: [], campaigns: [], legacyIds: {} };

export interface IncomeChoice {
  previous: number;
  target: number;
  at?: number;
}

export interface StartDashIncome {
  title: string;
  source: string;
  startsAt: number;
  endsAt?: number;
  slots: { day: number; amount: number }[];
}

export interface StartDashPlan {
  tutorialAt?: number;
  claimed: number;
  claims: Record<number, number | null>;
}

export const START_DASH_DAYS = 7;
export const startDashDeadline = (rule: StartDashIncome, tutorialAt: number) =>
  Math.min(rule.endsAt ?? Infinity, tutorialAt + START_DASH_DAYS * 86_400_000 - 1);

const lastCalendarTime = Date.parse("9999-12-31T23:59:59.999+09:00");
const gameDayNumber = (at: number) => calendarDateUtc(budgetGameDay("intl", at)) / 86_400_000;

export function startDashIssue(rule: StartDashIncome, plan: StartDashPlan): {
  kind: "tutorial" | "progress" | "time" | "window" | "order"; day?: number;
} | undefined {
  if (!Number.isInteger(plan.claimed) || plan.claimed < 0 || plan.claimed > rule.slots.length ||
      !plan.claims || typeof plan.claims !== "object" || Array.isArray(plan.claims)) return { kind: "progress" };
  const entries = Object.entries(plan.claims);
  const at = plan.tutorialAt;
  if (at === undefined) return entries.length ? { kind: "tutorial" } : undefined;
  const last = Math.min(rule.endsAt ?? Infinity, lastCalendarTime);
  if (!Number.isSafeInteger(at) || at < rule.startsAt || at > last) return { kind: "tutorial" };
  const tutorialDay = gameDayNumber(at);
  let previousDay = tutorialDay, previousSlot = 1;
  for (const [key, time] of entries) {
    const day = Number(key), slot = rule.slots.find((row) => String(row.day) === key);
    if (!slot || !slot.amount || day <= plan.claimed) return { kind: "progress", day };
    if (time === null || !Number.isSafeInteger(time)) return { kind: "time", day };
    if (time < at || time > last || time > startDashDeadline(rule, at)) return { kind: "window", day };
    const gameDay = gameDayNumber(time);
    if (gameDay - previousDay < day - previousSlot) return { kind: "order", day };
    previousDay = gameDay;
    previousSlot = day;
  }
}

export function readStartDash(value: unknown, rule?: StartDashIncome): StartDashPlan | undefined {
  if (!rule || !value || typeof value !== "object") return;
  const plan = value as StartDashPlan;
  if (!startDashIssue(rule, plan)) return { tutorialAt: plan.tutorialAt, claimed: plan.claimed, claims: { ...plan.claims } };
}

export interface IncomeSettings {
  regularLogin: boolean;
  dailyMissions: boolean;
  dailyLb: boolean;
  liveStamps: boolean;
  stampStars: boolean;
  dailyClaimTimes: Record<string, number>;
  campaigns: Record<string, IncomeChoice>;
  startDash?: StartDashPlan;
  estimates: DatedAmount[];
}

export interface IncomeReceipt extends DatedAmount {
  category: IncomeCategory;
  id: string;
}

export const incomeCategories = ["fixed", "announced", "estimate"] as const;
export const initialIncome = (server = "jp"): IncomeSettings => ({
  regularLogin: server === "jp",
  dailyMissions: server === "jp",
  dailyLb: server === "jp",
  liveStamps: server === "jp",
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

function timedChoice(rule: IncomeAnnouncement, choice: IncomeChoice | undefined) {
  if (!choice || choice.at === undefined || !Number.isSafeInteger(choice.at) ||
      choice.at < rule.startsAt || choice.at > (rule.endsAt ?? Infinity)) return;
  const allowed = [0, ...rule.tiers.map(({ threshold }) => threshold)];
  if (allowed.includes(choice.previous) && allowed.includes(choice.target) && choice.target > choice.previous) {
    return { previous: choice.previous, target: choice.target, at: choice.at };
  }
}

export function readCampaigns(value: unknown, catalog: IncomeCatalog, legacyMonth?: string, server = "jp") {
  const choices: Record<string, IncomeChoice> = {};
  if (!value || typeof value !== "object") return choices;
  const saved = value as Record<string, IncomeChoice>;
  for (const rule of catalog.campaigns) {
    const oldId = catalog.legacyIds[rule.id];
    const legacy = saved[oldId];
    const entry = saved[rule.id] ?? legacy;
    if (!entry) continue;
    const at = entry.at ?? (legacy && legacyMonth && rule.endsAt !== undefined && budgetGameDay(server, rule.endsAt).startsWith(legacyMonth + "-")
      ? rule.endsAt : undefined);
    const choice = timedChoice(rule, { ...entry, at });
    if (choice) choices[rule.id] = choice;
  }
  return choices;
}

export function monthlyIncome(
  server: string,
  month: string,
  settings: IncomeSettings | null,
  catalog = emptyIncomeCatalog,
  campaigns = settings?.campaigns,
  startDash = settings?.startDash,
) {
  const dates = budgetDays(month);
  const first = dates[0]!, last = dates.at(-1)!;
  const recurring = catalog.daily.filter((rule) => rule.startDay <= last && (!rule.endDay || rule.endDay >= first));
  const stamps = catalog.stamps && catalog.stamps.startDay <= last ? catalog.stamps : undefined;
  const announcements = catalog.campaigns.filter((rule) =>
    budgetGameDay(server, rule.startsAt) <= last && (rule.endsAt === undefined || budgetGameDay(server, rule.endsAt) >= first));
  const rows: IncomeReceipt[] = [];
  if (settings) {
    for (const date of dates) {
      const at = settings.dailyClaimTimes[date];
      for (const rule of recurring) {
        if (settings[rule.id] && date >= rule.startDay && (!rule.endDay || date <= rule.endDay)) {
          rows.push({ date, id: rule.id, amount: rule.amount, category: "fixed", at });
        }
      }
      if (settings.liveStamps && stamps && date >= stamps.startDay) {
        const weekday = new Date(date + "T00:00:00Z").getUTCDay();
        const step = (weekday + 6) % 7;
        const amount = settings.stampStars || step !== 4 ? stamps.steps[step] : 0;
        if (amount) rows.push({ date, id: "liveStamps", amount, category: "fixed" });
      }
    }
  }
  for (const rule of announcements) {
    const choice = timedChoice(rule, campaigns?.[rule.id]);
    if (!choice) continue;
    const date = budgetGameDay(server, choice.at);
    if (!date.startsWith(month + "-")) continue;
    const amount = rule.story && choice.at > rule.story.eventEndsAt ? rule.story.afterAmount : rule.tiers.reduce(
      (sum, tier) => sum + (tier.threshold > choice.previous && tier.threshold <= choice.target ? tier.amount : 0), 0,
    );
    if (amount) rows.push({ date, id: rule.id, amount, category: "announced", at: choice.at });
  }
  if (server === "intl" && catalog.startDash && startDash && !startDashIssue(catalog.startDash, startDash)) {
    for (const { day, amount } of catalog.startDash.slots) {
      const at = startDash.claims[day];
      if (at == null) continue;
      const date = budgetGameDay(server, at);
      if (date.startsWith(month + "-")) rows.push({ date, id: `login:2:day:${day}`, amount, category: "announced", at });
    }
  }
  for (const estimate of settings?.estimates ?? []) {
    rows.push({ ...estimate, id: "estimate", category: "estimate" });
  }

  const byDate = new Map(dates.map((date) => [date, { fixed: 0, announced: 0, estimate: 0 }]));
  const bySource = new Map<string, number>();
  const totals = { fixed: 0, announced: 0, estimate: 0 };
  for (const { date, category, id, amount } of rows) {
    byDate.get(date)![category] += amount;
    bySource.set(id, (bySource.get(id) ?? 0) + amount);
    totals[category] += amount;
  }
  return { recurring, stamps, announcements, byDate, bySource, rows, totals, hasIncome: rows.length > 0 };
}

function withinGameDay(server: string, date: string, at: number | undefined): at is number {
  return at !== undefined && Number.isSafeInteger(at) && budgetGameDay(server, at) === date;
}

export function readIncome(value: unknown, server: string, month: string, catalog: IncomeCatalog): IncomeSettings | null {
  if (typeof value !== "object" || !value) return null;
  const saved = value as Partial<IncomeSettings>;
  const settings = initialIncome(server);
  if (server !== "intl" || typeof saved.dailyLb === "boolean") {
    for (const key of ["regularLogin", "dailyMissions", "dailyLb", "liveStamps", "stampStars"] as const) {
      if (typeof saved[key] === "boolean") settings[key] = saved[key];
    }
  }
  settings.campaigns = readCampaigns(saved.campaigns, catalog, month, server);
  const dates = new Set(budgetDays(month));
  for (const date of dates) {
    const at = saved.dailyClaimTimes?.[date];
    if (withinGameDay(server, date, at)) settings.dailyClaimTimes[date] = at;
  }
  if (Array.isArray(saved.estimates)) {
    const seen = new Set<string>();
    for (const entry of saved.estimates) {
      if (entry && dates.has(entry.date) && !seen.has(entry.date) && Number.isInteger(entry.amount) &&
        entry.amount > 0 && entry.amount <= 1_000_000_000) {
        const at = withinGameDay(server, entry.date, entry.at) ? entry.at : undefined;
        settings.estimates.push({ date: entry.date, amount: entry.amount, at });
        seen.add(entry.date);
      }
    }
  }
  return settings;
}
