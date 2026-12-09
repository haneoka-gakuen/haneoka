// L3 — GEB
// Input: Public route sources, configured release servers and frozen catalogue/announcement/playlist data.
// Output: Deduplicated canonical URLs with their language alternates and main artwork, in bounded language-specific sitemap documents and an index.
// Pos: [Map](L2-2.md); build-time discovery for the public sitemap endpoints.
// Effects/Dependencies: Reads route files and static producers; entity URLs stay stable across publication.
import fs from "node:fs";
import { interfaceLanguages } from "../i18n/interface-language-options.ts";
import { interfacePath } from "../i18n/interface-route.ts";
import { LOCALES, localePath, localeTag, type Locale } from "../i18n/locales";
import { ROUTES } from "../config/routes";
import { NAV_SECTIONS } from "../config/navigation";
import { canonicalPath } from "../lib/seo";
import { isTemporarilyHiddenRoute, isRemovedCatalogPagePath } from "../lib/temporary-public-routing";
import { announcementPath } from "../lib/announcements";
import { staticResourceServers } from "../lib/entity-graph";
import { searchableCatalogPages } from "../lib/searchable-catalog";
import { searchableHelpUrls } from "../lib/searchable-help";
import { searchableModelUrls } from "../lib/searchable-models";
import { searchableStoryUrls } from "../lib/searchable-stories";
import { legacyEntityRedirectTarget, resourceCollectionHref, resourcePath, chartPath, rankingPath, homePath, songVideoPath } from "../lib/resource-route";
import { announcementPageData } from "./announcement-page-data";
import { skillCatalogPayload, skillPageId } from "./skill-catalog";
import { playlistPageData } from "./playlist-page-data";
import { deserializeSongLibrary, officialPlaylists } from "../lib/playlists/library";
import { playlistPath } from "../lib/playlists/static-routing";
import { COMMUNITY_SITEMAP_KINDS, communitySitemapPath } from "../lib/site-community";
import { songVideoPages } from "./music-video-pages";

const ORIGIN = "https://haneoka.org";
// Each entry carries every language alternate, so a document holds fewer entries.
const LIMIT = 5_000;
const BYTES = 20_000_000;
const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
export interface SitemapDocument { name: string; urls: string[]; entries: string[] }
let documents: Promise<SitemapDocument[]> | undefined;

function publicRoutes() {
  const redirects = new Set(ROUTES.filter((entry) => entry.staticRedirect).map((entry) => entry.route));
  const standalone = fs.readdirSync("src/pages/[locale]", { recursive: true })
    .filter((file): file is string => typeof file === "string" && file.endsWith(".astro") && !file.includes("["))
    .map((file) => `/${file.replaceAll("\\", "/").replace(/\.astro$/u, "").replace(/(?:^|\/)index$/u, "")}`)
    .map((route) => route === "/admin" ? "/admin/overview" : route)
    .filter((route) => route !== "/404" && !route.endsWith("/detail"));
  return [...new Set([...ROUTES.map((entry) => entry.route), ...standalone,
    ...NAV_SECTIONS.flatMap((section) => section.items.map((item) => item.route))])]
    // Club and challenge collections are not built as pages; listing them would submit missing addresses.
    .filter((route) => !redirects.has(route) && !isTemporarilyHiddenRoute(route) && !isRemovedCatalogPagePath(route)
      && route !== "/catalog/circle" && route !== "/catalog/challenge").sort();
}

export function sitemapDocuments(): Promise<SitemapDocument[]> {
  return documents ??= buildDocuments();
}

