// L3 — GEB
// Input: motion3.json objects, edited keyframes and pose snapshots.
// Output: editable clip model, curve evaluation, keyframe edits and motion3/exp3 serialization.
// Pos: [Map](../L2-2.md); Live2D studio data model shared by the Pose and Animation workspaces.
// Effects/Dependencies: pure functions; callers own history and persistence.

/** Segment interpolation into a key: linear, smooth (bezier), stepped, inverse stepped. */
export type Interpolation = "L" | "B" | "S" | "I";
export type Point = readonly [number, number];
export interface Key {
  t: number;
  v: number;
  /** Interpolation of the segment that ends at this key; ignored on the first key. */
  i: Interpolation;
  c1?: Point;
  c2?: Point;
}
export interface Curve {
  target: "Model" | "Parameter" | "PartOpacity";
  id: string;
  keys: Key[];
}
export interface Clip {
  duration: number;
  fps: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  curves: Curve[];
}
export interface Range {
  minimum: number;
  maximum: number;
  defaultValue: number;
}

const EPSILON = 1e-6;
export const DEFAULT_FPS = 30;
export const NEW_CLIP_SECONDS = 3;

export const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
export const snapTime = (t: number, fps: number) => Math.round(t * fps) / fps;
export const cloneClip = (clip: Clip): Clip => structuredClone(clip);

export function blankClip(ranges: ReadonlyMap<string, Range>): Clip {
  return {
    duration: NEW_CLIP_SECONDS,
    fps: DEFAULT_FPS,
    loop: false,
    fadeIn: 0.5,
    fadeOut: 0.5,
    curves: [...ranges].map(([id, range]) => flatCurve(id, range.defaultValue, NEW_CLIP_SECONDS)),
  };
}

export function flatCurve(id: string, value: number, duration: number): Curve {
  return {
    target: "Parameter",
    id,
    keys: [
      { t: 0, v: value, i: "L" },
      { t: duration, v: value, i: "L" },
    ],
  };
}

/** One-frame clip that holds a pose; used for pose export as motion3. */
export function poseClip(
  parameters: Readonly<Record<string, number>>,
  parts: Readonly<Record<string, number>> = {},
): Clip {
  const curves: Curve[] = Object.entries(parameters).map(([id, value]) => flatCurve(id, value, 1 / DEFAULT_FPS));
  for (const [id, value] of Object.entries(parts))
    curves.push({ ...flatCurve(id, value, 1 / DEFAULT_FPS), target: "PartOpacity" });
  return { duration: 1 / DEFAULT_FPS, fps: DEFAULT_FPS, loop: true, fadeIn: 0.5, fadeOut: 0.5, curves };
}

export function parseMotion3(source: unknown): Clip {
  const value = source as {
    Meta?: { Duration?: number; Fps?: number; Loop?: boolean; FadeInTime?: number; FadeOutTime?: number };
    Curves?: { Target?: string; Id?: string; Segments?: number[] }[];
  };
  if (!value || !Array.isArray(value.Curves) || !value.Meta) throw new TypeError("Not a motion3 file");
  const duration = Number(value.Meta.Duration);
  if (!(duration > 0)) throw new TypeError("Invalid motion duration");
  const curves: Curve[] = [];
  for (const curve of value.Curves) {
    const segments = curve.Segments ?? [];
    if (segments.length < 2 || !curve.Id) continue;
    const keys: Key[] = [{ t: segments[0], v: segments[1], i: "L" }];
    for (let index = 2; index < segments.length;) {
      const type = segments[index];
      if (type === 1) {
        keys.push({
          t: segments[index + 5],
          v: segments[index + 6],
          i: "B",
          c1: [segments[index + 1], segments[index + 2]],
          c2: [segments[index + 3], segments[index + 4]],
        });
        index += 7;
      } else {
        keys.push({ t: segments[index + 1], v: segments[index + 2], i: type === 2 ? "S" : type === 3 ? "I" : "L" });
        index += 3;
      }
    }
    const target = curve.Target === "Model" || curve.Target === "PartOpacity" ? curve.Target : "Parameter";
    curves.push({ target, id: curve.Id, keys });
  }
  return {
    duration,
    fps: Number(value.Meta.Fps) > 0 ? Number(value.Meta.Fps) : DEFAULT_FPS,
    loop: Boolean(value.Meta.Loop),
    fadeIn: Number.isFinite(value.Meta.FadeInTime) ? Number(value.Meta.FadeInTime) : 1,
    fadeOut: Number.isFinite(value.Meta.FadeOutTime) ? Number(value.Meta.FadeOutTime) : 1,
    curves,
  };
}

