// L3 — GEB
// Input: Saved Arena points, complete public teams or population thresholds.
// Output: Score positioning, lineup concentration and tier distribution.
// Pos: [Map](../L2-2.md); read-only Arena analysis panels.
// Effects/Dependencies: Shares event statistics and card rendering. Only passes AP edits to its owner.
import { html, nothing } from "lit";
import type { MessageParams } from "@haneoka/i18n";
import { arenaTier, type ArenaRank } from "../../lib/arena";
import type { ArenaTimelineDto } from "../../lib/arena-history";
import type { EventCardAnalysis } from "../../lib/event-card-analysis";
import { parseStatsScore, rankingScorePosition, summarizeRankingScores } from "../../lib/event-ranking-statistics";
import { arenaRankName } from "../shared/arena-rule";
import { renderDetailSectionHeading as heading } from "../shared/detail-section-heading";
import { rankingCardThumbnail } from "../shared/game-records-cards";
import { icon } from "../ui/icon";
import { rankingPosition } from "../ui/ranking-position";
import type { CardInfo } from "./event-card-analysis";

export type ArenaInsightsView = {
  locale: string;
  t: (key: string, fallback: string, params?: MessageParams) => string;
};

type Population = NonNullable<ArenaTimelineDto["population"]>;

export function renderArenaDistribution(standings: NonNullable<ArenaTimelineDto["standings"]>,
  goal: string, onGoal: (value: string) => void, { locale, t }: ArenaInsightsView) {
  const scores = standings.points.map((value) => value === null ? null : BigInt(value));
  const { scores: stats, histogram, cuts } = summarizeRankingScores(scores, standings.atMs);
  if (!stats) return nothing;
  const input = parseStatsScore(goal);
  const placement = input === null ? null : rankingScorePosition(scores, input);
  const next = input === null ? undefined : cuts.filter(({ score }) => score > input).at(-1);
  const fmt = new Intl.NumberFormat(locale);
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const max = Math.max(...histogram.map(({ count }) => count));
  const title = t("distribution", "Points distribution");
  return html`<section class="surface arena-insights">
    <header class="arena-insights__header">
      ${heading(title, "difficulty")}
    </header>
    <div class="arena-insights__score">
      <md-outlined-text-field inputmode="numeric" label=${t("targetPoints", "Your points")} .value=${goal}
        @input=${(event: Event) => onGoal((event.currentTarget as HTMLInputElement).value)}></md-outlined-text-field>
      <output ?data-empty=${placement === null}>${placement === null ? nothing : html`
        <strong>${placement > 100 ? t("outsideTop", "Outside the top 100") : rankingPosition(placement, `#${fmt.format(placement)}`)}</strong>
        ${next && input !== null ? html`<span>${t("pointsToRank", "{points} points to #{rank}", {
          points: fmt.format(next.score - input), rank: fmt.format(next.rank),
        })}</span>` : nothing}`}</output>
    </div>
    <div class="arena-insights__histogram" role="img" aria-label=${title}>
      ${histogram.map(({ from, to, count }) => html`
        <div class="arena-insights__bin" ?data-selected=${input !== null && input >= from && input <= to}
          title=${`${fmt.format(from)} – ${fmt.format(to)} · ${fmt.format(count)}`}>
          <b>${count ? fmt.format(count) : ""}</b><i style=${`--fill:${count / max}`}></i>
        </div>`)}
    </div>
    <div class="arena-insights__axis">
      <span>${compact.format(stats.min)}</span>
      <span>${t("median", "Median")} ${compact.format(stats.median)}</span>
      <span>${compact.format(stats.max)}</span>
    </div>
  </section>`;
}

export function renderArenaTiers(data: Population, ranks: readonly ArenaRank[], icons: Readonly<Record<number, string>>,
  { locale, t }: ArenaInsightsView) {
  const counts = new Map<number, { rank: ArenaRank; count: number }>();
  const thresholds = [...data.atLeast].sort((a, b) => a.threshold - b.threshold);
  if (!thresholds.some(({ threshold }) => threshold === 0))
    thresholds.unshift({ threshold: 0, count: data.total });
  for (const [index, { threshold, count }] of thresholds.entries()) {
    const tier = arenaTier(ranks, threshold, data.observedAtMs);
    const n = count - (thresholds[index + 1]?.count ?? 0);
    if (!tier || n < 0) continue;
    counts.set(tier.rank, { rank: tier, count: (counts.get(tier.rank)?.count ?? 0) + n });
  }
  const fmt = new Intl.NumberFormat(locale);
  return html`<section class="surface arena-insights">
    <header class="arena-insights__header">
      ${heading(t("tierPopulation", "Players by rank"), "stats")}
      <strong class="arena-insights__total" aria-label=${`${t("totalPlayers", "Total players")} ${fmt.format(data.total)}`}>
        ${fmt.format(data.total)}
      </strong>
    </header>
    <ol class="arena-insights__tiers" role="list">
      ${[...counts.values()].reverse().map(({ rank, count }) => {
        const name = arenaRankName(rank.name, locale).replace(/\s*[0-9０-９]+\s*$/u, "").trim();
        const image = icons[rank.rank];
        return html`<li>
          <div class="arena-insights__tier-icon" aria-hidden="true">${image
            ? html`<img src=${image} alt="" width="32" height="32" loading="lazy" />`
            : icon("military_tech", 24)}</div>
          <span>${name}</span>
          <strong>${fmt.format(count)}</strong>
          <div class="arena-insights__track" aria-hidden="true"><i style=${`--fill:${count / Math.max(1, data.total)}`}></i></div>
        </li>`;
      })}
    </ol>
  </section>`;
}

export function renderArenaLineups(analysis: EventCardAnalysis, cardInfo: CardInfo, teamLabel: ArenaInsightsView["t"],
  { locale, t }: ArenaInsightsView) {
  const { teamCount, lineups, members } = analysis.selected;
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const fmt = new Intl.NumberFormat(locale);
  const face = (id: number) => {
    const info = cardInfo("member", id);
    return rankingCardThumbnail({ name: info.label, href: info.href, image: info.image,
      attributeIcon: info.attributeIcon, rarityIcon: info.rarityIcon });
  };
  const lowRarity = members.filter(({ id }) => ["R", "SR"].includes(cardInfo("member", id).rarityLabel ?? ""))
    .sort((a, b) => a.ranks[0]! - b.ranks[0]! || b.count - a.count)[0];
  return html`<section class="surface arena-insights arena-insights--lineups">
    <header class="arena-insights__header">
      ${heading(t("teamConcentration", "Lineup concentration"), "cards")}
    </header>
    <ol class="arena-insights__lineups" role="list">
      ${lineups.slice(0, 3).map(({ slots, count }, index) => html`
        <li><span>${rankingPosition(index + 1)}</span>
          <div class="arena-insights__faces">${slots.map(({ memberId }) => face(memberId))}</div>
          <strong>${percent.format(count / teamCount)}</strong>
        </li>`)}
    </ol>
    ${lowRarity ? html`<div class="surface arena-insights__spotlight row">
      ${face(lowRarity.id)}
      <span><small>${t("lowRarity", "Low-rarity spotlight")}</small><strong>${cardInfo("member", lowRarity.id).label}</strong></span>
      ${rankingPosition(lowRarity.ranks[0]!, `#${fmt.format(lowRarity.ranks[0]!)}`)}
    </div>` : nothing}
    <event-statistics-cards .locale=${locale} .data=${analysis} .t=${teamLabel} .cardInfo=${cardInfo}></event-statistics-cards>
  </section>`;
}
