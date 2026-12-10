import { LOCALES, localeFromPath, localePath, localeTag, type Locale } from "../i18n/locales";
import { CATALOG_HUB, PRIMARY_DESTINATIONS, isDestinationActive } from "../config/navigation";
import { t } from "../i18n/messages";
import { serverText } from "../i18n/server";
import { formatDocumentTitle, withoutSiteSuffix } from "./document-title";
import {
  isReleaseServer,
  parseResourceRoute,
  resourceCollectionHref,
  resourceKindForCollection,
  resourcePath,
} from "./resource-route";

import SOCIAL_CARDS from "../config/social-cards.json";

export function canonicalPath(route: string): string {
  const suffixAt = route.search(/[?#]/u);
  const pathname = suffixAt < 0 ? route : route.slice(0, suffixAt);
  const suffix = suffixAt < 0 ? "" : route.slice(suffixAt);
  const clean = `/${pathname.replace(/^\/+|\/+$/g, "")}`;
  return `${clean === "/" ? "/" : `${clean}/`}${suffix}`;
}

export function pageTitle(locale: Locale, route: string, title: string | readonly string[]): string {
  if (route === "/")
    return formatDocumentTitle("", serverText(locale, "common.seo.homeTitle", undefined, "BanG Dream! Our Notes Database & Wiki"));
  const site = serverText(locale, "common.seo.siteTitle", undefined, "BanG Dream! Our Notes Database");
  return formatDocumentTitle(title, site);
}

const HOME_SEARCH_TERMS = [
  "Our Notes DB", "Our Notes Database", "Our Notes Wiki", "BanG Dream! Our Notes Wiki",
  "Our Notes songs", "Our Notes charts", "Our Notes card database", "Our Notes Snapshots",
  "Our Notes story archive", "Our Notes event tracker", "Our Notes team builder",
  "GEKISO Arena rankings", "Our Notes Live2D", "Our Notes Spine", "Our Notes Sonolus",
];

/** Small, page-specific vocabulary for clients that consume keyword metadata. */
export function pageKeywords(locale: Locale, route: string, title: string): string {
  const kind =
    parseResourceRoute(route)?.kind ?? (route.startsWith("/catalog/") ? route.slice(9).split("/")[0] : undefined);
  const category = kind
    ? serverText(locale, `common.seo.keywords.resources.${kind}`, undefined, "")
    : route === "/"
      ? serverText(locale, "common.seo.keywords.home", undefined, "")
      : route === "/tools"
        ? serverText(locale, "common.seo.keywords.tools", undefined, "")
        : route === "/team-builder"
          ? serverText(locale, "common.seo.keywords.teamBuilder", undefined, "")
          : route === "/stamp-maker" || route === "/tools/stamp-maker"
            ? serverText(locale, "common.seo.keywords.stampMaker", undefined, "")
            : route.startsWith("/chart-editor")
              ? serverText(locale, "common.seo.keywords.chartEditor", undefined, "")
              : "";
  return [
    ...new Set(
      [...(route === "/" ? HOME_SEARCH_TERMS : [withoutSiteSuffix(title)]),
        serverText(locale, "common.seo.keywords.base", undefined, ""), category]
        .flatMap((value) => value.split(",").map((term) => term.trim()))
        .filter(Boolean),
    ),
  ].join(", ");
}

export function pageSummary(locale: Locale, route: string, title: string, description?: string): string {
  const supplied = description?.trim();
  return supplied && supplied !== title.trim() ? supplied : pageDescription(locale, route, title);
}

/** Generic metadata for an entity URL served without its details. */
export function resourceIntroduction(locale: Locale, canonicalRoute: string, titleKey?: string) {
  const resource = parseResourceRoute(canonicalRoute);
  if (!resource) return;
  const category = CATALOG_HUB.find((item) => resourceKindForCollection(item.resource || "") === resource.kind);
  const key = resource.view === "ranking" ? "catalog.rankings.songs.title" : (titleKey ?? category?.label ?? "navigation.catalog");
  const title = t(locale, key, t(locale, "navigation.catalog", "Catalog"));
  const descriptionKey = pageDescriptionKey(locale, `/catalog/${resource.kind}`);
  return {
    title,
    titleKey: key,
    description: serverText(locale, descriptionKey, { title }, title).trim(),
    descriptionKey,
    image: socialCardPath(canonicalRoute, locale),
  };
}

/** The schema.org type of each entity kind's main subject. */
const ENTITY_TYPES: Partial<Record<string, string>> = {
  songs: "MusicRecording",
  characters: "Person",
  bands: "MusicGroup",
  "member-cards": "VisualArtwork",
  "support-cards": "VisualArtwork",
  stickers: "VisualArtwork",
  stamps: "VisualArtwork",
  backgrounds: "VisualArtwork",
  comics: "VisualArtwork",
  "chat-customizations": "VisualArtwork",
  live2d: "VisualArtwork",
  spine: "VisualArtwork",
  stories: "CreativeWork",
  help: "Article",
  announcements: "Article",
};

/** What the rendered page shows, beyond its name and summary. */
export interface StructuredContent {
  entityName?: string;
  alternateNames?: string[];
  items?: { href: string; name: string }[];
  images?: { url: string; label: string }[];
  video?: { url: string; label: string; thumbnailUrl: string; uploadDate: string; width?: number; height?: number };
  published?: string;
  comments?: { author: string; text: string; createdAt: number; likes: number }[];
}

const GAME = {
  "@type": "VideoGame",
  name: "BanG Dream! Our Notes",
  alternateName: ["Our Notes", "バンドリ！アワーノーツ", "交织的乐章", "交織的樂章", "뱅드림! 아워 노트"],
  gamePlatform: ["Android", "iOS"],
  applicationCategory: "Game",
};

export function pageStructuredData(
  origin: string,
  route: string,
  locale: Locale,
  name: string,
  description: string,
  localized = false,
  canonicalRoute = route,
  image?: string,
  keywords = pageKeywords(locale, route, name),
  content: StructuredContent = {},
) {
  const serverPrefix = canonicalRoute.split("/")[1];
  const server = isReleaseServer(serverPrefix) ? serverPrefix : undefined;
  const address = (logicalRoute: string) =>
    `${origin}${canonicalPath(
      logicalRoute === "/"
        ? `/${server ?? "intl"}/${locale}/`
        : ((server ? resourceCollectionHref(logicalRoute, server, locale) : undefined) ??
            (localized ? localePath(logicalRoute, locale) : logicalRoute)),
    )}`;
  const home = address("/");
  const url = `${origin}${canonicalPath(canonicalRoute)}`;
  const game = { ...GAME, "@id": `${origin}/#game` };
  const website = {
    "@type": "WebSite",
    "@id": `${origin}/#website`,
    url: `${origin}/`,
    name: "haneoka",
    alternateName: ["Haneoka", "Haneoka Our Notes Wiki"],
    inLanguage: LOCALES.map(localeTag),
    ...(route === "/" ? { description, keywords } : {}),
  };
  const resource = parseResourceRoute(canonicalRoute);
  const language = localeTag(locale);
  const absolute = (value: string) => new URL(value, origin).href;
  const images = (content.images ?? []).slice(0, 12).map((entry, index) => ({
    "@type": "ImageObject",
    "@id": `${url}#image-${index + 1}`,
    contentUrl: absolute(entry.url),
    url: absolute(entry.url),
    caption: entry.label,
    name: entry.label,
  }));
  const video = content.video
    ? {
        "@type": "VideoObject",
        "@id": `${url}#video`,
        name: content.video.label,
        description,
        contentUrl: absolute(content.video.url),
        thumbnailUrl: absolute(content.video.thumbnailUrl),
        uploadDate: content.video.uploadDate,
        ...(content.video.width && content.video.height ? { width: content.video.width, height: content.video.height } : {}),
        inLanguage: language,
      }
    : undefined;
  const entityType = resource?.id ? ENTITY_TYPES[resource.kind] ?? "Thing" : undefined;
  const entityName = content.entityName || withoutSiteSuffix(name).split(" - ")[0]!;
  const entity = entityType
    ? {
        "@type": entityType,
        "@id": `${url}#subject`,
        name: entityName,
        ...(content.alternateNames?.length ? { alternateName: content.alternateNames } : {}),
        description,
        url,
        ...(image || images[0] ? { image: image ?? images[0]!.contentUrl } : {}),
        ...(content.published && entityType !== "Person" && entityType !== "MusicGroup" && entityType !== "Thing"
          ? { datePublished: content.published }
          : {}),
        ...(entityType === "Article" || entityType === "CreativeWork"
          ? { headline: entityName.slice(0, 110), inLanguage: language }
          : {}),
        ...(entityType === "VisualArtwork" || entityType === "CreativeWork" || entityType === "Article"
          ? { about: { "@id": game["@id"] }, isPartOf: { "@id": game["@id"] } }
          : {}),
        ...(video ? { video: { "@id": video["@id"] } } : {}),
        ...(content.comments?.length
          ? {
              commentCount: content.comments.length,
              comment: content.comments.slice(0, 50).map((comment) => ({
                "@type": "Comment",
                text: comment.text.slice(0, 2000),
                ...(comment.author ? { author: { "@type": "Person", name: comment.author } } : {}),
                ...(comment.createdAt > 0 ? { datePublished: new Date(comment.createdAt).toISOString() } : {}),
                upvoteCount: comment.likes,
              })),
            }
          : {}),
      }
    : undefined;
  const items = !resource?.id && content.items?.length
    ? {
        "@type": "ItemList",
        "@id": `${url}#items`,
        numberOfItems: content.items.length,
        itemListElement: content.items.slice(0, 200).map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: absolute(item.href),
          name: item.name,
        })),
      }
    : undefined;
  const page = {
    "@type": entity ? "ItemPage" : items ? "CollectionPage" : "WebPage",
    "@id": `${url}#page`,
    url,
    name,
    description,
    keywords,
    inLanguage: language,
    isPartOf: { "@id": website["@id"] },
    about: entity ? [{ "@id": entity["@id"] }, { "@id": game["@id"] }] : { "@id": game["@id"] },
    ...(video ? { mainEntity: { "@id": video["@id"] } }
      : entity ? { mainEntity: { "@id": entity["@id"] } } : items ? { mainEntity: { "@id": items["@id"] } } : {}),
    ...(image ? { primaryImageOfPage: { "@type": "ImageObject", url: image } } : {}),
    ...(images.length ? { image: images.map((entry) => ({ "@id": entry["@id"] })) } : {}),
    ...(video ? { video: { "@id": video["@id"] } } : {}),
  };
  const nodes = [game, ...(entity ? [entity] : []), ...(items ? [items] : []), ...images, ...(video ? [video] : [])];
  if (route === "/") return { "@context": "https://schema.org", "@graph": [website, page, ...nodes] };
  const parent = PRIMARY_DESTINATIONS.find((destination) => isDestinationActive(destination, route));
  const canonicalResource = parseResourceRoute(canonicalRoute);
  const collectionPath = canonicalResource?.id
    ? (canonicalResource.kind === "stories" && route.startsWith("/catalog/stories/")
        ? resourceCollectionHref(route, canonicalResource.server, locale)
        : undefined) ?? resourcePath({ ...canonicalResource, id: undefined })
    : undefined;
  const collectionUrl = collectionPath ? absolute(collectionPath) : undefined;
  const collection = canonicalResource
    ? CATALOG_HUB.find((entry) => resourceKindForCollection(entry.resource || "") === canonicalResource.kind)
    : undefined;
  const trail = [
    { name: "haneoka", item: home },
    ...(collectionUrl && canonicalResource
      ? [
          { name: t(locale, "navigation.catalog", "Catalog"), item: address("/catalog") },
          { name: collection ? t(locale, collection.label, canonicalResource.kind) : canonicalResource.kind, item: collectionUrl },
        ]
      : parent && parent.route !== "/" && canonicalPath(parent.route) !== canonicalPath(route)
        ? [{ name: t(locale, parent.label, parent.id), item: address(parent.route) }]
        : []),
    { name: withoutSiteSuffix(name), item: url },
  ];
  return {
    "@context": "https://schema.org",
    "@graph": [
      page,
      ...nodes,
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: trail.map((item, index) => ({ "@type": "ListItem", position: index + 1, ...item })),
      },
    ],
  };
}

