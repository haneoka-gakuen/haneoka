// L3 — GEB
// Input: Release-pinned game tables, published event, pass and login entities, and game notices.
// Output: Dated free-star rules and the labels and links used by the budget editor.
// Pos: [Map](L2-2.md), spending budget.
// Effects/Dependencies: Build-time reads only. Retains claim IDs from earlier saved budgets.
import type { Locale } from "../i18n/locales";
import { serverText } from "../i18n/server";
import { announcementPageData } from "../server/announcement-page-data";
import { budgetLaunchDay as launchDay, budgetDayStart, budgetGameDay } from "./budget-gacha-goal";
import { contentPublished } from "./content-publication";
import type { DailyIncome, IncomeAnnouncement, IncomeCatalog } from "./budget-income";
import { resolveLocalizedText } from "./localized-text";
import { joinNatural } from "./natural-text";
import { asRecord, fetchStaticCatalog, type StaticCatalogRelease } from "./static-catalog-source";

type Row = Record<string, unknown>;
type Server = "jp" | "intl";
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value : []);
const name = (value: unknown, locale: Locale) => resolveLocalizedText(value, locale).text;
const mark = (value: unknown) => {
  const stamp = Array.isArray(value) ? value.find((at) => at > 0) : value;
  return typeof stamp === "number" && stamp > 0 ? stamp : undefined;
};
const starAmount = (rewards: unknown) =>
  rows(rewards).reduce(
    (sum, row) => (row.resourceType === 1 && row.resourceId === 1 ? sum + Number(row.count) : sum),
    0,
  );

