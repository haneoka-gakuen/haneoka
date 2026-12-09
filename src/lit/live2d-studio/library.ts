// L3 — GEB
// Input: model key, saved poses and clips, imported pose or motion files.
// Output: per-model custom library, animation draft, custom XY pads and a bounded undo history.
// Pos: [Map](../L2-2.md); Live2D studio browser persistence.
// Effects/Dependencies: localStorage; the legacy `haneoka.live2d.poses` entries are folded into the library.
import { parseMotion3, type Clip } from "./clip";

export interface PoseData {
  parameters: Record<string, number>;
  parts: Record<string, number>;
}
export type LibraryItem =
  | { id: string; kind: "pose"; name: string; pose: PoseData }
  | { id: string; kind: "motion"; name: string; clip: Clip; source?: string };
export interface CustomPad {
  key: string;
  x: string;
  y: string;
}

const LIBRARY_KEY = "haneoka.live2d.library";
const LEGACY_POSE_KEY = "haneoka.live2d.poses";
const DRAFT_KEY = "haneoka.live2d.draft";
const PAD_KEY = "haneoka.live2d.pads";

function readStore<T>(key: string): Record<string, T> {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeEntry(key: string, model: string, value: unknown) {
  try {
    const all = readStore<unknown>(key);
    if (value === undefined || (Array.isArray(value) && !value.length)) delete all[model];
    else all[model] = value;
    localStorage.setItem(key, JSON.stringify(all));
  } catch {
    // Unavailable storage keeps the in-memory library for this visit.
  }
}

export function readLibrary(model: string): LibraryItem[] {
  const items = readStore<LibraryItem[]>(LIBRARY_KEY)[model];
  const library = Array.isArray(items) ? items : [];
  const legacy =
    readStore<Record<string, { name: string; parameters: Record<string, number>; parts: Record<string, number> }>>(
      LEGACY_POSE_KEY,
    )[model];
  if (!legacy) return library;
  const migrated: LibraryItem[] = Object.entries(legacy).map(([id, pose]) => ({
    id,
    kind: "pose",
    name: pose.name,
    pose: { parameters: pose.parameters ?? {}, parts: pose.parts ?? {} },
  }));
  const merged = [...library, ...migrated.filter((item) => !library.some((existing) => existing.id === item.id))];
  writeLibrary(model, merged);
  writeEntry(LEGACY_POSE_KEY, model, undefined);
  return merged;
}

export const writeLibrary = (model: string, items: readonly LibraryItem[]) => writeEntry(LIBRARY_KEY, model, items);

export function readDraft(model: string): { clip: Clip; name: string; source?: string } | null {
  return readStore<{ clip: Clip; name: string; source?: string }>(DRAFT_KEY)[model] ?? null;
}
export const writeDraft = (model: string, draft: { clip: Clip; name: string; source?: string } | null) =>
  writeEntry(DRAFT_KEY, model, draft ?? undefined);

export function readPads(model: string): CustomPad[] {
  const pads = readStore<CustomPad[]>(PAD_KEY)[model];
  return Array.isArray(pads) ? pads : [];
}
export const writePads = (model: string, pads: readonly CustomPad[]) => writeEntry(PAD_KEY, model, pads);

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Accepts this viewer's pose JSON, a bare parameter map, a motion3 or an exp3. */
export function parseImport(text: string, name: string): LibraryItem {
  const value = JSON.parse(text) as Record<string, unknown>;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Unsupported file");
  const baseName = name.replace(/\.(motion3|exp3|pose)?\.?json$/i, "").replace(/^(mtn|exp)_/, "");
  if (Array.isArray(value.Curves)) return { id: newId(), kind: "motion", name: baseName, clip: parseMotion3(value) };
  if (Array.isArray(value.Parameters)) {
    const parameters: Record<string, number> = {};
    for (const entry of value.Parameters as { Id?: string; Value?: number }[])
      if (entry.Id && Number.isFinite(entry.Value)) parameters[entry.Id] = Number(entry.Value);
    return { id: newId(), kind: "pose", name: baseName, pose: { parameters, parts: {} } };
  }
  const source = (value.parameters && typeof value.parameters === "object" ? value.parameters : value) as Record<
    string,
    unknown
  >;
  const parameters = Object.fromEntries(
    Object.entries(source).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
    ),
  );
  if (!Object.keys(parameters).length) throw new TypeError("Unsupported file");
  const parts =
    value.parts && typeof value.parts === "object"
      ? Object.fromEntries(
          Object.entries(value.parts as Record<string, unknown>).filter(
            (entry): entry is [string, number] => typeof entry[1] === "number",
          ),
        )
      : {};
  return {
    id: newId(),
    kind: "pose",
    name: typeof value.name === "string" ? value.name : baseName,
    pose: { parameters, parts },
  };
}

/** Snapshot undo stack; callers record the state that existed before each commit. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private readonly limit = 200) {}
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  record(before: T) {
    this.past.push(structuredClone(before));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: T): T | undefined {
    const previous = this.past.pop();
    if (previous !== undefined) this.future.push(structuredClone(current));
    return previous;
  }
  redo(current: T): T | undefined {
    const next = this.future.pop();
    if (next !== undefined) this.past.push(structuredClone(current));
    return next;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
