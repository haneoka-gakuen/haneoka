// L3 — GEB
// Input: 当前区服和版本、招募的 UP 卡、商品与同版兑换资料、玩家勾选的目标和份数。
// Output: 可停抽节点的平均／95% 抽数、消耗与求解状态。
// Pos: [Map](L2-2.md)；招募实体详情。
// Effects/Dependencies: 参数变化或离开卡池时终止预测 Worker。
import { LitElement, html, nothing } from "lit";
import { clientText } from "../i18n/client";
import { goalHandoff, openGoal, type GoalBasis } from "../lib/budget-gacha-goal";
import type { ForecastResult, ForecastTarget } from "../lib/gacha-forecast";
import type { ForecastExchanges } from "../lib/gacha-forecast-exchange";
import { drawCountOf, prizeKind, useLimitOf } from "../lib/gacha-simulation";
import { separator } from "../lib/natural-text";
import { snackbar } from "../lib/snackbar";
import type { ForecastRequest } from "./gacha-forecast-worker";
import { localizedText } from "./shared/catalog";
import { renderDetailSectionHeading } from "./shared/detail-section-heading";
import { numberField } from "./ui/controls";

type Row = Record<string, unknown>;
type Copies = Pick<ForecastTarget, "wanted" | "owned">;

function pickupCards(item: Row) {
  const cards = new Map<string, Row>();
  for (const card of (item.featured ?? []) as Row[]) {
    const kind = prizeKind(card);
    if (kind !== "item") cards.set(`${kind}:${card.resourceId}`, card);
  }
  return cards;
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
  declare server: string;
  declare release?: string;
  declare sourceId?: string;
  private plan = "";
  private basis: GoalBasis = "mean";
  private copies = new Map<string, Copies>();
  private productIndex?: number;
  private redeem = false;
  private worker?: Worker;
  private result?: ForecastResult;
  private failed = false;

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
    const transfer = goalHandoff(this.server);
    if (!transfer || transfer.goal.pool !== String(this.item.id)) {
      this.plan = new URL(location.href).searchParams.get("budgetPlan") || "";
      return;
    }
    this.plan = transfer.plan;
    this.basis = transfer.basis;
    const options = (this.item.drawOptions ?? []) as Row[];
    const index = options.findIndex((option) => String(option.id) === transfer.goal.product);
    if (index >= 0) this.productIndex = index;
    const saved = new Map(transfer.goal.targets.map((t) => [t.key, t]));
    this.copies = new Map([...pickupCards(this.item).keys()].map((key) => {
      const { wanted, owned } = saved.get(key) ?? { wanted: 0, owned: 0 };
      return [key, { wanted, owned }];
    }));
    this.redeem = transfer.goal.redeem;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.clearResult();
  }

  private clearResult() {
    this.worker?.terminate();
    this.worker = undefined;
    this.result = undefined;
    this.failed = false;
    this.requestUpdate();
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

  private calculate(option: Row, targets: ForecastTarget[]) {
    this.clearResult();
    try {
      const worker = new Worker(new URL("./gacha-forecast-worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<ForecastResult>) => {
        if (this.worker !== worker) return;
        this.clearResult();
        this.result = data;
      };
      worker.onerror = () => {
        if (this.worker !== worker) return;
        this.clearResult();
        this.failed = true;
      };
      const { id, drawOptions, rates, guaranteeRule, pickUpSelectCount, ceilings, bonuses } = this.item;
      worker.postMessage({
        source: { server: this.server, release: this.release, sourceId: this.sourceId },
        item: { id, drawOptions, rates, guaranteeRule, pickUpSelectCount, ceilings, bonuses },
        option,
        targets,
        exchanges: this.redeem ? this.exchanges : undefined,
      } satisfies ForecastRequest);
    } catch {
      this.clearResult();
      this.failed = true;
    }
  }

  private renderCard(key: string, card: Row, copies: Copies) {
    const name = localizedText(card.name, this.locale) || `#${card.resourceId}`;
    const secondary = localizedText(card.secondary, this.locale);
    const kind = this.message(prizeKind(card) === "member" ? "navigation.memberCards" : "navigation.supportCards");
    const rates = this.exchanges?.[key] ?? [];
    const field = (what: keyof Copies) =>
      numberField({
        label: this.t(what),
        ariaLabel: `${name} · ${this.t(what)}`,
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
          <input type="checkbox" .checked=${copies.wanted > 0} aria-label=${`${kind} · ${name}`}
            @change=${(event: Event) => {
              this.copies.set(key, { ...copies, wanted: (event.currentTarget as HTMLInputElement).checked ? 1 : 0 });
              this.clearResult();
            }} />
          ${
          card.image
            ? html`
                <img src=${String(card.image)} alt="" width="36" height="36" loading="lazy" />
              `
            : nothing
        }
          <span>
            ${name}
            <small class="detail-copy">
              ${[kind, secondary !== name ? secondary : ""].filter(Boolean).join(separator(this.locale))}
            </small>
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
    const cost = (count: number | null | undefined) =>
      count == null ? "—" : `${this.n(count)} ${this.currency(option)}`;
    let status = "";
    if (this.failed) status = this.t("failed");
    else if (this.worker) status = this.t("running");
    else if (r && r.status !== "complete") {
      const percent = new Intl.NumberFormat(this.locale, { style: "percent", maximumFractionDigits: 3 });
      const probability = r.completionProbability;
      let chance = probability == null ? "—" : percent.format(probability);
      if (probability != null && probability > 0 && chance === percent.format(0)) chance = `<${percent.format(0.00001)}`;
      for (const threshold of [0.95, 1]) {
        if (probability != null && probability < threshold && chance === percent.format(threshold)) chance = `<${chance}`;
      }
      status = this.t(r.status, {
        draws: this.n(r.checkedDraws),
        chance,
      });
    }
    return html`
      <div class="stack stack--tight" aria-live="polite" aria-busy=${String(!!this.worker)}>
        <dl class="spec-list spec-list--split spec-list--numeric">
          ${fact("meanDraws", draws(r?.meanDraws, "noFiniteMean"))}${fact("p95Draws", draws(r?.p95Draws, "p95NotReached"))}
          ${fact("meanCost", cost(r?.meanCost))}${fact("p95Cost", cost(r?.p95Cost))}
        </dl>
        <span class="detail-copy" role="status">${status}</span>
      </div>
    `;
  }

  private sendToBudget(option: Row, targets: ForecastTarget[]) {
    if (!this.result || !this.release) return;
    const { meanDraws, meanCost, p95Draws, p95Cost } = this.result;
    const deadlines = this.redeem
      ? targets.filter((target) => target.wanted > target.owned).flatMap((target) =>
          (this.exchanges?.[target.key] ?? []).flatMap((offer) => offer.through ?? []),
        )
      : [];
    if (!openGoal(`/${this.server}/${this.locale}/spending-budget/`, {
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
        result: { meanDraws, meanCost, p95Draws, p95Cost },
      },
    })) snackbar(this.t("budgetStorage"), { error: true });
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
    const exchangeAvailable = !!this.exchanges && [...cards.keys()].some((key) => this.exchanges?.[key]?.length);
    const initialKinds = new Set<string>();
    const targets: ForecastTarget[] = [];
    const rows = [...cards].map(([key, card]) => {
      const kind = prizeKind(card);
      const copies = this.copies.get(key) ?? { wanted: initialKinds.has(kind) ? 0 : 1, owned: 0 };
      initialKinds.add(kind);
      if (copies.wanted > 0) targets.push({ key, ...copies });
      return this.renderCard(key, card, copies);
    });
    const valid = targets.length > 0 && targets.every(({ wanted, owned }) =>
      Number.isSafeInteger(wanted) && Number.isSafeInteger(owned));
    const price = Number(option.firstPrice);
    const points = Number(option.gachaPoint) || 0;
    const limit = useLimitOf(option);
    const strategy = this.t(this.redeem ? "redeem" : "drawOnly");
    return html`
      <section id="budget-forecast" class="detail-section gacha-forecast" data-gacha-forecast>
        ${renderDetailSectionHeading(this.t("title"), "stats")}
        <ul class="detail-object-list" role="list">
          ${rows}
        </ul>
        <div class="stack">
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
            .displayText=${strategy}
            @change=${(e: Event) => {
            this.redeem = (e.currentTarget as HTMLSelectElement).value === "redeem";
            this.clearResult();
          }}
          >
            <md-select-option value="draw" ?selected=${!this.redeem}>
              <div slot="headline">${this.t("drawOnly")}</div>
            </md-select-option>
            <md-select-option value="redeem" ?selected=${this.redeem} ?disabled=${!exchangeAvailable}>
              <div slot="headline">
                ${this.t(exchangeAvailable ? "redeem" : this.exchanges ? "noExchange" : "missingExchange")}
              </div>
            </md-select-option>
          </md-outlined-select>
          <div class="detail-copy">
            ${[
          this.t("stopEvery", { count: drawCountOf(option) }),
          price > 0 ? this.t("firstPrice", { amount: `${this.n(price)} ${this.currency(option)}` }) : "",
          limit ? this.t("useLimit", { count: this.n(limit) }) : "",
          this.redeem ? this.t("redeemAtExchange") : "",
          this.redeem ? this.t("points", { count: this.n(points) }) : "",
        ]
          .filter(Boolean)
          .join(separator(this.locale))}
          </div>
          ${
          this.worker
            ? html`
                <button class="button button--tonal" type="button" @click=${() => this.clearResult()}>
                  ${this.message("common.actions.cancel")}
                </button>
              `
            : html`
                <button
                  class="button"
                  type="button"
                  ?disabled=${!valid || (this.redeem && !exchangeAvailable)}
                  @click=${() => this.calculate(option, targets)}
                >
                  ${this.t("calculate")}
                </button>
              `
        }
        </div>
        ${this.renderResults(option)}
        ${
          this.result && this.release && option.id && (this.result.meanCost !== null || this.result.p95Cost !== null)
            ? html`
                <button class="button button--tonal" type="button" data-goal-export
                  @click=${() => this.sendToBudget(option, targets)}>
                  ${this.t("budgetAction")}
                </button>
              `
            : nothing
        }
      </section>
    `;
  }
}

if (!customElements.get("gacha-forecast-panel")) customElements.define("gacha-forecast-panel", GachaForecastPanel);
