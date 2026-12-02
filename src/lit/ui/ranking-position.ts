// L3 — GEB
// Input: A leaderboard position and its formatted label.
// Output: A shared numeric position with theme-aware placement colors.
// Pos: [Map](L2-2.md); official leaderboard rows, matches and profile capsules.
// Effects/Dependencies: Pure presentation.
import { html } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";

const MEDALS = ["gold", "silver", "bronze"] as const;

export function rankingAward(rank: number) {
  return MEDALS[rank - 1] ?? (rank > 0 && rank <= 10 ? "top-ten" : undefined);
}

export function rankingPosition(rank: number, label: string | number = rank) {
  return html`<span class="ranking-award ranking-position" data-award=${ifDefined(rankingAward(rank))}>${label}</span>`;
}