import legacyIds from "./budget-legacy.json" with { type: "json" };
// Only count explicitly dated distributions and mission completion rewards.
// Shop prices, draw costs and undated mentions of Stars are not income.
async function noticeCampaigns(server: Server, locale: Locale): Promise<IncomeAnnouncement[]> {
  const native = server === "jp" ? "ja" : "zh-TW";
  const [source, localized] = await Promise.all([
    announcementPageData(server, native),
    announcementPageData(server, locale),
  ]);
  const result: IncomeAnnouncement[] = [];
  const stamp = (s: string, end = false) => {
    const m = s.match(/(\d{4})[/.年-](\d{1,2})[/.月-](\d{1,2})日?(?:\s*\([^)]*\))?\s*(\d{1,2}):(\d{2})/u);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5], end ? 59 : 0) : NaN;
  };
  for (const entry of source.entries) {
    const local =
      localized.entries.find((x) => x.id === entry.id) ??
      localized.entries.find((x) => x.startAt === entry.startAt && x.category === entry.category);
    const text = (entry.html ?? "")
      .replace(/<[^>]*>/gu, " ")
      .replace(/&nbsp;|&#160;/gu, " ")
      .normalize("NFKC")
      .replace(/\s+/gu, " ");
    const windows = [
      ...text.matchAll(
        /(\d{4}[/.年-]\d{1,2}[/.月-]\d{1,2}日?(?:\s*\([^)]*\))?\s*\d{1,2}:\d{2})\s*(?:\(UTC\+9\)\s*)?[〜~～–—-]\s*(\d{4}[/.年-]\d{1,2}[/.月-]\d{1,2}日?(?:\s*\([^)]*\))?\s*\d{1,2}:\d{2})/gu,
      ),
    ];
    for (const [i, window] of windows.entries()) {
      const before = text.slice(windows[i - 1]?.index ?? 0, window.index).slice(-220);
      const after = text
        .slice(window.index! + window[0].length, windows[i + 1]?.index)
        .split(/✦|注意事項/u)[0]
        .slice(0, 220);
      const mission = /コンプリート報酬|全部.*任務.*獎勵/u.test(before);
      if (!mission && !/(配布期間|受取期間|領取期間|發放期間|领取期间|发放期间)/u.test(before.slice(-48))) continue;
      const amounts = [
        ...new Set(
          [...(before.split("✦").at(-1)! + " " + after).matchAll(/(?:スター|星鑽|星钻)\s*[×xX]\s*([\d,]+)/gu)].map(
            (m) => Number(m[1].replaceAll(",", "")),
          ),
        ),
      ];
      if (amounts.length !== 1 || !amounts[0]) continue;
      const startsAt = stamp(window[1]),
        endsAt = stamp(window[2], true);
      if (!Number.isFinite(startsAt) || !(endsAt >= startsAt)) continue;
      const id = "notice:" + entry.id;
      if (
        result.some(
          (r) =>
            r.startsAt === startsAt &&
            r.endsAt === endsAt &&
            r.tiers[0].amount === amounts[0] &&
            r.title === (local ?? entry).title,
        )
      )
        continue;
      result.push({
        id: result.some((r) => r.id === id) ? id + ":" + startsAt : id,
        title: (local ?? entry).title,
        source: `/${server}/${local ? locale : native}/announcements/${(local ?? entry).id}/`,
        condition: mission ? "mission" : "claim",
        startsAt,
        endsAt,
        tiers: [{ threshold: 1, amount: amounts[0] }],
      });
    }
  }
  return result;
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
    const start = mark(row.startAt),
      end = mark(row.endAt);
    if (!id || !title || amount <= 0 || start === undefined) return [];
    return [
      {
        id,
        title,
        amount,
        source: `${base}/missions/${row.id}/`,
        startDay: firstRewardDay(start),
        endDay: end === undefined ? undefined : gameDay(end),
      },
    ];
  });
  const campaigns: IncomeAnnouncement[] = [...notices];
  let startDash: IncomeCatalog["startDash"];
  for (const row of logins) {
    if (row.premium || row.comeback) continue;
    const title = name(row.title, locale);
    const startsAt = mark(row.startAt),
      endsAt = mark(row.endAt);
    if (!title || startsAt === undefined) continue;
    const slots = rows(row.rewards);
    const rewards = Map.groupBy(slots, (slot) => `${slot.sheet}:${slot.day}`);
    const days = [...rewards.values()].map((entries) => ({
      sheet: entries[0].sheet,
      day: Number(entries[0].day),
      amount: starAmount(entries.map((entry) => entry.reward)),
    }));
    const value = days[0]?.amount ?? 0;
    const source = `${base}/login-campaigns/${row.id}/`;
    if (!endsAt && !row.recurring && days.length > 1) {
      days.sort((a, b) => a.day - b.day);
      if (
        days.every(
          (slot, i) => slot.sheet === 1 && slot.day === i + 1 && Number.isSafeInteger(slot.amount) && slot.amount >= 0,
        ) &&
        days.some((slot) => slot.amount > 0)
      ) {
        startDash = {
          id: String(row.id),
          title,
          source,
          startsAt: Math.max(startsAt, budgetDayStart(server, launchDay)),
          endsAt,
          slots: days.map(({ day, amount }) => ({ day, amount })),
        };
      }
    } else if (value > 0 && row.recurring && days.every((slot) => slot.amount === value)) {
      daily.unshift({
        id: "regularLogin",
        title,
        amount: value,
        source,
        startDay: firstRewardDay(startsAt),
        endDay: endsAt === undefined ? undefined : gameDay(endsAt),
      });
    } else if (endsAt !== undefined) {
      for (const slot of days.filter((s) => s.amount > 0)) {
        const id = days.length === 1 ? `login:${row.id}` : `login:${row.id}:${slot.sheet}:${slot.day}`;
        const first = budgetDayStart(server, gameDay(startsAt)) + (slot.day - 1) * 86400000;
        campaigns.push({
          id,
          title: days.length === 1 ? title : joinNatural([
            title,
            serverText(locale, "tools.spendingBudget.income.loginDay", { day: slot.day }, "Day {day}"),
          ], locale),
          source,
          condition: "claim",
          startsAt: Math.max(first, startsAt),
          endsAt,
          tiers: [{ threshold: 1, amount: slot.amount }],
        });
      }
    }
  }
  for (const event of events) {
    const startsAt = mark(event.startAt),
      endsAt = mark(event.endAt);
    const tiers = achievementTiers(event);
    const title = name(event.title, locale);
    if (!title || startsAt === undefined || endsAt === undefined) continue;
    const source = `${base}/events/${event.id}/`;
    if (tiers.length) {
      campaigns.push({ id: `event:${event.id}`, title, source, condition: "points", startsAt, endsAt, tiers });
    }
    for (const episode of rows(asRecord(event.story)?.episodes)) {
      const tracks = new Map(
        rows(episode.rewardTracks).map((track) => [
          track.kind,
          rows(track.rewards).reduce(
            (sum, grant) =>
              grant.resourceType === 1 && grant.resourceId === 1 ? sum + Number(grant.resourceCount) : sum,
            0,
          ),
        ]),
      );
      const afterAmount = tracks.get("story") ?? 0;
      const amount = tracks.get("event") ?? afterAmount;
      const episodeTitle = name(episode.title, locale);
      if (!episodeTitle || !episode.storyId || !(amount > 0 || afterAmount > 0)) continue;
      campaigns.push({
        id: `story:${episode.storyId}`,
        title: episodeTitle,
        source,
        condition: "story",
        startsAt,
        tiers: [{ threshold: 1, amount }],
        story: { eventTitle: title, eventEndsAt: endsAt, unlockPoints: Number(episode.eventPoint), afterAmount },
      });
    }
  }
  for (const [id, pass] of passes) {
    if (pass.kind !== "season-pass") continue;
    const startsAt = mark(pass.startAt),
      endsAt = mark(pass.endAt);
    const title = name(pass.title, locale);
    if (!title || startsAt === undefined || endsAt === undefined) continue;
    for (const level of rows(pass.levels)) {
      const amount = starAmount(level.rewards);
      if (level.premium || amount <= 0) continue;
      campaigns.push({
        id: `pass:${id}:${level.level}`,
        title,
        source: `${base}/passes/${id}/`,
        condition: "level",
        startsAt,
        endsAt,
        level: Number(level.level),
        tiers: [{ threshold: 1, amount }],
      });
    }
  }
  const stampRows = rows(asRecord(asRecord(items)?.rewards)?.MasterLiveStamp);
  const stampSteps = Map.groupBy(stampRows, (row) => Number(asRecord(row.raw)?._dayNo));
  const slots = [...stampSteps]
    .flatMap(([step, rewards]) => {
      const stars = rewards.filter((row) => row.resourceType === 1 && row.resourceId === 1);
      const amount = Number(stars[0]?.resourceCount);
      if (
        !Number.isSafeInteger(step) ||
        step <= 0 ||
        stars.length !== 1 ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      )
        return [];
      return [{ step, amount, optional: rewards.length > 1 }];
    })
    .sort((a, b) => a.step - b.step);
  return {
    daily,
    startDash,
    stamps: slots.length ? { slots, source: `${base}/items/1/` } : undefined,
    campaigns: campaigns.sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity) || b.startsAt - a.startsAt),
    legacyIds: legacyIds[server],
  };
}
