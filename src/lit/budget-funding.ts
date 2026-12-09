// L3 — GEB
// Input: Same-server funding offers, a regional currency and dated player purchase choices.
// Output: Selected pack costs, purchase eligibility and the game dates their grants become available.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Persists choices per server and emits budget-grants when their dated receipts change.
import { formatCalendarDay, formatCalendarMonth } from "../lib/date-format";
import { pickerField } from "./ui/date-field";
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/select-option.js";
import "@material/web/select/outlined-select.js";
import "@material/web/progress/linear-progress.js";
import "../styles/components/table.css";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import { joinNatural } from "../lib/natural-text";
import { snackbar } from "../lib/snackbar";
import type { Locale } from "../i18n/locales";
import { parseCalendarDate } from "../lib/calendar-model";
import { numberField } from "./ui/controls";
import { type FundingNeed, fundingProjection, type FundingChoice, type FundingOffer } from "../lib/budget-funding";
import type { FundingRequest, FundingResult } from "./budget-funding-worker";
import { accordion } from "./ui/accordion";

type Need = FundingNeed & { deadlines?: FundingNeed[] };
const catalogRegions = new Set(["USD", "HKD", "TWD", "KRW", "JPY", "other"]);
const monthEnd = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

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
    need: { attribute: false },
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
  private from = "";
  private stockOpen = false;
  private cashOpen = false;
  private worker?: Worker;
  private searching = false;
  private qualification: FundingChoice["eligibility"] = "unknown";
  private editorOpen = false;
  private detailsOpen = false;
  private lastGrants = "";
  private projection: ReturnType<typeof fundingProjection> = {
    cash: [],
    rows: [],
    grants: [],
    total: 0,
    complete: true,
  };
  private get key() {
    return `haneoka.budget.funding.v1.${this.server}`;
  }
  private get regions() {
    const codes = new Set((this.offers ?? []).flatMap((o) => Object.keys(o.prices)));
    for (const c of this.choices ?? []) if (c.currency && c.currency !== "other") codes.add(c.currency);
    if (this.currency && this.currency !== "other") codes.add(this.currency);
    return [...codes].sort((a, b) => Number(b === "USD") - Number(a === "USD") || a.localeCompare(b)).concat("other");
  }
  private get region() {
    return this.currency || this.regions[0]!;
  }
  private regionLabel(code: string) {
    if (catalogRegions.has(code)) return this.t(code);
    return `${new Intl.DisplayNames(this.locale, { type: "currency" }).of(code) ?? code} (${code})`;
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
    this.cancelSearch();
    window.removeEventListener("haneoka:locale-ready", this.localeReady);
  }
  protected willUpdate(changed: PropertyValues) {
    if (changed.has("server") || !this.choices) {
      this.currency = "";
      this.choices = [];
      this.remaining = {};
      this.rank = 0;
      this.vip = 0;
      this.offerId = "";
      this.qualification = "unknown";
      try {
        const saved = JSON.parse(localStorage.getItem(this.key) ?? "null");
        if (typeof saved?.currency === "string") this.currency = saved.currency;
        if (saved && Array.isArray(saved.choices)) this.choices = saved.choices.filter(validChoice);
        this.remaining = saved?.remaining ?? {};
        this.rank = Number(saved?.rank) || 0;
        this.vip = Number(saved?.vip) || 0;
        this.choices = this.choices.map((c) => {
          const currency = c.currency ?? this.region;
          return { ...c, currency, price: c.price ?? this.offers?.find((o) => o.id === c.offerId)?.prices[currency] };
        });
      } catch {
        snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
      }
    }
    if (changed.has("month") || !this.date) this.date = this.month ? this.month + "-01" : "";
    if (changed.has("month") && this.month) {
      this.from = this.month + "-01";
      this.target = { date: monthEnd(this.month), paid: this.target.paid, free: this.target.free };
    }
    if (changed.has("need") && this.need) {
      const need = this.need as Need;
      this.target = { ...need };
      const earliest = [need.date, ...(need.deadlines ?? []).map((d) => d.date)]
        .reduce((a, b) => (b < a ? b : a))
        .slice(0, 7);
      this.from = (this.month && earliest >= this.month ? this.month : earliest) + "-01";
    }
    if (["need", "month", "currency", "offers", "choices", "server"].some((k) => changed.has(k))) {
      this.cancelSearch();
      this.suggestions = undefined;
    }
    if (!this.offers?.some((o) => o.id === this.offerId)) this.offerId = this.offers?.[0]?.id ?? "";
    if (["server", "currency", "choices", "offers"].some((key) => changed.has(key))) {
      this.projection = fundingProjection(this.offers ?? [], this.choices, this.region);
    }
  }
  protected updated() {
    const signature = JSON.stringify([this.server, this.projection.grants, this.projection.cash]);
    if (signature === this.lastGrants) return;
    this.lastGrants = signature;
    this.dispatchEvent(
      new CustomEvent("budget-grants", {
        detail: { grants: this.projection.grants, cash: this.projection.cash },
        bubbles: true,
        composed: true,
      }),
    );
  }
  private persist() {
    try {
      localStorage.setItem(
        this.key,
        JSON.stringify({
          currency: this.region,
          choices: this.choices,
          remaining: this.remaining,
          rank: this.rank,
          vip: this.vip,
        }),
      );
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
    this.requestUpdate();
  }
  private t(k: string) {
    return clientText(this.locale, `tools.spendingBudget.funding.${k}`);
  }
  private money(n: number, code = this.region) {
    if (code === "other") return "—";
    return new Intl.NumberFormat(this.locale, {
      style: "currency",
      currency: code,
      currencyDisplay: "code",
    }).format(n);
  }
  private amounts(paid: number, free: number) {
    return joinNatural(
      [
        `${this.t("paid")} ${paid.toLocaleString(this.locale)}`,
        `${this.t("free")} ${free.toLocaleString(this.locale)}`,
      ],
      this.locale,
    );
  }
  private offerLabel(offer: FundingOffer) {
    const price = offer.prices[this.region];
    const paid = offer.claims.reduce((sum, claim) => sum + claim.paid, offer.paid);
    const free = offer.claims.reduce((sum, claim) => sum + claim.free, offer.free);
    return joinNatural(
      [offer.title || "#" + offer.id, price == null ? "" : this.money(price), this.amounts(paid, free)],
      this.locale,
    );
  }
  private qualificationField(
    value: FundingChoice["eligibility"],
    name: string,
    change: (value: FundingChoice["eligibility"]) => void,
  ) {
    return html`
      <md-outlined-select
        label=${this.t("eligibility")}
        .value=${live(value)}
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
    const price = (e.currentTarget as HTMLFormElement).elements.namedItem(
      "funding-price",
    ) as MdOutlinedTextField | null;
    this.choices = [
      ...this.choices,
      {
        id: crypto.randomUUID(),
        offerId: this.offerId,
        date: this.date,
        eligibility: this.qualification,
        currency: this.region,
        price: this.offers?.find((o) => o.id === this.offerId)?.prices[this.region],
        ...(price?.value && { jpy: price.valueAsNumber }),
      },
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
          ${joinNatural(
            [
              `${this.t("loginDay")} ${c.first}${c.last === c.first ? "" : "–" + c.last}`,
              `${this.t("dailyReceipt")} ${this.amounts(c.paid, c.free)}`,
            ],
            this.locale,
          )}
        </span>
      `,
    );
  }
  private facts(offer: FundingOffer) {
    const price = offer.prices[this.region];
    const restrictions = joinNatural(
      [
        offer.limit > 0 && `${this.t("limit")} × ${offer.limit}`,
        offer.rank > 0 && `${this.t("rank")} ${offer.rank}`,
        offer.vip > 0 && `TGW CARD Lv.${offer.vip}`,
        offer.from && `${this.t("from")} ${offer.from}`,
        offer.through && `${this.t("through")} ${offer.through}`,
      ],
      this.locale,
    );
    return html`
      <div class="stack stack--tight budget-offer">
        <a href=${`/${this.server}/${this.locale}/shop/${offer.id}/`} data-astro-reload>
          ${offer.title || "#" + offer.id}
        </a>
        ${
          price === undefined
            ? nothing
            : html`
                <span>${this.money(price)}</span>
              `
        }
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

  declare need?: FundingNeed;
  private target: Need = { date: "", paid: 0, free: 0 };
  private remaining: Record<string, number> = {};
  private suggestions?: FundingResult;
  private rank = 0;
  private vip = 0;
  private cancelSearch() {
    this.worker?.terminate();
    this.worker = undefined;
    this.searching = false;
  }
  private invalidate() {
    this.cancelSearch();
    this.suggestions = undefined;
    this.requestUpdate();
  }
  private editNeed(change: Partial<FundingNeed>) {
    const { deadlines: _, ...need } = this.target;
    this.target = { ...need, ...change };
    this.invalidate();
  }
  private eligible(offer: FundingOffer) {
    return (
      offer.prices[this.region] > 0 &&
      (!offer.through || offer.through >= this.from) &&
      (!offer.from || offer.from <= this.target.date) &&
      offer.rank <= this.rank &&
      offer.vip <= this.vip
    );
  }
  private search() {
    this.cancelSearch();
    const offers = this.offers ?? [];
    const remaining = { ...this.remaining };
    for (const o of offers) if (!this.eligible(o)) remaining[o.id] = 0;
    const worker = new Worker(new URL("./budget-funding-worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    this.searching = true;
    worker.onmessage = ({ data }: MessageEvent<FundingResult>) => {
      if (this.worker !== worker) return;
      this.cancelSearch();
      this.suggestions = data;
      this.requestUpdate();
    };
    worker.onerror = () => {
      if (this.worker !== worker) return;
      this.cancelSearch();
      snackbar(this.t("searchError"), { error: true });
      this.requestUpdate();
    };
    const request: FundingRequest = {
      offers: [...offers],
      existing: this.choices,
      currency: this.region,
      from: this.from,
      need: this.target,
      remaining,
    };
    worker.postMessage(request);
    this.requestUpdate();
  }
  private addBasket(option: FundingResult["options"][number]) {
    const offers = new Map((this.offers ?? []).map((o) => [o.id, o]));
    const additions = option.buys.flatMap((b) =>
      Array.from({ length: b.count }, (): FundingChoice => ({
        id: crypto.randomUUID(),
        offerId: b.id,
        date: b.date,
        currency: this.region,
        price: offers.get(b.id)?.prices[this.region],
        eligibility: "confirmed",
      })),
    );
    for (const {id,count} of option.buys) {
      if(this.remaining[id]!==undefined)this.remaining[id]=Math.max(0,this.remaining[id]-count);
    }
    this.target={date:this.target.date,paid:0,free:0};
    this.choices = [...this.choices, ...additions];
    this.persist();
  }
  private stockTable(offers: FundingOffer[]) {
    return html`
      <div class="table-scroll" tabindex="0">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">${this.t("pack")}</th>
              <th scope="col">${this.t("total")}</th>
              <th scope="col">${this.t("limit")}</th>
              <th scope="col">${this.t("remaining")}</th>
            </tr>
          </thead>
          <tbody>
            ${offers.map(
        (o) => html`
          <tr>
            <th scope="row">
              <a href=${`/${this.server}/${this.locale}/shop/${o.id}/`} data-astro-reload>${o.title || "#" + o.id}</a>
            </th>
            <td>${this.money(o.prices[this.region]!)}</td>
            <td>${o.limit ? o.limit.toLocaleString(this.locale) : "∞"}</td>
            <td>
              ${numberField({
          label: this.t("remaining"),
          ariaLabel: joinNatural([o.title || "#" + o.id, this.t("remaining")], this.locale),
          value: this.remaining[o.id] ?? null,
          min: 0,
          step: 1,
          nullable: true,
          commitOnChange: true,
          onInput: (n) => {
            const { [o.id]: _, ...rest } = this.remaining;
            this.remaining = n === null ? rest : { ...rest, [o.id]: Math.floor(n) };
            this.invalidate();
            this.persist();
          },
        })}
            </td>
          </tr>
        `,
      )}
          </tbody>
        </table>
      </div>
    `;
  }
  private results(result: FundingResult) {
    const offers = new Map((this.offers ?? []).map((o) => [o.id, o]));
    const need = this.target.paid + this.target.free;
    if (!result.options.length)
      return html`
        <p role="status">${this.t("noBasket")}</p>
      `;
    return html`
      <div class="stack" role="status">
        ${
        result.bounded
          ? html`
              <span>${this.t("bounded")}</span>
            `
          : nothing
      }
        <div class="table-scroll" tabindex="0">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">${this.t("total")}</th>
                <th scope="col">${this.t("receive")}</th>
                <th scope="col">${this.t("surplus")}</th>
                <th scope="col">${this.t("purchases")}</th>
                <th scope="col"></th>
              </tr>
            </thead>
            <tbody>
              ${result.options.map(
          (option) => html`
            <tr>
              <th scope="row">${this.money(option.cost / 100)}</th>
              <td>${this.amounts(option.paid, option.free)}</td>
              <td>${(option.paid + option.free - need).toLocaleString(this.locale)}</td>
              <td>
                <ul class="stack stack--tight">
                  ${option.buys.map(
            (b) => html`
              <li>
                ${joinNatural(
                  [formatCalendarDay(this.locale, b.date), `${offers.get(b.id)?.title || "#" + b.id} ×${b.count}`],
                  this.locale,
                )}
              </li>
            `,
          )}
                </ul>
              </td>
              <td>
                <button type="button" class="button button--tonal" @click=${() => this.addBasket(option)}>
                  ${this.t("confirmBasket")}
                </button>
              </td>
            </tr>
          `,
        )}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }
  private recommend() {
    const count = (key: string, value: number, set: (v: number) => void) =>
      numberField({ label: this.t(key), value, min: 0, step: 1, onInput: (n) => set(Math.floor(n ?? 0)) });
    const offers = (this.offers ?? []).filter((o) => this.eligible(o));
    const invalid = !this.from || !this.target.date || this.from > this.target.date;
    const date = (key: string, value: string, bounds: { min?: string; max?: string }, set: (v: string) => void) =>
      pickerField(
        this.t(key),
        html`
          <input
            type="date"
            aria-label=${this.t(key)}
            required
            .value=${live(value)}
            min=${bounds.min || "1000-01-01"}
            max=${bounds.max || "9999-12-31"}
            aria-invalid=${invalid ? "true" : "false"}
            @change=${(e: Event) => set((e.currentTarget as HTMLInputElement).value)}
          />
        `,
      );
    return html`
      <section class="stack">
        <h3 class="detail-section-title">${this.t("recommend")}</h3>
        <div class="cluster">
          ${date("purchaseFrom", this.from, { max: this.target.date }, (v) => {
          this.from = v;
          this.invalidate();
        })}
          ${date("deadline", this.target.date, { min: this.from }, (v) => this.editNeed({ date: v }))}
        </div>
        <div class="cluster">
          ${count("needPaid", this.target.paid, (n) => this.editNeed({ paid: n }))}
          ${count("needAny", this.target.free, (n) => this.editNeed({ free: n }))}
        </div>
        <div class="cluster">
          ${count("playerRankInput", this.rank, (n) => {
          this.rank = n;
          this.invalidate();
          this.persist();
        })}
          ${count("vipInput", this.vip, (n) => {
          this.vip = n;
          this.invalidate();
          this.persist();
        })}
        </div>
        ${accordion({
        id: "budget-funding-stock",
        label: `${this.t("availableStock")} ${offers.length.toLocaleString(this.locale)}`,
        expanded: this.stockOpen,
        headingLevel: 4,
        onExpandedChange: (open) => {
          this.stockOpen = open;
          this.requestUpdate();
        },
        content: offers.length
          ? this.stockTable(offers)
          : html`
              <span>${this.t("emptyCatalog")}</span>
            `,
      })}
        ${
        this.searching
          ? html`
              <md-linear-progress indeterminate aria-label=${this.t("searching")}></md-linear-progress>
              <button type="button" class="button button--outlined" @click=${() => this.invalidate()}>
                ${this.t("cancel")}
              </button>
            `
          : html`
              <button
                type="button"
                class="button button--filled"
                ?disabled=${invalid || !(this.target.free + this.target.paid) || !offers.length}
                @click=${() => this.search()}
              >
                ${this.t("find")}
              </button>
            `
      }
        ${this.suggestions ? this.results(this.suggestions) : nothing}
      </section>
    `;
  }
  private cashByMonth(rows: ReturnType<typeof fundingProjection>["rows"]) {
    const months = [
      ...Map.groupBy(
        rows.filter((r) => r.status === "included"),
        (r) => r.choice.date.slice(0, 7),
      ),
    ];
    if (!months.length) return nothing;
    return accordion({
      id: "budget-funding-cash",
      label: this.t("cashByMonth"),
      expanded: this.cashOpen,
      headingLevel: 3,
      onExpandedChange: (open) => {
        this.cashOpen = open;
        this.requestUpdate();
      },
      content: html`
        <div class="table-scroll" tabindex="0">
          <table class="data-table data-table--numeric">
            <thead>
              <tr>
                <th scope="col">${this.t("month")}</th>
                <th scope="col">${this.t("total")}</th>
                <th scope="col">${this.t("purchases")}</th>
              </tr>
            </thead>
            <tbody>
              ${months.map(
          ([month, group]) => html`
            <tr aria-current=${month === this.month ? "true" : "false"}>
              <th scope="row">${formatCalendarMonth(this.locale, month)}</th>
              <td>
                ${joinNatural(
            [...Map.groupBy(group, (r) => r.code)].map(([code, g]) =>
              this.money(
                g.reduce((n, r) => n + (r.price ?? 0), 0),
                code,
              ),
            ),
            this.locale,
          )}
              </td>
              <td>${group.length.toLocaleString(this.locale)}</td>
            </tr>
          `,
        )}
            </tbody>
          </table>
        </div>
      `,
    });
  }
  render() {
    const { rows, grants, complete } = this.projection;
    const selected = this.offers?.find((o) => o.id === this.offerId);
    if (!this.choices) return nothing;
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("title")}</h2>
        ${html`
          <md-outlined-select
            label=${this.t("region")}
            .value=${live(this.region)}
            name="funding-currency"
            @change=${(e: Event) => {
                this.currency = (e.currentTarget as MdOutlinedSelect).value;
                this.persist();
              }}
          >
            ${this.regions.map(
                (v) => html`
                  <md-select-option value=${v}><span slot="headline">${this.regionLabel(v)}</span></md-select-option>
                `,
              )}
          </md-outlined-select>
        `}
        ${this.recommend()}
        ${accordion({
          id: "budget-funding-editor",
          label: this.t("add"),
          expanded: this.editorOpen,
          headingLevel: 3,
          onExpandedChange: (open) => {
            this.editorOpen = open;
            this.requestUpdate();
          },
          content: html`
            <div class="stack">
              <form class="field-stack" @submit=${(e: Event) => this.add(e)}>
                ${html`
            <md-outlined-select
              label=${this.t("pack")}
              .value=${this.offerId}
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
                    <md-select-option value=${o.id}>
                      <span slot="headline">${this.offerLabel(o)}</span>
                    </md-select-option>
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
            ${pickerField(
                this.t("date"),
                html`
                  <input
                    aria-label=${this.t("date")}
                    type="date"
                    min="1000-01-01"
                    max="9999-12-31"
                    required
                    name="funding-date"
                    .value=${live(this.date)}
                    @change=${(e: Event) => {
                  this.date = (e.currentTarget as HTMLInputElement).value;
                  this.requestUpdate();
                }}
                  />
                `,
              )}
          `}
                ${
            selected && this.region === "JPY"
              ? html`
                  <md-outlined-text-field
                    label=${this.t("purchasePrice")}
                    type="number"
                    name="funding-price"
                    min="1"
                    step="1"
                    placeholder=${selected.prices.JPY ?? ""}
                    ?required=${selected.prices.JPY === undefined}
                  ></md-outlined-text-field>
                `
              : nothing
          }
                ${this.qualificationField(this.qualification, "funding-eligibility", (v) => {
            this.qualification = v;
            this.requestUpdate();
          })}
                <button type="submit" class="button button--filled" ?disabled=${!selected}>${this.t("add")}</button>
              </form>
            </div>
          `,
        })}
        ${
          rows.length
            ? html`
                <div class="budget-summary">
                  <div class="budget-total">
                    <span>${this.t(complete ? "total" : "subtotal")}</span>
                    ${[...Map.groupBy(rows, (r) => r.code)].map(
                      ([code, group]) => html`
                        <strong data-funding-total>
                          ${this.money(
                        group.reduce((n, r) => n + (r.status === "included" ? (r.price ?? 0) : 0), 0),
                        code,
                      )}
                        </strong>
                        <span>
                          ${this.t("monthCash")}
                          ${this.money(
                        group.reduce(
                          (n, r) =>
                            n + (r.status === "included" && r.choice.date.startsWith(this.month) ? (r.price ?? 0) : 0),
                          0,
                        ),
                        code,
                      )}
                        </span>
                      `,
                    )}
                  </div>
                </div>
                <ol class="budget-entries">
                  ${rows.map(
                    (r) => html`
                      <li data-funding-choice=${r.choice.id} data-status=${r.status}>
                        <div class="budget-entry-head">
                          <strong>${r.offer?.title || "#" + r.choice.offerId}</strong>
                          <span>${r.price === null ? this.t("noPrice") : this.money(r.price, r.code)}</span>
                        </div>
                        <span>
                          ${joinNatural([formatCalendarDay(this.locale, r.choice.date), this.t(r.status === "unknown" ? "statusUnknown" : r.status)], this.locale)}
                        </span>
                        ${
                          r.status === "included" && r.offer
                            ? html`
                                <span>${this.t("immediate")} ${this.amounts(r.offer.paid, r.offer.free)}</span>
                                ${
                                r.offer.claims.length
                                  ? html`
                                      <span>
                                        ${this.t("dailyReceipt")} ${formatCalendarDay(this.locale, r.choice.date)} –
                                        ${formatCalendarDay(this.locale, r.lastDate)}
                                      </span>
                                      ${this.claimSchedule(r.offer)}
                                    `
                                  : nothing
                              }
                              `
                            : nothing
                        }
                        ${
                          r.offer && r.code === "JPY"
                            ? html`
                                <md-outlined-text-field
                                  label=${this.t("purchasePrice")}
                                  type="number"
                                  name="funding-row-price"
                                  min="1"
                                  step="1"
                                  placeholder=${r.offer.prices.JPY ?? ""}
                                  .value=${live(String(r.choice.jpy ?? ""))}
                                  @change=${(event: Event) => {
                              const input = event.currentTarget as MdOutlinedTextField;
                              if (!input.reportValidity()) return;
                              this.choices = this.choices.map((c) =>
                                c.id === r.choice.id
                                  ? { ...c, jpy: input.value === "" ? undefined : input.valueAsNumber }
                                  : c,
                              );
                              this.persist();
                            }}
                                ></md-outlined-text-field>
                              `
                            : nothing
                        }
                        ${this.qualificationField(r.choice.eligibility, "funding-row-eligibility", (elig) => {
                          this.choices = this.choices.map((c) =>
                            c.id === r.choice.id ? { ...c, eligibility: elig } : c,
                          );
                          this.persist();
                        })}
                        <button
                          type="button"
                          class="button button--text"
                          @click=${() =>
                            this.confirmRemoval(r.offer?.title || `#${r.choice.offerId}`, async () => {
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
                ${this.cashByMonth(rows)}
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
                                <li>
                                  ${joinNatural([formatCalendarDay(this.locale, g.date), this.amounts(g.paid, g.free)], this.locale)}
                                </li>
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
