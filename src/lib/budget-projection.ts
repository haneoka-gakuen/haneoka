import type { BudgetEntry, BudgetPlan } from "./spending-budget";
import { budgetDayStart, budgetGameDay, budgetLaunchDay } from "./budget-gacha-goal";
import { initialIncome, monthlyIncome, type IncomeCatalog, type IncomeSettings } from "./budget-income";

export const shiftDay = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const shiftMonth = (month: string, n: number) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
export const monthEnd = (month: string) => shiftDay(shiftMonth(month, 1) + "-01", -1);
export const daysIn = (month: string) => Number(monthEnd(month).slice(-2));
export const monthsBetween = (from: string, to: string) => {
  const out: string[] = [];
  for (let m = from; m <= to; m = shiftMonth(m, 1)) out.push(m);
  return out;
};
export type Preset = "login" | "daily" | "event";
export type Actual = { date: string; name: string; amount: number };
export interface ProjectionSettings {
  stampStart: string;
  stampOptional: boolean;
  preset: Preset;
  points: number;
  pass: number;
  stories: boolean;
  notices: boolean;
  launch: boolean;
  usePreset: boolean;
  extend: boolean;
  actual: Actual[];
  exclude: string[];
}
export const defaultProjection = (): ProjectionSettings => ({
  stampStart: "",
  stampOptional: false,
  preset: "daily",
  points: 0,
  pass: 0,
  stories: false,
  notices: false,
  launch: false,
  usePreset: false,
  extend: false,
  actual: [],
  exclude: [],
});
export const sourceKeys = ["regular", "login", "event", "story", "pass", "notice", "stamp", "manual"] as const;
export type SourceKey = (typeof sourceKeys)[number];
export function bySource(income: ReturnType<typeof monthlyIncome>) {
  const values = Object.fromEntries(sourceKeys.map((key) => [key, 0])) as Record<SourceKey, number>;
  for (const row of income.rows) {
    const id = row.id === "estimate" && row.name === "stamp" ? "stamp" : row.id.split(":")[0];
    const key: SourceKey =
      id === "liveStamps"
        ? "stamp"
        : id === "estimate"
          ? "manual"
          : sourceKeys.includes(id as SourceKey)
            ? (id as SourceKey)
            : "regular";
    values[key] += row.amount;
  }
  return values;
}
// Assign each one-off reward to one game day. Overlapping availability windows
// must not create duplicate income when a player browses consecutive months.
export function presetIncome(
  server: string,
  month: string,
  catalog: IncomeCatalog,
  settings: ProjectionSettings,
): IncomeSettings {
  const full = settings.preset === "event";
  const daily = settings.preset !== "login";
  const plan = { ...initialIncome(server), regularLogin: true, dailyMissions: daily, dailyLb: daily };
  if (daily && settings.stampStart && catalog.stamps?.slots.length) {
    const slots = catalog.stamps.slots;
    const cycle = Math.max(...slots.map((x) => x.step));
    for (let date = month + "-01"; date <= monthEnd(month); date = shiftDay(date, 1)) {
      if (date < settings.stampStart) continue;
      const step = (((Date.parse(date) - Date.parse(settings.stampStart)) / 86400000) % cycle) + 1;
      const slot = slots.find((x) => x.step === step);
      if (slot && (!slot.optional || settings.stampOptional))
        plan.estimates.push({ date, name: "stamp", amount: slot.amount });
    }
  }
  for (const rule of catalog.campaigns) {
    const at = rule.condition === "points" && rule.endsAt ? rule.endsAt : rule.startsAt;
    if (!budgetGameDay(server, at).startsWith(month)) continue;
    const cap =
      rule.condition === "points"
        ? full
          ? settings.points
          : 0
        : rule.condition === "level"
          ? full
            ? settings.pass
            : 0
          : rule.story
            ? full && settings.stories && settings.points >= rule.story.unlockPoints
              ? Infinity
              : 0
            : rule.id.startsWith("notice:") && !settings.notices
              ? 0
              : Infinity;
    const target = Math.max(0, ...rule.tiers.map((t) => t.threshold).filter((n) => n <= cap));
    if (target) plan.campaigns[rule.id] = { previous: 0, target, at };
  }
  return plan;
}
export function incomeHistory(
  server: string,
  catalog: IncomeCatalog,
  settings: ProjectionSettings,
  today: string,
  through: string,
) {
  const start = budgetLaunchDay.slice(0, 7),
    current = today.slice(0, 7);
  const rows = monthsBetween(start, through > current ? through : current).map((month) => {
    const plan = presetIncome(server, month, catalog, settings);
    const income = monthlyIncome(server, month, plan, catalog);
    const sources = bySource(income);
    return { month, plan, sources, total: Object.values(sources).reduce((a, b) => a + b, 0) };
  });
  const sample = rows.filter(
    (r) => r.month < current && (settings.launch || r.month !== start) && !settings.exclude.includes(r.month),
  );
  const averages = Object.fromEntries(
    sourceKeys.map((k) => [k, sample.length ? sample.reduce((s, r) => s + r.sources[k], 0) / sample.length : 0]),
  ) as Record<SourceKey, number>;
  if (settings.extend && sample.length)
    for (const row of rows.filter((r) => r.month >= current)) {
      // Credit only the residual, at month end, so unannounced income cannot fund an earlier deadline.
      for (const key of ["event", "story", "pass", "login"] as const) {
        const amount = Math.max(0, Math.round(averages[key]) - row.sources[key]);
        if (!amount) continue;
        row.plan.estimates.push({
          date: monthEnd(row.month),
          amount,
          name: key,
          at: budgetDayStart(server, shiftMonth(row.month, 1) + "-01") - 1,
        });
        row.sources[key] += amount;
        row.total += amount;
      }
    }
  return { rows, sample, averages };
}


