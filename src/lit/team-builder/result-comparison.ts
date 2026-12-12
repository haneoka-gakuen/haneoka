// L3 — GEB
// Input: Accepted result sessions with explicit task, scoring and growth sources.
// Output: Candidate metrics, power and score multiplier trade-offs, and a mobile baseline/candidate view.
// Pos: [Map](../L2-2.md); page-local comparison, never persisted in Box or PtJob.
// Effects/Dependencies: Native dialog; opens shared placement and LUCK diagnostics from frozen entries.
import { html, nothing } from "lit";
import type { EngineHit, EngineRequest, SongResult } from "../../lib/team-builder/engine/api";
import { canonical } from "../../lib/team-builder/pt-recommendation";
import { cardIdOf } from "../../lib/team-builder/sync/box-view";
import { snackbar } from "../../lib/snackbar";
import { modal } from "../ui/modal";
import { iconButton, inputChip } from "../ui/controls";
import type { TeamBuilder } from "../team-builder";
import type { BuildSettings } from "./types";
import { isCpChallenge, resourceResultRoute, resultRequest, resultSettings, usesPtResults, manualResultSource, resultOrderIndex, scoreRankName } from "./score-goal";
import { challengeEventForGoal } from "./workspace-state";
import { manualResultHit } from "./manual-results";
import { resultMetric, sampledLuck, type ResultMetric } from "./result-metric";
import { cardScopeLabel } from "./card-input-controls";

import { hasProvenMaximum } from "../../lib/team-builder/engine/execution";
import { separator } from "../../lib/natural-text";
export interface ComparisonEntry {
  id: string;
  source: string;
  hit: EngineHit;
  settings: BuildSettings;
  input: EngineRequest;
  conditions: string;
  metric: ResultMetric;
  listed: boolean;
  proven: boolean;
  sampled: boolean;
  placements?: number[];
  selectedOrder?: number;
}
export function formationDifference(base: ComparisonEntry, candidate: ComparisonEntry) {
  const a = base.hit,
    b = candidate.hit;
  const replacements = (before: (string | null)[], after: (string | null)[]) =>
    after.filter((key) => key && !before.includes(key)).length;
  const binding = new Map(a.members.map((key, index) => [key, a.snaps[index] ?? null]));
  const growth = (entry: ComparisonEntry, kind: "members" | "snaps", key: string) =>
    entry.input[kind].find((row) => row.key === key);
  return {
    members: replacements(a.members, b.members),
    snaps: replacements(a.snaps, b.snaps),
    bindings: b.members.filter((key, index) => binding.has(key) && binding.get(key) !== (b.snaps[index] ?? null))
      .length,
    leader: a.members[0] !== b.members[0],
    growth: (["members", "snaps"] as const).reduce(
      (count, kind) =>
        count +
        b[kind].filter(
          (key) =>
            key &&
            a[kind].includes(key) &&
            canonical(growth(base, kind, key)) !== canonical(growth(candidate, kind, key)),
        ).length,
      0,
    ),
  };
}
export function metricDelta(base: ComparisonEntry, candidate: ComparisonEntry) {
  if (
    base.conditions !== candidate.conditions ||
    base.metric.id !== candidate.metric.id ||
    base.metric.unit !== candidate.metric.unit
  )
    return null;
  const absolute = candidate.metric.value - base.metric.value;
  return {
    absolute,
    relative: base.metric.value > 0 && candidate.metric.relative ? (absolute / base.metric.value) * 100 : null,
  };
}
const relativeChange = (value: number, before: number) => before > 0 ? (value - before) / before : null;

function scorePerPower(item: ComparisonEntry) {
  const { hit } = item;
  if (!hit.song || hit.aggregate || hit.pendingScores || hit.power <= 0) return null;
  const score = hit.score?.mean;
  return score !== undefined && Number.isFinite(score) && score >= 0 ? score / hit.power : null;
}

