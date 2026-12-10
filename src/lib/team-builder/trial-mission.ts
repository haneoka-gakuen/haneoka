// L3 — GEB
// Input: MasterTryMission rows from the event's pinned release.
// Output: Chart restrictions and an objective for native trial replay.
// Pos: [Map](L2-2.md); shared trial data and request vocabulary.
// Effects/Dependencies: Pure, with no guessed conditions for unknown mission codes.

const kinds = ["score", "life", "judgement", "combo", "gekiso-score", "just", "gekiso-combo", "luck"] as const;
const missionTypes = [99, 156, 157, 158, 123, 160, 161, 162] as const;
const grades = [0, 5, 4, 3, 2, 1, 6] as const;

export type TrialObjectiveKind = (typeof kinds)[number];
export interface TrialObjective {
  kind: TrialObjectiveKind;
  target: number;
  judgement?: number;
  fullCombo?: true;
}
export interface TrialMission {
  id: number;
  eventId: number;
  level: number;
  ex: boolean;
  mode: "live" | "trial" | "gekiso";
  minimumDifficulty: number;
  minimumLevel: number;
  bandId: number;
  musicType: number;
  objective: TrialObjective;
}

export function trialMissions(value: unknown): TrialMission[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => {
    if (!row || typeof row !== "object") return [];
    const raw = (key: string) => row[key] ?? row[`_${key}`];
    const number = (key: string) => Number(raw(key) ?? 0);
    const type = number("tryType") - 1;
    const kind = kinds[type];
    const mission = number("missionType");
    const fullCombo = kind === "combo" && mission === 77;
    if (!kind || (!fullCombo && mission !== missionTypes[type])) return [];
    const id = number("id"), eventId = number("eventId"), level = number("level");
    const target = number("achievementCount");
    const judgement = kind === "judgement" ? grades[number("notesJudgement")] : undefined;
    const minimumDifficulty = raw("useMusicDifficulty") ? number("musicDifficulty") : 0;
    const minimumLevel = number("musicLevel"), bandId = number("bandId"), musicType = number("liveMusicType");
    if (![id, eventId, level].every(n => Number.isSafeInteger(n) && n > 0) ||
        ![target, minimumDifficulty, minimumLevel, bandId, musicType].every(n => Number.isSafeInteger(n) && n >= 0) ||
        (kind === "judgement" && !judgement)) return [];
    return [{
      id, eventId, level, ex: raw("isEx") === true,
      mode: type >= 4 ? "gekiso" : raw("isTryMusicOnly") ? "trial" : "live",
      minimumDifficulty, minimumLevel, bandId, musicType,
      objective: { kind, target, ...(judgement ? { judgement } : {}), ...(fullCombo ? { fullCombo: true as const } : {}) },
    }];
  });
}
