// L3 — GEB
// Input: Displayed power and a frozen manual Free LIVE result, its card growth and the player's score for this chart.
// Output: Nominal margins, the modeled timing maximum over all orders, and replayed-plan margins.
// Pos: [Map](../L2-2.md); chart-level comparisons in the manual formation results.
// Effects/Dependencies: Scores stay in this workspace session. Timing evaluation starts on request.
import "@material/web/progress/linear-progress.js";
import { html, nothing, type TemplateResult } from "lit";
import { guard } from "lit/directives/guard.js";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { EngineHit, EngineRequest, OrderTiming, TeamEvaluation } from "../../lib/team-builder/engine/api";
import { resolveBox } from "../../lib/team-builder/engine/box";
import { isAllPerfect } from "../../lib/team-builder/engine/live";
import { separator } from "../../lib/natural-text";
import type { TeamBuilder } from "../team-builder";
import { accordion } from "../ui/accordion";
import { specList } from "../ui/spec";
import { chartScope, displayedPower, parseScore } from "./opponent-power";
import { manualResultSource } from "./score-goal";
import { evaluateResult } from "./result-analysis";
import { ORDERS } from "../../lib/team-builder/engine/order-equivalence";

const actualScores = new WeakMap<TeamBuilder, Map<string, { value: string; invalid: boolean }>>();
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