function entryId(hit: EngineHit, source: string, input: EngineRequest, session: string, settings: BuildSettings, selectedOrder?: number) {
  const growth = [
    hit.members.map((key) => input.members.find((row) => row.key === key)),
    hit.snaps.map((key) => input.snaps.find((row) => row.key === key)),
  ];
  return canonical([session, source, settings.route, settings.measure, hit.song, hit.members, hit.snaps, growth, selectedOrder]);
}
function entry(
  host: TeamBuilder,
  hit: EngineHit,
  source: string,
  result: Pick<SongResult, "proven" | "allPositionsProven" | "placements">,
  input: EngineRequest,
  session: string,
  settings = resultSettings(host, hit),
): ComparisonEntry {
  const goal = { ...input.goal } as Record<string, unknown>;
  if (!hit.aggregate) delete goal.songs;
  const identity = hit.song ? host.catalog!.songIdentity(hit.song.songId) : host.data!.identity;
  const selectedOrder = hit.score?.orders.length ? resultOrderIndex(host, hit) : undefined;
  return {
    id: entryId(hit, source, input, session, settings, selectedOrder),
    source,
    hit: structuredClone(hit),
    settings: structuredClone(settings),
    input,
    conditions: canonical([
      identity,
      hit.song,
      goal,
      input.player,
      input.songRules,
      input.aggregation,
      input.unknownPolicy,
      result.placements,
      ...(goal.kind === "event" || goal.kind === "plan" ? [settings.route, settings.measure, settings.boosts,
        settings.challengePoints, usesPtResults(host) ? host.pt.job?.cycle : settings.ptCycle] : []),
    ]),
    metric: resultMetric(host, hit, settings),
    listed: true,
    proven: hasProvenMaximum(result, input),
    sampled: sampledLuck(host, hit),
    placements: result.placements?.slice(),
    selectedOrder,
  };
}
export class ResultComparison {
  session = "";
  private scope = "";
  items: ComparisonEntry[] = [];
  baseline = "";
  candidate = "";
  open = false;
  sync(host: TeamBuilder) {
    const pt = usesPtResults(host),
      session = pt ? (host.pt.job?.id ?? "") : host.challenge.total.result ? host.challenge.total.session : host.resultSession;
    const scope = canonical([host.snapshot?.owner, host.data?.identity, host.data?.crossServer?.identities]);
    if (scope !== this.scope) {
      this.items = [];
    } else if (session !== this.session) {
      this.items = this.items.filter((item) => item.source === "manual");
    }
    if (session !== this.session || scope !== this.scope) {
      this.session = session;
      this.scope = scope;
      if (!this.items.some((item) => item.id === this.baseline)) this.baseline = this.items[0]?.id ?? "";
      this.candidate = "";
      this.open = false;
    }
    if (!this.items.length) return;
    const all = this.sources(host);
    this.items = this.items.map((item) => all.find((next) => next.id === item.id) ?? { ...item, listed: false });
  }
  private sources(host: TeamBuilder): ComparisonEntry[] {
    const identity = (source: string, hit: EngineHit) => canonical([source, hit.song, hit.members, hit.snaps]);
    const selected = new Set(this.items.map((item) => identity(item.source, item.hit)));
    if (usesPtResults(host)) {
      const job = host.pt.job;
      return job
        ? job.tasks.flatMap(
            (task) =>
              task.result?.hits
                .filter((hit) => selected.has(identity(`${task.route}:${task.measure}`, hit)))
                .map((hit) =>
                  entry(
                    host,
                    hit,
                    `${task.route}:${task.measure}`,
                    task.result!,
                    job.request,
                    job.id,
                    resultSettings(host, hit, task),
                  ),
                ) ?? [],
          )
        : [];
    }
    const converted: ComparisonEntry[] = [];
    const challengeKeys = new Set<string>();
    for (const hit of [host.results?.cpChallenge, ...(host.results?.cpChallengeAlternatives ?? [])]) {
      if (!hit) continue;
      const key = identity("cp-challenge", hit);
      if (!selected.has(key) || challengeKeys.has(key)) continue;
      const input = resultRequest(host, hit);
      if (!input) continue;
      challengeKeys.add(key);
      converted.push(entry(host, hit, "cp-challenge", { proven: true }, input, host.resultSession, resultSettings(host, hit)));
    }
    const plan = [host.results?.plan?.normal, host.results?.plan?.trialAlternatives?.trial?.trial]
      .flatMap(hit => {
        if (!hit) return [];
        const source = this.planSource(host, hit);
        return source && selected.has(identity(source.source, hit))
          ? [entry(host, hit, source.source, source.result, source.input, host.resultSession, source.settings)] : [];
      });
    const manual = host.manualResultsFor === host.manualContext() ? (host.manualResults ?? [])
      .map(manualResultHit)
      .filter((hit) => selected.has(identity("manual", hit)))
      .map((hit) => {
        const source = manualResultSource(hit)!;
        return entry(host, hit, "manual", { proven: false }, source.input, source.session, source.settings);
      }) : [];
    const challenge = host.challenge.total.visibleHits().filter(hit => selected.has(identity("challenge-total", hit)))
      .flatMap(hit => {
        const source = host.challenge.total.resultSource(hit);
        return source ? [entry(host, hit, "challenge-total", source.chart, source.input, host.challenge.total.session, source.settings)] : [];
      });
    return [...manual, ...challenge, ...converted, ...plan, ...(host.resultInputs ? (host.results?.results.flatMap((result) =>
          result.hits
            .filter((hit) => selected.has(identity("build", hit)))
            .map((hit) => entry(host, hit, "build", result, host.resultInputs!, host.resultSession)),
        ) ?? []) : [])];
  }
  private planSource(host: TeamBuilder, hit: EngineHit) {
    const plan = host.results?.plan;
    const route = resourceResultRoute(host, hit);
    if (!plan?.boostGoals || route !== "live" && route !== "trial") return null;
    const input = resultRequest(host, hit);
    if (!input || input.goal.kind !== "event") return null;
    const proven = route === "trial" ? plan.trialAlternatives?.proven === true
      : host.results!.results.find(result => result.hits.includes(hit))?.proven === true;
    return { input, settings: resultSettings(host, hit), source: `plan:${route}`, result: { proven } };
  }
  private source(host: TeamBuilder, hit: EngineHit): {
    input: EngineRequest; settings: BuildSettings; source: string; session?: string;
    result: Pick<SongResult, "proven" | "allPositionsProven" | "placements">;
  } | null {
    const manual = manualResultSource(hit);
    if (manual) return host.manualResultsFor === host.manualContext() && host.manualResults?.some((row) => manualResultHit(row) === hit)
      ? { input: manual.input, settings: manual.settings, session: manual.session, source: "manual", result: { proven: false } }
      : null;
    const challenge = host.challenge.total.resultSource(hit);
    if (challenge) return {
      input: challenge.input, settings: challenge.settings, session: host.challenge.total.session,
      source: "challenge-total", result: challenge.chart,
    };
    const plan = this.planSource(host, hit);
    if (plan) return plan;
    if (isCpChallenge(host, hit)) {
      const input = resultRequest(host, hit);
      return input ? { result: { proven: true }, input, source: "cp-challenge", settings: resultSettings(host, hit) } : null;
    }
    const pt = usesPtResults(host),
      task = pt ? host.pt.job?.tasks.find((task) => task.result?.hits.includes(hit)) : undefined;
    const result = pt ? task?.result : host.results?.results.find((result) => result.hits.includes(hit));
    const input = pt ? host.pt.job?.request : host.resultInputs;
    return result && input
      ? {
          result,
          input,
          source: task ? `${task.route}:${task.measure}` : "build",
          settings: resultSettings(host, hit, task),
        }
      : null;
  }
  idFor(host: TeamBuilder, hit: EngineHit) {
    const source = this.source(host, hit);
    return source ? entryId(hit, source.source, source.input, source.session ?? this.session, source.settings,
      hit.score?.orders.length ? resultOrderIndex(host, hit) : undefined) : null;
  }
  find(host: TeamBuilder, hit: EngineHit) {
    const source = this.source(host, hit);
    return source ? entry(host, hit, source.source, source.result, source.input, source.session ?? this.session, source.settings) : null;
  }
  toggle(host: TeamBuilder, hit: EngineHit) {
    this.sync(host);
    const candidate = this.find(host, hit);
    if (!candidate) return;
    if (this.items.some((item) => item.id === candidate.id)) this.remove(candidate.id);
    else if (this.items.length === 3) snackbar(host.t("compareLimit", "Compare up to 3 teams"));
    else {
      this.items.push(candidate);
      this.baseline ||= candidate.id;
    }
    host.requestUpdate();
  }
  remove(id: string) {
    this.items = this.items.filter((item) => item.id !== id);
    if (this.baseline === id) this.baseline = this.items[0]?.id ?? "";
    if (this.items.length < 2) this.open = false;
  }
  title(host: TeamBuilder, item: ComparisonEntry) {
    return item.hit.song
      ? `${host.catalog!.songTitle(item.hit.song.songId)}${separator()}${host.catalog!.difficultyLabel(item.hit.song.songId, item.hit.song.difficulty)}`
      : item.metric.label;
  }
  private titleView(host: TeamBuilder, item: ComparisonEntry) {
    return item.hit.song ? html`<span lang=${host.catalog!.songTitleLanguage(item.hit.song.songId)}>${host.catalog!.songTitle(item.hit.song.songId)}</span>${separator()}${host.catalog!.difficultyLabel(item.hit.song.songId, item.hit.song.difficulty)}` : item.metric.label;
  }
  compareAction(host: TeamBuilder) {
    return {
      label: `${host.t("compareTeams", "Compare teams")}${separator()}${this.items.length}/3`,
      disabled: this.items.length < 2,
      run: () => { this.open = true; host.requestUpdate(); },
    };
  }
  tray(host: TeamBuilder) {
    const compare = this.compareAction(host);
    return this.items.length
      ? html`
          <div class="tb-compare-tray" aria-label=${host.t("comparison", "Comparison")}>
            <div class="cluster">
              ${this.items.map((item) =>
                inputChip(
                  `#${this.items.indexOf(item) + 1}${separator()}${this.title(host, item)}`,
                  host.common("common.actions.remove", "Remove"),
                  () => {
                    this.remove(item.id);
                    host.requestUpdate();
                  },
                  html`#${this.items.indexOf(item) + 1}${separator()}${this.titleView(host, item)}`,
                ),
              )}
            </div>
            <button class="button button--tonal" ?disabled=${compare.disabled}
              @click=${compare.run}>${compare.label}</button>
          </div>
        `
      : nothing;
  }
  dialog(host: TeamBuilder) {
    if (!this.open || this.items.length < 2) return nothing;
    const base = this.items.find((item) => item.id === this.baseline)!;
    if (!this.items.some((item) => item.id === this.candidate && item.id !== base.id))
      this.candidate = this.items.find((item) => item.id !== base.id)!.id;
    const format = (v: number, digits = 0) =>
      new Intl.NumberFormat(host.locale, { maximumFractionDigits: digits }).format(v);
    const close = () => {
      this.open = false;
      host.requestUpdate();
    };
    const signed = (v: number, digits = 0) => `${v > 0 ? "+" : ""}${format(v, digits)}`;
    const percent = new Intl.NumberFormat(host.locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2 });
    const compared = (item: ComparisonEntry) => item.id !== base.id && item.conditions === base.conditions;
    const changeText = (value: number | null) =>
      value === null ? nothing : html`<small class=${value ? "tb-difference" : "tb-equal"}>${percent.format(value)}</small>`;
    const baseScorePerPower = scorePerPower(base);
    const hasScorePerPower = this.items.some(item => scorePerPower(item) !== null);
    const score = ({ metric }: ComparisonEntry) =>
      `${format(metric.value, metric.digits)}${metric.unit ? ` ${metric.unit}` : ""}`;
    const wideValues = this.items.some((item) => score(item).length > 11);
    const side = (item: ComparisonEntry) =>
      item.id === base.id ? "is-baseline" : item.id === this.candidate ? "is-candidate" : "is-hidden-mobile";
    const row = (label: string, value: (item: ComparisonEntry) => unknown, main = false) => html`
      <tr class=${main ? "tb-comparison-primary" : ""}>
        <th scope="row">${label}</th>
        ${this.items.map(
          (item) => html`
            <td
              class=${side(item)}
              data-comparison-side=${host.t(item.id === base.id ? "comparisonBaseline" : "comparisonCandidate", item.id === base.id ? "Baseline" : "Candidate")}
            >
              ${value(item)}
            </td>
          `,
        )}
      </tr>
    `;
    return html`
      <dialog
        class="dialog tb-comparison"
        data-managed-modal
        ${modal(close)}
        aria-label=${host.t("compareTeams", "Compare teams")}
      >
        <header class="row row--between">
          <strong>${host.t("compareTeams", "Compare teams")}</strong>
          <div class="cluster tb-comparison-tools">
            ${this.items[0] && host.analysis.canShowLuckScore(this.items[0]) && host.analysis.canCompareLuck(this.items) ? html`
              <button class="button button--tonal" type="button" aria-haspopup="dialog"
                @click=${() => { this.open = false; host.analysis.openLuckScoreSources(this.items); }}
              >${host.t("analysis.luckDistribution", "LUCK score distribution")}</button>` : nothing}
            ${host.analysis.canCompareLuck(this.items) ? html`<button class="button button--tonal" type="button" aria-haspopup="dialog"
              @click=${() => { this.open = false; host.analysis.openLuckEntries(this.items); }}
            >${host.t("analysis.luckComparison", "LUCK pt comparison")}</button>` : nothing}
            ${
              this.items.length >= 2 && this.items.every((item) => item.input.goal.kind === "gekiso")
                ? html`
                    <button
                      class="button button--tonal"
                      type="button"
                      aria-haspopup="dialog"
                      @click=${() => {
                        this.open = false;
                        host.analysis.openPressureEntries(this.items);
                      }}
                    >
                      ${host.t("analysis.pressure", "Opponent scenarios")}
                    </button>
                  `
                : nothing
            }
            ${iconButton({ icon: "close", label: host.common("common.actions.close", "Close"), onClick: close })}
          </div>
        </header>
        ${
          this.items.some((item) => item.source !== "manual") && (usesPtResults(host) ? host.pt.stale : host.stale)
            ? html`
                <span role="status">${host.t("stale", "Conditions changed")}</span>
              `
            : nothing
        }
        <div class="tb-comparison-body">
          <div class="tb-comparison-picker">
            <md-outlined-select
              label=${host.t("comparisonCandidate", "Candidate")}
              .value=${this.candidate}
              @change=${(event: Event) => {
                this.candidate = (event.target as HTMLInputElement).value;
                host.requestUpdate();
              }}
            >
              ${this.items
                .filter((item) => item.id !== base.id)
                .map(
                  (item) => html`
                    <md-select-option value=${item.id}><div slot="headline">#${this.items.indexOf(item) + 1}${separator()}${this.titleView(host, item)}${separator()}${host.catalog!.cardName("members", cardIdOf(item.hit.members[0]!))}</div></md-select-option>
                  `,
                )}
            </md-outlined-select>
          </div>
          <table class=${`tb-comparison-table${wideValues ? " tb-comparison-table--wide" : ""}`}>
            <thead>
              <tr>
                <th scope="col">${host.t("comparison", "Comparison")}</th>
                ${this.items.map(
                  (item) => html`
                    <th scope="col" class=${side(item)}>
                      <span class="tb-comparison-title">
                        #${this.items.indexOf(item) + 1}${separator()}${this.titleView(host, item)}
                      </span>
                      <button
                        class="button button--text"
                        aria-pressed=${item.id === base.id}
                        @click=${() => {
                          this.baseline = item.id;
                          host.requestUpdate();
                        }}
                      >
                        ${host.t(item.id === base.id ? "comparisonBaseline" : "setBaseline", item.id === base.id ? "Baseline" : "Set as baseline")}
                      </button>
                    </th>
                  `,
                )}
              </tr>
            </thead>
            <tbody>
              ${row(
                host.t("criterion", "Score goal"),
                (item) => html`
                  <span>${item.metric.label}</span>
                  <small>
                    ${item.source === "manual" ? host.t("manualTeam", "Build a team by hand")
                      : item.proven && item.sampled ? host.t("sampledProven", "Optimal within samples") : host.t(item.proven ? "proven" : "recommendation", item.proven ? "Proven optimal" : "Recommendation")}
                  </small>
                `,
              )}
              ${row(
                host.t("comparisonValue", "Value"),
                (item) => html`
                  <strong class="tb-hit__value">${score(item)}</strong>
                `,
                true,
              )}
              ${row(host.t("difference", "Difference"), (item) => {
                const delta = metricDelta(base, item);
                return delta
                  ? html`
                      <span class=${delta.absolute ? "tb-difference" : "tb-equal"}>
                        ${signed(delta.absolute, item.metric.digits)}
                        ${item.metric.unit === "%" ? host.t("percentagePoints", "percentage points") : item.metric.unit}
                      </span>
                    `
                  : "—";
              })}
              ${row(host.t("relativeDifference", "Relative change"), (item) => {
                const delta = metricDelta(base, item);
                return delta?.relative != null
                  ? html`
                      <span class=${delta.relative ? "tb-difference" : "tb-equal"}>${signed(delta.relative, 2)}%</span>
                    `
                  : "—";
              })}
              ${row(host.t("power", "Power"), (item) => {
                const change = item.hit.power - base.hit.power;
                const relative = relativeChange(item.hit.power, base.hit.power);
                return html`<span>${format(item.hit.power)}</span>
                  ${compared(item) ? html`<small class=${change ? "tb-difference" : "tb-equal"}>${signed(change)}
                    ${relative === null ? nothing : html`(${percent.format(relative)})`}</small>` : nothing}`;
              })}
              ${hasScorePerPower ? row(host.t("comparisonScorePerPower", "Average score per BP"), (item) => {
                const value = scorePerPower(item);
                return value === null ? "—" : html`<span>×${format(value, 3)}</span>
                  ${compared(item) && baseScorePerPower !== null ? changeText(relativeChange(value, baseScorePerPower)) : nothing}`;
              }) : nothing}
              ${baseScorePerPower !== null && baseScorePerPower > 0 &&
                this.items.some(item => compared(item) && scorePerPower(item) !== null)
                ? row(host.t("comparisonBreakEvenMultiplier", "Multiplier change to break even"), (item) => {
                  if (!compared(item) || scorePerPower(item) === null) return "—";
                  return percent.format(base.hit.power / item.hit.power - 1);
                }) : nothing}
              ${this.items.some((item) => item.selectedOrder !== undefined) ? row(host.t("selectedOrderScore", "Selected-order score"), (item) => {
                const value = item.selectedOrder === undefined ? undefined : item.hit.score?.orders[item.selectedOrder];
                const before = base.selectedOrder === undefined ? undefined : base.hit.score?.orders[base.selectedOrder];
                return value === undefined ? "—" : html`<span>${format(value)}</span>
                  ${before !== undefined && item.conditions === base.conditions
                    ? html`<small class=${value === before ? "tb-equal" : "tb-difference"}>${signed(value - before)}</small>` : nothing}`;
              }) : nothing}
              ${this.items.some((item) => item.hit.comboBonus != null) ? row(host.t("comboBonus", "Base COMBO BONUS"), (item) => {
                const value = item.hit.comboBonus, before = base.hit.comboBonus;
                return value == null ? "—" : html`<span>×${format(value, 2)}</span>
                  ${compared(item) && before != null ? changeText(relativeChange(value, before)) : nothing}`;
              }) : nothing}
              ${(["members", "snaps", "bindings", "growth"] as const).map((key) =>
                row(host.t(`diff${key}`, key), (item) => {
                  const value = formationDifference(base, item)[key];
                  return html`
                    <span class=${value ? "tb-difference" : "tb-equal"}>${value}</span>
                  `;
                }),
              )}
              ${row(
                host.t("leader", "Leader"),
                (item) => html`
                  <span class=${formationDifference(base, item).leader ? "tb-difference" : "tb-equal"}>
                    ${formationDifference(base, item).leader ? host.t("changed", "Changed") : "—"}
                  </span>
                  <small>${host.catalog!.cardName("members", cardIdOf(item.hit.members[0]!))}</small>
                `,
              )}
              ${row(
                host.t("originalConditions", "Original result conditions"),
                (item) => html`
                  ${
                    item.input.goal.kind === "gekiso"
                      ? html`
                          <span>
                            ${host.t("gekisoPlacements", "Scoring placements")}:
                            ${item.input.goal.opponents ? (item.placements?.join(separator()) ?? "—") : item.input.goal.ranks?.join(separator()) ?? item.input.goal.rank}
                          </span>
                          <span>
                            GREAT ${format(item.input.goal.accuracy.great * 100, 2)}% / JUST
                            ${format(item.input.goal.accuracy.just * 100, 2)}%
                          </span>
                        `
                      : nothing
                  }
                  ${
                    item.input.goal.kind === "event" && item.input.goal.gekiso && item.settings.route !== "challenge"
                      ? html`
                          <span>
                            ${host.t("gekisoPlacements", "Scoring placements")}: 1 / JUST
                            ${format(item.input.goal.gekiso.just * 100, 2)}%
                          </span>
                        `
                      : nothing
                  }
                  ${
                    item.input.goal.kind === "event" && (item.input.goal.route === "trial" ||
                      item.input.goal.route === "skip" && item.input.goal.trialSettlement)
                      ? html`<span>${item.input.goal.route === "skip" ? [host.t("routeSkip", "Skip"), host.t("routeTrial", "Trial LIVE")].join(separator())
                          : host.t("routeTrial", "Trial LIVE")} /
                          ${host.t("farm.boostCost", "{count} LIVE BOOST", { count: item.input.goal.consumption })}</span>
                        ${item.input.goal.skipRank === undefined ? nothing : html`<span>${host.t("farm.skipRecordRank", "Highest recorded score rank")} ${scoreRankName(item.input.goal.skipRank)}</span>`}`
                      : item.settings.goal === "event" || item.settings.goal === "plan"
                      ? html`
                          <span>
                            ${item.settings.route === "challenge" ? host.t("routeChallenge", "Challenge live") : item.settings.route === "skip" ? host.t("routeSkip", "Skip") : host.t("routeLive", "Normal live")}
                            /
                            ${item.input.goal.kind === "event" && item.input.goal.route === "skip"
                              ? `${item.input.goal.consumption} ${challengeEventForGoal(item.input.goal) !== null ? "CP" : "Boost"}`
                              : item.settings.route === "challenge" ? `${item.settings.challengePoints} CP`
                                : `${item.input.goal.kind === "plan" ? item.input.goal.boostsPerLive : item.settings.boosts} Boost`}
                          </span>
                          ${item.input.goal.kind === "event" && item.input.goal.route === "skip" && item.input.goal.skipRank !== undefined ? html`
                            <span>${host.t("farm.skipRecordRank", "Highest recorded score rank")} ${scoreRankName(item.input.goal.skipRank)}</span>
                          ` : nothing}
                        `
                      : nothing
                  }
                  <span>
                    ${item.source === "manual" ? host.t("manualTeam", "Build a team by hand")
                      : cardScopeLabel(host, item.settings)}
                    /
                    ${item.input.unknownPolicy === "max" ? host.t("unknownMax", "Count as max") : host.t("unknownMin", "Count as minimum")}
                  </span>
                  ${
                    !item.listed && item.source !== "manual"
                      ? html`
                          <span>${host.t("outsideRanking", "Outside current ranking")}</span>
                        `
                      : nothing
                  }
                `,
              )}
              ${[0, 1, 2, 3, 4].map((index) =>
                row(
                  `${host.t("members", "Members")} ${index + 1}`,
                  (item) => html`
                    <strong>${host.catalog!.cardName("members", cardIdOf(item.hit.members[index]!))}</strong>
                    <small>
                      ${item.hit.snaps[index] ? host.catalog!.cardName("snaps", cardIdOf(item.hit.snaps[index]!)) : host.t("noSnap", "No Snapshot")}
                    </small>
                  `,
                ),
              )}
            </tbody>
          </table>
        </div>
      </dialog>
    `;
  }
}
