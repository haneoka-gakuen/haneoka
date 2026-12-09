// L3 — GEB
// Input: the Live2D workspace host, its viewer, model detail, parameters and parts.
// Output: Model, Pose and Animation workspace state with transport, pose editing, keyframe editing, custom library, imports and exports.
// Pos: [Map](../L2-2.md); controller behind the Live2D entity studio.
// Effects/Dependencies: drives the viewer (pause, freeze with physics, overrides, motions, in-memory clips), fetches motion3 and exp3, persists library, drafts and pads in localStorage; media export belongs to output.ts.
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { downloadBlob } from "../../lib/canvas-capture";
import { snackbar } from "../../lib/snackbar";
import { fetchJson, uiText } from "../shared/catalog";
import {
  blankClip,
  clamp,
  cloneClip,
  deleteKeys,
  evaluateClip,
  evaluateCurve,
  flatCurve,
  isMoving,
  moveKey,
  parseMotion3,
  poseClip,
  resizeClip,
  setInterpolation,
  snapTime,
  toExpression3,
  toMotion3,
  upsertKey,
  type Clip,
  type Curve,
  type Interpolation,
  type Range,
} from "./clip";
import type { GraphSelection } from "./curve-graph";
import {
  History,
  newId,
  parseImport,
  readDraft,
  readLibrary,
  readPads,
  writeDraft,
  writeLibrary,
  writePads,
  type CustomPad,
  type LibraryItem,
  type PoseData,
} from "./library";
import { clipLabel, mirrorValues, parameterGroup, parseClipName, type ParameterGroup } from "./parameters";
import type { Parameter, Part, Viewer } from "./viewer";

type Value = Record<string, unknown>;
export type StudioMode = "model" | "pose" | "animation";
export type Facing = "L" | "C" | "R";
export type StudioDialog =
  | { kind: "save"; name: string; attempted: boolean }
  | { kind: "rename"; id: string; name: string; attempted: boolean }
  | { kind: "pickFrame"; motion: string; time: number; clip: Clip }
  | { kind: "pad"; x: string; y: string }
  | { kind: "discard"; run: () => void };

export interface StudioHost extends ReactiveControllerHost, HTMLElement {
  readonly locale: string;
  readonly selected: string;
  readonly detail: Value | null;
  readonly modelPhase: string;
  readonly paused: boolean;
  readonly studio: Live2DStudio;
  backgroundTransparent: boolean;
  backgroundColor: string;
  refreshStudioBackground(): void;
  stageCanvas(): HTMLCanvasElement | null;
  readonly parameters: Parameter[];
  readonly parts: Part[];
  currentViewer(): Viewer | undefined;
  setStudioPaused(paused: boolean): void;
  setStudioParts(values: Readonly<Record<string, number>>): void;
  setStudioPart(id: string, opacity: number): void;
  initialPartOpacity(id: string): number;
}

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;
const FACE_GROUPS = new Set<ParameterGroup>(["eyes", "brows", "mouth", "face"]);
const UI_INTERVAL = 66;

export class Live2DStudio implements ReactiveController {
  mode: StudioMode = "model";
  leftTab: "parts" | "display" = "display";
  rightTab: "motions" | "expressions" | "custom" | "art" = "motions";
  facing: Facing = "C";
  expression = "";
  speed = 1;
  loop = false;
  motion = "";
  position = 0;

  group: ParameterGroup = "head";
  query = "";
  pose: PoseData | null = null;
  poseBase: PoseData | null = null;
  poseName = "";
  poseSource = "";
  readonly poseHistory = new History<PoseData>();

  clip: Clip | null = null;
  clipBase: Clip | null = null;
  clipName = "";
  clipSource = "";
  clipDirty = false;
  readonly clipHistory = new History<Clip>();
  playhead = 0;
  animating = false;
  visible = new Set<string>();
  selection: GraphSelection | null = null;
  snap = true;
  graphExpanded = false;
  multiSelect = false;
  scaleKeys = true;

  library: LibraryItem[] = [];
  pads: CustomPad[] = [];
  dialog: StudioDialog | null = null;

  private clips = new Map<string, Promise<{ clip: Clip; raw: unknown }>>();
  private editStart: unknown = null;
  private frame = 0;
  private lastTick = 0;
  private lastUi = 0;
  private model = "";

  constructor(private readonly host: StudioHost) {
    host.addController(this);
  }

  hostConnected() {
    document.addEventListener("keydown", this.keydown);
  }
  hostDisconnected() {
    document.removeEventListener("keydown", this.keydown);
    this.stopAnimation();
  }

  private t(key: string) {
    return uiText(this.host.locale, `media.models.studio.${key}`);
  }
  private get viewer() {
    return this.host.currentViewer();
  }
  private update() {
    this.host.requestUpdate();
  }

