// L3 — GEB
// Input: Current fixed-team training results and workspace actions.
// Output: Training priorities with exact stage transitions.
// Pos: [Map](../L2-2.md); post-result training panel.
// Effects/Dependencies: Opens existing previews and material planning; simulation never writes growth.
import { separator } from "../../lib/natural-text";
import { html, nothing, type TemplateResult } from "lit";
import type { TeamBuilder } from "../team-builder";
import type { EngineHit } from "../../lib/team-builder/engine/api";
import { sectionHeading, choiceField } from "./catalog";
import { segmented } from "../ui/controls";
import { collectionList } from "../ui/collection-view";
import { icon } from "../ui/icon";
import { tileMedia } from "../ui/tile";
import { growthStageFace } from "./growth-stage";
import { cardGrowthIcons } from "../../lib/ui-marks";
import type { TeamGrowthPriority, TeamGrowthPriorityMode } from "./team-growth";
import type { ResultMetric } from "./result-metric";

type Step = TeamGrowthPriority["steps"][number];
type GrowthAction = Step["action"];

const ALL = "__all";
const filterState = new WeakMap<TeamBuilder, string>();

const ACTION_KEYS: Record<string, string> = {
  level: "level",
  training: "training",
  awakening: "awakening",
  live: "liveSkill",
  gekisou: "gekisoSkill",
  break: "limitBreak",
};

const BADGED = new Set<string>(["training", "awakening", "break"]);

function actionLabel(host: TeamBuilder, action: GrowthAction): string {
  const key = ACTION_KEYS[action as string] ?? (action as string);
  return host.t(key, key);
}

function formatDelta(host: TeamBuilder, value: number, unit: string, digits = 0): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "±";
  const abs = Math.abs(value);
  const num = abs.toLocaleString(host.locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  if (unit === "%") return `${sign}${num} ${host.t("percentagePoints", "percentage points")}`;
  return unit ? `${sign}${num} ${unit}` : `${sign}${num}`;
}

function stageFace(
  host: TeamBuilder,
  step: Step,
  stage: number | null,
  marks: ReturnType<typeof cardGrowthIcons>,
): TemplateResult {
  const label = actionLabel(host, step.action);
  if (stage === null) return html`<span class="tb-growth__stage tabular">—</span>`;
  return html`<span class="tb-growth__stage">${
    BADGED.has(step.action as string)
      ? growthStageFace(step.action, stage, marks, label)
      : html`<span class="tabular">${stage}</span>`
  }</span>`;
}

function stepLine(
  host: TeamBuilder,
  step: Step,
  marks: ReturnType<typeof cardGrowthIcons>,
): TemplateResult {
  return html`<span class="tb-growth__step">
    <span class="tb-growth__action">${actionLabel(host, step.action)}</span>
    ${stageFace(host, step, step.from, marks)}
    <span class="tb-growth__arrow" aria-hidden="true">→</span>
    <span class="sr-only">${host.t("tg.targetNext", "Next")}</span>
    ${stageFace(host, step, step.to, marks)}
  </span>`;
}

function rowEntry(
  host: TeamBuilder,
  hit: EngineHit,
  row: TeamGrowthPriority,
  metric: ResultMetric,
  mode: TeamGrowthPriorityMode,
) {
  const { kind, key, actions } = row.choice;
  const catalog = host.catalog!;
  const options = catalog.cardOptions(kind, row.cardId);
  const name = catalog.cardName(kind, row.cardId);
  const marks = cardGrowthIcons(name => catalog.visuals?.marks.get(name) ?? "");
  const isPower = metric.id === "power";
  const unit = metric.unit;

  const subtitle =
    mode === "full"
      ? html`<span class="tb-growth__summary">
          ${host.t("tg.full", "To cap")}${separator()}
          ${row.steps.map((s) => actionLabel(host, s.action)).join(", ")}
        </span>`
      : html`<span class="tb-growth__steps">${row.steps.map((s) => stepLine(host, s, marks))}</span>`;

  const trailing = html`<span class="tb-growth__delta">
    <span class="tb-growth__gain tabular">${formatDelta(host, row.gain, unit, metric.digits)}</span>
    ${!isPower && row.powerGain
      ? html`<span class="tb-growth__power supporting-text tabular">
          ${host.t("power", "Power")} ${formatDelta(host, row.powerGain, "")}
        </span>`
      : nothing}
  </span>`;

  return {
    id: `${kind}:${key}:${actions.join("+")}:${row.choice.target}`,
    title: name,
    subtitle,
    media: html`<span class="tb-suggest__art">${options ? tileMedia(options) : nothing}</span>`,
    trailing,
    onOpen: () => host.teamGrowth.openResult(hit, row.choice),
  };
}

