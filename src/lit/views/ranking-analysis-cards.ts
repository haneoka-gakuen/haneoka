// L3 — GEB
// Input: A ranking group and localized label/value metrics.
// Output: Responsive M3E scorecards, compact ranges or comparison cards.
// Pos: [Map](../L2-2.md); shared ranking analysis content.
// Effects/Dependencies: Renders semantic lists and definitions without side effects.
import { html, nothing } from "lit";

export type AnalysisMetric = { label: string; value: unknown };
export type AnalysisCard = { title: unknown; metrics: readonly AnalysisMetric[]; reached?: boolean };
type Layout = "cutoffs" | "ranges" | "comparison" | "details";

export function renderAnalysisCards(layout: Layout, cards: readonly AnalysisCard[]) {
  if (!cards.length) return nothing;
  return html`<ul class="ranking-analysis__cards" data-layout=${layout} role="list">
    ${cards.map(({ title, metrics, reached }) => html`<li class="ranking-analysis__card" ?data-reached=${reached ?? false}>
      <h4 class="ranking-analysis__card-title">${title}</h4>
      <dl class="ranking-analysis__metrics">
        ${metrics.map(({ label, value }) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}
      </dl>
    </li>`)}
  </ul>`;
}