  /** New model: drop every edit tied to the previous parameter set. */
  reset(model: string) {
    if (model === this.model) return;
    this.model = model;
    this.stopAnimation();
    this.clips.clear();
    this.pose = this.poseBase = null;
    this.clip = this.clipBase = null;
    this.clipDirty = false;
    this.poseHistory.clear();
    this.clipHistory.clear();
    this.selection = null;
    this.visible = new Set();
    this.motion = "";
    this.expression = "";
    this.position = 0;
    this.library = readLibrary(model);
    this.pads = readPads(model);
    const mode = new URLSearchParams(location.search).get("mode");
    this.mode = mode === "pose" || mode === "animation" ? mode : "model";
  }

  /** Re-apply the workspace's viewer state after load or context restore. */
  restore(viewer: Viewer) {
    viewer.setPlaybackSpeed(this.speed);
    if (this.mode === "model") {
      viewer.setPoseFrozen(false);
      viewer.setLoopMotion(this.loop && this.motion ? this.motion : null);
      return;
    }
    viewer.setPoseFrozen(true, { physics: true });
    if (this.mode === "pose") {
      if (!this.pose) this.enterPose();
      else this.applyPose();
    } else if (!this.clip) void this.enterAnimation();
    else this.applyFrame();
  }

  // ---------------------------------------------------------------- shared data

  get motions(): Value[] {
    return Array.isArray(this.host.detail?.motions) ? (this.host.detail.motions as Value[]) : [];
  }
  get expressions(): Value[] {
    return Array.isArray(this.host.detail?.expressions) ? (this.host.detail.expressions as Value[]) : [];
  }
  get ranges(): Map<string, Range> {
    return new Map(this.host.parameters.map((parameter) => [parameter.id, parameter]));
  }
  get hasFacing() {
    return this.motions.some((motion) => /_[LR]$/.test(String(motion.name)));
  }
  /** One row per motion base; the facing picks the variant. */
  get motionRows(): { base: string; name: string; label: string }[] {
    const bases = new Map<string, Map<string, string>>();
    for (const motion of this.motions) {
      const name = String(motion.name || "");
      const parsed = parseClipName(name);
      if (!bases.has(parsed.base)) bases.set(parsed.base, new Map());
      bases.get(parsed.base)!.set(parsed.facing || "C", name);
    }
    const words = new Map<string, number>();
    for (const base of bases.keys()) {
      const word = parseClipName(base).word;
      words.set(word, (words.get(word) || 0) + 1);
    }
    return [...bases].map(([base, variants]) => ({
      base,
      name: variants.get(this.facing) ?? variants.get("C") ?? [...variants.values()][0],
      label: clipLabel(base, this.host.locale, (words.get(parseClipName(base).word) || 0) > 1),
    }));
  }
  expressionLabel(name: string) {
    const word = parseClipName(name).word;
    return clipLabel(
      name,
      this.host.locale,
      this.expressions.filter((item) => parseClipName(String(item.name)).word === word).length > 1,
    );
  }
  motionLabel(name: string) {
    const base = parseClipName(name).base;
    const row = this.motionRows.find((item) => item.base === base);
    const facing = parseClipName(name).facing;
    const side =
      facing && this.hasFacing ? this.t(`facing.${facing === "L" ? "left" : facing === "R" ? "right" : "center"}`) : "";
    return [row?.label ?? base, side]
      .filter(Boolean)
      .join(this.host.locale.startsWith("zh") || this.host.locale === "ja" ? "，" : ", ");
  }

  private loadClip(name: string): Promise<{ clip: Clip; raw: unknown }> {
    let pending = this.clips.get(name);
    if (!pending) {
      const url = String(this.motions.find((motion) => motion.name === name)?.runtime || "");
      pending = fetchJson<unknown>(url).then((raw) => ({ raw, clip: parseMotion3(raw) }));
      pending.catch(() => this.clips.delete(name));
      this.clips.set(name, pending);
    }
    return pending;
  }

  private defaults(): Record<string, number> {
    return Object.fromEntries(this.host.parameters.map((parameter) => [parameter.id, parameter.defaultValue]));
  }
  private currentPose(): PoseData {
    const viewer = this.viewer;
    return {
      parameters: Object.fromEntries(
        (viewer?.parameters() ?? this.host.parameters).map((item) => [item.id, item.value]),
      ),
      parts: Object.fromEntries((viewer?.parts() ?? this.host.parts).map((item) => [item.id, item.opacity])),
    };
  }
  private formatSeconds(value: number) {
    return new Intl.NumberFormat(this.host.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      value,
    );
  }

  // ---------------------------------------------------------------- modes

