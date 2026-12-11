// L3 — GEB
// Input: Immutable chart, native canvas skin, website fonts, viewport and optional highlighted time range.
// Output: Lane-clipped chart panels, native skins, bracketed timeline ranges and pointer timing/count data.
// Pos: [Map](L2-2.md); shared flat rendering for the player and team-builder timing guide.
// Effects/Dependencies: Caches geometry by chart identity and draws the supplied canvas with Cassiopeia primitives.
import { languageFontFamily } from "../../lib/language-font";
import {
  interpolateNoteLine,
  isPairNoteOperateType,
  NoteDirection,
  NoteOperateType,
  type ChartDocument,
  type ChartNote,
} from "@haneoka/cassiopeia";
import {
  OurNotesGekisouPlan,
  OUR_NOTES_LIVE_GEOMETRY,
  type OurNotesAssetManifest,
  type OurNotesNoteSkin,
  type RenderDirection,
  type RenderNoteKind,
} from "@haneoka/cassiopeia-plugin-our-notes";
import {
  ChartCanvasSkin,
  createChartCanvasRibbonStyle,
  drawChartCanvasLanePlane,
  drawChartCanvasRibbon,
  loadChartCanvasSkin,
  type ChartCanvasRibbonSample,
} from "@haneoka/cassiopeia-ui-vue/overview";
import { chartCanvasOverviewPresentation } from "@haneoka/cassiopeia-ui-vue/overview";
import { DEFAULT_CHART_OVERVIEW, type ChartOverviewSettings } from "./chart-overview-settings";
import { gekisouMission } from "../../lib/gekisou";
import { uiText } from "../shared/catalog";

export const loadDetailedOverviewSkin = (assets: OurNotesAssetManifest, skin: OurNotesNoteSkin = assets.source.noteSkin) =>
  skin === assets.source.noteSkin ? loadChartCanvasSkin(assets) : ChartCanvasSkin.loadBundled(skin);

export function chartCanvasFontFamily(locale = document.documentElement.lang): string {
  return languageFontFamily(locale);
}

export async function loadChartCanvasFonts(locale?: string, sample = "0123456789:. #") {
  const family = chartCanvasFontFamily(locale);
  await Promise.allSettled([400, 500, 700].map(weight => document.fonts.load(`${weight} 12px ${family}`, sample)));
  return family;
}

const kindOf = (note: ChartNote): RenderNoteKind => {
  switch (note.operateType) {
    case NoteOperateType.Flick:
    case NoteOperateType.SlideBeginFlick:
    case NoteOperateType.SlideEndFlick:
    case NoteOperateType.GuideBeginFlick:
      return note.direction === NoteDirection.Left
        ? "flick-left"
        : note.direction === NoteDirection.Right
          ? "flick-right"
          : "flick";
    case NoteOperateType.SlideBegin:
    case NoteOperateType.SlideBeginTrace:
    case NoteOperateType.HiddenSlideBegin:
      return "slide-start";
    case NoteOperateType.SlideEnd:
    case NoteOperateType.SlideEndTrace:
    case NoteOperateType.HiddenSlideEnd:
      return "slide-end";
    case NoteOperateType.SlideConnection:
    case NoteOperateType.SlideConnectionTrace:
    case NoteOperateType.Combo:
      return "slide-node";
    case NoteOperateType.Trace:
    case NoteOperateType.GuideBeginTrace:
    case NoteOperateType.GuideEndTrace:
      return "trace";
    case NoteOperateType.GuideBegin:
    case NoteOperateType.GuideEnd:
      return "guide";
    default:
      return "tap";
  }
};

const directionOf = (note: ChartNote): RenderDirection => {
  if (note.direction === NoteDirection.Left) return "left";
  if (note.direction === NoteDirection.Right) return "right";
  return "up";
};

/** Per-kind totals over the judged notes shown in the simple overview. */
export const countNoteKinds = (chart: ChartDocument): { tap: number; flick: number; slide: number } => {
  const counts = { tap: 0, flick: 0, slide: 0 };
  for (const note of chart.notes) {
    if (!note.visible || !note.judged) continue;
    const kind = kindOf(note);
    if (kind === "tap") counts.tap += 1;
    else if (kind === "flick" || kind === "flick-left" || kind === "flick-right") counts.flick += 1;
    else counts.slide += 1;
  }
  return counts;
};

