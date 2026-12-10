import type { Locale } from "../i18n/locales";
import { group, t } from "../i18n/messages";

export type PageKind =
  "hub" | "arena" | "download" | "home" | "index" | "catalog" | "tgw-card" | "studio" | "level-exp" | "band-rating" | "high-score-rating" | "missions" | "event-tracker" | "song-puzzle" | "stamp-maker" | "changelog" | "legal" | "notice" | "site-announcements";
export interface RouteDefinition {
  route: string;
  kind: PageKind;
  key: string;
  titleKey?: string;
  resource?: string;
  page?: string;
  songDestination?: "chart" | "ranking";
  staticRedirect?: string;
}

const catalogs: Array<[string, string, string?]> = [
  ["member-cards", "navigation.memberCards", "cards"],
  ["support-cards", "navigation.supportCards"],
  ["characters", "navigation.characters"],
  ["comics", "navigation.comics"],
  ["stamps", "navigation.stamps"],
  ["stickers", "navigation.stickers"],
  ["backgrounds", "navigation.backgrounds"],
  ["chat-customizations", "navigation.chatCustomizations"],
  ["live2d", "navigation.live2d"],
  ["songs", "navigation.songs"],
  ["song-meta", "catalog.songs.fields.songMeta"],
  ["band-items", "navigation.bandItems"],
  ["spine", "navigation.spine"],
  ["stories", "navigation.stories"],
  ["items", "navigation.items"],
  ["help", "navigation.help"],
  // The rotating game systems are ordinary catalogue collections: same list,
  // filter, view-switch and detail contract as every other resource.
  ["events", "navigation.events"],
  ["gacha", "navigation.gacha"],
  ["login-campaigns", "navigation.loginCampaigns"],
  ["shop", "navigation.shop"],
  ["exchange", "navigation.exchange"],
  ["passes", "navigation.systemNavPasses"],
];
const appPages: Array<[string, string]> = [
  ["/account", "navigation.account"],
  ["/account/reset-password", "account.page.resetPasswordTitle"],
  ["/account/app", "account.app.title"],
  ["/settings", "navigation.settings"],
  ["/community", "navigation.community"],
  ["/community/feeds", "community.page.feedRecommended"],
  ["/community/latest", "community.page.feedLatest"],
  ["/community/following", "community.page.feedFollowing"],
  ["/community/mine", "community.page.mine"],
  ["/community/bookmarks", "community.page.bookmarks"],
  ["/community/notifications", "community.page.notifications"],
  ["/community/activity", "community.page.activity"],
  ["/community/tags", "community.page.tags"],
  ["/community/playlists", "community.page.playlistPage.title"],
  ["/community/stories", "community.stories.title"],
  ["/community/charts", "community.charts.title"],
  ["/community/gbp/songs", "community.page.songsBestDori"],
  ["/community/sekai/songs", "community.page.sekai.title"],
  ["/community/sekai/stories/event", "community.page.sekai.stories.event"],
  ["/community/sekai/stories/unit", "community.page.sekai.stories.unit"],
  ["/community/sekai/stories/character", "community.page.sekai.stories.character"],
  ["/community/sekai/stories/card", "community.page.sekai.stories.card"],
  ["/community/sekai/stories/area", "community.page.sekai.stories.area"],
  ["/community/sekai/stories/special", "community.page.sekai.stories.special"],
  ["/community/sekai/stories/mysekai", "community.page.sekai.stories.mysekai"],
  ["/community/sekai/stories/live", "community.page.sekai.stories.live"],
  // Bestdori stories are one route per section, rendered by <story-workspace>.
  ...(["event", "band", "main", "afterlive", "card"] as const).map(
    (section) =>
      [
        `/community/gbp/stories/${section}`,
        `story.navigation.bestdori${section.charAt(0).toUpperCase()}${section.slice(1)}`,
      ] as [string, string],
  ),
];

