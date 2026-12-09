// L3 — GEB
// Input: The selected server's catalog and the player's locally saved spending plans.
// Output: Linkable spending, income and pack views with editable plans, dated purchases and monthly forecasts.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Stores plans per release server in this browser; keeps view and month in the URL.
import { numberField } from "./ui/controls";
import { budgetLaunchDay } from "../lib/budget-gacha-goal";
import { dailyRates, daysIn, shiftDay, shiftMonth, monthEnd, monthsBetween } from "../lib/budget-projection";
import type { FundingNeed } from "../lib/budget-funding";
import { formatCalendarDay, formatCalendarMonth, formatWeekday } from "../lib/date-format";
import { pickerField } from "./ui/date-field";
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/select-option.js";
import "@material/web/select/outlined-select.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { LitElement, html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import {
  consumeGoal,
  budgetGameDay,
  goalHandoff,
  isBudgetGoal,
  openGoal,
  type BudgetGoal,
  type GoalBasis,
} from "../lib/budget-gacha-goal";
import { parseCalendarDate } from "../lib/calendar-model";
import { joinNatural, labelled } from "../lib/natural-text";
import { readPageData, waitForPageData } from "../lib/page-data";
import { normalizeSearchText } from "../lib/search-text";
import { snackbar } from "../lib/snackbar";
import {
  groupSpending,
  spendingLedger,
  type BudgetGroup,
  type BudgetEntry,
  type BudgetKind,
  type BudgetPeriod,
  type BudgetPlan,
  type BudgetProduct,
  type BudgetTotal,
} from "../lib/spending-budget";
import type { BudgetCatalog, BudgetOffer } from "../lib/spending-budget-catalog";
import { accordion } from "./ui/accordion";
import { chooserFacet } from "./ui/chooser-filters";
import { icon } from "./ui/icon";
import { LazyImages } from "./ui/lazy-images";
import { modal } from "./ui/modal";
import { rovingKeydown, segmented } from "./ui/controls";
import { scrollableTabBar } from "./ui/scrollable-tabs";
import { selectionPane } from "./ui/selection-pane";
import { tileMedia } from "./ui/tile";
import "./budget-balance";
import "./budget-funding";
import type { BudgetGrant, RecruitmentBudget } from "../lib/budget-balance";
import "../styles/spending-budget.css";

const kinds: BudgetKind[] = ["dailyDraw", "materials", "shards", "event", "birthday"];
const periods = ["day", "week", "month"] as const;
const views = ["overview", "plan", "income", "packs"] as const;
const cadences = ["day", "week", "event", "birthday"] as const;
const weekdays = [1, 2, 3, 4, 5, 6, 0];
const upcomingMonths = 6;
const bandsPlan = (kind: BudgetKind) => kind === "materials" || kind === "shards";

type View = (typeof views)[number];
type Cadence = (typeof cadences)[number];
type Picker = "event" | "birthday" | "goal";
type Scope = "all" | "one" | "manual";

const cadenceOf = (kind: BudgetKind): Cadence =>
  kind === "shards" ? "week" : kind === "event" || kind === "birthday" ? kind : "day";
const viewIcons: Record<View, () => unknown> = {
  overview: () => icon("query_stats"),
  plan: () => icon("receipt_long"),
  income: () => icon("calendar_month"),
  packs: () => icon("redeem"),
};
const fragmentViews: Record<string, View> = {
  "#budget-editor": "plan",
  "#budget-income": "income",
  "#budget-top-ups": "packs",
};

interface Habit {
  id: string;
  kind: BudgetKind;
  start: string;
  weekday: number;
  quantity: number;
  subject: string;
  name: string;
  offer: string;
  currency: string;
  unit: string;
  price: string;
  birthdayDaily?: boolean;
  goal?: BudgetGoal;
  basis?: GoalBasis;
}

function newHabit(kind: BudgetKind, start: string): Habit {
  return {
    id: "",
    kind,
    start,
    weekday: 1,
    quantity: kind === "birthday" ? 30 : kind === "event" ? 10 : bandsPlan(kind) ? 2 : 1,
    subject: kind === "event" ? "all" : "",
    name: "",
    offer: kind === "event" ? "auto" : "",
    currency: bandsPlan(kind) ? "resource" : "gems",
    unit: "",
    price: "",
  };
}

function savedHabit(value: unknown): value is Habit {
  if (!value || typeof value !== "object") return false;
  const h = value as Habit;
  return (
    (kinds.includes(h.kind) ||
      (h.kind === "target" &&
        isBudgetGoal(h.goal) &&
        (h.basis === "mean" || h.basis === "p95") &&
        h.goal.result[`${h.basis}Cost`] !== null)) &&
    (h.birthdayDaily === undefined || (h.kind === "birthday" && h.birthdayDaily === true)) &&
    ["id", "start", "subject", "name", "offer", "currency", "unit", "price"].every(
      (k) => typeof h[k as keyof Habit] === "string",
    ) &&
    !!h.id &&
    !!parseCalendarDate(h.start) &&
    Number.isSafeInteger(h.quantity) &&
    h.quantity > 0 &&
    Number.isInteger(h.weekday) &&
    h.weekday >= 0 &&
    h.weekday < 7 &&
    (h.price === "" || (Number.isFinite(Number(h.price)) && Number(h.price) >= 0))
  );
}

interface Scheduled extends BudgetPlan {
  title: string;
  offer?: BudgetOffer;
  habit: Habit;
}

interface Subject {
  id: string;
  title: string;
  start: string;
  end?: string;
  image?: string;
}