  setMode(mode: StudioMode) {
    if (mode === this.mode) return;
    const leaving = this.mode;
    if (leaving === "animation") this.stopAnimation();
    this.mode = mode;
    const params = new URLSearchParams(location.search);
    if (mode === "model") params.delete("mode");
    else params.set("mode", mode);
    history.replaceState(history.state, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
    const viewer = this.viewer;
    if (mode === "model") {
      viewer?.setParameterOverrides({});
      viewer?.setPoseFrozen(false);
      this.host.setStudioParts(
        Object.fromEntries(this.host.parts.map((part) => [part.id, this.host.initialPartOpacity(part.id)])),
      );
    } else if (mode === "pose") this.enterPose();
    else void this.enterAnimation();
    this.update();
  }

  // ---------------------------------------------------------------- model transport

  playMotion(name: string) {
    const viewer = this.viewer;
    if (!viewer || !name) return;
    this.motion = name;
    viewer.stopMotions();
    viewer.setLoopMotion(this.loop ? name : null);
    if (this.host.paused) this.host.setStudioPaused(false);
    viewer.playMotion(name);
    this.position = 0;
    this.update();
  }

  /** Play a saved clip in place through the runtime's motion pipeline. */
  playLibraryMotion(item: Extract<LibraryItem, { kind: "motion" }>) {
    const viewer = this.viewer;
    if (!viewer) return;
    const name = `custom:${item.id}`;
    viewer.stopMotions();
    if (this.host.paused) this.host.setStudioPaused(false);
    if (
      !viewer.playMotionData(name, toMotion3(item.clip), {
        loop: this.loop,
        fadeInSeconds: item.clip.fadeIn,
        fadeOutSeconds: item.clip.fadeOut,
      })
    ) {
      snackbar(this.t("errors.motion"), { error: true });
      return;
    }
    viewer.setLoopMotion(this.loop ? name : null);
    this.motion = name;
    this.position = 0;
    this.update();
  }

  private get playback() {
    return this.motion ? (this.viewer?.motionPlayback() ?? null) : null;
  }
  get duration() {
    return this.mode === "animation" ? (this.clip?.duration ?? 0) : (this.playback?.duration ?? 0);
  }
  get fps() {
    return this.mode === "animation" ? (this.clip?.fps ?? 30) : (this.playback?.fps ?? 30);
  }
  get playing() {
    return this.mode === "animation" ? this.animating : !this.host.paused && Boolean(this.playback?.playing);
  }
  get currentTime() {
    return this.mode === "animation" ? this.playhead : this.position;
  }
  get motionTitle() {
    const item = this.motion.startsWith("custom:")
      ? this.library.find((entry) => `custom:${entry.id}` === this.motion)
      : undefined;
    return item ? item.name : this.motion ? this.motionLabel(this.motion) : "";
  }

  /** Called on every rendered viewer frame. */
  tick() {
    if (this.mode !== "model" || !this.motion) return;
    const now = performance.now();
    if (now - this.lastUi < UI_INTERVAL) return;
    this.lastUi = now;
    this.position = this.playback?.position ?? 0;
    this.update();
  }

  togglePlay() {
    if (this.mode === "animation") {
      if (this.animating) this.stopAnimation();
      else this.startAnimation();
      this.update();
      return;
    }
    if (this.mode !== "model") return;
    const playback = this.playback;
    if (!this.motion || !playback) {
      const name = this.motion && !this.motion.startsWith("custom:") ? this.motion : this.motionRows[0]?.name;
      if (name) this.playMotion(name);
      return;
    }
    if (!this.host.paused && !playback.playing) {
      this.seek(0);
      return;
    }
    this.host.setStudioPaused(!this.host.paused);
    this.update();
  }

  seek(time: number) {
    if (this.mode === "animation") {
      this.playhead = clamp(time, 0, this.clip?.duration ?? 0);
      this.applyFrame();
      this.update();
      return;
    }
    const viewer = this.viewer;
    if (!viewer || !this.motion) return;
    const position = clamp(time, 0, this.duration || time);
    viewer.seekMotion(position);
    this.position = position;
    this.update();
  }

  step(direction: -1 | 1) {
    if (this.mode === "animation") {
      this.stopAnimation();
      this.seek(snapTime(this.playhead, this.fps) + direction / this.fps);
      return;
    }
    if (!this.motion) return;
    if (!this.host.paused) this.host.setStudioPaused(true);
    this.seek(snapTime(this.playback?.position ?? this.position, this.fps) + direction / this.fps);
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.viewer?.setPlaybackSpeed(speed);
    this.update();
  }

  toggleLoop() {
    if (this.mode === "animation" && this.clip) {
      this.commitClip({ ...this.clip, loop: !this.clip.loop });
      return;
    }
    this.loop = !this.loop;
    this.viewer?.setLoopMotion(this.loop && this.motion ? this.motion : null);
    this.update();
  }

  get looping() {
    return this.mode === "animation" ? Boolean(this.clip?.loop) : this.loop;
  }

  stopMotion() {
    this.viewer?.stopMotions();
    this.motion = "";
    this.position = 0;
    this.update();
  }

  playExpression(name: string) {
    this.expression = name;
    if (this.mode === "model") {
      this.viewer?.playExpression(name);
      this.update();
      return;
    }
    void this.applyExpression(name);
  }

  /** Blend an exp3 into the pose, or key it at the playhead. */
  private async applyExpression(name: string) {
    const url = String(this.expressions.find((item) => item.name === name)?.runtime || "");
    try {
      const data = await fetchJson<{ Parameters?: { Id: string; Value: number; Blend?: string }[] }>(url);
      const ranges = this.ranges;
      const base = this.mode === "pose" ? (this.pose?.parameters ?? {}) : this.frameValues().parameters;
      const values: Record<string, number> = {};
      for (const entry of data.Parameters ?? []) {
        const range = ranges.get(entry.Id);
        if (!range) continue;
        const current = base[entry.Id] ?? range.defaultValue;
        const next =
          entry.Blend === "Multiply"
            ? current * entry.Value
            : entry.Blend === "Overwrite"
              ? entry.Value
              : range.defaultValue + entry.Value;
        values[entry.Id] = clamp(next, range.minimum, range.maximum);
      }
      if (this.mode === "pose" && this.pose) {
        this.poseHistory.record(this.pose);
        this.pose = { ...this.pose, parameters: { ...this.pose.parameters, ...values } };
        this.applyPose();
      } else if (this.mode === "animation" && this.clip) {
        const before = this.clip;
        let clip = this.clip;
        for (const [id, value] of Object.entries(values)) clip = this.keyed(clip, id, value).clip;
        this.clipHistory.record(before);
        this.commitClip(clip, false);
      }
      this.update();
    } catch {
      snackbar(this.t("errors.expression"), { error: true });
    }
  }

  // ---------------------------------------------------------------- pose

  private enterPose() {
    this.viewer?.setPoseFrozen(true, { physics: true });
    if (!this.pose) {
      this.pose = this.currentPose();
      this.poseBase = structuredClone(this.pose);
      this.poseName = "";
      this.poseSource = this.motion
        ? `${this.motionTitle}，${this.formatSeconds(this.position)}s`
        : this.t("currentFrame");
      this.poseHistory.clear();
    }
    this.applyPose();
  }

  applyPose() {
    if (!this.pose) return;
    this.viewer?.setParameterOverrides(this.pose.parameters);
    this.host.setStudioParts(this.pose.parts);
  }

  get poseChanged() {
    if (!this.pose || !this.poseBase) return [];
    return Object.keys(this.pose.parameters).filter(
      (id) => Math.abs(this.pose!.parameters[id] - (this.poseBase!.parameters[id] ?? this.pose!.parameters[id])) > 1e-4,
    );
  }

  /** Values shown by the parameter panel in the active workspace. */
  valueOf(parameter: Parameter): number {
    if (this.mode === "pose") return this.pose?.parameters[parameter.id] ?? parameter.value;
    if (this.mode === "animation") return this.frameValues().parameters[parameter.id] ?? parameter.defaultValue;
    return parameter.value;
  }

  /** `commit` ends a drag; the first input of a drag records the undo state. */
  setParameter(id: string, value: number, commit: boolean) {
    if (this.mode === "pose" && this.pose) {
      if (this.editStart === null) this.editStart = structuredClone(this.pose);
      this.pose = { ...this.pose, parameters: { ...this.pose.parameters, [id]: value } };
      this.applyPose();
      if (commit) {
        this.poseHistory.record(this.editStart as PoseData);
        this.editStart = null;
      }
    } else if (this.mode === "animation" && this.clip) {
      if (this.editStart === null) this.editStart = cloneClip(this.clip);
      const { clip, index } = this.keyed(this.clip, id, value);
      this.clip = clip;
      this.selection = { id, indices: [index] };
      this.visible = new Set(this.visible).add(id);
      this.applyFrame();
      if (commit) {
        this.clipHistory.record(this.editStart as Clip);
        this.editStart = null;
        this.commitClip(this.clip, false);
      }
    }
    this.update();
  }

  setPad(x: string, xValue: number, y: string, yValue: number, commit: boolean) {
    if (this.mode === "pose" && this.pose) {
      if (this.editStart === null) this.editStart = structuredClone(this.pose);
      this.pose = { ...this.pose, parameters: { ...this.pose.parameters, [x]: xValue, [y]: yValue } };
      this.applyPose();
      if (commit) {
        this.poseHistory.record(this.editStart as PoseData);
        this.editStart = null;
      }
    } else if (this.mode === "animation" && this.clip) {
      if (this.editStart === null) this.editStart = cloneClip(this.clip);
      this.clip = this.keyed(this.keyed(this.clip, x, xValue).clip, y, yValue).clip;
      this.visible = new Set(this.visible).add(x).add(y);
      this.applyFrame();
      if (commit) {
        this.clipHistory.record(this.editStart as Clip);
        this.editStart = null;
        this.commitClip(this.clip, false);
      }
    }
    this.update();
  }

  resetParameters(ids: readonly string[], target: "source" | "default") {
    const ranges = this.ranges;
    const value = (id: string) =>
      target === "default"
        ? (ranges.get(id)?.defaultValue ?? 0)
        : this.mode === "pose"
          ? (this.poseBase?.parameters[id] ?? 0)
          : this.clipBase
            ? (evaluateClip(this.clipBase, this.playhead).parameters[id] ?? ranges.get(id)?.defaultValue ?? 0)
            : (ranges.get(id)?.defaultValue ?? 0);
    if (this.mode === "pose" && this.pose) {
      this.poseHistory.record(this.pose);
      const parameters = { ...this.pose.parameters };
      for (const id of ids) parameters[id] = value(id);
      this.pose = { ...this.pose, parameters };
      this.applyPose();
    } else if (this.mode === "animation" && this.clip) {
      const base = this.clipBase;
      let clip = this.clip;
      for (const id of ids) {
        const original = base?.curves.find((curve) => curve.id === id);
        const index = clip.curves.findIndex((curve) => curve.id === id);
        if (index < 0) continue;
        const curves = [...clip.curves];
        if (target === "source" && original) curves[index] = structuredClone(original);
        else if (target === "source") curves.splice(index, 1);
        else curves[index] = flatCurve(id, value(id), clip.duration);
        clip = { ...clip, curves };
      }
      this.clipHistory.record(this.clip);
      this.commitClip(clip, false);
    }
    this.update();
  }

  defaultPose() {
    if (this.mode !== "pose" || !this.pose) return;
    this.poseHistory.record(this.pose);
    this.pose = {
      parameters: this.defaults(),
      parts: Object.fromEntries(this.host.parts.map((part) => [part.id, this.host.initialPartOpacity(part.id)])),
    };
    this.applyPose();
    this.update();
  }

  mirrorPose() {
    if (this.mode !== "pose" || !this.pose) return;
    this.poseHistory.record(this.pose);
    this.pose = {
      ...this.pose,
      parameters: { ...this.pose.parameters, ...mirrorValues(this.pose.parameters, this.ranges) },
    };
    this.applyPose();
    this.update();
  }

  revert() {
    if (this.mode === "pose" && this.pose && this.poseBase) {
      this.poseHistory.record(this.pose);
      this.pose = structuredClone(this.poseBase);
      this.applyPose();
    } else if (this.mode === "animation" && this.clip && this.clipBase) {
      this.clipHistory.record(this.clip);
      this.commitClip(cloneClip(this.clipBase), false);
      this.clipDirty = false;
      writeDraft(this.model, null);
    }
    this.update();
  }

  undo() {
    if (this.mode === "pose" && this.pose) {
      const previous = this.poseHistory.undo(this.pose);
      if (previous) {
        this.pose = previous;
        this.applyPose();
      }
    } else if (this.mode === "animation" && this.clip) {
      const previous = this.clipHistory.undo(this.clip);
      if (previous) this.commitClip(previous, false);
    }
    this.update();
  }
  redo() {
    if (this.mode === "pose" && this.pose) {
      const next = this.poseHistory.redo(this.pose);
      if (next) {
        this.pose = next;
        this.applyPose();
      }
    } else if (this.mode === "animation" && this.clip) {
      const next = this.clipHistory.redo(this.clip);
      if (next) this.commitClip(next, false);
    }
    this.update();
  }
  get canUndo() {
    return this.mode === "pose" ? this.poseHistory.canUndo : this.clipHistory.canUndo;
  }
  get canRedo() {
    return this.mode === "pose" ? this.poseHistory.canRedo : this.clipHistory.canRedo;
  }

  openPickFrame(motion: string) {
    void this.loadClip(motion).then(
      ({ clip }) => {
        this.dialog = { kind: "pickFrame", motion, time: 0, clip };
        this.previewFrame(clip, 0);
        this.update();
      },
      () => snackbar(this.t("errors.motion"), { error: true }),
    );
  }

  previewFrame(clip: Clip, time: number) {
    const values = { ...(this.pose?.parameters ?? this.defaults()), ...evaluateClip(clip, time).parameters };
    this.viewer?.setParameterOverrides(values);
  }

  pickFrame() {
    const dialog = this.dialog;
    if (dialog?.kind !== "pickFrame") return;
    const frame = evaluateClip(dialog.clip, dialog.time);
    const pose: PoseData = {
      parameters: { ...this.defaults(), ...frame.parameters },
      parts: { ...(this.pose?.parts ?? this.currentPose().parts), ...frame.parts },
    };
    if (this.pose) this.poseHistory.record(this.pose);
    this.pose = pose;
    this.poseBase = structuredClone(pose);
    this.poseSource = `${this.motionLabel(dialog.motion)}，${this.formatSeconds(dialog.time)}s`;
    this.dialog = null;
    this.applyPose();
    this.update();
  }

  closeDialog() {
    if (this.dialog?.kind === "pickFrame") this.applyPose();
    this.dialog = null;
    this.update();
  }

  // ---------------------------------------------------------------- animation

  private async enterAnimation() {
    this.viewer?.setPoseFrozen(true, { physics: true });
    if (this.clip) {
      this.applyFrame();
      return;
    }
    const draft = readDraft(this.model);
    if (draft) {
      this.useClip(draft.clip, draft.name, draft.source ?? "", null);
      this.clipDirty = true;
      snackbar(this.t("draftRestored"));
      return;
    }
    if (this.motion && !this.motion.startsWith("custom:")) await this.openMotion(this.motion);
    else this.newClip();
  }

  private useClip(clip: Clip, name: string, source: string, base: Clip | null) {
    this.clip = clip;
    this.clipBase = base ? cloneClip(base) : null;
    this.clipName = name;
    this.clipSource = source;
    this.clipDirty = false;
    this.clipHistory.clear();
    this.playhead = 0;
    this.selection = null;
    this.visible = new Set(
      clip.curves
        .filter(isMoving)
        .slice(0, 6)
        .map((curve) => curve.id),
    );
    this.applyFrame();
    this.update();
  }

  /** Ask before an action replaces unsaved animation edits. */
  guard(run: () => void) {
    if (this.mode === "animation" && this.clipDirty) {
      this.dialog = { kind: "discard", run };
      this.update();
    } else run();
  }

  async openMotion(name: string) {
    try {
      const { clip } = await this.loadClip(name);
      this.stopAnimation();
      writeDraft(this.model, null);
      this.useClip(
        cloneClip(clip),
        `${parseClipName(name).base.replace(/^mtn_/, "")}${parseClipName(name).facing ? `_${parseClipName(name).facing}` : ""}_edit`,
        this.motionLabel(name),
        clip,
      );
    } catch {
      snackbar(this.t("errors.motion"), { error: true });
    }
  }

  newClip() {
    this.stopAnimation();
    writeDraft(this.model, null);
    this.useClip(blankClip(this.ranges), this.t("untitledMotion"), "", null);
    this.visible = new Set();
  }

  openLibraryMotion(item: Extract<LibraryItem, { kind: "motion" }>) {
    this.setMode("animation");
    this.stopAnimation();
    writeDraft(this.model, null);
    this.useClip(cloneClip(item.clip), item.name, item.source ?? "", item.clip);
    this.startAnimation();
  }

  openLibraryPose(item: Extract<LibraryItem, { kind: "pose" }>) {
    this.setMode("pose");
    if (this.pose) this.poseHistory.record(this.pose);
    const current = this.pose ?? this.currentPose();
    this.pose = {
      parameters: { ...current.parameters, ...item.pose.parameters },
      parts: { ...current.parts, ...item.pose.parts },
    };
    this.poseBase = structuredClone(this.pose);
    this.poseName = item.name;
    this.poseSource = item.name;
    this.applyPose();
    this.update();
  }

  private frameValues() {
    const frame = this.clip ? evaluateClip(this.clip, this.playhead) : { parameters: {}, parts: {} };
    return { parameters: { ...this.defaults(), ...frame.parameters }, parts: frame.parts };
  }

  applyFrame() {
    if (this.mode !== "animation" || !this.clip) return;
    const frame = this.frameValues();
    this.viewer?.setParameterOverrides(frame.parameters);
    this.host.setStudioParts(frame.parts);
  }

  private startAnimation() {
    if (!this.clip || this.animating) return;
    if (this.playhead >= this.clip.duration - 1e-4) this.playhead = 0;
    this.animating = true;
    this.lastTick = performance.now();
    const run = (now: number) => {
      if (!this.animating || !this.clip) return;
      const delta = ((now - this.lastTick) / 1000) * this.speed;
      this.lastTick = now;
      let next = this.playhead + delta;
      if (next >= this.clip.duration) {
        if (this.clip.loop) next %= this.clip.duration;
        else {
          next = this.clip.duration;
          this.animating = false;
        }
      }
      this.playhead = next;
      this.applyFrame();
      if (now - this.lastUi >= UI_INTERVAL || !this.animating) {
        this.lastUi = now;
        this.update();
      }
      if (this.animating) this.frame = requestAnimationFrame(run);
    };
    this.frame = requestAnimationFrame(run);
  }

  private stopAnimation() {
    this.animating = false;
    cancelAnimationFrame(this.frame);
  }

  /** Insert or update the key at the snapped playhead, creating the curve when needed. */
  private keyed(clip: Clip, id: string, value: number): { clip: Clip; index: number } {
    const range = this.ranges.get(id);
    const t = clamp(this.snap ? snapTime(this.playhead, clip.fps) : this.playhead, 0, clip.duration);
    const curves = [...clip.curves];
    let index = curves.findIndex((curve) => curve.id === id);
    if (index < 0) {
      curves.push(flatCurve(id, evaluateClip(clip, t).parameters[id] ?? range?.defaultValue ?? value, clip.duration));
      index = curves.length - 1;
    }
    const result = upsertKey(curves[index], t, value);
    curves[index] = result.curve;
    return { clip: { ...clip, curves }, index: result.index };
  }

  /** Replace the clip; `record` keeps an undo step for single-shot edits. */
  commitClip(clip: Clip, record = true) {
    if (record && this.clip) this.clipHistory.record(this.clip);
    this.clip = clip;
    this.clipDirty = true;
    this.playhead = Math.min(this.playhead, clip.duration);
    if (this.selection) {
      const curve = clip.curves.find((item) => item.id === this.selection!.id);
      this.selection = curve
        ? { id: curve.id, indices: this.selection.indices.filter((index) => index < curve.keys.length) }
        : null;
    }
    writeDraft(this.model, { clip, name: this.clipName, source: this.clipSource });
    this.applyFrame();
    this.update();
  }

  graphEditStart() {
    if (this.clip) this.editStart = cloneClip(this.clip);
  }
  graphEdit(curve: Curve) {
    if (!this.clip) return;
    this.clip = { ...this.clip, curves: this.clip.curves.map((item) => (item.id === curve.id ? curve : item)) };
    this.applyFrame();
    this.update();
  }
  graphEditEnd() {
    if (this.editStart && this.clip) {
      this.clipHistory.record(this.editStart as Clip);
      this.commitClip(this.clip, false);
    }
    this.editStart = null;
  }
  select(selection: GraphSelection | null) {
    this.selection = selection;
    if (selection) this.visible = new Set(this.visible).add(selection.id);
    this.update();
  }

  get selectedCurve() {
    return this.selection ? (this.clip?.curves.find((curve) => curve.id === this.selection!.id) ?? null) : null;
  }

  addKey() {
    const curve = this.selectedCurve;
    if (!this.clip || !curve) return;
    const t = this.snap ? snapTime(this.playhead, this.clip.fps) : this.playhead;
    const result = upsertKey(curve, t, evaluateCurve(curve, t));
    this.commitClip({
      ...this.clip,
      curves: this.clip.curves.map((item) => (item.id === curve.id ? result.curve : item)),
    });
    this.selection = { id: curve.id, indices: [result.index] };
    this.update();
  }

  deleteSelectedKeys() {
    const curve = this.selectedCurve;
    if (!this.clip || !curve || !this.selection?.indices.length) return;
    const next = deleteKeys(curve, new Set(this.selection.indices));
    this.selection = { id: curve.id, indices: [] };
    this.commitClip({ ...this.clip, curves: this.clip.curves.map((item) => (item.id === curve.id ? next : item)) });
  }

  setKeyInterpolation(interpolation: Interpolation) {
    const curve = this.selectedCurve;
    if (!this.clip || !curve || !this.selection) return;
    const next = setInterpolation(curve, new Set(this.selection.indices), interpolation);
    this.commitClip({ ...this.clip, curves: this.clip.curves.map((item) => (item.id === curve.id ? next : item)) });
  }

  setKey(index: number, t: number, v: number) {
    const curve = this.selectedCurve;
    if (!this.clip || !curve) return;
    const time = this.snap ? snapTime(t, this.clip.fps) : t;
    const next = moveKey(curve, index, time, v, this.clip.duration, this.clip.fps);
    this.commitClip({ ...this.clip, curves: this.clip.curves.map((item) => (item.id === curve.id ? next : item)) });
  }

  setDuration(seconds: number) {
    if (!this.clip) return;
    const duration = clamp(snapTime(seconds, this.clip.fps), 1 / this.clip.fps, 600);
    this.commitClip(resizeClip(this.clip, duration, this.scaleKeys));
  }

  setClipProperty(property: "fadeIn" | "fadeOut", value: number) {
    if (this.clip) this.commitClip({ ...this.clip, [property]: clamp(value, 0, 10) });
  }

  toggleVisible(id: string) {
    const visible = new Set(this.visible);
    if (visible.has(id)) visible.delete(id);
    else visible.add(id);
    this.visible = visible;
    if (this.selection?.id === id && !visible.has(id)) this.selection = null;
    this.update();
  }

  get movingCount() {
    return this.clip?.curves.filter((curve) => curve.target === "Parameter" && isMoving(curve)).length ?? 0;
  }

  // ---------------------------------------------------------------- library and files

  openSave() {
    const name = this.mode === "pose" ? this.poseName : this.clipName;
    this.dialog = { kind: "save", name, attempted: false };
    this.update();
  }

  saveItem(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      this.dialog = { kind: "save", name, attempted: true };
      this.update();
      return;
    }
    const item: LibraryItem | null =
      this.mode === "pose" && this.pose
        ? { id: newId(), kind: "pose", name: trimmed, pose: structuredClone(this.pose) }
        : this.mode === "animation" && this.clip
          ? { id: newId(), kind: "motion", name: trimmed, clip: cloneClip(this.clip), source: this.clipSource }
          : null;
    if (!item) return;
    this.library = [
      ...this.library.filter((existing) => !(existing.kind === item.kind && existing.name === trimmed)),
      item,
    ];
    writeLibrary(this.model, this.library);
    if (item.kind === "pose") {
      this.poseName = trimmed;
      this.poseBase = structuredClone(item.pose);
    } else {
      this.clipName = trimmed;
      this.clipDirty = false;
      this.clipBase = cloneClip(item.clip);
      writeDraft(this.model, null);
    }
    this.dialog = null;
    this.rightTab = "custom";
    snackbar(this.t("saved").replace("{name}", trimmed));
    this.update();
  }

