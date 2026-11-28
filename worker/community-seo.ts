// L3 — GEB
// Input: A community post or chart document request, its shell HTML response and a guest reader of the public community API.
// Output: The shell with the item's own title, description, structured data and readable text in `<main>`.
// Pos: [Map](L2.md); makes client-rendered community documents describe themselves to search engines.
// Effects/Dependencies: Reads the same public JSON a guest browser would; items a guest cannot read leave the shell unchanged.
const LOCALE = "(ja|en|zh-TW|zh-CN|ko)";
const POST = new RegExp(`^/${LOCALE}/community/posts/([0-9a-f-]{36})/?$`, "u");
const CHART = new RegExp(`^/${LOCALE}/community/charts/([0-9a-f-]{36})/?$`, "u");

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
}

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

function describePost(value: Json, locale: string, url: string): Described | null {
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
      ...(author ? { author: { "@type": "Person", name: author } } : {}),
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

const LIST = new RegExp(`^/${LOCALE}/community/(feeds|latest|charts)/?$`, "u");

/** A community list described by the items a guest sees first. */
async function describeList(kind: string, locale: string, path: string, read: Reader): Promise<Described | null> {
  const charts = kind === "charts";
  const value = await read(charts ? "/api/v1/community/charts?limit=40" : "/api/v1/community/posts?limit=40").catch(() => null);
  const rows = ((value?.[charts ? "charts" : "posts"] as Json[] | undefined) ?? []).filter((row) => string(row.title));
  if (!rows.length) return null;
  const mark = /^(?:zh|ja)/u.test(locale) ? "、" : ", ";
  const names = rows.map((row) => string(row.title));
  const links = rows.map((row) => ({
    name: string(row.title),
    href: `/${locale}/community/${charts ? "charts" : "posts"}/${string(row.id)}/`,
    by: string(charts ? row.charter || row.ownerName : row.authorName),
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
  const match = post ?? chart;
  if (!match) return response;
  const [, locale, id] = match as unknown as [string, string, string];
  const value = await read(post ? `/api/v1/community/posts/${id}` : `/api/v1/community/charts/${id}`).catch(() => null);
  const item = value ? (post ? describePost(value, locale, path) : describeChart(value, locale, path)) : null;
  return item ? rewrite(url, response, item, true, locale) : response;
}

function rewrite(url: URL, response: Response, item: Described, own: boolean, locale: string): Response {
  let siteTitle = "";
  const mark = /^zh/u.test(locale) ? "，" : locale === "ja" ? "、" : ", ";
  const graph = JSON.stringify({ "@context": "https://schema.org", "@graph": [item.structured] }).replaceAll("<", "\\u003c");
  const article = item.links?.length
    ? `<nav class="sr-only" data-document-fallback><ul>${item.links.map((link) => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.name)}</a>${link.by ? ` ${escapeHtml(link.by)}` : ""}</li>`).join("")}</ul></nav>`
    : `<article class="sr-only" data-document-fallback><h1>${escapeHtml(item.name)}</h1>${
      item.meta.length ? `<p>${escapeHtml(item.meta.join(mark))}</p>` : ""}${item.text.slice(0, 80).map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</article>`;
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
  return rewriter.transform(response);
}

const SITEMAP_LOCALES = ["ja", "en", "zh-TW", "zh-CN", "ko"] as const;
const SITEMAP_TAGS: Record<(typeof SITEMAP_LOCALES)[number], string> = { ja: "ja-JP", en: "en", "zh-TW": "zh-TW", "zh-CN": "zh-CN", ko: "ko" };
const SITEMAP_LIMIT = 4_000;

/**
 * `/sitemap-community.xml`: every post and chart a guest can read, in each
 * language with its alternates. The edge keeps it for an hour, so crawls cost
 * two indexed reads at most that often.
 */
export async function serveCommunitySitemap(request: Request, env: Env, origin: string, forumReadable: string): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/sitemap-community.xml" || !["GET", "HEAD"].includes(request.method)) return null;
  const key = new Request(`${origin}/sitemap-community.xml`, { method: "GET" });
  const cached = await caches.default.match(key).catch(() => undefined);
  if (cached) return cached;
  const [posts, charts] = await Promise.all([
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
  ]);
  const entries = [
    ...posts.results.map((row) => ({ path: (locale: string) => `/${locale}/community/posts/${row.id}/`, updated: row.updated })),
    ...charts.results.map((row) => ({ path: (locale: string) => `/${locale}/community/charts/${row.id}/`, updated: row.updated })),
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