class SpendingBudget extends LitElement {
  static properties = { locale: { type: String }, server: { type: String } };
  declare locale: Locale;
  declare server: string;
  private catalog?: BudgetCatalog;
  private habits: Habit[] = [];
  private draft = newHabit("dailyDraw", "");
  private month = "";
  private view: View = "plan";
  private period: BudgetPeriod = "month";
  private expanded = "";
  private advancedOpen = false;
  private choosing = false;
  private picker?: Picker;
  private pickerQuery = "";
  private pickerFiltersOpen = false;
  private pickerYear = "";
  private fundingGrants: readonly BudgetGrant[] = [];
  private incoming?: ReturnType<typeof goalHandoff>;
  private replaceId = "";
  private goalBasis: GoalBasis = "mean";
  private selectedPool = "";
  private removal?: { title: string; apply: () => void };
  private readonly images = new LazyImages();
  private readonly confirmRemoval = (title: string, apply: () => void) => {
    this.removal = { title, apply };
    this.requestUpdate();
  };
  private readonly closeRemoval = () => {
    this.removal = undefined;
    this.requestUpdate();
  };
  private readonly localeReady = () => this.requestUpdate();
  private readonly restoreView = () => {
    const month = new URLSearchParams(location.search).get("month");
    if (month && month !== this.month && parseCalendarDate(month + "-01")) {
      this.month = month;
      this.expanded = "";
    }
    this.view = this.requestedView();
    this.requestUpdate();
  };
  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    if (waitForPageData(this, () => this.load())) return;
    this.load();
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.images.disconnect();
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
    window.removeEventListener("hashchange", this.focusFragment);
    window.removeEventListener("popstate", this.restoreView);
  }
  protected updated() {
    this.images.observe(this);
  }
  private requestedView(): View {
    const requested = new URLSearchParams(location.search).get("view");
    return fragmentViews[location.hash] ?? (views.includes(requested as View) ? (requested as View) : "plan");
  }
  private load() {
    this.adoptPageData();
    if (!this.month) {
      const requestedMonth = new URLSearchParams(location.search).get("month");
      this.month =
        requestedMonth && parseCalendarDate(requestedMonth + "-01")
          ? requestedMonth
          : budgetGameDay(this.server, Date.now()).slice(0, 7);
      this.view = this.requestedView();
      this.draft = newHabit("dailyDraw", this.month + "-01");
      try {
        const options = JSON.parse(localStorage.getItem(this.key + ".options") ?? "{}");
        this.horizon = Number.isSafeInteger(options.horizon)
          ? Math.min(60, Math.max(1, options.horizon))
          : upcomingMonths;
        this.assumptions = { ...this.assumptions, ...options.assumptions };
        this.copies = (options.copies ?? []).map((v: (typeof this.copies)[number]) => ({
          ...v,
          assumptions: { ...this.assumptions, ...v.assumptions },
        }));
        const items: unknown = JSON.parse(localStorage.getItem(this.key) || "[]");
        if (Array.isArray(items)) this.habits = items.filter(savedHabit);
      } catch {
        snackbar(this.t("storageError"), { error: true });
      }
      this.incoming = goalHandoff(this.server);
      if (this.incoming) {
        const { goal, plan, basis } = this.incoming;
        const same = this.habits.filter(
          (h) => h.subject === goal.pool && (h.kind === "target" || (h.kind === "birthday" && !h.birthdayDaily)),
        );
        this.replaceId = plan || (same.length === 1 ? same[0]!.id : "");
        this.goalBasis = goal.result[`${basis}Cost`] !== null ? basis : basis === "mean" ? "p95" : "mean";
        const start =
          this.habits.find((h) => h.id === this.replaceId)?.start ||
          (this.currentGoal(goal) ? this.catalog?.pools.find((p) => p.id === goal.pool)?.start : undefined);
        if (start) this.setMonth(start.slice(0, 7));
        this.view = "plan";
      }
    }
    window.addEventListener("haneoka:locale-ready", this.localeReady);
    window.addEventListener("hashchange", this.focusFragment);
    window.addEventListener("popstate", this.restoreView);
    this.requestUpdate();
    if (this.view === "income" && !fragmentViews[location.hash]) void this.expandSection("#budget-income", false);
    void this.focusFragment();
  }
  adoptPageData() {
    this.catalog = readPageData<BudgetCatalog>(this);
    this.requestUpdate();
    return !!this.catalog;
  }
  private get key() {
    return `haneoka.spending-budget.v1.${this.server}`;
  }
  private t(key: string) {
    return clientText(this.locale, `tools.spendingBudget.${key}`);
  }
  private num(n: number, digits = 8) {
    return n.toLocaleString(this.locale, { maximumFractionDigits: digits });
  }
  private currency(key: string) {
    const [kind, ...rest] = key.split(":");
    const name = this.catalog?.products.find((o) => o.currencyName && o.product.currency === key)?.currencyName;
    if (kind === "resource" && name) return name;
    return joinNatural([this.t(kind!), rest.join(":")], this.locale);
  }
  private updateDraft(patch: Partial<Habit>) {
    this.draft = { ...this.draft, ...patch };
    this.requestUpdate();
  }
  private persist() {
    this.requestUpdate();
    try {
      localStorage.setItem(this.key, JSON.stringify(this.habits));
      return true;
    } catch {
      snackbar(this.t("storageError"), { error: true });
      return false;
    }
  }
  private viewHref(view: View) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.set("month", this.month);
    if (view === "plan") url.searchParams.delete("view");
    else url.searchParams.set("view", view);
    return url.pathname + url.search;
  }
  private openView(view: View, event?: MouseEvent) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
    event?.preventDefault();
    if (view !== this.view || location.hash) history.pushState(history.state, "", this.viewHref(view));
    this.view = view;
    this.requestUpdate();
    if (view === "income") void this.expandSection("#budget-income", false);
  }
  private async focusControl(selector: string) {
    await this.updateComplete;
    const control = this.querySelector<HTMLElement>(selector);
    control?.scrollIntoView({ block: "nearest" });
    control?.focus({ preventScroll: true });
  }
  private focusPlan(id: string) {
    return this.focusControl(`[data-edit-plan="${CSS.escape(id)}"]`);
  }
  private focusEditor() {
    return this.focusControl('#budget-editor [role="radio"][tabindex="0"]');
  }
  private async expandSection(selector: string, focus: boolean) {
    await this.updateComplete;
    if (selector === "#budget-income") await this.querySelector<LitElement>("budget-balance")?.updateComplete;
    const section = this.querySelector<LitElement>(selector);
    await section?.updateComplete;
    const trigger = section?.querySelector<HTMLButtonElement>(".md-accordion__trigger");
    if (trigger?.getAttribute("aria-expanded") === "false") trigger.click();
    if (!focus) return;
    trigger?.scrollIntoView({ block: "start" });
    trigger?.focus({ preventScroll: true });
  }
  private readonly focusFragment = async () => {
    const hash = location.hash;
    const view = fragmentViews[hash];
    if (!view) return;
    if (this.view !== view) {
      this.view = view;
      this.requestUpdate();
    }
    if (hash === "#budget-editor") {
      void this.focusEditor();
      return;
    }
    await this.updateComplete;
    if (location.hash === hash) await this.expandSection(hash, true);
  };
  private cash: BudgetEntry[] = [];
  private need?: FundingNeed;
  private horizon = upcomingMonths;
  private assumptions = {
    events: 0,
    eventCost: 0,
    paidFirst: false,
    birthdayDays: 0,
    birthdayCost: 0,
    anchor: "",
    characters: [] as string[],
  };
  private copies: { name: string; habits: Habit[]; assumptions: SpendingBudget["assumptions"] }[] = [];
  private copyName = "";
  private extraBands = new Set<string>();
  private bandsOpen = false;
  private saveOptions() {
    try {
      localStorage.setItem(
        this.key + ".options",
        JSON.stringify({ horizon: this.horizon, assumptions: this.assumptions, copies: this.copies }),
      );
    } catch {
      snackbar(this.t("storageError"), { error: true });
    }
    this.requestUpdate();
  }
  private currentGoal(goal: BudgetGoal) {
    const pool = this.catalog?.pools.find((p) => p.id === goal.pool);
    return (
      !!pool &&
      goal.server === this.server &&
      (goal.rules ? goal.rules === pool.rules : goal.release === this.catalog?.releaseId)
    );
  }
  private reserves(habits: Habit[], a: typeof this.assumptions) {
    const plans: Scheduled[] = [];
    const add = (kind: "event" | "birthday", date: string, cost: number, title: string) => {
      const id = "estimate/" + kind + "/" + date + "/" + plans.length;
      const habit = { ...newHabit(kind, date), id, name: title };
      plans.push({
        id,
        start: date,
        title,
        habit,
        kind,
        estimated: true,
        quantity: 1,
        product: {
          currency: kind === "event" && a.paidFirst ? "paid" : "gems",
          unitsPerPurchase: 1,
          unitPrice: cost || null,
        },
      });
    };
    const events = this.catalog?.events ?? [];
    const birthdays = (this.catalog?.pools ?? []).filter(
      (p) => p.birthday && (!a.characters.length || p.characters.some((id) => a.characters.includes(id))),
    );
    const anchor = a.anchor || this.month + "-01";
    const from = [this.month, budgetLaunchDay.slice(0, 7)].sort()[0];
    const end = monthEnd(shiftMonth(this.month, this.horizon));
    const planned = habits.filter(
      (h) =>
        (h.kind === "birthday" && !h.birthdayDaily) ||
        (h.kind === "target" && birthdays.some((p) => p.id === h.subject)),
    );
    const covered = (p: (typeof birthdays)[number]) =>
      planned.some((h) => h.subject === p.id || (!h.subject && h.start >= p.start && h.start <= (p.end ?? p.start)));
    for (const month of monthsBetween(from, end.slice(0, 7))) {
      const start = month + "-01",
        last = monthEnd(month);
      if (last < anchor) continue;
      const known = [
        ...events.filter((e) => e.start.startsWith(month)),
        ...habits.filter(
          (h) =>
            h.kind === "event" && !h.subject && h.start.startsWith(month) && !events.some((e) => e.start === h.start),
        ),
      ];
      const all = habits.find((h) => h.kind === "event" && h.subject === "all");
      if (all && a.events) {
        const missing = Math.max(0, a.events - known.length);
        const dates = new Set(known.map((e) => e.start));
        for (let i = 0; i < missing; i++) {
          let date = shiftDay(start, Math.floor((i * daysIn(month)) / missing));
          while (dates.has(date) && date < last) date = shiftDay(date, 1);
          if (
            date >= all.start &&
            date >= anchor &&
            !habits.some((h) => h.kind === "event" && !h.subject && h.start === date)
          ) {
            add("event", date, a.eventCost, this.t("estimatedEvent"));
            dates.add(date);
          }
        }
      }
    }
    if (a.birthdayDays > 0 || a.characters.length) {
      const known = birthdays.filter((p) => p.start >= anchor && p.start <= end);
      for (const pool of known) if (!covered(pool)) add("birthday", pool.start, a.birthdayCost, pool.title);
      if (a.characters.length) {
        for (const person of this.catalog?.birthdays ?? []) {
          if (!a.characters.includes(person.id)) continue;
          for (let year = Number(anchor.slice(0, 4)); year <= Number(end.slice(0, 4)) + 1; year++) {
            const birthday = year + "-" + person.day;
            if (!parseCalendarDate(birthday)) continue;
            const date = budgetGameDay(this.server, Date.parse(birthday + "T00:00:00+09:00"));
            if (
              date < anchor ||
              date > end ||
              birthdays.some(
                (p) => p.characters.includes(person.id) && p.start <= birthday && (p.end ?? p.start) >= date,
              ) ||
              planned.some((p) => !p.subject && p.start === date)
            )
              continue;
            add("birthday", date, a.birthdayCost, person.name);
          }
        }
      } else {
        const occupied = new Set(
          [...known.map((p) => p.start), ...planned.map((p) => p.start)].map((date) =>
            Math.round((Date.parse(date) - Date.parse(anchor)) / 86400000 / a.birthdayDays),
          ),
        );
        for (let index = 0; index * a.birthdayDays <= (Date.parse(end) - Date.parse(anchor)) / 86400000; index++) {
          if (!occupied.has(index))
            add("birthday", shiftDay(anchor, index * a.birthdayDays), a.birthdayCost, this.t("estimatedBirthday"));
        }
      }
    }
    return plans;
  }
  private assumptionsPanel() {
    const a = this.assumptions;
    const set = (patch: Partial<typeof a>) => {
      this.assumptions = { ...a, anchor: a.anchor || this.month + "-01", ...patch };
      this.saveOptions();
    };
    const field = (key: "events" | "eventCost" | "birthdayDays" | "birthdayCost") =>
      numberField({
        label: this.t(key),
        value: a[key],
        min: 0,
        max: key === "events" ? 31 : undefined,
        step: 1,
        onInput: (n) => set({ [key]: Math.floor(n) }),
      });

    const latest = this.catalog?.events
      .map((e) => e.start)
      .sort()
      .at(-1);
    return html`
      <section class="surface stack budget-assumptions">
        <h2 class="detail-section-title">${this.t("assumptions")}</h2>
        <dl class="spec-list">
          <div>
            <dt>${this.t("coverage")}</dt>
            <dd>${latest ? formatCalendarDay(this.locale, latest) : "—"}</dd>
          </div>
        </dl>
        ${
        a.events
          ? nothing
          : html`
              <span class="chip chip--assist budget-known">
                ${icon("event")}
                <span>${this.t("knownOnly")}</span>
              </span>
            `
      }
        <div class="cluster">
          ${pickerField(
        this.t("start"),
        html`
          <input
            type="date"
            .value=${a.anchor || this.month + "-01"}
            @change=${(e: Event) => {
              const anchor = (e.target as HTMLInputElement).value;
              if (parseCalendarDate(anchor)) set({ anchor });
            }}
          />
        `,
      )}
          ${numberField({
        label: this.t("horizon"),
        value: this.horizon,
        min: 1,
        max: 60,
        onInput: (n) => {
          this.horizon = Math.floor(n);
          this.saveOptions();
        },
      })}
        </div>
        <div class="cluster">${field("events")}${field("eventCost")}</div>
        <label class="row">
          <md-checkbox
            aria-label=${this.t("paidFirst")}
            .checked=${a.paidFirst}
            @change=${(e: Event) => set({ paidFirst: (e.target as HTMLInputElement).checked })}
          ></md-checkbox>
          ${this.t("paidFirst")}
        </label>
        <h3 class="detail-section-title">${this.t("birthdayCycle")}</h3>
        <details>
          <summary class="button button--tonal">
            ${a.characters.length ? this.t("byCharacter") + " (" + a.characters.length + ")" : this.t("interval") + " / " + this.t("byCharacter")}
          </summary>
          <div class="cluster">
            ${this.catalog?.birthdays.map(
          (person) => html`
            <button
              class="chip"
              type="button"
              aria-pressed=${String(a.characters.includes(person.id))}
              @click=${() => set({ characters: a.characters.includes(person.id) ? a.characters.filter((id) => id !== person.id) : [...a.characters, person.id] })}
            >
              ${a.characters.includes(person.id) ? icon("check") : nothing}
              <span class="chip__label">${person.name}</span>
            </button>
          `,
        )}
          </div>
        </details>
        <div class="cluster">${!a.characters.length ? field("birthdayDays") : nothing}${field("birthdayCost")}</div>
        ${
        !this.habits.some((h) => h.kind === "event" && h.subject === "all") && a.events
          ? html`
              <a
                class="button button--tonal budget-submit"
                href=${this.viewHref("plan")}
                @click=${(e: MouseEvent) => this.openView("plan", e)}
              >
                ${icon("add")}
                <span>${this.t("addEvents")}</span>
              </a>
            `
          : nothing
      }
      </section>
    `;
  }
  private comparePlans() {
    const month = this.month;
    const variants = [
      { name: this.t("activePlan"), habits: this.habits, assumptions: this.assumptions },
      ...this.copies,
    ];
    return html`
      <section class="surface stack budget-compare">
        <h2 class="detail-section-title">${this.t("comparePlans")}</h2>
        <div class="cluster">
          <md-outlined-text-field
            label=${this.t("planName")}
            .value=${live(this.copyName)}
            @input=${(e: Event) => {
        this.copyName = (e.target as HTMLInputElement).value;
        this.requestUpdate();
      }}
          ></md-outlined-text-field>
          <button
            class="button button--tonal"
            ?disabled=${!this.copyName.trim()}
            @click=${() => {
        this.copies.push(structuredClone({ ...variants[0], name: this.copyName.trim() }));
        this.copyName = "";
        this.saveOptions();
      }}
          >
            ${this.t("copy")}
          </button>
        </div>
        <div class="table-scroll" tabindex="0">
          <table class="data-table data-table--numeric">
            <thead>
              <tr>
                ${["plans", "currency", "monthly", "dailyMean", "weeklyMean", "standardMonth"].map(
        (k) => html`
          <th>${this.t(k)}</th>
        `,
      )}
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${variants.map((v, i) => {
        const plans = this.schedules(v.habits, v.assumptions);
        const entries = [
          ...spendingLedger(plans, month + "-01", monthEnd(month)),
          ...this.cash.filter((e) => e.date.startsWith(month)),
        ];
        const birthdayGoals = new Set(
          v.habits
            .filter((h) => {
              if (h.birthdayDaily) return false;
              if (!h.subject) return h.kind === "birthday" && !v.assumptions.characters.length;
              return this.catalog?.pools.some(
                (p) =>
                  p.id === h.subject &&
                  p.birthday &&
                  (!v.assumptions.characters.length ||
                    p.characters.some((id) => v.assumptions.characters.includes(id))),
              );
            })
            .map((h) => h.id),
        );
        const rates = dailyRates(
          month,
          plans,
          entries,
          v.assumptions,
          v.habits.some((h) => h.kind === "event" && h.subject === "all" && h.start <= monthEnd(month)),
          birthdayGoals,
        );
        const totals = groupSpending(entries, "month")[0]?.totals ?? [];
        const keys = [...new Set([...rates.keys(), ...totals.map((t) => t.currency)])];
        return (keys.length ? keys : ["gems"]).map((key, j) => {
          const total = totals.find((t) => t.currency === key),
            rate = rates.get(key) ?? 0;
          return html`
            <tr>
              <th>${v.name}</th>
              <td>${this.currency(key)}</td>
              <td>${this.num(total?.amount ?? 0, 2)}${total?.pendingEntries ? " + ?" : ""}</td>
              ${[1, 7, 30].map(
            (days) => html`
              <td>${!Number.isFinite(rate) ? "—" : this.num(rate * days, 2)}</td>
            `,
          )}
              <td>
                ${
            i && !j
              ? html`
                  <button
                    class="button button--text"
                    @click=${() => {
                      this.copies[i - 1] = { ...variants[0], name: this.t("activePlan") };
                      this.habits = v.habits;
                      this.assumptions = v.assumptions;
                      this.draft = newHabit("dailyDraw", month + "-01");
                      this.persist();
                      this.saveOptions();
                    }}
                  >
                    ${this.t("swap")}
                  </button>
                  <button
                    class="button button--text"
                    @click=${() =>
                      this.confirmRemoval(v.name, () => {
                        this.copies.splice(i - 1, 1);
                        this.saveOptions();
                      })}
                  >
                    ${this.t("remove")}
                  </button>
                `
              : nothing
          }
              </td>
            </tr>
          `;
        });
      })}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  private habitTitle(h: Habit) {
    if (h.goal && !this.currentGoal(h.goal)) {
      return h.name.trim() || this.t(h.kind);
    }
    if (h.kind === "event" && h.subject === "all") return this.t("allEvents");
    if (bandsPlan(h.kind) && h.offer) {
      const offer = this.catalog?.products.find((o) => o.id === h.offer);
      if (offer) return offer.title;
    }
    const subjects = h.kind === "event" ? this.catalog?.events : this.catalog?.pools;
    const title = (h.subject && subjects?.find((v) => v.id === h.subject)?.title) || h.name.trim() || this.t(h.kind);
    return h.birthdayDaily ? joinNatural([title, this.t("dailyDraw")], this.locale) : title;
  }
  /** Catalogue artwork for a plan: its event, banner or product, then the band's own logo. */
  private habitImage(h: Habit) {
    const current = !h.goal || this.currentGoal(h.goal);
    if (!current) return "";
    const offer = this.catalog?.products.find((o) => o.id === h.offer);
    const subject =
      h.kind === "event"
        ? this.catalog?.events.find((e) => e.id === h.subject)
        : this.catalog?.pools.find((p) => p.id === h.subject);
    return (
      subject?.image ||
      offer?.image ||
      (offer?.bandId ? `/assets/${this.server}/Assets/AddressableResources/Band/${offer.bandId}/band_logo.png` : "")
    );
  }
  private product(h: Habit, offer?: BudgetOffer): BudgetProduct {
    if (offer) return offer.product;
    if (h.offer === "auto") return { currency: "gems", unitsPerPurchase: 10, unitPrice: null };
    const currency =
      ["cash", "resource"].includes(h.currency) && h.unit.trim()
        ? `${h.currency}:${h.currency === "cash" ? h.unit.trim().toUpperCase() : h.unit.trim()}`
        : h.currency;
    return {
      currency,
      unitsPerPurchase: h.kind === "event" || h.kind === "birthday" ? 10 : 1,
      unitPrice: h.offer || h.price === "" ? null : Number(h.price),
    };
  }
  private eventProduct(poolIds: readonly string[], start: string, paidFirst: boolean) {
    const matches = this.catalog?.products.filter(
      (o) =>
        o.kind === "draw" &&
        o.poolId &&
        poolIds.includes(o.poolId) &&
        o.product.unitsPerPurchase === 10 &&
        ["gems", "paid"].includes(o.product.currency) &&
        (!o.product.availableFrom || o.product.availableFrom <= start) &&
        (!o.product.availableThrough || o.product.availableThrough >= start),
    );
    const paid = matches
      ?.filter((o) => o.product.currency === "paid" && o.product.unitPrice != null)
      .sort((a, b) => a.product.unitPrice! - b.product.unitPrice!);
    if (paidFirst && paid?.length) return paid[0];
    const normal = matches?.filter((o) => o.product.currency === "gems");
    return normal?.length === 1 ? normal[0] : undefined;
  }
  private schedules(habits = this.habits, assumptions = this.assumptions): Scheduled[] {
    const result: Scheduled[] = [];
    const selected = new Set(habits.filter((h) => h.kind === "event" && h.subject !== "all").map((h) => h.subject));
    for (const h of habits) {
      const singleOffer = this.catalog?.products.find((o) => o.id === h.offer);
      if (h.kind === "target" && h.goal && h.basis) {
        const cost = h.goal.result[`${h.basis}Cost`];
        const draws = h.goal.result[`${h.basis}Draws`];
        const current = singleOffer && this.currentGoal(h.goal);
        const product = current ? singleOffer.product : { currency: h.currency, unitPrice: null, unitsPerPurchase: 1 };
        const charges = h.goal.result[h.basis === "mean" ? "meanCharges" : "p95Charges"];
        if (current && charges?.length) {
          for (const [i, charge] of charges.entries()) {
            const offer = this.catalog?.products.find((o) => o.id === `gacha:${h.goal!.pool}:${charge.product}`);
            result.push({
              id: i ? h.id + "/" + i : h.id,
              start: shiftDay(h.start, charge.day ?? 0),
              title: this.habitTitle(h),
              product: offer?.product ?? product,
              offer,
              habit: h,
              kind: h.kind,
              quantity: charge.draws,
              forecast: { draws: charge.draws, cost: charge.cost },
            });
          }
          continue;
        }
        result.push({
          id: h.id,
          start: h.start,
          title: this.habitTitle(h),
          product,
          offer: singleOffer,
          habit: h,
          kind: h.kind,
          quantity: current ? (draws ?? 0) : 1,
          forecast: current && cost !== null && draws !== null ? { draws, cost } : undefined,
        });
        continue;
      }
      const add = (id: string, start: string, title: string, offer?: BudgetOffer) => {
        const product = this.product(h, offer);
        result.push({
          id,
          start,
          title,
          product,
          offer,
          habit: h,
          kind: h.kind,
          weekday: h.weekday,
          dailyThrough: h.birthdayDaily ? product.availableThrough : undefined,
          quantity: h.quantity * (bandsPlan(h.kind) ? product.unitsPerPurchase : 1),
        });
      };
      if (h.kind === "event" && h.subject === "all") {
        for (const event of this.catalog?.events ?? []) {
          if (event.start < h.start || selected.has(event.id)) continue;
          add(
            `${h.id}/${event.id}`,
            event.start,
            event.title,
            h.offer === "auto" ? this.eventProduct(event.poolIds, event.start, assumptions.paidFirst) : singleOffer,
          );
        }
      } else {
        const event = h.kind === "event" && this.catalog?.events.find((e) => e.id === h.subject);
        add(
          h.id,
          event ? event.start : h.start,
          this.habitTitle(h),
          event && h.offer === "auto"
            ? this.eventProduct(event.poolIds, event.start, assumptions.paidFirst)
            : singleOffer,
        );
      }
    }
    return [...result, ...this.reserves(habits, assumptions)];
  }
  private offers(h: Habit): BudgetOffer[] {
    const event = h.kind === "event" && this.catalog?.events.find((v) => v.id === h.subject);
    return (this.catalog?.products ?? []).filter((o) => {
      if (bandsPlan(h.kind)) return o.kind === (h.kind === "materials" ? "material" : "shard");
      if (o.kind !== "draw") return false;
      if (h.kind === "dailyDraw") return o.product.unitsPerPurchase === 1;
      if (h.kind === "birthday")
        return (
          o.poolId === h.subject &&
          (h.birthdayDaily
            ? o.product.unitsPerPurchase === 1 && o.product.limitPeriod === "day" && !!o.product.availableThrough
            : o.product.unitsPerPurchase === 10)
        );
      return !!event && !!o.poolId && event.poolIds.includes(o.poolId) && o.product.unitsPerPurchase === 10;
    });
  }
  private commit(event: Event) {
    event.preventDefault();
    const h = this.draft;
    if (this.choosing && !h.subject) {
      this.openPicker(h.kind === "event" ? "event" : "birthday");
      return;
    }
    const sameSubject = (p: Habit) =>
      p.kind === h.kind &&
      (h.kind === "event" || h.kind === "birthday") &&
      p.birthdayDaily === h.birthdayDaily &&
      (h.subject ? p.subject === h.subject : !p.subject && h.name.trim() === p.name.trim() && h.start === p.start);
    const existing = this.habits.find((p) => p.id === h.id) ?? this.habits.find(sameSubject);
    const item = { ...h, id: existing?.id ?? crypto.randomUUID() };
    const retained = this.habits.filter((p) => p.id === item.id || !sameSubject(p));
    this.habits = existing ? retained.map((p) => (p.id === item.id ? item : p)) : [...retained, item];
    if (bandsPlan(h.kind) && h.offer)
      for (const id of this.extraBands) {
        if (id !== h.offer && !this.habits.some((p) => p.offer === id && p.start === h.start))
          this.habits.push({ ...item, id: crypto.randomUUID(), offer: id, quantity: 1 });
      }
    this.extraBands.clear();
    this.draft = newHabit(h.kind, this.month + "-01");
    this.choosing = false;
    this.persist();
    void this.focusPlan(item.id);
  }
  private select(
    label: string,
    value: string,
    options: { value: string; label: string }[],
    change: (v: string) => void,
  ) {
    return html`
      <md-outlined-select
        label=${this.t(label)}
        .value=${live(value)}
        name=${label}
        @change=${(event: Event) => change((event.currentTarget as MdOutlinedSelect).value)}
      >
        ${options.map(
          (option) => html`
            <md-select-option value=${option.value} ?selected=${option.value === value}>
              <span slot="headline">${option.label}</span>
            </md-select-option>
          `,
        )}
      </md-outlined-select>
    `;
  }
  private weekday(n: number, width: "long" | "short" = "long") {
    return formatWeekday(this.locale, Date.UTC(2023, 0, 1 + n), width);
  }
  private monthName(month: string) {
    return formatCalendarMonth(this.locale, month);
  }
  private offerTitle(o: BudgetOffer) {
    const price = o.product.unitPrice === null ? this.t("pending") : this.num(o.product.unitPrice);
    return joinNatural([o.title, `${price} ${this.currency(o.product.currency)}`], this.locale);
  }
  private offerFacts(o: BudgetOffer) {
    const p = o.product;
    const facts = [
      o.rewardCount && labelled(this.t("contents"), `× ${o.rewardCount}`, this.locale),
      p.firstPrice != null && labelled(this.t("firstPrice"), this.num(p.firstPrice), this.locale),
      p.limit && labelled(this.t("limit"), `${this.t(p.limitPeriod || "total")} × ${p.limit}`, this.locale),
      o.vipRank && `TGW CARD Lv.${o.vipRank}`,
      o.playerRank && labelled(this.t("rank"), String(o.playerRank), this.locale),
      [p.availableFrom, p.availableThrough]
        .flatMap((day) => (day ? [formatCalendarDay(this.locale, day)] : []))
        .join(" – "),
    ];
    return html`
      <div class="stack stack--tight budget-offer">
        <a href=${`/${this.server}/${this.locale}/${o.sourceKind}/${o.sourceId}/`}>${o.title}</a>
        <span class="md-body-small">${joinNatural(facts.filter(Boolean), this.locale)}</span>
      </div>
    `;
  }
  private subjects(picker: Picker): Subject[] {
    const list =
      picker === "event"
        ? (this.catalog?.events ?? [])
        : (this.catalog?.pools ?? []).filter((p) => picker === "goal" || p.birthday);
    return [...list].sort((a, b) => b.start.localeCompare(a.start));
  }
  private subjectDates(s: Subject) {
    return [...new Set([s.start, s.end])]
      .flatMap((day) => (day ? [formatCalendarDay(this.locale, day)] : []))
      .join(" – ");
  }
  private openPicker(picker: Picker) {
    this.picker = picker;
    this.pickerQuery = "";
    this.pickerYear = "";
    this.pickerFiltersOpen = false;
    this.requestUpdate();
  }
  private closePicker() {
    const picker = this.picker;
    this.picker = undefined;
    this.requestUpdate();
    if (picker) void this.focusControl(`[data-subject-picker="${picker}"]`);
  }
  private chooseSubject(picker: Picker, id: string) {
    if (picker === "goal") {
      this.selectedPool = id;
    } else {
      const h = this.draft;
      const target = this.subjects(picker).find((s) => s.id === id);
      const next = {
        ...h,
        subject: id,
        start: target?.start || h.start,
        offer: picker === "event" ? "auto" : "",
        name: "",
        birthdayDaily: undefined,
      };
      if (picker === "birthday") {
        const regular = this.offers(next).filter((o) => o.product.currency === "gems");
        if (regular.length === 1) next.offer = regular[0]!.id;
      }
      this.extraBands.clear();
      this.draft = next;
      this.choosing = false;
    }
    this.closePicker();
  }
  /** The chosen event or banner as a row with its catalogue artwork; opens the visual chooser. */
  private subjectTrigger(picker: Picker, id: string, empty: string) {
    const subject = this.subjects(picker).find((s) => s.id === id);
    return html`
      <button
        type="button"
        class="detail-object budget-subject"
        data-subject-picker=${picker}
        aria-haspopup="dialog"
        @click=${() => this.openPicker(picker)}
      >
        <span class="detail-object__artwork tile--system">
          ${tileMedia({ kind: "system", title: subject?.title ?? empty, label: subject?.title ?? empty, image: subject?.image ?? "", fit: "cover" })}
        </span>
        <span class="tile__identity detail-object__copy">
          <strong class="tile__title">${subject?.title ?? empty}</strong>
          <small class="tile__subtitle"><span>${subject ? this.subjectDates(subject) : ""}</span></small>
        </span>
        ${icon("chevron_right")}
      </button>
    `;
  }
  private renderPicker() {
    const picker = this.picker;
    if (!picker) return nothing;
    const all = this.subjects(picker);
    const terms = normalizeSearchText(this.pickerQuery, this.locale).split(/\s+/u).filter(Boolean);
    const items = all.flatMap((s) => {
      if (this.pickerYear && !s.start.startsWith(this.pickerYear)) return [];
      const haystack = normalizeSearchText(`${s.title} ${s.start} #${s.id}`, this.locale);
      return terms.every((term) => haystack.includes(term))
        ? [
            {
              value: s.id,
              kind: "system",
              title: s.title,
              subtitle: this.subjectDates(s),
              label: s.title,
              image: s.image ?? "",
            },
          ]
        : [];
    });
    const years = [...new Set(all.map((s) => s.start.slice(0, 4)).filter(Boolean))].sort().reverse();
    const selected = picker === "goal" ? (this.goalPool() ?? "") : this.draft.subject;
    const title = this.t(picker === "event" ? "chooseEvent" : "choosePool");
    return selectionPane({
      id: `budget-${picker}-picker`,
      managed: true,
      title,
      closeLabel: clientText(this.locale, "common.actions.close"),
      close: () => this.closePicker(),
      searchLabel: clientText(this.locale, "common.actions.search"),
      filterLabel: clientText(this.locale, "common.actions.filter"),
      filtersOpen: this.pickerFiltersOpen,
      toggleFilters: () => {
        this.pickerFiltersOpen = !this.pickerFiltersOpen;
        this.requestUpdate();
      },
      query: this.pickerQuery,
      search: (value) => {
        this.pickerQuery = value;
        this.requestUpdate();
      },
      filterLayout: "facets",
      filterCount: this.pickerYear ? 1 : 0,
      filters: chooserFacet({
        label: this.t("year"),
        allLabel: clientText(this.locale, "common.states.all"),
        value: this.pickerYear,
        options: years.map((year) => ({ value: year, label: year })),
        change: (value) => {
          this.pickerYear = value;
          this.requestUpdate();
        },
      }),
      kind: "system",
      items,
      selected,
      select: (value) => this.chooseSubject(picker, value),
      countLabel: this.t("pickerCount").replace("{count}", this.num(items.length)),
      emptyLabel: this.t("noMatches"),
      preview: nothing,
    });
  }
  private scope(): Scope {
    const h = this.draft;
    if (h.kind === "event" && h.subject === "all") return "all";
    return h.subject || this.choosing ? "one" : "manual";
  }
  private setScope(scope: Scope) {
    const h = this.draft;
    const isEvent = h.kind === "event";
    this.choosing = scope === "one" && (!h.subject || h.subject === "all");
    if (scope === "all") this.updateDraft({ subject: "all", offer: "auto", name: "" });
    else if (scope === "manual") this.updateDraft({ subject: "", offer: "", name: "", birthdayDaily: undefined });
    else {
      if (h.subject === "all") this.updateDraft({ subject: "", offer: isEvent ? "auto" : "" });
      if (this.choosing) this.openPicker(isEvent ? "event" : "birthday");
    }
  }
  private setKind(kind: BudgetKind) {
    const h = this.draft;
    if (kind === h.kind) return;
    this.extraBands.clear();
    this.draft = { ...newHabit(kind, h.start), id: h.id };
    this.choosing = false;
    this.requestUpdate();
  }
  private editor() {
    const h = this.draft;
    const isEvent = h.kind === "event";
    const once = isEvent || h.kind === "birthday";
    const subjects = isEvent ? this.catalog?.events : this.catalog?.pools.filter((p) => p.birthday);
    const subject = subjects?.find((v) => v.id === h.subject);
    const offers = this.offers(h);
    const offer = offers.find((o) => o.id === h.offer);
    const cadence = cadenceOf(h.kind);
    const scope = this.scope();
    const birthdayOffer = h.kind === "birthday" && subject ? this.offers({ ...h, birthdayDaily: true })[0] : undefined;
    const price = h.offer
      ? offer
        ? this.offerTitle(offer)
        : this.t("linkedTen")
      : h.price === ""
        ? this.t("pending")
        : `${this.num(Number(h.price))} ${this.currency(this.product(h).currency)}`;
    const dateField = (label: string) =>
      pickerField(
        this.t(label),
        html`
          <input
            aria-label=${this.t(label)}
            name="start"
            type="date"
            required
            min="1000-01-01"
            max="9999-12-31"
            .value=${live(h.start)}
            ?readonly=${!!(isEvent && subject)}
            @change=${(e: Event) => this.updateDraft({ start: (e.target as HTMLInputElement).value })}
          />
        `,
      );
    return html`
      <section id="budget-editor" class="surface stack budget-settings">
        <h2 class="detail-section-title">${this.t(h.id ? "edit" : "add")}</h2>
        <form class="field-stack" @submit=${(e: Event) => this.commit(e)}>
          ${segmented({
            label: this.t("cadence"),
            value: cadence,
            options: cadences.map((value) => ({
              value,
              label: this.t(value === "event" ? "eventTarget" : value === "birthday" ? "birthdayShort" : value),
            })),
            onSelect: (value) =>
              this.setKind(
                value === "day"
                  ? h.kind === "materials"
                    ? "materials"
                    : "dailyDraw"
                  : value === "week"
                    ? "shards"
                    : value,
              ),
          })}
          ${
            cadence === "day"
              ? segmented({
                  label: this.t("dailyKind"),
                  value: h.kind,
                  options: (["dailyDraw", "materials"] as const).map((value) => ({ value, label: this.t(value) })),
                  onSelect: (value) => this.setKind(value),
                })
              : nothing
          }
          ${
            once
              ? segmented({
                  label: this.t(isEvent ? "scope" : "pool"),
                  value: scope,
                  options: [
                    ...(isEvent ? [{ value: "all" as const, label: this.t("allEvents") }] : []),
                    { value: "one" as const, label: this.t(isEvent ? "chooseOne" : "chooseOneBanner") },
                    { value: "manual" as const, label: this.t("manualDate") },
                  ],
                  onSelect: (value) => this.setScope(value),
                })
              : nothing
          }
          ${
            once && scope === "one"
              ? this.subjectTrigger(
                  isEvent ? "event" : "birthday",
                  h.subject,
                  this.t(isEvent ? "chooseEvent" : "choosePool"),
                )
              : nothing
          }
          ${
            birthdayOffer
              ? segmented({
                  label: this.t("product"),
                  value: h.birthdayDaily ? "daily" : "draws",
                  options: [
                    { value: "draws", label: this.t("drawCount") },
                    { value: "daily", label: this.t("dailyDraw") },
                  ],
                  onSelect: (mode) => {
                    const birthdayDaily = mode === "daily" ? true : undefined;
                    const offer = birthdayDaily
                      ? birthdayOffer
                      : this.offers({ ...h, birthdayDaily }).find((o) => o.product.currency === "gems");
                    this.updateDraft({ birthdayDaily, offer: offer?.id ?? "", quantity: birthdayDaily ? 1 : 10 });
                  },
                })
              : nothing
          }
          ${
            once && scope === "manual"
              ? html`
                  <md-outlined-text-field
                    label=${this.t("targetName")}
                    name="targetName"
                    required
                    maxlength="120"
                    .value=${live(h.name)}
                    @input=${(e: Event) => this.updateDraft({ name: (e.target as MdOutlinedTextField).value })}
                  ></md-outlined-text-field>
                  ${dateField("chargeDate")}
                `
              : nothing
          }
          ${
            h.kind === "shards"
              ? html`
                  <div
                    class="cluster budget-weekdays"
                    role="radiogroup"
                    aria-label=${this.t("weekday")}
                    @keydown=${rovingKeydown(weekdays, h.weekday, (weekday) => this.updateDraft({ weekday }))}
                  >
                    ${weekdays.map(
                (n) => html`
                  <button
                    type="button"
                    class="chip"
                    role="radio"
                    aria-checked=${String(h.weekday === n)}
                    aria-label=${this.weekday(n)}
                    tabindex=${h.weekday === n ? "0" : "-1"}
                    @click=${() => this.updateDraft({ weekday: n })}
                  >
                    <span class="chip__label">${this.weekday(n, "short")}</span>
                  </button>
                `,
              )}
                  </div>
                `
              : nothing
          }
          ${
            !isEvent && !offer?.bandId && !h.birthdayDaily
              ? html`
                  <md-outlined-text-field
                    label=${this.t(bandsPlan(h.kind) ? "bands" : "drawCount")}
                    name="quantity"
                    type="number"
                    required
                    min="1"
                    max=${Number.MAX_SAFE_INTEGER}
                    step="1"
                    .value=${live(String(h.quantity || ""))}
                    @input=${(e: Event) => this.updateDraft({ quantity: Number((e.target as MdOutlinedTextField).value) })}
                  ></md-outlined-text-field>
                `
              : nothing
          }
          ${this.select(
            "product",
            h.offer,
            [
              ...(h.birthdayDaily ? [] : [{ value: "", label: this.t("manualPrice") }]),
              ...(isEvent && h.subject ? [{ value: "auto", label: this.t("linkedTen") }] : []),
              ...offers.map((o) => ({ value: o.id, label: this.offerTitle(o) })),
            ],
            (v) => {
              const chosen = offers.find((o) => o.id === v);
              this.extraBands.clear();
              this.updateDraft({ offer: v, quantity: chosen?.bandId ? 1 : h.quantity });
            },
          )}
          ${offer ? this.offerFacts(offer) : nothing}
          ${
            offer?.bandId && bandsPlan(h.kind) && !h.id
              ? (() => {
                  const others = offers.filter(
                    (o) =>
                      o.id !== offer.id &&
                      o.product.currency === offer.product.currency &&
                      o.sourceKind === offer.sourceKind,
                  );
                  const toggle = (id: string) => {
                    if (!this.extraBands.delete(id)) this.extraBands.add(id);
                    this.requestUpdate();
                  };
                  return others.length
                    ? accordion({
                        id: "budget-bands",
                        label: this.t("moreBands"),
                        metadata: this.extraBands.size ? this.num(this.extraBands.size) : nothing,
                        expanded: this.bandsOpen,
                        headingLevel: 3,
                        onExpandedChange: (open) => {
                          this.bandsOpen = open;
                          this.requestUpdate();
                        },
                        content: html`
                          <div class="chip-set budget-bands" role="group" aria-label=${this.t("moreBands")}>
                            ${others.map(
                  (o) => html`
                    <button
                      type="button"
                      class="chip chip--filter"
                      aria-pressed=${this.extraBands.has(o.id) ? "true" : "false"}
                      @click=${() => toggle(o.id)}
                    >
                      ${this.extraBands.has(o.id) ? icon("check") : nothing}
                      <span>${this.offerTitle(o)}</span>
                    </button>
                  `,
                )}
                          </div>
                        `,
                      })
                    : nothing;
                })()
              : nothing
          }
          ${accordion({
            id: "budget-advanced",
            label: this.t("advanced"),
            metadata: price,
            expanded: this.advancedOpen,
            headingLevel: 3,
            onExpandedChange: (open) => {
              this.advancedOpen = open;
              this.requestUpdate();
            },
            content: html`
              <div class="field-stack">
                ${once && scope === "manual" ? nothing : dateField(once && h.subject !== "all" ? "chargeDate" : "start")}
                ${
                  !h.offer
                    ? html`
                        ${this.select(
                    "currency",
                    h.currency,
                    ["paid", "gems", "cash", "resource"].map((k) => ({ value: k, label: this.t(k) })),
                    (v) => this.updateDraft({ currency: v, unit: "" }),
                  )}
                        ${
                    h.currency === "cash" || h.currency === "resource"
                      ? html`
                          <md-outlined-text-field
                            label=${this.t(h.currency === "cash" ? "cashCode" : "resourceName")}
                            name="unit"
                            ?required=${h.currency === "cash" || h.price !== ""}
                            pattern=${h.currency === "cash" ? "[a-zA-Z]{3}" : nothing}
                            maxlength="60"
                            .value=${live(h.unit)}
                            @input=${(e: Event) => this.updateDraft({ unit: (e.target as MdOutlinedTextField).value })}
                          ></md-outlined-text-field>
                        `
                      : nothing
                  }
                        <md-outlined-text-field
                          label=${this.t(once ? "tenPrice" : "unitPrice")}
                          name="price"
                          type="number"
                          min="0"
                          step="any"
                          placeholder=${this.t("pending")}
                          .value=${live(h.price)}
                          @input=${(e: Event) => this.updateDraft({ price: (e.target as MdOutlinedTextField).value })}
                        ></md-outlined-text-field>
                      `
                    : nothing
                }
              </div>
            `,
          })}
          <button class="button button--filled budget-submit" type="submit">${this.t(h.id ? "save" : "add")}</button>
          ${
            h.id
              ? html`
                  <button
                    class="button"
                    type="button"
                    @click=${() => {
                this.extraBands.clear();
                this.draft = newHabit(h.kind, this.month + "-01");
                this.choosing = false;
                this.requestUpdate();
                void this.focusPlan(h.id);
              }}
                  >
                    ${this.t("cancel")}
                  </button>
                `
              : nothing
          }
        </form>
      </section>
    `;
  }
  private rule(h: Habit) {
    if (h.birthdayDaily) return this.t("day");
    return h.kind === "shards"
      ? joinNatural([this.t("week"), this.weekday(h.weekday)], this.locale)
      : this.t(h.kind === "event" || h.kind === "birthday" || h.kind === "target" ? "once" : "day");
  }
  private goalCosts(goal: BudgetGoal, currency: string) {
    return html`
      <dl class="spec-list spec-list--split spec-list--numeric">
        ${(["mean", "p95"] as const).map((basis) => {
          const amount = goal.result[`${basis}Cost`];
          const charges = goal.result[basis === "mean" ? "meanCharges" : "p95Charges"];
          const split = charges?.length
            ? [
                ...Map.groupBy(
                  charges,
                  (c) =>
                    this.catalog?.products.find((o) => o.id === `gacha:${goal.pool}:${c.product}`)?.product.currency ??
                    currency,
                ),
              ]
                .map(
                  ([key, rows]) =>
                    this.num(
                      rows.reduce((n, c) => n + c.cost, 0),
                      2,
                    ) +
                    " " +
                    this.currency(key),
                )
                .join(" + ")
            : undefined;
          return html`
            <div>
              <dt>${this.t(basis)}</dt>
              <dd>
                ${
                  amount === null
                    ? this.t("goalUnreached")
                    : (split ??
                      `${amount.toLocaleString(this.locale, { maximumFractionDigits: 2 })} ${this.currency(currency)}`)
                }
              </dd>
            </div>
          `;
        })}
      </dl>
    `;
  }
  private goalTargets(goal: BudgetGoal) {
    const names =
      this.currentGoal(goal) && this.catalog
        ? this.catalog.pools.find((pool) => pool.id === goal.pool)?.targetNames
        : undefined;
    const custom=goal.settings?.rewards?.length||Object.keys(goal.settings?.manualExchange??{}).length;
    const context=[custom?this.t("customScenario"):"",goal.settings?.points?this.t("initialPoints")+" "+goal.settings.points:"",!this.currentGoal(goal)?this.t("reviewGoal"):""].filter(Boolean);
    return [context.length?html`<strong>${joinNatural(context,this.locale)}</strong>`:nothing,...goal.targets
      .filter((t) => t.wanted > 0)
      .map((t) => {
        const [kind, id] = t.key.split(":");
        const label = clientText(this.locale, kind === "member" ? "navigation.memberCards" : "navigation.supportCards");
        return html`
          <div class="md-body-small">
            ${joinNatural(
              [
                label,
                `${names?.[t.key] || `#${id}`} × ${t.wanted}`,
                labelled(this.t("goalOwned"), String(t.owned), this.locale),
              ],
              this.locale,
            )}
          </div>
        `;
      })];
  }
  private goalProduct(goal: BudgetGoal) {
    const offer =
      this.currentGoal(goal) && this.catalog
        ? this.catalog.products.find((o) => o.id === `gacha:${goal.pool}:${goal.product}`)
        : undefined;
    if (!offer) return `${this.t("product")} #${goal.product}`;
    const { unitsPerPurchase, unitPrice, currency } = offer.product;
    return joinNatural(
      [
        `${this.num(unitsPerPurchase)} ${this.t("draws")}`,
        unitPrice === null ? this.t("pending") : `${this.num(unitPrice)} ${this.currency(currency)}`,
      ],
      this.locale,
    );
  }
  private importGoal() {
    if (!this.incoming || !this.catalog) return nothing;
    const { goal, plan } = this.incoming;
    const sameRelease = this.currentGoal(goal);
    const pool = sameRelease ? this.catalog.pools.find((p) => p.id === goal.pool) : undefined;
    const offer = sameRelease
      ? this.catalog.products.find((p) => p.id === `gacha:${goal.pool}:${goal.product}`)
      : undefined;
    const candidates = this.habits.filter(
      (h) =>
        (h.kind === "target" && h.subject === goal.pool) ||
        (h.kind === "birthday" && !h.birthdayDaily && (!h.subject || h.subject === goal.pool)),
    );
    const replacement = candidates.find((h) => h.id === this.replaceId);
    const date = replacement?.start ?? offer?.product.availableFrom ?? pool?.start;
    const valid =
      !!offer && !!date && (!this.replaceId || !!replacement) && (!plan || !this.replaceId || plan === replacement?.id);
    return html`
      <section class="surface stack" data-goal-import>
        <h2 class="detail-section-title">${labelled(this.t("target"), pool?.title ?? goal.pool, this.locale)}</h2>
        ${
          pool?.image
            ? html`
                <span class="tile--system budget-goal-art">
                  ${tileMedia({ kind: "system", title: pool.title, label: pool.title, image: pool.image })}
                </span>
              `
            : nothing
        }
        ${this.goalTargets(goal)}
        <div>
          ${joinNatural([this.goalProduct(goal), this.t(goal.redeem ? "goalRedeem" : "goalDraw")], this.locale)}
        </div>
        ${offer ? this.goalCosts(goal, offer.product.currency) : nothing}
        ${this.select(
          "goalReplace",
          this.replaceId,
          [
            { value: "", label: this.t("goalNew") },
            ...candidates.map((h) => ({
              value: h.id,
              label: joinNatural([formatCalendarDay(this.locale, h.start), this.habitTitle(h)], this.locale),
            })),
          ].filter((o) => !plan || !o.value || o.value === plan),
          (v) => {
            this.replaceId = v;
            this.requestUpdate();
          },
        )}
        ${segmented({
          label: this.t("goalBasis"),
          value: this.goalBasis,
          options: (["mean", "p95"] as const).map((b) => ({
            value: b,
            label: this.t(b),
            disabled: goal.result[`${b}Cost`] === null,
          })),
          onSelect: (v) => {
            this.goalBasis = v;
            this.requestUpdate();
          },
        })}
        <div>
          ${valid ? labelled(this.t("chargeDate"), formatCalendarDay(this.locale, date!), this.locale) : this.t("goalMismatch")}
        </div>
        <button
          type="button"
          class="button button--filled"
          data-goal-apply
          ?disabled=${!valid}
          @click=${() => {
            if (!offer || !date || !valid) return;
            const item: Habit = {
              ...newHabit("target", date),
              id: replacement?.id ?? crypto.randomUUID(),
              subject: goal.pool,
              name: pool?.title ?? "",
              offer: offer.id,
              currency: offer.product.currency,
              goal,
              basis: this.goalBasis,
            };
            this.habits = replacement
              ? this.habits.map((h) => (h.id === replacement.id ? item : h))
              : [...this.habits, item];
            this.replaceId = item.id;
            this.setMonth(date.slice(0, 7));
            if (this.persist()) {
              this.incoming = undefined;
              this.replaceId = "";
              if (!this.draft.id) this.draft = newHabit(this.draft.kind, this.month + "-01");
              consumeGoal(this.month);
              void this.focusPlan(item.id);
            }
          }}
        >
          ${this.t("save")}
        </button>
      </section>
    `;
  }
  private goalPool() {
    const pools = this.subjects("goal");
    const today = budgetGameDay(this.server, Date.now());
    return this.selectedPool || pools.find((p) => p.start <= today && (!p.end || p.end >= today))?.id || pools[0]?.id;
  }
  private goalLink(poolId: string, planId = "") {
    return `/${this.server}/${this.locale}/gacha/${encodeURIComponent(poolId)}/${planId ? "?budgetPlan=" + encodeURIComponent(planId) : ""}#budget-forecast`;
  }
  /** Mean and P95 targets live on the banner's forecast; opponent timing stays in the team builder. */
  private goalGuide() {
    const pool = this.goalPool();
    if (!pool) return nothing;
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("target")}</h2>
        ${this.subjectTrigger("goal", pool, this.t("choosePool"))}
        <div class="cluster">
          <a class="button button--tonal" href=${this.goalLink(pool)}>${this.t("goalEdit")}</a>
          <a class="button button--text" href=${`/${this.server}/${this.locale}/gacha/${encodeURIComponent(pool)}/`}>
            ${this.t("openPool")}
          </a>
          <a class="button button--text" href=${`/${this.locale}/team-builder/?server=${this.server}&mode=manual`}>
            ${clientText(this.locale, "tools.teamBuilder.opponent.title")}
          </a>
        </div>
      </section>
    `;
  }
  private planList(entries: BudgetEntry[]) {
    const share = (h: Habit) => {
      const same = entries.filter((e) => e.currency === h.currency);
      const own = same.filter((e) => e.planId === h.id || e.planId.startsWith(h.id + "/"));
      const cost = own.length && own.every((e) => e.amount !== null) ? own.reduce((n, e) => n + e.amount!, 0) : null;
      const total = same.reduce((sum, e) => sum + (e.amount ?? 0), 0);
      return cost != null && total > 0
        ? html`
            <div>
              ${labelled(
                this.t("goalShare"),
                (cost / total).toLocaleString(this.locale, { style: "percent", maximumFractionDigits: 1 }),
                this.locale,
              )}
            </div>
          `
        : nothing;
    };
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("plans")}</h2>
        ${
          this.habits.length === 0
            ? html`
                <span>${this.t("emptyPlans")}</span>
              `
            : html`
                <ul class="detail-object-list">
                  ${this.habits.map((h) => {
                    const title = this.habitTitle(h);
                    return html`
                      <li class="budget-plan">
                        <div class="detail-object">
                          <span class=${`detail-object__artwork tile--${bandsPlan(h.kind) ? "item" : "system"}`}>
                            ${tileMedia({
                        kind: bandsPlan(h.kind) ? "item" : "system",
                        title,
                        label: title,
                        image: this.habitImage(h),
                        fit: bandsPlan(h.kind) ? "contain" : "cover",
                        placeholder:
                          h.kind === "target"
                            ? icon("star", 24)
                            : bandsPlan(h.kind)
                              ? icon("redeem", 24)
                              : icon("casino", 24),
                      })}
                          </span>
                          <span class="tile__identity detail-object__copy">
                            <strong class="tile__title">${title}</strong>
                            <small class="tile__subtitle">
                              <span>
                                ${
                        h.goal && h.basis
                          ? joinNatural(
                              [formatCalendarDay(this.locale, h.start), this.t(h.basis), this.goalProduct(h.goal)],
                              this.locale,
                            )
                          : joinNatural(
                              [
                                this.rule(h),
                                formatCalendarDay(this.locale, h.start),
                                `${h.quantity} ${this.t(bandsPlan(h.kind) ? "portions" : "draws")}`,
                              ],
                              this.locale,
                            )
                      }
                              </span>
                            </small>
                          </span>
                        </div>
                        ${
                    h.goal && h.basis
                      ? html`
                          ${this.goalTargets(h.goal)} ${this.goalCosts(h.goal, h.currency)}${share(h)}
                          ${segmented({
                      label: this.t("goalBasis"),
                      value: h.basis,
                      options: (["mean", "p95"] as const).map((b) => ({
                        value: b,
                        label: this.t(b),
                        disabled: h.goal!.result[`${b}Cost`] === null,
                      })),
                      onSelect: (v) => {
                        this.habits = this.habits.map((p) => (p.id === h.id ? { ...p, basis: v } : p));
                        this.persist();
                      },
                    })}
                        `
                      : nothing
                  }
                        <div class="cluster">
                          ${
                      h.kind === "birthday" && (h.subject || this.goalPool())
                        ? html`
                            <a
                              class="button button--text"
                              data-goal-replace
                              href=${this.goalLink(h.subject || this.goalPool()!, h.id)}
                            >
                              ${this.t("goalReplaceHere")}
                            </a>
                          `
                        : nothing
                    }
                          <button
                            class="button button--text"
                            data-edit-plan=${h.id}
                            @click=${() => {
                        if (h.goal && h.basis) {
                          if (
                            !openGoal(`/${this.server}/${this.locale}/gacha/${h.subject}/`, {
                              goal: h.goal,
                              plan: h.id,
                              basis: h.basis,
                            })
                          )
                            snackbar(this.t("storageError"), { error: true });
                          return;
                        }
                        this.extraBands.clear();
                        this.draft = { ...h };
                        this.choosing = false;
                        this.requestUpdate();
                        void this.focusEditor();
                      }}
                          >
                            ${this.t(h.goal ? "goalEdit" : "edit")}
                          </button>
                          <button
                            class="button button--text"
                            @click=${() =>
                        this.confirmRemoval(title, () => {
                          const index = this.habits.indexOf(h);
                          this.habits = this.habits.filter((x) => x.id !== h.id);
                          if (this.draft.id === h.id) {
                            this.extraBands.clear();
                            this.draft = newHabit(h.kind, this.month + "-01");
                          }
                          this.persist();
                          const next = this.habits[Math.min(index, this.habits.length - 1)];
                          if (next) void this.focusPlan(next.id);
                          else void this.focusEditor();
                        })}
                          >
                            ${this.t("remove")}
                          </button>
                        </div>
                      </li>
                    `;
                  })}
                </ul>
              `
        }
      </section>
    `;
  }
  private amount(t: BudgetTotal, entries: readonly BudgetEntry[]) {
    return this.num(t.amount, entries.some((e) => e.kind === "target" && e.currency === t.currency) ? 2 : 8);
  }
  private totals(group: BudgetGroup, across?: ReadonlyMap<string, number>) {
    return group.totals.map((t) => {
      const hasAmount = !t.pendingEntries || group.entries.some((e) => e.currency === t.currency && e.amount !== null);
      const total = across?.get(t.currency);
      return html`
        <div class="budget-total">
          <span>${this.currency(t.currency)}</span>
          ${
            hasAmount
              ? html`
                  <strong>${this.amount(t, group.entries)}</strong>
                `
              : nothing
          }
          ${
            total
              ? html`
                  <span class="md-body-small">
                    ${labelled(
                      this.t("share"),
                      (t.amount / total).toLocaleString(this.locale, {
                        style: "percent",
                        maximumFractionDigits: 1,
                      }),
                      this.locale,
                    )}
                  </span>
                `
              : nothing
          }
          ${
            t.pendingEntries
              ? html`
                  <span class="md-body-small">${this.t("pending")} × ${t.pendingEntries}</span>
                `
              : nothing
          }
        </div>
      `;
    });
  }
  /** Paid Stars, free-eligible Stars, then cash by code and other resources. */
  private ordered(group: BudgetGroup): BudgetGroup {
    const rank = (currency: string) =>
      currency === "paid" ? 0 : currency === "gems" ? 1 : currency.startsWith("cash:") ? 2 : 3;
    return { ...group, totals: [...group.totals].sort((a, b) => rank(a.currency) - rank(b.currency)) };
  }
  private breakdown(entries: readonly BudgetEntry[]) {
    const complete = groupSpending(entries, "month")[0]?.totals.filter((t) => !t.pendingEntries) ?? [];
    const across = new Map(complete.map((t) => [t.currency, t.amount]));
    return html`
      <ul class="budget-breakdown">
        ${([...kinds, "target", "pack"] as BudgetKind[]).map((kind) => {
          const own = entries.filter((e) => e.kind === kind);
          if (!own.length) return nothing;
          return html`
            <li>
              <div class="budget-entry-head">
                <strong>${this.t(kind)}</strong>
                <span class="md-body-small">
                  ${
                    own.some((e) => e.estimated)
                      ? this.t("estimate")
                      : this.num(
                          own.reduce((sum, e) => sum + e.quantity, 0),
                          2,
                        ) +
                        " " +
                        this.t(bandsPlan(kind) || kind === "pack" ? "portions" : "draws")
                  }
                </span>
              </div>
              ${this.totals(this.ordered(groupSpending(own, "month")[0]!), across)}
            </li>
          `;
        })}
      </ul>
    `;
  }
  private groupView(group: BudgetGroup, byId: Map<string, Scheduled>) {
    const open = this.expanded === group.period;
    return accordion({
      id: `budget-period-${group.period}`,
      label: this.period === "month" ? this.monthName(group.period) : formatCalendarDay(this.locale, group.period),
      expanded: open,
      headingLevel: 3,
      supportingText: this.totals(this.ordered(group)),
      onExpandedChange: (v) => {
        this.expanded = v ? group.period : "";
        this.requestUpdate();
      },
      content: open
        ? html`
            <div class="stack">
              ${
                this.period === "month"
                  ? nothing
                  : html`
                      <strong>${this.t("breakdown")}</strong>
                      ${this.breakdown(group.entries)}
                    `
              }
              <strong>${this.t("batch")}</strong>
              <ol class="budget-entries">
                ${group.entries.map((e) => {
                  const s = byId.get(e.planId)!;
                  const amount =
                    e.amount === null
                      ? this.t(e.state === "unknown" ? "pending" : e.state)
                      : this.num(e.amount, e.kind === "target" ? 2 : 8);
                  if (e.kind === "pack" || e.estimated)
                    return html`
                      <li>
                        ${joinNatural(
                          [
                            formatCalendarDay(this.locale, e.date),
                            s?.title ?? this.t("pack"),
                            `${amount} ${this.currency(e.currency)}`,
                            ...(e.estimated ? [this.t("estimate")] : []),
                          ],
                          this.locale,
                        )}
                      </li>
                    `;
                  const source = s.offer;
                  return html`
                    <li>
                      <div class="budget-entry-head">
                        <strong>${s.title}</strong>
                        <span>${amount} ${this.currency(e.currency)}</span>
                      </div>
                      <div class="md-body-small">
                        ${joinNatural(
                        [
                          formatCalendarDay(this.locale, e.date),
                          this.rule(s.habit),
                          this.t(e.kind),
                          s.habit.basis && e.kind === "target" ? this.t(s.habit.basis) : "",
                        ],
                        this.locale,
                      )}
                      </div>
                      <div>
                        ${joinNatural(
                        [
                          `${this.num(e.quantity, 2)} ${this.t(bandsPlan(e.kind) ? "items" : "draws")}`,
                          `${this.num(e.purchases, 2)} ${this.t("purchases")} × ${e.unitPrice === null ? this.t("pending") : this.num(e.unitPrice)}`,
                        ],
                        this.locale,
                      )}
                      </div>
                      ${
                        source
                          ? html`
                              <a href=${`/${this.server}/${this.locale}/${source.sourceKind}/${source.sourceId}/`}>
                                ${source.title}
                              </a>
                            `
                          : nothing
                      }
                    </li>
                  `;
                })}
              </ol>
            </div>
          `
        : nothing,
    });
  }
  /** Bills already fixed by saved plans and catalogue dates in the months after the shown one. */
  private upcoming(plans: readonly Scheduled[]) {
    const cursor = new Date(this.month + "-01T00:00:00Z");
    const months: { month: string; group: BudgetGroup }[] = [];
    for (let i = 0; i < this.horizon; i++) {
      cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
      const from = cursor.toISOString().slice(0, 10);
      const end = new Date(cursor);
      end.setUTCMonth(end.getUTCMonth() + 1, 0);
      const month = from.slice(0, 7);
      const entries = [
        ...spendingLedger(plans, from, end.toISOString().slice(0, 10)),
        ...this.cash.filter((e) => e.date.startsWith(month)),
      ];
      if (entries.length) months.push({ month, group: this.ordered(groupSpending(entries, "month")[0]!) });
    }
    if (!months.length) return nothing;
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("upcoming")}</h2>
        <ul class="detail-object-list">
          ${months.map(
            ({ month, group }) => html`
              <li>
                <a
                  class="detail-object budget-month"
                  href=${`?month=${month}`}
                  @click=${(event: MouseEvent) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                this.setMonth(month, true);
              }}
                >
                  <span class="tile__identity detail-object__copy">
                    <strong class="tile__title">${this.monthName(month)}</strong>
                    <small class="tile__subtitle">
                      <span>
                        ${joinNatural(
                    group.totals.map((t) =>
                      labelled(
                        this.currency(t.currency),
                        [
                          !t.pendingEntries || group.entries.some((e) => e.currency === t.currency && e.amount !== null)
                            ? this.amount(t, group.entries)
                            : "",
                          t.pendingEntries ? `${this.t("pending")} × ${t.pendingEntries}` : "",
                        ]
                          .filter(Boolean)
                          .join(" "),
                        this.locale,
                      ),
                    ),
                    this.locale,
                  )}
                      </span>
                    </small>
                  </span>
                  ${icon("chevron_right")}
                </a>
              </li>
            `,
          )}
        </ul>
      </section>
    `;
  }
  private setMonth(month: string, push = false) {
    if (!parseCalendarDate(month + "-01")) return;
    if (
      !this.draft.id &&
      (!this.draft.subject || this.draft.subject === "all") &&
      this.draft.start === this.month + "-01"
    ) {
      this.draft = { ...this.draft, start: month + "-01" };
    }
    this.month = month;
    const url = new URL(location.href);
    url.searchParams.set("month", month);
    if (push) history.pushState(history.state, "", url);
    else history.replaceState(history.state, "", url);
    this.expanded = "";
    this.requestUpdate();
    if (push) this.scrollIntoView({ block: "start" });
  }
  private header() {
    const labels: Record<View, string> = {
      overview: this.t("overview"),
      plan: this.t("views.plan"),
      income: this.t("views.income"),
      packs: this.t("views.packs"),
    };
    return html`
      <div class="budget-header">
        ${scrollableTabBar(
          this.locale,
          html`
            <nav class="tabs tabs--pills budget-views" aria-label=${this.t("views.label")}>
              ${views.map(
              (view) => html`
                <a
                  class="tab"
                  href=${this.viewHref(view)}
                  aria-current=${view === this.view ? "page" : nothing}
                  data-budget-view=${view}
                  @click=${(event: MouseEvent) => this.openView(view, event)}
                >
                  ${viewIcons[view]()}
                  <span>${labels[view]}</span>
                </a>
              `,
            )}
            </nav>
          `,
        )}
        <div class="cluster budget-scope">
          ${segmented({
            label: this.t("income.server"),
            value: this.server as "jp" | "intl",
            grow: false,
            options: (["jp", "intl"] as const).map((server) => ({ value: server, label: this.t(`income.${server}`) })),
            onSelect: (server) => {
              if (server === this.server) return;
              const view = this.view === "plan" ? "" : `&view=${this.view}`;
              location.assign(`/${server}/${this.locale}/spending-budget/?month=${this.month}${view}`);
            },
          })}
          ${pickerField(
            this.t("monthOf"),
            html`
              <input
                aria-label=${this.t("monthOf")}
                type="month"
                name="month"
                required
                .value=${live(this.month)}
                @change=${(e: Event) => this.setMonth((e.target as HTMLInputElement).value)}
              />
            `,
          )}
        </div>
      </div>
    `;
  }
  private planView(plans: Scheduled[], entries: BudgetEntry[]) {
    const groups = groupSpending(entries, this.period);
    const byId = new Map(plans.map((p) => [p.id, p]));
    const month = entries.length ? this.ordered(groupSpending(entries, "month")[0]!) : undefined;
    return html`
      <div class="budget-layout">
        <section class="surface stack budget-outcome">
          <h2 class="detail-section-title">${this.t("monthly")}</h2>
          ${
            this.habits.some((h) => h.kind === "event" && h.subject === "all") && !this.assumptions.events
              ? html`
                  <a href=${this.viewHref("overview")} @click=${(e: MouseEvent) => this.openView("overview", e)}>
                    ${this.t("knownOnly")}
                  </a>
                `
              : nothing
          }
          ${
            month
              ? html`
                  <div class="budget-summary" aria-live="polite">${this.totals(month)}</div>
                `
              : html`
                  <span>${this.t("emptyLedger")}</span>
                `
          }
          ${
            month
              ? html`
                  <strong>${this.t("breakdown")}</strong>
                  ${this.breakdown(entries)}
                `
              : nothing
          }
          <div class="cluster">
            <a
              class="button button--tonal"
              href=${this.viewHref("income")}
              @click=${(event: MouseEvent) => this.openView("income", event)}
            >
              ${this.t("balance.title")}
            </a>
            <a
              class="button button--text"
              href=${this.viewHref("packs")}
              @click=${(event: MouseEvent) => this.openView("packs", event)}
            >
              ${this.t("funding.title")}
            </a>
            <a
              class="button button--text"
              href=${this.viewHref("overview")}
              @click=${(event: MouseEvent) => this.openView("overview", event)}
            >
              ${icon("query_stats")}
              <span>${this.t("comparePlans")}</span>
            </a>
          </div>
        </section>
        <div class="stack budget-inputs">${this.importGoal()} ${this.editor()} ${this.planList(entries)}</div>
        <section class="surface stack budget-ledger">
          <h2 class="detail-section-title">${this.t("ledger")}</h2>
          ${segmented({
            label: this.t("groupBy"),
            value: this.period,
            options: periods.map((value) => ({ value, label: this.t(value) })),
            onSelect: (value) => {
              this.period = value;
              this.expanded = "";
              this.requestUpdate();
            },
          })}
          ${groups.map((g) => this.groupView(g, byId))}
        </section>
        <div class="stack budget-ahead">${this.upcoming(plans)} ${this.goalGuide()}</div>
      </div>
    `;
  }
  private incomeView() {
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("views.income")}</h2>
        <div class="cluster">
          <a
            class="button button--tonal"
            href=${`/${this.server}/${this.locale}/calendar/?date=${this.month}-01&kinds=login,pass,event`}
          >
            ${icon("calendar_month")}
            <span>${this.t("calendar")}</span>
          </a>
          <a
            class="button button--text"
            href=${this.viewHref("plan")}
            @click=${(event: MouseEvent) => this.openView("plan", event)}
          >
            ${this.t("monthly")}
          </a>
        </div>
      </section>
    `;
  }
  private packsView() {
    return html`
      <section class="surface stack">
        <div class="cluster">
          <a class="button button--filled" href=${`/${this.server}/${this.locale}/shop/?compare=1`}>
            ${icon("bar_chart")}
            <span>${this.t("compareTitle")}</span>
          </a>
        </div>
      </section>
    `;
  }
  render() {
    if (!this.month) return nothing;
    const from = this.month + "-01";
    const end = new Date(from + "T00:00:00Z");
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const plans = this.schedules();

    const recruitment = plans.flatMap((plan): RecruitmentBudget[] => {
      const window = plan.offer?.recruitment;
      const { goal, basis } = plan.habit;
      if (
        !goal ||
        !basis ||
        plan.id !== plan.habit.id ||
        !plan.forecast ||
        !window ||
        !["gems", "paid"].includes(plan.product.currency)
      )
        return [];
      const from = budgetGameDay(this.server, window.opens).slice(0, 7);
      const through = budgetGameDay(this.server, window.closes).slice(0, 7);
      return plan.start.startsWith(this.month) || (this.month >= from && this.month <= through)
        ? [
            {
              ...plan,
              basis,
              forecast: { cost: goal.result[`${basis}Cost`]!, draws: goal.result[`${basis}Draws`]! },
              parts: plans.filter((p) => p.habit.id === plan.habit.id),
              window,
              exchangeThrough: goal.exchangeThrough,
            },
          ]
        : [];
    });
    const entries = [
      ...spendingLedger(plans, from, end.toISOString().slice(0, 10)),
      ...this.cash.filter((e) => e.date.startsWith(this.month)),
    ].sort((a, b) => a.date.localeCompare(b.date));
    return html`
      ${this.header()}
      ${
        this.view === "overview"
          ? html`
              <div class="budget-overview">${this.comparePlans()}${this.assumptionsPanel()}</div>
            `
          : nothing
      }
      ${this.view === "plan" ? this.planView(plans, entries) : nothing}
      ${this.view === "income" ? this.incomeView() : nothing} ${this.view === "packs" ? this.packsView() : nothing}
      <budget-balance
        ?hidden=${this.view !== "income" && this.view !== "overview"}
        .overview=${this.view === "overview"}
        .horizon=${this.horizon}
        .cashEntries=${this.cash}
        @budget-recommend=${(event: CustomEvent<FundingNeed>) => {
          this.need = event.detail;
          this.openView("packs");
        }}
        .server=${this.server}
        .locale=${this.locale}
        .month=${this.month}
        .entries=${entries}
        .plans=${plans}
        .recruitment=${recruitment}
        .planNames=${new Map(
          plans.map((plan) => [
            plan.id,
            plan.offer && plan.offer.title !== plan.title
              ? joinNatural([plan.title, plan.offer.title], this.locale)
              : plan.title,
          ]),
        )}
        .grants=${this.fundingGrants}
        .incomeCatalog=${this.catalog?.income}
      ></budget-balance>
      <budget-funding
        id="budget-top-ups"
        ?hidden=${this.view !== "packs"}
        .confirmRemoval=${this.confirmRemoval}
        .server=${this.server}
        .locale=${this.locale}
        .month=${this.month}
        .need=${this.need}
        .offers=${this.catalog?.funding}
        @budget-grants=${(event: CustomEvent<{ grants: BudgetGrant[]; cash: BudgetEntry[] }>) => {
          this.fundingGrants = event.detail.grants;
          this.cash = event.detail.cash;
          this.requestUpdate();
        }}
      ></budget-funding>
      ${this.renderPicker()}
      ${
        this.removal
          ? html`
              <dialog class="dialog" aria-labelledby="budget-remove-title" ${modal(this.closeRemoval)}>
                <div class="dialog__surface">
                  <header class="dialog__header">
                    <h2 id="budget-remove-title">${labelled(this.t("remove"), this.removal.title, this.locale)}</h2>
                  </header>
                  <footer class="dialog__actions">
                    <button type="button" class="button button--text" autofocus @click=${this.closeRemoval}>
                      ${this.t("cancel")}
                    </button>
                    <button
                      type="button"
                      class="button button--danger"
                      @click=${() => {
                this.removal?.apply();
                this.closeRemoval();
              }}
                    >
                      ${this.t("remove")}
                    </button>
                  </footer>
                </div>
              </dialog>
            `
          : nothing
      }
    `;
  }
}
if (!customElements.get("spending-budget")) customElements.define("spending-budget", SpendingBudget);
