// L3 — GEB
// Input: One native growth stage and game UI marks.
// Output: The same stage face for editable and read-only growth controls; the number shows when a mark is missing or fails.
// Pos: [Map](../L2-2.md); card editor and fixed-team training priorities.
// Effects/Dependencies: Pure presentation.
import { html, nothing } from "lit";
import type { GrowthAction } from "../../lib/growth-comparison";
import { stageDisplay } from "../../lib/growth-catalog";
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
  const shown = stageDisplay(action, stage);
  const mark = action === "awakening" ? marks.memberRanks[shown] : action === "break" ? marks.supportRanks[shown] : "";
  if (mark)
    return html`<img class="tb-stage__mark" src=${mark} alt=${`${label} ${shown}`} title=${String(shown)} width="40" height="40"
      @error=${markFailed} @load=${markLoaded} /><span class="tb-stage__number tb-stage__fallback" hidden>${shown}</span>`;
  return action === "training"
    ? html`${marks.training ? html`<img class="tb-stage__mark tb-stage__mark--small" src=${marks.training} alt="" width="24" height="24" @error=${markFailed} @load=${markLoaded} />` : nothing}<span>${shown}</span>`
    : html`<span class="tb-stage__number">${shown}</span>`;
}
