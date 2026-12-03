// L3 — GEB
// Input: Official and provider player, ranking and card observations.
// Output: Public record DTOs and the game's five-minute online rule, valid only for fresh player observations.
// Pos: [Map](L2-2.md); game-record contracts shared by the browser and Worker.
// Effects/Dependencies: Pure region and freshness calculations; no I/O.
import type { CardGrowthIcons } from "./ui-marks";
import type { Locale } from "../i18n/locales";

export type GameRecordsRegion = "jp" | "tw" | "en" | "kr";

export const PLAYER_PROFILE_FRESH_MS = 60_000;
export const PLAYER_PROFILE_ONLINE_MS = 5 * 60_000;

/** The game treats a profile updated less than five minutes ago as online. */
export function playerProfilePresence(lastLoginAtMs: number | null, observedAtMs: number | null, now: number) {
  if (lastLoginAtMs == null || observedAtMs == null || now - observedAtMs >= PLAYER_PROFILE_FRESH_MS) return null;
  return now - lastLoginAtMs < PLAYER_PROFILE_ONLINE_MS ? "online" : "offline";
}

export const GAME_REGION_NAMES: Readonly<Record<GameRecordsRegion, string>> = { jp: "JP", tw: "TW/HK/MO", en: "EN Regions", kr: "KR" };

const PROFILE_REGIONS: Readonly<Record<string, GameRecordsRegion>> = { "2": "tw", "3": "en", "4": "kr", "5": "jp" };
/** The game's player IDs are 11 digits and the first names the region. */
export const profileRegion = (profileId: string): GameRecordsRegion | null =>
  /^[2-5]\d{10}$/u.test(profileId) ? PROFILE_REGIONS[profileId[0]!]! : null;

export interface GameProfileCardPageDto {
  page: number;
  imageUrl: string | null;
  sourceUrl: string | null;
  downloadUrl?: string | null;
}

export interface GameProfileCardDto {
  name: string | null;
  slot: number | null;
  thumbnailUrls: string[];
  /** Original 1-based positions, including empty pages; optional for older cached DTOs. */
  pages?: GameProfileCardPageDto[];
}

export interface SongRankingCardDto {
  slot: number;
  memberCardId: number | null;
  memberExp: number | null;
  memberAwakeCount: number | null;
  memberRank: number | null;
  supportCardId: number | null;
  supportExp: number | null;
  supportRank: number | null;
}

export interface SongRankingRowDto {
  rank: number;
  tied: boolean;
  playerId: string | null;
  profileId: string | null;
  name: string;
  rankExp: number | null;
  favoriteMemberCardId: number | null;
  /** Favourite-card growth from playerData, independent of the high-score deck. */
  favoriteMemberExp?: number | null;
  favoriteMemberAwakeCount?: number | null;
  favoriteMemberRank?: number | null;
  score: number | null;
  scoreExact?: string;
  deckId: number | null;
  deckName: string | null;
  totalPower: number | null;
  profileCard: GameProfileCardDto | null;
  cards: SongRankingCardDto[];
}

export interface GameRankingDto {
  region: GameRecordsRegion;
  provider?: "official";
  snapshotId?: string;
  observedAtMs?: number | null;
  fetchedAtMs: number | null;
  serverTimeMs: number | null;
  stale: boolean;
  rows: SongRankingRowDto[];
}

export interface SongRankingDto extends GameRankingDto {
  musicId: number;
}

/** A league ranking row: the song-ranking row plus Arena points. */
export interface ArenaRankingRowDto extends SongRankingRowDto {
  point: number;
}

export interface ArenaRankingDto extends Omit<GameRankingDto, "rows"> {
  seasonId: string;
  bandId: string;
  /** Inclusive one-based rank window of `rows`. */
  start: number;
  end: number;
  /** Players ranked on this league board. */
  maxRank: number | null;
  rows: ArenaRankingRowDto[];
}

export interface EventPointRankingDto extends Omit<ArenaRankingDto, "seasonId" | "bandId"> {
  eventId: string;
}

export interface EventPointSearchDto extends Omit<ArenaSearchDto, "seasonId" | "bandId"> {
  eventId: string;
}

/** A player found by profile ID across the board's `searchedTo` ranks; `row` is null when absent. */
export interface ArenaSearchDto {
  region: GameRecordsRegion;
  seasonId: string;
  bandId: string;
  profileId: string;
  searchedTo: number;
  observedAtMs: number;
  row: ArenaRankingRowDto | null;
}

export interface RankingPlayerMatchDto {
  rank: number;
  profileId: string | null;
  name: string;
  point: number;
}

