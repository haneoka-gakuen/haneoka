// L3 — GEB
// Input: Shared navigation destinations and collection labels.
// Output: Mosaic entries with a size, an artwork composition and related actions.
// Pos: [Map](../L2.md); curation shared by home and destination pages.
// Effects/Dependencies: Pure configuration; navigation owns routes and labels.
import { NAV_SECTIONS, PRIMARY_DESTINATIONS, type NavItem } from "./navigation";

export const HUB_IDS = ["event", "catalog", "data", "stories", "tools", "games", "community"] as const;
export type HubId = (typeof HUB_IDS)[number];
/**
 * Artwork composition inside a tile's media area.
 * scene: full-bleed art. banner: complete lettering. frames: equal aligned frames.
 * cards: member cards with attribute and rarity. faces: portraits on the character colour.
 * team: the five-slot formation. friendship: the native friendship board.
 * chart, sonolus, puzzle, guess: a jacket with the tool's mark. icon: compact entry.
 */
export type HubVisual =
  | "scene"
  | "banner"
  | "frames"
  | "cards"
  | "faces"
  | "team"
  | "friendship"
  | "chart"
  | "sonolus"
  | "puzzle"
  | "guess"
  | "icon";
/** Frame proportions and fit for `frames`. */
export type HubFrame = "square" | "snapshot" | "figure" | "piece";
/** wide: half row. square: quarter row. hero: half row, taller. compact: one-line entry. */
export type HubSize = "hero" | "wide" | "square" | "compact";
export interface HubTile {
  route: string;
  visual: HubVisual;
  size: HubSize;
  frame?: HubFrame;
  limit?: number;
  related?: string[];
}
const tile = (route: string, visual: HubVisual, size: HubSize, extra: Partial<HubTile> = {}): HubTile => ({
  route,
  visual,
  size,
  limit: 3,
  ...extra,
});
const compact = (route: string) => tile(route, "icon", "compact");
const curated: Record<HubId, HubTile[]> = {
  event: [
    tile("/catalog/events", "banner", "wide", { related: ["/catalog/events/tracker", "/calendar"] }),
    tile("/catalog/arena", "frames", "wide", { frame: "piece" }),
    tile("/catalog/gacha", "banner", "square"),
    tile("/catalog/exchange", "banner", "square"),
    tile("/catalog/login-campaigns", "banner", "square"),
  ],
  catalog: [
    tile("/catalog/member-cards", "cards", "wide", { limit: 5 }),
    tile("/catalog/songs", "frames", "wide", {
      frame: "square",
      limit: 5,
      related: ["/catalog/song-rankings", "/catalog/chart-previews"],
    }),
    tile("/catalog/characters", "faces", "wide", { limit: 4 }),
    tile("/catalog/support-cards", "frames", "wide", { frame: "snapshot" }),
    tile("/catalog/skills", "frames", "square", { frame: "piece" }),
    tile("/catalog/items", "frames", "square", { frame: "piece" }),
    tile("/catalog/band-items", "frames", "square", { frame: "piece" }),
    tile("/catalog/shop", "frames", "square", { frame: "piece" }),
    tile("/catalog/passes", "banner", "square"),
    tile("/catalog/stamps", "frames", "square", { frame: "piece" }),
    tile("/catalog/stickers", "frames", "square", { frame: "piece" }),
    tile("/catalog/comics", "scene", "square"),
    tile("/catalog/backgrounds", "scene", "wide"),
    tile("/catalog/chat-customizations", "frames", "wide", { frame: "piece" }),
  ],
  data: [
    tile("/catalog/song-rankings", "frames", "square", { frame: "square" }),
    tile("/catalog/chart-previews", "chart", "square"),
    tile("/catalog/song-meta", "frames", "square", { frame: "square" }),
    tile("/catalog/shop?compare=1", "frames", "square", { frame: "piece" }),
    compact("/catalog/high-score-rating"),
  ],
  stories: [
    tile("/catalog/stories/band", "banner", "wide"),
    tile("/catalog/stories/event", "banner", "wide"),
    tile("/catalog/stories/link", "friendship", "hero"),
    tile("/catalog/stories/birthday", "banner", "wide"),
    tile("/catalog/stories/home", "scene", "square"),
    tile("/catalog/stories/afterlive", "frames", "square", { frame: "square" }),
    tile("/catalog/stories/tutorial", "scene", "wide"),
  ],
  tools: [
    tile("/team-builder", "team", "wide", { limit: 5 }),
    tile("/stamp-maker", "frames", "wide", { frame: "piece", limit: 5 }),
    tile("/chart-editor/create", "chart", "wide"),
    tile("/story-editor/create", "banner", "wide"),
    tile("/catalog/live2d", "frames", "square", { frame: "figure" }),
    tile("/song-progress", "frames", "square", { frame: "square" }),
    tile("/gacha-history", "banner", "square"),
    tile("/catalog/spine", "frames", "square", { frame: "figure" }),
    tile("/catalog/assets", "scene", "wide"),
    tile("/catalog/help", "scene", "wide"),
  ],
  games: [
    tile("/sonolus", "sonolus", "wide"),
    tile("/song-puzzle", "puzzle", "square"),
    tile("/song-guess", "guess", "square"),
    tile("/music-quiz", "frames", "square", { frame: "square" }),
    tile("/character-guess", "faces", "square"),
  ],
  community: [
    tile("/community/feeds", "icon", "wide", {
      related: ["/community/latest", "/community/forums", "/community/tags"],
    }),
    tile("/community/playlists", "frames", "square", { frame: "square" }),
    tile("/community/charts", "chart", "square"),
    tile("/community/stories", "scene", "square"),
    tile("/community/mine", "icon", "wide", {
      related: ["/community/following", "/community/bookmarks", "/community/notifications", "/community/activity"],
    }),
  ],
};
const sectionIds: Record<HubId, string[]> = {
  event: ["event"],
  catalog: ["library"],
  data: ["data"],
  stories: ["stories"],
  tools: ["tools"],
  games: ["games"],
  community: ["community", "mirrors", "sekai"],
};
const entries = NAV_SECTIONS.flatMap((section) => section.items.flatMap((item) => [item, ...(item.children ?? [])]));
const byRoute = new Map(entries.map((item) => [item.route, item]));
const mosaicLabels: Record<string, string> = {
  "/community/feeds": "recommended",
  "/community/latest": "latest",
  "/community/forums": "forums",
  "/community/tags": "tags",
  "/community/mine": "mine",
  "/community/following": "following",
  "/community/bookmarks": "bookmarks",
  "/community/notifications": "notifications",
  "/community/activity": "activity",
};
export function hubEntry(route: string): NavItem {
  const entry = byRoute.get(route);
  if (!entry) throw new Error(`Missing hub navigation entry: ${route}`);
  return mosaicLabels[route] ? { ...entry, label: `navigation.mosaic.${mosaicLabels[route]}` } : entry;
}
export function hubDestination(id: HubId) {
  return PRIMARY_DESTINATIONS.find((destination) => destination.id === id)!;
}
export function hubTiles(id: HubId): HubTile[] {
  const featured = curated[id];
  const used = new Set(featured.flatMap((entry) => [entry.route, ...(entry.related ?? [])]));
  const remaining = NAV_SECTIONS.filter((section) => sectionIds[id].includes(section.id))
    .flatMap((section) => section.items.flatMap((entry) => [entry, ...(entry.children ?? [])]))
    .filter((entry) => !used.has(entry.route));
  return [...featured, ...remaining.map((entry) => compact(entry.route))];
}
export function homeHubTiles(): HubTile[] {
  const all = HUB_IDS.flatMap(hubTiles);
  const priorities = [
    "/team-builder",
    "/catalog/songs",
    "/catalog/events",
    "/catalog/member-cards",
    "/stamp-maker",
    "/catalog/stories/search",
    "/catalog/stories/band",
    "/sonolus",
    "/community/feeds",
  ];
  const ordered = [
    ...priorities.map((route) => all.find((entry) => entry.route === route)!),
    ...all.filter((entry) => !priorities.includes(entry.route)),
  ];
  const used = new Set<string>();
  return ordered.filter((entry) => {
    if (used.has(entry.route)) return false;
    for (const route of [entry.route, ...(entry.related ?? [])]) used.add(route);
    return true;
  });
}
