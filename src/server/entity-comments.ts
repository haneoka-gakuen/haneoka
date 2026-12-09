// L3 — GEB
// Input: The public entity comment feed at build time.
// Output: Each entity's public comments, keyed by entity type and id and by every page that shows the entity.
// Pos: [Map](L2-2.md); lets entity pages carry their discussion in the prerendered document.
// Effects/Dependencies: Pages through the guest feed once per build; a failed read leaves pages without comments.
import { staticBuildJson } from "./static-input-store";

const ORIGIN = (process.env.STATIC_CATALOG_ORIGIN || "https://haneoka.org").replace(/\/+$/u, "");
const PAGES = 40;

export interface EntityComment {
  author: string;
  text: string;
  createdAt: number;
  likes: number;
}

type Json = Record<string, unknown>;
let comments: Promise<Map<string, EntityComment[]>> | undefined;

/** A page address without its interface language, so every language's page finds the same discussion. */
const pageKey = (path: string) => {
  const parts = path.split("/").filter(Boolean);
  if (parts.length > 1 && /^(?:ja|en|zh-TW|zh-CN|ko)$/u.test(parts[1]!)) parts.splice(1, 1);
  else if (/^(?:ja|en|zh-TW|zh-CN|ko)$/u.test(parts[0] ?? "")) parts.splice(0, 1);
  return `page:/${parts.join("/")}/`;
};

/** Public comments on the entity a page shows, found by the page's address. */
export async function pageComments(path: string): Promise<EntityComment[]> {
  return (await entityComments()).get(pageKey(path)) ?? [];
}

/** Comments by `${type}:${id}` and by page, oldest first, as a guest reads them. */
export function entityComments(): Promise<Map<string, EntityComment[]>> {
  return (comments ??= staticBuildJson("community:entity-comments", "public-data", async () => {
    const byEntity = new Map<string, EntityComment[]>();
    let cursor: string | null = null;
    for (let page = 0; page < PAGES; page++) {
      const url = new URL(`${ORIGIN}/api/v1/community/entity-comments`);
      url.searchParams.set("limit", "50");
      url.searchParams.set("sort", "latest");
      if (cursor) url.searchParams.set("cursor", cursor);
      const value = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) })
        .then((response) => (response.ok ? (response.json() as Promise<Json>) : null))
        .catch(() => null);
      if (!value) break;
      for (const entry of (value.entries as Json[] | undefined) ?? []) {
        const comment = entry.comment as Json | undefined;
        const target = entry.entityRef as Json | undefined;
        // Stickers read as their names; the markup is the comment editor's.
        const text = typeof comment?.body === "string"
          ? comment.body.replace(/\[sticker=[^\]]*\]([^[]*)\[\/sticker\]/gu, "$1").trim()
          : "";
        if (!comment || !target || !text || comment.moderationStatus !== "allow") continue;
        const value: EntityComment = {
          author: typeof comment.authorName === "string" ? comment.authorName : "",
          text,
          createdAt: Number(comment.createdAt) || 0,
          likes: Number(comment.likeCount) || 0,
        };
        const paths = Object.values((target.detailPaths as Record<string, unknown> | undefined) ?? {})
          .filter((path): path is string => typeof path === "string");
        for (const key of new Set([`${String(target.type)}:${String(target.originalId)}`, ...paths.map(pageKey)])) {
          const list = byEntity.get(key) ?? [];
          list.push(value);
          byEntity.set(key, list);
        }
      }
      cursor = typeof value.nextCursor === "string" ? value.nextCursor : null;
      if (!cursor) break;
    }
    for (const list of byEntity.values()) list.sort((a, b) => a.createdAt - b.createdAt);
    return [...byEntity];
  }).then(entries => new Map(entries)));
}
