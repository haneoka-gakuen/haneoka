// L3 — GEB
// Input: Public linked accounts, their imported summaries, and saved public game profiles.
// Output: Official profile-card artwork, account facts, clear statistics and ranking badges.
// Pos: [Map](../L2-2.md)；community-workspace 个人主页「游戏账号」页签的呈现。
// Effects/Dependencies: 同发布服共享公开卡牌、歌曲、活动目录与激奏赛季素材；渲染本身无副作用。
import { separator } from "../../lib/natural-text";
import { formatDate } from "../../lib/date-format";
import { html, nothing, type TemplateResult } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import { rankingAward } from "../ui/ranking-position";
import type { MessageParams } from "@haneoka/i18n";
import { icon } from "../ui/icon";
import { resolveLocalizedText } from "../../lib/localized-text";
import { GAME_RECORDS_REGIONS, gameAccountRegion } from "../shared/game-records";
// import { playerProfileHref } from "../../lib/player-profile-route";
import { resourcePath } from "../../lib/resource-route";
import type { Locale } from "../../i18n/locales";
import type { ProfileRanking } from "../../lib/profile-rankings";
import { ARENA_PROJECTION, arenaTier, type ArenaCatalog } from "../../lib/arena";
import { songTitle } from "../../lib/song-display";
import { localizedAssetUrl } from "../ui/lazy-images";
import { catalogUrl, fetchJson } from "../shared/catalog";
import { arenaRankName } from "../shared/arena-rule";
import type { GameProfileCardDto } from "../../lib/game-records";
import "../ui/image-gallery";

type Value = Record<string, unknown>;
type CardSource = "jp" | "intl";

export interface FavoriteMemberCard {
  name: string;
  language: string;
  image: string;
  href: string;
}
export interface GameAccountShowcase {
  cards: ReadonlyMap<string, FavoriteMemberCard>;
  events: ReadonlyMap<CardSource, Record<string, Value>>;
  arena: ReadonlyMap<CardSource, ArenaCatalog>;
  songs: ReadonlyMap<CardSource, Record<string, Value>>;
  /** Released songs in the full catalogue of each release source. */
  songCounts: ReadonlyMap<CardSource, number>;
}

export interface GameAccountsView {
  locale: string;
  showcase: GameAccountShowcase;
  label(path: string, fallback: string, params?: MessageParams): string;
  time(value: unknown): unknown;
}

const DIFFICULTIES = ["easy", "normal", "hard", "expert"] as const;

const summaryOf = (account: Value): Value | null =>
  ((account.latestSnapshot as Value | null | undefined)?.summary as Value | null | undefined) ?? null;
type SavedGameProfile = {
  name: string | null;
  likes: string | null;
  favoriteMemberCardId: number | null;
  profileCard: Pick<GameProfileCardDto, "name" | "thumbnailUrls"> | null;
};
const gameProfileOf = (account: Value) => account.gameProfile as SavedGameProfile | null | undefined;
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const favoriteCardOf = (account: Value) => gameProfileOf(account)?.favoriteMemberCardId ?? count(summaryOf(account)?.favoriteMemberCardId);
const cardSource = (account: Value, locale: string): CardSource =>
  gameAccountRegion(String(account.region), locale, String(account.playerUid)) === "jp" ? "jp" : "intl";
const cardKey = (source: CardSource, id: number) => `${source}:${id}`;

export const emptyGameAccountShowcase = (): GameAccountShowcase =>
  ({ cards: new Map(), events: new Map(), arena: new Map(), songs: new Map(), songCounts: new Map() });