export const ROUTES: RouteDefinition[] = [
  { route: "/announcements", kind: "site-announcements", key: "site-announcements", titleKey: "navigation.siteAnnouncements" },
  // { route: "/changelog", kind: "changelog", key: "changelog", titleKey: "navigation.changelog" },
  { route: "/catalog/arena", kind: "arena", key: "arena", titleKey: "navigation.arena" },
  { route: "/download", kind: "download", key: "download", titleKey: "download.title" },
  { route: "/", kind: "home", key: "home", titleKey: "home.dashboard.overview" },
  { route: "/tools", kind: "hub", key: "tools", titleKey: "navigation.tools" },
  { route: "/games", kind: "hub", key: "games", titleKey: "navigation.games" },
  { route: "/event", kind: "hub", key: "event", titleKey: "navigation.eventHub" },
  { route: "/catalog", kind: "index", key: "catalog", titleKey: "navigation.catalog" },
  { route: "/data", kind: "hub", key: "data", titleKey: "navigation.dataHub" },
  { route: "/catalog/song-rankings", kind: "catalog", key: "song-rankings", resource: "songs", songDestination: "ranking", titleKey: "navigation.songRankings" },
  { route: "/catalog/chart-previews", kind: "catalog", key: "chart-previews", resource: "songs", songDestination: "chart", titleKey: "navigation.chartPreviews" },
  ...catalogs.map(([key, titleKey, resource]) => ({
    route: `/catalog/${key}`,
    kind: "catalog" as const,
    key,
    titleKey,
    resource: resource ?? key,
  })),
  ...(["event", "band", "link", "birthday", "home", "afterlive", "tutorial"] as const).map((key) => ({
    route: `/catalog/stories/${key}`,
    kind: "catalog" as const,
    key: `stories-${key}`,
    titleKey: key === "birthday" ? "story.labels.birthdayStory" : `story.navigation.${key}`,
    resource: "stories",
  })),
  ...["characters", "outfits", "shop", "goods", "decorations", "staff", "customers", "tasks", "guide", "fever"].map(
    (key) => ({
      route: `/catalog/anon-tokyo/${key}`,
      kind: "catalog" as const,
      key: `anon-${key}`,
      titleKey: `catalog.anonTokyo.${key === "outfits" ? "dressingRoom" : key}`,
      resource: `anon-tokyo/${key}`,
    }),
  ),
  {
    route: "/catalog/tgw-card",
    kind: "tgw-card",
    key: "tgw-card",
    titleKey: "catalog.tgwCard.card",
    resource: "tgw-card",
  },
  { route: "/catalog/circle", kind: "catalog", key: "circle", titleKey: "navigation.circle", resource: "circle" },
  {
    route: "/catalog/challenge",
    kind: "catalog",
    key: "challenge",
    titleKey: "navigation.challenge",
    resource: "challenge",
  },
  { route: "/catalog/studio", kind: "studio", key: "studio", titleKey: "catalog.studio.title", resource: "studio" },
  { route: "/catalog/player-ranks", kind: "level-exp", key: "player-ranks", titleKey: "catalog.progression.playerRank" },
  { route: "/catalog/friendship-ranks", kind: "level-exp", key: "friendship-ranks", titleKey: "catalog.progression.friendshipRank" },
  { route: "/catalog/band-rating", kind: "band-rating", key: "band-rating", titleKey: "catalog.progression.bandRating" },
  { route: "/catalog/high-score-rating", kind: "high-score-rating", key: "high-score-rating", titleKey: "catalog.progression.highScoreRating" },
  {
    route: "/catalog/missions",
    kind: "missions",
    key: "missions",
    titleKey: "navigation.systemNavMissions",
    resource: "missions",
  },
  { route: "/catalog/assets", kind: "notice", key: "assets", titleKey: "navigation.assets" },
  {
    route: "/catalog/events/tracker",
    kind: "event-tracker",
    key: "event-tracker",
    titleKey: "tools.eventTracker.title",
  },
  { route: "/song-puzzle", kind: "song-puzzle", key: "song-puzzle", titleKey: "tools.songPuzzle.title" },
  {
    route: "/tools/song-puzzle",
    kind: "song-puzzle",
    key: "song-puzzle-legacy",
    titleKey: "tools.songPuzzle.title",
    staticRedirect: "/song-puzzle",
  },
  { route: "/stamp-maker", kind: "stamp-maker", key: "stamp-maker", titleKey: "tools.stampMaker.title" },
  {
    route: "/tools/stamp-maker",
    kind: "stamp-maker",
    key: "stamp-maker-legacy",
    titleKey: "tools.stampMaker.title",
    staticRedirect: "/stamp-maker",
  },
  ...appPages.map(([route, titleKey]) => ({
    route,
    kind: "notice" as const,
    key: route.slice(1).replaceAll("/", "-"),
    titleKey,
  })),
  { route: "/about", kind: "legal", key: "about", page: "aboutPage", titleKey: "legal.about.title" },
  { route: "/friend-links", kind: "legal", key: "friend-links", page: "friendLinksPage", titleKey: "legal.friendLinks.title" },
  { route: "/feedback", kind: "legal", key: "feedback", page: "feedbackPage", titleKey: "legal.feedback.title" },
  { route: "/join", kind: "legal", key: "feedback-legacy", titleKey: "legal.feedback.title", staticRedirect: "/feedback" },
  { route: "/sponsor", kind: "legal", key: "sponsor", page: "sponsorPage", titleKey: "legal.sponsor.title" },
  // { route: "/license", kind: "legal", key: "license", page: "licensePage", titleKey: "legal.license.title" },
  { route: "/terms", kind: "legal", key: "terms", page: "termsPage", titleKey: "legal.terms.title" },
  { route: "/privacy", kind: "legal", key: "privacy", page: "privacyPage", titleKey: "legal.privacy.title" },
];

const LEGAL_PAGE_MESSAGES: Readonly<Record<string, string>> = {
  aboutPage: "legal.about",
  friendLinksPage: "legal.friendLinks",
  feedbackPage: "legal.feedback",
  sponsorPage: "legal.sponsor",
  licensePage: "legal.license",
  termsPage: "legal.terms",
  privacyPage: "legal.privacy",
};
/** Component dispatch names stay separate from their message groups. */
export const legalPageMessageRoot = (page: string): string => LEGAL_PAGE_MESSAGES[page] ?? page;

export const titleOf = (route: RouteDefinition, locale: Locale): string => {
  if (route.page)
    return String(group<Record<string, unknown>>(locale, legalPageMessageRoot(route.page)).title ?? route.key);
  const fallback = route.key.replaceAll("-", " ");
  return route.titleKey ? t(locale, route.titleKey, fallback) : fallback;
};
export const findRoute = (route: string) => ROUTES.find((item) => item.route === route);
