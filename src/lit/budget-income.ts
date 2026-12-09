// L3 — GEB
// Input: The server’s published reward catalog, game month and saved income choices.
// Output: Editable login progress, planned and claimed LIVE Stamp rewards, manual income and daily totals.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Emits the chosen scenario to the balance component for persistence.
import { formatCalendarDay, formatDate } from "../lib/date-format";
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
import { separator } from "../lib/natural-text";
import type { Locale } from "../i18n/locales";
import {
  emptyIncomeCatalog,
  followingBudgetMonth,
  incomeCategories,
  initialIncome,
  matchesStampSlot,
  monthlyIncome,
  readCampaigns,
  startDashDeadline,
  startDashIssue,
  updateStampMonths,
  type IncomeAnnouncement,
  type IncomeCatalog,
  type IncomeChoice,
  type IncomeSettings,
  type StartDashIncome,
  type StartDashPlan,
  type StampReceipt,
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
    appliedStartDash: { attribute: false },
    appliedStampReceipts: { attribute: false },
    followingStampReceipts: { attribute: false },
  };

  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare catalog?: IncomeCatalog;
  declare applied: IncomeSettings | null;
  declare appliedCampaigns?: Record<string, IncomeChoice>;
  declare appliedStartDash?: StartDashPlan;
  declare appliedStampReceipts?: StampReceipt[];
  declare followingStampReceipts?: StampReceipt[];

  private draft = initialIncome();
  private open = false;
  private dailyOpen = false;
  private stampsOpen = false;
  private editingStamp?: { id: string; claimed: boolean };
  private campaignsOpen = false;
  private startDashOpen = false;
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
    if (["server", "month", "catalog", "applied", "appliedCampaigns", "appliedStartDash", "appliedStampReceipts"]
      .some((key) => changed.has(key))) {
      this.draft = this.currentSettings();
      this.editingStamp = undefined;
    }
  }

  private currentSettings(): IncomeSettings {
    return {
      ...(this.applied ?? initialIncome(this.server)),
      campaigns: { ...this.applied?.campaigns, ...this.appliedCampaigns },
      startDash: this.appliedStartDash,
      stampReceipts: this.appliedStampReceipts ?? [],
    };
  }

  private t(key: string, params?: Record<string, string | number>) {
    return clientText(this.locale, `tools.spendingBudget.income.${key}`, undefined, params);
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
    const date = (at: number) => html`<time datetime=${new Date(at).toISOString()}>${formatDate(this.locale, at, { time: true })}</time>`;
    return html`<div class="md-body-small">${date(rule.startsAt)} – ${date(rule.endsAt!)}</div>`;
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

  private startDash(rule: StartDashIncome, monthlyAmount: number) {
    const plan: StartDashPlan = this.draft.startDash ?? { claimed: 0, claims: {} };
    const update = (patch: Partial<StartDashPlan>) => {
      const next = { ...plan, ...patch };
      this.updateDraft({ startDash: next.tutorialAt !== undefined || next.claimed || Object.keys(next.claims).length ? next : undefined });
    };
    return accordion({
      id: "budget-income-start-dash",
      label: rule.title,
      metadata: this.num(monthlyAmount),
      expanded: this.startDashOpen,
      headingLevel: 4,
      onExpandedChange: (open) => {
        this.startDashOpen = open;
        this.requestUpdate();
      },
      content: html`
        <div class="stack">
          <div class="budget-entry-head">
            <span>${this.t("tutorialWindow", { days: rule.slots.length })}</span>
            <a class="button button--text" href=${rule.source} data-astro-reload>${this.t("source")}</a>
          </div>
          <div class="budget-claim-time">${pickerField(this.t("tutorialAt"), html`<input aria-label=${this.t("tutorialAt")} type="datetime-local" name="start-dash-tutorial" step="1"
              ?required=${Object.keys(plan.claims).length > 0}
              min=${localTime(rule.startsAt)} max=${ifDefined(rule.endsAt === undefined ? undefined : localTime(rule.endsAt))}
              .value=${live(plan.tutorialAt === undefined ? "" : localTime(plan.tutorialAt))}
              @change=${(event: Event) => {
                const value = (event.currentTarget as HTMLInputElement).value;
                const at = Date.parse(value + "+09:00");
                update({ tutorialAt: Number.isFinite(at) ? at : undefined });
              }} />`, { required: Object.keys(plan.claims).length > 0 })}</div>
          <md-outlined-select label=${this.t("claimedDays")} .value=${String(plan.claimed)} name="start-dash-claimed"
              @change=${(event: Event) => {
                const claimed = Number((event.currentTarget as MdOutlinedSelect).value);
                const claims = Object.fromEntries(Object.entries(plan.claims).filter(([day]) => Number(day) > claimed));
                update({ claimed, claims });
              }}>
              ${[0, ...rule.slots.map((slot) => slot.day)].map((day) => html`
                <md-select-option value=${day}><span slot="headline">${this.num(day)}</span></md-select-option>
              `)}
            </md-outlined-select>
          <ul class="budget-entries">
            ${rule.slots.filter((slot) => slot.amount > 0).map(({ day, amount }) => {
              const checked = Object.hasOwn(plan.claims, day);
              const at = plan.claims[day];
              const label = this.t("loginDay", { day });
              const claimed = day <= plan.claimed;
              return html`
                <li>
                  <div class="budget-entry-head">
                    ${this.check(`start-dash-${day}`, label, checked, (enabled) => {
                      const claims = { ...plan.claims };
                      if (enabled) claims[day] = null;
                      else delete claims[day];
                      update({ claims });
                    }, claimed)}
                    <strong>${this.num(amount)} ${this.t("freeStars")}</strong>
                  </div>
                  ${claimed ? html`<span class="md-body-small">${this.t("alreadyClaimed")}</span>` : html`
                    <div class="budget-claim-time">${pickerField(this.t("claimAt"), html`<input type="datetime-local" name=${`start-dash-${day}-at`} step="1"
                        aria-label=${`${label}${separator(this.locale)}${this.t("claimAt")}`} required ?disabled=${!checked}
                        min=${localTime(plan.tutorialAt ?? rule.startsAt)}
                        max=${ifDefined(plan.tutorialAt === undefined
                          ? rule.endsAt === undefined ? undefined : localTime(rule.endsAt)
                          : localTime(startDashDeadline(rule, plan.tutorialAt)))}
                        .value=${live(at == null ? "" : localTime(at))}
                        @change=${(event: Event) => {
                          const value = (event.currentTarget as HTMLInputElement).value;
                          const at = Date.parse(value + "+09:00");
                          update({ claims: { ...plan.claims, [day]: Number.isFinite(at) ? at : null } });
                        }} />`, { disabled: !checked, required: true })}</div>
                  `}
                </li>
              `;
            })}
          </ul>
        </div>`,
    });
  }

  private async applyDraft(selected: IncomeSettings, rule?: StartDashIncome) {
    const issue = rule && selected.startDash && startDashIssue(rule, selected.startDash);
    if (!issue) {
      this.apply(selected);
      return;
    }
    this.startDashOpen = true;
    this.requestUpdate();
    await this.updateComplete;
    const name = issue.day ? `start-dash-${issue.day}-at`
      : issue.kind === "tutorial" ? "start-dash-tutorial" : "start-dash-claimed";
    const field = this.querySelector<HTMLInputElement | MdOutlinedSelect>(`[name="${name}"]`);
    if (field) {
      if (issue.kind === "order") field.setCustomValidity(this.t("loginOrder"));
      if (issue.kind === "window") field.setCustomValidity(this.t("loginWindowError"));
      field.reportValidity();
      field.setCustomValidity("");
    }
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
              <span>${formatCalendarDay(this.locale, day)}${separator(this.locale)}<time datetime=${new Date(at).toISOString()}>${formatDate(this.locale, at, { time: true })}</time></span>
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

  private async editStamp(receipt: StampReceipt, claimed: boolean) {
    this.editingStamp = { id: receipt.id, claimed };
    this.requestUpdate();
    await this.updateComplete;
    this.querySelector<HTMLInputElement>('[name="stamp-confirm-at"]')?.focus();
  }

  private recordStamp(input: HTMLInputElement, step: number, amount: number, claimed: boolean, previous?: StampReceipt) {
    const at = Date.parse(input.value + "+09:00");
    const receipts = this.draft.stampReceipts;
    const existing = receipts.find((entry) =>
      entry.id !== previous?.id && matchesStampSlot(this.server, entry, step, at, claimed));
    const error = claimed && at > Date.now() ? "stampFutureClaim"
      : previous?.claimed && existing?.claimed ? "stampAlreadyRecorded" : undefined;
    if (error) {
      input.setCustomValidity(this.t(error));
      input.reportValidity();
      input.setCustomValidity("");
      return false;
    }
    const receipt: StampReceipt = existing?.claimed ? existing : {
      id: previous?.id ?? existing?.id ?? crypto.randomUUID(),
      step, at, amount: previous?.amount ?? existing?.amount ?? amount, claimed,
    };
    this.editingStamp = undefined;
    this.updateDraft({
      stampReceipts: [...receipts.filter((entry) => entry !== previous && entry !== existing), receipt]
        .sort((a, b) => a.at - b.at || a.step - b.step),
    });
    return true;
  }

  private stampReceipts(stamps: IncomeCatalog["stamps"], dates: string[]) {
    const stepLabel = (step: number) => this.t("stampStep", { step });
    const amountLabel = (amount: number) => `${this.num(amount)} ${this.t("freeStars")}`;
    const monthTotal = this.draft.stampReceipts.reduce((sum, { amount, at, claimed }) =>
      sum + (claimed && localTime(at).startsWith(this.month + "-") ? amount : 0), 0);
    return html`
      <div class="stack">
        <div class="budget-entry-head">
          <strong>${this.t("stampMonthTotal")}</strong>
          <span data-stamp-month-total>${this.num(monthTotal)}</span>
        </div>
        ${stamps ? html`
          <div class="cluster"><a class="button button--text" href=${stamps.source} data-astro-reload>${this.t("source")}</a></div>
          <form class="cluster" data-stamp-form @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            const form = event.currentTarget as HTMLFormElement;
            const values = new FormData(form);
            const slot = stamps.slots.find(({ step }) => step === Number(values.get("stamp-step")));
            const input = form.elements.namedItem("stamp-at") as HTMLInputElement;
            if (slot && this.recordStamp(input, slot.step, slot.amount, values.get("stamp-status") === "claimed")) form.reset();
          }}>
            <md-outlined-select label=${this.t("stampReward")} name="stamp-step" required>
              <md-select-option value="" selected><span slot="headline">—</span></md-select-option>
              ${stamps.slots.map(({ step, amount, optional }) => html`
                <md-select-option value=${step}><span slot="headline">${stepLabel(step)}${separator(this.locale)}${amountLabel(amount)}${optional ? separator(this.locale) + this.t("stampStars") : ""}</span></md-select-option>
              `)}
            </md-outlined-select>
            ${pickerField(this.t("claimAt"), html`<input aria-label=${this.t("claimAt")} type="datetime-local" name="stamp-at" required step="1"
                min=${dates[0] + "T00:00:00"} max=${dates.at(-1) + "T23:59:59"} />`, { required: true })}
            <md-outlined-select label=${this.t("stampStatus")} name="stamp-status">
              <md-select-option value="planned" selected><span slot="headline">${this.t("stampPlanned")}</span></md-select-option>
              <md-select-option value="claimed"><span slot="headline">${this.t("alreadyClaimed")}</span></md-select-option>
            </md-outlined-select>
            <button type="submit" class="button button--tonal">${this.t("setEstimate")}</button>
          </form>
        ` : nothing}
        ${this.draft.stampReceipts.length ? html`
          <ul class="budget-entries">
            ${this.draft.stampReceipts.map((receipt) => html`
              <li data-stamp-receipt data-stamp-id=${receipt.id} data-stamp-status=${receipt.claimed ? "claimed" : "planned"}>
                <div class="budget-entry-head">
                  <span>${stepLabel(receipt.step)}${separator(this.locale)}${amountLabel(receipt.amount)}${separator(this.locale)}
                    <time datetime=${new Date(receipt.at).toISOString()}>${formatDate(this.locale, receipt.at, { time: true })}</time>${separator(this.locale)}
                    ${this.t(receipt.claimed ? "alreadyClaimed" : "stampPlanned")}</span>
                  ${this.editingStamp?.id !== receipt.id ? html`
                    <button type="button" class="button button--text" data-stamp-edit
                      @click=${() => this.editStamp(receipt, receipt.claimed)}>${this.t("stampAdjustTime")}</button>
                    ${!receipt.claimed ? html`
                      <button type="button" class="button button--text" data-stamp-confirm
                        @click=${() => this.editStamp(receipt, true)}>${this.t("stampConfirm")}</button>
                    ` : nothing}
                  ` : nothing}
                  <button type="button" class="button button--text" data-stamp-remove
                    aria-label=${`${this.t("remove")}${separator(this.locale)}${stepLabel(receipt.step)}${separator(this.locale)}${formatDate(this.locale, receipt.at, { time: true })}`}
                    @click=${() => this.updateDraft({ stampReceipts: this.draft.stampReceipts.filter((entry) => entry !== receipt) })}>
                    ${this.t("remove")}
                  </button>
                </div>
                ${this.editingStamp?.id === receipt.id ? html`
                  <form class="cluster" data-stamp-edit-form data-stamp-confirm-form @submit=${(event: SubmitEvent) => {
                    event.preventDefault();
                    const form = event.currentTarget as HTMLFormElement;
                    const input = form.elements.namedItem("stamp-confirm-at") as HTMLInputElement;
                    const claimed = receipt.claimed || new FormData(form).get("stamp-edit-status") === "claimed";
                    this.recordStamp(input, receipt.step, receipt.amount, claimed, receipt);
                  }}>
                    ${pickerField(this.t("claimAt"), html`<input aria-label=${this.t("claimAt")} name="stamp-confirm-at" type="datetime-local" required step="1"
                        .value=${localTime(receipt.at)} />`, { required: true })}
                    <md-outlined-select label=${this.t("stampStatus")} name="stamp-edit-status" ?disabled=${receipt.claimed}
                      .value=${this.editingStamp.claimed ? "claimed" : "planned"}>
                      <md-select-option value="planned"><span slot="headline">${this.t("stampPlanned")}</span></md-select-option>
                      <md-select-option value="claimed"><span slot="headline">${this.t("alreadyClaimed")}</span></md-select-option>
                    </md-outlined-select>
                    <button class="button button--tonal" type="submit">${clientText(this.locale, "common.actions.done")}</button>
                    <button class="button button--text" type="button" @click=${() => {
                      this.editingStamp = undefined;
                      this.requestUpdate();
                    }}>${clientText(this.locale, "common.actions.cancel")}</button>
                  </form>
                ` : nothing}
              </li>
            `)}
          </ul>
        ` : nothing}
      </div>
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
          estimates: [...this.draft.estimates,
            { date, amount, name: String(values.get("source") ?? "").trim(), ...(at === undefined ? {} : { at }) }]
            .sort((a, b) => a.date.localeCompare(b.date)),
        });
        (form.elements.namedItem("stars") as MdOutlinedTextField).value = "";
        (form.elements.namedItem("source") as MdOutlinedTextField).value = "";
        const timeField = form.elements.namedItem("estimate-time") as HTMLInputElement | null;
        if (timeField) timeField.value = "";
      }}>
        ${pickerField(this.t("gameDay"), html`<input aria-label=${this.t("gameDay")} type="date" name="date" required min=${dates[0]} max=${dates.at(-1)}
            .value=${dates[0]!} />`)}
        <md-outlined-text-field label=${this.t("source")} name="source" maxlength="80"></md-outlined-text-field>
        <md-outlined-text-field label=${this.t("freeStars")} type="number" name="stars" required min="1" max="1000000000" step="1"></md-outlined-text-field>
        ${pickerField(this.t("estimateTime"), html`<input aria-label=${this.t("estimateTime")} type="time" name="estimate-time" step="1" />`)}
        <button type="submit" class="button button--tonal">${this.t("setEstimate")}</button>
      </form>
      ${this.draft.estimates.length ? html`
        <ul class="budget-entries">
          ${this.draft.estimates.map(({ date, amount, at, name }, index) => html`
            <li data-estimate-date=${date}>
              <div class="budget-entry-head">
                <span>${name ? html`${name}${separator(this.locale)}` : nothing}<time datetime=${date}>${formatCalendarDay(this.locale, date)}</time>${separator(this.locale)}${this.num(amount)}${at === undefined ? nothing : html`
                  ${separator(this.locale)}<time datetime=${new Date(at).toISOString()}>${formatDate(this.locale, at, { time: true })}</time>`}</span>
                <button type="button" class="button button--text"
                  aria-label=${[this.t("remove"), name, formatCalendarDay(this.locale, date)].filter(Boolean).join(" ")}
                  @click=${() => this.updateDraft({ estimates: this.draft.estimates.filter((_, i) => i !== index) })}>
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
    const appliedStamps = this.appliedStampReceipts ?? [];
    const stampMonths = updateStampMonths(this.server, {
      [this.month]: appliedStamps,
      [followingBudgetMonth(this.month)]: this.followingStampReceipts ?? [],
    }, appliedStamps, this.draft.stampReceipts);
    const income = monthlyIncome(this.server, this.month, this.draft, catalog, campaigns, this.draft.startDash, Object.values(stampMonths).flat());
    const { recurring, stamps, announcements, byDate, bySource, totals } = income;
    const dates = [...byDate.keys()];
    const regular = monthlyIncome(this.server, this.month, {
      ...initialIncome(this.server), regularLogin: true, dailyMissions: true, dailyLb: true,
    }, catalog);
    const total = Object.values(totals).reduce((sum, amount) => sum + amount, 0);
    const selected = { ...this.draft, campaigns };
    const startDash = catalog.startDash;
    const loginChanged = JSON.stringify(this.draft.startDash) !== JSON.stringify(this.appliedStartDash);
    const stampsChanged = JSON.stringify(this.draft.stampReceipts) !== JSON.stringify(this.appliedStampReceipts ?? []);
    const missingClaimTime = announcements.some(({ id }) => {
      const choice = this.draft.campaigns[id];
      return choice && choice.target > choice.previous && !campaigns[id];
    });
    const thisMonth = (at: number | null | undefined) =>
      at != null && budgetGameDay(this.server, at).startsWith(this.month + "-");
    const hasApplied = !!this.applied || Object.values(this.appliedCampaigns ?? {}).some((choice) => thisMonth(choice.at)) ||
      Object.values(this.appliedStartDash?.claims ?? {}).some(thisMonth) || this.appliedStampReceipts?.some((entry) => !entry.claimed);
    const campaignChanged = JSON.stringify(campaigns) !== JSON.stringify(this.currentSettings().campaigns);
    const canApply = !missingClaimTime && (loginChanged || campaignChanged || stampsChanged || (this.applied
      ? JSON.stringify(selected) !== JSON.stringify(this.currentSettings())
      : income.rows.some((row) => row.id !== "liveStamps" && (row.category === "fixed" || row.category === "estimate"))));
    const limited = announcements.filter((rule) => !rule.story);
    const stories = Map.groupBy(announcements.filter((rule) => rule.story), (rule) => rule.source);
    const storySource = stories.has(this.storySource) ? this.storySource : stories.keys().next().value;
    const daily = [...Map.groupBy(recurring, (rule) => rule.id).values()].map((rules) => rules.at(-1)!);
    const stampTotal = bySource.get("liveStamps") ?? 0;
    const showStamps = !!stamps || this.draft.stampReceipts.length > 0 || stampTotal > 0;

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
          ${daily.length || showStamps ? html`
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
                    ${showStamps ? html`
                      <tr>
                        <th scope="row">${stamps ? html`
                          <a class="button button--text" href=${stamps.source} data-astro-reload
                            aria-label=${this.t("source") + " " + this.t("liveStamps")}>${this.t("liveStamps")}</a>
                        ` : this.t("liveStamps")}</th>
                        <td class="is-numeric">—</td>
                        <td class="is-numeric">${this.num(stampTotal)}</td>
                      </tr>
                    ` : nothing}
                  </tbody>
                </table>
              </div>
              ${daily.length ? this.recurringTimes(dates) : nothing}
            </div>
          ` : nothing}
          ${showStamps ? accordion({
            id: "budget-income-live-stamps",
            label: clientText(this.locale, "catalog.items.ruleStamp"),
            metadata: this.num(stampTotal),
            expanded: this.stampsOpen,
            headingLevel: 4,
            onExpandedChange: (open) => {
              this.stampsOpen = open;
              this.requestUpdate();
            },
            content: this.stampReceipts(stamps, dates),
          }) : nothing}
          ${startDash ? this.startDash(startDash, startDash.slots.reduce(
            (sum, slot) => sum + (bySource.get(`login:${startDash.id}:day:${slot.day}`) ?? 0), 0,
          )) : nothing}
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
            ${this.estimates(dates)}
          </div>
          <div class="cluster">
            <button type="button" class="button button--filled" ?disabled=${!canApply}
              @click=${() => this.applyDraft(selected, startDash)}>${this.t("apply")}</button>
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
                      <tr data-income-day=${date}><th scope="row">${formatCalendarDay(this.locale, date)}</th>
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
