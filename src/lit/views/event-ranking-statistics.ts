// L3 — GEB
// Input: Selected board, scores, fixed rank cutoffs, observed changes and other event songs.
// Output: Score-to-rank comparison, score distribution and same-event cutoff comparison.
// Pos: [Map](../L2-2.md); statistics view within event tracking.
// Effects/Dependencies: Renders computed observations and passes interactions to the statistics controller.
import { html, nothing } from "lit";
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import { accordion } from "../ui/accordion";
import { icon } from "../ui/icon";
import type { EventCardAnalysis } from "../../lib/event-card-analysis";
import "./event-card-analysis";
import type { CardInfo } from "./event-card-analysis";
import { parseStatsScore, type EventBoardComparison, type EventBoardStatistics, type EventRankingTrend, type EventSongSurge } from "../../lib/event-ranking-statistics";
import { renderDetailSectionHeading as heading } from "../shared/detail-section-heading";
import { historySelect } from "../ui/history-select";
import { emptyState, errorState, loadingState } from "../ui/state";
import { renderEventRankingTrend } from "./event-ranking-trend";
import { renderAnalysisCards } from "./ranking-analysis-cards";

import { separator } from "../../lib/natural-text";
type Board = EventBoardStatistics;
type Phase = "loading" | "ready" | "error";
export type EventRankingStatisticsView = {
  locale: string;
  t: (key: string, fallback: string) => string;
  boards: { value: string; label: string; language?: string }[];
  board: string;
  onBoard: (id: string) => void;
  phase: Phase;
  data?: Board;
  goal: string;
  place: number | null;
  onGoal: (value: string) => void;
  cardPhase: Phase | "idle";
  cardAnalysis?: EventCardAnalysis;
  cardInfo: CardInfo;
  onLoadCards: () => void;
  expanded: ReadonlySet<string>;
  onExpand: (id: string, open: boolean) => void;
  changes: { rank: number; delta: bigint | null }[];
  onTrend: () => void;
  trend?: EventRankingTrend;
  surges: EventSongSurge[];
  surgePhase: Phase | "idle";
  onSurges: () => void;
  showComparison: boolean;
  comparePhase: Phase | "idle";
  comparison: EventBoardComparison[];
  onCompare: () => void;
  onRetry: () => void;
  onHistory: () => void;
};
type View = EventRankingStatisticsView;
const signed = (value: bigint, view: View) =>
  new Intl.NumberFormat(view.locale, { signDisplay: "exceptZero" }).format(value);

/** The headline numbers: top, cutoffs and spread, each with its change since the earlier observation. */
function overview(view: View, data: Board) {
  const { t } = view;
  const changes = new Map(view.changes.map((change) => [change.rank, change.delta]));
  const tiles: { label: string; value: bigint; delta?: bigint | null }[] = [
    ...data.cuts.filter((cut) => [1, 10, 100].includes(cut.rank))
      .map((cut) => ({ label: `#${cut.rank}`, value: cut.score, delta: changes.get(cut.rank) })),
    ...(data.scores ? [
      { label: t("median", "Median"), value: data.scores.median },
      { label: "P90", value: data.scores.p90 },
    ] : []),
  ];
  return html`<dl class="statistics-tiles">
    ${tiles.map((tile) => html`<div class="statistics-tile">
      <dt>${tile.label}</dt>
      <dd>${tile.value.toLocaleString(view.locale)}</dd>
      ${tile.delta != null ? html`<dd class="statistics-tile__delta" data-trend=${tile.delta > 0n ? "up" : "flat"}>
        ${tile.delta > 0n ? icon("trending_up", 16) : nothing}${signed(tile.delta, view)}</dd>` : nothing}
    </div>`)}
  </dl>`;
}

