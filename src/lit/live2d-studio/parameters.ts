// L3 — GEB
// Input: Cubism parameter and part ids, motion and expression names, interface locale.
// Output: parameter groups, readable labels, XY pad pairs, mirror mapping and clip names.
// Pos: [Map](../L2-2.md); Live2D studio vocabulary shared by every workspace panel.
// Effects/Dependencies: reads the public message catalog only.
import { uiText } from "../shared/catalog";

export const PARAMETER_GROUPS = [
  "head",
  "eyes",
  "brows",
  "mouth",
  "face",
  "body",
  "arms",
  "hands",
  "legs",
  "hair",
  "clothes",
  "instrument",
  "other",
] as const;
export type ParameterGroup = (typeof PARAMETER_GROUPS)[number];

const GROUP_RULES: readonly [ParameterGroup, RegExp][] = [
  ["brows", /brow/],
  ["eyes", /eye|pupil|lash|highlight/],
  ["mouth", /mouth|teeth|tooth|tongue|lip/],
  ["face", /cheek|tear|sweat|blush|face|pale|shadow|shy|heart|mark|effect/],
  ["head", /^param_?angle_?[xyz]|^param_?angle[xyz]|head|neck/],
  ["hands", /hand|finger|wrist|pick/],
  ["arms", /arm|elbow|shoulder/],
  ["legs", /leg|foot|knee|thigh/],
  ["hair", /hair|ahoge|bang/],
  ["clothes", /skirt|ribbon|tie|cloth|coat|hat|cap|acce|sleeve|button|frill|bag|glass/],
  ["instrument", /guitar|bass|drum|key|mic|instrument|note|stick|string/],
  ["body", /body|breath|waist|chest|bust|koshi|position/],
];

export function parameterGroup(id: string): ParameterGroup {
  const value = id.toLowerCase();
  return GROUP_RULES.find(([, rule]) => rule.test(value))?.[0] ?? "other";
}

const studio = (locale: string, key: string) => uiText(locale, `media.models.studio.${key}`);

/** Standard Cubism ids get a phrase; anything else keeps its id split into words. */
const LABEL_RULES: readonly [RegExp, string, string][] = [
  [/^Param_?Angle_?X$/i, "head", "leftRight"],
  [/^Param_?Angle_?Y$/i, "head", "upDown"],
  [/^Param_?Angle_?Z$/i, "head", "tilt"],
  [/^Param_?Body_?Angle_?X$/i, "body", "leftRight"],
  [/^Param_?Body_?Angle_?(Y|updown)$/i, "body", "upDown"],
  [/^Param_?Body_?Angle_?Z$/i, "body", "tilt"],
  [/^Param_?Eye_?L_?Open$/i, "leftEye", "open"],
  [/^Param_?Eye_?R_?Open$/i, "rightEye", "open"],
  [/^Param_?Eye_?L_?Smile$/i, "leftEye", "smile"],
  [/^Param_?Eye_?R_?Smile$/i, "rightEye", "smile"],
  [/^Param_?Eye_?Ball_?X$/i, "gaze", "leftRight"],
  [/^Param_?Eye_?Ball_?Y$/i, "gaze", "upDown"],
  [/^Param_?Brow_?L_?Y$/i, "leftBrow", "height"],
  [/^Param_?Brow_?R_?Y$/i, "rightBrow", "height"],
  [/^Param_?Brow_?L_?X$/i, "leftBrow", "leftRight"],
  [/^Param_?Brow_?R_?X$/i, "rightBrow", "leftRight"],
  [/^Param_?Brow_?L_?Angle$/i, "leftBrow", "angle"],
  [/^Param_?Brow_?R_?Angle$/i, "rightBrow", "angle"],
  [/^Param_?Brow_?L_?Form$/i, "leftBrow", "shape"],
  [/^Param_?Brow_?R_?Form$/i, "rightBrow", "shape"],
  [/^Param_?Mouth_?Form/i, "mouth", "shape"],
  [/^Param_?Mouth_?Open_?Y$/i, "mouth", "open"],
  [/^Param_?Cheek$/i, "cheeks", "blush"],
  [/^Param_?Breath$/i, "body", "breath"],
  [/^Param_?Shoulder_?L$/i, "leftShoulder", "raise"],
  [/^Param_?Shoulder_?R$/i, "rightShoulder", "raise"],
  [/^param_?Arm_?L_?01$/i, "leftArm", "raise"],
  [/^param_?Arm_?R_?01$/i, "rightArm", "raise"],
  [/^param_?Arm_?L_?02$/i, "leftArm", "bend"],
  [/^param_?Arm_?R_?02$/i, "rightArm", "bend"],
  [/^Param_?Hair_?Front$/i, "frontHair", "sway"],
  [/^Param_?Hair_?Side$/i, "sideHair", "sway"],
  [/^Param_?Hair_?Back$/i, "backHair", "sway"],
];

export function parameterLabel(id: string, locale: string): string {
  const match = LABEL_RULES.find(([rule]) => rule.test(id));
  if (match) return `${studio(locale, `subjects.${match[1]}`)} ${studio(locale, `axes.${match[2]}`)}`;
  return humanize(id);
}

function humanize(id: string): string {
  return (
    id
      .replace(/^(param|part)_?/i, "")
      .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
      .replace(/_/g, " ")
      .trim() || id
  );
}

export const partLabel = (id: string) => humanize(id);

export interface PadDefinition {
  key: string;
  label: string;
  x: readonly string[];
  y: readonly string[];
}

