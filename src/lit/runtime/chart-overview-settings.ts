// L3 — GEB
// Input: Local preferences for the flat chart.
// Output: Validated appearance, annotation, layout and export settings.
// Pos: [Map](L2-2.md); separate from the 3D LIVE preferences.
// Effects/Dependencies: Uses the device's local storage without altering chart data.

import { OUR_NOTES_NOTE_SKINS, type OurNotesNoteSkin } from "@haneoka/cassiopeia-plugin-our-notes";

export const OVERVIEW_TIME_STEPS = [0, 1, 2, 5, 10] as const;
export const OVERVIEW_BEAT_DIVISIONS = [0, 1, 2, 3, 4, 6] as const;
export const OVERVIEW_SKILL_WINDOWS = [0, 5, 7, 8, "all"] as const;
export const OVERVIEW_IMAGE_SCALES = [1, 1.5, 2] as const;

export interface ChartOverviewSettings {
  noteSkin: OurNotesNoteSkin;
  noteScale: number;
  longAlpha: number;
  mirror: boolean;
  simultaneous: boolean;
  colorAssist: boolean;
  combo: boolean;
  fever: boolean;
  bpm: boolean;
  timeStep: typeof OVERVIEW_TIME_STEPS[number];
  beatDivision: typeof OVERVIEW_BEAT_DIVISIONS[number];
  skillWindow: typeof OVERVIEW_SKILL_WINDOWS[number];
  verticalScale: number;
  imageScale: typeof OVERVIEW_IMAGE_SCALES[number];
}

export const DEFAULT_CHART_OVERVIEW: ChartOverviewSettings = {
  noteSkin: "skin001", noteScale: 1, longAlpha: 0.8,
  mirror: false, simultaneous: true, colorAssist: false,
  combo: true, fever: true, bpm: true,
  timeStep: 5, beatDivision: 2, skillWindow: "all", verticalScale: 1, imageScale: 2,
};

const KEY = "haneoka.chart-overview.v1";
const within = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function readChartOverviewSettings(): ChartOverviewSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ChartOverviewSettings> | null;
    if (!stored) return { ...DEFAULT_CHART_OVERVIEW };
    const settings = { ...DEFAULT_CHART_OVERVIEW };
    for (const key of ["mirror", "simultaneous", "colorAssist", "combo", "fever", "bpm"] as const)
      if (typeof stored[key] === "boolean") settings[key] = stored[key];
    return {
      ...settings,
      noteSkin: OUR_NOTES_NOTE_SKINS.find(value => value === stored.noteSkin) ?? settings.noteSkin,
      noteScale: within(stored.noteScale, settings.noteScale, 0.5, 1.5),
      longAlpha: within(stored.longAlpha, settings.longAlpha, 0.1, 1),
      timeStep: OVERVIEW_TIME_STEPS.find(value => value === stored.timeStep) ?? settings.timeStep,
      beatDivision: OVERVIEW_BEAT_DIVISIONS.find(value => value === stored.beatDivision) ?? settings.beatDivision,
      skillWindow: OVERVIEW_SKILL_WINDOWS.find(value => value === stored.skillWindow) ?? settings.skillWindow,
      verticalScale: within(stored.verticalScale, settings.verticalScale, 0.5, 2),
      imageScale: OVERVIEW_IMAGE_SCALES.find(value => value === stored.imageScale) ?? settings.imageScale,
    };
  } catch {
    return { ...DEFAULT_CHART_OVERVIEW };
  }
}

export function writeChartOverviewSettings(settings: ChartOverviewSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* The current preview still uses the settings. */ }
}
