// L3 — GEB
// Input: A community document request, its shell response, and the community APIs and public profile database.
// Output: Public HTML metadata and text for community items or a 404 for confirmed missing items.
// Pos: [Map](L2.md); makes client-rendered community documents describe themselves to search engines.
// Effects/Dependencies: Reads guest data; on a guest 404, checks viewer access before replacing the shell.
import { publicStoryUpdates } from "./community-stories";
import { publicChartUpdates } from "./community-charts";
import { entityThreadSql } from "./community-entity-guard";
import { forumReadSql } from "./community-forums";
import { readPublicProfileMetadata } from "./public-profile";
import { parseCommunityChartDocument } from "../src/lib/community-chart-route";
import { parseCommunityStoryDocument } from "../src/lib/community-story-route";
import { COMMUNITY_SITEMAP_KINDS, communitySitemapPath } from "../src/lib/site-community";
import { siteOrigin } from "../src/lib/site-origin";

const LOCALE = "(ja|en|zh-TW|zh-CN|ko)";
const POST = new RegExp(`^/${LOCALE}/community/posts/([0-9a-f-]{36})/?$`, "u");
const PLAYLIST = new RegExp(`^/${LOCALE}/community/playlists/([0-9a-f-]{36})/?$`, "u");
const PROFILE = new RegExp(`^/${LOCALE}/community/users/([1-9]\\d{0,15})/?$`, "u");
const ENTITY_PATH = new RegExp(`^/${LOCALE}/community/(?:users/[^/]+|posts/(?!new/?$)[^/]+|charts/[^/]+(?:/chart)?|stories/[^/]+(?:/revisions/[^/]+)?(?:/story)?)/?$`, "u");
const COMMENTS = 50;

type Json = Record<string, unknown>;
type Reader = (path: string, viewer?: boolean) => Promise<Response>;

interface Described {
  name: string;
  links?: { name: string; href: string; by: string }[];
  description: string;
  text: string[];
  meta: string[];
  image?: string;
  structured: Json;
  comments?: Comment[];
}

