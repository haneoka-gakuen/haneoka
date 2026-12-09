// L3 — GEB
// Input: Dated spending plans, whole-product prices and limits, and a civil game-date interval.
// Output: Itemized purchases and day, Monday-week or month totals by currency, retaining unresolved quantities.
// Pos: [Map](L2-2.md); spending calculation for the budget tool.
// Effects/Dependencies: Pure calculation over the supplied plans and product identities.
export type BudgetKind = "dailyDraw" | "materials" | "shards" | "event" | "birthday" | "target" | "pack";
export type BudgetPeriod = "day" | "week" | "month";

export interface BudgetProduct {
  id?: string;
  currency: string;
  unitPrice: number | null;
  unitsPerPurchase: number;
  firstPrice?: number | null;
  limit?: number;
  limitPeriod?: BudgetPeriod | "total";
  availableFrom?: string;
  availableThrough?: string;
}

export interface BudgetPlan {
  id: string;
  kind: BudgetKind;
  start: string;
  estimated?: boolean;
  weekday?: number;
  dailyThrough?: string;
  quantity: number;
  product: BudgetProduct;
  forecast?: { draws: number; cost: number };
}

export interface BudgetEntry {
  estimated?: boolean;
  date: string;
  planId: string;
  kind: BudgetKind;
  currency: string;
  quantity: number;
  purchases: number;
  unitPrice: number | null;
  amount: number | null;
  state: "priced" | "unknown" | "limited" | "bundle" | "unavailable";
}

export interface BudgetTotal {
  currency: string;
  amount: number;
  pendingEntries: number;
  pendingQuantity: number;
}

export interface BudgetGroup {
  period: string;
  entries: BudgetEntry[];
  totals: BudgetTotal[];
}

const DAY = 86_400_000;
const dayOf = (date: string) => Date.parse(date) / DAY;
const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const weekdayOf = (day: number) => (((day + 4) % 7) + 7) % 7;
const weekOf = (day: number) => day - ((weekdayOf(day) + 6) % 7);
const money = (amount: number) => Math.round(amount * 1e8) / 1e8;

export function periodOf(date: string, period: BudgetPeriod): string {
  if (period === "day") return date;
  if (period === "month") return date.slice(0, 7);
  return isoDay(weekOf(dayOf(date)));
}

interface Schedule {
  plan: BudgetPlan;
  productKey: string;
  start: number;
  stop: number;
  availableFrom: number;
  availableThrough: number;
  /** Days between purchases, or zero for the first ten-pull and birthday cap. */
  step: number;
}

function schedules(plans: readonly BudgetPlan[]): Schedule[] {
  return plans
    .filter((plan) => plan.quantity > 0 || !!plan.forecast)
    .map((plan) => {
      const product = plan.product;
      let start = dayOf(plan.start);
      const step = plan.dailyThrough
        ? 1
        : { dailyDraw: 1, materials: 1, shards: 7, event: 0, birthday: 0, target: 0, pack: 0 }[plan.kind];
      if (step === 7) start += ((plan.weekday ?? 1) - weekdayOf(start) + 7) % 7;
      return {
        plan,
        productKey: product.id ?? plan.id,
        step,
        start,
        stop: plan.dailyThrough ? dayOf(plan.dailyThrough) : Infinity,
        availableFrom: product.availableFrom ? dayOf(product.availableFrom) : -Infinity,
        availableThrough: product.availableThrough ? dayOf(product.availableThrough) : Infinity,
      };
    });
}

function plannedUses(schedule: Schedule, from: number, through: number): number {
  const { plan, step, start } = schedule;
  const first = Math.max(start, from, schedule.availableFrom);
  const last = Math.min(through, schedule.stop, schedule.availableThrough);
  if (first > last) return 0;
  const count = step
    ? Math.floor((last - start) / step) - Math.ceil((first - start) / step) + 1
    : Number(first === start);
  const uses = plan.forecast
    ? Math.ceil(plan.forecast.draws / plan.product.unitsPerPurchase)
    : Math.floor(plan.quantity / plan.product.unitsPerPurchase);
  return count * uses;
}

interface Usage {
  usedBefore: boolean;
  period: string;
  uses: number;
}

/** Seed consumption before the visible interval, including its partial first week/month. */
function priorUsage(all: readonly Schedule[], from: string): Map<string, Usage> {
  const prior = new Map<string, Usage>();
  const dayBefore = dayOf(from) - 1;
  for (const schedule of all) {
    const product = schedule.plan.product;
    if (!(product.limit || product.firstPrice != null)) continue;
    const period = product.limitPeriod && product.limitPeriod !== "total" ? periodOf(from, product.limitPeriod) : "";
    const firstDay = period.length === 7 ? period + "-01" : period;
    const used = prior.get(schedule.productKey) ?? { usedBefore: false, period, uses: 0 };
    const uses = plannedUses(schedule, schedule.start, dayBefore);
    used.usedBefore ||= uses > 0;
    used.uses += firstDay ? plannedUses(schedule, dayOf(firstDay), dayBefore) : uses;
    prior.set(schedule.productKey, used);
  }
  return prior;
}