export function toMotion3(clip: Clip) {
  let segmentCount = 0;
  let pointCount = 0;
  const curves = clip.curves.map((curve) => {
    const [first, ...rest] = curve.keys;
    const segments: number[] = [first.t, first.v];
    pointCount += 1;
    let previous = first;
    for (const key of rest) {
      segmentCount += 1;
      if (key.i === "B") {
        const [c1, c2] = handles(previous, key);
        segments.push(1, c1[0], c1[1], c2[0], c2[1], key.t, key.v);
        pointCount += 3;
      } else {
        segments.push(key.i === "S" ? 2 : key.i === "I" ? 3 : 0, key.t, key.v);
        pointCount += 1;
      }
      previous = key;
    }
    return { Target: curve.target, Id: curve.id, Segments: segments.map(round) };
  });
  return {
    Version: 3,
    Meta: {
      Duration: round(clip.duration),
      Fps: clip.fps,
      FadeInTime: round(clip.fadeIn),
      FadeOutTime: round(clip.fadeOut),
      Loop: clip.loop,
      AreBeziersRestricted: true,
      CurveCount: curves.length,
      TotalSegmentCount: segmentCount,
      TotalPointCount: pointCount,
      UserDataCount: 0,
      TotalUserDataSize: 0,
    },
    Curves: curves,
  };
}

