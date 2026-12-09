// L3 — GEB
// Input: Live2D composition, current locale and host redraw callback.
// Output: Background, grading and editable lettering controls.
// Pos: [Map](../L2-2.md); Live2D stage design.
// Effects/Dependencies: Loads selected artwork and fonts locally, reads the public stage catalogue and saves design files.
import { html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import { catalogUrl, fetchJson, uiText } from "../shared/catalog";
import { historySelect } from "../ui/history-select";
import { pickerField } from "../ui/date-field";
import { downloadBlob } from "../../lib/canvas-capture";
import { ViewerArtwork, looks, lettering, letteringPresets, type Lettering } from "./artwork";
import type { ViewerEffects, ViewerEffectKey } from "@haneoka/vega-plugin-cubism/web-runtime/viewer";
import "./artwork.css";

type Section = "background" | "filters" | "text";
type Design = ReturnType<ArtworkPanel["snapshot"]>;
const groups: Record<string, ViewerEffectKey[]> = {
  appearance: ["gradient", "blur", "tilt", "lens"],
  color: ["brightness", "contrast", "saturation", "temperature", "isolate"],
  lighting: ["bottomLight", "topLight", "softLight", "bloom", "rim", "tears"],
  texture: [
    "vignette",
    "aberration",
    "grain",
    "scanlines",
    "dust",
    "frost",
    "droplets",
    "halftone",
    "posterize",
    "pixelate",
  ],
  motion: ["rain", "snow", "petals", "bokeh", "stars", "leak", "rays", "glitch"],
};
const signed = new Set(["tilt", "brightness", "contrast", "saturation", "temperature"]);
const colors = { gradientColor: "#ffffff", isolateColor: "#ffc547", lightColor: "#d45297", rimColor: "#63eeff" };
const loadData = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
const pick = (accept: string, receive: (file: File) => void) => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) receive(file);
  };
  input.click();
};
const keys = <T extends object>(obj: T) => Object.keys(obj) as (keyof T)[];
export class ArtworkPanel {
  readonly art = new ViewerArtwork();
  section: Section = "background";
  selected = -1;
  snap = true;
  compare = false;
  error = "";
  private query = "";
  private catalogue?: { assetName: string; url: string }[];
  private loading?: AbortController;
  private imageVersion = 0;
  private imageSource = "";
  private font?: FontFace;
  private fontData = "";
  private past: Design[] = [];
  private future: Design[] = [];
  private lastEdit = "";
  private lastTime = 0;
  private gesture?: { id: number; layer: Lettering; x: number; y: number; startX: number; startY: number };
  constructor(
    private locale: () => string,
    private redraw: () => void,
  ) {}
  t = (key: string) => uiText(this.locale(), "media.models.artwork." + key);
  snapshot() {
    const a = this.art;
    return {
      version: 1,
      look: a.look,
      settings: { ...a.settings },
      layers: a.layers.map((l) => ({ ...l })),
      selected: this.selected,
      image: this.imageSource,
      font: this.fontData,
      fit: a.fit,
      scale: a.backgroundScale,
      x: a.backgroundX,
      y: a.backgroundY,
    };
  }
  private before(key = "") {
    const now = performance.now();
    if (!key || key !== this.lastEdit || now - this.lastTime > 600) {
      this.past.push(this.snapshot());
      const resources = new Set([this.imageSource, this.fontData]);
      let bytes = this.imageSource.length + this.fontData.length;
      for (let i = this.past.length - 1; i >= 0; i--) {
        const entry = this.past[i]!;
        for (const source of [entry.image, entry.font])
          if (!resources.has(source)) {
            resources.add(source);
            bytes += source.length;
          }
        if (this.past.length - i > 40 || (bytes > 32 * 1024 * 1024 && i < this.past.length - 1)) {
          this.past.splice(0, i + 1);
          break;
        }
      }
    }
    this.lastTime = now;
    this.lastEdit = key;
    this.future = [];
  }
  private changed() {
    this.art.invalidate();
    this.redraw();
  }
  private edit(fn: () => void, key = "") {
    this.before(key);
    fn();
    this.changed();
  }
  private async apply(d: Design) {
    if (d.version !== 1 || !Array.isArray(d.layers) || !d.settings || d.layers.length > 256) throw Error();
    const a = this.art;
    if (d.image !== this.imageSource) await this.image(d.image, false);
    if (d.font !== this.fontData) await this.useFont(d.font, false);
    a.look = d.look;
    if (d.look !== "original") await a.prepare();
    a.settings = { ...d.settings };
    a.layers = d.layers.map((l) => {
      if (typeof l.text !== "string" || l.text.length > 16384) throw Error();
      const layer = lettering("subtitle", l.text);
      for (const key of keys(layer)) if (typeof l[key] === typeof layer[key]) Object.assign(layer, { [key]: l[key] });
      layer.size = Math.max(0.005, Math.min(0.6, layer.size));
      return layer;
    });
    this.selected = Math.min(d.selected, a.layers.length - 1);
    a.fit = d.fit;
    a.backgroundScale = d.scale;
    a.backgroundX = d.x;
    a.backgroundY = d.y;
    this.lastEdit = "";
    this.changed();
  }
  private async image(url: string, record = true) {
    const version = ++this.imageVersion;
    let image: HTMLImageElement | undefined;
    if (url) {
      if (
        !url.startsWith("data:image/") &&
        (!url.startsWith("/assets/") || new URL(url, location.href).origin !== location.origin)
      )
        throw Error();
      image = new Image();
      image.crossOrigin = "anonymous";
      image.src = url;
      await image.decode();
    }
    if (version !== this.imageVersion) return;
    if (record) this.before();
    this.imageSource = url;
    this.art.background = image;
    this.changed();
  }
  private async useFont(url: string, record = true) {
    if (url && !/^data:[^,]*;base64,/u.test(url)) throw Error();
    const font = url ? await new FontFace("ViewerLocal", await (await fetch(url)).arrayBuffer()).load() : undefined;
    if (record) this.before();
    if (this.font) document.fonts.delete(this.font);
    this.font = font;
    this.fontData = url;
    if (font) document.fonts.add(font);
    if (record && this.art.layers[this.selected]) this.art.layers[this.selected]!.font = "ViewerLocal";
    this.changed();
  }
  private async run(task: () => Promise<unknown>, error = "imageError") {
    this.error = "";
    try {
      await task();
    } catch {
      this.error = this.t(error);
    }
    this.redraw();
  }
  private async gallery() {
    if (this.catalogue || this.loading) return;
    const controller = (this.loading = new AbortController());
    try {
      const result = await fetchJson<Record<string, { assetName: string; url: string }>>(
        catalogUrl("story-assets/views/backgrounds"),
        { signal: controller.signal },
      );
      this.catalogue = Object.values(result)
        .filter((x) => x.url)
        .sort((a, b) => a.assetName.localeCompare(b.assetName));
    } finally {
      this.loading = undefined;
    }
  }
  dispose() {
    this.loading?.abort();
    this.imageVersion++;
    if (this.font) document.fonts.delete(this.font);
    this.font = undefined;
    this.art.dispose();
    this.past = [];
    this.future = [];
    this.imageSource = "";
    this.fontData = "";
  }
  pointerDown(e: PointerEvent) {
    if (e.button !== 0 || this.compare) return false;
    const target = e.currentTarget as HTMLElement,
      b = target.getBoundingClientRect(),
      x = (e.clientX - b.left) / b.width,
      y = (e.clientY - b.top) / b.height;
    const layer = this.art.hit(x, y, b.width / b.height);
    if (!layer) return false;
    e.preventDefault();
    e.stopPropagation();
    target.setPointerCapture(e.pointerId);
    this.before();
    this.selected = this.art.layers.indexOf(layer);
    this.section = "text";
    this.gesture = { id: e.pointerId, layer, x, y, startX: layer.x, startY: layer.y };
    this.redraw();
    return true;
  }
  pointerMove(e: PointerEvent) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return false;
    e.stopPropagation();
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const snap = (value: number, size: number) =>
      this.snap && !e.altKey && Math.abs(value - 0.5) * size < 7 ? 0.5 : Math.max(0, Math.min(1, value));
    g.layer.x = snap(g.startX + (e.clientX - b.left) / b.width - g.x, b.width);
    g.layer.y = snap(g.startY + (e.clientY - b.top) / b.height - g.y, b.height);
    this.changed();
    return true;
  }
  pointerEnd(e: PointerEvent) {
    if (this.gesture?.id !== e.pointerId) return false;
    this.gesture = undefined;
    e.stopPropagation();
    return true;
  }
  private button(key: string, click: () => void, active?: boolean, disabled = false) {
    return html`
      <button
        type="button"
        class=${active ? "button button--tonal" : "button button--text"}
        aria-pressed=${active === undefined ? nothing : String(active)}
        ?disabled=${disabled}
        @click=${click}
      >
        ${this.t(key)}
      </button>
    `;
  }
  private number(key: string, value: number, min: number, max: number, set: (v: number) => void, step = 0.01) {
    return html`
      <label class="viewer-art-number">
        <span>${this.t(key)}</span>
        <md-slider
          aria-label=${this.t(key)}
          min=${min}
          max=${max}
          step=${step}
          .value=${value}
          @input=${(e: Event) => this.edit(() => set(Number((e.currentTarget as HTMLInputElement).value)), key)}
        ></md-slider>
        <output>${Number(value.toFixed(3))}</output>
      </label>
    `;
  }
  private color(key: string, value: string, set: (v: string) => void) {
    return pickerField(
      this.t(key),
      html`
        <input
          type="color"
          .value=${live(value)}
          aria-label=${this.t(key)}
          @input=${(e: Event) => this.edit(() => set((e.target as HTMLInputElement).value), key)}
        />
      `,
    );
  }
  private select(key: string, value: string, options: string[], set: (v: string) => void) {
    return historySelect(
      this.t(key),
      value,
      options.map((v) => ({ value: v, label: this.t(v) })),
      (v) => this.edit(() => set(v)),
    );
  }
  render() {
    return html`
      <section class="viewer-art stack">
        <div class="cluster">
          ${(["background", "filters", "text"] as const).map((key) =>
            this.button(
              key,
              () => {
                this.section = key;
                this.redraw();
              },
              this.section === key,
            ),
          )}
        </div>
        <div class="cluster">
          ${this.button(
            "undo",
            () => {
              this.future.push(this.snapshot());
              void this.run(() => this.apply(this.past.pop()!), "invalidDesign");
            },
            undefined,
            !this.past.length,
          )}
          ${this.button(
            "redo",
            () => {
              this.past.push(this.snapshot());
              void this.run(() => this.apply(this.future.pop()!), "invalidDesign");
            },
            undefined,
            !this.future.length,
          )}
          ${this.button(
            "showOriginal",
            () => {
              this.compare = !this.compare;
              this.changed();
            },
            this.compare,
          )}
        </div>
        ${
          this.error
            ? html`
                <span role="alert">${this.error}</span>
              `
            : nothing
        }
        ${this.section === "background" ? this.background() : this.section === "filters" ? this.filters() : this.text()}
        <div class="cluster">
          ${this.button("saveDesign", () => void downloadBlob(new Blob([JSON.stringify(this.snapshot())], { type: "application/json" }), "stage.json"))}
          ${this.button("openDesign", () =>
            pick(
              ".json",
              (file) =>
                void this.run(async () => {
                  this.before();
                  await this.apply(JSON.parse(await file.text()));
                }, "invalidDesign"),
            ),
          )}
        </div>
      </section>
    `;
  }
  private background() {
    const a = this.art;
    return html`
      <div class="cluster">
        ${this.button("importImage", () => pick("image/*", (file) => void this.run(async () => this.image(await loadData(file)))))}
        ${this.button("gallery", () => void this.run(() => this.gallery()))}
        ${this.button("clear", () => void this.image(""), undefined, !a.background)}
      </div>
      ${
        a.background
          ? html`
              ${this.select("fit", a.fit, ["cover", "contain", "stretch"], (v) => (a.fit = v as typeof a.fit))}
              ${this.number("scale", a.backgroundScale, 0.1, 4, (v) => (a.backgroundScale = v))}
              ${this.number("x", a.backgroundX, -1, 1, (v) => (a.backgroundX = v))}
              ${this.number("y", a.backgroundY, -1, 1, (v) => (a.backgroundY = v))}
            `
          : nothing
      }
      ${
        this.catalogue
          ? html`
              <md-outlined-text-field
                label=${this.t("search")}
                type="search"
                .value=${this.query}
                @input=${(e: Event) => {
                    this.query = (e.target as HTMLInputElement).value;
                    this.redraw();
                  }}
              ></md-outlined-text-field>
              <div class="viewer-art-gallery">
                ${this.catalogue
                  .filter((x) => x.assetName.toLowerCase().includes(this.query.toLowerCase()))
                  .map(
                    (x) => html`
                      <button
                        type="button"
                        class="button button--text"
                        aria-pressed=${this.imageSource === x.url}
                        @click=${() => void this.run(() => this.image(x.url))}
                      >
                        <img loading="lazy" decoding="async" data-src=${x.url} width="112" height="63" alt="" />
                        <span>${x.assetName.replace("adv_bkg_stage_", "")}</span>
                      </button>
                    `,
                  )}
              </div>
            `
          : nothing
      }
    `;
  }
  private filters() {
    const a = this.art,
      s = a.settings;
    const change = (value: ViewerEffects) => {
      a.look = "custom";
      Object.assign(s, value);
      void this.run(() => a.prepare(), "renderError");
    };
    return html`
      ${historySelect(
        this.t("filters"),
        a.look,
        [...keys(looks), "custom"].map((value) => ({ value, label: this.t(value) })),
        (value) =>
          this.edit(() => {
            a.look = value;
            if (value !== "custom") a.settings = { ...looks[value as keyof typeof looks] };
            if (value !== "original") void this.run(() => a.prepare(), "renderError");
          }),
      )}
      ${this.number("strength", s.strength ?? 1, 0, 1, (v) => change({ strength: v }))}
      ${this.button("animated", () => this.edit(() => change({ animated: s.animated === false })), s.animated !== false)}
      ${Object.entries(groups).map(
        ([group, list]) => html`
          <details class="accordion">
            <summary>${this.t(group)}</summary>
            ${list.map((key) => this.number(key, s[key] ?? 0, signed.has(key) ? -1 : 0, 1, (v) => change({ [key]: v })))}
            ${
              group === "appearance"
                ? html`
                    ${this.color("gradientColor", s.gradientColor ?? colors.gradientColor, (v) => change({ gradientColor: v }))}
                    ${this.select("direction", s.direction ?? "vertical", ["vertical", "horizontal", "radial"], (v) => change({ direction: v as ViewerEffects["direction"] }))}
                  `
                : nothing
            }
            ${group === "color" ? this.color("isolateColor", s.isolateColor ?? colors.isolateColor, (v) => change({ isolateColor: v })) : nothing}
            ${
              group === "lighting"
                ? html`
                    ${this.color("lightColor", s.lightColor ?? colors.lightColor, (v) => change({ lightColor: v }))}${this.color("rimColor", s.rimColor ?? colors.rimColor, (v) => change({ rimColor: v }))}
                  `
                : nothing
            }
          </details>
        `,
      )}
    `;
  }
  private text() {
    const a = this.art,
      l = a.layers[this.selected],
      t = this.t;
    const add = (style: keyof typeof letteringPresets) =>
      this.edit(() => {
        const value = style === "date" ? new Intl.DateTimeFormat(this.locale()).format(new Date()) : t("newText");
        this.selected = a.layers.push(lettering(style, value)) - 1;
      });
    const presets = keys(letteringPresets);
    const choices = (apply: (style: keyof typeof letteringPresets) => void) => html`
      <div class="cluster">${presets.map((key) => this.button(key, () => apply(key)))}</div>
    `;
    const shift = (delta: number) =>
      this.edit(() => {
        const i = this.selected;
        a.layers.splice(i, 1);
        a.layers.splice(i + delta, 0, l!);
        this.selected += delta;
      });
    if (!l) return choices(add);
    const flag = (key: "bold" | "italic" | "vertical" | "gradient" | "behind" | "hidden") =>
      this.button(key, () => this.edit(() => (l[key] = !l[key])), l[key]);
    const color = (key: "color" | "second" | "ink" | "shade" | "glowColor" | "fill") =>
      this.color(key, l[key], (v) => (l[key] = v));
    const num = (key: keyof Lettering, min = 0, max = 1, step = 0.01, label: string = key) =>
      this.number(label, Number(l[key]), min, max, (v) => Object.assign(l, { [key]: v }), step);
    return html`
      <div class="cluster">
        ${a.layers.map(
          (item, i) => html`
            <button
              class="button button--text"
              aria-pressed=${i === this.selected}
              @click=${() => {
                this.selected = i;
                this.redraw();
              }}
            >
              ${item.text.slice(0, 24) || t("text")}
            </button>
          `,
        )}
      </div>
      <div class="cluster">
        ${this.button("add", () => add("subtitle"))}${this.button("duplicate", () =>
          this.edit(() => {
            this.selected = a.layers.push({ ...l, y: Math.min(1, l.y + 0.06) }) - 1;
          }),
        )}
        ${this.button("remove", () =>
          this.edit(() => {
            a.layers.splice(this.selected, 1);
            this.selected = Math.min(this.selected, a.layers.length - 1);
          }),
        )}
        ${this.button("up", () => shift(1), undefined, this.selected === a.layers.length - 1)}${this.button("down", () => shift(-1), undefined, !this.selected)}
      </div>
      <md-outlined-text-field
        type="textarea"
        label=${t("text")}
        rows="2"
        maxlength="16384"
        .value=${live(l.text)}
        @input=${(e: Event) => this.edit(() => (l.text = (e.target as HTMLTextAreaElement).value), "text")}
      ></md-outlined-text-field>
      <details>
        <summary>${t("style")}</summary>
        ${choices((style) => this.edit(() => Object.assign(l, lettering(style, l.text))))}
      </details>
      <details open>
        <summary>${t("font")}</summary>
        ${historySelect(
          t("font"),
          l.font,
          ["sans-serif", "serif", "monospace", "cursive", "fantasy", ...(this.font ? ["ViewerLocal"] : [])].map(
            (value) => ({ value, label: value === "ViewerLocal" ? t("localFont") : value }),
          ),
          (v) => this.edit(() => (l.font = v)),
        )}
        ${this.button("loadFont", () => pick(".ttf,.otf,.woff,.woff2", (file) => void this.run(async () => this.useFont(await loadData(file)))))}
        <div class="cluster">${flag("bold")}${flag("italic")}${flag("vertical")}</div>
        ${this.select("align", l.align, ["left", "center", "right"], (v) => (l.align = v as Lettering["align"]))}
        ${num("size", 0.01, 0.4, 0.005)}${num("spacing", -0.2, 1)}${num("leading", 0.5, 3)}
      </details>
      <details>
        <summary>${t("color")}</summary>
        ${color("color")}${flag("gradient")}${l.gradient ? color("second") : nothing}${num("opacity")}
      </details>
      <details>
        <summary>${t("effects")}</summary>
        ${num("stroke", 0, 0.5)}${color("ink")}${num("shadow")}${color("shade")}${num("blur", 0, 1, 0.01, "softness")}${num("distance", 0, 0.5)}${num("direction", -180, 180, 1)}${num("glow")}${color("glowColor")}
      </details>
      <details>
        <summary>${t("background")}</summary>
        ${this.select("box", l.box === "titleBand" ? "storyTitle" : l.box === "placeBand" ? "location" : l.box, ["none", "square", "rounded", "bubble", "marker", "band", "storyTitle", "location"], (v) => (l.box = (v === "storyTitle" ? "titleBand" : v === "location" ? "placeBand" : v) as Lettering["box"]))}${color("fill")}${num("fillOpacity")}${num("padding", 0, 2)}
      </details>
      <details>
        <summary>${t("position")}</summary>
        ${num("x")}${num("y")}${num("angle", -180, 180, 1)}
        <div class="cluster">
          ${flag("behind")}${flag("hidden")}${this.button(
            "snap",
            () => {
              this.snap = !this.snap;
              this.redraw();
            },
            this.snap,
          )}
        </div>
        ${this.select("motion", l.motion, ["still", "float", "breathe", "blink", "swing", "bounce", "location", "storyTitle"], (v) => (l.motion = v as Lettering["motion"]))}
      </details>
    `;
  }
}
