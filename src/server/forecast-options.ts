import { cardRarityName } from "../lib/card-rarity";
import { contentPublished } from "../lib/content-publication";
import type { ForecastSealScenario } from "../lib/gacha-forecast";
import { gachaDrawTables, prizeKind } from "../lib/gacha-simulation";
import { shopPaymentKind } from "../lib/shop-currency";
import {
  type StaticCatalogRelease,
  asRecord,
  fetchOptionalStaticCatalog,
  fetchStaticCatalogBatch,
} from "../lib/static-catalog-source";
import { staticVisibilityTime } from "./static-visibility";

type Row = Record<string, unknown>;

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : [];
}

function featuredKeys(item: Row) {
  return new Set(rows(item.featured).map((card) => prizeKind(card) + ":" + card.resourceId));
}

function sameTimestamp(left: unknown, right: unknown) {
  return (
    Array.isArray(left) && Array.isArray(right) && left.some((stamp, index) => stamp > 0 && stamp === right[index])
  );
}

function sameSet<T>(left: Set<T>, right: Set<T>) {
  return left.size === right.size && [...left].every((key) => right.has(key));
}

function sameAsset(left: unknown, right: unknown) {
  return (
    typeof left === "string" &&
    left.length > 0 &&
    typeof right === "string" &&
    left.split("?")[0] === right.split("?")[0]
  );
}

function ticketProjection(ticket: Row, keys: Set<string>) {
  if (ticket.pickUpSelectCount) return [];
  const ticketItem = asRecord(ticket.ticketItem);
  const option = rows(ticket.drawOptions).find(
    (row) => row.drawCount === 1 && !row.guaranteedNew && (!row.guaranteedCount || ticket.guaranteeRule !== "redraw"),
  );
  if (!option) return [];
  const { ordinary, guarantee, ensured } = gachaDrawTables(ticket, option);
  const lots = guarantee ? ensured : ordinary;
  const weights: Record<string, number> = {};
  for (const lot of lots) {
    const total = lot.prizes.reduce((n, p) => n + p.weight, 0);
    for (const { prize, weight } of lot.prizes) {
      const key = keys.has(prize.key) ? prize.key : "other";
      weights[key] = (weights[key] ?? 0) + (lot.weight * weight) / total;
    }
  }
  if (!Object.keys(weights).some((key) => keys.has(key))) return [];
  return [
    {
      id: String(ticket.id),
      title: ticket.title,
      weights,
      ticketItemId:
        option.price === 1 && sameAsset(option.currencyImage, ticketItem?.image) ? ticketItem?.id : undefined,
      memberOnly: lots.every((lot) =>
        lot.prizes.every(({ prize }) => prize.kind === "member" && cardRarityName(prize.rarity) === "SSR"),
      ),
      startAt: ticket.startAt,
    },
  ];
}