export function renderGrowthPriorities(host: TeamBuilder, hit: EngineHit): TemplateResult {
  const mode = host.growthMode;
  const g = host.growth;
  const current =
    g && g.hit === hit && g.mode === mode && g.context === host.calculationContext() ? g : null;
  const busy = host.running && host.taskKind === "growth";
  const disabled = host.running;

  const modeControl = segmented({
    label: host.t("growthComparison.action", "Compare"),
    value: mode,
    options: [
      { value: "next", label: host.t("tg.targetNext", "Next"), disabled },
      { value: "full", label: host.t("tg.full", "To cap"), disabled },
    ],
    onSelect: (v: string) => host.setGrowthMode(v as TeamGrowthPriorityMode),
  });

  const actionBar = html`<div class="cluster">
    ${busy
      ? html`<button class="button button--text" type="button" @click=${() => host.cancel()}>
          ${host.common("common.actions.cancel", "Cancel")}
        </button>`
      : html`<button
          class="button button--tonal"
          type="button"
          ?disabled=${disabled}
          @click=${() => void host.recommendGrowth(hit)}
        >
          ${icon("trending_up", 18)} ${host.t("growthRun", "Find priorities")}
        </button>`}
    <button class="button button--text" type="button" ?disabled=${disabled} @click=${() => host.teamGrowth.openTraining(hit)}>
      ${host.t("trainingPlan.title", "Training plan")}
    </button>
  </div>`;

  const progress =
    busy && current
      ? html`<div class="tb-growth__progress">
          <md-linear-progress
            aria-label=${host.t("growthProgress", "{done} of {total}", { done: current.done, total: current.total })}
            .value=${current.total ? current.done / current.total : 0}
          ></md-linear-progress>
          <span class="supporting-text tabular">
            ${host.t("growthProgress", "{done} of {total}", { done: current.done, total: current.total })}
          </span>
        </div>`
      : nothing;

  const result = current?.result ?? null;
  let body: TemplateResult | typeof nothing = nothing;

  if (result) {
    const metric = result.metric;
    let rows = result.upgrades;
    let filterField: TemplateResult | typeof nothing = nothing;

    if (mode === "next" && rows.length) {
      const seen = new Map<string, string>();
      for (const r of rows) for (const s of r.steps) seen.set(s.action as string, actionLabel(host, s.action));
      let selected = filterState.get(host) ?? ALL;
      if (selected !== ALL && !seen.has(selected)) selected = ALL;
      if (seen.size > 1) {
        filterField = choiceField({
          type: "select",
          label: host.t("growthComparison.action", "Action"),
          value: selected,
          options: [
            { value: ALL, label: host.t("skillRoles.unlimited", "All") },
            ...[...seen].map(([value, label]) => ({ value, label })),
          ],
          onSelect: (v: string) => {
            filterState.set(host, v);
            host.requestUpdate();
          },
        });
      }
      if (selected !== ALL) rows = rows.filter((r) => r.steps.some((s) => (s.action as string) === selected));
    }

    body = html`
      <div class="row row--between row--wrap tb-growth__meta">
        <span class="supporting-text tb-growth__caption">${metric.label}</span>
        ${result.missing
          ? html`<span class="supporting-text tabular">${host.t("growthUnset", "Unset")}: ${result.missing}</span>`
          : nothing}
      </div>
      ${filterField}
      ${rows.length
        ? collectionList(rows.map((r) => rowEntry(host, hit, r, metric, mode)))
        : html`<p class="supporting-text tb-growth__empty">
            ${result.upgrades.length
              ? host.t("growthComparison.status.at-cap", "At cap")
              : host.t("growthNone", "No upgrades found")}
          </p>`}
    `;
  }

  return html`<section class="surface stack tb-growth" aria-busy=${busy ? "true" : "false"}>
    <div class="row row--between row--wrap">
      ${sectionHeading({ icon: "trending_up", label: host.t("growthTitle", "Training priorities") })}
      ${modeControl}
    </div>
    ${actionBar} ${progress} ${body}
  </section>`;
}
