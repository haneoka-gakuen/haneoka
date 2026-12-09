// L3 — GEB
// Input: The budget month's ledger, selected income conditions and same-server grants.
// Output: Opening balances, the first underfunded purchase, daily reconciliation and dated birthday goal affordability, including results based on known spending.
// Pos: [Map](L2-2.md)
// Effects/Dependencies: Saves monthly balances and income; one-time reward plans are shared across months of one server.
import { numberField, segmented } from "./ui/controls";
import { pickerField } from "./ui/date-field";
import { spendingLedger, groupSpending } from "../lib/spending-budget";
import type { FundingNeed } from "../lib/budget-funding";
import { budgetLaunchDay } from "../lib/budget-gacha-goal";
import {
  defaultProjection,
  incomeHistory,
  monthsBetween,
  monthEnd,
  shiftMonth,
  sourceKeys,
  type ProjectionSettings,
} from "../lib/budget-projection";
import { formatCalendarDay, formatCalendarMonth, formatDate } from "../lib/date-format";
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import "@material/web/select/select-option.js";
import "@material/web/select/outlined-select.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../i18n/client";
import { joinNatural, labelled, separator } from "../lib/natural-text";
import "@material/web/checkbox/checkbox.js";
import { snackbar } from "../lib/snackbar";
import type { Locale } from "../i18n/locales";
import {
  monthlyBalance,
  recruitmentBalance,
  type BalanceSettings,
  type BudgetGrant,
  type RecruitmentBudget,
} from "../lib/budget-balance";
import { budgetGameDay } from "../lib/budget-gacha-goal";
import { calendarDayAt } from "../lib/calendar-model";
import {
  emptyIncomeCatalog,
  followingBudgetMonth,
  initialIncome,
  monthlyIncome,
  readIncome,
  readCampaigns,
  readStampReceipts,
  readStartDash,
  updateStampMonths,
  type IncomeCatalog,
  type IncomeCategory,
  type IncomeChoice,
  type IncomeReceipt,
  type IncomeSettings,
  type StampMonths,
  type StampReceipt,
  type StartDashPlan,
} from "../lib/budget-income";
import type { BudgetEntry, BudgetPlan } from "../lib/spending-budget";
import { accordion } from "./ui/accordion";
import "../styles/components/table.css";
import "./budget-income";

type OpeningAmounts = Pick<BalanceSettings, "paid" | "free">;

interface IncomeStorage {
  months?: Record<string, (Omit<IncomeSettings, "stampReceipts"> & { stampReceipts?: StampReceipt[] }) | null>;
  campaigns?: Record<string, IncomeChoice>;
  startDash?: StartDashPlan;
}

const noStamps: StampReceipt[] = [];
const initial = (): BalanceSettings => ({ paid: 0, free: 0, order: "freeFirst" });
const validBalance = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

function readOpening(raw: string | null): BalanceSettings {
  const saved = JSON.parse(raw ?? "null");
  return saved &&
    validBalance(saved.paid) &&
    validBalance(saved.free) &&
    ["freeFirst", "paidFirst"].includes(saved.order)
    ? { paid: saved.paid, free: saved.free, order: saved.order }
    : initial();
}

class BudgetBalance extends LitElement {
  static properties = {
    locale: { type: String },
    server: { type: String },
    month: { type: String },
    overview: { attribute: false },
    horizon: { attribute: false },
    cashEntries: { attribute: false },
    entries: { attribute: false },
    plans: { attribute: false },
    recruitment: { attribute: false },
    planNames: { attribute: false },
    grants: { attribute: false },
    incomeCatalog: { attribute: false },
  };
  declare locale: Locale;
  declare server: string;
  declare month: string;
  declare entries?: readonly BudgetEntry[];
  declare plans?: readonly BudgetPlan[];
  declare recruitment?: readonly RecruitmentBudget[];
  declare planNames?: ReadonlyMap<string, string>;
  declare grants?: readonly BudgetGrant[];
  private get recruitmentOpeningKey() {
    return "haneoka.budget.recruitment-opening.v1." + this.server;
  }
  private opening = initial();
  private appliedIncome: IncomeSettings | null = null;
  declare incomeCatalog?: IncomeCatalog;
  private incomeStorage: IncomeStorage = {};
  private stampMonths: StampMonths = {};
  private recruitmentOpenings: Record<string, OpeningAmounts> = {};
  private readonly openingEditors = new Set<string>();
  private dailyOpen = false;
  private receiptsOpen = false;

  createRenderRoot() {
    return this;
  }

