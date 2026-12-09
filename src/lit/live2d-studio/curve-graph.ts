// L3 — GEB
// Input: clip, parameter ranges, visible and selected curves, playhead, snapping and selection mode.
// Output: <live2d-curve-graph> SVG editor emitting seek, select, edit-start and edit events.
// Pos: [Map](../L2-2.md); keyframe surface of the Live2D Animation workspace.
// Effects/Dependencies: observes its own width; pointer capture while dragging keys, handles or the playhead.
import { LitElement, html, svg, nothing } from "lit";
import {
  curveRange,
  evaluateCurve,
  handles,
  moveKey,
  setHandle,
  snapTime,
  upsertKey,
  type Clip,
  type Curve,
  type Range,
} from "./clip";

export interface GraphSelection {
  id: string;
  indices: number[];
}
type Drag =
  | { kind: "seek" }
  | { kind: "key"; id: string; index: number; startT: number; startV: number; x: number; y: number; origin: Curve }
  | { kind: "handle"; id: string; index: number; which: "c1" | "c2" };

const PAD_X = 14;
const RULER = 22;
const PAD_BOTTOM = 10;

export class Live2DCurveGraph extends LitElement {
  static properties = {
    clip: { attribute: false },
    ranges: { attribute: false },
    visible: { attribute: false },
    labels: { attribute: false },
    selection: { attribute: false },
    playhead: { type: Number },
    snap: { type: Boolean },
    multiSelect: { type: Boolean, attribute: "multi-select" },
    width: { state: true },
    height: { state: true },
  };
  declare clip: Clip | null;
  declare ranges: ReadonlyMap<string, Range>;
  declare visible: ReadonlySet<string>;
  declare labels: ReadonlyMap<string, string>;
  declare selection: GraphSelection | null;
  declare playhead: number;
  declare snap: boolean;
  declare multiSelect: boolean;
  declare width: number;
  declare height: number;
  private drag?: Drag;
  private resize = new ResizeObserver(([entry]) => {
    this.width = Math.max(120, entry.contentRect.width);
    this.height = Math.max(120, entry.contentRect.height);
  });

