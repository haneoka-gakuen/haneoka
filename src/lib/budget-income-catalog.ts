// L3 — GEB
// Input: Release-pinned game tables, published event, pass and login entities, and game notices.
// Output: Dated free-star rules and the labels and links used by the budget editor.
// Pos: [Map](L2-2.md) · spending budget.
// Effects/Dependencies: Build-time reads only. Retains claim IDs from earlier saved budgets.
import type { Locale } from "../i18n/locales";
import { announcementPageData } from "../server/announcement-page-data";
import { budgetDayStart, budgetGameDay } from "./budget-gacha-goal";
import { contentPublished } from "./content-publication";
import type { DailyIncome, IncomeAnnouncement, IncomeCatalog } from "./budget-income";
import { resolveLocalizedText } from "./localized-text";
import { asRecord, fetchStaticCatalog, type StaticCatalogRelease } from "./static-catalog-source";

type Row = Record<string, unknown>;
type Server = "jp" | "intl";
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value : []);
const name = (value: unknown, locale: Locale) => resolveLocalizedText(value, locale).text;
const mark = (value: unknown) => {
  const stamp = Array.isArray(value) ? value.find((at) => at > 0) : value;
  return typeof stamp === "number" && stamp > 0 ? stamp : undefined;
};
// The original releases opened on September 24. Some recurring Master rows use January 1 as their start.
const launchDay = "2026-09-24";
const starAmount = (rewards: unknown) =>
  rows(rewards).reduce((sum, row) => row.resourceType === 1 && row.resourceId === 1 ? sum + Number(row.count) : sum, 0);

const legacyIds: Record<Server, Record<string, string>> = {
  jp: {
    "event:7": "light-through-my-fingers",
    "pass:season-12:10": "light-through-my-fingers-pass",
    "notice:110": "maintenance-120",
    "notice:113": "issues-110",
    "notice:87": "abracadabra-missions",
  },
  intl: {
    "event:6": "maru-points",
    "event:7": "light-points",
    "pass:season-11:10": "maru-pass-lv10",
    "pass:season-12:10": "light-pass-lv10",
    ...Object.fromEntries([2, 5, 10, 15].flatMap((level) => [
      [`pass:season-7:${level}`, `season-1-pass-lv${level}`],
      [`pass:season-13:${level}`, `season-2-pass-lv${level}`],
    ])),
    "login:12": "mygo-kobe-login",
    ...Object.fromEntries(Array.from({ length: 7 }, (_, i) =>
      [`story:eventstory_10_0${i + 1}`, `maru-story-${1001 + i}`])),
    "story:anotherstory_10989": "maru-story-1008",
    "story:anotherstory_10990": "maru-story-1009",
    "notice:2251799813785325": "maintenance-120",
    "notice:2251799813785324": "issues-110",
  },
};

// Gift-box grants and completion bonuses have no Master reward rows.
// Each record links to the notice that specifies its grant and claim window.
const noticeRewards = {
  jp: [
    [[110], "2026-11-28T17:30:00+09:00", "2026-12-06T23:59:59+09:00", 800, "claim"],
    [[113], "2026-11-27T20:00:00+09:00", "2026-12-04T23:59:59+09:00", 500, "claim"],
    [[87], "2026-10-31T15:00:00+09:00", "2026-12-04T14:59:59+09:00", 100, "mission"],
  ],
  intl: [
    [[2251799813785325, 79, 4503599627470570], "2026-11-27T20:00:00+09:00", "2026-12-04T23:59:59+09:00", 100, "claim"],
    [[2251799813785324, 78, 4503599627470569], "2026-11-27T20:00:00+09:00", "2026-12-04T23:59:59+09:00", 500, "claim"],
  ],
} as const;

async function noticeCampaigns(server: Server, locale: Locale): Promise<IncomeAnnouncement[]> {
  const { entries } = await announcementPageData(server, locale);
  const titles = new Map(entries.map((entry) => [entry.id, entry.title]));
  return noticeRewards[server].flatMap(([ids, from, through, amount, condition]) => {
    const id = ids.find((id) => titles.has(id));
    const title = id === undefined ? undefined : titles.get(id);
    return title ? [{
      id: `notice:${ids[0]}`, title, source: `/${server}/${locale}/announcements/${id}/`,
      startsAt: Date.parse(from), endsAt: Date.parse(through), condition, tiers: [{ threshold: 1, amount }],
    }] : [];
  });
}

function achievementTiers(event: Row) {
  const totals = new Map<number, number>();
  for (const row of rows(event.rewards)) {
    if (row.sourceTable !== "MasterEventAchievementReward" || row.resourceType !== 1 || row.resourceId !== 1) continue;
    const threshold = Number(asRecord(row.raw)?._eventPoint);
    const amount = Number(row.resourceCount);
    if (threshold > 0 && amount > 0) totals.set(threshold, (totals.get(threshold) ?? 0) + amount);
  }
  return [...totals].sort(([a], [b]) => a - b).map(([threshold, amount]) => ({ threshold, amount }));
}

