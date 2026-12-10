// L3 — GEB
// Input: Trial Master tables pinned to the event's own release.
// Output: Localized trial objectives and per-goal and per-level rewards.
// Pos: [Map](L2-2.md); event detail projection used by SSR and snapshots.
// Effects/Dependencies: Reads verified staged or local release inputs; captures the compact projection for replay.
import type { StaticCatalogRelease } from "../lib/static-catalog-source";
import { fetchStaticReleaseEntry, fetchStaticReleaseJson, hasLocalStaticCatalog } from "../lib/static-catalog-source";
import type { EntityPayload } from "../lib/entity-graph";
import { TEXT_LOCALES } from "../lib/localized-text";
import { hasStagedArenaInputs, stagedArenaMaster } from "./arena-master-inputs";
import { staticBuildJson } from "./static-input-store";

const trialTypes = ["", "score", "life", "judgement", "combo", "battle", "gekisou_just_single_line",
  "gekisou_combo_single_line", "gekisou_luck_single_line"];
// MasterLiveJudgementSprite display IDs.
const judgements = ["", "PERFECT", "GREAT", "GOOD", "BAD", "MISS", "JUST"];
const difficulties = ["easy", "normal", "hard", "expert", "master"];
const gekisoMissions = new Set([123, 160, 161, 162]);
const textFields = ["_japanese", "_english", "_traditionalChinese", "_simplifiedChinese", "_korean"] as const;
const numberFormats = TEXT_LOCALES.map(locale => new Intl.NumberFormat(locale));

type Text = string[];
type Row = { _id: number };
type NativeText = { _id: string } & Record<typeof textFields[number], string>;
type NativeGoal = Row & {
  _eventId: number;
  _missionType: number;
  _descriptionTextId: string;
  _level: number;
  _tryType: number;
  _achievementCount: number;
  _isEx: boolean;
  _isTryMusicOnly: boolean;
  _isAssistDisallowed: boolean;
  _useMusicDifficulty: boolean;
  _musicDifficulty: number;
  _musicLevel: number;
  _liveMusicType?: number;
  _notesJudgement: number;
  _bandId: number;
  _missionRewardIds: number[];
  _rewardEventPoint: number;
};
type NativeLevel = Row & { _eventId: number; _level: number; _rewardIds: number[] };
type NativeReward = Row & { _resourceType: number; _resourceId: number; _resourceCount: number };
type NamedResource = Row & { _nameTextId: string };
type NativeBand = Row & { _nameTextID: string };

type TrialReward = { name: Text; count: number; href: string };
type TrialGoal = {
  title: Text;
  condition: Text;
  mode: "live" | "trial" | "gekiso";
  targetScore?: number;
  songRules?: { minimumDifficulty: number; minimumLevel: number; bandId: number };
  restrictions: Text[];
  points: number;
  rewards: TrialReward[];
};
export type TrialObjectives = {
  unlockLevel?: number;
  levels: { level: number; ex: boolean; goals: TrialGoal[]; rewards: TrialReward[] }[];
};

async function readMaster<T>(pin: StaticCatalogRelease, table: string): Promise<T[]> {
  let document: unknown = null;
  if (hasLocalStaticCatalog(pin.server)) {
    const file = `objects/master/${table}.json`;
    if (await fetchStaticReleaseEntry(file, pin.server, pin))
      document = await fetchStaticReleaseJson(file, pin.server, pin);
  } else if (hasStagedArenaInputs()) {
    document = await stagedArenaMaster(pin, table);
  }
  if (document == null) return [];
  const rows = (document as { _allData: unknown })._allData;
  if (!Array.isArray(rows)) throw new Error(`Invalid trial Master table: ${table}`);
  return rows as T[];
}

const index = <T extends Row>(rows: T[]) => new Map(rows.map(row => [row._id, row]));

export function trialObjectivesForEntity(pin: StaticCatalogRelease, payload: EntityPayload) {
  if (payload.resource !== "events" || payload.item.eventType !== 2 || (pin.server !== "jp" && pin.server !== "intl"))
    return null;
  return staticTrialObjectives(pin, Number(payload.id));
}