/** Per release source: one identity, one batched card read and one songs collection, shared by every account. */
export async function loadGameAccountShowcase(
  accounts: readonly Value[],
  locale: string,
  signal: AbortSignal,
): Promise<GameAccountShowcase> {
  const wanted = new Map<CardSource, Set<string>>();
  const related = new Map<CardSource, { events: Set<string>; songs: Set<string>; arena: boolean }>();
  for (const account of accounts) {
    const source = cardSource(account, locale);
    const ids = wanted.get(source) ?? new Set<string>();
    wanted.set(source, ids);
    const id = favoriteCardOf(account);
    if (id != null) ids.add(String(id));
    if (!Array.isArray(account.rankings) || !account.rankings.length) continue;
    const rankingIds = related.get(source) ?? { events: new Set<string>(), songs: new Set<string>(), arena: false };
    for (const row of account.rankings as ProfileRanking[]) {
      if (row.kind === "arena") rankingIds.arena = true;
      else rankingIds.events.add(row.id);
      if (row.musicId) rankingIds.songs.add(row.musicId);
    }
    related.set(source, rankingIds);
  }
  const cards = new Map<string, FavoriteMemberCard>();
  const events = new Map<CardSource, Record<string, Value>>();
  const arena = new Map<CardSource, ArenaCatalog>();
  const songs = new Map<CardSource, Record<string, Value>>();
  const songCounts = new Map<CardSource, number>();
  const showcase = { cards, events, arena, songs, songCounts };
  if (!wanted.size) return showcase;
  const [{ crossServerPublicCache }, { crossCatalogRows }, { contentPublished }, { needsEventSongRelease, withEventSongReleases }] = await Promise.all([
    import("../../lib/cross-server/cache"),
    import("../../lib/cross-server/definitions"),
    import("../../lib/content-publication"),
    import("../../lib/event-song-release"),
  ]);
  const cache = crossServerPublicCache();
  await Promise.all([
    ...[...related].flatMap(([source, ids]) => ids.arena
      ? [fetchJson<ArenaCatalog>(`${catalogUrl("arena", "", source)}?projection=${ARENA_PROJECTION}`, { signal })
          .then((catalog) => { arena.set(source, catalog); })
          .catch(() => undefined)]
      : []),
    ...[...wanted].map(async ([source, ids]) => {
      const identity = await cache.readIdentity(source, signal).catch(() => null);
      if (!identity) return;
      const categories = related.get(source);
      const readEvents = async () => {
        if (!categories?.events.size) return;
        const document = await cache.readEntities("events", identity, [...categories.events].sort(), signal).catch(() => null);
        const { items = {} } = (document ?? {}) as { items?: Record<string, Value> };
        events.set(source, items);
      };
      await Promise.all([
        readEvents(),
        ids.size
          ? cache
              .readEntities("cards", identity, [...ids].sort(), signal)
              .then((document) => {
                const { items = {} } = document as { items?: Record<string, Value> };
                for (const id of ids) {
                  const card = items[id];
                  if (!card) continue;
                  const name = resolveLocalizedText(card.prefix ?? card.cardName, locale);
                  cards.set(cardKey(source, Number(id)), {
                    name: name.text,
                    language: name.locale,
                    image: String((card.images as Value | undefined)?.thumbnail || ""),
                    href: resourcePath({ server: source, locale: locale as Locale, kind: "member-cards", id }),
                  });
                }
              })
              .catch(() => undefined)
          : undefined,
        cache
          .readCollection("songs", identity, signal)
          .then(async (document) => {
            let rows = crossCatalogRows("songs", document);
            if (Object.values(rows).some(needsEventSongRelease))
              rows = withEventSongReleases(rows, await cache.readEventSongReleases(identity, signal));
            const released = Object.values(rows).filter((song) => contentPublished(song));
            songCounts.set(source, released.length);
            if (categories?.songs.size) songs.set(source, Object.fromEntries(released
              .filter((song) => categories.songs.has(String(song.musicId))).map((song) => [String(song.musicId), song])));
          })
          .catch(() => undefined),
      ]);
    }),
  ]);
  signal.throwIfAborted();
  return showcase;
}

function renderStat(glyph: TemplateResult, label: string, value: unknown, detail: unknown = nothing) {
  return html`
    <div class="community-game-account__stat">
      <dt>
        <span class="community-game-account__stat-icon" aria-hidden="true">${glyph}</span>
        <span>${label}</span>
      </dt>
      <dd>
        <strong>${value}</strong>
        ${detail}
      </dd>
    </div>
  `;
}

