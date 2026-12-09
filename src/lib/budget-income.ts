// L3 — GEB
// Input: Release-pinned reward rules, a game month and the player's saved conditions.
// Output: Free-star receipts by game day, grouped subtotals and available rewards.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Pure. Reads the selected server's budget catalogue.
import { budgetGameDay } from "./budget-gacha-goal";
import { calendarDateUtc, calendarDayAt } from "./calendar-model";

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
  name?:string;
  date: string;
  amount: number;
  at?: number;
}

export interface StampReceipt {
  id: string;
  step: number;
  at: number;
  amount: number;
  claimed: boolean;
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
  stamps?: { slots: { step: number; amount: number; optional: boolean }[]; source: string };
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
  id:string;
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


export const startDashDeadline = (rule: StartDashIncome, tutorialAt: number) =>
  Math.min(rule.endsAt ?? Infinity, tutorialAt + rule.slots.length * 86_400_000 - 1);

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
  stampReceipts: StampReceipt[];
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
  stampReceipts: [],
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
    const legacy = saved[oldId]??(oldId?Object.entries(catalog.legacyIds).filter(([,alias])=>alias===oldId).map(([key])=>saved[key]).find(Boolean):undefined);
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
  stampReceipts: readonly StampReceipt[] = settings?.stampReceipts ?? [],
) {
  const dates = budgetDays(month);
  const first = dates[0]!, last = dates.at(-1)!;
  const recurring = catalog.daily.filter((rule) => rule.startDay <= last && (!rule.endDay || rule.endDay >= first));
  const stamps = Array.isArray(catalog.stamps?.slots) ? catalog.stamps : undefined;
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
    }
  }
  // Receipts are saved by calendar month. The last game day can extend into the following month.
  const seenStamps = new Set<string>();
  for (const { id, at, amount, claimed } of stampReceipts) {
    if (seenStamps.has(id)) continue;
    seenStamps.add(id);
    const date = budgetGameDay(server, at);
    if (date.startsWith(month + "-")) rows.push({ date, at, amount, id: "liveStamps", category: claimed ? "fixed" : "estimate" });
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
  if (catalog.startDash && startDash && !startDashIssue(catalog.startDash, startDash)) {
    for (const { day, amount } of catalog.startDash.slots) {
      const at = startDash.claims[day];
      if (at == null) continue;
      const date = budgetGameDay(server, at);
      if (date.startsWith(month + "-")) rows.push({ date, id: `login:${catalog.startDash!.id}:day:${day}`, amount, category: "announced", at });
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

export function followingBudgetMonth(month: string) {
  const first = new Date(month + "-01T00:00:00Z");
  first.setUTCMonth(first.getUTCMonth() + 1);
  return first.toISOString().slice(0, 7);
}

export function readStampReceipts(value: unknown, month: string): StampReceipt[] {
  if (!Array.isArray(value) || !value.length) return [];
  const start = Date.parse(month + "-01T00:00:00+09:00");
  const end = Date.parse(followingBudgetMonth(month) + "-01T00:00:00+09:00");
  const seen = new Set<string>();
  const receipts: StampReceipt[] = [];
  for (const entry of value) {
    if (!entry || !Number.isSafeInteger(entry.at) || entry.at < start || entry.at >= end ||
        !Number.isSafeInteger(entry.amount) || entry.amount <= 0 ||
        !Number.isSafeInteger(entry.step) || entry.step <= 0) continue;
    const id = typeof entry.id === "string" && entry.id ? entry.id : `legacy:${entry.step}:${entry.at}`;
    if (seen.has(id)) continue;
    seen.add(id);
    receipts.push({ id, at: entry.at, step: entry.step, amount: entry.amount, claimed: entry.claimed === true });
  }
  return receipts;
}

export type StampMonths = Record<string, StampReceipt[]>;

export function matchesStampSlot(server: string, entry: StampReceipt, step: number, at: number, claimed: boolean) {
  return entry.step === step && (entry.at === at || ((!entry.claimed || !claimed) &&
    budgetGameDay(server, entry.at) === budgetGameDay(server, at)));
}

/** Apply only this editor's changes to the latest history, including moves between calendar months. */
export function updateStampMonths(server: string, months: StampMonths, before: StampReceipt[], after: StampReceipt[]): StampMonths {
  if (before === after) return months;
  const latest = new Map(Object.values(months).flat().map((entry) => [entry.id, entry]));
  const original = new Map(before.map((entry) => [entry.id, entry]));
  const desired = new Map(after.map((entry) => [entry.id, entry]));
  const unchanged = (a: StampReceipt, b: StampReceipt) =>
    a.at === b.at && a.claimed === b.claimed && a.amount === b.amount && a.step === b.step;
  for (const row of before) {
    const saved = latest.get(row.id);
    if (!desired.has(row.id) && saved && unchanged(saved, row)) latest.delete(row.id);
  }
  for (const row of after) {
    const base = original.get(row.id), saved = latest.get(row.id);
    if (base && (unchanged(base, row) || !saved || !unchanged(saved, base))) continue;
    // A second tab can independently add or confirm the same slot before seeing this edit.
    const duplicate = [...latest.values()].find((entry) =>
      entry.id !== row.id && matchesStampSlot(server, entry, row.step, row.at, row.claimed));
    if (duplicate) {
      if (duplicate.claimed) {
        if (!saved?.claimed) latest.delete(row.id);
        continue;
      }
      if (!base) {
        latest.set(duplicate.id, { ...row, id: duplicate.id });
        continue;
      }
      latest.delete(duplicate.id);
    }
    latest.set(row.id, row);
  }
  const result: StampMonths = Object.fromEntries(Object.keys(months).map((month) => [month, []]));
  for (const entry of latest.values()) {
    const month = calendarDayAt(entry.at, "Asia/Tokyo").slice(0, 7);
    (result[month] ??= []).push(entry);
  }
  for (const rows of Object.values(result)) rows.sort((a, b) => a.at - b.at || a.step - b.step);
  return result;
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
    for (const entry of saved.estimates) {
      if (entry && dates.has(entry.date) && Number.isInteger(entry.amount) &&
        entry.amount > 0 && entry.amount <= 1_000_000_000) {
        const at = withinGameDay(server, entry.date, entry.at) ? entry.at : undefined;
        settings.estimates.push({ date: entry.date, amount: entry.amount, at,name:entry.name });
      }
    }
  }
  return settings;
}