export function staticTrialObjectives(pin: StaticCatalogRelease, event: number): Promise<TrialObjectives | null> {
  return staticBuildJson(`event-trial-objectives-v3:${pin.server}:${pin.releaseId}:${pin.sourceId}:${event}`, "native-catalog", async () => {
    const goals = (await readMaster<NativeGoal>(pin, "MasterTryMission"))
      .filter(row => row._eventId === event)
      .sort((a, b) => a._level - b._level || a._tryType - b._tryType);
    if (!goals.length) return null;
    const [levelRows, missionRewards, levelRewards, textRows, items, degrees, bands] = await Promise.all([
      readMaster<NativeLevel>(pin, "MasterTryLevelReward"),
      readMaster<NativeReward>(pin, "MasterMissionReward").then(index),
      readMaster<NativeReward>(pin, "MasterReward").then(index),
      readMaster<NativeText>(pin, "MasterText"),
      readMaster<NamedResource>(pin, "MasterItem").then(index),
      readMaster<NamedResource>(pin, "MasterDegree").then(index),
      readMaster<NativeBand>(pin, "MasterBand").then(index),
    ]);
    const texts = new Map(textRows.map(row => [row._id, row]));
    const text = (id: string | undefined): Text => {
      const row = id ? texts.get(id) : undefined;
      return textFields.map(field => row?.[field]?.replace(/\s+/gu, " ").trim() ?? "");
    };
    const levelRewardIds = new Map(levelRows.filter(row => row._eventId === event).map(row => [row._level, row._rewardIds]));
    const rewards = (ids: number[], table: ReadonlyMap<number, NativeReward>): TrialReward[] => ids.map(id => {
      const reward = table.get(id);
      if (!reward) throw new Error(`Unresolved trial reward for ${pin.server} event ${event}: ${id}`);
      const item = reward._resourceType === 1;
      const resource = item ? items.get(reward._resourceId) : reward._resourceType === 17 ? degrees.get(reward._resourceId) : undefined;
      if (!resource) throw new Error(`Unresolved trial reward resource ${reward._resourceType}:${reward._resourceId}`);
      return {
        name: text(resource._nameTextId),
        count: reward._resourceCount,
        href: item ? `/catalog/items?item=${resource._id}` : `/catalog/stickers?sticker=${resource._id}`,
      };
    });
    const levels = new Map<number, TrialObjectives["levels"][number]>();
    const normalMax = new Map<number, number>();
    for (const row of goals) {
      if (!row._isEx) normalMax.set(row._tryType, row._level);
      const level = levels.get(row._level) ?? {
        level: row._level, ex: row._isEx, goals: [], rewards: rewards(levelRewardIds.get(row._level) ?? [], levelRewards),
      };
      const template = text(row._descriptionTextId);
      if (!template.some(Boolean)) throw new Error(`Unresolved trial description: ${row._descriptionTextId}`);
      const judgement = judgements[row._notesJudgement];
      if (!judgement && template.some(line => line.includes("{NotesJudgement}")))
        throw new Error(`Unresolved trial judgement: ${row._notesJudgement}`);
      const condition = template.map((line, language) => line
        .replaceAll("{AchievementCount}", numberFormats[language]!.format(row._achievementCount))
        .replaceAll("{NotesJudgement}", judgement ?? ""));
      const restrictions: Text[] = [];
      if (row._useMusicDifficulty) {
        const names = text(`ui_difficulty_${difficulties[row._musicDifficulty]}`);
        restrictions.push(text("ui_try_mission_difficulty_format").map((format, language) =>
          format.replace("{0}or", "{0} or").replace("{0}", names[language] ?? "")));
      }
      if (row._musicLevel)
        restrictions.push(text("ui_try_mission_music_level_format").map(format => format.replace("{0}", String(row._musicLevel))));
      if (row._bandId) {
        const band = text(bands.get(row._bandId)?._nameTextID);
        restrictions.push(text("ui_try_mission_condition_music_prefix").map((prefix, language) =>
          band[language] ? `${prefix} ${band[language]}`.trim() : ""));
      }
      if (row._isAssistDisallowed) restrictions.push(text("ui_try_mission_assist_disallowed"));
      level.goals.push({
        title: text(`ui_try_type_${trialTypes[row._tryType]}`), condition,
        mode: row._isTryMusicOnly ? "trial" : gekisoMissions.has(row._missionType) ? "gekiso" : "live",
        ...(row._tryType === 1 && !row._isTryMusicOnly && !row._liveMusicType && !restrictions.length && row._achievementCount > 0
          ? { targetScore: row._achievementCount } : {}),
        ...(row._isTryMusicOnly ? { songRules: {
          minimumDifficulty: row._useMusicDifficulty ? row._musicDifficulty : 0,
          minimumLevel: row._musicLevel,
          bandId: row._bandId,
        } } : {}),
        restrictions, points: row._rewardEventPoint, rewards: rewards(row._missionRewardIds, missionRewards),
      });
      levels.set(row._level, level);
    }
    const normalLevels = new Set(normalMax.values());
    const unlockLevel = goals.some(row => row._isEx) && normalLevels.size === 1 ? [...normalLevels][0] : undefined;
    return { ...(unlockLevel === undefined ? {} : { unlockLevel }), levels: [...levels.values()] };
  });
}