  declare overview: boolean;
  declare horizon: number;
  declare cashEntries: BudgetEntry[];
  private settings = defaultProjection();
  private projectionKey() {
    return "haneoka.budget.projection." + this.server;
  }
  private history?: ReturnType<typeof incomeHistory>;
  private openings = new Map<string, BalanceSettings>();
  private save(patch: Partial<ProjectionSettings>) {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(this.projectionKey(), JSON.stringify(this.settings));
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
    this.requestUpdate();
  }
  private monthlyRows() {
    const end = shiftMonth(this.month, this.horizon || 0);
    const start = [
      budgetLaunchDay.slice(0, 7),
      this.month,
      ...(this.plans ?? []).map((p) => p.start.slice(0, 7)),
    ].sort()[0];
    const ledger = spendingLedger(this.plans ?? [], start + "-01", monthEnd(end));
    const expenses = Map.groupBy(ledger, (e) => e.date.slice(0, 7));
    let carry = initial(),
      paidGap = 0,
      freeGap = 0;
    let timeline: FundingNeed[] = [];
    this.openings.clear();
    return monthsBetween(start, end).map((month) => {
      let raw = null;
      try {
        raw = localStorage.getItem(this.balanceKey(month));
      } catch {}
      const opening = raw ? readOpening(raw) : carry;
      if (raw) {
        paidGap = 0;
        freeGap = 0;
        timeline = [];
      }
      this.openings.set(month, opening);
      const entries = expenses.get(month) ?? [];
      const plan = month === this.month ? this.appliedIncome : this.savedIncome(month);
      const income = this.budgetIncome(month, plan);
      const { days, first } = monthlyBalance(opening, entries, income.byDate, this.grants);
      const last = days.at(-1)!;
      carry = { paid: last.paid, free: last.free, order: opening.order };
      const deadlines = days.flatMap((d) => {
        paidGap += d.paidGap;
        freeGap += d.anyGap;
        if (!d.paidGap && !d.anyGap) return [];
        const point = { date: d.date, paid: Math.ceil(paidGap), free: Math.ceil(freeGap) };
        timeline.push(point);
        return [{ ...point, deadlines: timeline }];
      });
      const total = (key: keyof typeof last) => days.reduce((s, d) => s + Number(d[key]), 0);
      const paid = entries.filter((e) => e.currency === "paid").reduce((s, e) => s + (e.amount ?? 0), 0);
      const cash =
        groupSpending(
          [...entries, ...(this.cashEntries ?? []).filter((e) => e.date.startsWith(month))].filter((e) =>
            e.currency.startsWith("cash"),
          ),
          "month",
        )[0]?.totals ?? [];
      return {
        month,
        opening,
        openingSaved: !!raw,
        basis: this.incomeBasis(month, plan),
        carry,
        first,
        deadlines,
        paidGap,
        freeGap,
        paid,
        any: total("cost") - paid,
        income: total("income"),
        grants: total("grantPaid") + total("grantFree"),
        cash,
        pending: total("unresolved"),
        estimated: entries.some((e) => e.estimated),
        incomeEstimated: income.rows.some((e) => e.category === "estimate"),
      };
    });
  }
  private incomeBasis(month: string, plan: IncomeSettings | null) {
    return plan
      ? "planSaved"
      : this.settings.usePreset && this.history?.rows.some((r) => r.month === month)
        ? "planPreset"
        : "planNone";
  }
  private pair(paid: number, free: number) {
    return html`
      <div>${labelled(this.t("paid"), this.num(paid), this.locale)}</div>
      <div>${labelled(this.t("free"), this.num(free), this.locale)}</div>
    `;
  }
  private summary(rows: ReturnType<BudgetBalance["monthlyRows"]>) {
    const deadlines = rows.flatMap((r) => r.deadlines);
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("rolling")}</h2>
        <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("rolling")}>
          <table class="data-table data-table--numeric">
            <thead>
              <tr>
                ${[
          "month",
          "startPair",
          "natural",
          "packs",
          "paidCost",
          "anyCost",
          "cash",
          "endPair",
          "gap",
          "first",
        ].map(
          (k) => html`
            <th scope="col">${this.t(k)}</th>
          `,
        )}
              </tr>
            </thead>
            <tbody>
              ${rows
          .filter((r) => r.month >= this.month)
          .map(
            (r) => html`
              <tr data-balance-month=${r.month}>
                <th scope="row">
                  <a href=${"?month=" + r.month + "&view=income"}>${formatCalendarMonth(this.locale, r.month)}</a>
                  ${
            r.pending
              ? html`
                  <div class="md-body-small">${labelled(this.t("unresolved"), String(r.pending), this.locale)}</div>
                `
              : nothing
          }
                </th>
                <td>
                  ${this.pair(r.opening.paid, r.opening.free)}
                  <div class="md-body-small">${this.t(r.openingSaved ? "openingSaved" : "openingCarried")}</div>
                </td>
                <td>
                  ${
            r.incomeEstimated
              ? html`
                  <abbr title=${this.t("estimate")}>≈</abbr>
                `
              : nothing
          }${this.num(r.income)}
                  <div class="md-body-small">${this.t(r.basis)}</div>
                </td>
                <td>${this.num(r.grants)}</td>
                <td>${r.estimated && r.paid ? "≈ " : ""}${this.num(r.paid)}</td>
                <td>${r.estimated && r.any ? "≈ " : ""}${this.num(r.any)}</td>
                <td>
                  ${
            r.cash.length
              ? r.cash.map(
                  (c) => html`
                    <div>${c.currency.split(":")[1] ?? ""} ${this.num(c.amount)}${c.pendingEntries ? " + ?" : ""}</div>
                  `,
                )
              : "—"
          }
                </td>
                <td>${this.pair(r.carry.paid, r.carry.free)}</td>
                <td>${this.num(r.paidGap + r.freeGap)}</td>
                <td>
                  ${
            r.first
              ? html`
                  <button type="button" class="button button--tonal" @click=${() => this.recommend(r.deadlines[0])}>
                    ${formatCalendarDay(this.locale, r.first.entry.date)}
                  </button>
                `
              : "—"
          }
                </td>
              </tr>
            `,
          )}
            </tbody>
          </table>
        </div>
        ${
        deadlines.length
          ? html`
              <div class="cluster">
                <md-outlined-select
                  label=${this.t("fundThrough")}
                  @change=${(e: Event) => {
          const need = deadlines.find((d) => d.date === (e.target as MdOutlinedSelect).value);
          if (need) this.recommend(need);
        }}
                >
                  ${deadlines.map(
          (d) => html`
            <md-select-option value=${d.date}>
              <span slot="headline">
                ${labelled(formatCalendarDay(this.locale, d.date), this.num(d.paid + d.free), this.locale)}
              </span>
            </md-select-option>
          `,
        )}
                </md-outlined-select>
              </div>
            `
          : nothing
      }
      </section>
    `;
  }
  private recommend(need: FundingNeed) {
    this.dispatchEvent(
      new CustomEvent("budget-recommend", {
        detail: { ...need, deadlines: need.deadlines?.filter((d) => d.date <= need.date) },
        bubbles: true,
        composed: true,
      }),
    );
  }
  private incomeTable() {
    const h = this.history!,
      s = this.settings;
    const check = (key: "stampOptional" | "launch" | "stories" | "notices" | "usePreset" | "extend") => html`
      <label class="row">
        <md-checkbox
          aria-label=${this.t(key)}
          .checked=${s[key]}
          @change=${(e: Event) => this.save({ [key]: (e.target as HTMLInputElement).checked })}
        ></md-checkbox>
        ${this.t(key)}
      </label>
    `;
    const today = budgetGameDay(this.server, Date.now());
    const stampLabel = clientText(this.locale, "tools.spendingBudget.income.liveStamps");
    const stamps = [
      ...new Map(
        Object.values(this.stampMonths)
          .flat()
          .filter((x) => x.claimed)
          .map((x) => [x.id, x]),
      ).values(),
    ].map((x) => ({ date: budgetGameDay(this.server, x.at), name: stampLabel, amount: x.amount }));
    const receipts = [...stamps, ...s.actual];
    const receiptMonths = Map.groupBy(receipts, (x) => x.date.slice(0, 7));
    const sum = (rows: readonly { amount: number }[] = []) => rows.reduce((n, x) => n + x.amount, 0);
    const names = [...new Set(s.actual.map((x) => x.name))].sort((a, b) => a.localeCompare(b, this.locale));
    const receiptColumns = stamps.length ? [stampLabel, ...names.filter((n) => n !== stampLabel)] : names;
    const columns = sourceKeys.filter((k) => k !== "manual");
    const number = (key: "points" | "pass") =>
      numberField({
        label: this.t(key),
        value: s[key],
        min: 0,
        step: 1,
        onInput: (n) => this.save({ [key]: Math.floor(n) }),
      });
    const avg = (values: number[]) =>
      values.length ? this.num(values.reduce((a, b) => a + b, 0) / values.length) : "—";
    const recorded = [...receiptMonths.keys()].sort().reverse();
    return html`
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("history")}</h2>
        ${segmented({ label: this.t("preset"), value: s.preset, options: (["login", "daily", "event"] as const).map((value) => ({ value, label: this.t(value + "Preset") })), onSelect: (value) => this.save({ preset: value }) })}
        ${
        s.preset === "event"
          ? html`
              <div class="cluster">${number("points")}${number("pass")}${check("stories")}</div>
            `
          : nothing
      }
        ${
        s.preset !== "login" && this.incomeCatalog?.stamps
          ? html`
              <div class="cluster">
                ${pickerField(
          this.t("stampStart"),
          html`
            <input
              type="date"
              min=${budgetLaunchDay}
              aria-label=${this.t("stampStart")}
              .value=${s.stampStart}
              @change=${(e: Event) => this.save({ stampStart: (e.target as HTMLInputElement).value })}
            />
          `,
        )}
                ${check("stampOptional")}
              </div>
            `
          : nothing
      }
        <div class="cluster">${check("notices")}${check("launch")}${check("extend")}${check("usePreset")}</div>
        <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("history")}>
          <table class="data-table data-table--numeric">
            <thead>
              <tr>
                <th scope="col">${this.t("sample")}</th>
                <th scope="col">${this.t("month")}</th>
                ${columns.map(
          (k) => html`
            <th scope="col">${this.t("src" + k)}</th>
          `,
        )}
                <th scope="col">${this.t("model")}</th>
                <th scope="col">${this.t("recorded")}</th>
              </tr>
            </thead>
            <tbody>
              ${h.rows.map((r) => {
          const forecast = new Set(r.plan.estimates.map((e) => e.name));
          const label = formatCalendarMonth(this.locale, r.month);
          const actual = receiptMonths.get(r.month);
          return html`
            <tr data-history-month=${r.month}>
              <td>
                ${
                  r.month < today.slice(0, 7)
                    ? html`
                        <md-checkbox
                          touch-target="wrapper"
                          aria-label=${labelled(this.t("sample"), label, this.locale)}
                          .checked=${h.sample.includes(r)}
                          ?disabled=${!s.launch && r.month === budgetLaunchDay.slice(0, 7)}
                          @change=${() => this.save({ exclude: s.exclude.includes(r.month) ? s.exclude.filter((m) => m !== r.month) : [...s.exclude, r.month] })}
                        ></md-checkbox>
                      `
                    : nothing
                }
              </td>
              <th scope="row">
                <a href=${"?month=" + r.month + "&view=income"}>${label}</a>
                ${
            r.month === this.month
              ? html`
                  <div class="md-body-small">${this.t(this.incomeBasis(r.month, this.appliedIncome))}</div>
                `
              : nothing
          }
              </th>
              ${columns.map(
            (k) => html`
              <td>
                ${
                  r.sources[k]
                    ? html`
                        ${
                          forecast.has(k)
                            ? html`
                                <abbr title=${this.t("estimate")}>≈</abbr>
                              `
                            : nothing
                        }${this.num(r.sources[k])}
                      `
                    : "—"
                }
              </td>
            `,
          )}
              <td>
                ${
            forecast.size
              ? html`
                  <abbr title=${this.t("estimate")}>≈</abbr>
                `
              : nothing
          }${this.num(r.total)}
              </td>
              <td>${actual ? this.num(sum(actual)) : "—"}</td>
            </tr>
          `;
        })}
            </tbody>
            <tfoot>
              <tr>
                <td>${h.sample.length}</td>
                <th scope="row">${this.t("average")}</th>
                ${columns.map(
          (k) => html`
            <td>${h.sample.length ? this.num(h.averages[k]) : "—"}</td>
          `,
        )}
                <td>${avg(h.sample.map((r) => r.total))}</td>
                <td>
                  ${avg(h.sample.filter((r) => receiptMonths.has(r.month)).map((r) => sum(receiptMonths.get(r.month))))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        ${accordion({
        id: "budget-receipts",
        label: this.t("actualBySource"),
        metadata: receipts.length ? labelled(this.t("total"), this.num(sum(receipts)), this.locale) : undefined,
        expanded: this.receiptsOpen,
        headingLevel: 3,
        onExpandedChange: (open) => {
          this.receiptsOpen = open;
          this.requestUpdate();
        },
        content: html`
          <div class="stack">
            ${
            recorded.length
              ? html`
                  <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("actualBySource")}>
                    <table class="data-table data-table--numeric">
                      <thead>
                        <tr>
                          <th scope="col">${this.t("month")}</th>
                          ${receiptColumns.map(
              (n) => html`
                <th scope="col">${n}</th>
              `,
            )}
                          <th scope="col">${this.t("total")}</th>
                          <th scope="col">${this.t("model")}</th>
                          <th scope="col">${this.t("difference")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${recorded.map((month) => {
              const rows = receiptMonths.get(month)!,
                model = h.rows.find((r) => r.month === month)?.total,
                total = sum(rows);
              return html`
                <tr>
                  <th scope="row">${formatCalendarMonth(this.locale, month)}</th>
                  ${receiptColumns.map((n) => {
                  const v = sum(rows.filter((x) => x.name === n));
                  return html`
                    <td>${v ? this.num(v) : "—"}</td>
                  `;
                })}
                  <td>${this.num(total)}</td>
                  <td>${model === undefined ? "—" : this.num(model)}</td>
                  <td>${model === undefined ? "—" : (total > model ? "+" : "") + this.num(total - model)}</td>
                </tr>
              `;
            })}
                      </tbody>
                    </table>
                  </div>
                `
              : nothing
          }
            <h4 class="detail-section-title">${this.t("actualLog")}</h4>
            <form
              class="cluster"
              @submit=${(e: SubmitEvent) => {
            e.preventDefault();
            const form = e.currentTarget as HTMLFormElement,
              v = new FormData(form);
            this.save({
              actual: [
                ...s.actual,
                { date: String(v.get("date")), name: String(v.get("source")).trim(), amount: Number(v.get("amount")) },
              ].sort((a, b) => a.date.localeCompare(b.date)),
            });
            form.reset();
          }}
            >
              ${pickerField(
              this.t("date"),
              html`
                <input
                  aria-label=${this.t("date")}
                  type="date"
                  name="date"
                  required
                  min=${budgetLaunchDay}
                  max=${today}
                  .value=${today}
                />
              `,
            )}
              <md-outlined-text-field
                required
                name="source"
                label=${this.t("source")}
                list="budget-receipt-sources"
              ></md-outlined-text-field>
              <datalist id="budget-receipt-sources">
                ${names.map(
              (n) => html`
                <option value=${n}></option>
              `,
            )}
              </datalist>
              <md-outlined-text-field
                required
                name="amount"
                type="number"
                min="1"
                step="1"
                label=${this.t("amount")}
              ></md-outlined-text-field>
              <button type="submit" class="button button--filled">${this.t("record")}</button>
            </form>
            ${
            s.actual.length
              ? html`
                  <div class="table-scroll" tabindex="0" role="region" aria-label=${this.t("actualLog")}>
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th scope="col">${this.t("date")}</th>
                          <th scope="col">${this.t("source")}</th>
                          <th scope="col">${this.t("amount")}</th>
                          <th scope="col"><span class="sr-only">${this.t("removeRecord")}</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        ${[...s.actual].reverse().map(
              (x) => html`
                <tr>
                  <th scope="row"><time datetime=${x.date}>${formatCalendarDay(this.locale, x.date)}</time></th>
                  <td>${x.name}</td>
                  <td>${this.num(x.amount)}</td>
                  <td>
                    <button
                      type="button"
                      class="button button--text"
                      aria-label=${joinNatural([this.t("removeRecord"), formatCalendarDay(this.locale, x.date), x.name], this.locale)}
                      @click=${() => this.save({ actual: s.actual.filter((y) => y !== x) })}
                    >
                      ${this.t("removeRecord")}
                    </button>
                  </td>
                </tr>
              `,
            )}
                      </tbody>
                    </table>
                  </div>
                `
              : nothing
          }
          </div>
        `,
      })}
      </section>
    `;
  }

  private balanceKey(month = this.month) {
    return `haneoka.budget.balance.v1.${this.server}.${month}`;
  }
  private incomeKey(month = this.month) {
    return `haneoka.budget.income.v1.${this.server}.${month}`;
  }
  private savedIncome(month: string) {
    const months = this.incomeStorage.months;
    const stored = months && Object.hasOwn(months, month);
    const saved = stored ? months[month] : JSON.parse(localStorage.getItem(this.incomeKey(month)) ?? "null");
    const settings = readIncome(saved, this.server, month, this.incomeCatalog ?? emptyIncomeCatalog);
    if (!stored && this.server === "jp" && settings) settings.dailyLb = settings.dailyMissions;
    return settings;
  }

  private get savedIncomeKey() {
    return `haneoka.budget.income.v2.${this.server}`;
  }

  private storedIncome(): IncomeStorage | null {
    return JSON.parse(localStorage.getItem(this.savedIncomeKey) ?? "null");
  }

  private get stampKey() {
    return `haneoka.budget.live-stamps.v1.${this.server}`;
  }

  private readStampMonths(legacy: IncomeStorage["months"], raw: string | null) {
    // Older budget clients replace the entire income record on save. Keep receipt history independently.
    const saved: Record<string, unknown> = JSON.parse(raw ?? "null") ?? {};
    const months: StampMonths = {};
    let imported = false;
    for (const month of new Set([...Object.keys(saved), ...Object.keys(legacy ?? {})])) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) continue;
      if (Object.hasOwn(saved, month)) months[month] = readStampReceipts(saved[month], month);
      else if (legacy?.[month]?.stampReceipts?.length) {
        months[month] = readStampReceipts(legacy[month]?.stampReceipts, month);
        imported = true;
      }
    }
    return { months, imported };
  }

  private budgetIncome(month: string, settings: IncomeSettings | null) {
    const stamps = [...(this.stampMonths[month] ?? []), ...(this.stampMonths[followingBudgetMonth(month)] ?? [])];
    const model =
      this.settings.usePreset && !settings ? this.history?.rows.find((r) => r.month === month)?.plan : undefined;
    const recordedDays = new Set<string>(stamps.map((x) => budgetGameDay(this.server, x.at)));
    const projected = model && {
      ...model,
      estimates: model.estimates.filter((e) => e.name !== "stamp" || !recordedDays.has(e.date)),
    };
    return monthlyIncome(
      this.server,
      month,
      settings ?? projected ?? null,
      this.incomeCatalog,
      { ...model?.campaigns, ...this.campaigns(settings) },
      this.incomeStorage.startDash,
      stamps,
    );
  }

  private loadIncomeStorage(saved = this.storedIncome(), catalog = this.incomeCatalog) {
    return {
      months: saved?.months,
      campaigns: readCampaigns(saved?.campaigns, catalog ?? emptyIncomeCatalog),
      startDash: readStartDash(saved?.startDash, catalog?.startDash),
    };
  }

  private campaigns(monthSettings: IncomeSettings | null) {
    return { ...monthSettings?.campaigns, ...this.incomeStorage.campaigns };
  }

  private loadRecruitmentOpenings() {
    const saved = JSON.parse(localStorage.getItem(this.recruitmentOpeningKey) ?? "{}") as Record<
      string,
      OpeningAmounts
    >;
    return Object.fromEntries(
      Object.entries(saved).filter(([, value]) => value && validBalance(value.paid) && validBalance(value.free)),
    );
  }

  private setRecruitmentOpening(id: string, amounts?: OpeningAmounts) {
    const next = { ...this.recruitmentOpenings };
    if (amounts) next[id] = amounts;
    else delete next[id];
    this.recruitmentOpenings = next;
    try {
      localStorage.setItem(this.recruitmentOpeningKey, JSON.stringify(next));
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
    this.requestUpdate();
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
    if (!["month", "server", "incomeCatalog"].some((key) => changed.has(key))) return;
    this.opening = initial();
    this.appliedIncome = null;
    this.incomeStorage = {};
    this.stampMonths = {};
    this.recruitmentOpenings = {};
    try {
      this.settings = { ...defaultProjection(), ...JSON.parse(localStorage.getItem(this.projectionKey()) ?? "{}") };
      this.opening = readOpening(localStorage.getItem(this.balanceKey()));
      this.incomeStorage = this.loadIncomeStorage();
      const stamps = this.readStampMonths(this.incomeStorage.months, localStorage.getItem(this.stampKey));
      this.stampMonths = stamps.months;
      this.recruitmentOpenings = this.loadRecruitmentOpenings();
      this.appliedIncome = this.savedIncome(this.month);
      if (stamps.imported) localStorage.setItem(this.stampKey, JSON.stringify(stamps.months));
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
  }
  private async applyIncome(settings: IncomeSettings | null) {
    const { server, month, incomeCatalog, savedIncomeKey, stampKey, appliedIncome, incomeStorage } = this;
    const previous = this.campaigns(appliedIncome);
    const previousStamps = this.stampMonths[month] ?? noStamps;
    const save = () => {
      const saved: IncomeStorage | null = JSON.parse(localStorage.getItem(savedIncomeKey) ?? "null");
      const latest = this.loadIncomeStorage(saved, incomeCatalog);
      const oldStampText = localStorage.getItem(stampKey);
      const { months: savedStamps, imported } = this.readStampMonths(latest.months, oldStampText);
      const desiredStamps = settings?.stampReceipts ?? previousStamps.filter((entry) => entry.claimed);
      const stampMonths = updateStampMonths(server, savedStamps, previousStamps, desiredStamps);
      const campaigns = { ...saved?.campaigns };
      let startDash = latest.startDash;
      if (settings) {
        const desired = readCampaigns(settings.campaigns, incomeCatalog ?? emptyIncomeCatalog);
        for (const id of new Set([...Object.keys(previous), ...Object.keys(desired)])) {
          if (JSON.stringify(previous[id]) === JSON.stringify(desired[id]) && !appliedIncome?.campaigns[id]) continue;
          if (desired[id]) campaigns[id] = desired[id];
          else delete campaigns[id];
        }
        if (JSON.stringify(settings.startDash) !== JSON.stringify(incomeStorage.startDash))
          startDash = readStartDash(settings.startDash, incomeCatalog?.startDash);
      } else {
        for (const [id, choice] of Object.entries(latest.campaigns)) {
          if (budgetGameDay(server, choice.at!).startsWith(month + "-")) delete campaigns[id];
        }
        if (startDash) {
          const claims = { ...startDash.claims };
          for (const [day, at] of Object.entries(claims))
            if (at !== null && budgetGameDay(server, at).startsWith(month + "-")) delete claims[Number(day)];
          startDash = { ...startDash, claims };
        }
      }
      const monthPlan = (plan: IncomeSettings | null) =>
        plan && { ...plan, stampReceipts: undefined, campaigns: {}, startDash: undefined };
      const applied = monthPlan(settings);
      const monthChanged =
        !settings ||
        !Object.hasOwn(latest.months ?? {}, month) ||
        JSON.stringify(applied) !== JSON.stringify(monthPlan(appliedIncome ?? initialIncome(server)));
      const next = {
        months: monthChanged ? { ...latest.months, [month]: applied } : latest.months,
        campaigns,
        startDash,
      };
      const stored = { ...saved, ...next, startDash: incomeCatalog?.startDash ? startDash : saved?.startDash };
      const stampText = JSON.stringify(stampMonths);
      const incomeText = JSON.stringify(stored);
      const writeStamps = imported || stampText !== JSON.stringify(savedStamps);
      const writeIncome = incomeText !== JSON.stringify(saved);
      if (writeStamps) localStorage.setItem(stampKey, stampText);
      if (writeIncome) {
        try {
          localStorage.setItem(savedIncomeKey, incomeText);
        } catch (error) {
          if (writeStamps) {
            if (oldStampText === null) localStorage.removeItem(stampKey);
            else localStorage.setItem(stampKey, oldStampText);
          }
          throw error;
        }
      }
      if (server === this.server && month === this.month) {
        this.stampMonths = stampMonths;
        this.incomeStorage = this.loadIncomeStorage(stored);
        this.appliedIncome = this.savedIncome(month);
        this.requestUpdate();
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request(savedIncomeKey, save);
      else save();
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
    }
  }
  private setOpening(value: Partial<BalanceSettings>) {
    this.opening = { ...this.opening, ...value };
    try {
      localStorage.setItem(this.balanceKey(), JSON.stringify(this.opening));
    } catch {
      snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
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
    const rows: IncomeReceipt[] = [];
    const openingKey = target.id + "/" + opens;
    const snapshot = this.recruitmentOpenings[openingKey];
    let opening: BalanceSettings;
    try {
      opening = this.openings.get(startMonth) ?? readOpening(localStorage.getItem(this.balanceKey(startMonth)));
      const cursor = new Date(startMonth + "-01T00:00:00Z");
      for (let month = startMonth; month <= endMonth; month = cursor.toISOString().slice(0, 7)) {
        const applied = month === this.month ? this.appliedIncome : this.savedIncome(month);
        const income = this.budgetIncome(month, applied);
        for (const [day, totals] of income.byDate) receipts.set(day, totals);
        rows.push(...income.rows);
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      }
    } catch {
      return html`
        <section class="stack" data-recruitment-budget>
          <h3 class="detail-section-title">${target.title}</h3>
          <span role="status">${clientText(this.locale, "tools.spendingBudget.storageError")}</span>
        </section>
      `;
    }
    const status = recruitmentBalance(
      this.server,
      target,
      this.plans ?? [],
      { ...opening, ...snapshot },
      receipts,
      this.grants,
      { rows, openingAt: snapshot ? opens : undefined },
    );
    const openingDay = budgetGameDay(this.server, opens);
    const opensBeforeReset = openingDay !== calendarDayAt(opens, "Asia/Tokyo");
    const t = (key: string) => clientText(this.locale, `tools.spendingBudget.recruitment.${key}`);
    const clock = (at: number) => formatDate(this.locale, at, { time: true });
    const currency = clientText(
      this.locale,
      `tools.spendingBudget.${(target.parts?.length ?? 0) > 1 ? "gems" : target.product.currency}`,
    );
    const prices = [...Map.groupBy(target.parts ?? [target], (p) => p.product.currency)].map(
      ([key, parts]) =>
        this.num(parts.reduce((n, p) => n + (p.forecast?.cost ?? 0), 0)) +
        " " +
        clientText(this.locale, "tools.spendingBudget." + key),
    );
    const margin = (value: number, dependsOnPending: boolean) => {
      if (value === 0) return joinNatural([t("exact"), dependsOnPending && t("knownSpending")], this.locale);
      const amount = Math.abs(value).toLocaleString(this.locale, {
        maximumFractionDigits: Math.abs(value) < 0.01 ? 8 : 2,
      });
      const label = value > 0 ? "left" : dependsOnPending ? "minimumShort" : "short";
      const result = `${t(label)} ${amount} ${currency}`;
      return joinNatural([result, value > 0 && dependsOnPending && t("knownSpending")], this.locale);
    };
    return html`
      <section class="stack" id=${`budget-recruitment-${target.id}`} data-recruitment-budget>
        <h3 class="detail-section-title">${target.title}</h3>
        <dl class="spec-list">
          <div>
            <dt>${t("cost")}</dt>
            <dd>${clientText(this.locale, `tools.spendingBudget.${target.basis}`)} ${prices.join(" + ")}</dd>
          </div>
          <div>
            <dt>${t("window")}</dt>
            <dd>
              <time datetime=${new Date(opens).toISOString()}>${clock(opens)}</time>
              –
              <time datetime=${new Date(closes).toISOString()}>${clock(closes)}</time>
            </dd>
          </div>
          <div>
            <dt>${t("first")}</dt>
            <dd data-recruitment-first=${status.status === "owned" ? "owned" : (status.first ?? "none")}>
              ${
              status.status === "owned"
                ? t("owned")
                : joinNatural(
                    [
                      status.first ? formatCalendarDay(this.locale, status.first) : t("noDay"),
                      status.first === openingDay && opensBeforeReset && t("overnightOpening"),
                      status.firstRequiresReceipts && t("afterClaim"),
                      status.firstDependsOnPending && t("knownSpending"),
                    ],
                    this.locale,
                  )
            }
            </dd>
          </div>
          <div>
            <dt>${t("close")}</dt>
            <dd data-recruitment-close=${status.status === "owned" ? "owned" : (status.atClose ?? "unavailable")}>
              ${status.status === "owned" ? t("noPulls") : status.atClose === undefined ? t("unavailable") : margin(status.atClose, status.closeDependsOnPending)}
              ${
              status.status === "budget" &&
              status.beforeReceipts !== undefined &&
              (status.beforeReceipts !== status.atClose ||
                status.beforeReceiptsDependsOnPending !== status.closeDependsOnPending)
                ? html`
                    <div>
                      ${t("beforeClaim")} ${margin(status.beforeReceipts, status.beforeReceiptsDependsOnPending)}
                    </div>
                  `
                : nothing
            }
            </dd>
          </div>
          ${
            status.status === "budget" && target.exchangeThrough && target.exchangeThrough > closes
              ? html`
                  <div>
                    <dt>${t("exchange")}</dt>
                    <dd data-recruitment-exchange>
                      <time datetime=${new Date(target.exchangeThrough).toISOString()}>
                        ${clock(target.exchangeThrough)}
                      </time>
                    </dd>
                  </div>
                `
              : nothing
          }
          ${
            status.status === "budget" && !snapshot
              ? html`
                  <div>
                    <dt>${t("opening")}</dt>
                    <dd>
                      <a href=${`?month=${startMonth}#budget-opening`}>
                        ${formatCalendarMonth(this.locale, startMonth)}
                      </a>
                    </dd>
                  </div>
                `
              : nothing
          }
          ${
            status.status === "budget"
              ? html`
                  <div>
                    <dt>${t("windowIncome")}</dt>
                    <dd data-recruitment-income=${status.windowIncome}>${this.num(status.windowIncome)}</dd>
                  </div>
                `
              : nothing
          }
        </dl>
        ${
          status.status === "budget"
            ? accordion({
                id: `budget-opening-${target.id}`,
                label: t("balanceBasis"),
                metadata: t(snapshot ? "poolOpening" : "monthOpening"),
                expanded: this.openingEditors.has(target.id),
                headingLevel: 4,
                onExpandedChange: (open) => {
                  if (open) this.openingEditors.add(target.id);
                  else this.openingEditors.delete(target.id);
                  this.requestUpdate();
                },
                content: html`
                  <div class="cluster">
                    <md-outlined-select
                      label=${t("balanceBasis")}
                      .value=${snapshot ? "pool" : "month"}
                      name="recruitment-opening-basis"
                      @change=${(event: Event) => {
                const select = event.currentTarget as MdOutlinedSelect;
                this.setRecruitmentOpening(openingKey, select.value === "pool" ? { paid: 0, free: 0 } : undefined);
              }}
                    >
                      <md-select-option value="month">
                        <span slot="headline">${t("monthOpening")}</span>
                      </md-select-option>
                      <md-select-option value="pool"><span slot="headline">${t("poolOpening")}</span></md-select-option>
                    </md-outlined-select>
                    ${(["paid", "free"] as const).map(
                (kind) => html`
                  <md-outlined-text-field
                    label=${this.t(kind)}
                    type="number"
                    name=${`recruitment-opening-${kind}`}
                    min="0"
                    max=${Number.MAX_SAFE_INTEGER}
                    step="1"
                    required
                    ?disabled=${!snapshot}
                    .value=${live(String(snapshot?.[kind] ?? 0))}
                    @change=${(event: Event) => {
                      const input = event.currentTarget as MdOutlinedTextField;
                      if (snapshot && input.reportValidity()) {
                        this.setRecruitmentOpening(openingKey, { ...snapshot, [kind]: input.valueAsNumber });
                      }
                    }}
                  ></md-outlined-text-field>
                `,
              )}
                  </div>
                `,
              })
            : nothing
        }
      </section>
    `;
  }
  private amount(kind: "paid" | "free", label: string) {
    return html`
      <md-outlined-text-field
        label=${this.t(label)}
        type="number"
        name=${`opening-${kind}`}
        min="0"
        max=${Number.MAX_SAFE_INTEGER}
        step="1"
        required
        .value=${live(String(this.opening[kind]))}
        @change=${(event: Event) => {
            const input = event.currentTarget as MdOutlinedTextField;
            if (!input.reportValidity()) return;
            this.setOpening({ [kind]: input.valueAsNumber });
          }}
      ></md-outlined-text-field>
    `;
  }

  render() {
    if (!this.month) return nothing;
    this.history = incomeHistory(
      this.server,
      this.incomeCatalog ?? emptyIncomeCatalog,
      this.settings,
      budgetGameDay(this.server, Date.now()),
      shiftMonth(this.month, this.horizon || 0),
    );
    const rolling = this.monthlyRows();
    this.opening = this.openings.get(this.month) ?? initial();
    if (this.overview)
      return html`
        ${this.summary(rolling)}${this.incomeTable()}
      `;
    const { byDate, hasIncome } = this.budgetIncome(this.month, this.appliedIncome);
    const { days, first } = monthlyBalance(this.opening, this.entries ?? [], byDate, this.grants);
    const income = days.reduce((sum, day) => sum + day.income, 0);
    const unresolved = days.reduce((sum, day) => sum + day.unresolved, 0);
    const firstTitle =
      first &&
      (this.planNames?.get(first.entry.planId) ?? clientText(this.locale, `tools.spendingBudget.${first.entry.kind}`));
    const current = rolling.find((r) => r.month === this.month)!;
    return html`
      ${this.incomeTable()}
      <section class="surface stack">
        <budget-income
          id="budget-income"
          .locale=${this.locale}
          .server=${this.server}
          .month=${this.month}
          .applied=${this.appliedIncome}
          .catalog=${this.incomeCatalog}
          .appliedCampaigns=${this.incomeStorage.campaigns}
          .appliedStartDash=${this.incomeStorage.startDash}
          .appliedStampReceipts=${this.stampMonths[this.month] ?? noStamps}
          .followingStampReceipts=${this.stampMonths[followingBudgetMonth(this.month)] ?? noStamps}
          @budget-income-apply=${(event: CustomEvent<IncomeSettings | null>) => this.applyIncome(event.detail)}
        ></budget-income>
      </section>
      <section class="surface stack">
        <h2 class="detail-section-title">${this.t("title")}</h2>
        <div class="budget-summary">
          <div class="budget-total" aria-live="polite">
            <span>${this.t("first")}</span>
            <strong data-balance-first>
              ${
                first
                  ? joinNatural(
                      [
                        first.entry.date,
                        firstTitle,
                        `${this.t(first.entry.currency === "paid" ? "paidGap" : "anyGap")} ${this.num(first.amount)}`,
                      ],
                      this.locale,
                    )
                  : this.t("clear")
              }
            </strong>
          </div>
          ${
            first
              ? html`
                  <div class="md-body-small">
                    ${joinNatural(
                      [
                        this.t("before"),
                        `${this.t("paid")} ${this.num(first.paidBefore)}`,
                        `${this.t("free")} ${this.num(first.freeBefore)}`,
                      ],
                      this.locale,
                    )}
                  </div>
                `
              : nothing
          }
          ${
            unresolved
              ? html`
                  <span>${this.t("unresolved")} ${unresolved}</span>
                `
              : nothing
          }
        </div>
        <dl class="spec-list" data-balance-basis>
          <div>
            <dt>${this.t("openingBasis")}</dt>
            <dd data-opening-basis=${current.openingSaved ? "saved" : "carried"}>
              ${
            current.openingSaved || !rolling.some((r) => r.month < this.month)
              ? this.t(current.openingSaved ? "openingSaved" : "openingCarried")
              : html`
                  ${this.t("openingCarried")}${separator(this.locale)}
                  <a href=${"?month=" + shiftMonth(this.month, -1)}>
                    ${formatCalendarMonth(this.locale, shiftMonth(this.month, -1))}
                  </a>
                `
          }
            </dd>
          </div>
          <div>
            <dt>${this.t("incomeBasis")}</dt>
            <dd data-income-basis=${current.basis}>
              ${joinNatural(
            [
              this.t(current.basis),
              current.basis === "planPreset" && this.t(this.settings.preset + "Preset"),
              hasIncome && labelled(this.t("income"), this.num(income), this.locale),
            ],
            this.locale,
          )}
            </dd>
          </div>
        </dl>
        <div class="cluster" id="budget-opening">
          ${this.amount("paid", "openingPaid")}${this.amount("free", "openingFree")}
          <md-outlined-select
            label=${this.t("order")}
            .value=${this.opening.order}
            name="balance-order"
            @change=${(event: Event) => this.setOpening({ order: (event.currentTarget as MdOutlinedSelect).value as BalanceSettings["order"] })}
          >
            ${(["freeFirst", "paidFirst"] as const).map(
                (order) => html`
                  <md-select-option value=${order}><span slot="headline">${this.t(order)}</span></md-select-option>
                `,
              )}
          </md-outlined-select>
          <button
            type="button"
            class="button button--text"
            ?disabled=${!current.openingSaved}
            @click=${() => {
            try {
              localStorage.removeItem(this.balanceKey());
            } catch {
              snackbar(clientText(this.locale, "tools.spendingBudget.storageError"), { error: true });
            }
            this.requestUpdate();
          }}
          >
            ${this.t("carry")}
          </button>
        </div>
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
                        <th scope="row">${formatCalendarDay(this.locale, d.date)}</th>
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
