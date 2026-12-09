// L3 — GEB
// Input: Viewer canvas, background, text layers and animation time.
// Output: The same framed composition for preview, stills and video.
// Pos: [Map](../L2-2.md); Live2D artwork.
// Effects/Dependencies: Owns one optional GPU effect surface and a reusable background canvas.
import type { ViewerEffects, ViewerEffectSurface } from "@haneoka/vega-plugin-cubism/web-runtime/viewer";

export const looks = {
  original: {},
  standard: { contrast: 0.08, saturation: 0.08 },
  dim: { brightness: -0.14, temperature: 0.1 },
  bright: { brightness: 0.12, softLight: 0.15 },
  noon: { brightness: 0.08, temperature: 0.08, topLight: 0.18 },
  evening: { temperature: 0.72, brightness: -0.15, bottomLight: 0.15 },
  dark: { brightness: -0.32, contrast: 0.2 },
  dusk: { temperature: 0.56, lightColor: "#ff7851", bottomLight: 0.31, vignette: 0.2 },
  night: { temperature: -0.62, brightness: -0.25, rim: 0.5 },
  vr: { aberration: 0.5, lens: 0.28, scanlines: 0.5 },
  silhouette: { brightness: -0.68, contrast: 0.9, rim: 0.4 },
  coldRain: { temperature: -0.54, rain: 0.8, droplets: 0.5, vignette: 0.45 },
  horror: { saturation: -0.8, contrast: 0.6, vignette: 1, grain: 0.24 },
  dream: { softLight: 0.55, bloom: 0.6, bokeh: 0.5 },
  cherry: { petals: 1, softLight: 0.28, temperature: 0.12 },
  snowNight: { snow: 1, frost: 0.65, temperature: -0.6, brightness: -0.1 },
  neon: { rim: 1, bottomLight: 0.38, aberration: 0.35, saturation: 0.5 },
  candy: { softLight: 0.4, lightColor: "#ffbcd7", bottomLight: 0.3, saturation: 0.26 },
  film: { grain: 0.45, dust: 0.8, leak: 0.36, vignette: 0.38 },
  television: { scanlines: 0.85, aberration: 0.36, grain: 0.33, lens: 0.26, glitch: 0.38 },
  pixel: { pixelate: 0.26, posterize: 0.6 },
  monochrome: { saturation: -1, contrast: 0.18 },
  comic: { halftone: 0.47, posterize: 0.84, contrast: 0.32 },
  shock: { rays: 1, tilt: -0.03, contrast: 0.46 },
  portrait: { gradient: 1, gradientColor: "#90baf7", softLight: 0.12 },
} satisfies Record<string, ViewerEffects>;