async function buildDocuments(): Promise<SitemapDocument[]> {
  const urls = new Map<Locale, Set<string>>(LOCALES.map((locale) => [locale, new Set()]));
  const images = new Map<string, string>();
  const add = (locale: Locale, route: string, image?: string) => {
    const url = `${ORIGIN}${canonicalPath(route)}`;
    urls.get(locale)!.add(url);
    if (image && !images.has(url)) images.set(url, new URL(image, ORIGIN).href);
  };
  const routes = publicRoutes();
  for (const server of staticResourceServers()) {
    const [catalog, stories, models, help, skills, videos] = await Promise.all([
      searchableCatalogPages(server), searchableStoryUrls(server), searchableModelUrls(server),
      searchableHelpUrls(server), skillCatalogPayload(server), songVideoPages(server),
    ]);
    for (const locale of LOCALES) {
      add(locale, announcementPath(server, locale));
      for (const route of routes) add(locale, route === "/" ? homePath(server, locale) : route === "/announcements" ? announcementPath(server, locale)
        : resourceCollectionHref(route, server, locale) ?? localePath(route, locale));
      const artwork = new Map(catalog.map((page) => [`${page.route}/${encodeURIComponent(page.id)}/`, page.image]));
      for (const route of [...artwork.keys(), ...stories, ...models, ...help]) {
        const target = legacyEntityRedirectTarget(`/${locale}${route}`, `?server=${server}`);
        if (target) add(locale, target, artwork.get(route) || undefined);
      }
      for (const page of catalog.filter((page) => page.collection === "songs" && page.kind === "song")) {
        add(locale, chartPath({ server, locale, id: page.id }));
        add(locale, rankingPath({ server, locale, id: page.id }));
      }
      for (const video of videos)
        add(locale, songVideoPath({ server, locale, id: video.songId, videoId: video.videoId }));
      for (const route of stories) {
        const player = legacyEntityRedirectTarget(`/${locale}${route}`, `?server=${server}&playback=play`);
        if (player) add(locale, player);
      }
      for (const entry of skills.entries) add(locale, resourcePath({ server, locale, kind: "skills", id: skillPageId(entry) }));
      for (const entry of (await announcementPageData(server, locale)).entries) add(locale, announcementPath(server, locale, entry.id));
    }
  }
  const playlists = await playlistPageData();
  for (const variant of Object.values(playlists.variants)) {
    for (const playlist of officialPlaylists(deserializeSongLibrary(variant), playlists.gamePlaylists)) {
      for (const locale of LOCALES) add(locale, playlistPath(locale, playlist.id));
    }
  }
  const known = new Set([...urls.values()].flatMap((set) => [...set]));
  // Every page lists its language versions; extended interface languages derive from English.
  const alternates = (url: string) => {
    const path = url.slice(ORIGIN.length);
    const segments = path.split("/");
    const at = segments.findIndex((segment) => (LOCALES as readonly string[]).includes(segment));
    if (at < 0) return [];
    const links = LOCALES.flatMap((target) => {
      const href = `${ORIGIN}${[...segments.slice(0, at), target, ...segments.slice(at + 1)].join("/")}`;
      return known.has(href) ? [[localeTag(target), href] as const] : [];
    });
    const english = links.find(([tag]) => tag === localeTag("en"))?.[1];
    if (!english) return links;
    const englishPath = english.slice(ORIGIN.length);
    return [
      ...links,
      ...interfaceLanguages.map(({ value, tag }) => [tag, `${ORIGIN}${interfacePath(englishPath, value)}`] as const),
      ["x-default", english] as const,
    ];
  };
  const entry = (url: string) => {
    const links = alternates(url);
    const image = images.get(url);
    return `<url><loc>${xml(url)}</loc>${links.length > 1 ? links.map(([tag, href]) => `<xhtml:link rel="alternate" hreflang="${tag}" href="${xml(href)}"/>`).join("") : ""}${
      image ? `<image:image><image:loc>${xml(image)}</image:loc></image:image>` : ""}</url>`;
  };
  return LOCALES.flatMap((locale) => {
    const sorted = [...urls.get(locale)!].sort();
    const chunks: SitemapDocument[] = [];
    let bytes = 0;
    for (const url of sorted) {
      const text = entry(url);
      const size = Buffer.byteLength(text);
      if (!chunks.length || chunks.at(-1)!.urls.length === LIMIT || bytes + size > BYTES) {
        chunks.push({ name: `${locale}-${chunks.length + 1}`, urls: [], entries: [] });
        bytes = 0;
      }
      chunks.at(-1)!.urls.push(url);
      chunks.at(-1)!.entries.push(text);
      bytes += size;
    }
    return chunks;
  });
}

export const sitemapIndexXml = (entries: SitemapDocument[]) => {
  const names = entries.flatMap(({ name }) => /^en-[1-9]\d*$/u.test(name)
    ? [name, ...interfaceLanguages.map(({ value }) => `${value}${name.slice(2)}`)]
    : [name]);
  const paths = [...names.map((name) => `/sitemap-${name}.xml`), ...COMMUNITY_SITEMAP_KINDS.map(communitySitemapPath), "/sitemap-gameplay.xml"];
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<sitemap><loc>${ORIGIN}${path}</loc></sitemap>`).join("")}</sitemapindex>`;
};
export const sitemapUrlXml = (entry: SitemapDocument) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${entry.entries.join("")}</urlset>`;
