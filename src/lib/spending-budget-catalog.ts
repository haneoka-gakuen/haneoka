// L3 — GEB
// Input: One pinned server release and its event, recruitment, shop and exchange entities.
// Output: Localized offers and recruitment targets, regional prices, claim days and recruitment sale windows.
// Pos: [Map](L2-2.md) · spending budget tool.
// Effects/Dependencies: Build-time catalog reads. The browser receives only selectable offers.
import type { Locale } from "../i18n/locales";
import { staticVisibilityTime } from "../server/static-visibility";
import { budgetGameDay, type RecruitmentWindow } from "./budget-gacha-goal";
import { contentPublished } from "./content-publication";
import { drawCountOf, prizeKind, useLimitOf } from "./gacha-simulation";
import { resolveLocalizedText } from "./localized-text";
import {
  jpShopReferencePrice,
  shopPaymentKind,
  shopPaymentPrices,
  shopPriceEntries,
  shopStarRewards,
} from "./shop-currency";
import type { FundingOffer } from "./budget-funding";
import type { BudgetProduct } from "./spending-budget";
import { asRecord, fetchStaticCatalog, fetchStaticCatalogBatch, staticCatalogRelease } from "./static-catalog-source";

type Row = Record<string, unknown>;
type Server = "jp" | "intl";
type LimitPeriod = NonNullable<BudgetProduct["limitPeriod"]>;

export interface BudgetEvent {
  id: string;
  title: string;
  start: string;
  end?: string;
  poolIds: string[];
}

export interface BudgetPool {
  id: string;
  title: string;
  start: string;
  end?: string;
  birthday: boolean;
  targetNames: Record<string, string>;
}

export interface BudgetOffer {
  id: string;
  title: string;
  sourceKind: "shop" | "exchange" | "gacha";
  sourceId: string;
  kind: "draw" | "material" | "shard";
  poolId?: string;
  bandId?: string;
  rewardCount?: number;
  currencyName?: string;
  vipRank?: number;
  playerRank?: number;
  recruitment?: RecruitmentWindow;
  product: BudgetProduct;
}

export interface BudgetCatalog {
  events: BudgetEvent[];
  pools: BudgetPool[];
  products: BudgetOffer[];
  funding: FundingOffer[];
  releaseId: string;
}

const resetPeriods: Record<number, LimitPeriod> = { 1: "total", 2: "day", 3: "week", 4: "month" };
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((row): row is Row => !!asRecord(row)) : [];
const name = (value: unknown, locale: Locale) => resolveLocalizedText(value, locale).text;
const amount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

function saleTimestamp(value: unknown): number | undefined {
  return (Array.isArray(value) ? value : [value]).find(
    (stamp): stamp is number => typeof stamp === "number" && stamp > 0,
  );
}

function saleDate(value: unknown, server: Server): string | undefined {
  const ms = saleTimestamp(value);
  return ms === undefined ? undefined : budgetGameDay(server, ms);
}

// Native MasterItem identities shared by both releases, one pair per MasterBand.
const bandRewards = new Map<number, { kind: "material" | "shard"; bandId: string }>();
for (const [bandId, prism, piece] of [
  [1, 28, 20000003],
  [2, 29, 20000007],
  [3, 30, 20000011],
  [4, 31, 20000015],
  [5, 32, 20000019],
] as const) {
  bandRewards.set(prism, { kind: "material", bandId: String(bandId) });
  bandRewards.set(piece, { kind: "shard", bandId: String(bandId) });
}

function bandReward(reward: Row) {
  return reward.resourceType === 1 ? bandRewards.get(Number(reward.resourceId)) : undefined;
}