/** exp3 with overwrite blending, so applying it reproduces the pose's face exactly. */
export function toExpression3(parameters: Readonly<Record<string, number>>) {
  return {
    Type: "Live2D Expression",
    FadeInTime: 0.5,
    FadeOutTime: 0.5,
    Parameters: Object.entries(parameters).map(([Id, Value]) => ({ Id, Value: round(Value), Blend: "Overwrite" })),
  };
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;

/** Authored handles, or the ease-in-out handles a smooth segment gets by default. */
export function handles(from: Key, to: Key): [Point, Point] {
  if (to.c1 && to.c2) return [to.c1, to.c2];
  const third = (to.t - from.t) / 3;
  return [
    [from.t + third, from.v],
    [to.t - third, to.v],
  ];
}

function bezier(a: number, b: number, c: number, d: number, s: number) {
  const r = 1 - s;
  return r * r * r * a + 3 * r * r * s * b + 3 * r * s * s * c + s * s * s * d;
}

export function evaluateCurve(curve: Curve, time: number): number {
  const keys = curve.keys;
  if (time <= keys[0].t) return keys[0].v;
  for (let index = 1; index < keys.length; index += 1) {
    const key = keys[index];
    if (time > key.t) continue;
    const previous = keys[index - 1];
    const span = key.t - previous.t;
    const s = span > EPSILON ? (time - previous.t) / span : 1;
    if (key.i === "S") return time < key.t ? previous.v : key.v;
    if (key.i === "I") return time > previous.t ? key.v : previous.v;
    if (key.i === "B") {
      const [c1, c2] = handles(previous, key);
      return bezier(previous.v, c1[1], c2[1], key.v, s);
    }
    return previous.v + (key.v - previous.v) * s;
  }
  return keys[keys.length - 1].v;
}

export function evaluateClip(clip: Clip, time: number) {
  const parameters: Record<string, number> = {};
  const parts: Record<string, number> = {};
  for (const curve of clip.curves) {
    if (curve.target === "Parameter") parameters[curve.id] = evaluateCurve(curve, time);
    else if (curve.target === "PartOpacity") parts[curve.id] = evaluateCurve(curve, time);
  }
  return { parameters, parts };
}

export const isMoving = (curve: Curve) => curve.keys.some((key) => Math.abs(key.v - curve.keys[0].v) > EPSILON);

/** Move one key; handles keep their shape relative to the segment they belong to. */
export function moveKey(curve: Curve, index: number, t: number, v: number, duration: number, fps: number): Curve {
  const keys = curve.keys.map((key) => ({ ...key }));
  const last = keys.length - 1;
  const gap = 1 / fps / 4;
  const time = index === 0 ? 0 : index === last ? duration : clamp(t, keys[index - 1].t + gap, keys[index + 1].t - gap);
  const before = keys[index];
  keys[index] = { ...before, t: time, v };
  if (index > 0) keys[index] = retarget(keys[index - 1], before, keys[index - 1], keys[index]);
  if (index < last) keys[index + 1] = retarget(before, keys[index + 1], keys[index], keys[index + 1]);
  return { ...curve, keys };
}

/** Map a segment's handles from its old endpoints to new endpoints. */
function retarget(oldFrom: Key, oldTo: Key, from: Key, to: Key): Key {
  if (to.i !== "B" || !oldTo.c1 || !oldTo.c2) return { ...to, c1: undefined, c2: undefined };
  const map = ([t, v]: Point): Point => {
    const span = oldTo.t - oldFrom.t;
    const s = span > EPSILON ? (t - oldFrom.t) / span : 0;
    const shift = oldFrom.v + (oldTo.v - oldFrom.v) * s;
    const base = from.v + (to.v - from.v) * s;
    return [from.t + (to.t - from.t) * s, base + (v - shift)];
  };
  return { ...to, c1: map(oldTo.c1), c2: map(oldTo.c2) };
}

export function setHandle(curve: Curve, index: number, which: "c1" | "c2", point: Point): Curve {
  const keys = curve.keys.map((key) => ({ ...key }));
  const key = keys[index];
  const previous = keys[index - 1];
  const [c1, c2] = handles(previous, key);
  const t = clamp(point[0], previous.t, key.t);
  keys[index] = { ...key, i: "B", c1: which === "c1" ? [t, point[1]] : c1, c2: which === "c2" ? [t, point[1]] : c2 };
  return { ...curve, keys };
}

/** Insert or replace a key at `t`; a split smooth segment keeps both halves smooth. */
export function upsertKey(curve: Curve, t: number, v: number): { curve: Curve; index: number } {
  const keys = curve.keys.map((key) => ({ ...key }));
  const existing = keys.findIndex((key) => Math.abs(key.t - t) < EPSILON);
  if (existing >= 0) {
    keys[existing] = { ...keys[existing], v };
    if (existing > 0)
      keys[existing] = retarget(keys[existing - 1], curve.keys[existing], keys[existing - 1], keys[existing]);
    if (existing < keys.length - 1)
      keys[existing + 1] = retarget(curve.keys[existing], keys[existing + 1], keys[existing], keys[existing + 1]);
    return { curve: { ...curve, keys }, index: existing };
  }
  const index = keys.findIndex((key) => key.t > t);
  const next = keys[index];
  const interpolation = next.i;
  keys.splice(index, 0, { t, v, i: interpolation });
  if (interpolation === "B") keys[index + 1] = { ...next, c1: undefined, c2: undefined };
  return { curve: { ...curve, keys }, index };
}

export function deleteKeys(curve: Curve, indices: ReadonlySet<number>): Curve {
  const last = curve.keys.length - 1;
  return { ...curve, keys: curve.keys.filter((_, index) => index === 0 || index === last || !indices.has(index)) };
}

export function setInterpolation(curve: Curve, indices: ReadonlySet<number>, interpolation: Interpolation): Curve {
  return {
    ...curve,
    keys: curve.keys.map((key, index) =>
      index > 0 && indices.has(index) ? { ...key, i: interpolation, c1: undefined, c2: undefined } : key,
    ),
  };
}

/** Change the clip length, either stretching every key or cutting and holding the tail. */
export function resizeClip(clip: Clip, duration: number, scaleKeys: boolean): Clip {
  const ratio = duration / clip.duration;
  const curves = clip.curves.map((curve): Curve => {
    if (scaleKeys) {
      const scale = ([t, v]: Point): Point => [t * ratio, v];
      return {
        ...curve,
        keys: curve.keys.map((key) => ({
          ...key,
          t: key.t * ratio,
          c1: key.c1 && scale(key.c1),
          c2: key.c2 && scale(key.c2),
        })),
      };
    }
    if (duration >= clip.duration) {
      const keys = curve.keys.map((key) => ({ ...key }));
      keys.push({ t: duration, v: keys[keys.length - 1].v, i: "L" });
      return {
        ...curve,
        keys: keys.filter((key, index) => index === 0 || index === keys.length - 1 || key.t < duration - EPSILON),
      };
    }
    const kept = curve.keys.filter((key) => key.t < duration - EPSILON).map((key) => ({ ...key }));
    kept.push({ t: duration, v: evaluateCurve(curve, duration), i: "L" });
    return { ...curve, keys: kept };
  });
  return { ...clip, duration, curves };
}

/** Value range of a curve's parameter, widened to the keys it actually holds. */
export function curveRange(curve: Curve, range: Range | undefined): [number, number] {
  let minimum = range?.minimum ?? (curve.target === "Parameter" ? -1 : 0);
  let maximum = range?.maximum ?? 1;
  for (const key of curve.keys) {
    minimum = Math.min(minimum, key.v);
    maximum = Math.max(maximum, key.v);
  }
  return maximum - minimum > EPSILON ? [minimum, maximum] : [minimum - 1, maximum + 1];
}
