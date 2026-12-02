// L3 — GEB
// Input: A frozen manual Free LIVE result, its card growth and the player's score for this chart.
// Output: Nominal margins, the modeled timing maximum over all orders, and replayed-plan margins.
// Pos: [Map](../L2-2.md); chart-level comparisons in the manual formation results.
// Effects/Dependencies: Scores stay in this workspace session. Timing evaluation starts on request.
import "@material/web/progress/linear-progress.js";
import { html, nothing, type TemplateResult } from "lit";
import { guard } from "lit/directives/guard.js";
import { live } from "lit/directives/live.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { EngineHit, EngineRequest, OrderTiming } from "../../lib/team-builder/engine/api";
import { resolveBox } from "../../lib/team-builder/engine/box";
import { isAllPerfect } from "../../lib/team-builder/engine/live";
import { separator } from "../../lib/natural-text";
import type { TeamBuilder } from "../team-builder";
import { accordion } from "../ui/accordion";
import { specList } from "../ui/spec";
import { manualResultSource } from "./score-goal";
import { evaluateResult } from "./result-analysis";
import { ORDERS } from "../../lib/team-builder/engine/order-equivalence";

const actualScores = new WeakMap<TeamBuilder, Map<string, { value: string; invalid: boolean }>>();
const maxScore = 2147483647;
const bestTimings = new WeakMap<EngineHit, "running" | "error" | { score: number; order: number }>();

async function calculateBestTiming(host: TeamBuilder, hit: EngineHit, input: EngineRequest) {
  const engine = host.engine;
  if (!engine || !hit.song) return;
  const task = host.acquireTask("opponent-timing");
  if (!task) return;
  const context = host.manualContext();
  host.activeManualContext = context;
  bestTimings.set(hit, "running");
  const current = () => host.isConnected && host.ownsTask(task) && host.engine === engine && context === host.manualContext();
  try {
    const request = evaluateResult({ hit, input });
    const [row] = await engine.evaluate({ ...request, play: { ...request.play, cumulativeTiming: "best" } });
    if (!current()) return;
    if (!row || row.unsupported?.length || row.song.songId !== hit.song.songId || row.song.difficulty !== hit.song.difficulty
      || row.score.orders.length !== ORDERS.length || !row.score.orders.every(Number.isFinite))
      throw new Error("incomplete-score");
    const score = Math.max(...row.score.orders);
    bestTimings.set(hit, { score, order: row.score.orders.indexOf(score) });
  } catch (error) {
    if (current() && !(error instanceof DOMException && error.name === "AbortError"))
      bestTimings.set(hit, "error");
  } finally {
    if (bestTimings.get(hit) === "running") bestTimings.delete(hit);
    if (host.ownsTask(task)) host.activeManualContext = "";
    host.releaseTask(task);
    host.requestUpdate();
  }
}

function chartScope(host: TeamBuilder, hit: EngineHit, input: EngineRequest) {
  const song = hit.song!;
  const identity = host.catalog!.songIdentity(song.songId);
  return JSON.stringify([
    host.checkpointOwner, host.server, identity.server, identity.sourceId, identity.releaseId,
    song.songId, song.difficulty, input.songRules?.musicType ?? 0,
  ]);
}

function parseScore(raw: string): number | null {
  const text = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)) return null;
  const value = Number(text.replaceAll(",", ""));
  return value <= maxScore ? value : null;
}

function signed(host: TeamBuilder, value: number) {
  return new Intl.NumberFormat(host.locale, { signDisplay: "exceptZero" }).format(value);
}

