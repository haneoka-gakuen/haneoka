// L3 — GEB
// Input: One pinned server release and its event, recruitment, shop and exchange entities.
// Output: Localized offers and recruitment targets with catalogue artwork, regional prices, claim days and recruitment sale windows.
// Pos: [Map](L2-2.md) · spending budget tool.
// Effects/Dependencies: Build-time catalog reads. The browser receives only selectable offers.
import { catalogForecastExchanges } from "./gacha-exchange-targets";
import { forecastRulesKey } from "./gacha-forecast-exchange";
import { cardRarityName } from "./card-rarity";
import type { Locale } from "../i18n/locales";
import { staticVisibilityTime } from "../server/static-visibility";
import { budgetGameDay, type RecruitmentWindow } from "./budget-gacha-goal";
import { buildBudgetIncome } from "./budget-income-catalog";
import type { IncomeCatalog } from "./budget-income";
import { contentPublished } from "./content-publication";
import { publicMediaAddress } from "./document-address";
import { joinNatural } from "./natural-text";
import { drawCountOf, prizeKind, useLimitOf } from "./gacha-simulation";
import { resolveLocalizedText } from "./localized-text";
import { shopPaymentKind, shopPriceEntries, shopPaymentPrices, shopStarRewards } from "./shop-currency";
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
  image?: string;
  poolIds: string[];
}

export interface BudgetPool {
  id: string;
  title: string;
  start: string;
  end?: string;
  image?: string;
  birthday: boolean;
  rules: string;
  characters: string[];
  targetNames: Record<string, string>;
}

export interface BudgetOffer {
  id: string;
  title: string;
  image?: string;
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
  birthdays: { id: string; name: string; day: string }[];
  events: BudgetEvent[];
  pools: BudgetPool[];
  products: BudgetOffer[];
  funding: FundingOffer[];
  income: IncomeCatalog;
  releaseId: string;
}

const resetPeriods: Record<number, LimitPeriod> = { 1: "total", 2: "day", 3: "week", 4: "month" };
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((row): row is Row => !!asRecord(row)) : [];
const name = (value: unknown, locale: Locale) => resolveLocalizedText(value, locale).text;
const amount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** The catalogue's own artwork address, resolved the way catalogue tiles resolve it. */
function artwork(...values: unknown[]): string | undefined {
  const source = values.find((value): value is string => typeof value === "string" && !!value);
  if (!source) return undefined;
  return /^(?:https?:|\/)/.test(source) ? publicMediaAddress(source) : `/assets/${source.replace(/^\/+/, "")}`;
}

function saleTimestamp(value: unknown): number | undefined {
  return (Array.isArray(value) ? value : [value]).find(
    (stamp): stamp is number => typeof stamp === "number" && stamp > 0,
  );
}

function saleDate(value: unknown, server: Server): string | undefined {
  const ms = saleTimestamp(value);
  return ms === undefined ? undefined : budgetGameDay(server, ms);
}