/** ID or normalized username substring matches across the board's `searchedTo` ranks. */
export interface ArenaPlayerSearchDto extends Omit<ArenaSearchDto, "profileId" | "row"> {
  query: string;
  matches: RankingPlayerMatchDto[];
  nextCursor: number | null;
  complete?: boolean;
  retryAfter?: number | null;
}

export interface EventPointPlayerSearchDto extends Omit<ArenaPlayerSearchDto, "seasonId" | "bandId"> {
  eventId: string;
}

/** Players per rank tier, found by locating each tier's lowest point threshold on the board. */
export interface ArenaPopulationDto {
  region: GameRecordsRegion;
  seasonId: string;
  bandId: string;
  provider: "official";
  observedAtMs: number;
  snapshotId?: string;
  fetchedAtMs?: number;
  serverTimeMs?: number;
  stale?: boolean;
  maxRank: number | null;
  tiers: Array<{ threshold: number; count: number }>;
}

export interface EventChallengeDto {
  id: string;
  musicId: string;
  enabled: boolean;
  status: string;
  startAtMs: number | null;
  endAtMs: number | null;
  rewardRanks: number[];
}

export interface TrackedEventDto {
  id: string;
  startAtMs: number | null;
  endAtMs: number | null;
  status: string;
  pointRankingEnabled: boolean;
  pointRankingStatus: string;
  totalRankingEnabled?: boolean;
  totalRankingStatus?: string;
  challenges: EventChallengeDto[];
}

export interface EventTrackerDto {
  region: GameRecordsRegion;
  provider?: "official";
  serverTimeMs?: number | null;
  event: TrackedEventDto | null;
  fetchedAtMs: number | null;
  stale: boolean;
}

export interface EventRankSample {
  atMs: number;
  score: string | null;
}

export interface EventRankTimeline {
  samples: EventRankSample[];
  nextBefore: number | null;
}

export const EVENT_HISTORY_MILESTONES = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
] as const;

export interface EventRankMilestoneSample {
  atMs: number;
  scores: (string | null)[];
}

export interface EventRankMilestoneTimeline {
  samples: EventRankMilestoneSample[];
  nextBefore: number | null;
}

export interface EventRankingDto extends GameRankingDto {
  eventId: string;
  challengeId?: string;
}

export interface PlayerProfileDto {
  region: GameRecordsRegion;
  profileId: string;
  fetchedAtMs: number | null;
  serverTimeMs: number | null;
  stale: boolean;
  profile: {
    playerId?: string | null;
    name: string | null;
    level: number | null;
    rankExp: number | null;
    totalFavorite: number | null;
    totalFavoriteExact?: string | null;
    favoriteMemberCardMasterId?: string | null;
    favoriteMemberCard: {
      cardId: number | null;
      exp?: number | null;
      awakeCount: number | null;
      cardRank: number | null;
      liveSkillLevel: number | null;
      performanceSkillLevel: number | null;
    } | null;
    profileCard: GameProfileCardDto | null;
    lastUpdatedAtMs: number | null;
  };
}

export interface GameRecordsErrorDto {
  error: {
    kind: string;
    retryAfter: number | null;
    collectorStatus?: "disabled" | "not_configured" | "invalid_config";
  };
}

export type RankingCardCharacter = {
  characterName: unknown;
  englishName?: unknown;
  faceImage: string;
  bandId?: number;
};

export interface RankingCardArtwork {
  characterIds?: number[];
  cardType?: number;
  releasedAt?: number | number[];
  stat?: Record<string, number>;
  resolvedSkills?: Record<string, { skillName: unknown; icon?: string }[]>;
  server: "jp" | "intl";
  name: unknown;
  image: string;
  rarity: number;
  avatar: string;
  attributeIcon: string;
  rarityIcon: string;
  liveSkillIcon?: string;
  gekisoSkillIcon?: string;
  rankGroup: number;
  levelGroup: number;
}

export interface RankingCardCatalog {
  characters?: Record<string, RankingCardCharacter>;
  bands?: Record<string, { name: unknown; icon: string }>;
  growthIcons: CardGrowthIcons;
  defaultProfileCardImages?: Record<Locale, string>;
  member: Record<string, RankingCardArtwork>;
  support: Record<string, RankingCardArtwork>;
  playerLevels: Array<{ level: number; exp: number }>;
  memberLimits: Record<string, number>;
  supportLimits: Record<string, number>;
  levels: {
    member: Record<string, Array<{ level: number; exp: number }>>;
    support: Record<string, Array<{ level: number; exp: number }>>;
  };
}
