// L3 — GEB
// Input: The selected budget server, game month and applied income conditions.
// Output: A comparison of fixed, announced and estimated receipts with a dated breakdown.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Emits the chosen scenario to the balance component for persistence.
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import {
  incomeSourceDate,
  initialIncome,
  monthlyIncome,
  type IncomeAnnouncement,
  type IncomeChoice,
  type IncomeSettings,
} from "../lib/budget-income";
import { accordion } from "./ui/accordion";

class BudgetIncome extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    applied: { attribute: false },
  };

  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare applied: IncomeSettings | null;

  private draft = initialIncome();
  private open = false;
  private dailyOpen = false;
  private readonly localeReady = () => this.requestUpdate();

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("haneoka:locale-ready", this.localeReady);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
  }

  protected willUpdate(changed: PropertyValues) {
    if (changed.has("server") || changed.has("month")) this.draft = this.applied ?? initialIncome();
  }

  private t(key: string) {
    return clientText(this.locale, `tools.spendingBudget.income.${key}`);
  }

  private num(value: number) {
    return value.toLocaleString(this.locale);
  }

  private updateDraft(patch: Partial<IncomeSettings>) {
    this.draft = { ...this.draft, ...patch };
    this.requestUpdate();
  }

  private apply(settings: IncomeSettings | null) {
    this.dispatchEvent(new CustomEvent("budget-income-apply", { detail: settings }));
  }

  private check(name: string, label: string, checked: boolean, onChange: (checked: boolean) => void, disabled = false) {
    return html`
      <label class="budget-income-check">
        <input name=${name} type="checkbox" .checked=${live(checked)} ?disabled=${disabled}
          @change=${(event: Event) => onChange((event.currentTarget as HTMLInputElement).checked)} />
        <span>${label}</span>
      </label>
    `;
  }

  private source(href: string) {
    return html`<a class="button button--text" href=${href} target="_blank" rel="noopener">${this.t("source")}</a>`;
  }

  private campaign(rule: IncomeAnnouncement, amount: number) {
    const choice = this.draft.campaigns[rule.id] ?? { previous: 0, target: 0 };
    const update = (patch: Partial<IncomeChoice>) => {
      this.updateDraft({ campaigns: { ...this.draft.campaigns, [rule.id]: { ...choice, ...patch } } });
    };
    const tiers = [0, ...rule.tiers.map((tier) => tier.threshold)];
    const field = (key: keyof IncomeChoice) => html`
      <label class="field budget-field">
        <span>${this.t(key)}</span>
        <select name=${`${rule.id}-${key}`}
          @change=${(event: Event) => update({ [key]: Number((event.currentTarget as HTMLSelectElement).value) })}>
          ${tiers.map((tier) => html`
            <option value=${tier} .selected=${live(choice[key] === tier)}>${this.num(tier)} pt</option>
          `)}
        </select>
      </label>
    `;
    return html`
      <li data-income-campaign=${rule.id}>
        <div class="budget-entry-head">
          <strong lang="ja">${rule.title}</strong>
          <span>${this.num(amount)}</span>
        </div>
        <span class="md-body-small">
          ${rule.startDay} – ${rule.endDay}
          ${rule.condition === "points" ? html` · ${this.t("pointsDeadline")}` : nothing}
        </span>
        ${rule.condition === "points"
          ? html`<div class="cluster">${field("previous")}${field("target")}</div>`
          : this.check(rule.id, this.t(rule.id), choice.target === 1, (checked) => update({ target: Number(checked) }))}
        <div>${this.source(rule.source)}</div>
      </li>
    `;
  }

  private estimates(dates: string[]) {
    return html`
      <form class="cluster" @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const date = String(values.get("date"));
        const amount = Number(values.get("stars"));
        this.updateDraft({
          estimates: [...this.draft.estimates.filter((entry) => entry.date !== date), { date, amount }]
            .sort((a, b) => a.date.localeCompare(b.date)),
        });
        (form.elements.namedItem("stars") as HTMLInputElement).value = "";
      }}>
        <label class="field budget-field">
          <span>${this.t("gameDay")}</span>
          <input type="date" name="date" required min=${dates[0]} max=${dates.at(-1)}
            .value=${dates[0]!} />
        </label>
        <label class="field budget-field">
          <span>${this.t("freeStars")}</span>
          <input type="number" name="stars" required min="1" max="1000000000" step="1" />
        </label>
        <button type="submit" class="button button--tonal">${this.t("setEstimate")}</button>
      </form>
      ${this.draft.estimates.length ? html`
        <ul class="budget-entries">
          ${this.draft.estimates.map(({ date, amount }) => html`
            <li data-estimate-date=${date}>
              <div class="budget-entry-head">
                <span>${date} · ${this.num(amount)}</span>
                <button type="button" class="button button--text"
                  aria-label=${`${this.t("remove")} ${date}`}
                  @click=${() => this.updateDraft({ estimates: this.draft.estimates.filter((entry) => entry.date !== date) })}>
                  ${this.t("remove")}
                </button>
              </div>
            </li>
          `)}
        </ul>
      ` : nothing}
    `;
  }

  render() {
    if (!this.month) return nothing;
    const income = monthlyIncome(this.server, this.month, this.draft);
    const { historical, recurring, announcements, byDate, bySource, totals } = income;
    const total = Object.values(totals).reduce((sum, amount) => sum + amount, 0);
    const known = totals.historical + totals.fixed + totals.announced;
    const changed = JSON.stringify(this.draft) !== JSON.stringify(this.applied);
    const canApply = changed && (!!this.applied || (historical ? totals.estimate > 0 : income.hasIncome));
    const columns = historical ? (["historical", "estimate"] as const) : (["fixed", "announced", "estimate"] as const);
    const balanceText = changed && (this.applied || !historical || this.draft.estimates.length)
      ? (this.applied ? "changesPending" : "notApplied")
      : "applied";

    return accordion({
      id: "budget-income-terms",
      label: this.t("title"),
      supportingText: this.t(recurring.length || historical ? "partial" : "pending"),
      metadata: this.num(total),
      expanded: this.open,
      headingLevel: 3,
      onExpandedChange: (open) => {
        this.open = open;
        this.requestUpdate();
      },
      content: html`
        <div class="stack">
          <div class="budget-summary" aria-live="polite">
            <div class="budget-total"><span>${this.t("known")}</span><strong data-income-known>${this.num(known)}</strong></div>
            <div class="budget-total"><span>${this.t("estimate")}</span><strong data-income-estimated>${this.num(totals.estimate)}</strong></div>
          </div>
          ${historical ? html`
            <div class="budget-breakdown">
              <strong>${this.t("historical")}</strong>
              ${["login", "missions", "stamps", "passes", "launchPass", "events", "gifts"].map((id) => html`
                <div class="budget-entry-head"><span>${this.t(id)}</span><span>${this.num(bySource.get(id) ?? 0)}</span></div>
              `)}
              <ul>
                ${["login", "missions", "passes", "events", "gifts", "coverage"].map((key) =>
                  html`<li>${clientText(this.locale, `tools.spendingBudget.balance.${key}`)}</li>`)}
              </ul>
            </div>
          ` : html`
            <div class="budget-breakdown">
              <div class="budget-entry-head"><strong>${this.t("fixed")}</strong><span data-income-fixed>${this.num(totals.fixed)}</span></div>
              ${recurring.length ? html`
                <span class="md-body-small">
                  ${this.t("jpReset")} · <time datetime=${incomeSourceDate}>${incomeSourceDate}</time>
                </span>
                <ul class="budget-entries">
                  ${recurring.map(({ id, source }) => html`
                    <li>
                      <div class="budget-entry-head budget-income-rule">
                        ${this.check(id, this.t(id), this.draft[id], (checked) => this.updateDraft({ [id]: checked }))}
                        <span>${this.num(bySource.get(id) ?? 0)}</span>
                      </div>
                      ${id === "liveStamps"
                        ? this.check("stampStars", this.t("stampStars"), this.draft.stampStars, (checked) =>
                          this.updateDraft({ stampStars: checked }), !this.draft.liveStamps)
                        : nothing}
                      <div>${this.source(source)}</div>
                    </li>
                  `)}
                </ul>
              ` : html`<span>${this.t("pending")}</span>`}
            </div>
            <div class="budget-breakdown">
              <div class="budget-entry-head"><strong>${this.t("announced")}</strong><span data-income-announced>${this.num(totals.announced)}</span></div>
              ${announcements.length ? html`
                <span class="md-body-small">${this.t("claimDay")}</span>
                <ul class="budget-entries">
                  ${announcements.map((rule) => this.campaign(rule, bySource.get(rule.id) ?? 0))}
                </ul>
              ` : html`<span>${this.t("pending")}</span>`}
              <span class="md-body-small">${this.t("coverage")}</span>
            </div>
          `}
          <div class="budget-breakdown">
            <strong>${this.t("estimate")}</strong>
            ${this.estimates([...byDate.keys()])}
          </div>
          <div class="stack">
            <button type="button" class="button button--filled" ?disabled=${!canApply}
              @click=${() => this.apply(this.draft)}>${this.t("apply")}</button>
            <div class="budget-entry-head">
              <span role="status">${this.t(balanceText)}</span>
              ${this.applied ? html`
                <button type="button" class="button button--text" @click=${() => this.apply(null)}>${this.t("undo")}</button>
              ` : nothing}
            </div>
          </div>
          ${accordion({
            id: "budget-income-days",
            label: this.t("byDay"),
            expanded: this.dailyOpen,
            headingLevel: 4,
            onExpandedChange: (open) => {
              this.dailyOpen = open;
              this.requestUpdate();
            },
            content: html`
              <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("byDay")}>
                <table class="data-table">
                  <thead><tr><th scope="col">${this.t("gameDay")}</th>
                    ${columns.map((key) => html`<th scope="col">${this.t(key)}</th>`)}
                  </tr></thead>
                  <tbody>
                    ${[...byDate].map(([date, day]) => html`
                      <tr data-income-day=${date}><th scope="row">${date}</th>
                        ${columns.map((key) => html`<td data-income-kind=${key}>${this.num(day[key])}</td>`)}
                      </tr>
                    `)}
                  </tbody>
                </table>
              </div>
            `,
          })}
        </div>
      `,
    });
  }
}

if (!customElements.get("budget-income")) customElements.define("budget-income", BudgetIncome);
