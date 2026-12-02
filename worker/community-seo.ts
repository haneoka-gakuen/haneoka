// L3 — GEB
// Input: A community post, chart, story or playlist document request, its shell HTML response and a guest reader of the public community API.
// Output: The shell with item metadata, a canonical URL for public posts, structured author links, and public text in `<main>`.
// Pos: [Map](L2.md); makes client-rendered community documents describe themselves to search engines.
// Effects/Dependencies: Reads the same public JSON a guest browser would; items a guest cannot read leave the shell unchanged.
import { publicStoryUpdates } from "./community-stories";
import { siteOrigin } from "../src/lib/site-origin";

const LOCALE = "(ja|en|zh-TW|zh-CN|ko)";
const POST = new RegExp(`^/${LOCALE}/community/posts/([0-9a-f-]{36})/?$`, "u");
const CHART = new RegExp(`^/${LOCALE}/community/charts/([0-9a-f-]{36})/?$`, "u");
const STORY = new RegExp(`^/${LOCALE}/community/stories/([0-9a-f-]{36})/?$`, "u");
const PLAYLIST = new RegExp(`^/${LOCALE}/community/playlists/([0-9a-f-]{36})/?$`, "u");
const COMMENTS = 50;

type Json = Record<string, unknown>;
type Reader = (path: string) => Promise<Json | null>;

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
        text: comment.text.slice(0, 2000),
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
      text: body.slice(0, 5000),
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

/** A community list described by the items a guest sees first. */
async function describeList(kind: string, locale: string, path: string, read: Reader): Promise<Described | null> {
  const charts = kind === "charts", stories = kind === "stories";
  const collection = charts ? "charts" : stories ? "stories" : "posts";
  const value = await read(`/api/v1/community/${collection}${stories ? "" : "?limit=40"}`).catch(() => null);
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
export async function describeCommunityDocument(url: URL, response: Response, read: Reader): Promise<Response> {
  if (response.status !== 200 || !response.headers.get("Content-Type")?.includes("text/html")) return response;
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  const list = LIST.exec(url.pathname);
  if (list) {
    const described = await describeList(list[2]!, list[1]!, path, read);
    return described ? rewrite(url, response, described, false, list[1]!) : response;
  }
  const post = POST.exec(url.pathname);
  const chart = post ? null : CHART.exec(url.pathname);
  const story = post || chart ? null : STORY.exec(url.pathname);
  const playlist = post || chart || story ? null : PLAYLIST.exec(url.pathname);
  const match = post ?? chart ?? story ?? playlist;
  if (!match) return response;
  const [, locale, id] = match as unknown as [string, string, string];
  const kind = post ? "posts" : chart ? "charts" : story ? "stories" : "playlists";
  // A post carries its own first comments; the others keep theirs in an entity thread.
  const [value, thread] = await Promise.all([
    read(`/api/v1/community/${kind}/${id}`).catch(() => null),
    post ? null : read(`/api/v1/community/entity-threads/community-${kind}/${id}`).catch(() => null),
  ]);
  const describe = { posts: describePost, charts: describeChart, stories: describeStory, playlists: describePlaylist }[kind];
  const origin = siteOrigin(url);
  const canonical = post ? `${origin}${path}` : undefined;
  const profiles = `${origin}/${locale}/community/users/`;
  const item = value ? describe(value, locale, canonical ?? path, profiles) : null;
  if (!item) return response;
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
      item.meta.length ? `<p>${escapeHtml(item.meta.join(mark))}</p>` : ""}${item.text.slice(0, 80).map((line) => `<p>${escapeHtml(line)}</p>`).join("")}${discussion}</article>`;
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
      .on('meta[property="og:type"]', { element(element) { element.setAttribute("content", "article"); } })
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

/**
 * `/sitemap-community.xml`: every post, chart and story a guest can read, in each
 * language with its alternates. The edge keeps it for an hour, so crawls cost
 * two indexed reads at most that often.
 */
export async function serveCommunitySitemap(request: Request, env: Env, origin: string, forumReadable: string): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/sitemap-community.xml" || !["GET", "HEAD"].includes(request.method)) return null;
  const key = new Request(`${origin}/sitemap-community.xml`, { method: "GET" });
  const cached = await caches.default.match(key).catch(() => undefined);
  if (cached) return cached;
  const [posts, charts, stories] = await Promise.all([
    env.DB.prepare(
      `SELECT post.id AS id, post.updated_at AS updated FROM community_post AS post
       WHERE post.status = 'published' AND post.deleted_at IS NULL AND post.moderation_status = 'allow'
         AND post.visibility = 'public' AND post.archived_at IS NULL
         AND EXISTS (SELECT 1 FROM community_profile AS profile WHERE profile.user_id = post.author_id
           AND profile.status <> 'deleted' AND profile.display_name IS NOT NULL)
         AND ${forumReadable}
       ORDER BY post.updated_at DESC LIMIT ?`,
    ).bind(null, SITEMAP_LIMIT).all<{ id: string; updated: number }>(),
    env.DB.prepare(
      `SELECT id, updated_at AS updated FROM community_chart
       WHERE deleted_at IS NULL AND published_revision IS NOT NULL AND visibility = 'public'
       ORDER BY updated_at DESC LIMIT ?`,
    ).bind(SITEMAP_LIMIT).all<{ id: string; updated: number }>(),
    publicStoryUpdates(env, SITEMAP_LIMIT).catch(() => []),
  ]);
  const entries = [
    ...posts.results.map((row) => ({ path: (locale: string) => `/${locale}/community/posts/${row.id}/`, updated: row.updated })),
    ...charts.results.map((row) => ({ path: (locale: string) => `/${locale}/community/charts/${row.id}/`, updated: row.updated })),
    ...stories.map((row) => ({ path: (locale: string) => `/${locale}/community/stories/${row.id}/`, updated: row.updated })),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${entries
    .flatMap((entry) => {
      const links = SITEMAP_LOCALES.map((locale) => `<xhtml:link rel="alternate" hreflang="${SITEMAP_TAGS[locale]}" href="${origin}${entry.path(locale)}"/>`).join("")
        + `<xhtml:link rel="alternate" hreflang="x-default" href="${origin}${entry.path("en")}"/>`;
      const modified = entry.updated > 0 ? `<lastmod>${new Date(entry.updated).toISOString()}</lastmod>` : "";
      return SITEMAP_LOCALES.map((locale) => `<url><loc>${origin}${entry.path(locale)}</loc>${modified}${links}</url>`);
    })
    .join("")}</urlset>`;
  const response = new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
  await caches.default.put(key, response.clone()).catch(() => undefined);
  return response;
}