export function renderOpponentComparison(host: TeamBuilder, hit: EngineHit, stale: boolean, calculated: TeamEvaluation["opponent"], timing?: {
  open(order?: number): void; view(): TemplateResult | typeof nothing;
}) {
  const source = manualResultSource(hit);
  const input = source?.input;
  const { song, score } = hit;
  if (input?.goal.kind !== "score" || input.goal.challengeEventId !== null || !song || !score) return nothing;
  const scope = chartScope(host, hit.song!, input.songRules?.musicType);
  const actual = parseScore(actualScores.get(host)?.get(scope)?.value ?? "");
  const id = `tb-opponent-${song.songId}-${song.difficulty}`;
  const open = host.expanded.has(id);
  const power = displayedPower(host);
  const custom = power !== undefined;
  const matched = calculated && calculated.power === power && calculated.orderCount === ORDERS.length && !stale ? calculated : undefined;
  const range = custom ? matched : score;
  const position = actual === null || !range ? "—" : actual < range.min ? host.t("opponent.behind", "Below nominal range")
    : actual > range.max ? host.t("opponent.ahead", "Above nominal range") : host.t("opponent.within", "Within nominal range");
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
    metadata: open ? nothing : source?.unsupported?.length ? host.t("parking.unsupportedTeam", "Unsupported skill") : actual !== null && range ? position : nothing,
    onExpandedChange: expanded => {
      if (expanded) host.expanded.add(id); else host.expanded.delete(id);
      host.requestUpdate();
    },
    content: open && source?.unsupported?.length ? html`<div class="stack">
      <span>${host.t("parking.unsupportedTeam", "Unsupported skill")}</span>
      ${guard([hit, host.catalog, host.locale], () => templateSkills(host, hit, input))}
    </div>` : open ? html`<div class="stack">
      ${scoreField(host, scope)}
      ${custom && power ? html`<strong>${host.t("opponent.theirPower", "Opponent’s displayed power")}${separator()}${format(power)}</strong>` : nothing}
      ${range ? specList([
        { label: host.t("opponent.range", "Nominal range ({count} skill orders)", { count: score.orders.length }),
          value: `${format(range.min)} – ${format(range.max)}` },
        { label: host.t("opponent.position", "My result"), value: html`<span data-opponent-position>${position}</span>` },
        { label: host.t("opponent.maxGap", "My score − template maximum"),
          value: html`<span data-opponent-gap="max">${actual === null ? "—" : signed(host, actual - range.max)}</span>` },
        { label: host.t("opponent.minGap", "My score − template minimum"),
          value: html`<span data-opponent-gap="min">${actual === null ? "—" : signed(host, actual - range.min)}</span>` },
        ...(matched ? [
          { label: host.t("opponent.best", "Modeled timing maximum ({count} orders)", { count: matched.orderCount }),
            value: html`<span data-opponent-best-score>${format(matched.timingMax)}</span>` },
          { label: host.t("opponent.verdict", "My score against the modeled maximum"),
            value: html`<span data-opponent-verdict>${actual === null ? "—" : actual > matched.timingMax
              ? host.t("opponent.above", "Above") : actual === matched.timingMax
                ? host.t("opponent.tied", "Tied") : host.t("opponent.below", "Below")}</span>` },
          { label: host.t("opponent.bestGap", "My score − modeled timing maximum"),
            value: html`<span data-opponent-best-gap>${actual === null ? "—" : signed(host, actual - matched.timingMax)}</span>` },
        ] : []),
      ], { numeric: true, split: true }) : html`<span role="status">${host.t("opponent.recalculate", "Recalculate for this power")}</span>`}
      ${!custom && timing ? html`<div class="stack" aria-busy=${best === "running"}>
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
      <span>${accuracy}${separator()}${play.frameRate ?? 60} FPS${separator()}${custom ? host.t("opponent.templatePower", "Template power") : host.t("power", "Power")} ${format(hit.power)}
        ${unfilled ? html`${separator()}${host.t("unknownPolicy", "Growth not entered")}${separator()}${input.unknownPolicy === "max" ? host.t("unknownMax", "Count as max") : host.t("unknownMin", "Count as minimum")}` : nothing}</span>
      ${guard([hit, host.catalog, host.locale], () => templateSkills(host, hit, input))}
    </div>` : nothing,
  });
}

export function actualTimingGap(host: TeamBuilder, hit: EngineHit, timing: OrderTiming | undefined | null) {
  const input = manualResultSource(hit)?.input;
  if (!timing?.guideAvailable || input?.goal.kind !== "score" || input.goal.challengeEventId !== null) return nothing;
  if (displayedPower(host) !== undefined) return nothing;
  const actual = parseScore(actualScores.get(host)?.get(chartScope(host, hit.song!, input.songRules?.musicType))?.value ?? "");
  return actual === null ? nothing : html`
    <div><dt>${host.t("opponent.planGap", "My score − selected order’s timing plan")}</dt>
      <dd data-opponent-plan-gap>${signed(host, actual - timing.best)}</dd></div>`;
}

function scoreField(host: TeamBuilder, scope: string, chart?: string) {
  const entry = actualScores.get(host)?.get(scope);
  const label = host.t("opponent.actual", "My score");
  const validate = () => {
    if (entry && !entry.invalid && parseScore(entry.value) === null) {
      entry.invalid = true;
      host.requestUpdate();
    }
  };
  return html`<md-outlined-text-field inputmode="numeric" autocomplete="off"
    label=${chart ? nothing : label} aria-label=${chart ? `${chart}${separator()}${label}` : nothing}
    .value=${live(entry?.value ?? "")} .error=${entry?.invalid ?? false}
    @focusout=${validate}
    @keydown=${(event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.isComposing) validate();
    }}
    @input=${(event: Event) => {
      const { value } = event.currentTarget as MdOutlinedTextField;
      let records = actualScores.get(host);
      if (!records) actualScores.set(host, records = new Map());
      if (value === "") records.delete(scope); else records.set(scope, { value, invalid: false });
      host.requestUpdate();
    }}></md-outlined-text-field>`;
}

export function opponentTable(host: TeamBuilder, results: TeamEvaluation[], stale: boolean) {
  const power = displayedPower(host);
  if (!power || results.length < 2) return nothing;
  const catalog = host.catalog!;
  const musicType = host.songRules(host.manualGoal())?.musicType;
  const format = (value: number) => value.toLocaleString(host.locale);
  const rows = results.map(({ song, opponent, unsupported }) => {
    const scope = chartScope(host, song, musicType);
    const match = !stale && !unsupported?.length && opponent?.power === power && opponent.orderCount === ORDERS.length ? opponent : null;
    const actual = parseScore(actualScores.get(host)?.get(scope)?.value ?? "");
    return {
      scope, song, match, unsupported: !!unsupported?.length,
      difficulty: catalog.difficultyLabel(song.songId, song.difficulty),
      gap: match && actual !== null ? actual - match.timingMax : null,
    };
  });
  const gapCell = (row: typeof rows[number]) => {
    if (row.gap !== null) {
      const sign = row.gap > 0 ? "up" : row.gap < 0 ? "down" : "same";
      return html`<span class="tb-delta" data-sign=${sign}>${signed(host, row.gap)}${separator()}${
        sign === "up" ? host.t("opponent.above", "Above") : sign === "down" ? host.t("opponent.below", "Below") : host.t("opponent.tied", "Tied")}</span>`;
    }
    if (row.unsupported) return host.t("parking.unsupportedTeam", "Unsupported skill");
    return row.match ? "—" : host.t("opponent.recalculate", "Recalculate for this power");
  };
  return html`<section class="stack">
    <h3 class="detail-section-title">${host.t("opponent.title", "Compare with opponent template")}</h3>
    <div class="table-scroll" tabindex="0" role="region" aria-label=${host.t("opponent.title", "Compare with opponent template")}>
      <table class="data-table data-table--numeric">
        <thead><tr>
          <th scope="col" class="is-sticky">${host.t("songs", "Songs")}</th>
          <th scope="col">${host.t("opponent.actual", "My score")}</th>
          <th scope="col" class="is-numeric">${host.t("opponent.range", "Nominal range ({count} skill orders)", { count: ORDERS.length })}</th>
          <th scope="col" class="is-numeric">${host.t("opponent.best", "Modeled timing maximum ({count} orders)", { count: ORDERS.length })}</th>
          <th scope="col" class="is-numeric">${host.t("opponent.bestGap", "My score − modeled timing maximum")}</th>
        </tr></thead>
        <tbody>${repeat(rows, row => row.scope, row => html`<tr>
          <th scope="row" class="is-sticky">${catalog.songTitleContent(row.song.songId)}<br><span class="supporting-text">${row.difficulty}</span></th>
          <td>${scoreField(host, row.scope, `${catalog.songTitle(row.song.songId)}${separator()}${row.difficulty}`)}</td>
          <td class="is-numeric">${row.match ? `${format(row.match.min)} – ${format(row.match.max)}` : "—"}</td>
          <td class="is-numeric">${row.match ? format(row.match.timingMax) : "—"}</td>
          <td class="is-numeric">${gapCell(row)}</td>
        </tr>`)}</tbody>
      </table>
    </div>
  </section>`;
}
