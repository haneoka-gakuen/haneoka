// L3 — GEB
// Input: The server’s published reward catalog, game month and saved income choices.
// Output: Editable reward conditions, manual income and daily totals.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Emits the chosen scenario to the balance component for persistence.
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import { pickerField } from "./ui/date-field";
import "@material/web/checkbox/checkbox.js";
import type { MdCheckbox } from "@material/web/checkbox/checkbox.js";
import "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/select-option.js";
import "@material/web/select/outlined-select.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { clientText } from "../i18n/client";
import { labelled, separator } from "../lib/natural-text";
import type { Locale } from "../i18n/locales";
import {
  emptyIncomeCatalog,
  incomeCategories,
  initialIncome,
  monthlyIncome,
  readCampaigns,
  type IncomeAnnouncement,
  type IncomeCatalog,
  type IncomeChoice,
  type IncomeSettings,
} from "../lib/budget-income";
import { budgetDayStart, budgetGameDay } from "../lib/budget-gacha-goal";
import { accordion } from "./ui/accordion";

const localTime = (at: number) => new Date(at + 9 * 3_600_000).toISOString().slice(0, 19);

class BudgetIncome extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    catalog: { attribute: false },
    applied: { attribute: false },
    appliedCampaigns: { attribute: false },
  };

  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare catalog?: IncomeCatalog;
  declare applied: IncomeSettings | null;
  declare appliedCampaigns?: Record<string, IncomeChoice>;

  private draft = initialIncome();
  private open = false;
  private dailyOpen = false;
  private campaignsOpen = false;
  private storiesOpen = false;
  private storySource = "";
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
    if (["server", "month", "catalog", "applied", "appliedCampaigns"].some((key) => changed.has(key))) {
      this.draft = this.currentSettings();
    }
  }

  private currentSettings(): IncomeSettings {
    return {
      ...(this.applied ?? initialIncome(this.server)),
      campaigns: { ...this.applied?.campaigns, ...this.appliedCampaigns },
    };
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
        <md-checkbox touch-target="wrapper" name=${name} .checked=${live(checked)} ?disabled=${disabled}
          @change=${(event: Event) => onChange((event.currentTarget as MdCheckbox).checked)}></md-checkbox>
        <span>${label}</span>
      </label>
    `;
  }

  private claimWindow(rule: IncomeAnnouncement) {
    const date = (at: number) => html`<time datetime=${new Date(at).toISOString()}>${localTime(at).replace("T", " ").slice(0, -3)}</time>`;
    return html`<div class="md-body-small">${date(rule.startsAt)} – ${date(rule.endsAt!)} UTC+9</div>`;
  }

  private campaign(rule: IncomeAnnouncement, groupTitle: boolean) {
    const choice = this.draft.campaigns[rule.id] ?? { previous: 0, target: 0 };
    const update = (patch: Partial<IncomeChoice>) => {
      this.updateDraft({ campaigns: { ...this.draft.campaigns, [rule.id]: { ...choice, ...patch } } });
    };
    const tiers = [0, ...rule.tiers.map(({ threshold }) => threshold)];
    const active = choice.target > choice.previous;
    const storyDuring = rule.story && (choice.at ?? budgetDayStart(this.server, this.month + "-01")) <= rule.story.eventEndsAt;
    const amount = rule.story && !storyDuring ? rule.story.afterAmount : rule.tiers.reduce((total, tier) => total + (rule.condition !== "points" ||
      (tier.threshold > choice.previous && tier.threshold <= choice.target) ? tier.amount : 0), 0);
    const field = (key: "previous" | "target") => html`
      <md-outlined-select label=${this.t(key)} .value=${String(choice[key])} name=${`${rule.id}-${key}`}
          @change=${(event: Event) => update({ [key]: Number((event.currentTarget as MdOutlinedSelect).value) })}>
          ${tiers.map((tier) => html`
            <md-select-option value=${tier}><span slot="headline">${this.num(tier)} pt</span></md-select-option>
          `)}
        </md-outlined-select>
    `;
    return html`
      <li data-income-campaign=${rule.id} class="stack stack--tight">
        <div class="budget-entry-head">
          ${groupTitle ? html`<a href=${rule.source} data-astro-reload>${rule.title}</a>`
            : html`<span>${this.t("level")} ${this.num(rule.level!)}</span>`}
          <strong>${this.num(amount)} ${this.t("freeStars")}</strong>
        </div>
        ${groupTitle && !rule.story ? this.claimWindow(rule) : nothing}
        ${storyDuring && rule.story!.unlockPoints > 0 ? html`<span>${this.num(rule.story!.unlockPoints)} pt</span>` : nothing}
        ${rule.condition === "points"
          ? html`<div class="cluster">${field("previous")}${field("target")}</div>`
          : this.check(rule.id, this.t(rule.condition === "claim" ? "eligible" : rule.story ? "firstRead" : "completed"),
            active, (checked) => update({ target: Number(checked), ...(checked ? {} : { at: undefined }) }))}
          <div class="budget-claim-time">${pickerField(this.t("claimAt"), html`<input aria-label=${this.t("claimAt")} type="datetime-local" name=${rule.id + "-at"} step="1" min=${localTime(rule.startsAt)}
              max=${ifDefined(rule.endsAt === undefined ? undefined : localTime(rule.endsAt))} required ?disabled=${!active}
              .value=${live(choice.at === undefined ? "" : localTime(choice.at))}
              @change=${(event: Event) => {
                const input = event.currentTarget as HTMLInputElement;
                update({ at: input.validity.valid ? Date.parse(input.value + "+09:00") : undefined });
              }} />`)}</div>
      </li>
    `;
  }

  private campaignList(rules: IncomeAnnouncement[]) {
    const groups = Map.groupBy(rules, (rule) => rule.source);
    return html`<div class="stack">
      ${[...groups.values()].map((group) => html`
        <div class="stack stack--tight">
          ${group[0].condition === "level" ? html`
            <a href=${group[0].source} data-astro-reload>${group[0].title}</a>
            ${this.claimWindow(group[0])}
          ` : nothing}
          <ul class="budget-entries">${group.map((rule) => this.campaign(rule, rule.condition !== "level"))}</ul>
        </div>
      `)}
    </div>`;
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
        ${pickerField(this.t("recurringClaimAt"), html`<input aria-label=${this.t("recurringClaimAt")} type="datetime-local" name="recurring-at" step="1" required
            min=${localTime(budgetDayStart(this.server, dates[0]!))} max=${localTime(budgetDayStart(this.server, nextMonth) - 1000)} />`)}
        <button type="submit" class="button button--tonal">${this.t("setTime")}</button>
      </form>
      <ul class="budget-entries" ?hidden=${!Object.keys(this.draft.dailyClaimTimes).length}>
        ${Object.entries(this.draft.dailyClaimTimes).sort(([a], [b]) => a.localeCompare(b)).map(([day, at]) => html`
          <li data-recurring-day=${day}>
            <div class="budget-entry-head">
              <span>${day}${separator(this.locale)}<time datetime=${new Date(at).toISOString()}>${localTime(at).replace("T", " ")}</time></span>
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
        (form.elements.namedItem("stars") as MdOutlinedTextField).value = "";
        const timeField = form.elements.namedItem("estimate-time") as HTMLInputElement | null;
        if (timeField) timeField.value = "";
      }}>
        ${pickerField(this.t("gameDay"), html`<input aria-label=${this.t("gameDay")} type="date" name="date" required min=${dates[0]} max=${dates.at(-1)}
            .value=${dates[0]!} />`)}
        <md-outlined-text-field label=${this.t("freeStars")} type="number" name="stars" required min="1" max="1000000000" step="1"></md-outlined-text-field>
        ${pickerField(this.t("estimateTime"), html`<input aria-label=${this.t("estimateTime")} type="time" name="estimate-time" step="1" />`)}
        <button type="submit" class="button button--tonal">${this.t("setEstimate")}</button>
      </form>
      ${this.draft.estimates.length ? html`
        <ul class="budget-entries">
          ${this.draft.estimates.map(({ date, amount, at }) => html`
            <li data-estimate-date=${date}>
              <div class="budget-entry-head">
                <span>${labelled(date, this.num(amount), this.locale)}${at === undefined ? nothing : html`
                  ${separator(this.locale)}<time datetime=${new Date(at).toISOString()}>${localTime(at).replace("T", " ")}</time>`}</span>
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
    const catalog = this.catalog ?? emptyIncomeCatalog;
    const campaigns = readCampaigns(this.draft.campaigns, catalog);
    const income = monthlyIncome(this.server, this.month, this.draft, catalog, campaigns);
    const { recurring, stamps, announcements, byDate, bySource, totals } = income;
    const regular = monthlyIncome(this.server, this.month, {
      ...initialIncome(this.server), regularLogin: true, dailyMissions: true, dailyLb: true, liveStamps: true,
    }, catalog);
    const total = Object.values(totals).reduce((sum, amount) => sum + amount, 0);
    const selected = { ...this.draft, campaigns };
    const missingClaimTime = announcements.some(({ id }) => {
      const choice = this.draft.campaigns[id];
      return choice && choice.target > choice.previous && !campaigns[id];
    });
    const hasApplied = !!this.applied || Object.values(this.appliedCampaigns ?? {}).some((choice) =>
      choice.at !== undefined && budgetGameDay(this.server, choice.at).startsWith(this.month + "-"));
    const campaignChanged = JSON.stringify(campaigns) !== JSON.stringify(this.currentSettings().campaigns);
    const canApply = !missingClaimTime && (campaignChanged || (this.applied
      ? JSON.stringify(selected) !== JSON.stringify(this.currentSettings())
      : income.hasIncome));
    const limited = announcements.filter((rule) => !rule.story);
    const stories = Map.groupBy(announcements.filter((rule) => rule.story), (rule) => rule.source);
    const storySource = stories.has(this.storySource) ? this.storySource : stories.keys().next().value;
    const daily = [...Map.groupBy(recurring, (rule) => rule.id).values()].map((rules) => rules.at(-1)!);

    return accordion({
      id: "budget-income-terms",
      label: this.t("title"),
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
            <div class="budget-total"><span>${this.t("known")}</span><strong data-income-known>${this.num(totals.fixed + totals.announced)}</strong></div>
            <div class="budget-total"><span>${this.t("estimate")}</span><strong data-income-estimated>${this.num(totals.estimate)}</strong></div>
          </div>
          ${daily.length || stamps ? html`
            <div class="budget-breakdown">
              <div class="budget-entry-head"><strong>${this.t("fixed")}</strong><span data-income-fixed>${this.num(regular.totals.fixed)}</span></div>
              <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("fixed")}>
                <table class="data-table data-table--numeric data-table--fit budget-income-sources">
                  <thead><tr><th scope="col">${this.t("source")}</th>
                    <th scope="col" class="is-numeric">${this.t("available")}</th>
                    <th scope="col" class="is-numeric">${this.t("planned")}</th>
                  </tr></thead>
                  <tbody>
                    ${daily.map(({ id, title, source }) => html`
                      <tr>
                        <th scope="row">${this.check(id, title, this.draft[id], (checked) => this.updateDraft({ [id]: checked }))}</th>
                        <td class="is-numeric"><a class="button button--text" href=${source} data-astro-reload
                          aria-label=${this.t("source") + " " + title}>${this.num(regular.bySource.get(id) ?? 0)}</a></td>
                        <td class="is-numeric">${this.num(bySource.get(id) ?? 0)}</td>
                      </tr>
                    `)}
                    ${stamps ? html`
                      <tr>
                        <th scope="row">
                          ${this.check("liveStamps", this.t("liveStamps"), this.draft.liveStamps, (checked) => this.updateDraft({ liveStamps: checked }))}
                          ${this.check("stampStars", this.t("stampStars"), this.draft.stampStars, (checked) =>
                            this.updateDraft({ stampStars: checked }), !this.draft.liveStamps)}
                        </th>
                        <td class="is-numeric"><a class="button button--text" href=${stamps.source} data-astro-reload
                          aria-label=${this.t("source") + " " + this.t("liveStamps")}>${this.num(regular.bySource.get("liveStamps") ?? 0)}</a></td>
                        <td class="is-numeric">${this.num(bySource.get("liveStamps") ?? 0)}</td>
                      </tr>
                    ` : nothing}
                  </tbody>
                </table>
              </div>
              ${daily.length ? this.recurringTimes([...byDate.keys()]) : nothing}
            </div>
          ` : nothing}
          ${limited.length ? accordion({
            id: "budget-income-campaigns",
            label: this.t("announced"),
            metadata: html`<span data-income-announced>${this.num(limited.reduce((sum, rule) => sum + (bySource.get(rule.id) ?? 0), 0))}</span>`,
            expanded: this.campaignsOpen,
            headingLevel: 4,
            onExpandedChange: (open) => {
              this.campaignsOpen = open;
              this.requestUpdate();
            },
            content: this.campaignList(limited),
          }) : nothing}
          ${storySource ? accordion({
            id: "budget-income-stories",
            label: this.t("storyRewards"),
            metadata: this.num([...stories.values()].flat().reduce((sum, rule) => sum + (bySource.get(rule.id) ?? 0), 0)),
            expanded: this.storiesOpen,
            headingLevel: 4,
            onExpandedChange: (open) => {
              this.storiesOpen = open;
              this.requestUpdate();
            },
            content: html`
              <div class="stack">
                <md-outlined-select label=${clientText(this.locale, "tools.spendingBudget.eventTarget")} .value=${storySource} name="story-reward-event" @change=${(event: Event) => {
                    this.storySource = (event.currentTarget as MdOutlinedSelect).value;
                    this.requestUpdate();
                  }}>
                    ${[...stories].map(([source, rules]) => html`
                      <md-select-option value=${source}><span slot="headline">${rules[0].story!.eventTitle}</span></md-select-option>
                    `)}
                  </md-outlined-select>
                <ul class="budget-entries">${stories.get(storySource)!.map((rule) => this.campaign(rule, true))}</ul>
              </div>
            `,
          }) : nothing}
          <div class="budget-breakdown">
            <strong>${this.t("estimate")}</strong>
            ${this.estimates([...byDate.keys()])}
          </div>
          <div class="cluster">
            <button type="button" class="button button--filled" ?disabled=${!canApply}
              @click=${() => this.apply(selected)}>${this.t("apply")}</button>
            ${hasApplied ? html`
              <button type="button" class="button button--text" @click=${() => this.apply(null)}>${this.t("undo")}</button>
            ` : nothing}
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
                    ${incomeCategories.map((key) => html`<th scope="col">${this.t(key)}</th>`)}
                  </tr></thead>
                  <tbody>
                    ${[...byDate].map(([date, day]) => html`
                      <tr data-income-day=${date}><th scope="row">${date}</th>
                        ${incomeCategories.map((key) => html`<td data-income-kind=${key}>${this.num(day[key])}</td>`)}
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
