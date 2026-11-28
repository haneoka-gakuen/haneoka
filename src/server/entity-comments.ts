// L3 — GEB
// Input: The public entity comment feed at build time.
// Output: Each entity's public comments, keyed by entity type and id.
// Pos: [Map](L2-2.md); lets entity pages carry their discussion in the prerendered document.
// Effects/Dependencies: Pages through the guest feed once per build; a failed read leaves pages without comments.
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

/** Comments by `${type}:${id}`, oldest first, as a guest reads them. */
export function entityComments(): Promise<Map<string, EntityComment[]>> {
  return (comments ??= (async () => {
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
        const key = `${String(target.type)}:${String(target.originalId)}`;
        const list = byEntity.get(key) ?? [];
        list.push({
          author: typeof comment.authorName === "string" ? comment.authorName : "",
          text,
          createdAt: Number(comment.createdAt) || 0,
          likes: Number(comment.likeCount) || 0,
        });
        byEntity.set(key, list);
      }
      cursor = typeof value.nextCursor === "string" ? value.nextCursor : null;
      if (!cursor) break;
    }
    for (const list of byEntity.values()) list.sort((a, b) => a.createdAt - b.createdAt);
    return byEntity;
  })());
}