type BandRewards = Map<number, { kind: "material" | "shard"; bandId: string }>;
function indexBandRewards(items: Row, bands: Row): BandRewards {
  const result: BandRewards = new Map();
  const groups = Object.values(bands)
    .map(asRecord)
    .filter((b): b is Row => !!b);
  for (const item of Object.values(items).map(asRecord)) {
    if (!item || !["BandLevelItem", "BandPiece"].includes(String(item.itemTypeName))) continue;
    const material = item.itemTypeName === "BandLevelItem";
    const band =
      groups.find((b) => Number(material ? b.prismItemId : b.ssrPieceItemId) === Number(item.itemId)) ??
      groups.find((b) => {
        const title = name(item.name, "ja"),
          bandName = name(b.bandName, "ja");
        return bandName && title.includes(bandName) && (material || /\bSSR\b/i.test(title));
      });
    if (band) result.set(Number(item.itemId), { kind: material ? "material" : "shard", bandId: String(band.bandId) });
  }
  return result;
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
    const resetType = option.resetType;
    const limitPeriod = resetPeriods[Number(resetType)];
    const first = amount(option.firstPrice);
    if ((limit > 0 && !limitPeriod) || (option.firstPrice != null && option.firstPrice !== -1 && first === null))
      return [];
    const id = `gacha:${poolId}:${option.id}`;
    const opens = Math.max(saleTimestamp(pool.startAt) ?? 0, saleTimestamp(option.startAt) ?? 0);
    const closes = Math.min(saleTimestamp(pool.endAt) ?? Infinity, saleTimestamp(option.endAt) ?? Infinity);
    const recruitment = opens > 0 && Number.isFinite(closes) && opens <= closes ? { opens, closes } : undefined;
    return [
      {
        id,
        title: name(pool.title, locale),
        image: artwork(pool.image),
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

function shopOffers(bands: BandRewards, shop: Row, server: Server, locale: Locale): BudgetOffer[] {
  const grants = rows(shop.rewards);
  const reward = grants.length === 1 ? grants[0] : undefined;
  const target = reward?.resourceType === 1 && bands.get(Number(reward.resourceId));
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
      image: artwork(shop.image, reward.image),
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

function exchangeOffers(bands: BandRewards, exchange: Row, server: Server, locale: Locale, now: number): BudgetOffer[] {
  const payment = asRecord(exchange.currency);
  if (!payment?.resourceType || !payment.resourceId) return [];
  const currency = `resource:${payment.resourceType}:${payment.resourceId}`;
  return rows(exchange.products).flatMap((option) => {
    const reward = asRecord(option.reward);
    const target = reward?.resourceType === 1 && bands.get(Number(reward.resourceId));
    if (!target || !reward || !option.id || !contentPublished(option, now)) return [];
    const sourceId = String(exchange.id);
    const id = `exchange:${sourceId}:${option.id}`;
    const starts = [saleDate(option.startAt, server), saleDate(exchange.startAt, server)]
      .filter((v): v is string => !!v)
      .sort();
    const ends = [saleDate(option.endAt, server), saleDate(exchange.endAt, server)]
      .filter((v): v is string => !!v)
      .sort();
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
        title: joinNatural([name(exchange.title, locale), `${name(reward.name, locale)} ×${reward.count}`], locale),
        image: artwork(reward.image, exchange.image),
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
  if (!payment || shopPaymentKind(payment) !== "cash") return [];
  const rewards = rows(shop.rewards);
  const passReward = rewards.find((reward) => reward.resourceType === 6);
  if (passReward && (!passes.has(`monthly-${passReward.resourceId}`) || passReward.count !== 1)) return [];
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
      paid: stars.paid,
      free: stars.free,
      duration: stars.days,
      claims,
      limit: Number(shop.limit),
      limitPeriod: resetPeriods[Number(shop.resetType)],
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
  const collection = async (resource: string) => {
    const index = asRecord(await fetchStaticCatalog(resource, server, release));
    const entries = asRecord(index?.entries);
    if (!entries) throw new Error(`Missing budget catalog: ${server}/${resource}`);
    const ids = Object.entries(entries)
      .filter(([, row]) => contentPublished(row, now))
      .map(([id]) => id);
    const documents = await fetchStaticCatalogBatch(resource, ids, server, release);
    return new Map([...documents].filter(([, row]) => contentPublished(row, now)));
  };
  const [eventsById, poolsById, shops, exchanges, passes, logins] = await Promise.all([
    collection("events"),
    collection("gacha"),
    collection("shop"),
    collection("exchange"),
    collection("passes"),
    collection("login-campaigns"),
  ]);
  const [items, bands, gacha, characters] = await Promise.all(
    ["items", "bands", "gacha", "characters"].map((resource) => fetchStaticCatalog(resource, server, release)),
  );
  const bandRewards = indexBandRewards(asRecord(asRecord(items)?.items) ?? {}, asRecord(bands) ?? {});
  const eventRows = [...eventsById.values()];
  const poolRows = [...poolsById.values()];
  const income = await buildBudgetIncome(server, locale, release, eventRows, passes, [...logins.values()], now);
  const pools = poolRows.map((row) => ({
    id: String(row.id),
    title: name(row.title, locale),
    start: saleDate(row.startAt, server) ?? "",
    end: saleDate(row.endAt, server),
    image: artwork(row.image),
    rules: forecastRulesKey(row, catalogForecastExchanges(row, gacha, server === "jp" ? "jp" : "global-hmt")),
    characters: [
      ...new Set(
        rows(row.featured)
          .flatMap((card) => rows(card.characterDetails).map((c) => String(c.characterId)))
          .filter(Boolean),
      ),
    ],
    birthday: rows(row.featured).some((card) => cardRarityName(card.rarity) === "BD"),
    targetNames: Object.fromEntries(
      rows(row.featured).flatMap((card) => {
        const kind = prizeKind(card);
        const title = name(card.name, locale);
        return kind !== "item" && title ? [[`${kind}:${card.resourceId}`, title]] : [];
      }),
    ),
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
        image: artwork(row.image, row.backgroundImage),
        poolIds: rows(row.recruitments)
          .map((pool) => String(pool.id))
          .filter((id) => poolsById.has(id)),
      },
    ];
  });
  return {
    birthdays: Object.values(asRecord(characters) ?? {})
      .flatMap((value) => {
        const c = asRecord(value),
          birthday = asRecord(c?.birthday);
        return c && birthday?.month && birthday.day && contentPublished(c, now)
          ? [
              {
                id: String(c.characterId),
                name: name(c.characterName, locale),
                day: [birthday.month, birthday.day].map((v) => String(v).padStart(2, "0")).join("-"),
              },
            ]
          : [];
      })
      .sort((a, b) => a.day.localeCompare(b.day)),
    releaseId: release.releaseId,
    events,
    pools,
    income,
    funding: [...shops.values()].flatMap((row) => fundingOffer(row, passes, server, locale)),
    products: [
      ...poolRows.flatMap((row) => poolOffers(row, server, locale)),
      ...[...shops.values()].flatMap((row) => shopOffers(bandRewards, row, server, locale)),
      ...[...exchanges.values()].flatMap((row) => exchangeOffers(bandRewards, row, server, locale, now)),
    ],
  };
}
