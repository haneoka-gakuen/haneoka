// L3 — GEB
// Input: Rank cutoff and player observations aligned by elapsed time.
// Output: A shared score, position or percentage chart with a zoomable time range.
// Pos: [Map](../L2-2.md); event and Arena ranking charts.
// Effects/Dependencies: Keeps the time viewport and pointer selection local to the chart.
import { formatDate, formatTime } from "../../lib/date-format";
import { html, LitElement, nothing, svg } from "lit";
import { clientText } from "../../i18n/client";
import { renderDetailSectionHeading } from "../shared/detail-section-heading";
import { iconButton, segmented } from "../ui/controls";

export type RankHistorySeries = {
  label: string;
  rank: number;
  comparison: boolean;
  samples: { atMs: number; elapsedMs: number; score: string | null }[];
};

type ChartView = {
  locale: string; series: RankHistorySeries[]; title: string; label: string; percentage?: boolean;
  position?: boolean; single?: boolean; originMs?: number;
};
type TimeWindow = { from: number; to: number };
type Point = { at: number; value: number };

const LEFT = 78, RIGHT = 544, TOP = 16, BOTTOM = 244;
const TICKS = [0, 0.25, 0.5, 0.75, 1];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const COLORS = ["primary", "tertiary", "secondary", "error", "on-surface-variant"];

export function rankColor(rank: number) {
  const index = rank <= 10 ? rank - 1 : 8 + rank / 10;
  const base = `var(--md-sys-color-${COLORS[index % COLORS.length]})`;
  const mix = [100, 70, 80, 55][Math.floor(index / COLORS.length)];
  const target = index < 10 ? "on-surface" : "surface";
  return `color-mix(in srgb, ${base} ${mix}%, var(--md-sys-color-${target}))`;
}

export function rankSwatch(color: string, dashed = false) {
  return html`<svg width="16" height="8" aria-hidden="true"><path d="M0 4H16" stroke=${color}
    stroke-width="2" stroke-dasharray=${dashed ? "4 3" : nothing}></path></svg>`;
}

function visibleRuns(series: RankHistorySeries, window: TimeWindow): Point[][] {
  const runs: Point[][] = [];
  let run: Point[] = [];
  let previous: Point | undefined;
  const append = (point: Point) => {
    if (!run.length) runs.push(run);
    run.push(point);
  };
  const interpolate = (left: Point, right: Point, at: number) =>
    ({ at, value: left.value + (right.value - left.value) * (at - left.at) / (right.at - left.at) });
  for (const { elapsedMs: at, score } of series.samples) {
    const value = score === null ? NaN : Number(score);
    if (!Number.isFinite(value)) {
      previous = undefined;
      run = [];
      if (at > window.to) break;
      continue;
    }
    const point = { at, value };
    if (previous && previous.at < window.from && at > window.from) {
      append(interpolate(previous, point, window.from));
    }
    if (at > window.to) {
      if (previous && previous.at < window.to) append(interpolate(previous, point, window.to));
      break;
    }
    if (at >= window.from) append(point);
    previous = point;
  }
  return runs;
}

/** Milestones shown first; the rest stay one tap away in the key. */
const DEFAULT_RANKS = [1, 10, 50, 100, 1000];

class RankHistoryChart extends LitElement {
  static properties = { view: { attribute: false }, selection: { state: true }, shown: { state: true }, hover: { state: true } };
  declare view: ChartView;
  declare private selection?: TimeWindow;
  declare private shown?: ReadonlySet<number>;
  declare private hover?: { at: number; x: number; left: number; flip: boolean };
  private drag?: { id: number; start: number; window: TimeWindow };

  createRenderRoot() { return this; }

  private label(key: string, fallback: string) {
    return clientText(this.view.locale, `common.rankHistoryChart.${key}`, fallback);
  }

  private window(end: number): TimeWindow {
    if (!this.selection) return { from: 0, to: end };
    const length = Math.min(end, this.selection.to - this.selection.from);
    const from = Math.min(this.selection.from, end - length);
    return { from, to: from + length };
  }

  private shift(window: TimeWindow, end: number, direction: -1 | 1) {
    const length = window.to - window.from;
    const from = Math.max(0, Math.min(end - length, window.from + direction * length));
    this.selection = { from, to: from + length };
  }