export function pageDescriptionKey(locale: Locale, route: string): string {
  if (route === "/tools") return "common.seo.descriptions.tools";
  if (route === "/about") return "legal.about.description";
  if (route === "/announcements") return "navigation.siteAnnouncements";
  // Pages without content of their own carry a sentence written for them, keyed by route.
  const pageKey = route.replace(/^\/(?:catalog\/)?/u, "").split(/[/-]/u).filter(Boolean)
    .map((part, index) => (index ? part[0]!.toUpperCase() + part.slice(1) : part)).join("");
  if (pageKey && serverText(locale, `common.seo.pages.${pageKey}`, undefined, "")) return `common.seo.pages.${pageKey}`;
  const kind =
    parseResourceRoute(route)?.kind ?? (route.startsWith("/catalog/") ? route.slice(9).split("/")[0] : undefined);
  const resource = kind ? `common.seo.resources.${kind}` : "";
  if (resource && serverText(locale, resource, undefined, "")) return resource;
  const key =
    route === "/"
      ? "home"
      : route === "/team-builder"
        ? "teamBuilder"
        : route === "/song-puzzle" || route === "/tools/song-puzzle"
          ? "songPuzzle"
      : route === "/stamp-maker" || route === "/tools/stamp-maker"
        ? "stampMaker"
        : route.startsWith("/chart-editor")
          ? "chartEditor"
          : /\/(?:game-)?announcements(?:\/|$)/u.test(route)
            ? "announcements"
            : route === "/catalog"
              ? "catalog"
              : route.startsWith("/catalog/")
                ? "catalogItem"
                : route === "/about"
                  ? "about"
                  : route === "/community/tags"
                    ? "communityTags"
                    : route === "/community/playlists"
                      ? "communityPlaylists"
                      : route === "/community/gbp/songs"
                        ? "communitySongs"
                        : route.startsWith("/community/gbp/stories/")
                          ? "communityStories"
                          : route.startsWith("/community")
                            ? "community"
                            : route === "/terms"
                              ? "terms"
                              : route === "/privacy"
                                ? "privacy"
                                : "general";
  return `common.seo.descriptions.${key}`;
}

export function pageDescription(locale: Locale, route: string, title: string): string {
  return serverText(locale, pageDescriptionKey(locale, route), { title }, title).trim();
}

/** The designed card of the page's closest navigation destination; server pages sit under /catalog. */
export function socialCardPath(route: string, locale: Locale = localeFromPath(route) ?? "en"): string {
  const cards = SOCIAL_CARDS as Record<string, Record<Locale, string>>;
  const path = canonicalPath(route).replace(/\/$/u, "") || "/";
  const server = /^\/(?:jp|intl)(?=\/)/u.test(path);
  const logical = path.replace(/^\/(?:jp|intl)(?=\/)/u, "").replace(/^\/(?:ja|en|ko|zh-CN|zh-TW)(?=\/|$)/u, "") || "/";
  const candidates = server && logical !== "/" ? [`/catalog${logical}`, logical]
    : logical === "/announcements" ? ["/"] : [logical];
  let best = "/";
  for (const candidate of candidates)
    for (const key of Object.keys(cards))
      if (key.length > best.length && (candidate === key || candidate.startsWith(`${key}/`))) best = key;
  return `/images/${cards[best]![locale]}`;
}
