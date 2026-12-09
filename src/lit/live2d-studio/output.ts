// L3 — GEB
// Input: Live2D workspace, model transport, edited poses and animation tracks.
// Output: Stage composition, still and animated downloads, WebGAL commands.
// Pos: [Map](../L2-2.md); Live2D viewer output.
// Effects/Dependencies: Lazily loads the shared Vega encoder and restores live transport after capture.
import { html, nothing, type ReactiveController } from "lit";
import { live } from "lit/directives/live.js";
import { downloadBlob } from "../../lib/canvas-capture";
import { historySelect } from "../ui/history-select";
import { snackbar } from "../../lib/snackbar";
import { ArtworkPanel } from "./artwork-panel";
import type { Live2DStudio, StudioHost } from "./studio";
import type { Viewer } from "./viewer";
import { evaluateClip } from "./clip";

type Host = StudioHost & {
  studio: Live2DStudio;
  backgroundTransparent: boolean;
  backgroundColor: string;
  refreshStudioBackground(): void;
  modelScale?: number;
  offsetX?: number;
  offsetY?: number;
};
type CaptureViewer = Viewer & {
  eyePositions(): number[];
  beginManualFrames(): () => void;
  advanceFrame(seconds: number): boolean;
  prepareMotion(name: string): Promise<boolean>;
};
const images = ["png", "webp", "jpeg"] as const;
const videos = ["mp4", "webm", "mov", "gif", "apng"] as const;
type Format = (typeof images)[number] | (typeof videos)[number];
const safe = (s: string) => s.replace(/[;\r\n]/gu, "").trim();
const imageBlob = (canvas: HTMLCanvasElement, format: string) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error())), "image/" + format, 0.96),
  );