  private coordinate(event: PointerEvent) {
    const chart = event.currentTarget as SVGSVGElement;
    const matrix = chart.getScreenCTM();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : undefined;
  }

  private startDrag(event: PointerEvent, window: TimeWindow) {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const point = this.coordinate(event);
    if (!point || point.x < LEFT || point.x > RIGHT || point.y < TOP || point.y > BOTTOM) return;
    event.preventDefault();
    const chart = event.currentTarget as SVGSVGElement;
    this.drag = { id: event.pointerId, start: point.x, window };
    chart.setPointerCapture(event.pointerId);
  }

  private drawDrag(event: PointerEvent, window?: TimeWindow) {
    if (this.drag?.id !== event.pointerId) {
      const point = window && this.coordinate(event);
      if (!point || !window || point.x < LEFT || point.x > RIGHT) {
        this.hover = undefined;
        return;
      }
      // The readout follows the rendered pointer, so letterboxing of the scaled chart cannot offset it.
      const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
      const left = event.clientX - box.left;
      this.hover = { x: point.x, left, flip: left > box.width / 2,
        at: window.from + (point.x - LEFT) / (RIGHT - LEFT) * (window.to - window.from) };
      return;
    }
    const point = this.coordinate(event);
    if (!point) return;
    const x = Math.max(LEFT, Math.min(RIGHT, point.x));
    const marker = (event.currentTarget as SVGSVGElement).querySelector(".history-selection");
    marker?.setAttribute("x", String(Math.min(x, this.drag.start)));
    marker?.setAttribute("width", String(Math.abs(x - this.drag.start)));
  }

  private endDrag(event: PointerEvent, commit: boolean) {
    const drag = this.drag;
    if (drag?.id !== event.pointerId) return;
    this.drag = undefined;
    (event.currentTarget as SVGSVGElement).querySelector(".history-selection")?.setAttribute("width", "0");
    if (!commit) return;
    const point = this.coordinate(event);
    if (!point) return;
    const x = Math.max(LEFT, Math.min(RIGHT, point.x));
    if (Math.abs(x - drag.start) < 4) return;
    const time = (value: number) => drag.window.from + (value - LEFT) / (RIGHT - LEFT) * (drag.window.to - drag.window.from);
    const from = time(Math.min(x, drag.start)), to = time(Math.max(x, drag.start));
    if (to - from >= 15_000) this.selection = { from, to };
  }

  private visibleRanks(series: RankHistorySeries[]): ReadonlySet<number> {
    if (this.shown) return this.shown;
    const ranks = [...new Set(series.filter((line) => !line.comparison).map((line) => line.rank))];
    const milestones = ranks.filter((rank) => DEFAULT_RANKS.includes(rank));
    return new Set(milestones.length ? milestones : ranks.slice(0, 5));
  }

  private toggle(rank: number, series: RankHistorySeries[]) {
    const next = new Set(this.visibleRanks(series));
    if (!next.delete(rank)) next.add(rank);
    if (next.size) this.shown = next;
  }