/** Where a score lands on this board and how far the next cutoffs are. */
function position(view: View, data: Board) {
  const { t } = view;
  const goal = parseStatsScore(view.goal);
  if (goal === null || view.place === null) return nothing;
  const next = data.cuts.filter((cut) => cut.score > goal).at(-1);
  return html`<div class="statistics-position" role="status">
    <span class="statistics-position__rank">${view.place === 101 ? t("outside", "Outside the top 100") : `#${view.place}`}</span>
    ${next ? html`<span>#${next.rank}${separator()}${t("needed", "Points needed")} ${(next.score - goal).toLocaleString(view.locale)}</span>` : nothing}
  </div>`;
}

function cutoffPanel(view: View, data: Board) {
  const { t } = view;
  const goal = parseStatsScore(view.goal);
  const changes = new Map(view.changes.map(change => [change.rank, change.delta]));
  return html`<section class="surface statistics-card">
    <header class="statistics-card__header">
      ${heading(t("cutoffs", "Rank cutoffs"), "stats")}
      <button class="button button--text" type="button" @click=${view.onHistory}>${icon("show_chart", 18)}${t("history", "Rank history")}</button>
    </header>
    ${renderAnalysisCards("cutoffs", data.cuts.map((cut) => {
      const delta = changes.get(cut.rank);
      const reached = goal !== null && goal >= cut.score;
      return {
        title: `#${cut.rank}`, reached,
        metrics: [
          { label: t("score", "Score"), value: cut.score.toLocaleString(view.locale) },
          ...(delta == null ? [] : [{ label: t("trend", "Cutoff change"), value: signed(delta, view) }]),
          ...(goal !== null ? [{ label: t("needed", "Points needed"),
            value: reached ? html`<span aria-label="0">${icon("check", 18)}</span>` : (cut.score - goal).toLocaleString(view.locale) }] : []),
        ],
      };
    }))}
  </section>`;
}

function distributionPanel(view: View, data: Board) {
  const values = data.scores;
  if (!values) return nothing;
  const { t } = view;
  const goal = parseStatsScore(view.goal);
  const maxCount = Math.max(1, ...data.histogram.map(bin => bin.count));
  const compact = new Intl.NumberFormat(view.locale, { notation: "compact", maximumFractionDigits: 1 });
  return html`<section class="surface statistics-card">
    <header class="statistics-card__header">${heading(t("distribution", "Score distribution"), "difficulty")}</header>
    <div class="statistics-plot" role="img" aria-label=${t("distribution", "Score distribution")}>
      ${data.histogram.map(bin => {
        const mine = goal !== null && goal >= bin.from && goal <= bin.to;
        return html`<div class="statistics-bin" data-mine=${mine ? "true" : nothing}
          title=${`${bin.from.toLocaleString(view.locale)} – ${bin.to.toLocaleString(view.locale)}${separator()}${bin.count}`}>
          <span>${bin.count || ""}</span><i style=${`block-size:${Math.max(2, 100 * bin.count / maxCount)}%`}></i>
        </div>`;
      })}
    </div>
    <div class="statistics-axis tabular">
      <span>${compact.format(values.min)}</span>
      <span>${t("median", "Median")} ${compact.format(values.median)}</span>
      <span>${compact.format(values.max)}</span>
    </div>
    ${accordion({ id: "statistics-intervals", label: t("intervals", "Score ranges"), expanded: view.expanded.has("intervals"),
      onExpandedChange: open => view.onExpand("intervals", open), content: renderAnalysisCards("ranges", data.histogram.map(bin => ({
        title: `${bin.from.toLocaleString(view.locale)} – ${bin.to.toLocaleString(view.locale)}`,
        metrics: [{ label: t("players", "Players"), value: bin.count.toLocaleString(view.locale) }],
      }))) })}
  </section>`;
}

function comparison(view: View, data: Board) {
  const { t } = view;
  const rank100 = (board: Pick<Board, "cuts">) => board.cuts.find(cut => cut.rank === 100)?.score;
  const own = rank100(data);
  const boards: EventBoardComparison[] = [
    { ...data, value: view.board, label: view.board, ...view.boards.find(board => board.value === view.board) },
    ...view.comparison,
  ];
  const format = (n?: bigint) => n == null ? "—" : n.toLocaleString(view.locale);
  return accordion({ id: "statistics-compare", label: t("compare", "Compare event songs"), expanded: view.expanded.has("compare"),
    onExpandedChange: open => {
      view.onExpand("compare", open);
      if (open && view.comparePhase === "idle") view.onCompare();
    },
    content: view.comparePhase === "loading" ? loadingState(t("loading", "Loading"), { local: true })
      : view.comparePhase === "error" ? errorState(t("error", "Statistics unavailable"), t("retry", "Retry"), view.onCompare)
      : view.comparePhase === "ready" && !view.comparison.length ? emptyState({ title: t("noComparison", "No comparable songs") })
      : view.comparison.length ? renderAnalysisCards("comparison", boards.map((board) => {
        const cutoff = rank100(board);
        return {
          title: html`<span lang=${board.language || nothing}>${board.label}</span>`,
          metrics: [
            { label: "#10", value: format(board.cuts.find(c => c.rank === 10)?.score) },
            { label: "#50", value: format(board.cuts.find(c => c.rank === 50)?.score) },
            { label: "#100", value: format(cutoff) },
            { label: t("cutGap", "Top 100 vs selected song"), value: cutoff != null && own != null ? signed(cutoff - own, view) : "—" },
            { label: t("median", "Median"), value: format(board.scores?.median) },
            { label: "P25", value: format(board.scores?.p25) },
            { label: "P75", value: format(board.scores?.p75) },
            { label: "P90", value: format(board.scores?.p90) },
          ],
        };
      })) : nothing });
}

export function renderEventRankingStatistics(view: View) {
  const { data, t } = view;
  return html`<div class="ranking-statistics stack">
    <div class="statistics-toolbar">
      ${historySelect(t("board", "Board"), view.board, view.boards, view.onBoard)}
      <md-outlined-text-field class="statistics-score" label=${t("myScore", "My score")} inputmode="numeric"
        .value=${view.goal} @input=${(event: Event) => view.onGoal((event.currentTarget as MdOutlinedTextField).value)}>
      </md-outlined-text-field>
    </div>
    ${view.phase === "loading" ? loadingState(t("loading", "Loading"), { local: true })
      : view.phase === "error" ? errorState(t("error", "Statistics unavailable"), t("retry", "Retry"), view.onRetry)
      : !data?.scores ? emptyState({ title: t("empty", "No rankings yet") })
      : html`${overview(view, data)}${position(view, data)}
        <div class="statistics-overview">${cutoffPanel(view, data)}${distributionPanel(view, data)}</div>
        ${view.trend ? html`<section class="surface statistics-card">${renderEventRankingTrend(view)}</section>` : nothing}
        ${view.board.startsWith("challenges/") ? accordion({ id: "statistics-cards", label: t("cardAnalysis", "Card analysis"), expanded: view.expanded.has("cards"),
          onExpandedChange: open => {
            view.onExpand("cards", open);
            if (open && view.cardPhase === "idle") view.onLoadCards();
          },
          content: view.cardAnalysis ? html`<event-statistics-cards .locale=${view.locale} .data=${view.cardAnalysis}
                .cardInfo=${view.cardInfo} .t=${view.t}></event-statistics-cards>`
            : view.cardPhase === "error" ? errorState(t("error", "Statistics unavailable"), t("retry", "Retry"), view.onLoadCards)
            : view.cardPhase === "loading" ? loadingState(t("loading", "Loading"), { local: true }) : nothing }) : nothing}
        ${view.showComparison ? comparison(view, data) : nothing}`}
  </div>`;
}