export class ViewerOutput implements ReactiveController {
  readonly design = new ArtworkPanel(
    () => this.host.locale,
    () => this.refresh(),
  );
  readonly t = (key: string) => this.design.t(key);
  private format: Format = "png";
  private size = 1920;
  private fps = 30;
  private duration = 0;
  private transparent = false;
  private filename = "";
  private position = "center";
  private actor = "";
  private modelPath = "";
  private includeMotion = true;
  private includeExpression = true;
  private includeTransform = false;
  private wait = false;
  private progress = 0;
  private task?: AbortController;
  private current = "";
  private started = 0;
  private painting = false;
  constructor(private readonly host: Host) {
    host.addController(this);
  }
  hostDisconnected() {
    this.task?.abort();
    this.design.dispose();
  }
  hostUpdated() {
    if (!this.compositing) {
      const output = this.host.querySelector<HTMLCanvasElement>(".viewer-art-output");
      if (output && output.width > 1) output.width = output.height = 1;
      this.design.art.releaseSurfaces();
    }
    if (this.current === this.host.selected) return;
    this.task?.abort();
    this.current = this.host.selected;
    this.filename = "";
    this.actor = "";
    this.modelPath = "";
    this.duration = 0;
    this.started = performance.now();
  }
  get compositing() {
    return !this.design.compare && this.design.art.active;
  }
  private refresh() {
    if (this.compositing && this.design.art.look !== "original")
      void this.design.art
        .prepare()
        .then(() => this.host.currentViewer()?.captureFrame())
        .catch(() => {
          this.design.compare = true;
          this.design.error = this.t("renderError");
          this.host.requestUpdate();
        });
    this.host.refreshStudioBackground();
    this.host.requestUpdate();
    void this.host.updateComplete.then(() => this.host.currentViewer()?.captureFrame());
  }
  panel() {
    return this.design.render();
  }
  overlay() {
    return html`
      <canvas class="viewer-art-output" aria-hidden="true" ?hidden=${!this.compositing}></canvas>
    `;
  }
  pointer(event: PointerEvent) {
    if (!this.compositing) return false;
    return event.type === "pointerdown"
      ? this.design.pointerDown(event)
      : event.type === "pointermove"
        ? this.design.pointerMove(event)
        : this.design.pointerEnd(event);
  }
  private canvas() {
    return this.host.querySelector<HTMLCanvasElement>(".viewer-stage canvas:not(.viewer-art-output)");
  }
  private eyes() {
    return this.design.art.settings.tears
      ? (this.host.currentViewer() as CaptureViewer | undefined)?.eyePositions()
      : undefined;
  }
  private time() {
    const s = this.host.studio;
    return s.mode === "animation"
      ? s.playhead
      : s.mode === "model" && s.motion
        ? s.position
        : (performance.now() - this.started) / 1000;
  }
  draw() {
    if (!this.compositing || this.painting || this.task) return;
    const model = this.canvas(),
      output = this.host.querySelector<HTMLCanvasElement>(".viewer-art-output");
    if (!model || !output || !model.width || !model.height) return;
    this.painting = true;
    try {
      if (output.width !== model.width) output.width = model.width;
      if (output.height !== model.height) output.height = model.height;
      this.design.art.draw(
        model,
        output,
        this.time(),
        false,
        this.host.backgroundTransparent ? "" : this.host.backgroundColor,
        this.eyes(),
      );
    } catch {
      this.design.error = this.t("renderError");
      this.design.compare = true;
      this.refresh();
    } finally {
      this.painting = false;
    }
  }
  private get name() {
    const s = this.host.studio;
    return this.filename.trim() || s.clipName || s.poseName || this.host.selected || "Live2D";
  }
  private get length() {
    return this.duration || this.host.studio.duration || 3;
  }
  private get alpha() {
    return !["mp4", "jpeg"].includes(this.format) && this.transparent;
  }
  private dimensions() {
    const canvas = this.canvas(),
      aspect = canvas && canvas.height ? canvas.width / canvas.height : 1;
    const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);
    return { width: even(this.size * Math.min(1, aspect)), height: even(this.size * Math.min(1, 1 / aspect)) };
  }
  async still() {
    await this.capture("png", true);
  }
  private async capture(format: Format, quick = false) {
    const model = this.canvas(),
      viewer = this.host.currentViewer() as CaptureViewer | undefined;
    if (!model || !viewer?.ready || this.task) return;
    const task = (this.task = new AbortController()),
      signal = task.signal;
    const studio = this.host.studio,
      paused = this.host.paused,
      playing = studio.playing;
    const prior = viewer.motionPlayback?.(),
      position = studio.playhead;
    const width = model.width,
      height = model.height,
      mode = studio.mode,
      clip = studio.clip;
    const alpha = quick ? this.host.backgroundTransparent && !this.design.art.background : this.alpha;
    const canvas = document.createElement("canvas");
    const dimensions = this.dimensions();
    const scale = Math.min(3, 4096 / Math.max(width, height));
    canvas.width = quick ? Math.max(1, Math.round(width * scale)) : dimensions.width;
    canvas.height = quick ? Math.max(1, Math.round(height * scale)) : dimensions.height;
    const ctx = canvas.getContext("2d")!;
    const release = viewer.beginManualFrames();
    this.progress = 0;
    this.host.requestUpdate();
    const animated = videos.some((x) => x === format);
    const duration = this.length,
      fps = this.fps;
    try {
      if (mode === "animation" && playing) studio.togglePlay();
      if (this.compositing && this.design.art.look !== "original") await this.design.art.prepare();
      viewer.setSize(canvas.width, canvas.height);
      viewer.setBackgroundColor(null);
      if (animated && mode === "model" && prior) {
        viewer.setPaused(false);
        viewer.setPlaybackSpeed(1);
        await viewer.prepareMotion(prior.name);
        viewer.seekMotion?.(0);
      }
      const draw = (seconds: number, frame: number) => {
        signal.throwIfAborted();
        if (viewer !== this.host.currentViewer()) throw Error();
        if (animated && mode === "animation" && clip) {
          const sample = evaluateClip(clip, clip.loop ? seconds % clip.duration : Math.min(seconds, clip.duration));
          viewer.setParameterOverrides({
            ...Object.fromEntries(this.host.parameters.map((p) => [p.id, p.defaultValue])),
            ...sample.parameters,
          });
          viewer.setPartOpacities(sample.parts);
        }
        if (animated && frame > 0) viewer.advanceFrame(1 / fps);
        if (!viewer.captureFrame(false)) throw Error();
        const color = alpha ? "" : this.host.backgroundColor;
        if (this.compositing) this.design.art.draw(model, canvas, seconds, alpha, color, this.eyes());
        else {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          if (color) {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.drawImage(model, 0, 0, canvas.width, canvas.height);
        }
      };
      let blob: Blob;
      if (animated) {
        const { encodeCanvasAnimation } = await import("@haneoka/vega/encoding");
        blob = await encodeCanvasAnimation(
          canvas,
          {
            container: format as (typeof videos)[number],
            fps,
            durationSeconds: duration,
            transparentBackground: alpha,
            signal,
            onProgress: (n, total) => {
              const next = Math.floor((n * 100) / total);
              if (next !== this.progress) {
                this.progress = next;
                this.host.requestUpdate();
              }
            },
          },
          draw,
        );
      } else {
        draw(this.time(), 0);
        blob = await imageBlob(canvas, format);
      }
      signal.throwIfAborted();
      await downloadBlob(blob, this.name + "." + (format === "jpeg" ? "jpg" : format));
    } catch {
      if (!signal.aborted) snackbar(this.t("exportError"), { error: true });
    } finally {
      canvas.width = canvas.height = 1;
      this.design.art.releaseSurfaces();
      release();
      this.task = undefined;
      if (viewer === this.host.currentViewer()) {
        viewer.setSize(width, height);
        viewer.setPlaybackSpeed(studio.speed);
        if (animated && mode === "model" && prior) {
          viewer.seekMotion?.(prior.position);
          viewer.setPaused(paused);
        }
        if (mode === "animation") {
          studio.seek(position);
          if (playing && !studio.playing) studio.togglePlay();
        }
        this.refresh();
      }
    }
  }
  private get defaultModelPath() {
    const id = this.host.selected;
    return id + "/" + id + ".model3.json";
  }
  private script() {
    const s = this.host.studio,
      model = safe(this.modelPath || this.defaultModelPath);
    const motion = s.mode === "animation" ? s.motionFileName(s.clipName, s.clipSource) : s.motion;
    const flags = [
      this.position === "center" ? "" : "-" + this.position,
      "-id=" + safe(this.actor || this.host.selected),
      this.includeMotion && motion ? "-motion=" + safe(motion) : "",
      this.includeExpression && s.expression ? "-expression=" + safe(s.expression) : "",
      this.includeTransform
        ? "-transform=" +
          JSON.stringify({
            position: { x: Math.round((this.host.offsetX ?? 0) * 960), y: Math.round((this.host.offsetY ?? 0) * 540) },
            scale: { x: this.host.modelScale ?? 1, y: this.host.modelScale ?? 1 },
          })
        : "",
      this.wait ? "" : "-next",
    ].filter(Boolean);
    return "changeFigure:" + model + " " + flags.join(" ") + ";";
  }
  exports() {
    const t = this.t,
      update = () => this.host.requestUpdate(),
      anim = videos.some((x) => x === this.format);
    const toggle = (key: string, value: boolean, change: (v: boolean) => void) => html`
      <label class="row">
        <span>${t(key)}</span>
        <md-switch
          aria-label=${t(key)}
          .selected=${value}
          @change=${() => {
            change(!value);
            update();
          }}
        ></md-switch>
      </label>
    `;
    const field = (key: string, value: string, placeholder: string, change: (v: string) => void) => html`
      <md-outlined-text-field
        label=${t(key)}
        .value=${live(value)}
        placeholder=${placeholder}
        @input=${(e: Event) => {
            change((e.target as HTMLInputElement).value);
            update();
          }}
      ></md-outlined-text-field>
    `;
    const { width, height } = this.dimensions();
    return html`
      <div class="viewer-art viewer-export">
        <div class="stack">
          ${field("filename", this.filename, this.host.selected, (v) => (this.filename = v))}
          ${historySelect(
            t("format"),
            this.format,
            [...images, ...videos].map((value) => ({ value, label: value.toUpperCase() })),
            (v) => {
              this.format = v as Format;
              this.size = ["gif", "apng"].includes(v) ? 600 : 1920;
              update();
            },
          )}
          ${historySelect(
            t("resolution"),
            String(this.size),
            [400, 600, 800, 1280, 1920, 3840].map((n) => ({ value: String(n), label: n + " px" })),
            (v) => {
              this.size = Number(v);
              update();
            },
          )}
          <output>${width} × ${height}</output>
          ${
            anim
              ? html`
                  ${historySelect(
                    t("fps"),
                    String(this.fps),
                    [10, 20, 24, 25, 30, 60].map((n) => ({ value: String(n), label: n + " fps" })),
                    (v) => {
                      this.fps = Number(v);
                      update();
                    },
                  )}
                  <md-outlined-text-field
                    label=${t("duration")}
                    type="number"
                    min="0.04"
                    max="600"
                    step="any"
                    .value=${String(this.length)}
                    @change=${(e: Event) => {
                        this.duration = Math.min(
                          600,
                          Math.max(0.04, Number((e.target as HTMLInputElement).value) || 0),
                        );
                        update();
                      }}
                  ></md-outlined-text-field>
                `
              : nothing
          }
          ${!["mp4", "jpeg"].includes(this.format) ? toggle("transparent", this.transparent, (v) => (this.transparent = v)) : nothing}
          ${
            this.task
              ? html`
                  <md-linear-progress aria-label=${t("export")} .value=${this.progress / 100}></md-linear-progress>
                  <button class="button button--text" @click=${() => this.task?.abort()}>${t("cancel")}</button>
                `
              : html`
                  <button class="button button--filled" @click=${() => void this.capture(this.format)}>
                    ${t(anim ? "exportAnimation" : "exportFrame")}
                  </button>
                `
          }
          <details>
            <summary>${t("script")}</summary>
            <div class="stack">
              ${field("modelPath", this.modelPath, this.defaultModelPath, (v) => (this.modelPath = v))}
              ${field("actor", this.actor, this.host.selected, (v) => (this.actor = v))}
              ${historySelect(
                t("position"),
                this.position,
                ["left", "center", "right"].map((value) => ({ value, label: t(value) })),
                (v) => {
                  this.position = v;
                  update();
                },
              )}
              ${toggle("motion", this.includeMotion, (v) => (this.includeMotion = v))}${toggle("expressionPath", this.includeExpression, (v) => (this.includeExpression = v))}
              ${toggle("position", this.includeTransform, (v) => (this.includeTransform = v))}${toggle("wait", this.wait, (v) => (this.wait = v))}
              <md-outlined-text-field
                type="textarea"
                label=${t("script")}
                readonly
                rows="4"
                .value=${this.script()}
              ></md-outlined-text-field>
              <button
                class="button button--text"
                @click=${() =>
                  void navigator.clipboard.writeText(this.script()).then(
                    () => snackbar(t("scriptCopied")),
                    () => snackbar(t("scriptError"), { error: true }),
                  )}
              >
                ${t("copyScript")}
              </button>
              <button
                class="button button--tonal"
                @click=${() => void downloadBlob(new Blob([this.script()], { type: "text/plain" }), this.name + ".txt")}
              >
                ${t("downloadScript")}
              </button>
            </div>
          </details>
        </div>
      </div>
    `;
  }
}
