// L3 — GEB
// Input: The selected server's catalog and the player's locally saved spending plans.
// Output: Editable schedules, goal budgets, dated purchases, funding and daily balances.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Stores plans per release server in this browser.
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
import { readPageData, waitForPageData } from "../lib/page-data";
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
} from "../lib/spending-budget";
import type { BudgetCatalog, BudgetOffer } from "../lib/spending-budget-catalog";
import { accordion } from "./ui/accordion";
import { modal } from "./ui/modal";
import { segmented } from "./ui/controls";
import "./budget-balance";
import "./budget-funding";
import type { BudgetGrant, RecruitmentBudget } from "../lib/budget-balance";
import "../styles/spending-budget.css";

const kinds: BudgetKind[] = ["dailyDraw", "materials", "shards", "event", "birthday"];
const periods = ["day", "week", "month"] as const;
const bandsPlan = (kind: BudgetKind) => kind === "materials" || kind === "shards";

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

class SpendingBudget extends LitElement {
  static properties = { locale: { type: String }, server: { type: String } };
  declare locale: Locale;
  declare server: string;
  private catalog?: BudgetCatalog;
  private habits: Habit[] = [];
  private draft = newHabit("dailyDraw", "");
  private month = "";
  private period: BudgetPeriod = "month";
  private expanded = "";
  private fundingGrants: readonly BudgetGrant[] = [];
  private incoming?: ReturnType<typeof goalHandoff>;
  private replaceId = "";
  private goalBasis: GoalBasis = "mean";
  private selectedPool = "";
  private removal?: { title: string; apply: () => void };
  private readonly confirmRemoval = (title: string, apply: () => void) => {
    this.removal = { title, apply };
    this.requestUpdate();
  };
  private readonly closeRemoval = () => {
    this.removal = undefined;
    this.requestUpdate();
  };
  private readonly localeReady = () => this.requestUpdate();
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
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
    window.removeEventListener("hashchange", this.focusFragment);
  }
  private load() {
    this.adoptPageData();
    if (!this.month) {
      const requestedMonth = new URLSearchParams(location.search).get("month");
      this.month = requestedMonth && parseCalendarDate(requestedMonth + "-01")
        ? requestedMonth
        : budgetGameDay(this.server, Date.now()).slice(0, 7);
      this.draft = newHabit("dailyDraw", this.month + "-01");
      try {
        const items: unknown = JSON.parse(localStorage.getItem(this.key) || "[]");
        if (Array.isArray(items)) this.habits = items.filter(savedHabit);
      } catch {
        snackbar(this.t("storageError"), { error: true });
      }
      this.incoming = goalHandoff(this.server);
      if (this.incoming) {
        const { goal, plan, basis } = this.incoming;
        const same = this.habits.filter(
          (h) => h.subject === goal.pool && (h.kind === "target" || h.kind === "birthday"),
        );
        this.replaceId = plan || (same.length === 1 ? same[0]!.id : "");
        this.goalBasis = goal.result[`${basis}Cost`] !== null ? basis : basis === "mean" ? "p95" : "mean";
        const start =
          this.habits.find((h) => h.id === this.replaceId)?.start ||
          (this.catalog?.releaseId === goal.release ? this.catalog.pools.find((p) => p.id === goal.pool)?.start : undefined);
        if (start) this.month = start.slice(0, 7);
      }
    }
    window.addEventListener("haneoka:locale-ready", this.localeReady);
    window.addEventListener("hashchange", this.focusFragment);
    this.requestUpdate();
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
    return [this.t(kind!), rest.join(":")].filter(Boolean).join(" · ");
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
  private async focusControl(selector: string) {
    await this.updateComplete;
    const control = this.querySelector<HTMLElement>(selector);
    control?.scrollIntoView({ block: "nearest" });
    control?.focus({ preventScroll: true });
  }
  private focusPlan(id: string) {
    return this.focusControl(`[data-edit-plan="${CSS.escape(id)}"]`);
  }
  private readonly reopenFragment = (event: MouseEvent) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
        (event.currentTarget as HTMLAnchorElement).hash === location.hash) {
      event.preventDefault();
      void this.focusFragment();
    }
  };
  private readonly focusFragment = async () => {
    const hash = location.hash;
    if (hash === "#budget-editor") {
      void this.focusControl("#budget-editor select");
      return;
    }
    if (hash !== "#budget-income" && hash !== "#budget-top-ups") return;
    await this.updateComplete;
    if (hash === "#budget-income") await this.querySelector<LitElement>("budget-balance")?.updateComplete;
    const section = this.querySelector<LitElement>(hash);
    await section?.updateComplete;
    if (location.hash !== hash) return;
    const trigger = section?.querySelector<HTMLButtonElement>(".md-accordion__trigger");
    if (trigger?.getAttribute("aria-expanded") === "false") trigger.click();
    trigger?.scrollIntoView({ block: "start" });
    trigger?.focus({ preventScroll: true });
  };
  private habitTitle(h: Habit) {
    if (h.goal && (h.goal.server !== this.server || h.goal.release !== this.catalog?.releaseId)) {
      return h.name.trim() || this.t(h.kind);
    }
    if (h.kind === "event" && h.subject === "all") return this.t("allEvents");
    if (bandsPlan(h.kind) && h.offer) {
      const offer = this.catalog?.products.find((o) => o.id === h.offer);
      if (offer) return offer.title;
    }
    const subjects = h.kind === "event" ? this.catalog?.events : this.catalog?.pools;
    return (h.subject && subjects?.find((v) => v.id === h.subject)?.title) || h.name.trim() || this.t(h.kind);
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
  private eventProduct(poolIds: readonly string[], start: string) {
    const matches = this.catalog?.products.filter(
      (o) =>
        o.kind === "draw" &&
        o.poolId &&
        poolIds.includes(o.poolId) &&
        o.product.unitsPerPurchase === 10 &&
        o.product.currency === "gems" &&
        (!o.product.availableFrom || o.product.availableFrom <= start) &&
        (!o.product.availableThrough || o.product.availableThrough >= start),
    );
    return matches?.length === 1 ? matches[0] : undefined;
  }
  private schedules(): Scheduled[] {
    const result: Scheduled[] = [];
    const selected = new Set(
      this.habits.filter((h) => h.kind === "event" && h.subject !== "all").map((h) => h.subject),
    );
    for (const h of this.habits) {
      const singleOffer = this.catalog?.products.find((o) => o.id === h.offer);
      if (h.kind === "target" && h.goal && h.basis) {
        const cost = h.goal.result[`${h.basis}Cost`];
        const draws = h.goal.result[`${h.basis}Draws`];
        const current = singleOffer && h.goal.release === this.catalog?.releaseId && h.goal.server === this.server;
        const product = current ? singleOffer.product : { currency: h.currency, unitPrice: null, unitsPerPurchase: 1 };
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
            h.offer === "auto" ? this.eventProduct(event.poolIds, event.start) : singleOffer,
          );
        }
      } else {
        const event = h.kind === "event" && this.catalog?.events.find((e) => e.id === h.subject);
        add(
          h.id,
          event ? event.start : h.start,
          this.habitTitle(h),
          event && h.offer === "auto" ? this.eventProduct(event.poolIds, event.start) : singleOffer,
        );
      }
    }
    return result;
  }
  private offers(h: Habit): BudgetOffer[] {
    const event = h.kind === "event" && this.catalog?.events.find((v) => v.id === h.subject);
    return (this.catalog?.products ?? []).filter((o) => {
      if (bandsPlan(h.kind)) return o.kind === (h.kind === "materials" ? "material" : "shard");
      if (o.kind !== "draw") return false;
      if (h.kind === "dailyDraw") return o.product.unitsPerPurchase === 1;
      if (h.kind === "birthday") return o.poolId === h.subject && o.product.unitsPerPurchase === 10;
      return !!event && !!o.poolId && event.poolIds.includes(o.poolId) && o.product.unitsPerPurchase === 10;
    });
  }
  private commit(event: Event) {
    event.preventDefault();
    const h = this.draft;
    const sameSubject = (p: Habit) =>
      p.kind === h.kind &&
      (h.kind === "event" || h.kind === "birthday") &&
      (h.subject ? p.subject === h.subject : !p.subject && h.name.trim() === p.name.trim() && h.start === p.start);
    const existing = this.habits.find((p) => p.id === h.id) ?? this.habits.find(sameSubject);
    const item = { ...h, id: existing?.id ?? crypto.randomUUID() };
    const retained = this.habits.filter((p) => p.id === item.id || !sameSubject(p));
    this.habits = existing ? retained.map((p) => (p.id === item.id ? item : p)) : [...retained, item];
    this.draft = newHabit(h.kind, this.month + "-01");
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
      <md-outlined-select label=${this.t(label)} .value=${live(value)} name=${label}
        @change=${(event: Event) => change((event.currentTarget as MdOutlinedSelect).value)}>
        ${options.map((option) => html`
          <md-select-option value=${option.value} ?selected=${option.value === "" && value === ""}>
            <span slot="headline">${option.label}</span>
          </md-select-option>
        `)}
      </md-outlined-select>
    `;
  }
  private weekday(n: number) {
    return new Intl.DateTimeFormat(this.locale, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + n));
  }
  private offerTitle(o: BudgetOffer) {
    return `${o.title} · ${o.product.unitPrice === null ? this.t("pending") : this.num(o.product.unitPrice)} ${this.currency(o.product.currency)}`;
  }
  private offerFacts(o: BudgetOffer) {
    const p = o.product;
    return html`
      <div class="stack stack--tight budget-offer">
        <a href=${`/${this.server}/${this.locale}/${o.sourceKind}/${o.sourceId}/`}>${o.title}</a>
        <span>
          ${[
        o.rewardCount && `${this.t("contents")} × ${o.rewardCount}`,
        p.firstPrice != null && `${this.t("firstPrice")} ${this.num(p.firstPrice)}`,
        p.limit && `${this.t("limit")} · ${this.t(p.limitPeriod || "total")} × ${p.limit}`,
        o.vipRank && `TGW CARD Lv.${o.vipRank}`,
        o.playerRank && `${this.t("rank")} ${o.playerRank}`,
        [p.availableFrom, p.availableThrough].filter(Boolean).join(" – "),
      ]
        .filter(Boolean)
        .join(" · ")}
        </span>
      </div>
    `;
  }
  private editor() {
    const h = this.draft;
    const isEvent = h.kind === "event";
    const once = isEvent || h.kind === "birthday";
    const subjects = isEvent ? this.catalog?.events : this.catalog?.pools.filter((p) => p.birthday);
    const subject = subjects?.find((v) => v.id === h.subject);
    const offers = this.offers(h);
    const offer = offers.find((o) => o.id === h.offer);
    return html`
      <section id="budget-editor" class="surface stack budget-settings">
        <h2 class="detail-section-title">${this.t(h.id ? "edit" : "add")}</h2>
        <form class="field-stack" @submit=${(e: Event) => this.commit(e)}>
          ${this.select(
        "kind",
        h.kind,
        kinds.map((k) => ({ value: k, label: this.t(k) })),
        (v) => {
          this.draft = { ...newHabit(v as BudgetKind, h.start), id: h.id };
          this.requestUpdate();
        },
      )}
          ${
        once
          ? this.select(
              isEvent ? "eventTarget" : "pool",
              h.subject,
              [
                ...(isEvent ? [{ value: "all", label: this.t("allEvents") }] : []),
                { value: "", label: this.t("manualDate") },
                ...(subjects ?? []).map((s) => ({ value: s.id, label: `${s.start} · ${s.title}` })),
              ],
              (v) => {
                const target = subjects?.find((s) => s.id === v);
                const next = {
                  ...h,
                  subject: v,
                  start: target?.start || h.start,
                  offer: isEvent && v ? "auto" : "",
                  name: "",
                };
                if (h.kind === "birthday") {
                  const regular = this.offers(next).filter((o) => o.product.currency === "gems");
                  if (regular.length === 1) next.offer = regular[0]!.id;
                }
                this.updateDraft(next);
              },
            )
          : nothing
      }
          ${
        once && !h.subject
          ? html`
                <md-outlined-text-field label=${this.t("targetName")}
                  name="targetName"
                  required
                  maxlength="120"
                  .value=${live(h.name)}
                  @input=${(e: Event) => this.updateDraft({ name: (e.target as MdOutlinedTextField).value })}></md-outlined-text-field>
              `
          : nothing
      }
          ${html`
          ${pickerField(this.t(once && h.subject !== "all" ? "chargeDate" : "start"), html`<input aria-label=${this.t(once && h.subject !== "all" ? "chargeDate" : "start")}
            name="start"
            type="date"
            required
            min="1000-01-01"
            max="9999-12-31"
            .value=${live(h.start)}
            ?readonly=${!!(isEvent && subject)}
            @change=${(e: Event) => this.updateDraft({ start: (e.target as HTMLInputElement).value })}
          />`)}
        `}
          ${
        h.kind === "shards"
          ? this.select(
              "weekday",
              String(h.weekday),
              [1, 2, 3, 4, 5, 6, 0].map((n) => ({ value: String(n), label: this.weekday(n) })),
              (v) => this.updateDraft({ weekday: Number(v) }),
            )
          : nothing
      }
          ${
        !isEvent && !offer?.bandId
            ? html`
                  <md-outlined-text-field label=${this.t(bandsPlan(h.kind) ? "bands" : "drawCount")}
                    name="quantity"
                    type="number"
                    required
                    min="1"
                    max=${Number.MAX_SAFE_INTEGER}
                    step="1"
                    .value=${live(String(h.quantity || ""))}
                    @input=${(e: Event) => this.updateDraft({ quantity: Number((e.target as MdOutlinedTextField).value) })}></md-outlined-text-field>
                `
            : nothing
      }
          ${this.select(
        "product",
        h.offer,
        [
          { value: "", label: this.t("manualPrice") },
          ...(isEvent && h.subject ? [{ value: "auto", label: this.t("linkedTen") }] : []),
          ...offers.map((o) => ({ value: o.id, label: this.offerTitle(o) })),
        ],
        (v) => {
          const chosen = offers.find((o) => o.id === v);
          this.updateDraft({ offer: v, quantity: chosen?.bandId ? 1 : h.quantity });
        },
      )}
          ${offer ? this.offerFacts(offer) : nothing}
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
                  <md-outlined-text-field label=${this.t(h.currency === "cash" ? "cashCode" : "resourceName")}
                    name="unit"
                    ?required=${h.currency === "cash" || h.price !== ""}
                    pattern=${h.currency === "cash" ? "[a-zA-Z]{3}" : nothing}
                    maxlength="60"
                    .value=${live(h.unit)}
                    @input=${(e: Event) => this.updateDraft({ unit: (e.target as MdOutlinedTextField).value })}></md-outlined-text-field>
                `
            : nothing
        }
              ${html`
            <md-outlined-text-field label=${this.t(once ? "tenPrice" : "unitPrice")}
              name="price"
              type="number"
              min="0"
              step="any"
              placeholder=${this.t("pending")}
              .value=${live(h.price)}
              @input=${(e: Event) => this.updateDraft({ price: (e.target as MdOutlinedTextField).value })}></md-outlined-text-field>
          `}
            `
          : nothing
      }
          <button class="button button--filled" type="submit">${this.t(h.id ? "save" : "add")}</button>
          ${
        h.id
          ? html`
              <button
                class="button"
                type="button"
                @click=${() => {
                  this.draft = newHabit(h.kind, this.month + "-01");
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
    return h.kind === "shards"
      ? `${this.t("week")} · ${this.weekday(h.weekday)}`
      : this.t(h.kind === "event" || h.kind === "birthday" || h.kind === "target" ? "once" : "day");
  }
  private goalCosts(goal: BudgetGoal, currency: string) {
    return html`
      <dl class="spec-list spec-list--split spec-list--numeric">
        ${(["mean", "p95"] as const).map((basis) => {
        const amount = goal.result[`${basis}Cost`];
        return html`
          <div>
            <dt>${this.t(basis)}</dt>
            <dd>
              ${
                amount === null
                  ? this.t("goalUnreached")
                  : `${amount.toLocaleString(this.locale, { maximumFractionDigits: 2 })} ${this.currency(currency)}`
              }
            </dd>
          </div>
        `;
      })}
      </dl>
    `;
  }
  private goalTargets(goal: BudgetGoal) {
    const names = goal.release === this.catalog?.releaseId && goal.server === this.server
      ? this.catalog.pools.find((pool) => pool.id === goal.pool)?.targetNames
      : undefined;
    return goal.targets
      .filter((t) => t.wanted || t.owned)
      .map((t) => {
        const [kind, id] = t.key.split(":");
        const label = clientText(this.locale, kind === "member" ? "navigation.memberCards" : "navigation.supportCards");
        return `${label} · ${names?.[t.key] || `#${id}`} × ${t.wanted} (${this.t("goalOwned")} ${t.owned})`;
      })
      .join(" · ");
  }
  private goalProduct(goal: BudgetGoal) {
    const offer = goal.release === this.catalog?.releaseId && goal.server === this.server
      ? this.catalog.products.find((o) => o.id === `gacha:${goal.pool}:${goal.product}`)
      : undefined;
    if (!offer) return `${this.t("product")} #${goal.product}`;
    const { unitsPerPurchase, unitPrice, currency } = offer.product;
    return [`${this.num(unitsPerPurchase)} ${this.t("draws")}`,
      unitPrice === null ? this.t("pending") : `${this.num(unitPrice)} ${this.currency(currency)}`].join(" · ");
  }
  private importGoal() {
    if (!this.incoming || !this.catalog) return nothing;
    const { goal, plan } = this.incoming;
    const sameRelease = this.catalog.releaseId === goal.release;
    const pool = sameRelease ? this.catalog.pools.find((p) => p.id === goal.pool) : undefined;
    const offer = sameRelease ? this.catalog.products.find((p) => p.id === `gacha:${goal.pool}:${goal.product}`) : undefined;
    const candidates = this.habits.filter(
      (h) =>
        (h.kind === "target" && h.subject === goal.pool) ||
        (h.kind === "birthday" && (!h.subject || h.subject === goal.pool)),
    );
    const replacement = candidates.find((h) => h.id === this.replaceId);
    const date = replacement?.start ?? offer?.product.availableFrom ?? pool?.start;
    const valid =
      !!offer &&
      !!date &&
      (!this.replaceId || !!replacement) &&
      (!plan || plan === replacement?.id);
    return html`
      <section class="surface stack" data-goal-import>
        <h2 class="detail-section-title">${this.t("target")} · ${pool?.title ?? goal.pool}</h2>
        <div>${this.goalTargets(goal)}</div>
        <div>${this.goalProduct(goal)} · ${this.t(goal.redeem ? "goalRedeem" : "goalDraw")}</div>
        ${offer ? this.goalCosts(goal, offer.product.currency) : nothing}
        ${this.select(
        "goalReplace",
        this.replaceId,
        [
          { value: "", label: this.t("goalNew") },
          ...candidates.map((h) => ({ value: h.id, label: `${h.start} · ${this.habitTitle(h)}` })),
        ].filter((o) => !plan || o.value === plan),
        (v) => {
          this.replaceId = v;
          this.requestUpdate();
        },
      )}
        ${this.select(
        "goalBasis",
        this.goalBasis,
        (["mean", "p95"] as const)
          .filter((b) => goal.result[`${b}Cost`] !== null)
          .map((b) => ({ value: b, label: this.t(b) })),
        (v) => {
          this.goalBasis = v as GoalBasis;
          this.requestUpdate();
        },
      )}
        <div>${valid ? `${this.t("chargeDate")} · ${date}` : this.t("goalMismatch")}</div>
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
        this.month = date.slice(0, 7);
        if (this.persist()) {
          this.incoming = undefined;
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
  private planList(entries: BudgetEntry[]) {
    const pools = this.catalog?.pools ?? [];
    const pool = this.selectedPool || pools.find((p) => p.birthday)?.id || pools[0]?.id;
    const goalLink = (poolId: string, planId = "") =>
      `/${this.server}/${this.locale}/gacha/${encodeURIComponent(poolId)}/${planId ? "?budgetPlan=" + encodeURIComponent(planId) : ""}#budget-forecast`;
    const share = (h: Habit) => {
      const same = entries.filter((e) => e.currency === h.currency);
      const cost = same.find((e) => e.planId === h.id)?.amount;
      const total = same.reduce((sum, e) => sum + (e.amount ?? 0), 0);
      return cost != null && total > 0
        ? html`
            <div>
              ${this.t("goalShare")} ·
              ${(cost / total).toLocaleString(this.locale, { style: "percent", maximumFractionDigits: 1 })}
            </div>
          `
        : nothing;
    };
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("plans")}</h2>
        ${
          pool
            ? html`
                <div class="cluster">
                  ${this.select(
            "goalPool",
            pool,
            pools.map((p) => ({ value: p.id, label: p.title })),
            (v) => {
              this.selectedPool = v;
              this.requestUpdate();
            },
          )}
                  <a class="button button--tonal" href=${goalLink(pool)}>${this.t("goalEdit")}</a>
                </div>
              `
            : nothing
        }
        ${
          this.habits.length === 0
            ? html`
                <span>${this.t("emptyPlans")}</span>
              `
            : this.habits.map(
                (h) => html`
                  <div class="budget-plan">
                    <div>
                      <strong>${this.habitTitle(h)}</strong>
                      ${
                      h.goal && h.basis
                        ? html`
                            <div>${h.start} · ${this.t(h.basis)} · ${this.goalProduct(h.goal)}</div>
                            <div>${this.goalTargets(h.goal)}</div>
                            ${this.goalCosts(h.goal, h.currency)}${share(h)}
                            ${this.select(
                        "goalBasis",
                        h.basis,
                        (["mean", "p95"] as const)
                          .filter((b) => h.goal!.result[`${b}Cost`] !== null)
                          .map((b) => ({ value: b, label: this.t(b) })),
                        (v) => {
                          this.habits = this.habits.map((p) => (p.id === h.id ? { ...p, basis: v as GoalBasis } : p));
                          this.persist();
                        },
                      )}
                          `
                        : html`
                            <div class="md-body-small">
                              ${this.rule(h)} · ${h.start} · ${h.quantity}
                              ${this.t(bandsPlan(h.kind) ? "portions" : "draws")}
                            </div>
                          `
                    }
                    </div>
                    <div class="cluster">
                      ${
                      h.kind === "birthday" && (h.subject || pool)
                        ? html`
                            <a class="button button--text" data-goal-replace href=${goalLink(h.subject || pool!, h.id)}>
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
                          if (!openGoal(`/${this.server}/${this.locale}/gacha/${h.subject}/`, {
                            goal: h.goal,
                            plan: h.id,
                            basis: h.basis,
                          })) snackbar(this.t("storageError"), { error: true });
                          return;
                        }
                        this.draft = { ...h };
                        this.requestUpdate();
                        void this.focusControl("#budget-editor select");
                      }}
                      >
                        ${this.t(h.goal ? "goalEdit" : "edit")}
                      </button>
                      <button
                        class="button button--text"
                        @click=${() => this.confirmRemoval(this.habitTitle(h), () => {
                        const index = this.habits.indexOf(h);
                        this.habits = this.habits.filter((x) => x.id !== h.id);
                        if (this.draft.id === h.id) this.draft = newHabit(h.kind, this.month + "-01");
                        this.persist();
                        const next = this.habits[Math.min(index, this.habits.length - 1)];
                        if (next) void this.focusPlan(next.id);
                        else void this.focusControl("#budget-editor select");
                      })}
                      >
                        ${this.t("remove")}
                      </button>
                    </div>
                  </div>
                `,
              )
        }
      </section>
    `;
  }
  private totals(group: BudgetGroup) {
    return group.totals.map((t) => {
      const hasAmount = !t.pendingEntries || group.entries.some((e) => e.currency === t.currency && e.amount !== null);
      return html`
        <div class="budget-total">
          <span>${this.currency(t.currency)}</span>
          ${
            hasAmount
              ? html`
                  <strong>
                    ${this.num(t.amount, group.entries.some((e) => e.kind === "target" && e.currency === t.currency) ? 2 : 8)}
                  </strong>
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
  private groupView(group: BudgetGroup, byId: Map<string, Scheduled>) {
    const open = this.expanded === group.period;
    return accordion({
      id: `budget-period-${group.period}`,
      label: group.period,
      expanded: open,
      headingLevel: 3,
      supportingText: this.totals(group),
      onExpandedChange: (v) => {
        this.expanded = v ? group.period : "";
        this.requestUpdate();
      },
      content: open
        ? html`
            <div class="stack">
              <div class="budget-breakdown">
                <strong>${this.t("breakdown")}</strong>
                ${([...kinds, "target"] as BudgetKind[]).map((kind) => {
                  const entries = group.entries.filter((e) => e.kind === kind);
                  if (!entries.length) return nothing;
                  return html`
                    <div>
                      <span>
                        ${this.t(kind)} ·
                        ${this.num(
                          entries.reduce((sum, e) => sum + e.quantity, 0),
                          2,
                        )}
                        ${this.t(bandsPlan(kind) ? "portions" : "draws")}
                      </span>
                      ${this.totals(groupSpending(entries, "month")[0]!)}
                    </div>
                  `;
                })}
              </div>
              <strong>${this.t("batch")}</strong>
              <ol class="budget-entries">
                ${group.entries.map((e) => {
                  const s = byId.get(e.planId)!;
                  const amount =
                    e.amount === null
                      ? this.t(e.state === "unknown" ? "pending" : e.state)
                      : this.num(e.amount, e.kind === "target" ? 2 : 8);
                  const source = s.offer;
                  return html`
                    <li>
                      <div class="budget-entry-head">
                        <strong>${s.title}</strong>
                        <span>${amount} · ${this.currency(e.currency)}</span>
                      </div>
                      <div class="md-body-small">${e.date} · ${this.rule(s.habit)} · ${this.t(e.kind)}</div>
                      <div>
                        ${this.num(e.quantity, 2)} ${this.t(bandsPlan(e.kind) ? "items" : "draws")} ·
                        ${this.num(e.purchases, 2)} ${this.t("purchases")} ×
                        ${e.unitPrice === null ? this.t("pending") : this.num(e.unitPrice)}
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
  render() {
    if (!this.month) return nothing;
    const from = this.month + "-01";
    const end = new Date(from + "T00:00:00Z");
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const plans = this.schedules();
    const birthdays = new Set(this.catalog?.pools.filter((pool) => pool.birthday).map((pool) => pool.id));
    const recruitment = plans.flatMap((plan): RecruitmentBudget[] => {
      const window = plan.offer?.recruitment;
      const { goal, basis } = plan.habit;
      if (!goal || !basis || !birthdays.has(goal.pool) || !plan.forecast || !window ||
          !["gems", "paid"].includes(plan.product.currency)) return [];
      const from = budgetGameDay(this.server, window.opens).slice(0, 7);
      const through = budgetGameDay(this.server, window.closes).slice(0, 7);
      return plan.start.startsWith(this.month) || (this.month >= from && this.month <= through)
        ? [{ ...plan, basis, forecast: plan.forecast, window, exchangeThrough: goal.exchangeThrough }]
        : [];
    });
    const entries = spendingLedger(plans, from, end.toISOString().slice(0, 10));
    const groups = groupSpending(entries, this.period);
    const byId = new Map(plans.map((p) => [p.id, p]));
    return html`
      <div class="budget-layout budget-results">
          <section class="surface stack">
            <h2 class="detail-section-title">${this.t("monthly")}</h2>
            <div class="cluster">
              ${html`
                <md-outlined-select label=${this.t("income.server")} .value=${this.server} name="budget-server" @change=${(event: Event) => {
                  const server = (event.currentTarget as MdOutlinedSelect).value;
                  location.assign(`/${server}/${this.locale}/spending-budget/?month=${this.month}`);
                }}>
                  ${["jp", "intl"].map((server) => html`
                    <md-select-option value=${server}><span slot="headline">${this.t(`income.${server}`)}</span></md-select-option>
                  `)}
                </md-outlined-select>`}
              ${html`
            ${pickerField(this.t("monthOf"), html`<input aria-label=${this.t("monthOf")}
              type="month"
              name="month"
              required
              .value=${live(this.month)}
              @change=${(e: Event) => {
                const month = (e.target as HTMLInputElement).value;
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
                history.replaceState(history.state, "", url);
                this.expanded = "";
                this.requestUpdate();
              }}
            />`)}
          `}
            </div>
            ${
          entries.length
            ? html`
                <div class="budget-summary">${this.totals(groupSpending(entries, "month")[0]!)}</div>
              `
            : html`
                <span>${this.t("emptyLedger")}</span>
              `
        }
            <div class="cluster">
              <a class="button button--text" href="#budget-income" data-astro-reload @click=${this.reopenFragment}>${this.t("income.title")}</a>
              <a class="button button--text" href="#budget-top-ups" data-astro-reload @click=${this.reopenFragment}>${this.t("funding.title")}</a>
              <a class="button button--text" href="#budget-editor" data-astro-reload @click=${this.reopenFragment}>${this.t("add")}</a>
            </div>
          </section>
          ${this.importGoal()}
          ${this.habits.length === 0 ? this.editor() : nothing}
          <budget-balance
            .server=${this.server}
            .locale=${this.locale}
            .month=${this.month}
            .entries=${entries}
            .plans=${plans}
            .recruitment=${recruitment}
            .planNames=${new Map(plans.map((plan) => [plan.id,
              plan.offer && plan.offer.title !== plan.title ? `${plan.title} · ${plan.offer.title}` : plan.title]))}
            .grants=${this.fundingGrants}
            .incomeCatalog=${this.catalog?.income}
          ></budget-balance>
          <budget-funding id="budget-top-ups"
            .confirmRemoval=${this.confirmRemoval}
            .server=${this.server}
            .locale=${this.locale}
            .month=${this.month}
            .offers=${this.catalog?.funding}
            @budget-grants=${(event: CustomEvent<BudgetGrant[]>) => {
              this.fundingGrants = event.detail;
              this.requestUpdate();
            }}
          ></budget-funding>
          ${this.planList(entries)}
          ${this.habits.length ? this.editor() : nothing}
          <section class="surface stack">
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
      </div>
      ${this.removal ? html`
        <dialog class="dialog" aria-labelledby="budget-remove-title" ${modal(this.closeRemoval)}>
          <div class="dialog__surface">
            <header class="dialog__header"><h2 id="budget-remove-title">${this.t("remove")} · ${this.removal.title}</h2></header>
            <footer class="dialog__actions">
              <button type="button" class="button button--text" autofocus @click=${this.closeRemoval}>${this.t("cancel")}</button>
              <button type="button" class="button button--danger" @click=${() => {
                this.removal?.apply();
                this.closeRemoval();
              }}>${this.t("remove")}</button>
            </footer>
          </div>
        </dialog>` : nothing}
    `;
  }
}
if (!customElements.get("spending-budget")) customElements.define("spending-budget", SpendingBudget);
