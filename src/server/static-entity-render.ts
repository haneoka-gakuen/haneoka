// L3 — GEB
// Input: Frozen entity props, shared shell data, discussion, release and compiled client assets.
// Output: A private full-document cache entry for deterministic story and skill routes.
// Pos: [Map](L2-2.md); Astro prerender reuse before the public visibility pass.
// Effects/Dependencies: Reads frozen inputs and local artifacts. All hits still pass publication filtering.
import type { APIContext } from "astro";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { parseResourceRoute } from "../lib/resource-route";
import { contentPublished } from "../lib/content-publication";
import { serializePageData } from "../lib/page-data-codec";
import type { SearchableStoryPage } from "../lib/searchable-stories";
import type { SkillCatalogEntry, SkillCatalogPayload } from "./skill-catalog";
import { storyPageArtwork } from "./story-page-artwork";
import { localizedSocialImage } from "./social-image";
import { catalogEntityData, STORY_PAYLOAD_SCHEMA } from "../lib/entity-graph";
import { pageComments } from "./entity-comments";
import { publicForumDirectory } from "./public-forum-directory";
import { themeCharacters } from "./theme-characters";
import { staticVisibilityTime } from "./static-visibility";
import { hasMaterialStyles } from "./material-ssr-styles";
import { transformEntry } from "./static-transform-cache";

type DocumentRecord = { html: string; headers: [string, string][] };
const shells = new Map<string, Promise<string>>();
function shellIdentity(locale: string) {
  let identity = shells.get(locale);
  if (!identity) {
    identity = Promise.all([themeCharacters(locale), publicForumDirectory()]).then(([theme, forums]) => {
      const assets = fs
        .readdirSync(".output/public/_astro", { recursive: true, encoding: "utf8" })
        .filter((file) => !file.startsWith("material-ssr/"))
        .sort();
      return createHash("sha256")
        .update(
          JSON.stringify({
            theme,
            forums,
            assets,
            hosts: process.env.COMMUNITY_HIDDEN_HOSTS,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        )
        .digest("hex");
    });
    shells.set(locale, identity);
  }
  return identity;
}

function entirelyPublished(value: unknown, now: number): boolean {
  if (!value || typeof value !== "object") return true;
  return contentPublished(value, now) && Object.values(value).every((child) => entirelyPublished(child, now));
}

async function inputs(route: NonNullable<ReturnType<typeof parseResourceRoute>>, page: unknown) {
  const { server, kind, id } = route;
  if (!id || !page) return;
  if (kind === "stories") {
    const payload = await catalogEntityData(server, kind, id);
    if (payload?.schema !== STORY_PAYLOAD_SCHEMA) return;
    const story = page as SearchableStoryPage;
    return { payload, page: story, image: storyPageArtwork(story, payload) };
  }
  if (kind === "skills") {
    const { catalog, entry } = page as { catalog: Omit<SkillCatalogPayload, "entries">; entry: SkillCatalogEntry };
    return { payload: { ...catalog, entries: [entry] }, page: undefined, image: entry.image };
  }
  return;
}

export async function entityRenderEntry(context: APIContext) {
  if (process.env.STATIC_BUILD_INPUT_MODE !== "frozen" || !fs.existsSync(".output/public/_astro")) return;
  const pathname = context.url.pathname;
  const route = parseResourceRoute(pathname);
  if (!route) return;
  const data = await inputs(route, context.props.page);
  if (!data || !entirelyPublished(data.payload, staticVisibilityTime())) return;
  const origin = context.site?.origin ?? "https://haneoka.org";
  const key = JSON.stringify({
    pathname,
    origin,
    props: { ...context.props, page: data.page },
    payload: { ...data.payload, releaseId: undefined, sourceId: undefined },
    image: await localizedSocialImage(data.image, route.locale, origin),
    shell: await shellIdentity(route.locale),
    comments: await pageComments(pathname),
  });
  // Store the two sides of the exact seed separately. A hit always serializes
  // the current release and never substitutes identities in arbitrary text.
  const seed = serializePageData(data.payload);
  type Template = { before: string; after: string; headers: [string, string][] };
  const entry = transformEntry<Template>("entity-html", key, ({ before, after }) => {
    const html = before + after;
    return !/<div data-content-view=|data-pagefind-ignore="all"/u.test(html) && hasMaterialStyles(html);
  });
  if (!entry || !seed) return;
  return {
    read(): DocumentRecord | undefined {
      const template = entry.read();
      if (template) return { html: template.before + seed + template.after, headers: template.headers };
      return undefined;
    },
    write({ html, headers }: DocumentRecord) {
      const at = html.indexOf(seed);
      if (at < 0 || at !== html.lastIndexOf(seed)) return;
      const before = html.slice(0, at),
        after = html.slice(at + seed.length);
      if (!/<script\b[^>]*type="application\/json"[^>]*>$/u.test(before) || !after.startsWith("</script>")) return;
      for (const pin of [data.payload.releaseId, "sourceId" in data.payload && data.payload.sourceId])
        if (pin && (before.includes(pin) || after.includes(pin))) return;
      entry.write({ before, after, headers });
    },
  };
}