export interface Lettering {
  text: string;
  x: number;
  y: number;
  size: number;
  angle: number;
  font: string;
  bold: boolean;
  italic: boolean;
  vertical: boolean;
  align: "left" | "center" | "right";
  spacing: number;
  leading: number;
  color: string;
  second: string;
  gradient: boolean;
  opacity: number;
  stroke: number;
  ink: string;
  shadow: number;
  shade: string;
  blur: number;
  distance: number;
  direction: number;
  glow: number;
  glowColor: string;
  box: "none" | "square" | "rounded" | "bubble" | "marker" | "band" | "titleBand" | "placeBand";
  fill: string;
  fillOpacity: number;
  padding: number;
  behind: boolean;
  hidden: boolean;
  motion: "still" | "float" | "breathe" | "blink" | "swing" | "bounce" | "location" | "storyTitle";
}
const base: Lettering = {
  text: "",
  x: 0.5,
  y: 0.88,
  size: 0.05,
  angle: 0,
  font: "sans-serif",
  bold: true,
  italic: false,
  vertical: false,
  align: "center",
  spacing: 0,
  leading: 1.3,
  color: "#ffffff",
  second: "#ff88ba",
  gradient: false,
  opacity: 1,
  stroke: 0.1,
  ink: "#29272d",
  shadow: 0.45,
  shade: "#000000",
  blur: 0.15,
  distance: 0.04,
  direction: 90,
  glow: 0,
  glowColor: "#ff5c93",
  box: "none",
  fill: "#17151e",
  fillOpacity: 0.8,
  padding: 0.38,
  behind: false,
  hidden: false,
  motion: "still",
};
export const letteringPresets = {
  subtitle: {},
  title: { size: 0.085, y: 0.18 },
  neon: { glow: 1, stroke: 0.025 },
  comic: { size: 0.09, angle: -9, color: "#ffe764", stroke: 0.16 },
  bubble: { box: "bubble", fill: "#ffffff", fillOpacity: 1, color: "#231c28", stroke: 0, shadow: 0, y: 0.22 },
  handwritten: { font: "cursive", italic: true },
  calligraphy: { font: "serif", size: 0.09, spacing: 0.12 },
  vertical: { vertical: true, x: 0.82, y: 0.5, font: "serif" },
  tag: { box: "rounded", fill: "#8a264c", stroke: 0 },
  watermark: { opacity: 0.45, size: 0.028, x: 0.94, y: 0.94, align: "right", stroke: 0 },
  gradient: { gradient: true, size: 0.08 },
  date: { font: "monospace", size: 0.035, color: "#ffd481", align: "right", x: 0.94 },
  sticker: { ink: "#ffffff", color: "#ec5781", stroke: 0.2, angle: 8 },
  marker: { box: "marker", fill: "#ffe867", color: "#29272d", stroke: 0 },
  signature: { font: "cursive", italic: true, align: "right", x: 0.94, stroke: 0 },
  card: { box: "square", y: 0.5, fillOpacity: 0.7 },
  storyTitle: {
    box: "titleBand",
    x: 0.04,
    y: 0.056,
    size: 0.037,
    align: "left",
    fill: "#7795fc",
    fillOpacity: 1,
    stroke: 0.063,
    motion: "storyTitle",
  },
  location: {
    box: "placeBand",
    y: 0.5,
    size: 0.037,
    fill: "#7795fc",
    fillOpacity: 1,
    stroke: 0.063,
    motion: "location",
  },
} satisfies Record<string, Partial<Lettering>>;
export const lettering = (style: keyof typeof letteringPresets, text: string): Lettering => ({
  ...base,
  ...letteringPresets[style],
  text,
});
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const rgba = (hex: string, a: number) =>
  hex +
  Math.round(255 * clamp(a))
    .toString(16)
    .padStart(2, "0");
type Bounds = { x: number; y: number; w: number; h: number; angle: number };