  renameItem(id: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      this.dialog = { kind: "rename", id, name, attempted: true };
      this.update();
      return;
    }
    this.library = this.library.map((item) => (item.id === id ? { ...item, name: trimmed } : item));
    writeLibrary(this.model, this.library);
    this.dialog = null;
    this.update();
  }

  deleteItem(id: string) {
    const removed = this.library.find((item) => item.id === id);
    if (!removed) return;
    this.library = this.library.filter((item) => item.id !== id);
    writeLibrary(this.model, this.library);
    snackbar(this.t("deleted").replace("{name}", removed.name), {
      action: {
        label: this.t("undo"),
        run: () => {
          this.library = [...this.library, removed];
          writeLibrary(this.model, this.library);
          this.update();
        },
      },
    });
    this.update();
  }

  async importFile(file: File) {
    try {
      const item = parseImport(await file.text(), file.name);
      if (item.kind === "pose") {
        const { parameters, parts } = item.pose;
        if (
          !this.host.parameters.some(({ id }) => Object.hasOwn(parameters, id)) &&
          !this.host.parts.some(({ id }) => Object.hasOwn(parts, id))
        )
          throw new TypeError("No matching model controls");
      }
      this.library = [...this.library, item];
      writeLibrary(this.model, this.library);
      this.rightTab = "custom";
      if (item.kind === "pose") this.openLibraryPose(item);
      else this.openLibraryMotion(item);
    } catch {
      snackbar(this.t("errors.import"), { error: true });
    }
  }

  private download(data: unknown, name: string) {
    void downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), name);
  }
  private fileName(name: string) {
    return name.trim().replace(/[\\/:*?"<>|]+/g, "_") || this.model || "live2d";
  }

  exportPose(format: "pose" | "motion" | "expression", item?: Extract<LibraryItem, { kind: "pose" }>) {
    const pose = item?.pose ?? this.pose ?? this.currentPose();
    const name = this.fileName(item?.name ?? (this.poseName || this.model));
    if (format === "pose")
      this.download(
        { model: this.model, mode: "pose", name, parameters: pose.parameters, parts: pose.parts },
        `${name}.pose.json`,
      );
    else if (format === "motion")
      this.download(toMotion3(poseClip(pose.parameters, pose.parts)), `mtn_${name}.motion3.json`);
    else {
      const ranges = this.ranges;
      const face = Object.fromEntries(
        Object.entries(pose.parameters).filter(
          ([id, value]) =>
            FACE_GROUPS.has(parameterGroup(id)) && Math.abs(value - (ranges.get(id)?.defaultValue ?? value)) > 1e-4,
        ),
      );
      this.download(toExpression3(face), `exp_${name}.exp3.json`);
    }
  }

  exportClip(item?: Extract<LibraryItem, { kind: "motion" }>) {
    const clip = item?.clip ?? this.clip;
    if (!clip) return;
    this.download(toMotion3(clip), `mtn_${this.fileName(item?.name ?? this.clipName)}.motion3.json`);
  }

  async exportCurrentMotion() {
    if (!this.motion) return;
    try {
      this.download((await this.loadClip(this.motion)).raw, `${this.motion}.motion3.json`);
    } catch {
      snackbar(this.t("errors.motion"), { error: true });
    }
  }

  addPad(x: string, y: string) {
    if (!x || !y || x === y) return;
    this.pads = [...this.pads, { key: newId(), x, y }];
    writePads(this.model, this.pads);
    this.dialog = null;
    this.update();
  }
  removePad(key: string) {
    this.pads = this.pads.filter((pad) => pad.key !== key);
    writePads(this.model, this.pads);
    this.update();
  }

  // ---------------------------------------------------------------- keyboard

  private keydown = (event: KeyboardEvent) => {
    if (this.mode === "model" || this.dialog || this.host.modelPhase !== "ready") return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, md-outlined-text-field, md-outlined-select, [contenteditable]"))
      return;
    if (!this.host.isConnected) return;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (modifier && key === "z") this[event.shiftKey ? "redo" : "undo"]();
    else if (modifier && key === "y") this.redo();
    else if (modifier) return;
    else if (this.mode === "animation" && key === "k") this.addKey();
    else if (this.mode === "animation" && (key === "delete" || key === "backspace")) this.deleteSelectedKeys();
    else if (this.mode === "animation" && key === " ") this.togglePlay();
    else if (this.mode === "animation" && key === "arrowleft") this.step(-1);
    else if (this.mode === "animation" && key === "arrowright") this.step(1);
    else return;
    event.preventDefault();
  };
}
