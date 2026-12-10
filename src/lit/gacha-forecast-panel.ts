// L3 — GEB
// Input: 当前区服和版本、招募的 UP 卡、商品与同版兑换资料、玩家勾选的目标和份数、自定义购买顺序与奖励、比较组合。
// Output: 可停抽节点的平均／95% 抽数、消耗与求解状态；基础与自定义奖励的组合对比表。
// Pos: [Map](L2-2.md)；招募实体详情。
// Effects/Dependencies: 参数变化或离开卡池时终止预测 Worker 并清空结果。
import "@material/web/checkbox/checkbox.js";
import { LitElement, html, nothing } from "lit";
import { clientText } from "../i18n/client";
import { goalHandoff, openGoal, type GoalBasis } from "../lib/budget-gacha-goal";
import { accordion } from "./ui/accordion";
import { shopPaymentKind } from "../lib/shop-currency";
import { forecastRulesKey } from "../lib/gacha-forecast-exchange";
import type { ForecastResult, ForecastSealScenario, ForecastTarget, ForecastSettings } from "../lib/gacha-forecast";
import type { ForecastExchanges } from "../lib/gacha-forecast-exchange";
import { drawCountOf, prizeKind, useLimitOf } from "../lib/gacha-simulation";
import { separator } from "../lib/natural-text";
import { snackbar } from "../lib/snackbar";
import type { ForecastRequest, Comparison } from "./gacha-forecast-worker";
import { localizedText } from "./shared/catalog";
import { renderDetailSectionHeading } from "./shared/detail-section-heading";
import { iconButton, numberField } from "./ui/controls";

type Row = Record<string, unknown>;
type Copies = Pick<ForecastTarget, "wanted" | "owned">;
type Combination = Record<string, number>;

const SUGGESTED_LIMIT = 512;

function pickupCards(item: Row) {
  const cards = new Map<string, Row>();
  for (const card of (item.featured ?? []) as Row[]) {
    const kind = prizeKind(card);
    if (kind !== "item") cards.set(`${kind}:${card.resourceId}`, card);
  }
  return cards;
}

function combinationKey(combination: Combination) {
  return Object.entries(combination)
    .filter(([, wanted]) => wanted > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, wanted]) => `${key}=${wanted}`)
    .join("&");
}

class GachaForecastPanel extends LitElement {
  static properties = {
    item: { attribute: false },
    locale: { attribute: false },
    exchanges: { attribute: false },
    server: { attribute: false },
    release: { attribute: false },
    sourceId: { attribute: false },
  };
  declare item: Row;
  declare locale: string;
  declare exchanges?: ForecastExchanges;
  private get supplemental() {
    return this.item.forecastOptions as
      | {
          tickets?: { id: string; title: unknown; weights: Record<string, number> }[];
          manual?: ForecastExchanges;
          seals?: ForecastSealScenario;
        }
      | undefined;
  }
  private get tickets() {
    return this.supplemental?.tickets;
  }
  declare server: string;
  declare release?: string;
  declare sourceId?: string;
  private pool = "";
  private plan = "";
  private basis: GoalBasis = "mean";
  private copies = new Map<string, Copies>();
  private productIndex?: number;
  private redeem = false;
  private settings: ForecastSettings = {};
  private maxima = new Map<string, number>();
  private combinations: Combination[] = [];
  private worker?: Worker;
  private result?: ForecastResult;
  private selected?: Comparison;
  private rows: Comparison[] = [];
  private total = 0;
  private failed = false;
  private planOpen = false;
  private stockOpen?: boolean;

  createRenderRoot() {
    return this;
  }

  protected willUpdate(changed: Map<PropertyKey, unknown>) {
    if (
      typeof window === "undefined" ||
      (!changed.has("item") && !changed.has("release")) ||
      !this.item ||
      !this.release
    )
      return;
    const pool = String(this.item.id);
    if (pool !== this.pool) {
      this.pool = pool;
      this.copies = new Map();
      this.productIndex = undefined;
      this.redeem = false;
      this.settings = {};
      this.maxima = new Map();
      this.combinations = [];
      this.stockOpen = undefined;
      this.clearResult();
    }
    const transfer = goalHandoff(this.server);
    if (!transfer || transfer.goal.pool !== pool) {
      this.plan = new URL(location.href).searchParams.get("budgetPlan") || "";
      return;
    }
    this.plan = transfer.plan;
    this.basis = transfer.basis;
    const options = (this.item.drawOptions ?? []) as Row[];
    const index = options.findIndex((option) => String(option.id) === transfer.goal.product);
    if (index >= 0) this.productIndex = index;
    const saved = new Map(transfer.goal.targets.map((t) => [t.key, t]));
    this.copies = new Map(
      [...pickupCards(this.item).keys()].map((key) => {
        const { wanted, owned } = saved.get(key) ?? { wanted: 0, owned: 0 };
        return [key, { wanted, owned }];
      }),
    );
    this.settings = transfer.goal.settings ?? {};
    this.redeem = transfer.goal.redeem;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.clearResult();
  }

