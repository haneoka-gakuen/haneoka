// L3 — GEB
// Input: Same-server funding offers, a regional currency and dated player purchase choices.
// Output: Selected pack costs, purchase eligibility and the game dates their grants become available.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Persists choices per server and emits budget-grants when their dated receipts change.
import { formatCalendarDay } from "../lib/date-format";
import { pickerField } from "./ui/date-field";
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/select-option.js";
import "@material/web/select/outlined-select.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import { joinNatural } from "../lib/natural-text";
import { snackbar } from "../lib/snackbar";
import type { Locale } from "../i18n/locales";
import { parseCalendarDate } from "../lib/calendar-model";
import { fundingProjection, type FundingChoice, type FundingOffer } from "../lib/budget-funding";
import { accordion } from "./ui/accordion";

const eligibility = ["unknown", "confirmed", "ineligible"] as const;
const validChoice = (value: unknown): value is FundingChoice => {
  if (!value || typeof value !== "object") return false;
  const c = value as FundingChoice;
  return (
    typeof c.id === "string" &&
    typeof c.offerId === "string" &&
    typeof c.date === "string" &&
    !!parseCalendarDate(c.date) &&
    (c.jpy === undefined || (Number.isFinite(c.jpy) && c.jpy > 0)) &&
    eligibility.includes(c.eligibility)
  );
};

class BudgetFunding extends LitElement {
  static properties = {
    offers: { attribute: false },
    server: { type: String },
    locale: { type: String },
    month: { type: String },
    choices: { state: true },
    currency: { state: true },
  };
  declare offers?: readonly FundingOffer[];
  declare confirmRemoval: (title: string, apply: () => void) => void;
  declare server: string;
  declare locale: Locale;
  declare month: string;
  declare private choices: FundingChoice[];
  declare private currency: string;
  private offerId = "";
  private date = "";
  private qualification: FundingChoice["eligibility"] = "unknown";
  private editorOpen = false;
  private detailsOpen = false;
  private lastGrants = "";
  private projection: ReturnType<typeof fundingProjection> = { rows: [], grants: [], total: 0, complete: true };
  private get key() {
    return `haneoka.budget.funding.v1.${this.server}`;
  }
  private get regions() {
    return this.server === "jp" ? ["JPY"] : ["USD", "HKD", "TWD", "KRW", "other"];
  }