  constructor() {
    super();
    this.clip = null;
    this.ranges = new Map();
    this.visible = new Set();
    this.labels = new Map();
    this.selection = null;
    this.playhead = 0;
    this.snap = true;
    this.multiSelect = false;
    this.width = 600;
    this.height = 180;
    this.addEventListener("pointerdown", this.down);
    this.addEventListener("pointermove", this.move);
    this.addEventListener("pointerup", this.up);
    this.addEventListener("pointercancel", this.up);
    this.addEventListener("dblclick", this.doubleClick);
  }
  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    this.resize.observe(this);
  }
  disconnectedCallback() {
    this.resize.disconnect();
    super.disconnectedCallback();
  }

  private x(t: number) {
    return PAD_X + (t / (this.clip?.duration || 1)) * (this.width - PAD_X * 2);
  }
  private time(x: number) {
    const clip = this.clip!;
    const t = Math.min(clip.duration, Math.max(0, ((x - PAD_X) / (this.width - PAD_X * 2)) * clip.duration));
    return this.snap ? snapTime(t, clip.fps) : t;
  }
  private y(v: number, [minimum, maximum]: [number, number]) {
    return RULER + (1 - (v - minimum) / (maximum - minimum)) * (this.height - RULER - PAD_BOTTOM);
  }
  private value(y: number, [minimum, maximum]: [number, number]) {
    const s = 1 - (y - RULER) / (this.height - RULER - PAD_BOTTOM);
    return minimum + s * (maximum - minimum);
  }
  private local(event: PointerEvent | MouseEvent) {
    const rect = this.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  private range(curve: Curve) {
    return curveRange(curve, this.ranges.get(curve.id));
  }
  private emit(type: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }

  private down = (event: PointerEvent) => {
    if (!this.clip || event.button !== 0) return;
    const target = event.target as Element;
    const key = target.closest<SVGElement>("[data-key]");
    const handle = target.closest<SVGElement>("[data-handle]");
    const curveElement = target.closest<SVGElement>("[data-curve]");
    this.setPointerCapture(event.pointerId);
    if (handle) {
      this.drag = {
        kind: "handle",
        id: handle.dataset.id!,
        index: Number(handle.dataset.index),
        which: handle.dataset.handle as "c1" | "c2",
      };
      this.emit("graph-edit-start", null);
      return;
    }
    if (key) {
      const id = key.dataset.id!;
      const index = Number(key.dataset.index);
      const additive = this.multiSelect || event.shiftKey || event.ctrlKey || event.metaKey;
      const current = this.selection?.id === id ? this.selection.indices : [];
      const indices = additive
        ? current.includes(index)
          ? current.filter((value) => value !== index)
          : [...current, index]
        : current.includes(index)
          ? current
          : [index];
      this.emit("graph-select", { id, indices });
      const curve = this.clip.curves.find((item) => item.id === id)!;
      const point = this.local(event);
      this.drag = {
        kind: "key",
        id,
        index,
        startT: curve.keys[index].t,
        startV: curve.keys[index].v,
        x: point.x,
        y: point.y,
        origin: curve,
      };
      this.emit("graph-edit-start", null);
      return;
    }
    if (curveElement) {
      this.emit("graph-select", { id: curveElement.dataset.curve!, indices: [] });
      return;
    }
    this.drag = { kind: "seek" };
    this.emit("graph-seek", this.time(this.local(event).x));
  };

  private move = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || !this.clip) return;
    const point = this.local(event);
    if (drag.kind === "seek") {
      this.emit("graph-seek", this.time(point.x));
      return;
    }
    const curve = this.clip.curves.find((item) => item.id === drag.id);
    if (!curve) return;
    const range = this.range(drag.kind === "key" ? drag.origin : curve);
    if (drag.kind === "handle") {
      const t = ((point.x - PAD_X) / (this.width - PAD_X * 2)) * this.clip.duration;
      this.emit("graph-edit", setHandle(curve, drag.index, drag.which, [t, this.value(point.y, range)]));
      return;
    }
    const duration = this.clip.duration;
    const dt = ((point.x - drag.x) / (this.width - PAD_X * 2)) * duration;
    const dv = this.value(point.y, range) - this.value(drag.y, range);
    const limits = this.ranges.get(drag.id);
    const bound = (v: number) => (limits ? Math.min(limits.maximum, Math.max(limits.minimum, v)) : v);
    const indices =
      this.selection?.id === drag.id && this.selection.indices.includes(drag.index)
        ? this.selection.indices
        : [drag.index];
    const ordered = [...indices].sort((left, right) => (dt > 0 ? right - left : left - right));
    let next = drag.origin;
    for (const index of ordered) {
      const key = drag.origin.keys[index];
      const t = this.snap ? snapTime(key.t + dt, this.clip.fps) : key.t + dt;
      next = moveKey(next, index, t, bound(key.v + dv), duration, this.clip.fps);
    }
    this.emit("graph-edit", next);
  };

  private up = (event: PointerEvent) => {
    if (this.hasPointerCapture(event.pointerId)) this.releasePointerCapture(event.pointerId);
    if (this.drag && this.drag.kind !== "seek") this.emit("graph-edit-end", null);
    this.drag = undefined;
  };

  private doubleClick = (event: MouseEvent) => {
    const id = this.selection?.id;
    const curve = id ? this.clip?.curves.find((item) => item.id === id) : undefined;
    if (!curve || !this.clip) return;
    const point = this.local(event);
    const t = this.time(point.x);
    const range = this.range(curve);
    const limits = this.ranges.get(curve.id);
    const raw = this.value(point.y, range);
    const v = limits ? Math.min(limits.maximum, Math.max(limits.minimum, raw)) : raw;
    this.emit("graph-edit-start", null);
    const result = upsertKey(curve, t, Number.isFinite(v) ? v : evaluateCurve(curve, t));
    this.emit("graph-edit", result.curve);
    this.emit("graph-select", { id: curve.id, indices: [result.index] });
    this.emit("graph-edit-end", null);
  };

  private path(curve: Curve, range: [number, number]) {
    const [first, ...rest] = curve.keys;
    let d = `M${this.x(first.t)},${this.y(first.v, range)}`;
    let previous = first;
    for (const key of rest) {
      const x = this.x(key.t);
      const y = this.y(key.v, range);
      if (key.i === "B") {
        const [c1, c2] = handles(previous, key);
        d += `C${this.x(c1[0])},${this.y(c1[1], range)} ${this.x(c2[0])},${this.y(c2[1], range)} ${x},${y}`;
      } else if (key.i === "S") d += `H${x}V${y}`;
      else if (key.i === "I") d += `V${y}H${x}`;
      else d += `L${x},${y}`;
      previous = key;
    }
    return d;
  }

  private ruler() {
    const clip = this.clip!;
    const step = clip.duration > 12 ? 2 : clip.duration > 4 ? 1 : 0.5;
    const ticks: number[] = [];
    for (let t = 0; t <= clip.duration + 1e-6; t += step) ticks.push(t);
    return ticks.map(
      (t) => svg`
        <line class="curve-graph__grid" x1=${this.x(t)} x2=${this.x(t)} y1=${RULER} y2=${this.height - PAD_BOTTOM}></line>
        <text class="curve-graph__tick" x=${this.x(t)} y="14">${Number(t.toFixed(1))}</text>
      `,
    );
  }

  render() {
    const clip = this.clip;
    if (!clip) return nothing;
    const selected = this.selection?.id;
    const curves = clip.curves.filter((curve) => this.visible.has(curve.id) || curve.id === selected);
    const ordered = [
      ...curves.filter((curve) => curve.id !== selected),
      ...curves.filter((curve) => curve.id === selected),
    ];
    const playX = this.x(Math.min(this.playhead, clip.duration));
    return html`
      <svg class="curve-graph__svg" width=${this.width} height=${this.height} role="application">
        <rect class="curve-graph__ruler" x="0" y="0" width=${this.width} height=${RULER}></rect>
        ${this.ruler()}
        ${ordered.map((curve) => {
          const range = this.range(curve);
          const active = curve.id === selected;
          const last = curve.keys[curve.keys.length - 1];
          return svg`
            <g class=${active ? "curve-graph__curve is-selected" : "curve-graph__curve"}>
              <path class="curve-graph__hit" data-curve=${curve.id} d=${this.path(curve, range)}></path>
              <path class="curve-graph__line" d=${this.path(curve, range)}></path>
              ${
                active
                  ? svg`<text class="curve-graph__label" x=${this.width - PAD_X} y=${Math.max(RULER + 12, this.y(last.v, range) - 8)}>${this.labels.get(curve.id) ?? curve.id}</text>`
                  : nothing
              }
            </g>
          `;
        })}
        ${ordered.map((curve) => {
          const range = this.range(curve);
          const active = curve.id === selected;
          return svg`
            <g class=${active ? "curve-graph__curve is-selected" : "curve-graph__curve"}>
              ${curve.keys.map((key, index) => {
                const x = this.x(key.t);
                const y = this.y(key.v, range);
                const chosen = active && this.selection!.indices.includes(index);
                const previous = curve.keys[index - 1];
                const bezier = chosen && previous && key.i === "B" ? handles(previous, key) : null;
                return svg`
                  ${
                    bezier
                      ? svg`
                          <line class="curve-graph__arm" x1=${this.x(previous.t)} y1=${this.y(previous.v, range)} x2=${this.x(bezier[0][0])} y2=${this.y(bezier[0][1], range)}></line>
                          <line class="curve-graph__arm" x1=${x} y1=${y} x2=${this.x(bezier[1][0])} y2=${this.y(bezier[1][1], range)}></line>
                          <circle class="curve-graph__handle" r="5" cx=${this.x(bezier[0][0])} cy=${this.y(bezier[0][1], range)} data-handle="c1" data-id=${curve.id} data-index=${index}></circle>
                          <circle class="curve-graph__handle" r="5" cx=${this.x(bezier[1][0])} cy=${this.y(bezier[1][1], range)} data-handle="c2" data-id=${curve.id} data-index=${index}></circle>
                        `
                      : nothing
                  }
                  <rect
                    class=${chosen ? "curve-graph__key is-selected" : "curve-graph__key"}
                    x=${x - 5} y=${y - 5} width="10" height="10"
                    transform=${`rotate(45 ${x} ${y})`}
                    data-key data-id=${curve.id} data-index=${index}
                  ></rect>
                `;
              })}
            </g>
          `;
        })}
        <line class="curve-graph__playhead" x1=${playX} x2=${playX} y1="0" y2=${this.height}></line>
        <path class="curve-graph__playhead-mark" d=${`M${playX - 5},0H${playX + 5}L${playX},8Z`}></path>
      </svg>
    `;
  }
}
customElements.define("live2d-curve-graph", Live2DCurveGraph);