  render() {
    const { locale, percentage, position, single, originMs, title, label } = this.view;
    const shown = this.visibleRanks(this.view.series);
    const series = this.view.series.filter((line) => shown.has(line.rank));
    const end = series.reduce((max, line) => line.samples.reduce((last, point) => Math.max(last, point.elapsedMs), max), 1);
    const window = this.window(end), duration = window.to - window.from;
    const visible = series.map((line) => visibleRuns(line, window));
    let min = Infinity, max = -Infinity;
    for (const runs of visible) for (const run of runs) for (const point of run) {
      min = Math.min(min, point.value);
      max = Math.max(max, point.value);
    }
    const hasPoints = Number.isFinite(min);
    if (hasPoints && min === max) {
      const padding = percentage ? 0.001 : 1;
      min = position ? Math.max(1, min - padding) : min - padding;
      max += padding;
    }
    const x = (fraction: number) => LEFT + fraction * (RIGHT - LEFT);
    const y = (fraction: number) => position ? TOP + fraction * (BOTTOM - TOP) : BOTTOM - fraction * (BOTTOM - TOP);
    const scale = new Intl.NumberFormat(locale, percentage
      ? { style: "percent", maximumFractionDigits: 1 }
      : { notation: "compact", maximumFractionDigits: 1 });
    const axisUnit = duration >= 2 * DAY ? "day" : duration >= HOUR ? "hour" : duration >= 60_000 ? "minute" : "second";
    const timeAxis = new Intl.NumberFormat(locale, {
      style: "unit", unit: axisUnit,
      unitDisplay: "narrow", maximumFractionDigits: 1,
    });
    const timeUnit = { day: DAY, hour: HOUR, minute: 60_000, second: 1000 }[axisUnit];
    const timeLabel = (at: number, readout = false) => {
      if (originMs == null) return timeAxis.format(at / timeUnit);
      const instant = originMs + at;
      return readout || duration >= DAY ? formatDate(locale, instant, { time: readout }) : formatTime(locale, instant);
    };
    const longestTick = originMs == null ? 0 : Math.max(...TICKS.map(f => timeLabel(window.from + f * duration).length));
    const showTick = (f: number) => longestTick <= 9 || f === 0 || f === 1 || (longestTick <= 15 && f === .5);
    const positionLabel = (point: number) => `#${Math.round(point).toLocaleString(locale)}`;
    const path = (runs: Point[][]) => runs.map((run) => run.map(({ at, value }, index) =>
      `${index ? "L" : "M"}${x((at - window.from) / duration).toFixed(1)} ${y((value - min) / (max - min)).toFixed(1)}`).join("")).join("");
    const hover = this.hover && this.hover.at >= window.from && this.hover.at <= window.to ? this.hover : undefined;
    const readout = hover && hasPoints ? series.flatMap((line, index) => {
      let best: Point | undefined;
      for (const run of visible[index]!) for (const point of run)
        if (!best || Math.abs(point.at - hover.at) < Math.abs(best.at - hover.at)) best = point;
      return best ? [{ rank: line.rank, value: best.value, color: rankColor(line.rank), dashed: line.comparison,
        y: y((best.value - min) / (max - min)) }] : [];
    }).sort((a, b) => b.value - a.value) : [];
    const primary = series.filter(line => !line.comparison);
    const compared = series.find(line => line.comparison);
    const presets = [...(end > 2 * DAY ? [7 * DAY] : []), DAY, 6 * HOUR, HOUR, HOUR / 4].filter((span) => span < end).slice(0, 2);
    if (!presets.length && end > 30_000) presets.push(Math.floor(end / 2000) * 1000);
    const selected = !this.selection ? "all" : String(presets.find(span => Math.abs(span - duration) < 1) ?? "");
    const unit = (span: number) => new Intl.NumberFormat(locale, {
      style: "unit", unit: span >= DAY ? "day" : span >= HOUR ? "hour" : span >= 60_000 ? "minute" : "second",
      unitDisplay: "short", maximumFractionDigits: 1,
    }).format(span / (span >= DAY ? DAY : span >= HOUR ? HOUR : span >= 60_000 ? 60_000 : 1000));
    return html`
      <section class="surface stack stack--tight">
        ${renderDetailSectionHeading(title, "stats")}
        ${presets.length || this.selection ? html`<div class="cluster">
          ${segmented({
            label: this.label("range", "Time range"), value: selected, grow: false,
            options: [{ value: "all", label: this.label("all", "All time") }, ...presets.map(span => ({ value: String(span), label: unit(span) }))],
            onSelect: (value) => { this.selection = value === "all" ? undefined : { from: end - Number(value), to: end }; },
          })}
          <div class="row">
            ${iconButton({ label: this.label("earlier", "Earlier"), icon: "chevron_left", disabled: window.from <= 0,
              onClick: () => this.shift(window, end, -1) })}
            ${iconButton({ label: this.label("later", "Later"), icon: "chevron_right", disabled: window.to >= end,
              onClick: () => this.shift(window, end, 1) })}
          </div>
        </div>` : nothing}
        <div class="history-plot">
        <svg class="history-chart" viewBox="0 0 560 272" role="img" aria-label=${label}
          @pointerdown=${(event: PointerEvent) => this.startDrag(event, window)}
          @pointermove=${(event: PointerEvent) => this.drawDrag(event, window)}
          @pointerleave=${() => { this.hover = undefined; }}
          @pointerup=${(event: PointerEvent) => this.endDrag(event, true)}
          @pointercancel=${(event: PointerEvent) => this.endDrag(event, false)}
          @lostpointercapture=${(event: PointerEvent) => this.endDrag(event, false)}>
          ${TICKS.map((f, index) => svg`
            <path class="history-grid" d=${`M${x(f)} ${TOP}V${BOTTOM}M${LEFT} ${y(f)}H${RIGHT}`}></path>
            ${hasPoints && (!position || !index || Math.round(min + f * (max - min)) !== Math.round(min + TICKS[index - 1]! * (max - min)))
              ? svg`<text x=${LEFT - 8} y=${y(f)} text-anchor="end" dominant-baseline="middle">${position
              ? positionLabel(min + f * (max - min)) : scale.format(min + f * (max - min))}</text>` : nothing}
            ${showTick(f) && (!originMs || end > 1 || !index) ? svg`
              <text x=${x(f)} y="264" text-anchor=${f === 0 ? "start" : f === 1 ? "end" : "middle"}>${timeLabel(window.from + f * duration)}</text>` : nothing}
          `)}
          ${hasPoints ? series.map((line, index) => svg`
            <path class="history-line" d=${path(visible[index]!)} stroke=${rankColor(line.rank)}
              stroke-dasharray=${line.comparison ? "6 4" : nothing}><title>${single ? line.label : `${line.label ? `${line.label} / ` : ""}#${line.rank}`}</title></path>
            ${visible[index]!.filter((run) => run.length === 1).map(([point]) => svg`<circle class="history-point"
              cx=${x((point!.at - window.from) / duration)} cy=${y((point!.value - min) / (max - min))}
              r="3" fill=${rankColor(line.rank)}></circle>`)}`)
            : svg`<text x=${x(0.5)} y=${y(0.5)} text-anchor="middle">${this.label("empty", "No rankings in this range")}</text>`}
          ${hover ? svg`<path class="history-cursor" d=${`M${hover.x} ${TOP}V${BOTTOM}`}></path>
            ${readout.map((item) => svg`<circle class="history-point" cx=${hover.x} cy=${item.y} r="4" fill=${item.color}></circle>`)}` : nothing}
          <rect class="history-selection" x=${LEFT} y=${TOP} width="0" height=${BOTTOM - TOP} aria-hidden="true"></rect>
        </svg>
        ${hover && readout.length ? html`<div class=${`history-readout${hover.flip ? " is-flipped" : ""}`} style=${`--readout-left:${hover.left}px`}>
          <strong>${timeLabel(hover.at, true)}</strong>
          ${readout.map((item) => html`<span>${rankSwatch(item.color, item.dashed)}${single ? nothing : `#${item.rank}`}
            <b class="tabular">${position ? positionLabel(item.value) : percentage ? scale.format(item.value) : Math.round(item.value).toLocaleString(locale)}</b></span>`)}
        </div>` : nothing}
        ${compared ? html`<div class="cluster history-event-key">
          <span>${rankSwatch("currentColor")} ${primary[0]?.label}</span>
          <span>${rankSwatch("currentColor", true)} ${compared.label}</span>
        </div>` : nothing}
        ${single ? nothing : html`<div class="history-key" role="group" aria-label=${this.label("ranks", "Ranks")}>
          ${[...new Map(this.view.series.filter(line => !line.comparison).map(line => [line.rank, line])).values()].map(line => {
            const on = shown.has(line.rank);
            return html`<button class=${`chip history-key__chip${on ? " is-selected" : ""}`} type="button" aria-pressed=${String(on)}
              style=${`--rank-color:${rankColor(line.rank)}`} @click=${() => this.toggle(line.rank, this.view.series)}>
              <span class="history-key__dot" aria-hidden="true"></span><span class="chip__label">#${line.rank}</span></button>`;
          })}
        </div>`}
      </section>`;
  }
}

if (!customElements.get("rank-history-chart")) customElements.define("rank-history-chart", RankHistoryChart);

export function renderRankHistoryChart(view: ChartView) {
  return view.series.some(line => line.samples.some(point => point.score !== null))
    ? html`<rank-history-chart .view=${view}></rank-history-chart>`
    : nothing;
}