function drawText(c: CanvasRenderingContext2D, l: Lettering, t: number): Bounds {
  const { width: w, height: h } = c.canvas;
  let x = l.x * w,
    y = l.y * h,
    angle = (l.angle * Math.PI) / 180,
    scale = 1,
    opacity = l.opacity;
  const wave = Math.sin(t * Math.PI);
  switch (l.motion) {
    case "float":
      y += wave * h * 0.015;
      break;
    case "breathe":
      scale += wave * 0.045;
      break;
    case "blink":
      opacity *= 0.6 + 0.4 * Math.cos(t * 5);
      break;
    case "swing":
      angle += wave * 0.12;
      break;
    case "bounce":
      y -= Math.abs(wave) * h * 0.06;
      break;
    case "location": {
      const phase = t % 2.5;
      x += (1 - smooth(phase / 0.5) - smooth((phase - 2) / 0.5)) * h * 0.278;
      opacity *= smooth(phase / 0.3) * (1 - smooth((phase - 2) / 0.3));
      break;
    }
    case "storyTitle": {
      const out = smooth((t % 6) - 5);
      x -= out * h * 0.278;
      opacity *= 1 - out;
      break;
    }
  }
  const size = Math.max(1, l.size * h),
    pad = l.padding * size,
    step = size * l.leading;
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(scale, scale);
  c.font = (l.italic ? "italic " : "") + (l.bold ? "700 " : "400 ") + size + "px " + l.font;
  c.letterSpacing = l.spacing * size + "px";
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.lineJoin = "round";
  const lines = l.text.split(/\r?\n/u);
  const length = Math.max(
    1,
    ...lines.map((line) => (l.vertical ? [...line].length * size * (1 + l.spacing) : c.measureText(line).width)),
  );
  const across = size + step * (lines.length - 1);
  const tw = l.vertical ? across : length,
    th = l.vertical ? length : across;
  const center = l.align === "left" ? tw / 2 : l.align === "right" ? -tw / 2 : 0;
  c.translate(center, 0);
  const bw = tw + 2 * pad,
    bh = th + 2 * pad;
  if (l.box !== "none") {
    c.globalAlpha = opacity * l.fillOpacity;
    c.fillStyle = l.fill;
    if (l.box === "titleBand" || l.box === "placeBand") {
      const title = l.box === "titleBand",
        left = title ? -x - center : -Math.max(bw / 2, w * 0.3),
        right = title ? Math.max(bw / 2, w * 0.21) : -left;
      const g = c.createLinearGradient(left, 0, right, 0);
      g.addColorStop(0, title ? l.fill : rgba(l.fill, 0));
      g.addColorStop(0.32, l.fill);
      g.addColorStop(0.73, l.fill);
      g.addColorStop(1, rgba(l.fill, 0));
      c.fillStyle = g;
      c.fillRect(left, -bh / 2, right - left, bh);
    } else if (l.box === "band") c.fillRect(-w, -bh / 2, 2 * w, bh);
    else if (l.box === "marker") c.fillRect(-bw / 2, 0, bw, bh * 0.4);
    else {
      c.beginPath();
      c.roundRect(-bw / 2, -bh / 2, bw, bh, l.box === "square" ? 0 : Math.min(size * 0.45, bh / 2));
      c.fill();
      if (l.box === "bubble") {
        c.beginPath();
        c.moveTo(-bw * 0.2, bh / 2 - 1);
        c.lineTo(-bw * 0.26, bh / 2 + size * 0.4);
        c.lineTo(-bw * 0.06, bh / 2 - 1);
        c.fill();
      }
    }
  }
  c.globalAlpha = opacity;
  c.strokeStyle = l.ink;
  c.lineWidth = l.stroke * size;
  const g = c.createLinearGradient(0, -th / 2, 0, th / 2);
  g.addColorStop(0, l.color);
  g.addColorStop(1, l.second);
  c.fillStyle = l.gradient ? g : l.color;
  const glyph = (text: string, dx: number, dy: number) => {
    c.shadowColor = rgba(l.shade, l.shadow);
    c.shadowBlur = l.blur * size;
    c.shadowOffsetX = Math.cos((l.direction * Math.PI) / 180) * l.distance * size;
    c.shadowOffsetY = Math.sin((l.direction * Math.PI) / 180) * l.distance * size;
    if (l.stroke > 0) c.strokeText(text, dx, dy);
    if (l.glow > 0) {
      c.shadowOffsetX = c.shadowOffsetY = 0;
      c.shadowBlur = size * 0.5;
      c.shadowColor = rgba(l.glowColor, l.glow);
      c.fillText(text, dx, dy);
    }
    if (l.stroke > 0 || l.glow > 0) c.shadowColor = "transparent";
    c.fillText(text, dx, dy);
  };
  lines.forEach((line, i) => {
    const v = (i - (lines.length - 1) / 2) * step;
    if (l.vertical) {
      const chars = [...line];
      chars.forEach((ch, j) => glyph(ch, -v, (j - (chars.length - 1) / 2) * size * (1 + l.spacing)));
    } else
      glyph(line, ((l.align === "center" ? 0 : l.align === "left" ? -1 : 1) * (tw - c.measureText(line).width)) / 2, v);
  });
  c.restore();
  return {
    x: (x + center * scale * Math.cos(angle)) / w,
    y: (y + center * scale * Math.sin(angle)) / h,
    w: (bw * scale) / w,
    h: (bh * scale) / h,
    angle,
  };
}

