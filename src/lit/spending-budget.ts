// L3 — GEB
// Input: The selected server's catalog and the player's locally saved spending plans.
// Output: Editable schedules, currency subtotals and dated purchase entries.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Stores plans per release server in this browser.
import { LitElement, html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import { calendarDayAt, parseCalendarDate } from "../lib/calendar-model";
import { readPageData, waitForPageData } from "../lib/page-data";
import {
  groupSpending,
  spendingLedger,
  type BudgetGroup,
  type BudgetKind,
  type BudgetPeriod,
  type BudgetPlan,
  type BudgetProduct,
} from "../lib/spending-budget";
import type { BudgetCatalog, BudgetOffer } from "../lib/spending-budget-catalog";
import { accordion } from "./ui/accordion";
import { segmented } from "./ui/controls";
import "./budget-balance";
import "./budget-funding";
import type { BudgetGrant } from "../lib/budget-balance";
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
    kinds.includes(h.kind) &&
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
  private storageError = false;
  private fundingGrants: readonly BudgetGrant[] = [];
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
  }
  private load() {
    this.adoptPageData();
    if (!this.month) {
      const today = calendarDayAt(Date.now(), "Asia/Tokyo");
      this.month = today.slice(0, 7);
      this.draft = newHabit("dailyDraw", this.month + "-01");
      try {
        const items: unknown = JSON.parse(localStorage.getItem(this.key) || "[]");
        if (Array.isArray(items)) this.habits = items.filter(savedHabit);
      } catch {
        this.storageError = true;
      }
    }
    window.addEventListener("haneoka:locale-ready", this.localeReady);
    this.requestUpdate();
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
  private num(n: number) {
    return n.toLocaleString(this.locale, { maximumFractionDigits: 8 });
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
    try {
      localStorage.setItem(this.key, JSON.stringify(this.habits));
      this.storageError = false;
    } catch {
      this.storageError = true;
    }
    this.requestUpdate();
  }
  private habitTitle(h: Habit) {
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
    const existing = this.habits.find(
      (p) =>
        p.id === h.id ||
        (p.kind === h.kind &&
          (h.kind === "event" || h.kind === "birthday") &&
          (h.subject ? p.subject === h.subject : !p.subject && h.name.trim() === p.name.trim() && h.start === p.start)),
    );
    const item = { ...h, id: existing?.id ?? crypto.randomUUID() };
    const retained = this.habits.filter(
      (p) => p.id === item.id || !(p.kind === h.kind && h.subject && p.subject === h.subject),
    );
    this.habits = existing ? retained.map((p) => (p.id === item.id ? item : p)) : [...retained, item];
    this.draft = newHabit(h.kind, this.month + "-01");
    this.persist();
  }
  private field(label: string, node: unknown) {
    return html`
      <label class="budget-field">
        <span class="md-label-large">${this.t(label)}</span>
        <span class="field">${node}</span>
      </label>
    `;
  }
  private select(
    label: string,
    value: string,
    options: { value: string; label: string }[],
    change: (v: string) => void,
  ) {
    return this.field(
      label,
      html`
        <select name=${label} @change=${(e: Event) => change((e.target as HTMLSelectElement).value)}>
          ${options.map(
        (o) => html`
          <option value=${o.value} .selected=${live(o.value === value)}>${o.label}</option>
        `,
      )}
        </select>
      `,
    );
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
          ? this.field(
              "targetName",
              html`
                <input
                  name="targetName"
                  required
                  maxlength="120"
                  .value=${live(h.name)}
                  @input=${(e: Event) => this.updateDraft({ name: (e.target as HTMLInputElement).value })}
                />
              `,
            )
          : nothing
      }
          ${this.field(
        once && h.subject !== "all" ? "chargeDate" : "start",
        html`
          <input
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
      )}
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
        h.kind === "birthday"
          ? this.select(
              "drawCap",
              String(h.quantity),
              [30, 40].map((n) => ({ value: String(n), label: `${n} ${this.t("draws")}` })),
              (v) => this.updateDraft({ quantity: Number(v) }),
            )
          : !isEvent && !offer?.bandId
            ? this.field(
                bandsPlan(h.kind) ? "bands" : "drawCount",
                html`
                  <input
                    name="quantity"
                    type="number"
                    required
                    min="1"
                    max=${Number.MAX_SAFE_INTEGER}
                    step="1"
                    .value=${live(String(h.quantity || ""))}
                    @input=${(e: Event) => this.updateDraft({ quantity: Number((e.target as HTMLInputElement).value) })}
                  />
                `,
              )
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
            ? this.field(
                h.currency === "cash" ? "cashCode" : "resourceName",
                html`
                  <input
                    name="unit"
                    ?required=${h.currency === "cash" || h.price !== ""}
                    pattern=${h.currency === "cash" ? "[a-zA-Z]{3}" : nothing}
                    maxlength="60"
                    .value=${live(h.unit)}
                    @input=${(e: Event) => this.updateDraft({ unit: (e.target as HTMLInputElement).value })}
                  />
                `,
              )
            : nothing
        }
              ${this.field(
          once ? "tenPrice" : "unitPrice",
          html`
            <input
              name="price"
              type="number"
              min="0"
              step="any"
              placeholder=${this.t("pending")}
              .value=${live(h.price)}
              @input=${(e: Event) => this.updateDraft({ price: (e.target as HTMLInputElement).value })}
            />
          `,
        )}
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
      : this.t(h.kind === "event" || h.kind === "birthday" ? "once" : "day");
  }
  private planList() {
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("plans")}</h2>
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
                    <div class="md-body-small">
                      ${this.rule(h)} · ${h.start} · ${h.quantity} ${this.t(bandsPlan(h.kind) ? "portions" : "draws")}
                    </div>
                  </div>
                  <div class="cluster">
                    <button
                      class="button button--text"
                      @click=${() => {
          this.draft = { ...h };
          this.requestUpdate();
          this.querySelector(".budget-settings form")?.scrollIntoView({ block: "nearest" });
        }}
                    >
                      ${this.t("edit")}
                    </button>
                    <button
                      class="button button--text"
                      @click=${() => {
          this.habits = this.habits.filter((x) => x.id !== h.id);
          if (this.draft.id === h.id) this.draft = newHabit(h.kind, this.month + "-01");
          this.persist();
        }}
                    >
                      ${this.t("remove")}
                    </button>
                  </div>
                </div>
              `,
            )
      }
        ${
        this.storageError
          ? html`
              <span role="status">${this.t("storageError")}</span>
            `
          : nothing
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
                <strong>${this.num(t.amount)}</strong>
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
                ${kinds.map((kind) => {
                  const entries = group.entries.filter((e) => e.kind === kind);
                  if (!entries.length) return nothing;
                  return html`
                    <div>
                      <span>
                        ${this.t(kind)} · ${this.num(entries.reduce((sum, e) => sum + e.quantity, 0))}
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
                    e.amount === null ? this.t(e.state === "unknown" ? "pending" : e.state) : this.num(e.amount);
                  const source = s.offer;
                  return html`
                    <li>
                      <div class="budget-entry-head">
                        <strong>${s.title}</strong>
                        <span>${amount} · ${this.currency(e.currency)}</span>
                      </div>
                      <div class="md-body-small">${e.date} · ${this.rule(s.habit)} · ${this.t(e.kind)}</div>
                      <div>
                        ${this.num(e.quantity)} ${this.t(bandsPlan(e.kind) ? "items" : "draws")} ·
                        ${this.num(e.purchases)} ${this.t("purchases")} ×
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
    const entries = spendingLedger(plans, from, end.toISOString().slice(0, 10));
    const groups = groupSpending(entries, this.period);
    const byId = new Map(plans.map((p) => [p.id, p]));
    return html`
      <div class="budget-layout">
        <div class="stack budget-results">
          <section class="surface stack">
            <h2 class="detail-section-title">${this.t("monthly")}</h2>
            ${this.field(
          "monthOf",
          html`
            <input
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
                this.expanded = "";
                this.requestUpdate();
              }}
            />
          `,
        )}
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
              <a class="button button--text" href="#budget-top-ups">${this.t("funding.title")}</a>
              <a class="button button--text" href="#budget-editor">${this.t("add")}</a>
            </div>
          </section>
          <budget-balance
            .server=${this.server}
            .locale=${this.locale}
            .month=${this.month}
            .entries=${entries}
            .planNames=${new Map(plans.map((plan) => [plan.id,
              plan.offer && plan.offer.title !== plan.title ? `${plan.title} · ${plan.offer.title}` : plan.title]))}
            .grants=${this.fundingGrants}
          ></budget-balance>
          <budget-funding id="budget-top-ups"
            .server=${this.server}
            .locale=${this.locale}
            .month=${this.month}
            .offers=${this.catalog?.funding}
            @budget-grants=${(event: CustomEvent<BudgetGrant[]>) => {
              this.fundingGrants = event.detail;
              this.requestUpdate();
            }}
          ></budget-funding>
          ${this.planList()}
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
        ${this.editor()}
      </div>
    `;
  }
}
if (!customElements.get("spending-budget")) customElements.define("spending-budget", SpendingBudget);