  private stop() {
    this.worker?.terminate();
    this.worker = undefined;
    this.requestUpdate();
  }

  private clearResult() {
    this.stop();
    this.result = undefined;
    this.selected = undefined;
    this.rows = [];
    this.total = 0;
    this.failed = false;
  }

  private message(key: string, params?: Record<string, string | number>) {
    return clientText(this.locale, key, "", params);
  }

  private t(key: string, params?: Record<string, string | number>) {
    return this.message(`catalog.recruitments.forecast.${key}`, params);
  }

  private n(value: number) {
    return value.toLocaleString(this.locale, { maximumFractionDigits: 2 });
  }

  private delta(base: number | null, extra: number | null) {
    if (base === null || extra === null) return "—";
    return (extra - base).toLocaleString(this.locale, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
  }

  private currency(option: Row) {
    return (
      localizedText(option.currency, this.locale) ||
      (Number(option.price) ? this.t("unknownCurrency") : this.message("catalog.shop.paymentKinds.free"))
    );
  }

  private productLabel(option: Row) {
    return [
      this.message("catalog.recruitments.draw", { count: drawCountOf(option) }),
      Number(option.price)
        ? `${this.n(Number(option.price))} ${this.currency(option)}`
        : this.message("catalog.shop.paymentKinds.free"),
    ].join(separator(this.locale));
  }

  private cardName(key: string, card: Row) {
    return localizedText(card.name, this.locale) || `#${card.resourceId ?? key}`;
  }

  private cardKind(card: Row) {
    return this.message(prizeKind(card) === "member" ? "navigation.memberCards" : "navigation.supportCards");
  }

  private cardIdentity(key: string, card: Row) {
    const secondary = localizedText(card.secondary, this.locale);
    return [this.cardKind(card), secondary !== this.cardName(key, card) ? secondary : ""]
      .filter(Boolean)
      .join(separator(this.locale));
  }

  private updateSettings(patch: ForecastSettings) {
    this.settings = { ...this.settings, ...patch };
    this.clearResult();
  }

  private stockOf(key: string) {
    const manual = this.settings.manualExchange?.[key];
    return manual ? [manual] : (this.exchanges?.[key] ?? []);
  }

  private maximum(key: string, wanted = 0) {
    const stock = this.stockOf(key).reduce((n, o) => n + o.limit, 0);
    return this.maxima.get(key) ?? Math.max(1, wanted, stock);
  }

  private suggestionChoices(cards: Map<string, Row>) {
    return [...cards.keys()].map((key) => {
      const wanted = this.copies.get(key)?.wanted ?? 0;
      return [key, [...new Set([this.maximum(key, wanted), 1, 0, wanted])]] as const;
    });
  }

  private addCombinations(next: Combination[]) {
    const known = new Set(this.combinations.map(combinationKey));
    for (const combination of next) {
      const id = combinationKey(combination);
      if (!id || known.has(id)) continue;
      known.add(id);
      this.combinations = [...this.combinations, combination];
    }
    this.clearResult();
  }

  private suggestions(cards: Map<string, Row>, current: Combination) {
    const choices = this.suggestionChoices(cards);
    const count = choices.reduce((n, [, values]) => n * values.length, 1);
    if (count > SUGGESTED_LIMIT) return { count, rows: [] as Combination[] };
    const known = new Set([current, ...this.combinations].map(combinationKey));
    let groups: Combination[] = [{}];
    for (const [key, values] of choices)
      groups = groups.flatMap(group => values.map(wanted => ({ ...group, [key]: wanted })));
    const rows = groups.filter(group => !known.has(combinationKey(group)) &&
      Object.entries(group).some(([key,wanted]) => wanted > (this.copies.get(key)?.owned ?? 0)));
    return { count: rows.length, rows };
  }

  private scenarioTargets(combination: Combination): ForecastTarget[] {
    return Object.entries(combination)
      .filter(([, wanted]) => wanted > 0)
      .map(([key, wanted]) => ({ key, wanted, owned: this.copies.get(key)?.owned ?? 0 }));
  }

  private calculate(option: Row, targets: ForecastTarget[]) {
    this.clearResult();
    const scenarios = this.combinations.map((combination) => this.scenarioTargets(combination));
    this.total = scenarios.length + 1;
    void import("@material/web/progress/linear-progress.js");
    try {
      const worker = new Worker(new URL("./gacha-forecast-worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = ({ data }: { data: { selected?: Comparison; row?: Comparison; done?: boolean } }) => {
        if (this.worker !== worker) return;
        if (data.selected) {
          this.selected = data.selected;
          this.result = data.selected.extra;
        }
        if (data.row) this.rows = [...this.rows, data.row];
        if (data.done) this.stop();
        this.requestUpdate();
      };
      worker.onerror = () => {
        if (this.worker !== worker) return;
        this.clearResult();
        this.failed = true;
      };
      const { id, drawOptions, rates, guaranteeRule, pickUpSelectCount, ceilings, bonuses, startAt, endAt } = this.item;
      worker.postMessage({
        source: { server: this.server, release: this.release, sourceId: this.sourceId },
        item: {
          id, drawOptions, rates, guaranteeRule, pickUpSelectCount, ceilings, bonuses, startAt, endAt,
          forecastOptions: { seals: this.supplemental?.seals },
        },
        settings: this.settings,
        scenarios: scenarios.length ? scenarios : undefined,
        option,
        targets,
        exchanges: this.redeem ? (this.exchanges ?? {}) : undefined,
      } satisfies ForecastRequest);
    } catch {
      this.clearResult();
      this.failed = true;
    }
  }

  private select(
    key: string,
    value: string,
    choices: [string, string][],
    set: (value: string) => void,
    label = this.t(key),
  ) {
    return html`
      <md-outlined-select
        label=${label}
        .value=${value}
        .displayText=${choices.find(([id]) => id === value)?.[1] ?? ""}
        @change=${(e: Event) => set((e.currentTarget as HTMLSelectElement).value)}
      >
        ${choices.map(
          ([id, text]) => html`
            <md-select-option value=${id} ?selected=${id === value}>
              <div slot="headline">${text}</div>
            </md-select-option>
          `,
        )}
      </md-outlined-select>
    `;
  }

  private field(key: string, value: number, set: (value: number) => void, min = 0, ariaLabel?: string) {
    return numberField({
      label: this.t(key),
      ariaLabel,
      value,
      min,
      step: 1,
      invalid: !Number.isInteger(value) || value < min,
      onInput: (next) => set(Math.floor(next)),
    });
  }

  private removeButton(label: string, fn: () => void) {
    return iconButton({ label: `${this.t("removeRule")}: ${label}`, icon: "close", onClick: fn });
  }

  private stockPanel(cards: Map<string, Row>, targets: ForecastTarget[], hasExchangeData: boolean) {
    const manualExchange = this.settings.manualExchange ?? {};
    return accordion({
      id: `forecast-stock-${this.pool}`,
      label: this.t("stock"),
      metadata: Object.keys(manualExchange).length || nothing,
      expanded: this.stockOpen ?? !hasExchangeData,
      onExpandedChange: (open) => {
        this.stockOpen = open;
        this.requestUpdate();
      },
      content: html`
        <ul class="detail-object-list gacha-forecast__rules" role="list">
          ${[...cards].map(([key, card]) => {
            const name = this.cardName(key, card);
            const custom = manualExchange[key];
            const suggested = this.supplemental?.manual?.[key]?.[0];
            const known = this.exchanges?.[key]?.[0] ?? suggested;
            const edit = (cost: number, limit: number) => {
              this.redeem = true;
              this.updateSettings({ manualExchange: { ...manualExchange, [key]: { cost, limit } } });
            };
            return html`
              <li class="gacha-forecast__rule">
                <strong class="gacha-forecast__rule-title">${name}</strong>
                ${this.field(
                  "maxCopies",
                  this.maximum(key, targets.find((t) => t.key === key)?.wanted),
                  (n) => {
                    this.maxima.set(key, n);
                    this.clearResult();
                  },
                  1,
                  `${name}: ${this.t("maxCopies")}`,
                )}
                ${
                  custom
                    ? html`
                        ${this.field("pointCost", custom.cost, (n) => edit(n, custom.limit), 1, `${name}: ${this.t("pointCost")}`)}
                        ${this.field("stockLimit", custom.limit, (n) => edit(custom.cost, n), 0, `${name}: ${this.t("stockLimit")}`)}
                        ${this.removeButton(name, () => {
                          const next = { ...manualExchange };
                          delete next[key];
                          this.redeem = this.redeem && (hasExchangeData || Object.keys(next).length > 0);
                          this.updateSettings({ manualExchange: next });
                        })}
                      `
                    : html`
                        <button
                          class="button button--tonal"
                          type="button"
                          @click=${() => edit(known?.cost ?? 0, known?.limit ?? 0)}
                        >
                          ${suggested ? this.t("assumeExchange", { cost: suggested.cost, limit: suggested.limit }) : this.t("manualExchange")}
                        </button>
                      `
                }
              </li>
            `;
          })}
        </ul>
      `,
    });
  }

  private planPanel(cards: Map<string, Row>, options: Row[], option: Row) {
    const { prefix = [], rewards = [] } = this.settings;
    const names: [string, string][] = [...cards].map(([key, card]) => [key, this.cardName(key, card)]);
    const starPayments = ["stars", "paidStars"];
    const freePrefix = starPayments.includes(shopPaymentKind(option));
    const products = options.filter((product) => {
      const payment = shopPaymentKind(product);
      return starPayments.includes(payment) || (freePrefix && payment === "free");
    });
    const productChoices = products.map((o): [string, string] => [String(o.id), this.productLabel(o)]);
    const seals = this.supplemental?.seals;
    const pickupTicket = this.tickets?.find((ticket) => ticket.id === seals?.pickupTicket);
    const memberTicket = this.tickets?.find((ticket) => ticket.id === seals?.memberTicket);
    const configured = prefix.length + rewards.length + (this.settings.points ? 1 : 0);
    return accordion({
      id: `forecast-plan-${this.pool}`,
      label: this.t("customPlan"),
      metadata: configured || nothing,
      expanded: this.planOpen,
      onExpandedChange: (open) => {
        this.planOpen = open;
        this.requestUpdate();
      },
      content: html`
        <div class="stack">
          ${this.field("startingPoints", this.settings.points ?? 0, (points) => this.updateSettings({ points }))}
          ${
            products.length
              ? html`
                  <h4 class="detail-section-title">${this.t("firstProducts")}</h4>
                  <ol class="gacha-forecast__rules gacha-forecast__order">
                    ${prefix.map(
                      (p, i) => html`
                        <li class="gacha-forecast__rule">
                          ${this.select(
                            "firstProducts",
                            p.product,
                            productChoices,
                            (product) =>
                              this.updateSettings({ prefix: prefix.map((x, j) => (i === j ? { ...x, product } : x)) }),
                            this.message("catalog.recruitments.drawOptions"),
                          )}
                          ${this.field(
                            "uses",
                            p.uses,
                            (uses) =>
                              this.updateSettings({ prefix: prefix.map((x, j) => (i === j ? { ...x, uses } : x)) }),
                            1,
                          )}
                          ${this.removeButton(productChoices.find(([id]) => id === p.product)?.[1] ?? p.product, () =>
                            this.updateSettings({ prefix: prefix.filter((_, j) => i !== j) }),
                          )}
                        </li>
                      `,
                    )}
                    <li class="gacha-forecast__rule gacha-forecast__rule--final">
                      <span>${this.t("thenProduct", { product: this.productLabel(option) })}</span>
                    </li>
                  </ol>
                  <button
                    class="button button--tonal"
                    type="button"
                    @click=${() => this.updateSettings({ prefix: [...prefix, { product: String(products[0].id), uses: 1 }] })}
                  >
                    ${this.t("addProduct")}
                  </button>
                `
              : nothing
          }
          <h4 class="detail-section-title">${this.t("customRewards")}</h4>
          ${
            seals && pickupTicket && memberTicket
              ? html`
                  <div class="cluster">
                    <button
                      type="button"
                      class="button button--tonal"
                      ?disabled=${rewards.length > 0}
                      @click=${() =>
                this.updateSettings({
                  rewards: [
                    {
                      target: "lot:ticket:" + pickupTicket.id,
                      amount: 1,
                      draw: seals.first,
                      weights: pickupTicket.weights,
                      counter: "seals",
                    },
                    {
                      target: "lot:ticket:" + memberTicket.id,
                      amount: 1,
                      draw: seals.first + seals.repeat,
                      every: seals.repeat,
                      weights: memberTicket.weights,
                      counter: "seals",
                    },
                  ],
                })}
                    >
                      ${this.t("sealPreset")}
                    </button>
                    <a class="button button--text" href=${seals.href.replace("/ja/", "/" + this.locale + "/")}>${this.t("sealNotice")}</a>
                  </div>
                `
              : nothing
          }
          ${
            rewards.length
              ? html`
                  <ul class="gacha-forecast__rules" role="list">
                    ${rewards.map((rule, i) => {
                      const set = (patch: Partial<typeof rule>) =>
                        this.updateSettings({ rewards: rewards.map((x, j) => (i === j ? { ...x, ...patch } : x)) });
                      return html`
                        <li class="gacha-forecast__rule">
                          ${this.select("reward", rule.target, [["points", this.t("bonusPoints")], ["lot:normal", this.t("lotNormal")], ["lot:pickup", this.t("lotPickup")], ["lot:member", this.t("lotMember")], ["lot:support", this.t("lotSupport")], ["lot:custom", this.t("lotCustom")], ...(this.tickets ?? []).map((t): [string, string] => ["lot:ticket:" + t.id, localizedText(t.title, this.locale)]), ...names], (target) => set({ target, weights: this.tickets?.find((t) => "lot:ticket:" + t.id === target)?.weights }))}
                          ${this.field("amount", rule.amount, (amount) => set({ amount }), 1)}
                          ${this.field(rule.counter === "seals" ? "sealStart" : "rewardStart", rule.draw, (draw) => set({ draw }))}
                          ${rule.target === "lot:custom" ? [...names, ["other", this.t("otherPrize")]].map(([key, label]) => numberField({ label, value: rule.weights?.[key] ?? 0, min: 0, step: 0.01, onInput: (value) => set({ weights: { ...rule.weights, [key]: value } }) })) : nothing}
                          ${this.field(rule.counter === "seals" ? "repeatSeals" : "repeatDraws", rule.every ?? 0, (every) => set({ every }))}
                          ${this.removeButton(this.t("customRewards"), () => this.updateSettings({ rewards: rewards.filter((_, j) => i !== j) }))}
                        </li>
                      `;
                    })}
                  </ul>
                `
              : nothing
          }
          <button
            class="button button--tonal"
            type="button"
            @click=${() => this.updateSettings({ rewards: [...rewards, { draw: 1, target: names[0][0], amount: 1 }] })}
          >
            ${this.t("addReward")}
          </button>
        </div>
      `,
    });
  }

  private comparisonSection(cards: Map<string, Row>, targets: ForecastTarget[], run?: () => void) {
    const ordered = [...cards].sort(
      ([, a], [, b]) => Number(prizeKind(b) === "member") - Number(prizeKind(a) === "member"),
    );
    const letter = (i: number): string =>
      (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
    const extra = !!this.settings.rewards?.length;
    const current = Object.fromEntries(targets.map((t) => [t.key, t.wanted]));
    const {count:suggested,rows:suggestions}=this.suggestions(cards,current);
    const currentKey = combinationKey(current);
    const list = [
      { combination: current, result: this.selected, current: true, index: -1 },
      ...this.combinations
        .map((combination, i) => ({ combination, result: this.rows[i], current: false, index: i }))
        .filter(({ combination }) => combinationKey(combination) !== currentKey),
    ];
    const pending = !this.worker && list.some((row) => !row.result);
    const n = (v: number | null | undefined) => (v == null ? "—" : this.n(v));
    const pair = (mean: unknown, p95: unknown) => html`
      <span class="gacha-forecast__pair"><span>${mean}</span><span>${p95}</span></span>
    `;
    const percent = (base: number | null, next: number | null) =>
      base && next !== null
        ? ((next - base) / base).toLocaleString(this.locale, {
            style: "percent",
            maximumFractionDigits: 1,
            signDisplay: "exceptZero",
          })
        : "";
    const heading = (label: string) => html`
      <th scope="col" class="is-numeric">
        ${label}
        <small class="gacha-forecast__pair detail-copy">
          <span>${this.t("meanShort")}</span><span>${this.t("p95Short")}</span>
        </small>
      </th>
    `;
    const choose = (row: (typeof list)[number]) => {
      if (currentKey && !this.combinations.some((c) => combinationKey(c) === currentKey)) {
        const rows = [...this.rows];
        if (this.selected) rows[this.combinations.length] = this.selected;
        this.combinations = [...this.combinations, current];
        this.rows = rows;
      }
      for (const key of cards.keys())
        this.copies.set(key, { wanted: row.combination[key] ?? 0, owned: this.copies.get(key)?.owned ?? 0 });
      this.selected = row.result;
      this.result = row.result?.extra;
      this.requestUpdate();
    };
    const done = (this.selected ? 1 : 0) + this.rows.length;
    return html`
      <section class="stack gacha-forecast__compare" aria-busy=${String(!!this.worker)}>
        ${renderDetailSectionHeading(this.t("compareGoals"), "difficulty")}
        <div class="cluster">
          <button
            class="button button--tonal"
            type="button"
            ?disabled=${!currentKey || this.combinations.some((c) => combinationKey(c) === currentKey)}
            @click=${() => this.addCombinations([current])}
          >
            ${this.t("addCurrent")}
          </button>
          <button
            class="button button--tonal"
            type="button"
            ?disabled=${!suggestions.length}
            @click=${() => this.addCombinations(suggestions)}
          >
            ${
              suggested > SUGGESTED_LIMIT
                ? this.t("suggestedLimit", { count: this.n(suggested), limit: this.n(SUGGESTED_LIMIT) })
                : this.t("addSuggested", { count: this.n(suggested) })
            }
          </button>
          ${
            this.combinations.length
              ? html`
                  <button
                    class="button button--text"
                    type="button"
                    @click=${() => {
                      this.combinations = [];
                      this.clearResult();
                    }}
                  >
                    ${this.t("clearCombinations")}
                  </button>
                `
              : nothing
          }
          ${
            pending && list.length > 1
              ? html`
                  <button class="button" type="button" ?disabled=${!run} @click=${() => run?.()}>
                    ${this.t("calculate")}
                  </button>
                `
              : nothing
          }
        </div>
        ${
          this.worker && this.total > 1
            ? html`
                <md-linear-progress
                  .value=${done / this.total}
                  aria-label=${this.t("comparisonProgress", { done: this.n(done), total: this.n(this.total) })}
                ></md-linear-progress>
              `
            : nothing
        }
        <ul class="gacha-forecast__legend" role="list">
          ${ordered.map(
            ([key, card], i) => html`
              <li class="gacha-forecast__identity">
                <span class="gacha-forecast__letter" aria-hidden="true">${letter(i)}</span>
                ${
                  card.image
                    ? html`
                        <img src=${String(card.image)} alt="" width="36" height="36" loading="lazy" />
                      `
                    : nothing
                }
                <span>
                  <span class="sr-only">${letter(i)}</span>
                  ${this.cardName(key, card)}
                  <small class="detail-copy">${this.cardIdentity(key, card)}</small>
                </span>
              </li>
            `,
          )}
        </ul>
        <div class="table-scroll" tabindex="0">
          <table class="data-table data-table--numeric gacha-forecast__matrix">
            <thead>
              <tr>
                <th scope="col">${this.t("goal")}</th>
                ${heading(this.t("base"))}
                ${extra ? html`${heading(this.t("withRewards"))}${heading(this.t("delta"))}` : nothing}
                <th scope="col"><span class="sr-only">${this.t("selectGoal")}</span></th>
              </tr>
            </thead>
            <tbody>
              ${list.map(
                (row) => html`
                  <tr class=${row.current ? "is-selected" : ""} aria-current=${row.current ? "true" : "false"}>
                    <th scope="row">
                      <span class="gacha-forecast__target">
                        ${ordered.map(
                          ([key], i) => html`
                            <span>${this.n(row.combination[key] ?? 0)}${letter(i)}</span>
                          `,
                        )}
                      </span>
                    </th>
                    <td class="is-numeric">${pair(n(row.result?.base.meanDraws), n(row.result?.base.p95Draws))}</td>
                    ${
                      extra
                        ? html`
                            <td class="is-numeric">
                              ${pair(n(row.result?.extra.meanDraws), n(row.result?.extra.p95Draws))}
                            </td>
                            <td class="is-numeric">
                              ${
                                row.result
                                  ? pair(
                                      html`${this.delta(row.result.base.meanDraws, row.result.extra.meanDraws)}
                                        <small class="detail-copy">
                                          ${percent(row.result.base.meanDraws, row.result.extra.meanDraws)}
                                        </small>`,
                                      this.delta(row.result.base.p95Draws, row.result.extra.p95Draws),
                                    )
                                  : "—"
                              }
                            </td>
                          `
                        : nothing
                    }
                    <td>
                      ${
                        row.current
                          ? nothing
                          : html`
                              <span class="cluster gacha-forecast__row-actions">
                                <button
                                  class="button button--text"
                                  type="button"
                                  ?disabled=${!!this.worker}
                                  @click=${() => choose(row)}
                                >
                                  ${this.t("selectGoal")}
                                </button>
                                ${this.removeButton(this.t("goal"), () => {
                                  this.combinations = this.combinations.filter((_, i) => i !== row.index);
                                  this.clearResult();
                                })}
                              </span>
                            `
                      }
                    </td>
                  </tr>
                `,
              )}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  private renderCard(key: string, card: Row, copies: Copies) {
    const name = this.cardName(key, card);
    const kind = this.cardKind(card);
    const rates = this.stockOf(key);
    const field = (what: keyof Copies) =>
      numberField({
        label: this.t(what),
        ariaLabel: `${name}: ${this.t(what)}`,
        value: copies[what],
        disabled: copies.wanted === 0,
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
        step: 1,
        invalid: !Number.isInteger(copies[what]),
        onInput: (count) => {
          if (copies[what] === count) return;
          this.copies.set(key, { ...copies, [what]: count });
          this.clearResult();
        },
      });
    return html`
      <li class="gacha-forecast__card" data-card=${key}>
        <label class="detail-object">
          <md-checkbox touch-target="wrapper"
            .checked=${copies.wanted > 0}
            aria-label=${`${kind}: ${name}`}
            @change=${(event: Event) => {
              this.copies.set(key, { ...copies, wanted: (event.currentTarget as HTMLInputElement).checked ? 1 : 0 });
              this.clearResult();
            }}
          ></md-checkbox>
          ${
            card.image
              ? html`
                  <img src=${String(card.image)} alt="" width="36" height="36" loading="lazy" />
                `
              : nothing
          }
          <span>
            ${name}
            <small class="detail-copy">${this.cardIdentity(key, card)}</small>
            ${
              this.redeem
                ? html`
                    <small>
                      ${
                        rates.length
                          ? rates
                              .map(({ cost, limit }) =>
                                this.t(limit ? "exchangeTier" : "exchangeUnlimited", {
                                  cost: this.n(cost),
                                  count: this.n(limit),
                                }),
                              )
                              .join(separator(this.locale))
                          : this.t("noCardExchange")
                      }
                    </small>
                  `
                : nothing
            }
          </span>
        </label>
        <div class="gacha-forecast__quantities">${field("wanted")}${field("owned")}</div>
      </li>
    `;
  }

  private renderResults(option: Row) {
    const r = this.result;
    const fact = (heading: string, value: string) => html`
      <div>
        <dt>${this.t(heading)}</dt>
        <dd>${value}</dd>
      </div>
    `;
    const incomplete = r?.status === "limited" || r?.status === "unreachable";
    const draws = (count: number | null | undefined, missing: string) =>
      count == null ? (incomplete ? this.t(missing) : "—") : this.n(count);
    const cost = (count: number | null | undefined, charges: ForecastResult["meanCharges"]) => {
      if (count == null) return "—";
      const paid = charges?.filter((c) => c.paid).reduce((sum, c) => sum + c.cost, 0) ?? 0;
      if (!paid || paid === count) return this.n(count) + " " + (paid ? this.t("paidPart") : this.currency(option));
      return this.n(paid) + " " + this.t("paidPart") + " + " + this.n(count - paid) + " " + this.t("anyPart");
    };
    let status = "";
    if (this.failed) status = this.t("failed");
    else if (this.worker && !r) status = this.t("running");
    else if (r && r.status !== "complete") {
      const percent = new Intl.NumberFormat(this.locale, { style: "percent", maximumFractionDigits: 3 });
      const probability = r.completionProbability;
      let chance = probability == null ? "—" : percent.format(probability);
      if (probability != null && probability > 0 && chance === percent.format(0))
        chance = `<${percent.format(0.00001)}`;
      for (const threshold of [0.95, 1]) {
        if (probability != null && probability < threshold && chance === percent.format(threshold))
          chance = `<${chance}`;
      }
      status = this.t(r.status, { draws: this.n(r.checkedDraws), chance });
    }
    return html`
      <div class="stack stack--tight" aria-live="polite" aria-busy=${String(!!this.worker && !r)}>
        ${
          this.worker && !r
            ? html`
                <md-linear-progress indeterminate aria-label=${this.t("running")}></md-linear-progress>
              `
            : nothing
        }
        <dl class="spec-list spec-list--split spec-list--numeric">
          ${fact("meanDraws", draws(r?.meanDraws, "noFiniteMean"))}${fact("p95Draws", draws(r?.p95Draws, "p95NotReached"))}
          ${fact("meanCost", cost(r?.meanCost, r?.meanCharges))}${fact("p95Cost", cost(r?.p95Cost, r?.p95Charges))}
        </dl>
        <span class="detail-copy" role="status">${status}</span>
      </div>
    `;
  }

  private sendToBudget(option: Row, targets: ForecastTarget[]) {
    if (!this.result || !this.release) return;
    const { meanDraws, meanCost, p95Draws, p95Cost } = this.result;
    const deadlines = this.redeem
      ? targets
          .filter((target) => target.wanted > target.owned)
          .flatMap((target) => (this.exchanges?.[target.key] ?? []).flatMap((offer) => offer.through ?? []))
      : [];
    if (
      !openGoal(`/${this.server}/${this.locale}/spending-budget/`, {
        plan: this.plan,
        basis: this.basis,
        goal: {
          server: this.server,
          release: this.release,
          pool: String(this.item.id),
          product: String(option.id),
          redeem: this.redeem,
          exchangeThrough: deadlines.length ? Math.min(...deadlines) : undefined,
          targets,
          settings: this.settings,
          rules: forecastRulesKey(this.item, this.exchanges),
          result: {
            meanDraws,
            meanCost,
            p95Draws,
            p95Cost,
            meanCharges: this.result.meanCharges,
            p95Charges: this.result.p95Charges,
          },
        },
      })
    )
      snackbar(this.t("budgetStorage"), { error: true });
  }

  render() {
    if (!this.item) return nothing;
    const cards = pickupCards(this.item);
    const options = (this.item.drawOptions ?? []) as Row[];
    if (!cards.size || !options.length) return nothing;
    const defaultIndex = options.reduce((best, candidate, index) => {
      const previous = options[best]!;
      if (Boolean(useLimitOf(candidate)) !== Boolean(useLimitOf(previous))) return useLimitOf(candidate) ? best : index;
      return drawCountOf(candidate) > drawCountOf(previous) ? index : best;
    }, 0);
    const index = this.productIndex ?? defaultIndex;
    const option = options[index]!;
    const manualExchange = this.settings.manualExchange ?? {};
    const hasExchangeData = !!this.exchanges && [...cards.keys()].some((key) => this.exchanges?.[key]?.length);
    const exchangeAvailable = hasExchangeData || Object.keys(manualExchange).length > 0;
    const initialKinds = new Set<string>();
    const targets: ForecastTarget[] = [];
    const rows = [...cards].map(([key, card]) => {
      const kind = prizeKind(card);
      const copies = this.copies.get(key) ?? { wanted: initialKinds.has(kind) ? 0 : 1, owned: 0 };
      initialKinds.add(kind);
      if (copies.wanted > 0) targets.push({ key, ...copies });
      return this.renderCard(key, card, copies);
    });
    const valid =
      Object.values(manualExchange).every((o) => o.cost > 0) &&
      targets.length > 0 &&
      targets.every(({ wanted, owned }) => Number.isSafeInteger(wanted) && Number.isSafeInteger(owned));
    const price = Number(option.firstPrice);
    const points = Number(option.gachaPoint) || 0;
    const limit = useLimitOf(option);
    const strategyChoices: [string, string][] = [
      ["draw", this.t("drawOnly")],
      ["redeem", this.t(exchangeAvailable ? "redeem" : this.exchanges ? "noExchange" : "missingExchange")],
    ];
    const summary = [
      this.t("stopEvery", { count: drawCountOf(option) }),
      price > 0 ? this.t("firstPrice", { amount: `${this.n(price)} ${this.currency(option)}` }) : "",
      limit ? this.t("useLimit", { count: this.n(limit) }) : "",
      this.redeem ? this.t("redeemAtExchange") : "",
      this.redeem ? this.t("points", { count: this.n(points), start: this.n(this.settings.points ?? 0) }) : "",
    ].filter(Boolean);
    return html`
      <section id="budget-forecast" class="detail-section gacha-forecast" data-gacha-forecast>
        ${renderDetailSectionHeading(this.t("title"), "stats")}
        <div class="gacha-forecast__tool">
          <div class="surface stack gacha-forecast__settings">
            <ul class="detail-object-list" role="list">
              ${rows}
            </ul>
            <md-outlined-select
              label=${this.message("catalog.recruitments.drawOptions")}
              .value=${String(index)}
              .displayText=${this.productLabel(option)}
              @change=${(e: Event) => {
                this.productIndex = Number((e.currentTarget as HTMLSelectElement).value);
                this.clearResult();
              }}
            >
              ${options.map(
                (product, i) => html`
                  <md-select-option value=${String(i)} ?selected=${index === i}>
                    <div slot="headline">${this.productLabel(product)}</div>
                  </md-select-option>
                `,
              )}
            </md-outlined-select>
            <md-outlined-select
              label=${this.t("strategy")}
              .value=${this.redeem ? "redeem" : "draw"}
              .displayText=${this.t(this.redeem ? "redeem" : "drawOnly")}
              @change=${(e: Event) => {
                this.redeem = (e.currentTarget as HTMLSelectElement).value === "redeem";
                this.clearResult();
              }}
            >
              ${strategyChoices.map(
                ([id, text]) => html`
                  <md-select-option
                    value=${id}
                    ?selected=${(id === "redeem") === this.redeem}
                    ?disabled=${id === "redeem" && !exchangeAvailable}
                  >
                    <div slot="headline">${text}</div>
                  </md-select-option>
                `,
              )}
            </md-outlined-select>
            ${this.stockPanel(cards, targets, hasExchangeData)} ${this.planPanel(cards, options, option)}
            <ul class="detail-copy gacha-forecast__summary" role="list">
              ${summary.map(
                (line) => html`
                  <li>${line}</li>
                `,
              )}
            </ul>
            ${
              this.worker
                ? html`
                    <button
                      class="button button--tonal gacha-forecast__primary"
                      type="button"
                      @click=${() => this.stop()}
                    >
                      ${this.message("common.actions.cancel")}
                    </button>
                  `
                : html`
                    <button
                      class="button gacha-forecast__primary"
                      type="button"
                      ?disabled=${!valid || (this.redeem && !exchangeAvailable)}
                      @click=${() => this.calculate(option, targets)}
                    >
                      ${this.t("calculate")}
                    </button>
                  `
            }
          </div>
          <div class="stack gacha-forecast__results">
            ${this.renderResults(option)}
            ${
              this.result &&
              this.release &&
              option.id &&
              (this.result.meanCost !== null || this.result.p95Cost !== null)
                ? html`
                    <button
                      class="button button--tonal"
                      type="button"
                      data-goal-export
                      @click=${() => this.sendToBudget(option, targets)}
                    >
                      ${this.t("budgetAction")}
                    </button>
                  `
                : nothing
            }
          </div>
        </div>
        ${this.comparisonSection(
          cards,
          targets,
          valid && !(this.redeem && !exchangeAvailable) ? () => this.calculate(option, targets) : undefined,
        )}
      </section>
    `;
  }
}

if (!customElements.get("gacha-forecast-panel")) customElements.define("gacha-forecast-panel", GachaForecastPanel);