  createRenderRoot() {
    return this;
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
    if (changed.has("server") || !this.choices) {
      this.currency = this.regions[0]!;
      this.choices = [];
      this.offerId = "";
      this.qualification = "unknown";
      try {
        const saved = JSON.parse(localStorage.getItem(this.key) ?? "null");
        if (saved && Array.isArray(saved.choices)) this.choices = saved.choices.filter(validChoice);
        if (this.regions.includes(saved?.currency)) this.currency = saved.currency;
      } catch {
        snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
      }
    }
    if (changed.has("month") || !this.date) this.date = this.month ? this.month + "-01" : "";
    if (!this.offers?.some((o) => o.id === this.offerId)) this.offerId = this.offers?.[0]?.id ?? "";
    if (["server", "currency", "choices", "offers"].some((key) => changed.has(key))) {
      this.projection = fundingProjection(this.offers ?? [], this.choices, this.currency);
    }
  }
  protected updated() {
    const signature = JSON.stringify([this.server, this.projection.grants]);
    if (signature === this.lastGrants) return;
    this.lastGrants = signature;
    this.dispatchEvent(
      new CustomEvent("budget-grants", { detail: this.projection.grants, bubbles: true, composed: true }),
    );
  }
  private persist() {
    try {
      localStorage.setItem(this.key, JSON.stringify({ currency: this.currency, choices: this.choices }));
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
    this.requestUpdate();
  }
  private t(k: string) {
    return clientText(this.locale, `tools.spendingBudget.funding.${k}`);
  }
  private money(n: number) {
    if (this.currency === "other") return "—";
    return new Intl.NumberFormat(this.locale, {
      style: "currency",
      currency: this.currency,
      currencyDisplay: "code",
    }).format(n);
  }
  private amounts(paid: number, free: number) {
    return joinNatural([
      `${this.t("paid")} ${paid.toLocaleString(this.locale)}`,
      `${this.t("free")} ${free.toLocaleString(this.locale)}`,
    ], this.locale);
  }
  private offerLabel(offer: FundingOffer) {
    const price = offer.prices[this.currency];
    const paid = offer.claims.reduce((sum, claim) => sum + claim.paid, offer.paid);
    const free = offer.claims.reduce((sum, claim) => sum + claim.free, offer.free);
    return joinNatural([
      offer.title || "#" + offer.id,
      price == null ? "" : this.money(price),
      this.amounts(paid, free),
    ], this.locale);
  }
  private qualificationField(
    value: FundingChoice["eligibility"],
    name: string,
    change: (value: FundingChoice["eligibility"]) => void,
  ) {
    return html`
        <md-outlined-select label=${this.t("eligibility")} .value=${live(value)}
          name=${name}
          @change=${(e: Event) => change((e.currentTarget as MdOutlinedSelect).value as FundingChoice["eligibility"])}
        >
          ${eligibility.map(
            (v) => html`
              <md-select-option value=${v}><span slot="headline">${this.t(v)}</span></md-select-option>
            `,
          )}
        </md-outlined-select>
      `;
  }
  private add(e: Event) {
    e.preventDefault();
    if (!this.offerId || !parseCalendarDate(this.date)) return;
    const price = (e.currentTarget as HTMLFormElement).elements.namedItem("funding-price") as MdOutlinedTextField | null;
    this.choices = [
      ...this.choices,
      { id: crypto.randomUUID(), offerId: this.offerId, date: this.date, eligibility: this.qualification,
        ...(price?.value && { jpy: price.valueAsNumber }) },
    ];
    if (price) price.value = "";
    this.qualification = "unknown";
    this.persist();
  }
  private claimSchedule(offer: FundingOffer) {
    const claimRanges: { first: number; last: number; paid: number; free: number }[] = [];
    for (const claim of offer.claims) {
      const last = claimRanges.at(-1);
      if (last && claim.day === last.last + 1 && claim.paid === last.paid && claim.free === last.free)
        last.last = claim.day;
      else claimRanges.push({ first: claim.day, last: claim.day, paid: claim.paid, free: claim.free });
    }
    return claimRanges.map(
      (c) => html`
        <span>
          ${joinNatural([
            `${this.t("loginDay")} ${c.first}${c.last === c.first ? "" : "–" + c.last}`,
            `${this.t("dailyReceipt")} ${this.amounts(c.paid, c.free)}`,
          ], this.locale)}
        </span>
      `,
    );
  }
  private facts(offer: FundingOffer) {
    const price = offer.prices[this.currency];
    const restrictions = joinNatural([
      offer.limit > 0 && `${this.t("limit")} × ${offer.limit}`,
      offer.rank > 0 && `${this.t("rank")} ${offer.rank}`,
      offer.vip > 0 && `TGW CARD Lv.${offer.vip}`,
      offer.from && `${this.t("from")} ${offer.from}`,
      offer.through && `${this.t("through")} ${offer.through}`,
    ], this.locale);
    return html`
      <div class="stack stack--tight budget-offer">
        <a href=${`/${this.server}/${this.locale}/shop/${offer.id}/`} data-astro-reload>${offer.title || "#" + offer.id}</a>
        ${price === undefined ? nothing : html`<span>${this.money(price)}</span>`}
        <span>${this.t("immediate")} ${this.amounts(offer.paid, offer.free)}</span>
        ${this.claimSchedule(offer)}
        ${
          restrictions
            ? html`
                <span>${restrictions}</span>
              `
            : nothing
        }
      </div>
    `;
  }

  render() {
    const { rows, grants, total, complete } = this.projection;
    const selected = this.offers?.find((o) => o.id === this.offerId);
    if (!this.choices) return nothing;
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("title")}</h2>
        ${accordion({
          id: "budget-funding-editor",
          label: this.t("add"),
          expanded: this.editorOpen,
          headingLevel: 3,
          onExpandedChange: (open) => { this.editorOpen = open; this.requestUpdate(); },
          content: html`<div class="stack">
        ${html`
            <md-outlined-select label=${this.t("region")} .value=${this.currency}
              name="funding-currency"
              @change=${(e: Event) => {
                this.currency = (e.currentTarget as MdOutlinedSelect).value;
                this.persist();
              }}
            >
              ${this.regions.map(
                (v) => html`
                  <md-select-option value=${v}><span slot="headline">${this.t(v)}</span></md-select-option>
                `,
              )}
            </md-outlined-select>
          `}
        <form class="field-stack" @submit=${(e: Event) => this.add(e)}>
          ${html`
              <md-outlined-select label=${this.t("pack")} .value=${this.offerId}
                name="funding-offer"
                required
                @change=${(e: Event) => {
                  this.offerId = (e.currentTarget as MdOutlinedSelect).value;
                  this.qualification = "unknown";
                  this.requestUpdate();
                }}
              >
                ${(this.offers ?? []).map(
                  (o) => html`
                    <md-select-option value=${o.id}><span slot="headline">${this.offerLabel(o)}</span></md-select-option>
                  `,
                )}
              </md-outlined-select>
            `}
          ${
            selected
              ? this.facts(selected)
              : html`
                  <span>${this.t("emptyCatalog")}</span>
                `
          }
          ${html`
              ${pickerField(this.t("date"), html`<input aria-label=${this.t("date")}
                type="date"
                min="1000-01-01"
                max="9999-12-31"
                required
                name="funding-date"
                .value=${live(this.date)}
                @change=${(e: Event) => {
                  this.date = (e.currentTarget as HTMLInputElement).value;
                }}
              />`)}
            `}
          ${selected && this.currency === "JPY" ? html`
            <md-outlined-text-field label=${this.t("purchasePrice")} type="number" name="funding-price" min="1" step="1"
              placeholder=${selected.prices.JPY ?? ""} ?required=${selected.prices.JPY === undefined}></md-outlined-text-field>
          ` : nothing}
          ${this.qualificationField(this.qualification, "funding-eligibility", (v) => {
            this.qualification = v;
            this.requestUpdate();
          })}
          <button type="submit" class="button button--filled" ?disabled=${!selected}>${this.t("add")}</button>
        </form>
        </div>`,
        })}
        ${
          rows.length
            ? html`
                <div class="budget-summary">
                  <div class="budget-total">
                    <span>${this.t(complete ? "total" : "subtotal")}</span>
                    <strong data-funding-total>${this.money(total)}</strong>
                  </div>
                </div>
                <ol class="budget-entries">
                  ${rows.map(
                    (r) => html`
                      <li data-funding-choice=${r.choice.id} data-status=${r.status}>
                        <div class="budget-entry-head">
                          <strong>${r.offer?.title || "#" + r.choice.offerId}</strong>
                          <span>${r.price === null ? this.t("noPrice") : this.money(r.price)}</span>
                        </div>
                        <span>${joinNatural([formatCalendarDay(this.locale, r.choice.date), this.t(r.status === "unknown" ? "statusUnknown" : r.status)], this.locale)}</span>
                        ${
                        r.status === "included" && r.offer
                          ? html`
                              <span>${this.t("immediate")} ${this.amounts(r.offer.paid, r.offer.free)}</span>
                              ${
                        r.offer.claims.length
                          ? html`
                              <span>${this.t("dailyReceipt")} ${formatCalendarDay(this.locale, r.choice.date)} – ${formatCalendarDay(this.locale, r.lastDate)}</span>
                              ${this.claimSchedule(r.offer)}
                            `
                          : nothing
                      }
                            `
                          : nothing
                      }
                        ${r.offer && this.currency === "JPY" ? html`
                          <md-outlined-text-field label=${this.t("purchasePrice")} type="number" name="funding-row-price" min="1" step="1"
                            placeholder=${r.offer.prices.JPY ?? ""} .value=${live(String(r.choice.jpy ?? ""))}
                            @change=${(event: Event) => {
                              const input = event.currentTarget as MdOutlinedTextField;
                              if (!input.reportValidity()) return;
                              this.choices = this.choices.map((c) => c.id === r.choice.id
                                ? { ...c, jpy: input.value === "" ? undefined : input.valueAsNumber } : c);
                              this.persist();
                            }}></md-outlined-text-field>
                        ` : nothing}
                        ${this.qualificationField(r.choice.eligibility, "funding-row-eligibility", (elig) => {
                        this.choices = this.choices.map((c) =>
                          c.id === r.choice.id ? { ...c, eligibility: elig } : c,
                        );
                        this.persist();
                      })}
                        <button
                          type="button"
                          class="button button--text"
                          @click=${() => this.confirmRemoval(r.offer?.title || `#${r.choice.offerId}`, async () => {
                          this.choices = this.choices.filter((c) => c.id !== r.choice.id);
                          this.persist();
                          await this.updateComplete;
                          this.querySelector<HTMLElement>("#budget-funding-editor-trigger")?.focus();
                        })}
                        >
                          ${this.t("remove")}
                        </button>
                      </li>
                    `,
                  )}
                </ol>
                ${
                  grants.length
                    ? accordion({
                        id: "budget-funding-grants",
                        label: this.t("schedule"),
                        expanded: this.detailsOpen,
                        headingLevel: 3,
                        onExpandedChange: (open) => {
                          this.detailsOpen = open;
                          this.requestUpdate();
                        },
                        content: html`
                          <ol class="budget-entries">
                            ${grants.map(
                            (g) => html`
                              <li>${joinNatural([formatCalendarDay(this.locale, g.date), this.amounts(g.paid, g.free)], this.locale)}</li>
                            `,
                          )}
                          </ol>
                        `,
                      })
                    : nothing
                }
              `
            : nothing
        }
      </section>
    `;
  }
}
if (!customElements.get("budget-funding")) customElements.define("budget-funding", BudgetFunding);