/** Inclusive interval. A shared product id has one purchase history across all plans. */
export function spendingLedger(plans: readonly BudgetPlan[], from: string, through: string): BudgetEntry[] {
  const all = schedules(plans);
  const history = priorUsage(all, from);
  const entries: BudgetEntry[] = [];
  const last = dayOf(through);
  for (let day = dayOf(from); day <= last; day++) {
    const date = isoDay(day);
    for (const { plan, productKey, start, stop, step, availableFrom, availableThrough } of all) {
      if (day < start || day > stop || (step ? (day - start) % step !== 0 : day !== start)) continue;
      const { product, quantity } = plan;
      if (plan.forecast) {
        const { draws, cost } = plan.forecast;
        const uses = draws / product.unitsPerPurchase;
        const inRange = day >= availableFrom && day <= availableThrough;
        // D assumes the first purchase and the full limit are available to this forecast.
        const period =
          product.limitPeriod && product.limitPeriod !== "total" ? periodOf(date, product.limitPeriod) : "";
        const windowStart = period ? dayOf(period.length === 7 ? period + "-01" : period) : -Infinity;
        const shared =
          (product.firstPrice != null || !!product.limit) &&
          all.some(
            (s) =>
              s.plan !== plan &&
              s.productKey === productKey &&
              plannedUses(s, product.firstPrice != null ? s.start : Math.max(s.start, windowStart), day) > 0,
          );
        const state = uses === 0 ? "priced" : !inRange ? "unavailable" : shared ? "unknown" : "priced";
        entries.push({
          date,
          estimated: plan.estimated,
          planId: plan.id,
          kind: plan.kind,
          currency: product.currency,
          quantity: draws,
          purchases: uses,
          unitPrice: uses ? cost / uses : product.unitPrice,
          amount: state === "priced" ? cost : null,
          state,
        });
        if (inRange && uses > 0) {
          const usage = history.get(productKey);
          history.set(productKey, {
            usedBefore: true,
            period,
            uses: (usage?.period === period ? usage.uses : 0) + Math.ceil(uses),
          });
        }
        continue;
      }
      const units = product.unitsPerPurchase;
      const requested = Math.floor(quantity / units);
      function append(state: BudgetEntry["state"], quantity: number, purchases: number, unitPrice: number | null) {
        entries.push({
          date,
          estimated: plan.estimated,
          planId: plan.id,
          kind: plan.kind,
          currency: product.currency,
          quantity,
          purchases,
          unitPrice,
          state,
          amount: state === "priced" && unitPrice !== null ? money(purchases * unitPrice) : null,
        });
      }
      if (day < availableFrom || day > availableThrough) {
        append("unavailable", quantity, 0, product.unitPrice);
        continue;
      }
      const period =
        product.limit && product.limitPeriod && product.limitPeriod !== "total"
          ? periodOf(date, product.limitPeriod)
          : "";
      const usage = history.get(productKey) ?? { usedBefore: false, period, uses: 0 };
      if (usage.period !== period) {
        usage.uses = 0;
        usage.period = period;
      }
      const allowed = product.limit ? Math.min(requested, Math.max(0, product.limit - usage.uses)) : requested;
      const firstUse = allowed > 0 && !usage.usedBefore && product.firstPrice != null;
      if (firstUse) append("priced", units, 1, product.firstPrice!);
      const regular = allowed - Number(firstUse);
      if (regular > 0)
        append(product.unitPrice === null ? "unknown" : "priced", regular * units, regular, product.unitPrice);
      if (allowed < requested) append("limited", (requested - allowed) * units, 0, product.unitPrice);
      if (quantity % units) append("bundle", quantity % units, 0, product.unitPrice);
      usage.usedBefore ||= allowed > 0;
      usage.uses += allowed;
      history.set(productKey, usage);
    }
  }
  return entries;
}

/** Monday starts a week. Each group keeps its original entries in purchase order. */
export function groupSpending(entries: readonly BudgetEntry[], by: BudgetPeriod): BudgetGroup[] {
  const groups: BudgetGroup[] = [];
  let group: BudgetGroup | undefined;
  let totals = new Map<string, BudgetTotal>();
  let date = "";
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (date !== entry.date) {
      date = entry.date;
      const period = periodOf(date, by);
      if (period !== group?.period) {
        group = { period, entries: [], totals: [] };
        totals = new Map();
        groups.push(group);
      }
    }
    group!.entries.push(entry);
    let total = totals.get(entry.currency);
    if (!total) {
      total = { currency: entry.currency, amount: 0, pendingEntries: 0, pendingQuantity: 0 };
      group!.totals.push(total);
      totals.set(entry.currency, total);
    }
    if (entry.amount === null) {
      total.pendingEntries++;
      total.pendingQuantity += entry.quantity;
    } else {
      total.amount = money(total.amount + entry.amount);
    }
  }
  return groups;
}