function renderClears(summary: Value, songTotal: number | undefined, view: GameAccountsView) {
  const clears = (summary.clears as Record<string, unknown> | undefined) || {};
  const rows = DIFFICULTIES.map((key) => {
    const row = clears[key];
    return [key, Array.isArray(row) && row.length === 3 ? (row as number[]) : null] as const;
  });
  if (!rows.some(([, row]) => row)) return nothing;
  const number = new Intl.NumberFormat(view.locale);
  const totals = [0, 1, 2].map((index) => rows.reduce((sum, [, row]) => sum + (row?.[index] ?? 0), 0));
  const fullCombo = view.label("catalog.songProgress.fullCombo", "FULL COMBO");
  const allPerfect = view.label("catalog.songProgress.allPerfect", "ALL PERFECT");
  const share = (value: number) => (songTotal ? `${Math.min(100, (value / songTotal) * 100)}%` : "0%");
  return html`
    <div class="community-game-account__clears">
      <div class="community-game-account__clears-head">
        <h4 class="community-game-account__subhead">${view.label("community.page.gameClears", "Clear records")}</h4>
        <span class="community-game-account__song-total">
          ${view.label("community.page.gameSongTotal", "{count} songs", {
            count: songTotal == null ? "—" : number.format(songTotal),
          })}
        </span>
      </div>
      <div class="table-scroll" role="region" tabindex="0" aria-label=${view.label("community.page.gameClears", "Clear records")}>
        <table class="data-table data-table--numeric">
          <thead>
            <tr>
              <th scope="col">${view.label("community.page.gameDifficulty", "Difficulty")}</th>
              <th scope="col" class="is-numeric">${view.label("community.page.gameClear", "CLEAR")}</th>
              <th scope="col" class="is-numeric">${fullCombo}</th>
              <th scope="col" class="is-numeric">${allPerfect}</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(([key, row]) => {
              const [clear, combo, perfect] = row ?? [0, 0, 0];
              return html`
                <tr style=${`--difficulty-color:var(--md-extended-color-difficulty-${key})`}>
                  <th scope="row">
                    <span class="community-game-account__difficulty">${key.toUpperCase()}</span>
                    <span
                      class="community-game-account__meter"
                      style=${`--clear:${share(clear)};--fc:${share(combo)};--ap:${share(perfect)}`}
                      aria-hidden="true"
                    ></span>
                  </th>
                  ${row
                    ? html`
                        <td class="is-numeric">${number.format(clear)}</td>
                        <td class="is-numeric">${number.format(combo)}</td>
                        <td class="is-numeric">${number.format(perfect)}</td>
                      `
                    : html`
                        <td class="is-numeric">—</td>
                        <td class="is-numeric">—</td>
                        <td class="is-numeric">—</td>
                      `}
                </tr>
              `;
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">${view.label("community.page.gameTotal", "Total")}</th>
              ${totals.map((value) => html`<td class="is-numeric">${number.format(value)}</td>`)}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  `;
}

