// L3 — GEB
// Input: The budget month's ledger, selected income conditions and same-server grants.
// Output: Opening balances, the first underfunded purchase, daily reconciliation and dated birthday goal affordability.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Saves opening balances, spending order and applied income by server and month.
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import { monthlyBalance, recruitmentBalance, type BalanceSettings, type BudgetGrant, type RecruitmentBudget } from "../lib/budget-balance";
import { budgetGameDay } from "../lib/budget-gacha-goal";
import { calendarDayAt } from "../lib/calendar-model";
import { monthlyIncome, readIncome, type IncomeCategory, type IncomeSettings } from "../lib/budget-income";
import type { BudgetEntry, BudgetPlan } from "../lib/spending-budget";
import { accordion } from "./ui/accordion";
import "../styles/components/table.css";
import "./budget-income";

const initial = (): BalanceSettings => ({ paid: 0, free: 0, order: "freeFirst" });
const validBalance = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

function readOpening(raw: string | null): BalanceSettings {
  const saved = JSON.parse(raw ?? "null");
  return saved && validBalance(saved.paid) && validBalance(saved.free) && ["freeFirst", "paidFirst"].includes(saved.order)
    ? { paid: saved.paid, free: saved.free, order: saved.order }
    : initial();
}

class BudgetBalance extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    entries: { attribute: false },
    plans: { attribute: false },
    recruitment: { attribute: false },
    planNames: { attribute: false },
    grants: { attribute: false },
  };
  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare entries?: readonly BudgetEntry[];
  declare plans?: readonly BudgetPlan[];
  declare recruitment?: readonly RecruitmentBudget[];
  declare planNames?: ReadonlyMap<string, string>;
  declare grants?: readonly BudgetGrant[];
  private opening = initial();
  private appliedIncome: IncomeSettings | null = null;
  private dailyOpen = false;
  private storageError = false;

  createRenderRoot() {
    return this;
  }

  private balanceKey(month = this.month) {
    return `haneoka.budget.balance.v1.${this.server}.${month}`;
  }
  private incomeKey(month = this.month) {
    return `haneoka.budget.income.v1.${this.server}.${month}`;
  }
  private savedIncome(month: string) {
    return readIncome(JSON.parse(localStorage.getItem(this.incomeKey(month)) ?? "null"), this.server, month);
  }
  private readonly localeReady = () => this.requestUpdate();
  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("haneoka:locale-ready", this.localeReady);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
  }
  protected willUpdate(changed: PropertyValues) {
    if (!changed.has("month") && !changed.has("server")) return;
    this.opening = initial();
    this.appliedIncome = null;
    this.storageError = false;
    try {
      this.opening = readOpening(localStorage.getItem(this.balanceKey()));
      this.appliedIncome = this.savedIncome(this.month);
    } catch {
      this.storageError = true;
    }
  }
  private applyIncome(settings: IncomeSettings | null) {
    this.appliedIncome = settings;
    try {
      if (settings) localStorage.setItem(this.incomeKey(), JSON.stringify(settings));
      else localStorage.removeItem(this.incomeKey());
      this.storageError = false;
    } catch {
      this.storageError = true;
    }
    this.requestUpdate();
  }
  private setOpening(value: Partial<BalanceSettings>) {
    this.opening = { ...this.opening, ...value };
    try {
      localStorage.setItem(this.balanceKey(), JSON.stringify(this.opening));
      this.storageError = false;
    } catch {
      this.storageError = true;
    }
    this.requestUpdate();
  }
  private t(key: string) {
    return clientText(this.locale, `tools.spendingBudget.balance.${key}`);
  }
  private num(value: number) {
    return value.toLocaleString(this.locale, { maximumFractionDigits: 2 });
  }

  private renderRecruitment(target: RecruitmentBudget) {
    const { opens, closes } = target.window;
    const startMonth = budgetGameDay(this.server, opens).slice(0, 7);
    const endMonth = budgetGameDay(this.server, closes).slice(0, 7);
    const receipts = new Map<string, Record<IncomeCategory, number>>();
    let opening: BalanceSettings;
    try {
      opening = startMonth === this.month ? this.opening : readOpening(localStorage.getItem(this.balanceKey(startMonth)));
      const cursor = new Date(startMonth + "-01T00:00:00Z");
      for (let month = startMonth; month <= endMonth; month = cursor.toISOString().slice(0, 7)) {
        const applied = month === this.month ? this.appliedIncome : this.savedIncome(month);
        for (const [day, totals] of monthlyIncome(this.server, month, applied).byDate) receipts.set(day, totals);
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      }
    } catch {
      return html`<span role="status">${clientText(this.locale, "tools.spendingBudget.storageError")}</span>`;
    }
    const status = recruitmentBalance(this.server, target, this.plans ?? [], opening, receipts, this.grants);
    const openingDay = budgetGameDay(this.server, opens);
    const opensBeforeReset = openingDay !== calendarDayAt(opens, "Asia/Tokyo");
    const t = (key: string) => clientText(this.locale, `tools.spendingBudget.recruitment.${key}`);
    const clock = new Intl.DateTimeFormat(this.locale, {
      year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23", timeZone: "Asia/Tokyo",
    });
    const currency = clientText(this.locale, `tools.spendingBudget.${target.product.currency}`);
    const margin = (value: number) => {
      if (!value) return t("exact");
      const amount = Math.abs(value).toLocaleString(this.locale, { maximumFractionDigits: Math.abs(value) < 0.01 ? 8 : 2 });
      return `${t(value > 0 ? "left" : "short")} ${amount} ${currency}`;
    };
    return html`
      <section class="stack" id=${`budget-recruitment-${target.id}`} data-recruitment-budget>
        <h3 class="detail-section-title">${target.title}</h3>
        <dl class="spec-list">
          <div><dt>${t("cost")}</dt><dd>${clientText(this.locale, `tools.spendingBudget.${target.basis}`)} · ${this.num(target.forecast.cost)} ${currency}</dd></div>
          <div><dt>${t("window")}<br />UTC+9</dt><dd><time datetime=${new Date(opens).toISOString()}>${clock.format(opens)}</time> – <time datetime=${new Date(closes).toISOString()}>${clock.format(closes)}</time></dd></div>
          <div><dt>${t("first")}</dt><dd data-recruitment-first=${status.status === "owned" ? "owned" : status.first ?? "none"}>
            ${status.status === "owned" ? t("owned") : status.first ?? t("noDay")}
            ${status.status === "budget" && status.first === openingDay && opensBeforeReset
              ? html`<span> · ${t("overnightOpening")}</span>` : nothing}
            ${status.status === "budget" && status.firstRequiresReceipts ? html`<span> · ${t("afterClaim")}</span>` : nothing}
          </dd></div>
          <div><dt>${t("close")}</dt><dd data-recruitment-close=${status.status === "owned" ? "owned" : status.atClose ?? "unavailable"}>
            ${status.status === "owned" ? t("noPulls") : status.atClose === undefined ? t("unavailable") : margin(status.atClose)}
            ${status.status === "budget" && status.beforeReceipts !== undefined && status.beforeReceipts !== status.atClose
              ? html`<div>${t("claimBefore")} · ${t("beforeClaim")} ${margin(status.beforeReceipts)}</div>` : nothing}
          </dd></div>
          ${status.status === "budget" && target.exchangeThrough && target.exchangeThrough > closes
            ? html`<div><dt>${t("exchange")}<br />UTC+9</dt><dd data-recruitment-exchange><time datetime=${new Date(target.exchangeThrough).toISOString()}>${clock.format(target.exchangeThrough)}</time></dd></div>`
            : nothing}
          ${status.status === "budget" ? html`<div><dt>${t("opening")}</dt><dd><a href=${`?month=${startMonth}#budget-opening`}>${startMonth}</a></dd></div>` : nothing}
        </dl>
        ${status.status === "budget" && (status.manualIncome || status.unresolved)
          ? html`<div class="cluster">
              ${status.manualIncome ? html`<span data-recruitment-manual>${t("manualIncome")}</span>` : nothing}
              ${status.unresolved ? html`<span>${t("pendingSpending")}</span>` : nothing}
            </div>` : nothing}
      </section>
    `;
  }
  private amount(kind: "paid" | "free", label: string) {
    return html`
      <label class="field budget-field">
        <span>${this.t(label)}</span>
        <input
          type="number"
          name=${`opening-${kind}`}
          min="0"
          max=${Number.MAX_SAFE_INTEGER}
          step="1"
          required
          .value=${live(String(this.opening[kind]))}
          @change=${(event: Event) => {
            const input = event.currentTarget as HTMLInputElement;
            if (!input.reportValidity()) return;
            this.setOpening({ [kind]: input.valueAsNumber });
          }}
        />
      </label>
    `;
  }

  render() {
    if (!this.month) return nothing;
    const { byDate, hasIncome } = monthlyIncome(this.server, this.month, this.appliedIncome);
    const { days, first } = monthlyBalance(
      this.opening,
      this.entries ?? [],
      byDate,
      this.grants,
    );
    const income = days.reduce((sum, day) => sum + day.income, 0);
    const unresolved = days.reduce((sum, day) => sum + day.unresolved, 0);
    const firstTitle =
      first &&
      (this.planNames?.get(first.entry.planId) ?? clientText(this.locale, `tools.spendingBudget.${first.entry.kind}`));
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("title")}</h2>
        <div class="budget-summary">
          <div class="budget-total" aria-live="polite">
            <span>${this.t("first")}</span>
            <strong data-balance-first>
              ${first ? `${first.entry.date} · ${firstTitle} · ${this.t(first.entry.currency === "paid" ? "paidGap" : "anyGap")} ${this.num(first.amount)}` : this.t("clear")}
            </strong>
          </div>
          ${
            first
              ? html`
                  <div class="md-body-small">
                    ${this.t("before")} · ${this.t("paid")} ${this.num(first.paidBefore)} · ${this.t("free")}
                    ${this.num(first.freeBefore)}
                  </div>
                `
              : nothing
          }
          ${
            unresolved
              ? html`
                  <span>${this.t("unresolved")} · ${unresolved}</span>
                `
              : nothing
          }
        </div>
        <div class="cluster" id="budget-opening">
          ${this.amount("paid", "openingPaid")}${this.amount("free", "openingFree")}
          <label class="field budget-field">
            <span>${this.t("order")}</span>
            <select
              name="balance-order"
              @change=${(event: Event) => this.setOpening({ order: (event.currentTarget as HTMLSelectElement).value as BalanceSettings["order"] })}
            >
              ${(["freeFirst", "paidFirst"] as const).map(
                (order) => html`
                  <option value=${order} .selected=${live(order === this.opening.order)}>${this.t(order)}</option>
                `,
              )}
            </select>
          </label>
        </div>
        ${
          this.storageError
            ? html`
                <span role="status">${clientText(this.locale, "tools.spendingBudget.storageError")}</span>
              `
            : nothing
        }
        <budget-income
          id="budget-income"
          .locale=${this.locale}
          .server=${this.server}
          .month=${this.month}
          .applied=${this.appliedIncome}
          @budget-income-apply=${(event: CustomEvent<IncomeSettings | null>) => this.applyIncome(event.detail)}
        ></budget-income>
        ${this.recruitment?.map((target) => this.renderRecruitment(target))}
        ${accordion({
          id: "budget-daily",
          label: this.t("dailyLedger"),
          metadata: hasIncome ? `${this.t("income")} ${this.num(income)}` : undefined,
          expanded: this.dailyOpen,
          headingLevel: 3,
          onExpandedChange: (open) => {
            this.dailyOpen = open;
            this.requestUpdate();
          },
          content: html`
            <span class="md-body-small">${this.t("timing")}</span>
            <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("title")}>
              <table class="data-table">
                <thead>
                  <tr>
                    ${[
                  "date",
                  "newGap",
                  "closingPaid",
                  "closingFree",
                  "income",
                  "grantPaid",
                  "grantFree",
                  "cost",
                  "unresolved",
                ].map(
                  (key) => html`
                    <th scope="col">${this.t(key)}</th>
                  `,
                )}
                  </tr>
                </thead>
                <tbody>
                  ${days.map(
                (d) => html`
                  <tr data-balance-day=${d.date}>
                    <th scope="row">${d.date}</th>
                    <td>
                      ${
                    d.paidGap
                      ? html`
                          <div>${this.t("paidGap")} ${this.num(d.paidGap)}</div>
                        `
                      : nothing
                  }
                      ${
                    d.anyGap
                      ? html`
                          <div>${this.t("anyGap")} ${this.num(d.anyGap)}</div>
                        `
                      : nothing
                  }
                      ${!d.anyGap && !d.paidGap ? "0" : nothing}
                    </td>
                    <td>${this.num(d.paid)}</td>
                    <td>${this.num(d.free)}</td>
                    <td>${hasIncome ? this.num(d.income) : "—"}</td>
                    <td>${this.num(d.grantPaid)}</td>
                    <td>${this.num(d.grantFree)}</td>
                    <td>${this.num(d.cost)}</td>
                    <td>${d.unresolved}</td>
                  </tr>
                `,
              )}
                </tbody>
              </table>
            </div>
          `,
        })}
      </section>
    `;
  }
}
if (!customElements.get("budget-balance")) customElements.define("budget-balance", BudgetBalance);
