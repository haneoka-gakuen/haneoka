// L3 — GEB
// Input: Screenshot pixels and the supported card shape ranges.
// Output: Complete card cells on a regularly spaced grid.
// Pos: [Map](../L2-2.md); alternate to the closed-outline detector.
// Effects/Dependencies: Pure calculations on the supplied image.
import type { CardKind, Observation, Raster } from "./kernel";

type Range = readonly [number, number];
interface AxisGrid {
  starts: number[];
  span: number;
  score: number;
}

function projection(image: Raster, horizontal: boolean, inset?: Range) {
  const { width, height, data } = image;
  const size = horizontal ? height : width;
  const crossSize = horizontal ? width : height;
  const [start, end] = inset ?? [0, crossSize];
  const stride = horizontal ? width * 4 : 4;
  const crossStride = horizontal ? 4 : width * 4;
  const result = new Float32Array(size);
  for (let at = 1; at < size - 1; at++) {
    let score = 0;
    for (let cross = start; cross < end; cross++) {
      const pixel = at * stride + cross * crossStride;
      const a = pixel - stride, b = pixel + stride;
      const contrast = Math.max(
        Math.abs(data[a]! - data[b]!),
        Math.abs(data[a + 1]! - data[b + 1]!),
        Math.abs(data[a + 2]! - data[b + 2]!),
      );
      score += Math.min(48, Math.max(0, contrast - 15));
    }
    result[at] = score / ((end - start) * 48);
  }
  return result;
}

function peaks(profile: Float32Array, floor: number) {
  const chosen: number[] = [];
  const radius = Math.max(4, Math.round(profile.length * 0.003));
  const order = Array.from(profile.keys()).filter(x => profile[x]! >= floor).sort((a, b) => profile[b]! - profile[a]!);
  for (const x of order) {
    if (chosen.every(p => Math.abs(p - x) > radius)) chosen.push(x);
    if (chosen.length === 48) break;
  }
  return chosen.sort((a, b) => a - b);
}

function axisGrids(profile: Float32Array, min: number, max: number, minCells: number) {
  const sorted = Float32Array.from(profile).sort();
  const background = sorted[sorted.length >> 1]!;
  const contrast = sorted[sorted.length - 1]! - background;
  if (contrast < 0.12) return [];
  const minimum = background + Math.max(0.053, contrast * 0.15);
  const positions = peaks(profile, minimum);
  const models: AxisGrid[] = [];
  const record = (grid: AxisGrid) => {
    const same = models.findIndex(model => Math.abs(model.span - grid.span) < grid.span * 0.09 &&
      Math.abs(model.starts[0]! - grid.starts[0]!) < grid.span * 0.09);
    if (same >= 0 && models[same]!.score >= grid.score) return;
    if (same >= 0) models.splice(same, 1);
    models.push(grid);
    models.sort((a, b) => b.score - a.score);
    if (models.length > 4) models.pop();
  };
  for (const x of positions) for (const end of positions) {
    const span = end - x;
    if (span < min || span > max) continue;
    if (minCells === 1) record({ starts: [x], span, score: profile[x]! + profile[end]! - background * 2 });
    const radius = Math.max(3, Math.round(span * 0.042));
    const strongest = (expected: number) => {
      let best = expected;
      for (let p = Math.max(1, expected - radius); p <= Math.min(profile.length - 2, expected + radius); p++) {
        if (profile[p]! > (profile[best] ?? 0)) best = p;
      }
      return best;
    };
    for (const next of positions) {
      const gap = next - end;
      if (gap < span * 0.045 || gap > span * 0.42) continue;
      const pitch = next - x;
      const locate = (step: number) => {
        const left = x + step * pitch, right = left + span;
        if (left < 1 || right >= profile.length - 1) return null;
        const a = strongest(left), b = strongest(right);
        const score = Math.min(profile[a]!, profile[b]!);
        if (score < minimum || Math.abs(b - a - span) > radius) return null;
        return { a, b, score };
      };
      const cells = [];
      for (let step = -1; ; step--) {
        const cell = locate(step);
        if (!cell) break;
        cells.unshift(cell);
      }
      for (let step = 0; ; step++) {
        const cell = locate(step);
        if (!cell) break;
        cells.push(cell);
      }
      if (cells.length < Math.max(2, minCells)) continue;
      const widths = cells.map(({ a, b }) => b - a).sort((a, b) => a - b);
      record({ starts: cells.map(({ a }) => a), span: widths[widths.length >> 1]!,
        score: cells.reduce((sum, cell) => sum + 2 * (cell.score - background), 0) });
    }
  }
  return models;
}

/** The same card edges remain aligned across the list even when a badge breaks one outline. */
export function latticeGrid(image: Raster, aspects: Record<CardKind, Range>): Pick<Observation, "kind" | "bbox">[] {
  const columns = axisGrids(projection(image, false), Math.max(36, image.width * 0.04), image.width * 0.41, 2);
  let best: { score: number; kind: CardKind; x: AxisGrid; y: AxisGrid } | undefined;
  for (const x of columns) {
    const vertical = projection(image, true, [x.starts[0]!, Math.min(image.width, x.starts.at(-1)! + x.span)]);
    for (const kind of ["members", "snapshots"] as const) {
      const [lo, hi] = aspects[kind];
      const y = axisGrids(vertical, x.span / hi, x.span / lo, 1)[0];
      if (!y) continue;
      const score = x.score * y.score;
      if (!best || score > best.score) best = { score, kind, x, y };
    }
  }
  if (!best) return [];
  const { kind, x, y } = best;
  return y.starts.flatMap(top => x.starts.flatMap(left =>
    left + x.span <= image.width && top + y.span <= image.height
      ? [{ kind, bbox: [left, top, x.span, y.span] as Observation["bbox"] }] : []));
}
