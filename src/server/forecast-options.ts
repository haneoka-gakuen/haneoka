import { contentPublished } from "../lib/content-publication";
import { staticVisibilityTime } from "./static-visibility";
import { gachaDrawTables, prizeKind } from "../lib/gacha-simulation";
import { type StaticCatalogRelease, fetchStaticCatalogBatch, asRecord } from "../lib/static-catalog-source";

import { announcementPageData } from "./announcement-page-data";

// Only offer this scenario when the notice specifies both exchange tiers and
// the per-pull grant. A notice describes the scheme, not eligibility of a pool.
async function sealScenario() {
  const { entries } = await announcementPageData("jp", "ja");
  for (const entry of entries) {
    const text = (entry.html ?? "")
      .replace(/<[^>]+>/gu, "")
      .normalize("NFKC")
      .replace(/\s+/gu, "");
    const grant = text.match(/(\d+)回ご利用いただくごとに[^。]*SPシール[^。]*?(\d+)枚/u);
    const first = text.match(/SPシール(\d+)枚:「?PickUpSSR確定ガチャチケット[^。]*。?※?1回まで交換可能/iu);
    const repeat = text.match(/SPシール(\d+)枚:「?SSRメンバー確定ガチャチケット[^。]*。?※?交換回数の制限はありません/u);
    if (!grant || !first || !repeat || Number(grant[1]) !== Number(grant[2])) continue;
    return { first: Number(first[1]), repeat: Number(repeat[1]), href: `/jp/ja/announcements/${entry.id}/` };
  }
}

export async function forecastOptions(
  item: Record<string, unknown>,
  catalog: unknown,
  server: "jp" | "intl",
  identity: StaticCatalogRelease,
) {
  const { catalogForecastExchanges, poolExchangeTargets } = await import("../lib/gacha-exchange-targets.ts");

  const supplemental: { tickets?: unknown; manual?: unknown; seals?: Awaited<ReturnType<typeof sealScenario>> } = {};
  // Ticket scenarios only need probability mass for the current featured cards.
  const featured = Array.isArray(item.featured) ? item.featured : [];
  const keys = new Set(featured.map((card) => prizeKind(card) + ":" + card.resourceId));
  if (featured.some((c) => prizeKind(c) === "member") && featured.some((c) => prizeKind(c) === "support"))
    supplemental.seals = await sealScenario();
  const now = staticVisibilityTime();
  const tickets = Object.values(asRecord(asRecord(catalog)?.entries) ?? {})
    .map(asRecord)
    .flatMap((row) => (row?.category === "ticket" && contentPublished(row, now) ? [String(row.id)] : []));
  if (keys.size && tickets.length) {
    const details = await fetchStaticCatalogBatch("gacha", tickets, server, identity);
    supplemental.tickets = [...details.values()].flatMap((ticket) => {
      if (!contentPublished(ticket, now) || ticket.pickUpSelectCount || !Array.isArray(ticket.drawOptions)) return [];
      const option = ticket.drawOptions.find((o) => o.drawCount === 1 && !o.guaranteedNew && !o.guaranteedCount);
      if (!option) return [];
      const weights: Record<string, number> = {};
      for (const lot of gachaDrawTables(ticket, option).ordinary) {
        const total = lot.prizes.reduce((n, p) => n + p.weight, 0);
        for (const p of lot.prizes) {
          const key = keys.has(p.prize.key) ? p.prize.key : "other";
          weights[key] = (weights[key] ?? 0) + (lot.weight * p.weight) / total;
        }
      }
      return Object.keys(weights).some((key) => keys.has(key))
        ? [{ id: String(ticket.id), title: ticket.title, weights }]
        : [];
    });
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