export const PAD_DEFINITIONS: readonly PadDefinition[] = [
  { key: "head", label: "pads.head", x: ["ParamAngleX", "PARAM_ANGLE_X"], y: ["ParamAngleY", "PARAM_ANGLE_Y"] },
  {
    key: "gaze",
    label: "pads.gaze",
    x: ["ParamEyeBallX", "PARAM_EYE_BALL_X"],
    y: ["ParamEyeBallY", "PARAM_EYE_BALL_Y"],
  },
  { key: "browL", label: "pads.browLeft", x: ["ParamBrowLX", "PARAM_BROW_L_X"], y: ["ParamBrowLY", "PARAM_BROW_L_Y"] },
  { key: "browR", label: "pads.browRight", x: ["ParamBrowRX", "PARAM_BROW_R_X"], y: ["ParamBrowRY", "PARAM_BROW_R_Y"] },
  {
    key: "mouth",
    label: "pads.mouth",
    x: ["ParamMouthForm", "PARAM_MOUTH_FORM"],
    y: ["ParamMouthOpenY", "PARAM_MOUTH_OPEN_Y"],
  },
  {
    key: "body",
    label: "pads.body",
    x: ["ParamBodyAngleX", "PARAM_BODY_ANGLE_X"],
    y: ["ParamBodyAngleupdown", "ParamBodyAngleY", "PARAM_BODY_ANGLE_Y"],
  },
  { key: "armR", label: "pads.handRight", x: ["paramArmR01", "ParamArmR01"], y: ["paramArmR02", "ParamArmR02"] },
  { key: "armL", label: "pads.handLeft", x: ["paramArmL01", "ParamArmL01"], y: ["paramArmL02", "ParamArmL02"] },
];

/** Horizontal axes flip sign around their default when mirrored. */
const MIRRORED_AXES =
  /^Param_?(Angle_?[XZ]|Body_?Angle_?[XZ]|Body_?Position_?X|Eye_?Ball_?X)$|^PARAM_(ANGLE|BODY_ANGLE)_[XZ]$|^PARAM_EYE_BALL_X$/i;

/** Left/right counterpart of an id, or the id itself when it has no side. */
export function mirrorPartner(id: string, ids: ReadonlyMap<string, string>): string {
  for (let index = 0; index < id.length; index += 1) {
    const side = id[index];
    if (!/[LRlr]/.test(side)) continue;
    const before = id[index - 1] ?? "_";
    const after = id[index + 1] ?? "_";
    if (!/[a-z0-9_]/.test(before) || !/[A-Z0-9_]/.test(after)) continue;
    const swapped = { L: "R", R: "L", l: "r", r: "l" }[side as "L"];
    const candidate = `${id.slice(0, index)}${swapped}${id.slice(index + 1)}`;
    const found = ids.get(candidate.toLowerCase());
    if (found && found !== id) return found;
  }
  return id;
}

export function mirrorValues(
  values: Readonly<Record<string, number>>,
  defaults: ReadonlyMap<string, { minimum: number; maximum: number; defaultValue: number }>,
): Record<string, number> {
  const ids = new Map([...defaults.keys()].map((id) => [id.toLowerCase(), id]));
  const mirrored: Record<string, number> = {};
  for (const [id, value] of Object.entries(values)) {
    const partner = mirrorPartner(id, ids);
    const range = defaults.get(partner);
    const next = MIRRORED_AXES.test(id) && range ? 2 * range.defaultValue - value : value;
    mirrored[partner] = range ? Math.min(range.maximum, Math.max(range.minimum, next)) : next;
  }
  return mirrored;
}

const CLIP_WORDS = new Set([
  "absent",
  "action",
  "amazed",
  "angry",
  "blush",
  "bsmile",
  "bye",
  "check",
  "confrict",
  "cry",
  "denial",
  "dispair",
  "envy",
  "finish",
  "grinning",
  "haruhikage",
  "hatred",
  "heart",
  "idle",
  "join",
  "kime",
  "look",
  "maskoff",
  "nervous",
  "nod",
  "note",
  "pain",
  "pale",
  "play",
  "question",
  "sad",
  "salk",
  "sdeprecate",
  "serious",
  "shadow",
  "shy",
  "sing",
  "smile",
  "smirk",
  "sneer",
  "spin",
  "surprised",
  "thinking",
  "upset",
  "wink",
]);

export interface ClipName {
  /** Shared base without the facing suffix, e.g. `mtn_idle01`. */
  base: string;
  facing: "L" | "C" | "R" | "";
  word: string;
  number: string;
}

export function parseClipName(name: string): ClipName {
  const facing = /_([LCR])$/.exec(name)?.[1] as ClipName["facing"] | undefined;
  const base = facing ? name.slice(0, -2) : name;
  const match = /^(?:mtn|exp)_([a-z]+)_?(\d*(?:_\d+)?)$/i.exec(base);
  return { base, facing: facing ?? "", word: match?.[1]?.toLowerCase() ?? "", number: match?.[2] ?? "" };
}

/** Readable motion or expression label; numbering only when the word repeats. */
export function clipLabel(name: string, locale: string, repeated: boolean): string {
  const parsed = parseClipName(name);
  if (!CLIP_WORDS.has(parsed.word)) return parsed.base.replace(/^(mtn|exp)_/, "");
  const word = studio(locale, `clips.${parsed.word}`);
  if (!repeated) return word;
  const number = parsed.number.replace(/^0+(?=\d)/, "").replace(/_0*/g, "-");
  return number ? `${word} ${number}` : word;
}
