// L3 — GEB
// Input: Original Cubism parameter IDs.
// Output: Parameter groups, XY pad pairs and mirror mapping.
// Pos: [Map](../L2-2.md); Live2D studio vocabulary shared by every workspace panel.
// Effects/Dependencies: Pure ID matching, independent of locale.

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

export interface PadDefinition {
  key: string;
  x: readonly string[];
  y: readonly string[];
}

export const PAD_DEFINITIONS: readonly PadDefinition[] = [
  { key: "head", x: ["ParamAngleX", "PARAM_ANGLE_X"], y: ["ParamAngleY", "PARAM_ANGLE_Y"] },
  {
    key: "gaze",
    x: ["ParamEyeBallX", "PARAM_EYE_BALL_X"],
    y: ["ParamEyeBallY", "PARAM_EYE_BALL_Y"],
  },
  { key: "browL", x: ["ParamBrowLX", "PARAM_BROW_L_X"], y: ["ParamBrowLY", "PARAM_BROW_L_Y"] },
  { key: "browR", x: ["ParamBrowRX", "PARAM_BROW_R_X"], y: ["ParamBrowRY", "PARAM_BROW_R_Y"] },
  {
    key: "mouth",
    x: ["ParamMouthForm", "PARAM_MOUTH_FORM"],
    y: ["ParamMouthOpenY", "PARAM_MOUTH_OPEN_Y"],
  },
  {
    key: "body",
    x: ["ParamBodyAngleX", "PARAM_BODY_ANGLE_X"],
    y: ["ParamBodyAngleupdown", "ParamBodyAngleY", "PARAM_BODY_ANGLE_Y"],
  },
  { key: "armR", x: ["paramArmR01", "ParamArmR01"], y: ["paramArmR02", "ParamArmR02"] },
  { key: "armL", x: ["paramArmL01", "ParamArmL01"], y: ["paramArmL02", "ParamArmL02"] },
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