export async function buildBudgetIncome(
  server: Server,
  locale: Locale,
  release: StaticCatalogRelease,
  events: Row[],
  passes: ReadonlyMap<string, Row>,
  logins: Row[],
  now: number,
): Promise<IncomeCatalog> {
  const [missionCatalog, items, notices] = await Promise.all([
    fetchStaticCatalog("missions", server, release),
    fetchStaticCatalog("items", server, release),
    noticeCampaigns(server, locale),
  ]);
  const gameDay = (at: number) => budgetGameDay(server, at);
  const firstRewardDay = (at: number) => {
    const day = gameDay(at);
    return day < launchDay ? launchDay : day;
  };
  const base = `/${server}/${locale}`;
  const daily = Object.values(asRecord(asRecord(missionCatalog)?.entries) ?? {}).flatMap((value): DailyIncome[] => {
    const row = asRecord(value);
    if (row?.kind !== "regular-mission" || row.category !== 1 || !contentPublished(row, now)) return [];
    const id = row.missionType === 2 ? "dailyMissions" : row.missionType === 114 ? "dailyLb" : undefined;
    const title = name(row.title, locale);
    const amount = starAmount(row.rewards);
    const start = mark(row.startAt), end = mark(row.endAt);
    if (!id || !title || amount <= 0 || start === undefined) return [];
    return [{
      id, title, amount, source: `${base}/missions/${row.id}/`,
      startDay: firstRewardDay(start),
      endDay: end === undefined ? undefined : gameDay(end),
    }];
  });
  const campaigns: IncomeAnnouncement[] = [...notices];
  let startDash: IncomeCatalog["startDash"];
  for (const row of logins) {
    if (row.premium || row.comeback) continue;
    const title = name(row.title, locale);
    const startsAt = mark(row.startAt), endsAt = mark(row.endAt);
    if (!title || startsAt === undefined) continue;
    const slots = rows(row.rewards);
    const rewards = Map.groupBy(slots, (slot) => `${slot.sheet}:${slot.day}`);
    const days = [...rewards.values()].map((entries) => ({
      sheet: entries[0].sheet, day: Number(entries[0].day), amount: starAmount(entries.map((entry) => entry.reward)),
    }));
    const value = days[0]?.amount ?? 0;
    const source = `${base}/login-campaigns/${row.id}/`;
    if (server === "intl" && row.id === "2" && !row.recurring) {
      days.sort((a, b) => a.day - b.day);
      if (days.every((slot, i) => slot.sheet === 1 && slot.day === i + 1 && Number.isSafeInteger(slot.amount) && slot.amount >= 0) &&
          days.some((slot) => slot.amount > 0)) {
        startDash = { title, source, startsAt: Math.max(startsAt, budgetDayStart(server, launchDay)), endsAt,
          slots: days.map(({ day, amount }) => ({ day, amount })) };
      }
    } else if (value > 0 && row.recurring && days.every((slot) => slot.amount === value)) {
      daily.unshift({
        id: "regularLogin", title, amount: value, source,
        startDay: firstRewardDay(startsAt), endDay: endsAt === undefined ? undefined : gameDay(endsAt),
      });
    } else if (endsAt !== undefined && days.length === 1 && days[0].day === 1 && value > 0) {
      campaigns.push({
        id: `login:${row.id}`, title, source, condition: "claim", startsAt, endsAt,
        tiers: [{ threshold: 1, amount: value }],
      });
    }
  }
  for (const event of events) {
    const startsAt = mark(event.startAt), endsAt = mark(event.endAt);
    const tiers = achievementTiers(event);
    const title = name(event.title, locale);
    if (!title || startsAt === undefined || endsAt === undefined) continue;
    const source = `${base}/events/${event.id}/`;
    if (tiers.length) {
      campaigns.push({ id: `event:${event.id}`, title, source, condition: "points", startsAt, endsAt, tiers });
    }
    for (const episode of rows(asRecord(event.story)?.episodes)) {
      const tracks = new Map(rows(episode.rewardTracks).map((track) => [
        track.kind, rows(track.rewards).reduce((sum, grant) => grant.resourceType === 1 && grant.resourceId === 1
          ? sum + Number(grant.resourceCount) : sum, 0),
      ]));
      const afterAmount = tracks.get("story") ?? 0;
      const amount = tracks.get("event") ?? afterAmount;
      const episodeTitle = name(episode.title, locale);
      if (!episodeTitle || !episode.storyId || !(amount > 0 || afterAmount > 0)) continue;
      campaigns.push({
        id: `story:${episode.storyId}`, title: episodeTitle, source, condition: "story", startsAt,
        tiers: [{ threshold: 1, amount }],
        story: { eventTitle: title, eventEndsAt: endsAt, unlockPoints: Number(episode.eventPoint), afterAmount },
      });
    }
  }
  for (const [id, pass] of passes) {
    if (pass.kind !== "season-pass") continue;
    const startsAt = mark(pass.startAt), endsAt = mark(pass.endAt);
    const title = name(pass.title, locale);
    if (!title || startsAt === undefined || endsAt === undefined) continue;
    for (const level of rows(pass.levels)) {
      const amount = starAmount(level.rewards);
      if (level.premium || amount <= 0) continue;
      campaigns.push({
        id: `pass:${id}:${level.level}`, title, source: `${base}/passes/${id}/`,
        condition: "level", startsAt, endsAt, level: Number(level.level), tiers: [{ threshold: 1, amount }],
      });
    }
  }
  const stampRows = rows(asRecord(asRecord(items)?.rewards)?.MasterLiveStamp);
  const stampSteps = Map.groupBy(stampRows, (row) => Number(asRecord(row.raw)?._dayNo));
  const slots = [...stampSteps].flatMap(([step, rewards]) => {
    const stars = rewards.filter((row) => row.resourceType === 1 && row.resourceId === 1);
    const amount = Number(stars[0]?.resourceCount);
    if (!Number.isSafeInteger(step) || step <= 0 || stars.length !== 1 || !Number.isSafeInteger(amount) || amount <= 0) return [];
    return [{ step, amount, optional: rewards.length > 1 }];
  }).sort((a, b) => a.step - b.step);
  return {
    daily,
    startDash,
    stamps: slots.length ? { slots, source: `${base}/items/1/` } : undefined,
    campaigns: campaigns.sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity) || b.startsAt - a.startsAt),
    legacyIds: legacyIds[server],
  };
}