export class ViewerArtwork {
  layers: Lettering[] = [];
  settings: ViewerEffects = {};
  look: string = "original";
  background?: HTMLImageElement;
  fit: "cover" | "contain" | "stretch" = "cover";
  backgroundScale = 1;
  backgroundX = 0;
  backgroundY = 0;
  private bounds = new Map<Lettering, Bounds>();
  private gpu?: ViewerEffectSurface;
  private back?: HTMLCanvasElement;
  private dirty = true;
  private generation = 0;
  private lastBackground = "";
  get active() {
    return (
      !!this.background ||
      this.layers.some((l) => !l.hidden) ||
      Object.keys(this.settings).some(
        (k) =>
          typeof this.settings[k as keyof ViewerEffects] === "number" &&
          k !== "strength" &&
          this.settings[k as keyof ViewerEffects] !== 0,
      )
    );
  }
  async prepare() {
    if (!this.gpu) {
      const generation = this.generation;
      const { ViewerEffectSurface } = await import("@haneoka/vega-plugin-cubism/web-runtime/viewer");
      if (!this.gpu && generation === this.generation && this.look !== "original")
        this.gpu = new ViewerEffectSurface(document.createElement("canvas"));
    }
  }
  invalidate() {
    this.dirty = true;
  }
  hit(x: number, y: number, aspect: number) {
    for (const [layer, b] of [...this.bounds].reverse()) {
      const dx = (x - b.x) * aspect,
        dy = y - b.y;
      if (
        Math.abs(dx * Math.cos(b.angle) + dy * Math.sin(b.angle)) <= (b.w * aspect) / 2 &&
        Math.abs(dy * Math.cos(b.angle) - dx * Math.sin(b.angle)) <= b.h / 2
      )
        return layer;
    }
    return undefined;
  }
  draw(
    model: HTMLCanvasElement,
    output: HTMLCanvasElement,
    time: number,
    transparent = false,
    color = "",
    eyes?: number[],
  ) {
    const c = output.getContext("2d");
    if (!c) return;
    const { width: w, height: h } = output;
    const back = (this.back ??= document.createElement("canvas"));
    const behind = this.layers.filter((l) => l.behind && !l.hidden);
    const key = [w, h, transparent, color, behind.length].join("/");
    if (this.dirty || key !== this.lastBackground || behind.some((l) => l.motion !== "still")) {
      if (back.width !== w) back.width = w;
      if (back.height !== h) back.height = h;
      const b = back.getContext("2d")!;
      b.clearRect(0, 0, w, h);
      if (!transparent) {
        if (color) {
          b.fillStyle = color;
          b.fillRect(0, 0, w, h);
        }
        const image = this.background;
        if (image) {
          const rx = w / image.naturalWidth,
            ry = h / image.naturalHeight;
          const scale = (this.fit === "cover" ? Math.max(rx, ry) : Math.min(rx, ry)) * this.backgroundScale;
          const width = this.fit === "stretch" ? w * this.backgroundScale : image.naturalWidth * scale;
          const height = this.fit === "stretch" ? h * this.backgroundScale : image.naturalHeight * scale;
          b.drawImage(
            image,
            (w - width) / 2 + this.backgroundX * w,
            (h - height) / 2 + this.backgroundY * h,
            width,
            height,
          );
        }
      }
      this.lastBackground = key;
      this.dirty = false;
      this.gpu?.invalidateBackground();
    }
    if (behind.length) {
      // Repaint the backing layer before placing text behind the actor.
      this.dirty = true;
      for (const l of behind) this.bounds.set(l, drawText(back.getContext("2d")!, l, time));
      this.gpu?.invalidateBackground();
    }
    c.clearRect(0, 0, w, h);
    if (this.gpu && this.look !== "original") {
      if (this.gpu.canvas.width !== w) this.gpu.canvas.width = w;
      if (this.gpu.canvas.height !== h) this.gpu.canvas.height = h;
      this.gpu.draw(model, back, this.settings, time, eyes);
      c.drawImage(this.gpu.canvas, 0, 0);
    } else {
      c.drawImage(back, 0, 0);
      c.drawImage(model, 0, 0, w, h);
    }
    for (const l of this.layers) if (!l.behind && !l.hidden) this.bounds.set(l, drawText(c, l, time));
    for (const l of this.bounds.keys()) if (l.hidden || !this.layers.includes(l)) this.bounds.delete(l);
  }
  releaseSurfaces() {
    this.generation++;
    this.gpu?.dispose();
    this.gpu = undefined;
    if (this.back) this.back.width = this.back.height = 1;
    this.back = undefined;
    this.bounds.clear();
    this.dirty = true;
  }
  dispose() {
    this.releaseSurfaces();
    this.background = undefined;
  }
}