function poolOffers(pool: Row, server: Server, locale: Locale): BudgetOffer[] {
  const poolId = String(pool.id);
  return rows(pool.drawOptions).flatMap((option) => {
    const payment = shopPaymentKind(option);
    const ticket = asRecord(pool.ticketItem);
    const currency =
      payment === "paidStars"
        ? "paid"
        : payment === "stars"
          ? "gems"
          : ticket?.id && ticket.image && ticket.image === option.currencyImage
            ? `resource:1:${ticket.id}`
            : undefined;
    if (!currency || !option.id) return [];
    const limit = useLimitOf(option);
    // Older public draw options omit MasterGachaProduct._resetType. Match only verified native offers.
    const legacyPeriod =
      currency === "paid" && limit === 1 && option.firstPrice === 0
        ? option.id === "4" && option.price === 50 && option.drawCount === 1
          ? "day"
          : option.id === "5" && option.price === 1200 && option.drawCount === 10
            ? "total"
            : undefined
        : undefined;
    const limitPeriod = resetPeriods[Number(option.resetType)] ?? legacyPeriod;
    const first = amount(option.firstPrice);
    if ((limit > 0 && !limitPeriod) || (option.firstPrice != null && option.firstPrice !== -1 && first === null)) return [];
    const id = `gacha:${poolId}:${option.id}`;
    const opens = Math.max(saleTimestamp(pool.startAt) ?? 0, saleTimestamp(option.startAt) ?? 0);
    const closes = Math.min(saleTimestamp(pool.endAt) ?? Infinity, saleTimestamp(option.endAt) ?? Infinity);
    const recruitment = opens > 0 && Number.isFinite(closes) && opens <= closes ? { opens, closes } : undefined;
    return [
      {
        id,
        title: name(pool.title, locale),
        sourceKind: "gacha",
        sourceId: poolId,
        kind: "draw",
        poolId,
        currencyName: name(option.currency, locale),
        recruitment,
        product: {
          id,
          currency,
          unitPrice: amount(option.price),
          unitsPerPurchase: drawCountOf(option),
          firstPrice: first && first > 0 ? first : undefined,
          limit,
          limitPeriod,
          availableFrom: opens > 0 ? budgetGameDay(server, opens) : undefined,
          availableThrough: Number.isFinite(closes) ? budgetGameDay(server, closes) : undefined,
        },
      },
    ];
  });
}

function shopOffers(shop: Row, server: Server, locale: Locale): BudgetOffer[] {
  const grants = rows(shop.rewards);
  const reward = grants.length === 1 ? grants[0] : undefined;
  const target = reward && bandReward(reward);
  const payment = asRecord(shop.payment);
  if (!target || !reward || !payment) return [];
  const paymentKind = shopPaymentKind(payment);
  const prices =
    paymentKind === "cash"
      ? shopPriceEntries(shopPaymentPrices(payment, server)).map(({ code, amount }) => ({
          currency: `cash:${code.toUpperCase()}`,
          price: amount,
        }))
      : paymentKind === "paidStars" || paymentKind === "stars"
        ? [{ currency: paymentKind === "paidStars" ? "paid" : "gems", price: amount(payment.price) }]
        : [];
  return prices.map(({ currency, price }) => {
    const sourceId = String(shop.id);
    const id = `shop:${sourceId}:${currency}`;
    return {
      ...target,
      id,
      sourceKind: "shop",
      sourceId,
      title: name(shop.title, locale),
      rewardCount: Number(reward.count),
      vipRank: Number(shop.vipRank) || undefined,
      playerRank: Number(shop.playerRank) || undefined,
      currencyName: currency.startsWith("cash:") ? currency.slice(5) : name(payment.currency, locale),
      product: {
        id,
        currency,
        unitsPerPurchase: 1,
        unitPrice: price,
        limit: Number(shop.limit),
        limitPeriod: resetPeriods[Number(shop.resetType)],
        availableFrom: saleDate(shop.startAt, server),
        availableThrough: saleDate(shop.endAt, server),
      },
    };
  });
}

function exchangeOffers(exchange: Row, server: Server, locale: Locale, now: number): BudgetOffer[] {
  const payment = asRecord(exchange.currency);
  if (!payment?.resourceType || !payment.resourceId) return [];
  const currency = `resource:${payment.resourceType}:${payment.resourceId}`;
  return rows(exchange.products).flatMap((option) => {
    const reward = asRecord(option.reward);
    const target = reward && bandReward(reward);
    if (!target || !reward || !option.id || !contentPublished(option, now)) return [];
    const sourceId = String(exchange.id);
    const id = `exchange:${sourceId}:${option.id}`;
    const starts = [saleDate(option.startAt, server), saleDate(exchange.startAt, server)].filter((v): v is string => !!v).sort();
    const ends = [saleDate(option.endAt, server), saleDate(exchange.endAt, server)].filter((v): v is string => !!v).sort();
    const fixed =
      Array.isArray(option.paymentSteps) &&
      !option.paymentSteps.length &&
      Array.isArray(option.paymentStepResourceCounts) &&
      !option.paymentStepResourceCounts.length;
    return [
      {
        ...target,
        id,
        sourceKind: "exchange",
        sourceId,
        title: `${name(exchange.title, locale)} · ${name(reward.name, locale)} ×${reward.count}`,
        rewardCount: Number(reward.count),
        currencyName: name(payment.name, locale),
        product: {
          id,
          currency,
          unitsPerPurchase: 1,
          unitPrice: fixed ? amount(option.cost) : null,
          limit: Number(option.limit),
          limitPeriod: resetPeriods[Number(option.resetType)],
          availableFrom: starts.at(-1),
          availableThrough: ends[0],
        },
      },
    ];
  });
}

