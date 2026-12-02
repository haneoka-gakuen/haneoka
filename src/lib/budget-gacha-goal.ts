// L3 — GEB
// Input: A forecast for a specific server, release, pool, product and set of card targets.
// Output: A budget snapshot, its point deadline and a same-tab link to the matching tool or forecast.
// Pos: [Map](L2-2.md); gacha forecasts and the spending budget.
// Effects/Dependencies: Saves the cross-page selection in session storage.
import type { ForecastResult, ForecastTarget } from "./gacha-forecast";
import { calendarDayAt } from "./calendar-model";

export interface RecruitmentWindow {
  opens: number;
  closes: number;
}

// Ver.1.1.0 changed the reset from midnight to 04:00 JST.
const resetChangeDay = "2026-10-29";
const resetChange = Date.parse(resetChangeDay + "T00:00:00+09:00");
const regionalReset = (server: string) => server === "jp" || server === "intl";

export const budgetGameDay = (server: string, timestamp: number) =>
  calendarDayAt(timestamp - (regionalReset(server) && timestamp >= resetChange ? 4 * 3_600_000 : 0), "Asia/Tokyo");

export const budgetDayStart = (server: string, day: string) =>
  Date.parse(day + (regionalReset(server) && day >= resetChangeDay ? "T04:00:00+09:00" : "T00:00:00+09:00"));

export type GoalBasis = "mean" | "p95";
export interface BudgetGoal {
  server: string;
  release: string;
  pool: string;
  product: string;
  redeem: boolean;
  exchangeThrough?: number;
  targets: Pick<ForecastTarget, "key" | "wanted" | "owned">[];
  result: Pick<ForecastResult, "meanDraws" | "meanCost" | "p95Draws" | "p95Cost">;
}

const nonnegative = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
export function isBudgetGoal(value: unknown): value is BudgetGoal {
  if (!value || typeof value !== "object") return false;
  const g = value as BudgetGoal;
  return (
    ["jp", "intl"].includes(g.server) &&
    typeof g.release === "string" &&
    !!g.release &&
    typeof g.pool === "string" &&
    /^\d+$/.test(g.pool) &&
    typeof g.product === "string" &&
    /^\d+$/.test(g.product) &&
    typeof g.redeem === "boolean" &&
    (g.exchangeThrough === undefined || (Number.isSafeInteger(g.exchangeThrough) && g.exchangeThrough > 0)) &&
    Array.isArray(g.targets) &&
    g.targets.length > 0 &&
    g.targets.every(
      (t) =>
        t &&
        /^(member|support):\d+$/.test(t.key) &&
        [t.wanted, t.owned].every((n) => Number.isSafeInteger(n) && n >= 0),
    ) &&
    !!g.result &&
    ["mean", "p95"].every((basis) => {
      const draws = g.result[`${basis as GoalBasis}Draws`];
      const cost = g.result[`${basis as GoalBasis}Cost`];
      return (draws === null && cost === null) || (nonnegative(draws) && nonnegative(cost));
    })
  );
}

interface Handoff {
  goal: BudgetGoal;
  plan: string;
  basis: GoalBasis;
}
const prefix = "haneoka.spending-goal.v1.";

export function goalHandoff(server: string): Handoff | undefined {
  const token = new URL(location.href).searchParams.get("goal");
  if (!token) return;
  try {
    const transfer = JSON.parse(sessionStorage.getItem(prefix + token) || "null");
    if (
      isBudgetGoal(transfer?.goal) &&
      transfer.goal.server === server &&
      typeof transfer.plan === "string" &&
      ["mean", "p95"].includes(transfer.basis)
    )
      return transfer;
  } catch {
    /* Storage may be disabled in this tab. */
  }
}

export function openGoal(path: string, data: Handoff): boolean {
  try {
    const token = crypto.randomUUID();
    sessionStorage.setItem(prefix + token, JSON.stringify(data));
    const next = new URL(path, location.origin);
    next.searchParams.set("goal", token);
    location.assign(next);
    return true;
  } catch {
    return false;
  }
}

export function consumeGoal(month: string) {
  const url = new URL(location.href);
  const token = url.searchParams.get("goal");
  if (token) {
    sessionStorage.removeItem(prefix + token);
    url.searchParams.delete("goal");
    url.searchParams.set("month", month);
    history.replaceState(history.state, "", url);
  }
}
