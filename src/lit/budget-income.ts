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
  initialIncome,
  monthlyIncome,
  readIntlCampaigns,
  type IncomeAnnouncement,
  type IncomeChoice,
  type IncomeSettings,
} from "../lib/budget-income";
import { budgetGameDay } from "../lib/budget-gacha-goal";
import { accordion } from "./ui/accordion";

const localTime = (at: number) => new Date(at + 9 * 3_600_000).toISOString().slice(0, 19);

class BudgetIncome extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    applied: { attribute: false },
    appliedCampaigns: { attribute: false },
  };

  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare applied: IncomeSettings | null;
  declare appliedCampaigns?: Record<string, IncomeChoice>;

  private draft = initialIncome();
  private open = false;
  private dailyOpen = false;
  private campaignsOpen = false;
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
    if (changed.has("server") || changed.has("month") || changed.has("applied") || changed.has("appliedCampaigns")) {
      this.draft = this.applied ?? initialIncome(this.server);
      if (this.server === "intl") this.draft = { ...this.draft, campaigns: this.appliedCampaigns ?? {} };
    }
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
    const timed = rule.startsAt !== undefined && rule.endsAt !== undefined;
    const eligible = choice.target > choice.previous;
    const sourceKey = rule.story ? "maru-points" : rule.id.replace(/^(season-[12]-pass)-lv\d+$/, "$1");
    const title = !timed ? rule.title : rule.story
      ? this.t("intlSources.maru-story") + " · " + this.t(rule.story.extra ? "extraEpisode" : "episode")
        .replace("{n}", this.num(rule.story.episode))
      : this.t("intlSources." + sourceKey) + (rule.level === undefined ? "" : " · Lv." + this.num(rule.level));
    const reward = rule.tiers[0]!.amount;
    const field = (key: "previous" | "target") => html`
      <label class="budget-field">
        <span class="md-label-large">${this.t(timed && key === "previous" ? "previousClaimed" : key)}</span>
        <span class="field"><select name=${`${rule.id}-${key}`}
          @change=${(event: Event) => update({ [key]: Number((event.currentTarget as HTMLSelectElement).value) })}>
          ${tiers.map((tier) => html`
            <option value=${tier} .selected=${live(choice[key] === tier)}>${this.num(tier)} pt</option>
          `)}
        </select></span>
      </label>
    `;
    return html`
      <li data-income-campaign=${rule.id}>
        <div class="budget-entry-head">
          <strong lang=${timed ? this.locale : "ja"}>${title}</strong>
          <span>${timed && amount === 0 ? this.num(reward) + (rule.condition === "points" ? " / " + this.t("tier") : "") : this.num(amount)}</span>
        </div>
        <span class="md-body-small">
          ${rule.story
            ? html`${this.t("unlock")} ${this.num(rule.story.unlockPoints)} pt ·
              ${this.t("storyDuringEvent")} ${this.num(reward)} · ${this.t("storyAfterEvent")} ${this.num(rule.story.afterAmount)}`
            : timed ? html`<time datetime=${new Date(rule.startsAt!).toISOString()}>${localTime(rule.startsAt!).replace("T", " ")}</time> –
              <time datetime=${new Date(rule.endsAt!).toISOString()}>${localTime(rule.endsAt!).replace("T", " ")}</time> · UTC+9`
            : html`${rule.startDay} – ${rule.endDay}
              ${rule.condition === "points" ? html` · ${this.t("pointsDeadline")}` : nothing}`}
        </span>
        ${rule.condition === "points"
          ? html`<div class="cluster">${field("previous")}${field("target")}</div>`
          : this.check(rule.id, timed ? this.t(rule.story ? "firstRead" : "newClaim") : this.t(rule.id),
            choice.target === 1, (checked) => update({ target: Number(checked), ...(checked ? {} : { at: undefined }) }))}
        ${timed ? html`
          <label class="budget-field budget-claim-time">
            <span class="md-label-large">${this.t("plannedClaimAt")}</span>
            <span class="field"><input type="datetime-local" name=${rule.id + "-at"} step="1" min=${localTime(rule.startsAt!)}
              max=${localTime(rule.endsAt!)} required ?disabled=${!eligible}
              .value=${live(choice.at === undefined ? "" : localTime(choice.at))}
              @change=${(event: Event) => {
                const input = event.currentTarget as HTMLInputElement;
                update({ at: input.validity.valid ? Date.parse(input.value + "+09:00") : undefined });
              }} /></span>
          </label>` : nothing}
        <div>${this.source(rule.source)}</div>
      </li>
    `;
  }

  private recurringTimes(dates: string[]) {
    const nextMonth = new Date(Date.parse(dates.at(-1)!) + 86_400_000).toISOString().slice(0, 10);
    return html`
      <form class="cluster" @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        const input = (event.currentTarget as HTMLFormElement).elements.namedItem("recurring-at") as HTMLInputElement;
        const at = Date.parse(input.value + "+09:00");
        const day = budgetGameDay(this.server, at);
        this.updateDraft({ dailyClaimTimes: { ...this.draft.dailyClaimTimes, [day]: at } });
        input.value = "";
      }}>
        <label class="budget-field">
          <span class="md-label-large">${this.t("recurringClaimAt")}</span>
          <span class="field"><input type="datetime-local" name="recurring-at" step="1" required
            min=${dates[0] + "T04:00"} max=${nextMonth + "T03:59:59"} /></span>
        </label>
        <button type="submit" class="button button--tonal">${this.t("setTime")}</button>
      </form>
      <ul class="budget-entries" ?hidden=${!Object.keys(this.draft.dailyClaimTimes).length}>
        ${Object.entries(this.draft.dailyClaimTimes).sort(([a], [b]) => a.localeCompare(b)).map(([day, at]) => html`
          <li data-recurring-day=${day}>
            <div class="budget-entry-head">
              <span>${day} · <time datetime=${new Date(at).toISOString()}>${localTime(at).replace("T", " ")}</time></span>
              <button type="button" class="button button--text" aria-label=${this.t("removeTime") + " " + day}
                @click=${() => {
                  const next = { ...this.draft.dailyClaimTimes };
                  delete next[day];
                  this.updateDraft({ dailyClaimTimes: next });
                }}>${this.t("removeTime")}</button>
            </div>
          </li>
        `)}
      </ul>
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
        const time = values.get("estimate-time");
        const instant = time ? Date.parse(date + "T" + time + "+09:00") : undefined;
        const at = instant !== undefined && budgetGameDay(this.server, instant) < date ? instant + 86_400_000 : instant;
        this.updateDraft({
          estimates: [...this.draft.estimates.filter((entry) => entry.date !== date),
            { date, amount, ...(at === undefined ? {} : { at }) }]
            .sort((a, b) => a.date.localeCompare(b.date)),
        });
        (form.elements.namedItem("stars") as HTMLInputElement).value = "";
        const timeField = form.elements.namedItem("estimate-time") as HTMLInputElement | null;
        if (timeField) timeField.value = "";
      }}>
        <label class="budget-field">
          <span class="md-label-large">${this.t("gameDay")}</span>
          <span class="field"><input type="date" name="date" required min=${dates[0]} max=${dates.at(-1)}
            .value=${dates[0]!} /></span>
        </label>
        <label class="budget-field">
          <span class="md-label-large">${this.t("freeStars")}</span>
          <span class="field"><input type="number" name="stars" required min="1" max="1000000000" step="1" /></span>
        </label>
        ${this.server === "intl" ? html`
          <label class="budget-field">
            <span class="md-label-large">${this.t("estimateTime")}</span>
            <span class="field"><input type="time" name="estimate-time" step="1" /></span>
          </label>` : nothing}
        <button type="submit" class="button button--tonal">${this.t("setEstimate")}</button>
      </form>
      ${this.draft.estimates.length ? html`
        <ul class="budget-entries">
          ${this.draft.estimates.map(({ date, amount, at }) => html`
            <li data-estimate-date=${date}>
              <div class="budget-entry-head">
                <span>${date} · ${this.num(amount)}${at === undefined ? nothing : html`
                  · <time datetime=${new Date(at).toISOString()}>${localTime(at).replace("T", " ")}</time>`}</span>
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
    const intl = this.server === "intl";
    const campaigns = intl ? readIntlCampaigns(this.draft.campaigns) : undefined;
    const income = monthlyIncome(this.server, this.month, this.draft, campaigns);
    const { historical, recurring, announcements, byDate, bySource, totals, sourceDate } = income;
    const total = Object.values(totals).reduce((sum, amount) => sum + amount, 0);
    const known = totals.historical + totals.fixed + totals.announced;
    const applied = intl
      ? { ...(this.applied ?? initialIncome(this.server)), campaigns: this.appliedCampaigns ?? {} }
      : this.applied;
    const selected = intl ? { ...this.draft, campaigns: campaigns! } : this.draft;
    const campaignChanged = intl && JSON.stringify(campaigns) !== JSON.stringify(this.appliedCampaigns ?? {});
    const missingClaimTime = intl && Object.entries(this.draft.campaigns).some(([id, choice]) =>
      choice.target > choice.previous && !Object.hasOwn(campaigns!, id));
    const changed = JSON.stringify(selected) !== JSON.stringify(applied);
    const canApply = changed && !missingClaimTime && (!!this.applied || campaignChanged ||
      (historical ? totals.estimate > 0 : income.hasIncome));
    const columns = historical ? (["historical", "estimate"] as const) : (["fixed", "announced", "estimate"] as const);
    const hasApplied = this.applied || (intl && totals.announced > 0 && !campaignChanged);
    const balanceText = changed && (hasApplied || !historical || this.draft.estimates.length)
      ? (hasApplied ? "changesPending" : "notApplied")
      : hasApplied || historical ? "applied" : "notApplied";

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
                  ${this.t(intl ? "intlReset" : "jpReset")} · <time datetime=${sourceDate}>${sourceDate}</time>
                </span>
                <ul class="budget-entries">
                  ${recurring.map(({ id, source }) => html`
                    <li>
                      <div class="budget-entry-head budget-income-rule">
                        ${this.check(id, this.t(intl && id === "dailyMissions" ? "intlDailyMissions" : id), this.draft[id], (checked) => this.updateDraft({ [id]: checked }))}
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
                ${intl ? this.recurringTimes([...byDate.keys()]) : nothing}
              ` : html`<span>${this.t("pending")}</span>`}
            </div>
            <div class="budget-breakdown">
              ${intl ? accordion({
                id: "budget-income-campaigns",
                label: this.t("announced"),
                metadata: html`<span data-income-announced>${this.num(totals.announced)}</span>`,
                expanded: this.campaignsOpen,
                headingLevel: 4,
                onExpandedChange: (open) => {
                  this.campaignsOpen = open;
                  this.requestUpdate();
                },
                content: html`
                  ${announcements.length ? html`
                    <ul class="budget-entries">
                      ${announcements.map((rule) => this.campaign(rule, bySource.get(rule.id) ?? 0))}
                    </ul>` : html`<span>${this.t("pending")}</span>`}
                `,
              }) : html`
                <div class="budget-entry-head"><strong>${this.t("announced")}</strong><span data-income-announced>${this.num(totals.announced)}</span></div>
                ${announcements.length ? html`
                  <span class="md-body-small">${this.t("claimDay")}</span>
                  <ul class="budget-entries">
                    ${announcements.map((rule) => this.campaign(rule, bySource.get(rule.id) ?? 0))}
                  </ul>
                ` : html`<span>${this.t("pending")}</span>`}
              `}
              <span class="md-body-small">${this.t("coverage")}</span>
            </div>
          `}
          <div class="budget-breakdown">
            <strong>${this.t("estimate")}</strong>
            ${this.estimates([...byDate.keys()])}
          </div>
          <div class="stack">
            <button type="button" class="button button--filled" ?disabled=${!canApply}
              @click=${() => this.apply(selected)}>${this.t("apply")}</button>
            <div class="budget-entry-head">
              <span role="status">${this.t(missingClaimTime ? "claimTimeNeeded" : balanceText)}</span>
              ${(this.applied || (intl && totals.announced > 0)) ? html`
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