interface Comment { author: string; authorUid: unknown; text: string; createdAt: number; likes: number }

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const string = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const date = (value: unknown) => (typeof value === "number" && value > 0 ? new Date(value).toISOString() : undefined);
/** Markdown and markup reduced to the words a reader sees. */
const plain = (value: string) =>
  value
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/<[^>]+>/gu, " ")
    .replace(/[#>*_`~|]+/gu, " ")
    .replace(/[ \t]+/gu, " ")
    .trim();
const summary = (value: string, limit = 200) => {
  const text = value.replace(/\s+/gu, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};
const localized = (names: unknown, locale: string) => {
  const record = names && typeof names === "object" ? (names as Json) : {};
  return string(record[locale]) || string(record.en) || string(record.ja);
};
const structuredAuthor = (name: string, uid: unknown, profiles: string) => name
  ? { author: { "@type": "Person", name, ...(typeof uid === "number" ? { url: `${profiles}${uid}/` } : {}) } }
  : {};

/** The comments a guest sees first, as plain words. */
const commentsOf = (value: Json | null): Comment[] =>
  ((value?.comments as Json[] | undefined) ?? [])
    .filter((comment) => !comment.moderationStatus || comment.moderationStatus === "allow")
    .map((comment) => ({
      author: string(comment.authorName),
      authorUid: comment.authorUid,
      text: plain(string(comment.body).replace(/\[sticker=[^\]]*\]([^[]*)\[\/sticker\]/gu, "$1")),
      createdAt: Number(comment.createdAt) || 0,
      likes: Number(comment.likeCount) || 0,
    }))
    .filter((comment) => comment.text)
    .slice(0, COMMENTS);

const structuredComments = (comments: Comment[], profiles: string) => comments.length
  ? {
      commentCount: comments.length,
      comment: comments.map((comment) => ({
        "@type": "Comment",
        text: comment.text,
        ...structuredAuthor(comment.author, comment.authorUid, profiles),
        ...(date(comment.createdAt) ? { datePublished: date(comment.createdAt) } : {}),
        ...(comment.likes ? { upvoteCount: comment.likes } : {}),
      })),
    }
  : {};

function describeStory(value: Json, locale: string, url: string): Described | null {
  const story = value.story as Json | undefined;
  if (!story || !story.publishedRevision || (story.visibility && story.visibility !== "public")) return null;
  const name = string(story.title);
  if (!name) return null;
  const about = plain(string(story.summary));
  const author = string(story.ownerName);
  return {
    name,
    description: summary(about || author),
    text: about ? about.split(/\n+/u).map((line) => line.trim()).filter(Boolean) : [],
    meta: author ? [author] : [],
    ...(string(story.coverUrl) ? { image: string(story.coverUrl) } : {}),
    structured: {
      "@type": "CreativeWork",
      "@id": `${url}#story`,
      url,
      name,
      genre: "Visual novel story",
      inLanguage: locale,
      ...(author ? { author: { "@type": "Person", name: author } } : {}),
      ...(about ? { abstract: about } : {}),
      ...(string(story.coverUrl) ? { image: string(story.coverUrl) } : {}),
      ...(date(story.publishedAt) ? { datePublished: date(story.publishedAt) } : {}),
      isPartOf: { "@id": "/#game" },
    },
  };
}

function describePlaylist(value: Json, locale: string, url: string): Described | null {
  const playlist = value.playlist as Json | undefined;
  if (!playlist || playlist.visibility !== "public") return null;
  const name = string(playlist.title);
  if (!name) return null;
  const about = plain(string(playlist.description));
  const author = string((playlist.owner as Json | undefined)?.name);
  const tracks = ((playlist.tracks as Json[] | undefined) ?? []).filter((track) => string(track.musicId) && string(track.server));
  return {
    name,
    description: summary(about || author),
    text: about ? about.split(/\n+/u).map((line) => line.trim()).filter(Boolean) : [],
    meta: author ? [author] : [],
    structured: {
      "@type": "MusicPlaylist",
      "@id": `${url}#playlist`,
      url,
      name,
      inLanguage: locale,
      ...(about ? { description: about } : {}),
      ...(author ? { author: { "@type": "Person", name: author } } : {}),
      numTracks: tracks.length,
      track: tracks.slice(0, 200).map((track) => ({ "@type": "MusicRecording", url: `/${string(track.server)}/${locale}/songs/${string(track.musicId)}/` })),
      ...(date(playlist.publishedAt) ? { datePublished: date(playlist.publishedAt) } : {}),
      ...(date(playlist.updatedAt) ? { dateModified: date(playlist.updatedAt) } : {}),
    },
  };
}

function describePost(value: Json, locale: string, url: string, profiles: string): Described | null {
  const post = value.post as Json | undefined;
  if (!post || post.status !== "published" || post.visibility !== "public" || post.deletedAt) return null;
  const name = string(post.title);
  const body = plain(string(post.body));
  if (!name) return null;
  const forum = localized((post.forum as Json | undefined)?.names, locale);
  const author = string(post.authorName);
  return {
    name,
    description: summary(body || [forum, author].filter(Boolean).join(/^zh/u.test(locale) ? "，" : locale === "ja" ? "、" : ", ")),
    text: body.split(/\n{2,}|\r?\n/u).map((line) => line.trim()).filter(Boolean),
    meta: [forum, author].filter(Boolean),
    structured: {
      "@type": "DiscussionForumPosting",
      "@id": `${url}#post`,
      url,
      headline: name.slice(0, 110),
      text: body,
      inLanguage: locale,
      ...structuredAuthor(author, post.authorUid, profiles),
      ...(date(post.createdAt) ? { datePublished: date(post.createdAt) } : {}),
      ...(date(post.lastEditedAt ?? post.updatedAt) ? { dateModified: date(post.lastEditedAt ?? post.updatedAt) } : {}),
      ...(forum ? { articleSection: forum } : {}),
      interactionStatistic: [
        { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: Number(post.commentCount) || 0 },
        { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: Number(post.likeCount) || 0 },
      ],
    },
  };
}

function describeChart(value: Json, locale: string, url: string): Described | null {
  const chart = value.chart as Json | undefined;
  if (!chart || (chart.visibility && chart.visibility !== "public")) return null;
  const title = string(chart.title);
  if (!title) return null;
  const artist = string(chart.artist);
  const charter = string(chart.charter) || string(chart.ownerName);
  const level = [string(chart.difficulty).toUpperCase(), string(chart.level)].filter(Boolean).join(" ");
  const analysis = (chart.analysis as Json | undefined) ?? {};
  const notes = Number(analysis.n) || 0;
  const bpm = Number(analysis.maxBpm) || 0;
  const seconds = Number(analysis.time) || 0;
  const facts = [
    artist,
    charter,
    level,
    notes ? `${notes} Notes` : "",
    bpm ? `${bpm} BPM` : "",
    seconds ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}` : "",
  ].filter(Boolean);
  const about = string(chart.summary);
  return {
    name: title,
    description: summary([about, facts.join(/^zh/u.test(locale) ? "，" : locale === "ja" ? "、" : ", ")].filter(Boolean).join(" ")),
    text: about ? [about] : [],
    meta: facts,
    ...(string(chart.coverUrl) ? { image: string(chart.coverUrl) } : {}),
    structured: {
      "@type": "CreativeWork",
      "@id": `${url}#chart`,
      url,
      name: `${title}${level ? ` (${level})` : ""}`,
      genre: "Rhythm game chart",
      inLanguage: locale,
      ...(charter ? { author: { "@type": "Person", name: charter } } : {}),
      ...(about ? { abstract: about } : {}),
      about: { "@type": "MusicRecording", name: title, ...(artist ? { byArtist: { "@type": "MusicGroup", name: artist } } : {}) },
      ...(string(chart.coverUrl) ? { image: string(chart.coverUrl) } : {}),
      ...(date(chart.publishedAt) ? { datePublished: date(chart.publishedAt) } : {}),
      ...(date(chart.updatedAt) ? { dateModified: date(chart.updatedAt) } : {}),
      isPartOf: { "@id": "/#game" },
    },
  };
}

const COMMENTS_LABEL: Record<string, string> = { ja: "コメント", en: "Comments", "zh-TW": "留言", "zh-CN": "评论", ko: "댓글" };

const LIST = new RegExp(`^/${LOCALE}/community/(feeds|latest|charts|stories)/?$`, "u");

function describeProfile(profile: NonNullable<Awaited<ReturnType<typeof readPublicProfileMetadata>>>, url: string): Described {
  const name = string(profile.displayName);
  const bio = plain(string(profile.bio));
  const image = string(profile.avatarUrl);
  return {
    name,
    description: summary(bio || name),
    text: bio ? [bio] : [],
    meta: [],
    ...(image ? { image } : {}),
    structured: {
      "@type": "ProfilePage",
      "@id": `${url}#profile`,
      url,
      ...(date(profile.joinedAt) ? { dateCreated: date(profile.joinedAt) } : {}),
      mainEntity: {
        "@type": "Person",
        "@id": `${url}#person`,
        name,
        identifier: String(profile.uid),
        ...(profile.handle ? { alternateName: profile.handle } : {}),
        ...(bio ? { description: bio } : {}),
        ...(image ? { image: new URL(image, url).href } : {}),
      },
    },
  };
}

const publicJson = async (response: Response) => {
  if (response.ok) return response.json<Json>();
  await response.body?.cancel();
  return null;
};

/** A community list described by the items a guest sees first. */
async function describeList(kind: string, locale: string, path: string, read: Reader): Promise<Described | null> {
  const charts = kind === "charts", stories = kind === "stories";
  const collection = charts ? "charts" : stories ? "stories" : "posts";
  const value = await read(`/api/v1/community/${collection}${stories ? "" : "?limit=40"}`).then(publicJson).catch(() => null);
  const rows = ((value?.[collection] as Json[] | undefined) ?? []).filter((row) => string(row.title)).slice(0, 40);
  if (!rows.length) return null;
  const mark = /^(?:zh|ja)/u.test(locale) ? "、" : ", ";
  const names = rows.map((row) => string(row.title));
  const links = rows.map((row) => ({
    name: string(row.title),
    href: `/${locale}/community/${collection}/${string(row.id)}/`,
    by: string(charts ? row.charter || row.ownerName : stories ? row.ownerName : row.authorName),
  }));
  return {
    name: "",
    description: summary(names.join(mark), 240),
    text: [],
    meta: [],
    links,
    structured: {
      "@type": "ItemList",
      "@id": `${path}#items`,
      numberOfItems: links.length,
      itemListElement: links.map((link, index) => ({ "@type": "ListItem", position: index + 1, url: link.href, name: link.name })),
    },
  };
}

/** Rewrites a community document shell so its head and main describe the item it shows. */
export async function describeCommunityDocument(
  request: Request,
  response: Response,
  env: Env,
  read: Reader,
  missing: (locale: string) => Promise<Response>,
): Promise<Response> {
  if (response.status !== 200 || !response.headers.get("Content-Type")?.includes("text/html")) return response;
  const url = new URL(request.url);
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  const list = LIST.exec(url.pathname);
  if (list) {
    const described = await describeList(list[2]!, list[1]!, path, read);
    return described ? rewrite(url, response, described, false, list[1]!) : response;
  }
  const post = POST.exec(url.pathname);
  const chart = parseCommunityChartDocument(url.pathname);
  const story = parseCommunityStoryDocument(url.pathname);
  const playlist = PLAYLIST.exec(url.pathname);
  const profile = PROFILE.exec(url.pathname);
  const locale = post?.[1] ?? chart?.locale ?? story?.locale ?? playlist?.[1] ?? profile?.[1];
  const id = post?.[2] ?? chart?.id ?? story?.id ?? playlist?.[2] ?? profile?.[2];
  if (!locale || !id) {
    const invalid = ENTITY_PATH.exec(url.pathname);
    return invalid ? missing(invalid[1]!) : response;
  }
  const origin = siteOrigin(url);
  const canonical = `${origin}${path}`;
  if (profile) {
    if (!env.DB) return response;
    const uid = Number(id);
    const content = Number.isSafeInteger(uid) ? await readPublicProfileMetadata(env, uid) : null;
    if (!content) return missing(locale);
    return rewrite(url, response, describeProfile(content, canonical), true, locale, canonical);
  }
  const kind = post ? "posts" : chart ? "charts" : story ? "stories" : "playlists";
  const detail = `/api/v1/community/${kind}/${id}`;
  const draft = Boolean(chart || story) && url.searchParams.get("draft") === "1";
  const revision = story?.revision ?? (chart ? url.searchParams.get("revision") : null);
  const detailPath = revision ? `${detail}?revision=${encodeURIComponent(revision)}` : detail;
  const guest = await read(detailPath);
  if (guest.status === 404) {
    await guest.body?.cancel();
    if (request.headers.has("Cookie") || request.headers.has("Authorization")) {
      const viewer = await read(`${detailPath}${draft ? `${revision ? "&" : "?"}draft=1` : ""}`, true);
      await viewer.body?.cancel();
      if (viewer.status !== 404) return response;
    }
    return missing(locale);
  }
  if (chart?.player || story?.reader || revision || draft) {
    await guest.body?.cancel();
    return response;
  }
  const value = await publicJson(guest);
  if (!value) return response;
  const describe = { posts: describePost, charts: describeChart, stories: describeStory, playlists: describePlaylist }[kind];
  const profiles = `${origin}/${locale}/community/users/`;
  const item = describe(value, locale, canonical, profiles);
  if (!item) return response;
  const thread = post ? null : await read(`/api/v1/community/entity-threads/community-${kind}/${id}`).then(publicJson).catch(() => null);
  item.comments = commentsOf(post ? value : thread);
  Object.assign(item.structured, structuredComments(item.comments, profiles));
  return rewrite(url, response, item, true, locale, canonical);
}

function rewrite(url: URL, response: Response, item: Described, own: boolean, locale: string, canonical?: string): Response {
  let siteTitle = "";
  const mark = /^zh/u.test(locale) ? "，" : locale === "ja" ? "、" : ", ";
  const graph = JSON.stringify({ "@context": "https://schema.org", "@graph": [item.structured] }).replaceAll("<", "\\u003c");
  const discussion = item.comments?.length
    ? `<section><h2>${escapeHtml(COMMENTS_LABEL[locale] ?? COMMENTS_LABEL.en!)}</h2>${item.comments.map((comment) =>
      `<article><p><strong>${escapeHtml(comment.author)}</strong>${date(comment.createdAt) ? ` <time datetime="${date(comment.createdAt)}">${date(comment.createdAt)!.slice(0, 10)}</time>` : ""}</p>${
        comment.text.split(/\n+/u).map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</article>`).join("")}</section>`
    : "";
  const article = item.links?.length
    ? `<nav class="sr-only" data-document-fallback><ul>${item.links.map((link) => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.name)}</a>${link.by ? ` ${escapeHtml(link.by)}` : ""}</li>`).join("")}</ul></nav>`
    : `<article class="sr-only" data-document-fallback><h1>${escapeHtml(item.name)}</h1>${
      item.meta.length ? `<p>${escapeHtml(item.meta.join(mark))}</p>` : ""}${item.text.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}${discussion}</article>`;
  let rewriter = new HTMLRewriter()
    .on('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]', {
      element(element) {
        element.setAttribute("content", item.description);
        element.removeAttribute("data-interface-description-key");
      },
    })
    .on('script[type="application/ld+json"]', {
      text(text) { text.replace(text.lastInTextNode ? graph : "", { html: true }); },
    })
    .on("main", { element(element) { element.prepend(article, { html: true }); } });
  // An item names the page; a list keeps the page's own title.
  if (own)
    rewriter = rewriter
      .on("title", {
        text(text) {
          siteTitle += text.text;
          if (!text.lastInTextNode) { text.remove(); return; }
          const at = siteTitle.indexOf(" - haneoka");
          text.replace(escapeHtml(`${item.name}${at >= 0 ? siteTitle.slice(at) : " - haneoka"}`), { html: true });
        },
      })
      .on('meta[property="og:title"], meta[name="twitter:title"], meta[property="og:image:alt"]', {
        element(element) { element.setAttribute("content", item.name); },
      })
      .on('meta[property="og:type"]', { element(element) {
        element.setAttribute("content", item.structured["@type"] === "ProfilePage" ? "profile" : "article");
      } })
      .on('meta[property="og:image"], meta[name="twitter:image"]', {
        element(element) { if (item.image) element.setAttribute("content", new URL(item.image, url).href); },
      });
  if (canonical)
    rewriter = rewriter
      .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", canonical); } })
      .on('meta[property="og:url"]', { element(element) { element.remove(); } })
      .on("head", { element(element) {
        element.append(`<meta property="og:url" content="${escapeHtml(canonical)}">`, { html: true });
      } });
  return rewriter.transform(response);
}

const SITEMAP_LOCALES = ["ja", "en", "zh-TW", "zh-CN", "ko"] as const;
const SITEMAP_TAGS: Record<(typeof SITEMAP_LOCALES)[number], string> = { ja: "ja-JP", en: "en", "zh-TW": "zh-TW", "zh-CN": "zh-CN", ko: "ko" };
const SITEMAP_LIMIT = 4_000;

const SITEMAP_DECLARATION = `<?xml version="1.0" encoding="UTF-8"?>`;
const SITEMAP_NS = `xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"`;

async function publicPostUpdates(env: Env, limit: number) {
  const rows = await env.DB.prepare(
      `SELECT post.id AS id, post.updated_at AS updated FROM community_post AS post
       WHERE post.status = 'published' AND post.deleted_at IS NULL AND post.moderation_status = 'allow'
         AND post.visibility = 'public' AND post.archived_at IS NULL
         AND EXISTS (SELECT 1 FROM community_profile AS profile WHERE profile.user_id = post.author_id
           AND profile.status <> 'deleted' AND profile.display_name IS NOT NULL)
         AND NOT ${entityThreadSql("post.id")} AND ${forumReadSql("post", "NULL")}
       ORDER BY post.updated_at DESC, post.id LIMIT ?`,
  ).bind(limit).all<{ id: string; updated: number }>();
  return rows.results;
}

export async function serveCommunitySitemap(request: Request, env: Env, origin: string): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const pathname = new URL(request.url).pathname;
  const sitemapHeaders = { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" };
  if (pathname === "/sitemap-community.xml") {
    const links = COMMUNITY_SITEMAP_KINDS.map((kind) => `<sitemap><loc>${origin}${communitySitemapPath(kind)}</loc></sitemap>`).join("");
    return new Response(request.method === "HEAD" ? null : `${SITEMAP_DECLARATION}<sitemapindex ${SITEMAP_NS}>${links}</sitemapindex>`, {
      headers: sitemapHeaders,
    });
  }
  const kind = COMMUNITY_SITEMAP_KINDS.find((entry) => communitySitemapPath(entry) === pathname);
  if (!kind) return null;
  if (request.method === "HEAD") return new Response(null, { headers: sitemapHeaders });
  const key = new Request(`${origin}${pathname}`);
  const cached = await caches.default.match(key).catch(() => undefined);
  if (cached) return cached;
  const load = { posts: publicPostUpdates, charts: publicChartUpdates, stories: publicStoryUpdates }[kind];
  const entries = await load(env, SITEMAP_LIMIT);
  const body = `${SITEMAP_DECLARATION}<urlset ${SITEMAP_NS} xmlns:xhtml="http://www.w3.org/1999/xhtml">${entries
    .map((entry) => {
      const url = (locale: string) => `${origin}/${locale}/community/${kind}/${entry.id}/`;
      const links = SITEMAP_LOCALES.map((locale) => `<xhtml:link rel="alternate" hreflang="${SITEMAP_TAGS[locale]}" href="${url(locale)}"/>`).join("")
        + `<xhtml:link rel="alternate" hreflang="x-default" href="${url("en")}"/>`;
      const modified = entry.updated > 0 ? `<lastmod>${new Date(entry.updated).toISOString()}</lastmod>` : "";
      return SITEMAP_LOCALES.map((locale) => `<url><loc>${url(locale)}</loc>${modified}${links}</url>`).join("");
    })
    .join("")}</urlset>`;
  const response = new Response(body, { headers: sitemapHeaders });
  await caches.default.put(key, response.clone()).catch(() => undefined);
  return response;
}
