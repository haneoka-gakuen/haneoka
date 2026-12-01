// L3 — GEB
// Input: The budget month's ledger and same-server grants due on each game day.
// Output: Editable opening balances, first underfunded purchase and a day-by-day reconciliation.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Saves opening balances and spending order by server and month.
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import { monthlyBalance, type BalanceSettings, type BudgetGrant } from "../lib/budget-balance";
import type { BudgetEntry } from "../lib/spending-budget";
import { accordion } from "./ui/accordion";
import "../styles/components/table.css";

const initial = (): BalanceSettings => ({ paid: 0, free: 0, order: "freeFirst" });
const validBalance = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

class BudgetBalance extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    entries: { attribute: false },
    planNames: { attribute: false },
    grants: { attribute: false },
  };
  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare entries?: readonly BudgetEntry[];
  declare planNames?: ReadonlyMap<string, string>;
  declare grants?: readonly BudgetGrant[];
  private opening = initial();
  private conditionsOpen = false;
  private dailyOpen = false;
  private storageError = false;

  createRenderRoot() {
    return this;
  }

  private get key() {
    return `haneoka.budget.balance.v1.${this.server}.${this.month}`;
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
    this.storageError = false;
    try {
      const saved = JSON.parse(localStorage.getItem(this.key) ?? "null");
      if (
        saved &&
        validBalance(saved.paid) &&
        validBalance(saved.free) &&
        ["freeFirst", "paidFirst"].includes(saved.order)
      ) {
        this.opening = { paid: saved.paid, free: saved.free, order: saved.order };
      }
    } catch {
      this.storageError = true;
    }
  }
  private setOpening(value: Partial<BalanceSettings>) {
    this.opening = { ...this.opening, ...value };
    try {
      localStorage.setItem(this.key, JSON.stringify(this.opening));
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
    const { days, first, hasIncome } = monthlyBalance(
      this.server,
      this.month,
      this.opening,
      this.entries ?? [],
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
        <div class="cluster">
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
        ${
          hasIncome
            ? accordion({
                id: "budget-income-terms",
                label: this.t("knownIncome"),
                metadata: this.num(income),
                expanded: this.conditionsOpen,
                headingLevel: 3,
                onExpandedChange: (open) => {
                  this.conditionsOpen = open;
                  this.requestUpdate();
                },
                content: html`
                  <ul>
                    ${["login", "missions", "passes", "events", "gifts", "coverage"].map(
                    (key) => html`
                      <li>${this.t(key)}</li>
                    `,
                  )}
                  </ul>
                `,
              })
            : html`
                <span>${this.t("missingIncome")}</span>
              `
        }
        ${accordion({
          id: "budget-daily",
          label: this.t("dailyLedger"),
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