async function sealScenario(
  item: Row,
  entries: Record<string, unknown>,
  tickets: ReturnType<typeof ticketProjection>,
  keys: Set<string>,
  server: "jp" | "intl",
  identity: StaticCatalogRelease,
  now: number,
): Promise<ForecastSealScenario | undefined> {
  if (
    !tickets.length ||
    (item.category !== "stars" && item.category !== "ticket") ||
    !Array.isArray(item.bonuses) ||
    !item.bonuses.length
  )
    return undefined;

  const { value } = await fetchOptionalStaticCatalog("exchange", server, identity);
  const shops = Object.values(asRecord(asRecord(value)?.entries) ?? {})
    .map(asRecord)
    .flatMap((shop) =>
      shop &&
      Array.isArray(shop.category) &&
      shop.category[0] === "SPシール交換所" &&
      contentPublished(shop, now) &&
      sameTimestamp(item.startAt, shop.startAt)
        ? [String(shop.id)]
        : [],
    );
  const matches: ForecastSealScenario[] = [];
  for (const shop of (await fetchStaticCatalogBatch("exchange", shops, server, identity)).values()) {
    // The exchange currency's native asset is tagged with the linked Star gacha ID.
    const currency = asRecord(shop.currency);
    const poolId = String(currency?.image ?? "").match(/\/item_icon_seal_gacha_(\d+)\.png(?:\?|$)/u)?.[1];
    if (!poolId || currency?.resourceType !== 1) continue;
    const mainId = String(Number(poolId));
    const main = item.id === mainId ? item : asRecord(entries[mainId]);
    if (main?.category !== "stars" || !sameTimestamp(main.startAt, shop.startAt)) continue;

    if (mainId !== item.id) {
      if (item.category !== "ticket" || !sameTimestamp(main.endAt, item.endAt) || !sameSet(featuredKeys(main), keys))
        continue;
      const paid = (await fetchStaticCatalogBatch("gacha", [mainId], server, identity)).get(mainId);
      if (!Array.isArray(paid?.bonuses) || !sameSet(new Set(paid.bonuses), new Set(item.bonuses))) continue;
    }

    const offers = rows(shop.products).flatMap((offer) => {
      const reward = asRecord(offer.reward);
      if (
        reward?.resourceType !== 1 ||
        reward.count !== 1 ||
        offer.resetType !== 1 ||
        typeof offer.cost !== "number" ||
        !Number.isSafeInteger(offer.cost) ||
        offer.cost <= 0 ||
        !Array.isArray(offer.paymentSteps) ||
        offer.paymentSteps.length ||
        !Array.isArray(offer.paymentStepResourceCounts) ||
        offer.paymentStepResourceCounts.length
      )
        return [];
      const candidates = tickets.filter(
        (ticket) => ticket.ticketItemId === reward.resourceId && sameTimestamp(ticket.startAt, shop.startAt),
      );
      return candidates.length === 1 ? [{ ticket: candidates[0]!, cost: offer.cost, limit: offer.limit }] : [];
    });
    const first = offers.filter(
      ({ ticket, limit }) => limit === 1 && sameSet(new Set(Object.keys(ticket.weights)), keys),
    );
    const repeat = offers.filter(({ ticket, limit }) => limit === 0 && ticket.memberOnly);
    if (first.length !== 1 || repeat.length !== 1) continue;
    const products = rows(item.drawOptions).flatMap((option) => {
      if (typeof option.price !== "number" || option.price <= 0) return [];
      const payment = shopPaymentKind(option);
      const earnsSeal =
        mainId === item.id
          ? payment === "stars" || payment === "paidStars"
          : sameAsset(option.currencyImage, asRecord(item.ticketItem)?.image);
      return earnsSeal ? [String(option.id)] : [];
    });
    if (!products.length) continue;
    matches.push({
      first: first[0]!.cost,
      repeat: repeat[0]!.cost,
      href: "/" + server + "/ja/exchange/" + shop.id + "/",
      pickupTicket: first[0]!.ticket.id,
      memberTicket: repeat[0]!.ticket.id,
      products,
    });
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export async function forecastOptions(
  item: Row,
  catalog: unknown,
  server: "jp" | "intl",
  identity: StaticCatalogRelease,
) {
  const { catalogForecastExchanges, poolExchangeTargets } = await import("../lib/gacha-exchange-targets.ts");

  const supplemental: {
    tickets?: { id: string; title: unknown; weights: Record<string, number> }[];
    manual?: unknown;
    seals?: ForecastSealScenario;
  } = {};
  const keys = featuredKeys(item);
  const now = staticVisibilityTime();
  const entries = asRecord(asRecord(catalog)?.entries) ?? {};
  const ticketIds = Object.values(entries)
    .map(asRecord)
    .flatMap((row) => (row?.category === "ticket" && contentPublished(row, now) ? [String(row.id)] : []));
  if (keys.size && ticketIds.length) {
    const details = await fetchStaticCatalogBatch("gacha", ticketIds, server, identity);
    const tickets = [...details.values()].flatMap((ticket) =>
      contentPublished(ticket, now) ? ticketProjection(ticket, keys) : [],
    );
    supplemental.tickets = tickets.map(({ id, title, weights }) => ({ id, title, weights }));
    supplemental.seals = await sealScenario(item, entries, tickets, keys, server, identity, now);
  }
  const region = server === "jp" ? "jp" : "global-hmt";
  const exchanges = catalogForecastExchanges(item, catalog, region);
  if (!exchanges) {
    const { projectForecastExchanges } = await import("../lib/gacha-forecast-exchange.ts");
    const history = asRecord(asRecord(catalog)?.history);
    supplemental.manual = projectForecastExchanges(
      item,
      poolExchangeTargets(item, history?.exchanges, region),
      "manual",
    );
  }
  return { exchanges, supplemental };
}