type OverviewGeometry = {
  notes: ChartNote[];
  judged: ChartNote[];
  simultaneous: { timeMs: number; notes: readonly [ChartNote, ChartNote] }[];
  lines: { kind: ChartDocument["lines"][number]["kind"]; nodes: ChartNote[] }[];
};
const overviewGeometry = new WeakMap<ChartDocument, OverviewGeometry>();
function prepareOverviewGeometry(chart: ChartDocument): OverviewGeometry {
  const known = overviewGeometry.get(chart);
  if (known) return known;
  const byId = new Map(chart.notes.map((note) => [note.id, note]));
  const notes = chart.notes
    .filter((note) => note.visible && note.judged)
    .sort((a, b) => a.timeMs - b.timeMs || a.id - b.id);
  const judged = chart.notes.filter((note) => note.judged).sort((a, b) => a.timeMs - b.timeMs || a.id - b.id);
  const pairs = new Map<number, ChartNote[]>();
  notes.forEach((note) => {
    if (!isPairNoteOperateType(note.operateType)) return;
    const group = pairs.get(note.tick) || [];
    group.push(note);
    pairs.set(note.tick, group);
  });
  const simultaneous = [...pairs.values()].flatMap((group) => {
    group.sort((a, b) => a.id - b.id);
    return group.slice(1).map((note, index) => ({ timeMs: note.timeMs, notes: [group[index]!, note] as const }));
  });
  const lines = chart.lines.map((line) => ({
    kind: line.kind,
    nodes: line.noteIds
      .map((id) => byId.get(id))
      .filter((note): note is ChartNote => Boolean(note) && note!.indexInLine !== null)
      .sort((a, b) => a.timeMs - b.timeMs || a.id - b.id),
  }));
  const prepared = { notes, judged, simultaneous, lines };
  overviewGeometry.set(chart, prepared);
  return prepared;
}
function firstAtTime(notes: readonly { timeMs: number }[], timeMs: number, inclusive = false): number {
  let low = 0, high = notes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (notes[middle]!.timeMs < timeMs || inclusive && notes[middle]!.timeMs === timeMs) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function chartOverviewLayout(durationMs: number, viewportHeight: number, chartZoom = 1, verticalScale = 1) {
  const presentation = chartCanvasOverviewPresentation(chartZoom, verticalScale);
  const height = Math.max(1, viewportHeight);
  const panelDuration = (height / presentation.heightPerSecond) * 1000;
  const panelWidth = presentation.laneWidth * 13;
  const panelCount = Math.max(1, Math.ceil(durationMs / panelDuration));
  return { height, panelDuration, panelWidth, panelCount, width: panelCount * panelWidth, stageWidth: presentation.stageWidth };
}

export function chartOverviewPoint(chart: ChartDocument, layout: ReturnType<typeof chartOverviewLayout>, x: number, y: number) {
  const panel = Math.max(0, Math.min(layout.panelCount - 1, Math.floor(x / layout.panelWidth)));
  const timeMs = Math.round(Math.max(0, Math.min(chart.durationMs, panel * layout.panelDuration
    + (layout.height - Math.max(0, Math.min(layout.height, y))) / layout.height * layout.panelDuration)));
  return { panel, timeMs, combo: firstAtTime(prepareOverviewGeometry(chart).judged, timeMs, true) };
}

export function chartOverviewPosition(layout: ReturnType<typeof chartOverviewLayout>, timeMs: number) {
  const panel = Math.min(layout.panelCount - 1, Math.floor(timeMs / layout.panelDuration));
  const x = panel * layout.panelWidth;
  const y = layout.height - (timeMs / layout.panelDuration - panel) * layout.height;
  return { panel, x, y };
}

export interface ChartOverviewSection {
  startTimeMs: number;
  endTimeMs: number;
  kind: "combo" | "luck" | "just" | "fever";
  label: string;
}

export function chartOverviewSections(chart: ChartDocument, locale: string, missions?: readonly number[]): ChartOverviewSection[] {
  const hasMissions = missions && missions.length === chart.timeline.fever.length &&
    missions.every(mission => Number.isInteger(mission) && (mission === 0 || Boolean(gekisouMission(mission))));
  const fever = uiText(locale, "media.chartOverview.fever");
  if (!hasMissions) return chart.timeline.fever.map(({ startTimeMs, endTimeMs }) => ({
    startTimeMs, endTimeMs, kind: "fever", label: fever,
  }));
  return new OurNotesGekisouPlan(chart, { enabled: true, missionTypes: missions }).ranges.map(range => {
    const mission = gekisouMission(range.mission);
    return {
      startTimeMs: range.startTimeMs,
      endTimeMs: range.endTimeMs,
      kind: mission?.icon ?? "fever",
      label: mission ? uiText(locale, `catalog.songs.gekisou.${mission.key}`) : fever,
    };
  });
}

const SECTION_COLORS: Record<ChartOverviewSection["kind"], string> = {
  combo: "#75e1bf", luck: "#ffd479", just: "#cdabff", fever: "#ff9e9c",
};

function drawOverviewSections(
  context: CanvasRenderingContext2D, sections: readonly ChartOverviewSection[],
  panelStart: number, panelEnd: number, left: number, right: number, height: number,
  yAt: (timeMs: number) => number, lineX: number, laneWidth: number, fontFamily: string,
) {
  for (const { startTimeMs, endTimeMs, kind, label } of sections) {
    if (startTimeMs >= panelEnd || endTimeMs <= panelStart) continue;
    const startsHere = startTimeMs >= panelStart;
    const endsHere = endTimeMs <= panelEnd;
    const lineWidth = Math.max(1.4, laneWidth * 0.14);
    const top = endsHere ? Math.max(lineWidth / 2, yAt(endTimeMs)) : 0;
    const bottom = startsHere ? Math.min(height - lineWidth / 2, yAt(startTimeMs)) : height;
    const color = SECTION_COLORS[kind];
    context.save();
    context.fillStyle = color;
    context.globalAlpha = 0.11;
    context.fillRect(left, top, right - left, bottom - top);
    context.globalAlpha = 1;
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.beginPath();
    context.moveTo(startsHere ? left : lineX, bottom);
    if (startsHere) context.lineTo(lineX, bottom);
    context.lineTo(lineX, top);
    context.stroke();
    if (endsHere) {
      context.setLineDash([5, 3]);
      context.beginPath();
      context.moveTo(lineX, top);
      context.lineTo(left, top);
      context.stroke();
    }

    context.font = `700 ${Math.max(9, laneWidth * 0.9)}px ${fontFamily}`;
    if (bottom - top >= context.measureText(label).width + 8) {
      context.translate(lineX + laneWidth * 0.6, (top + bottom) / 2);
      context.rotate(-Math.PI / 2);
      context.textAlign = "center";
      context.fillText(label, 0, 0);
    }
    context.restore();
  }
}

type FlatNote = Parameters<ChartCanvasSkin["drawFlatNote"]>[1];

function drawOverviewNote(context: CanvasRenderingContext2D, skin: ChartCanvasSkin, note: FlatNote,
  settings: ChartOverviewSettings, laneWidth: number) {
  skin.drawFlatNote(context, note);
  if (!settings.colorAssist || note.kind.startsWith("flick")) return;
  const height = Math.max(2, laneWidth * (note.scale ?? 1) * 0.36);
  const radius = Math.max(1.5, Math.min(note.width * 0.2, height * 0.34));
  context.save();
  context.translate(note.centerX, note.centerY);
  context.lineWidth = Math.max(1, height * 0.21);
  context.strokeStyle = "#101018";
  context.fillStyle = "#fff";
  context.beginPath();
  if (note.kind === "tap") context.arc(0, 0, radius, 0, Math.PI * 2);
  else if (note.kind === "trace") {
    context.moveTo(0, -radius * 1.35);
    context.lineTo(radius * 1.35, 0);
    context.lineTo(0, radius * 1.35);
    context.lineTo(-radius * 1.35, 0);
    context.closePath();
  } else context.rect(-radius * 1.7, -radius * 0.45, radius * 3.4, radius * 0.9);
  context.stroke();
  context.fill();
  context.restore();
}

export function drawDetailedChartOverview(
  canvas: HTMLCanvasElement,
  chart: ChartDocument,
  skin: ChartCanvasSkin,
  viewportHeight: number,
  excerpt?: {
    startMs: number;
    endMs: number;
    highlights: readonly { timeMs: number; step: number; targets: readonly { timeMs: number; pos: number; size: number }[]; color?: string; selected?: boolean; label?: string }[];
    labelEachTarget?: boolean;
    leadIn?: { targets: readonly { timeMs: number; pos: number; size: number }[]; color: string; foreground: string };
    bands?: readonly { startMs: number; endMs: number; label: string; color: string; active: boolean }[];
    zoom?: number;
    color: string;
  },
  panelRange?: { first: number; count: number },
  fontFamily = chartCanvasFontFamily(),
  zoom = excerpt?.zoom ?? 1,
  settings = DEFAULT_CHART_OVERVIEW,
  pixelRatio?: number,
  sections?: readonly ChartOverviewSection[],
): void {
  const { verticalScale, noteScale, longAlpha } = settings;
  const presentation = chartCanvasOverviewPresentation(zoom, verticalScale, noteScale, longAlpha);
  const startMs = excerpt?.startMs ?? 0;
  const endMs = excerpt?.endMs ?? chart.durationMs;
  const { height, panelDuration, panelWidth, panelCount } = chartOverviewLayout(endMs - startMs, viewportHeight, zoom, verticalScale);
  const firstPanel = panelRange?.first ?? 0;
  const lastPanel = Math.min(panelCount, firstPanel + (panelRange?.count ?? panelCount));
  const width = (lastPanel - firstPanel) * panelWidth;
  const dpr = pixelRatio ?? Math.max(1, Math.min(1.5, devicePixelRatio || 1));
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  const { notes, judged, simultaneous, lines } = prepareOverviewGeometry(chart);
  const localX = (scorePosition: number) =>
    panelWidth / 2 +
    (((settings.mirror ? 24 - scorePosition : scorePosition) / 24) * presentation.bandCount - presentation.bandCount / 2) * presentation.laneWidth;
  const bounds = (note: Pick<ChartNote, "pos" | "size">) => {
    const a = localX(note.pos);
    const b = localX(note.pos + note.size);
    return { left: Math.min(a, b), right: Math.max(a, b), center: (a + b) / 2 };
  };
  const yAt = (timeMs: number, panel: number) =>
    height - ((timeMs - startMs - panel * panelDuration) / 1000) * presentation.heightPerSecond;
  const markedSections = settings.fever && sections?.length ? sections : undefined;
  const sectionGutter = presentation.laneWidth * 2.4;

  for (let panel = firstPanel; panel < lastPanel; panel += 1) {
    const panelStart = startMs + panel * panelDuration;
    const panelEnd = excerpt ? Math.min(endMs, startMs + (panel + 1) * panelDuration) : (panel + 1) * panelDuration;
    context.save();
    context.translate((panel - firstPanel) * panelWidth, 0);
    context.beginPath();
    context.rect(0, 0, panelWidth, height);
    context.clip();
    context.fillStyle = "#000";
    context.fillRect(0, 0, panelWidth, height);
    context.lineWidth = presentation.lineWidth;
    drawChartCanvasLanePlane(context, {
      centerX: panelWidth / 2,
      height,
      laneWidth: presentation.laneWidth,
      styleLaneWidth: presentation.laneWidth,
      bandCount: presentation.bandCount,
      spaceCount: presentation.spaceCount,
    });

    const left = panelWidth / 2 - presentation.stageWidth / 2;
    const right = panelWidth / 2 + presentation.stageWidth / 2;
    const annotationX = right + (markedSections ? presentation.laneWidth * 0.45 : 5);
    const annotationWidth = markedSections ? right + sectionGutter - annotationX - 2 : undefined;
    context.font = `400 ${presentation.laneWidth}px ${fontFamily}`;
    context.textBaseline = "middle";
    const division = settings.beatDivision;
    if (division) for (const [index, change] of chart.bpmChanges.entries()) {
      const next = chart.bpmChanges[index + 1];
      const start = Math.max(panelStart, change.timeMs);
      const end = Math.min(panelEnd, next?.timeMs ?? Number.POSITIVE_INFINITY);
      if (change.bpm <= 0 || end <= start) continue;
      const beatMs = 60_000 / change.bpm;
      const firstBeat = Math.ceil((change.beat + (start - change.timeMs) / beatMs) * division);
      for (let count = 0; count < 2048; count += 1) {
        const beat = (firstBeat + count) / division;
        const time = change.timeMs + (beat - change.beat) * beatMs;
        if (time >= end) break;
        context.strokeStyle = Number.isInteger(beat) ? "rgba(128,255,255,.2)" : "rgba(255,128,255,.16)";
        context.setLineDash(Number.isInteger(beat) ? [] : [2.5]);
        context.beginPath();
        context.moveTo(left, yAt(time, panel));
        context.lineTo(right, yAt(time, panel));
        context.stroke();
      }
    }
    context.setLineDash([]);
    context.fillStyle = "rgba(255,255,255,.5)";
    context.textAlign = "right";
    const interval = settings.timeStep * 1000;
    if (interval) for (let time = Math.ceil(panelStart / interval) * interval; time < panelEnd; time += interval)
      context.fillText(
        `${Math.floor(time / 60000)}:${String(Math.floor((time / 1000) % 60)).padStart(2, "0")}`,
        left - 5,
        yAt(time, panel),
      );
    context.textAlign = "left";
    if (settings.combo) for (let combo = Math.ceil((firstAtTime(judged, panelStart) + 1) / 50) * 50; combo <= judged.length; combo += 50) {
      const note = judged[combo - 1]!;
      if (note.timeMs >= panelEnd) break;
      context.fillText(String(combo), annotationX, yAt(note.timeMs, panel), annotationWidth);
    }
    context.fillStyle = "rgba(255,0,255,.5)";
    context.strokeStyle = "rgba(255,0,255,.5)";
    if (settings.bpm) chart.bpmChanges.forEach((change) => {
      if (change.timeMs < panelStart || change.timeMs >= panelEnd || change.bpm <= 0) return;
      const y = yAt(change.timeMs, panel);
      context.fillText(String(change.bpm), annotationX, y, annotationWidth);
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(right, y);
      context.stroke();
    });
    context.strokeStyle = "rgba(255,0,0,.5)";
    if (markedSections) {
      drawOverviewSections(context, markedSections, panelStart, panelEnd, left, right, height,
        timeMs => yAt(timeMs, panel), right + sectionGutter, presentation.laneWidth, fontFamily);
    } else if (settings.fever && !sections) chart.timeline.fever.forEach((section) => {
      if (section.startTimeMs >= panelEnd || section.endTimeMs < panelStart) return;
      context.strokeRect(
        right + 10,
        yAt(section.endTimeMs, panel),
        1,
        yAt(section.startTimeMs, panel) - yAt(section.endTimeMs, panel),
      );
    });
    context.fillStyle = "rgba(255,255,0,.6)";
    const skillLineX = right + (markedSections ? 1 : 11);
    const skillLabelX = markedSections ? annotationX : right + 14;
    const skillLabelOffset = markedSections ? Math.max(5, presentation.laneWidth * 0.6) : 0;
    if (settings.skillWindow) chart.timeline.skills.forEach((event) => {
      if (typeof settings.skillWindow === "number") {
        const start = Math.max(event.timeMs, panelStart);
        const end = Math.min(event.timeMs + settings.skillWindow * 1000, panelEnd);
        if (end > start) context.fillRect(skillLineX, yAt(end, panel), 2, yAt(start, panel) - yAt(end, panel));
      }
      if (event.timeMs < panelStart || event.timeMs >= panelEnd) return;
      const y = yAt(event.timeMs, panel);
      context.fillText(`#${event.index + 1}`, skillLabelX, y - skillLabelOffset, annotationWidth);
    });

    for (const band of excerpt?.bands ?? []) {
      const first = Math.max(panelStart, band.startMs), last = Math.min(panelEnd, band.endMs);
      if (first >= last) continue;
      const top = yAt(last, panel), bottom = yAt(first, panel);
      context.save();
      context.fillStyle = band.color;
      if (band.active) { context.globalAlpha = 0.15; context.fillRect(left, top, right - left, bottom - top); }
      context.globalAlpha = 1;
      context.fillRect(left - 8, top, band.active ? 4 : 1, bottom - top);
      if (bottom - top >= 14) { context.textAlign = "left"; context.fillText(band.label, left + 3, Math.max(12, top + 12)); }
      context.restore();
    }

    context.save();
    context.beginPath();
    context.rect(left, 0, right - left, height);
    context.clip();
    const worldToCss = presentation.stageWidth / OUR_NOTES_LIVE_GEOMETRY.laneWidth;
    const simultaneousHeight = OUR_NOTES_LIVE_GEOMETRY.simultaneousLineSize[1] * worldToCss;
    context.fillStyle = "#fff";
    if (settings.simultaneous) simultaneous.forEach((entry) => {
      if (entry.timeMs < panelStart || entry.timeMs >= panelEnd) return;
      const a = bounds(entry.notes[0]).center;
      const b = bounds(entry.notes[1]).center;
      context.fillRect(
        Math.min(a, b),
        yAt(entry.timeMs, panel) - simultaneousHeight / 2,
        Math.abs(a - b),
        simultaneousHeight,
      );
    });

    lines.forEach((line) => {
      if (line.nodes.length < 2 || line.nodes.at(-1)!.timeMs <= panelStart || line.nodes[0]!.timeMs >= panelEnd) return;
      const top = yAt(line.nodes.at(-1)!.timeMs, panel);
      const lineHeight = yAt(line.nodes[0]!.timeMs, panel) - top;
      const style = createChartCanvasRibbonStyle(
        context,
        line.kind === "guide" ? "guide" : "slide",
        lineHeight,
        presentation.laneWidth,
        top,
        skin.slideLineStyle,
      );
      for (let index = 0; index < line.nodes.length - 1; index += 1) {
        const head = line.nodes[index]!;
        const tail = line.nodes[index + 1]!;
        if (tail.timeMs <= panelStart || head.timeMs >= panelEnd) continue;
        const start = Math.max(head.timeMs, panelStart);
        const end = Math.min(tail.timeMs, panelEnd);
        const steps = Math.max(2, Math.ceil((end - start) / 50));
        const samples: ChartCanvasRibbonSample[] = [];
        for (let step = 0; step <= steps; step += 1) {
          const time = start + ((end - start) * step) / steps;
          const shape = interpolateNoteLine(head, tail, time);
          const { left, right } = bounds(shape);
          samples.push({ left, right, y: yAt(time, panel) });
        }
        drawChartCanvasRibbon(context, samples, style, presentation.longAlpha);
      }
    });
    const firstNote = firstAtTime(notes, panelStart), lastNote = firstAtTime(notes, panelEnd);
    for (let index = firstNote; index < lastNote; index++) {
      const note = notes[index]!;
      const noteBounds = bounds(note);
      const originalKind = kindOf(note);
      const originalDirection = directionOf(note);
      const kind = settings.mirror && originalKind === "flick-left" ? "flick-right" :
        settings.mirror && originalKind === "flick-right" ? "flick-left" : originalKind;
      const direction = settings.mirror && originalDirection !== "up" ? originalDirection === "left" ? "right" : "left" : originalDirection;
      drawOverviewNote(context, skin, {
        kind,
        direction,
        centerX: noteBounds.center,
        centerY: yAt(note.timeMs, panel),
        width: Math.max(0.5, (noteBounds.right - noteBounds.left) * presentation.noteScale),
        laneSpan: note.size,
        stageWidth: presentation.stageWidth,
        scale: presentation.noteScale,
      }, settings, presentation.laneWidth);
    }
    context.restore();
    if (excerpt) {
      if (excerpt.leadIn) {
        const { targets, color, foreground } = excerpt.leadIn;
        const radius = Math.max(5, presentation.laneWidth * 0.36);
        context.save();
        context.beginPath(); context.rect(left, 0, right - left, height); context.clip();
        for (const note of targets) {
          if (note.timeMs < panelStart || note.timeMs >= panelEnd) continue;
          const box = bounds(note);
          const y = yAt(note.timeMs, panel);
          const x = Math.min(right - radius, Math.max(left + radius, box.left - radius - 3));
          const badgeY = Math.min(height - radius, Math.max(radius, y + radius));
          context.strokeStyle = color;
          context.lineWidth = 2;
          context.setLineDash([3, 2]);
          context.strokeRect(box.left - 4, y - presentation.laneWidth / 2 - 4,
            box.right - box.left + 8, presentation.laneWidth + 8);
          context.setLineDash([]);
          context.fillStyle = color;
          context.beginPath(); context.arc(x, badgeY, radius, 0, Math.PI * 2); context.fill();
          context.strokeStyle = foreground;
          const span = radius * 0.43;
          context.beginPath(); context.moveTo(x - span, badgeY + span);
          context.lineTo(x + span, badgeY - span); context.stroke();
        }
        context.restore();
      }
      context.strokeStyle = excerpt.color;
      context.fillStyle = excerpt.color;
      context.lineWidth = 2;
      context.font = `700 ${presentation.laneWidth}px ${fontFamily}`;
      context.textAlign = "center";
      const labels: { text: string; x: number; y: number; pointX: number; pointY: number; width: number; height: number; color: string }[] = [];
      for (const highlight of excerpt.highlights) {
        context.strokeStyle = highlight.color ?? excerpt.color;
        context.fillStyle = highlight.color ?? excerpt.color;
        context.lineWidth = highlight.selected ? 4 : 2;
        const marked = highlight.targets.filter(note => note.timeMs >= panelStart && note.timeMs < panelEnd);
        for (const note of marked) {
          const box = bounds(note);
          const y = yAt(note.timeMs, panel);
          context.save();
          context.beginPath(); context.rect(left, 0, right - left, height); context.clip();
          context.strokeRect(box.left - 4, y - presentation.laneWidth / 2 - 4,
            box.right - box.left + 8, presentation.laneWidth + 8);
          context.restore();
          if (excerpt.labelEachTarget) {
            if (highlight.label) {
              context.save();
              const size = Math.max(12, presentation.laneWidth * 0.8);
              context.font = `700 ${size}px ${fontFamily}`;
              const text = `${highlight.step} ${highlight.label}`;
              const width = Math.min(panelWidth - 8, context.measureText(text).width + 10), labelHeight = size + 8;
              const center = (box.left + box.right) / 2;
              const preferred = Math.max(4, Math.min(panelWidth - width - 4, center - width / 2));
              let chosen: { x: number; y: number; overlap: number } | undefined;
              for (let row = 0; row < Math.ceil(height / labelHeight); row++) {
                for (const direction of [-1, 1]) {
                  const top = direction < 0 ? y - presentation.laneWidth / 2 - 4 - (row + 1) * labelHeight
                    : y + presentation.laneWidth / 2 + 4 + row * labelHeight;
                  if (top < 2 || top + labelHeight > height - 2) continue;
                  for (const x of [preferred, 4, panelWidth - width - 4]) {
                    const overlap = labels.reduce((total, label) => total + Math.max(0, Math.min(x + width + 2, label.x + label.width + 2) - Math.max(x - 2, label.x - 2))
                      * Math.max(0, Math.min(top + labelHeight + 2, label.y + label.height + 2) - Math.max(top - 2, label.y - 2)), 0);
                    if (!chosen || overlap < chosen.overlap) chosen = { x, y: top, overlap };
                    if (overlap === 0) break;
                  }
                  if (chosen?.overlap === 0) break;
                }
                if (chosen?.overlap === 0) break;
              }
              if (chosen) labels.push({ text, x: chosen.x, y: chosen.y, pointX: center, pointY: y, width, height: labelHeight,
                color: highlight.color ?? excerpt.color });
              context.restore();
            } else context.fillText(String(highlight.step), (box.left + box.right) / 2,
              y < presentation.laneWidth * 2 ? y + presentation.laneWidth * 1.5 : y - presentation.laneWidth);
          }
        }
        if (marked.length && !excerpt.labelEachTarget) context.fillText(String(highlight.step), right + 18, yAt(highlight.timeMs, panel));
      }
      for (const label of labels) {
        context.strokeStyle = label.color;
        context.lineWidth = 1;
        context.beginPath(); context.moveTo(label.pointX, label.pointY);
        context.lineTo(label.x + label.width / 2, label.y + (label.y < label.pointY ? label.height : 0)); context.stroke();
        context.fillStyle = "rgba(0,0,0,.85)";
        context.fillRect(label.x, label.y, label.width, label.height);
        context.strokeRect(label.x, label.y, label.width, label.height);
        context.fillStyle = label.color;
        context.font = `700 ${label.height - 8}px ${fontFamily}`;
        context.fillText(label.text, label.x + label.width / 2, label.y + label.height / 2, label.width - 8);
      }
    }
    context.restore();
  }
}