export interface ReserveSettings {
  events: number;
  eventCost: number;
  paidFirst: boolean;
  birthdayDays: number;
  birthdayCost: number;
  anchor: string;
  characters: string[];
}

/** Convert repeating commitments at their own cadence. Dated exceptions and
 * cash purchases keep their actual share of the selected calendar month. */
export function dailyRates(
  month: string,
  plans: BudgetPlan[],
  entries: BudgetEntry[],
  settings: ReserveSettings,
  allEvents: boolean,
  birthdayGoals: Set<string>,
) {
  const rates = new Map<string, number>();
  const add = (currency: string, n: number) => rates.set(currency, (rates.get(currency) ?? 0) + n);
  const recurring = new Set<string>();
  for (const p of plans) {
    const product = p.product;
    if (
      !["dailyDraw", "materials", "shards"].includes(p.kind) ||
      product.availableThrough ||
      product.firstPrice ||
      p.start > month + "-01" ||
      product.unitPrice == null
    )
      continue;
    const weekly = p.kind === "shards";
    if (product.limit && product.limitPeriod !== (weekly ? "week" : "day")) continue;
    const own = entries.filter((e) => e.planId === p.id);
    if (!own.length || own.some((e) => e.state !== "priced")) continue;
    add(product.currency, ((p.quantity / product.unitsPerPurchase) * product.unitPrice) / (weekly ? 7 : 1));
    recurring.add(p.id);
  }
  const active = !settings.anchor || settings.anchor <= monthEnd(month);
  const events = active && settings.events > 0 && allEvents;
  const birthdays = active && (settings.characters.length > 0 || settings.birthdayDays > 0);
  if (events)
    add(settings.paidFirst ? "paid" : "gems", settings.eventCost ? (settings.events * settings.eventCost) / 30 : NaN);
  if (birthdays) {
    const year = Number(month.slice(0, 4));
    const yearDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
    const frequency = settings.characters.length ? settings.characters.length / yearDays : 1 / settings.birthdayDays;
    add("gems", settings.birthdayCost ? settings.birthdayCost * frequency : NaN);
  }
  for (const e of entries) {
    if (recurring.has(e.planId) || (events && e.kind === "event")) continue;
    if (birthdays && ((e.estimated && e.kind === "birthday") || birthdayGoals.has(e.planId.split("/")[0]))) continue;
    add(e.currency, (e.amount ?? NaN) / daysIn(month));
  }
  return rates;
}