function templateSkills(host: TeamBuilder, hit: EngineHit, input: EngineRequest) {
  const catalog = host.catalog!;
  const box = resolveBox(host.master!, input.members, input.snaps, input.unknownPolicy);
  const skill = (group: string, id: number, level: number) => {
    const name = catalog.text(host.data!.skills[group]?.[String(id)]?.skillName) || `#${id}`;
    return level ? `${name} ${host.t("practiceShort_level", "Lv.")}${level}` : `${name}${separator()}${host.t("editorPreview.locked", "Locked")}`;
  };
  return html`<ul class="list stack" aria-label=${host.t("opponent.skills", "Template skills")}>${hit.members.map((key, index) => {
    const member = box.members.find(item => item.key === key)!;
    const snap = box.snaps.find(item => item.key === hit.snaps[index]);
    const leader = key === input.constraints.leader;
    const memberName = catalog.cardName("members", member.card.id);
    const support = snap?.card.supportSkillIds.flatMap((id, slot) => id ? [skill("support", id, snap.skillLevels[slot]!)] : []).join(separator());
    return html`<li class="stack stack--tight">
      <div><strong>${memberName}</strong><br><span class="supporting-text">${[catalog.characterName(member.card.characterId), ...(leader ? [host.t("leader", "Leader")] : [])].join(separator())}</span></div>
      ${specList([
        { label: host.t("editorPreview.terms.liveSkill", "LIVE Skill"), value: html`${skill("live", member.card.liveSkillId, member.growth.liveSkillLevel)}
          ${leader ? html`<br>${host.t("editorPreview.terms.leaderSkill", "Leader Skill")}${separator()}${skill("leader", member.card.leaderSkillId, member.leaderSkillLevel)}` : nothing}` },
        { label: host.t("snapshots", "Snapshots"), value: snap ? html`${catalog.cardName("snaps", snap.card.id)}
          ${support ? html`<br>${host.t("editorPreview.terms.supportSkill", "Support Skill")}${separator()}${support}` : nothing}` : host.t("noSnap", "No Snapshot") },
      ], { split: true })}
    </li>`;
  })}</ul>`;
}