function fundingOffer(shop: Row, passes: ReadonlyMap<string, Row>, server: Server, locale: Locale): FundingOffer[] {
  const payment = asRecord(shop.payment);
  if (!payment || shopPaymentKind(payment) !== "cash" || (shop.limit && shop.resetType !== 1)) return [];
  const rewards = rows(shop.rewards);
  const passReward = rewards.find((reward) => reward.resourceType === 6);
  // Direct star packs and the three mutually exclusive Our Notes passes.
  if (
    passReward
      ? ![1, 2, 3].includes(Number(passReward.resourceId)) || passReward.count !== 1
      : !rewards.every((reward) => reward.resourceType === 1 && (reward.resourceId === 1 || reward.resourceId === 2))
  )
    return [];
  const stars = shopStarRewards(rewards, passes);
  if (!stars.total) return [];
  const pass = passReward && passes.get(`monthly-${passReward.resourceId}`);
  const claims = rows(pass?.rewards).flatMap((row) => {
    const reward = asRecord(row.reward);
    if (reward?.resourceType !== 1 || (reward.resourceId !== 1 && reward.resourceId !== 2)) return [];
    return [
      {
        day: Number(row.day),
        paid: reward.resourceId === 2 ? Number(reward.count) : 0,
        free: reward.resourceId === 1 ? Number(reward.count) : 0,
      },
    ];
  });
  const prices = Object.fromEntries(
    shopPriceEntries(shopPaymentPrices(payment, server)).map((p) => [p.code.toUpperCase(), p.amount]),
  );
  return [
    {
      id: String(shop.id),
      title: name(shop.title, locale),
      prices,
      reference: jpShopReferencePrice(payment, server) !== undefined,
      paid: stars.paid,
      free: stars.free,
      duration: stars.days,
      claims,
      limit: Number(shop.limit),
      from: saleDate(shop.startAt, server),
      through: saleDate(shop.endAt, server),
      opensAt: saleTimestamp(shop.startAt),
      rank: Number(shop.playerRank),
      vip: Number(shop.vipRank),
    },
  ];
}

export async function loadBudgetCatalog(server: Server, locale: Locale): Promise<BudgetCatalog> {
  const release = await staticCatalogRelease(server);
  const now = staticVisibilityTime();
  const [eventRows, poolRows, shopRows, exchangeRows] = await Promise.all(
    ["events", "gacha", "shop", "exchange"].map(async (resource) => {
      const index = asRecord(await fetchStaticCatalog(resource, server, release));
      const entries = asRecord(index?.entries);
      if (!entries) throw new Error(`Missing budget catalog: ${server}/${resource}`);
      const ids = Object.entries(entries)
        .filter(([, row]) => contentPublished(row, now))
        .map(([id]) => id);
      const documents = await fetchStaticCatalogBatch(resource, ids, server, release);
      return [...documents.values()].filter((row) => contentPublished(row, now));
    }),
  );
  const publishedPoolIds = new Set(poolRows.map((row) => String(row.id)));
  const passIds = [
    ...new Set(
      shopRows.flatMap((shop) =>
        rows(shop.rewards)
          .filter((reward) => reward.resourceType === 6)
          .map((reward) => `monthly-${reward.resourceId}`),
      ),
    ),
  ];
  const passes = await fetchStaticCatalogBatch("passes", passIds, server, release);
  const pools = poolRows.map((row) => ({
    id: String(row.id),
    title: name(row.title, locale),
    start: saleDate(row.startAt, server) ?? "",
    end: saleDate(row.endAt, server),
    birthday: /birthday|バースデー|生日/iu.test(name(row.title, "ja")),
    targetNames: Object.fromEntries(rows(row.featured).flatMap((card) => {
      const kind = prizeKind(card);
      const title = name(card.name, locale);
      return kind !== "item" && title ? [[`${kind}:${card.resourceId}`, title]] : [];
    })),
  }));
  const events = eventRows.flatMap((row) => {
    const start = saleDate(row.startAt, server);
    if (!start) return [];
    return [
      {
        id: String(row.id),
        title: name(row.title, locale),
        start,
        end: saleDate(row.endAt, server),
        poolIds: rows(row.recruitments)
          .map((pool) => String(pool.id))
          .filter((id) => publishedPoolIds.has(id)),
      },
    ];
  });
  return {
    releaseId: release.releaseId,
    events,
    pools,
    funding: shopRows.flatMap((row) => fundingOffer(row, passes, server, locale)),
    products: [
      ...poolRows.flatMap((row) => poolOffers(row, server, locale)),
      ...shopRows.flatMap((row) => shopOffers(row, server, locale)),
      ...exchangeRows.flatMap((row) => exchangeOffers(row, server, locale, now)),
    ],
  };
}