function renderRankings(rankings: readonly ProfileRanking[], source: CardSource, region: string, view: GameAccountsView) {
  if (!rankings.length) return nothing;
  const label = (key: string, fallback: string, params?: MessageParams) => view.label(`community.page.${key}`, fallback, params);
  const number = new Intl.NumberFormat(view.locale);
  const eventGroups = new Map<string, ProfileRanking[]>();
  const seasonGroups = new Map<string, ProfileRanking[]>();
  for (const ranking of rankings) {
    const groups = ranking.kind === "arena" ? seasonGroups : eventGroups;
    const group = groups.get(ranking.id) ?? [];
    group.push(ranking);
    groups.set(ranking.id, group);
  }
  const boardOrder = { arena: 0, "event-total": 0, "event-point": 1, "event-challenge": 2 };
  const ordered = (group: ProfileRanking[]) => [...group].sort((a, b) =>
    boardOrder[a.kind] - boardOrder[b.kind] || Number(a.detailId ?? 0) - Number(b.detailId ?? 0));
  const catalog = view.showcase.arena.get(source);
  const renderCapsules = (group: ProfileRanking[]) => html`
    <ul class="community-game-account__rank-capsules" role="list">
      ${ordered(group).map((row) => {
        const arena = row.kind === "arena";
        const challenge = row.kind === "event-challenge";
        const league = arena ? catalog?.entries[`season-${row.id}`]?.leagues.find(({ bandId }) => String(bandId) === row.detailId) : undefined;
        const tier = league && arenaTier(league.ranks, Number(row.score), row.observedAtMs);
        const tierImage = tier && catalog?.images?.ranks[tier.rank];
        const event = arena ? undefined : view.showcase.events.get(source)?.[row.id];
        const song = challenge && row.musicId ? view.showcase.songs.get(source)?.[row.musicId] : undefined;
        const eventTitle = resolveLocalizedText(event?.title, view.locale).text || label("gameRankingEvent", "Event #{id}", { id: row.id });
        const title = arena ? label("gameRankingSeason", "Season {id}", { id: row.id })
          : challenge && song ? songTitle(song, view.locale).text || eventTitle : eventTitle;
        const jacket = String(song?.jacketThumbUrl || song?.jacketUrl || song?.image || "");
        const eventArt = String(event?.logo || event?.image || "");
        const query = new URLSearchParams({ region });
        let boardLabel: string;
        if (arena) {
          query.set("season", `season-${row.id}`);
          query.set("band", row.detailId ?? "");
          boardLabel = resolveLocalizedText(league?.name, view.locale).text;
        } else {
          const board = challenge ? "challenge" : row.kind === "event-point" ? "points" : "total";
          query.set("event", row.id);
          query.set("board", board);
          if (challenge) query.set("challenge", row.detailId ?? "");
          boardLabel = challenge
            ? [title !== eventTitle ? eventTitle : "", label("gameRankingChallenge", "Challenge song")].filter(Boolean).join(separator())
            : board === "points" ? label("gameRankingPoints", "Event points")
              : label("gameRankingOverall", "Overall");
        }
        const href = `/${source}/${view.locale}/${arena ? "arena" : "events/tracker"}/?${query}${arena ? "#ranking" : ""}`;
        const placement = `#${number.format(row.rank)}`;
        const tierLabel = tier ? arenaRankName(tier.name, view.locale) : "";
        return html`
          <li>
            <a class="community-game-account__rank-capsule ranking-award state-layer" href=${href}
              data-kind=${row.kind} data-award=${ifDefined(rankingAward(row.rank))}
              aria-label=${[title, boardLabel, tierLabel, placement].filter(Boolean).join(separator())}>
              ${arena ? html`
                <span class="community-game-account__rank-art" aria-hidden="true">
                  ${league?.image ? html`<img src=${localizedAssetUrl(league.image, view.locale)} alt="" loading="lazy" decoding="async" />`
                    : icon("emoji_events", 20)}
                  <span class="community-game-account__rank-season">S${row.id}</span>
                </span>` : html`
                <span class="community-game-account__rank-art" ?data-wide=${Boolean(eventArt)} aria-hidden="true">
                  ${eventArt ? html`<img src=${localizedAssetUrl(eventArt, view.locale)} alt="" loading="lazy" decoding="async" />`
                    : icon("event", 20)}
                </span>
                ${challenge ? html`<span class="community-game-account__rank-art" aria-hidden="true">
                  ${jacket ? html`<img src=${localizedAssetUrl(jacket, view.locale)} alt="" loading="lazy" decoding="async" />`
                    : icon("music_note", 20)}
                </span>` : nothing}`}
              ${tierImage && tier ? html`<span class="community-game-account__rank-tier" title=${tierLabel}>
                <img src=${tierImage} alt="" loading="lazy" decoding="async" />
                ${tier.division > 0 ? html`<small aria-hidden="true">${number.format(tier.division)}</small>` : nothing}
              </span>` : nothing}
              <strong class="community-game-account__rank-badge">${placement}</strong>
            </a>
          </li>`;
      })}
    </ul>`;
  const groupsNewestFirst = (groups: Map<string, ProfileRanking[]>) =>
    [...groups.entries()].sort(([a], [b]) => Number(b) - Number(a)).map(([, rows]) => rows);
  const seasons = groupsNewestFirst(seasonGroups);
  const events = groupsNewestFirst(eventGroups);
  const now = Date.now();
  const active = (group: ProfileRanking[]) => group.some((row) => {
    if (row.final) return false;
    const season = row.kind === "arena" ? catalog?.entries[`season-${row.id}`] : undefined;
    const end = row.endAtMs ?? season?.rankingEndAt;
    const start = row.endAtMs == null ? season?.startAt ?? row.startAtMs : row.startAtMs;
    return end != null && start <= now && now < end;
  });
  const currentSeason = seasons.find(active);
  const currentEvent = events.find(active);
  const current = [currentSeason, currentEvent].filter((rows) => rows !== undefined);
  const history = [...seasons.filter((group) => group !== currentSeason), ...events.filter((group) => group !== currentEvent)];
  const section = (title: string, groups: ProfileRanking[][]) => groups.length ? html`
    <section class="community-game-account__rankings">
      <h4 class="community-game-account__subhead">${title}</h4>
      <div class="community-game-account__rank-groups">${groups.map(renderCapsules)}</div>
    </section>` : nothing;
  return html`
    ${section(label("gameCurrentRankings", "Current rankings"), current)}
    ${section(label("gameRankingHistory", "Ranking history"), history)}`;
}

function renderAccount(account: Value, view: GameAccountsView) {
  const { locale } = view;
  const playerUid = String(account.playerUid || "");
  const region = gameAccountRegion(String(account.region), locale, playerUid);
  const regionOption = GAME_RECORDS_REGIONS.find((option) => option.value === region)!;
  const regionName = view.label(`catalog.rankings.songs.${regionOption.key}`, region.toUpperCase());
  const gameProfile = gameProfileOf(account);
  const name = String(gameProfile?.name || account.displayName || playerUid);
  const summary = summaryOf(account);
  const favoriteId = favoriteCardOf(account);
  const source = cardSource(account, locale);
  const card = favoriteId == null ? undefined : view.showcase.cards.get(cardKey(source, favoriteId));
  const number = new Intl.NumberFormat(locale);
  const value = (input: unknown) => {
    const amount = count(input);
    return amount == null ? null : number.format(amount);
  };
  const startedAt = count(summary?.startedAt) ?? 0;
  const start = startedAt < 1_000_000_000_000 ? startedAt * 1000 : startedAt;
  const likes = gameProfile?.likes ? number.format(BigInt(gameProfile.likes)) : null;
  const namecard = gameProfile?.profileCard;
  const namecardLabel = view.label("catalog.rankings.songs.profileCard", "Profile card");
  const namecardTitle = namecard?.name || namecardLabel;
  const images = namecard?.thumbnailUrls.map((source, index) => ({
    id: String(index + 1),
    source,
    label: namecard.thumbnailUrls.length === 1 ? namecardTitle : `${namecardTitle} ${number.format(index + 1)}`,
  })) ?? [];
  const stats = [
    value(summary?.rank) != null
      ? renderStat(icon("military_tech", 20), view.label("community.page.gameRank", "Player rank"), value(summary?.rank),
          value(summary?.exp) != null ? html`<small>${view.label("community.page.gameExperience", "Experience")} ${value(summary?.exp)}</small>` : nothing)
      : nothing,
    value(summary?.rating) != null
      ? renderStat(icon("leaderboard", 20), view.label("community.page.gameRating", "High score rating"), value(summary?.rating))
      : nothing,
    value(summary?.members) != null
      ? renderStat(icon("groups", 20), view.label("community.page.gameMembers", "Members"), value(summary?.members))
      : nothing,
    value(summary?.snapshots) != null
      ? renderStat(icon("photo_library", 20), view.label("community.page.gameSnapshots", "Snapshots"), value(summary?.snapshots))
      : nothing,
    value(summary?.titles) != null
      ? renderStat(icon("workspace_premium", 20), view.label("community.page.gameTitles", "Titles"), value(summary?.titles))
      : nothing,
    value(summary?.costumes) != null
      ? renderStat(icon("checkroom", 20), view.label("community.page.gameCostumes", "Costumes"), value(summary?.costumes))
      : nothing,
    value(summary?.stamps) != null
      ? renderStat(icon("emoji_emotions", 20), view.label("community.page.gameStamps", "Stamps"), value(summary?.stamps))
      : nothing,
    likes != null
      ? renderStat(icon("favorite", 20), view.label("community.page.gameLikes", "In-game likes"), likes)
      : nothing,
    start > 0 && start <= Date.now()
      ? renderStat(icon("event", 20), view.label("community.page.gameStarted", "Started playing"),
          html`<time datetime=${new Date(start).toISOString()}>${formatDate(locale, start)}</time>`)
      : nothing,
  ];
  const synced = account.lastSyncedAt ?? (account.latestSnapshot as Value | null | undefined)?.capturedAt;
  const art = html`
    <span class="community-game-account__art">
      ${card?.image
        ? html`<img src=${card.image} alt="" width="96" height="96" loading="lazy" decoding="async" />`
        : icon("sports_esports", 40)}
    </span>
  `;
  return html`
    <article class="community-game-account">
      <header class="community-game-account__head">
        ${card ? html`<a class="community-game-account__card" href=${card.href} lang=${card.language} aria-label=${card.name}>${art}</a>` : art}
        <div class="community-game-account__identity">
          <h3>${name}</h3>
          <p class="community-game-account__meta">
            <img src=${regionOption.flag} width="20" height="20" alt="" />
            <span>${regionName}</span>
            <span aria-hidden="true">/</span>
            <span>${view.label("community.page.gameAccountPlayerId", "Player ID {id}", { id: playerUid })}</span>
          </p>
          ${account.verificationStatus === "verified"
            ? html`
                <div class="cluster community-game-account__chips">
                  <span class="chip chip--tonal chip--static">${icon("verified", 18)}<span class="chip__label">${view.label("community.page.gameVerified", "Verified")}</span></span>
                </div>
              `
            : nothing}
        </div>
        ${/* html`
        <a class="button button--tonal community-game-account__lookup" href=${playerProfileHref(locale, region, playerUid)}>
          ${icon("person_search", 18)}${view.label("tools.playerProfile.title", "Player lookup")}
        </a>
        ` */ nothing}
      </header>
      ${images.length ? html`
        <section class="community-game-account__namecard" aria-label=${namecardLabel}>
          <image-gallery natural .title=${namecardTitle} .locale=${locale} .images=${images}></image-gallery>
        </section>` : nothing}
      ${summary || stats.some((stat) => stat !== nothing)
        ? html`
            <div class="community-game-account__body">
              ${stats.some((stat) => stat !== nothing) ? html`<dl class="community-game-account__stats">${stats}</dl>` : nothing}
              ${summary ? renderClears(summary, view.showcase.songCounts.get(source), view) : nothing}
            </div>
          `
        : !images.length ? html`<p class="community-game-account__empty">${icon("cloud_off", 20)}<span>${view.label("community.page.gameNoData", "No public data")}</span></p>` : nothing}
      ${renderRankings(Array.isArray(account.rankings) ? account.rankings as ProfileRanking[] : [], source, region, view)}
      ${synced != null
        ? html`
            <footer class="community-game-account__foot">
              ${icon("sync", 18)}<span>${view.label("community.page.gameSynced", "Synced")}</span>${view.time(synced)}
            </footer>
          `
        : nothing}
    </article>
  `;
}

export function renderCommunityGameAccounts(accounts: readonly Value[], view: GameAccountsView) {
  return html`<div class="community-user-games__list">${accounts.map((account) => renderAccount(account, view))}</div>`;
}