export function renderOpponentComparison(host: TeamBuilder, hit: EngineHit, stale: boolean, timing?: {
  open(order?: number): void; view(): TemplateResult | typeof nothing;
}) {
  const source = manualResultSource(hit);
  const input = source?.input;
  const { song, score } = hit;
  if (input?.goal.kind !== "score" || input.goal.challengeEventId !== null || !song || !score) return nothing;
  const scope = chartScope(host, hit, input);
  const entry = actualScores.get(host)?.get(scope);
  const raw = entry?.value ?? "";
  const actual = parseScore(raw);
  const validate = () => {
    if (entry && actual === null && !entry.invalid) {
      entry.invalid = true;
      host.requestUpdate();
    }
  };
  const id = `tb-opponent-${song.songId}-${song.difficulty}`;
  const open = host.expanded.has(id);
  const position = actual === null ? "—" : actual < score.min ? host.t("opponent.behind", "Below nominal range")
    : actual > score.max ? host.t("opponent.ahead", "Above nominal range") : host.t("opponent.within", "Within nominal range");
  const format = (value: number) => value.toLocaleString(host.locale);
  const play = input.goal.play;
  const best = bestTimings.get(hit);
  const unfilled = [...input.members, ...input.snaps].some(card => Object.values(card).includes(null));
  const accuracy = isAllPerfect(play) ? host.t("playAp", "ALL PERFECT") : [
    `GREAT ${format(play.great * 100)}%`, `GOOD ${format(play.good * 100)}%`, `MISS ${format(play.miss * 100)}%`,
    ...(play.missEvery ? [`${host.t("missEvery", "Miss every N notes")}${separator()}${play.missEvery}`] : []),
  ].join(separator());
  return accordion({
    id, label: host.t("opponent.title", "Compare with opponent template"), expanded: open,
    metadata: open ? nothing : source?.unsupported?.length ? host.t("parking.unsupportedTeam", "Unsupported skill") : actual !== null ? position : nothing,
    onExpandedChange: expanded => {
      if (expanded) host.expanded.add(id); else host.expanded.delete(id);
      host.requestUpdate();
    },
    content: open && source?.unsupported?.length ? html`<div class="stack">
      <span>${host.t("parking.unsupportedTeam", "Unsupported skill")}</span>
      ${guard([hit, host.catalog, host.locale], () => templateSkills(host, hit, input))}
    </div>` : open ? html`<div class="stack">
      <md-outlined-text-field id=${`tb-actual-${song.songId}-${song.difficulty}`} inputmode="numeric"
        label=${host.t("opponent.actual", "My score")} .value=${live(raw)}
        .error=${entry?.invalid ?? false}
        @focusout=${validate}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Enter" && !event.isComposing) validate();
        }}
        @input=${(event: Event) => {
          const value = (event.currentTarget as MdOutlinedTextField).value;
          let records = actualScores.get(host);
          if (!records) actualScores.set(host, records = new Map());
          if (value === "") records.delete(scope); else records.set(scope, { value, invalid: false });
          host.requestUpdate();
        }}></md-outlined-text-field>
      ${specList([
        { label: host.t("opponent.range", "Nominal range ({count} skill orders)", { count: score.orders.length }),
          value: `${format(score.min)} – ${format(score.max)}` },
        { label: host.t("opponent.position", "My result"), value: html`<span data-opponent-position>${position}</span>` },
        { label: host.t("opponent.maxGap", "My score − template maximum"),
          value: html`<span data-opponent-gap="max">${actual === null ? "—" : signed(host, actual - score.max)}</span>` },
        { label: host.t("opponent.minGap", "My score − template minimum"),
          value: html`<span data-opponent-gap="min">${actual === null ? "—" : signed(host, actual - score.min)}</span>` },
      ], { numeric: true, split: true })}
      ${timing ? html`<div class="stack" aria-busy=${best === "running"}>
        ${specList([
          { label: host.t("opponent.best", "Modeled timing maximum ({count} orders)", { count: ORDERS.length }),
            value: html`<span data-opponent-best-score>${typeof best === "object" ? format(best.score) : "—"}</span>` },
          { label: host.t("opponent.bestGap", "My score − modeled timing maximum"),
            value: html`<span data-opponent-best-gap>${typeof best === "object" && actual !== null ? signed(host, actual - best.score) : "—"}</span>` },
        ], { numeric: true, split: true })}
        <div class="tb-opponent-progress">
          ${best === "running" ? html`<md-linear-progress indeterminate aria-label=${host.t("opponent.run", "Calculate the timing maximum")}></md-linear-progress>` : nothing}
        </div>
        <div class="cluster">
          ${typeof best === "object" ? html`<button type="button" class="button button--tonal" data-opponent-best-plan
            ?disabled=${host.running} @click=${() => timing.open(best.order)}>${host.t("opponent.bestPlan", "View the highest-scoring order")}</button>`
            : html`<button type="button" class="button button--tonal" data-opponent-best-run
              ?disabled=${best !== "running" && (host.running || stale)} @click=${() => best === "running" ? host.cancel() : void calculateBestTiming(host, hit, input)}>
              ${best === "running" ? host.common("common.actions.cancel", "Cancel") : host.t("opponent.run", "Calculate the timing maximum")}</button>`}
          <button type="button" class="button button--text" ?disabled=${host.running} @click=${() => timing.open()}>
            ${host.t("opponent.openPlan", "View selected order’s timing plan")}</button>
          ${best === "error" ? html`<span role="status">${host.t("timingFailed", "Timing could not be calculated")}</span>` : nothing}
        </div>
        ${timing.view()}
      </div>` : nothing}
      <strong>${host.t("opponent.skills", "Template skills")}</strong>
      <span>${accuracy}${separator()}${play.frameRate ?? 60} FPS${separator()}${host.t("power", "Power")} ${format(hit.power)}
        ${unfilled ? html`${separator()}${host.t("unknownPolicy", "Growth not entered")}${separator()}${input.unknownPolicy === "max" ? host.t("unknownMax", "Count as max") : host.t("unknownMin", "Count as minimum")}` : nothing}</span>
      ${guard([hit, host.catalog, host.locale], () => templateSkills(host, hit, input))}
    </div>` : nothing,
  });
}

export function actualTimingGap(host: TeamBuilder, hit: EngineHit, timing: OrderTiming | undefined | null) {
  const input = manualResultSource(hit)?.input;
  if (!timing?.guideAvailable || input?.goal.kind !== "score" || input.goal.challengeEventId !== null) return nothing;
  const actual = parseScore(actualScores.get(host)?.get(chartScope(host, hit, input))?.value ?? "");
  return actual === null ? nothing : html`
    <div><dt>${host.t("opponent.planGap", "My score − selected order’s timing plan")}</dt>
      <dd data-opponent-plan-gap>${signed(host, actual - timing.best)}</dd></div>`;
}
