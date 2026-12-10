/** Plots eligible charts with a chooser for overlapping marks and nearby touch targets. */
import { LitElement, html, nothing, svg } from "lit";
import { modal } from "../ui/modal";
import "../../styles/components/meta-scatter.css";

export interface ScatterPoint {
  x: number;
  y: number;
  difficulty: string;
  label: string;
  href?: string;
}

interface ScatterOptions {
  points: readonly ScatterPoint[];
  xLabel: string;
  yLabel: string;
  format: (value: number) => string;
  xFormat?: (value: number) => string;
  label: string;
  closeLabel: string;
}

function ticks(min: number, max: number, count: number) {
  const span = Math.max(1e-9, max - min);
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((value) => value >= raw) ?? raw;
  const out: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-6; value += step) out.push(Number(value.toFixed(10)));
  return out;
}

class SongMetaScatter extends LitElement {
  static properties = { options: { attribute: false }, width: { state: true }, choices: { state: true } };
  declare options: ScatterOptions;
  declare private width: number;
  declare private choices: ScatterPoint[];
  private resize?: ResizeObserver;

  constructor() {
    super();
    this.width = 960;
    this.choices = [];
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width) this.width = Math.round(entry.contentRect.width);
      });
      this.resize.observe(this);
    }
  }

  disconnectedCallback() {
    this.resize?.disconnect();
    super.disconnectedCallback();
  }

  render() {
    const { options, width } = this;
    if (!options) return nothing;
    const { points } = options;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const xPad = options.xFormat ? (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1 : 0;
    const xMin = options.xFormat ? Math.min(...xs) - xPad : Math.floor(Math.min(...xs));
    const xMax = options.xFormat ? Math.max(...xs) + xPad : Math.ceil(Math.max(...xs));
    const yPad = (Math.max(...ys) - Math.min(...ys)) * 0.05 || 1;
    const yMin = Math.min(...ys) - yPad, yMax = Math.max(...ys) + yPad;
    const height = Math.max(320, Math.min(480, width / 2));
    const yTicks = ticks(yMin, yMax, 6);
    const left = Math.max(52, ...yTicks.map((v) => options.format(v).length * 8 + 12));
    const xFormat = options.xFormat ?? String;
    const tickWidth = Math.max(42, xFormat(xMin).length * 8 + 12, xFormat(xMax).length * 8 + 12);
    const right = Math.max(16, tickWidth / 2);
    const xSteps = Math.max(2, Math.min(options.xFormat ? 8 : 12, Math.floor((width - left - right) / tickWidth)));
    const xTicks = ticks(xMin, xMax, xSteps).filter(v => options.xFormat || Number.isInteger(v));
    const top = 28, bottom = height - 44;
    const x = (value: number) => left + ((value - xMin) / (xMax - xMin || 1)) * (width - left - right);
    const y = (value: number) => bottom - ((value - yMin) / (yMax - yMin)) * (bottom - top);
    const choose = (event: PointerEvent) => {
      if (!event.detail || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const chart = event.currentTarget as SVGSVGElement;
      let choices: ScatterPoint[];
      if (event.pointerType === "touch" || (!event.pointerType && width < 600)) {
        const bounds = chart.getBoundingClientRect();
        const px = event.clientX - bounds.left, py = event.clientY - bounds.top;
        choices = points.map(point => ({ point, distance: Math.hypot(x(point.x) - px, y(point.y) - py) }))
          .filter(hit => hit.distance <= 24).sort((a, b) => a.distance - b.distance)
          .map(hit => hit.point);
        if (!choices.length) return;
      } else {
        choices = chart.ownerDocument.elementsFromPoint(event.clientX, event.clientY)
          .filter((el): el is SVGCircleElement => el instanceof SVGCircleElement && el.ownerSVGElement === chart)
          .map(dot => points[Number(dot.dataset.point)]);
        if (choices.length < 2) return;
      }
      event.preventDefault();
      this.choices = choices;
    };
    const close = () => { this.choices = []; };
    return html`
      <svg viewBox=${`0 0 ${width} ${height}`} role="group" aria-label=${options.label} @click=${choose}>
        ${yTicks.map(value => svg`
          <line class="meta-scatter__grid" x1=${left} x2=${width - right} y1=${y(value)} y2=${y(value)}></line>
          <text class="meta-scatter__tick" x=${left - 8} y=${y(value)} text-anchor="end" dominant-baseline="middle">${options.format(value)}</text>`)}
        ${xTicks.map(value => svg`
          <line class="meta-scatter__grid" x1=${x(value)} x2=${x(value)} y1=${top} y2=${bottom}></line>
          <text class="meta-scatter__tick" x=${x(value)} y=${bottom + 18} text-anchor="middle">${xFormat(value)}</text>`)}
        <text class="meta-scatter__axis" x=${width - right} y=${height - 4} text-anchor="end">${options.xLabel}</text>
        <text class="meta-scatter__axis" x=${left} y="15">${options.yLabel}</text>
        ${points.map((point, index) => {
          const dot = svg`<circle class="meta-scatter__dot" data-point=${index} cx=${x(point.x)} cy=${y(point.y)} r=${width < 600 ? 4 : 6}
            style=${`--dot:var(--md-extended-color-difficulty-${point.difficulty === "special" ? "master" : point.difficulty})`}><title>${point.label}</title></circle>`;
          return point.href ? svg`<a href=${point.href} aria-label=${point.label}>${dot}</a>` : dot;
        })}
      </svg>
      ${this.choices.length ? html`
        <dialog class="dialog" aria-label=${options.label} ${modal(close)}>
          <header class="dialog__header"><h2>${options.label}</h2></header>
          <div class="dialog__body"><ul class="list">
            ${this.choices.map(point => html`<li>${point.href
              ? html`<a class="list-item list-item--interactive" href=${point.href}><span>${point.label}</span></a>`
              : html`<span class="list-item"><span>${point.label}</span></span>`}</li>`)}
          </ul></div>
          <footer class="dialog__actions"><button type="button" class="button button--text" @click=${close}>${options.closeLabel}</button></footer>
        </dialog>` : nothing}
    `;
  }
}

customElements.define("song-meta-scatter", SongMetaScatter);

export function metaScatter(options: ScatterOptions) {
  const points = options.points.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
  return points.length ? html`<song-meta-scatter class="meta-scatter" .options=${{ ...options, points }}></song-meta-scatter>` : nothing;
}
