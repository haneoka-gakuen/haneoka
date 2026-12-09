// L3 — GEB
// Input: One native growth stage and game UI marks.
// Output: The same stage face for editable and read-only growth controls; the number shows when a mark is missing or fails.
// Pos: [Map](../L2-2.md); card editor and fixed-team training priorities.
// Effects/Dependencies: Pure presentation.
import { html, nothing } from "lit";
import type { GrowthAction } from "../../lib/growth-comparison";
import type { CardGrowthIcons } from "../../lib/ui-marks";

function showStageNumber(event: Event, show: boolean) {
  const mark = event.currentTarget as HTMLImageElement;
  mark.hidden = show;
  const fallback = mark.nextElementSibling;
  if (fallback instanceof HTMLElement && fallback.classList.contains("tb-stage__fallback")) fallback.hidden = !show;
}
const markFailed = (event: Event) => showStageNumber(event, true);
const markLoaded = (event: Event) => showStageNumber(event, false);

export function growthStageFace(action: GrowthAction, stage: number, marks: CardGrowthIcons, label: string) {
  const mark = action === "awakening" ? marks.memberRanks[stage] : action === "break" ? marks.supportRanks[stage] : "";
  if (mark)
    return html`<img class="tb-stage__mark" src=${mark} alt=${`${label} ${stage}`} title=${String(stage)} width="40" height="40"
      @error=${markFailed} @load=${markLoaded} /><span class="tb-stage__number tb-stage__fallback" hidden>${stage}</span>`;
  return action === "training"
    ? html`${marks.training ? html`<img class="tb-stage__mark tb-stage__mark--small" src=${marks.training} alt="" width="24" height="24" @error=${markFailed} @load=${markLoaded} />` : nothing}<span>${stage}</span>`
    : html`<span class="tb-stage__number">${stage}</span>`;
}
