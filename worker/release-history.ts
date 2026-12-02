// L3 — GEB
// Input: `/api/v1/release-history/{jp|intl}` and `/api/v1/release-history/{jp|intl}/{releaseId}` requests, the server's R2 release tree.
// Output: Published releases newest first, and each release's file changes against the release before it.
// Pos: [Map](L2.md); public resource version log.
// Effects/Dependencies: Answers repeat reads from the edge cache; lists and reads ASSET_BUCKET release identities, the opening bytes of each source manifest for its upstream catalogue version, and the 256 fnv1a32 index shards of each compared release; keeps the release list and each comparison under `derived/release-history/v1/`, which never change once written.
const PREFIX = "derived/release-history/v1";
const SHARDS = 256;
const ALGORITHM = "fnv1a32-mod-256";
const SAMPLE = 200;
const CONCURRENCY = 16;
const FRESH_BATCH = 200;
const LIST_CACHE = "public, max-age=300, stale-while-revalidate=3600";
const IMMUTABLE = "public, max-age=31536000, immutable";
const RELEASE_ID = /^r-[a-f0-9]{20}$/u;

interface Server {
  slug: string;
  resourcePrefix: string;
}
export interface ReleaseSummary {
  releaseId: string;
  sourceId: string;
  publishedAt: string;
  /** The upstream resource catalogue version the source was built from, such as `6.4.0-24`. */
  resourceVersion?: string;
  /** The game client's version code, from the source identity. */
  clientVersionCode?: string;
}
interface Index {
  releases: ReleaseSummary[];
}
type Entries = Record<string, [string, number, string]>;
export interface ReleaseChanges {
  releaseId: string;
  previous: ReleaseSummary | null;
  counts: { added: number; changed: number; removed: number; bytes: number };
  groups: { group: string; added: number; changed: number; removed: number }[];
  samples: { added: string[]; changed: string[]; removed: string[] };
}

function json(value: unknown, cacheControl: string): Response {
  return new Response(JSON.stringify(value), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function readJson<T>(env: Env, key: string): Promise<T | null> {
  const object = await env.ASSET_BUCKET.get(key);
  return object ? ((await object.json()) as T) : null;
}

/** Every release directory, with its identity's upload time; new ones are read once and remembered. */
async function releases(env: Env, server: Server): Promise<ReleaseSummary[]> {
  const indexKey = `${PREFIX}/${server.slug}/releases-v2.json`;
  const known = (await readJson<Index>(env, indexKey))?.releases ?? [];
  const seen = new Set(known.map((release) => release.releaseId));
  const root = `${server.resourcePrefix}/releases/`;
  const fresh: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.ASSET_BUCKET.list({ prefix: root, delimiter: "/", ...(cursor ? { cursor } : {}) });
    for (const prefix of page.delimitedPrefixes) {
      const id = prefix.slice(root.length, -1);
      if (RELEASE_ID.test(id) && !seen.has(id)) fresh.push(id);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (!fresh.length) return known;
  // A first listing can hold hundreds of releases; each request records a bounded batch.
  const added = (await Promise.all(fresh.slice(0, FRESH_BATCH).map(async (releaseId) => {
    const object = await env.ASSET_BUCKET.get(`${root}${releaseId}/release-identity.json`);
    if (!object) return null;
    const identity = (await object.json()) as { sourceId?: unknown };
    const sourceId = typeof identity.sourceId === "string" ? identity.sourceId : "";
    const resourceVersion = sourceId ? await upstreamVersion(env, server, sourceId) : undefined;
    const clientVersionCode = /^v(\d+)-/u.exec(sourceId)?.[1];
    return {
      releaseId,
      sourceId,
      publishedAt: object.uploaded.toISOString(),
      ...(resourceVersion ? { resourceVersion } : {}),
      ...(clientVersionCode ? { clientVersionCode } : {}),
    } satisfies ReleaseSummary;
  }))).filter((release): release is ReleaseSummary => release !== null);
  const all = [...known, ...added].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  await env.ASSET_BUCKET.put(indexKey, JSON.stringify({ releases: all } satisfies Index), {
    httpMetadata: { contentType: "application/json" },
  });
  return all;
}

/**
 * The source manifest is large, but its keys are sorted and `catalog` comes
 * first, so the upstream catalogue version is within its opening bytes.
 */
async function upstreamVersion(env: Env, server: Server, sourceId: string): Promise<string | undefined> {
  const object = await env.ASSET_BUCKET.get(`${server.resourcePrefix}/sources/${sourceId}/source.json`, {
    range: { offset: 0, length: 16384 },
  });
  if (!object) return undefined;
  const head = await object.text();
  const catalog = head.indexOf('"catalog"');
  if (catalog < 0) return undefined;
  return /"server"\s*:\s*\{[^{}]*?"version"\s*:\s*"([^"]{1,64})"/u.exec(head.slice(catalog))?.[1];
}

async function shard(env: Env, server: Server, releaseId: string, name: string): Promise<Entries> {
  const value = await readJson<{ algorithm?: string; entries?: Entries }>(
    env, `${server.resourcePrefix}/releases/${releaseId}/index/${name}.json`);
  if (value && value.algorithm !== ALGORITHM) throw new Error(`unexpected release index: ${releaseId}/${name}`);
  return value?.entries ?? {};
}

const groupOf = (path: string) => path.split("/").slice(0, -1).slice(0, 4).join("/") || path;

/** Shard by shard, so two six-figure releases never sit in memory at once. */
async function compare(env: Env, server: Server, release: ReleaseSummary, previous: ReleaseSummary | null): Promise<ReleaseChanges> {
  const counts = { added: 0, changed: 0, removed: 0, bytes: 0 };
  const groups = new Map<string, { added: number; changed: number; removed: number }>();
  const samples: ReleaseChanges["samples"] = { added: [], changed: [], removed: [] };
  const note = (kind: "added" | "changed" | "removed", path: string, bytes: number) => {
    counts[kind] += 1;
    if (kind !== "removed") counts.bytes += bytes;
    const group = groups.get(groupOf(path)) ?? { added: 0, changed: 0, removed: 0 };
    group[kind] += 1;
    groups.set(groupOf(path), group);
    if (samples[kind].length < SAMPLE) samples[kind].push(path);
  };
  const names = Array.from({ length: SHARDS }, (_, index) => index.toString(16).padStart(2, "0"));
  for (let start = 0; start < names.length; start += CONCURRENCY) {
    await Promise.all(names.slice(start, start + CONCURRENCY).map(async (name) => {
      const [next, before] = await Promise.all([
        shard(env, server, release.releaseId, name),
        previous ? shard(env, server, previous.releaseId, name) : Promise.resolve({} as Entries),
      ]);
      for (const [path, entry] of Object.entries(next)) {
        const old = before[path];
        if (!old) note("added", path, entry[1]);
        else if (old[0] !== entry[0]) note("changed", path, entry[1]);
      }
      for (const path of Object.keys(before)) if (!next[path]) note("removed", path, 0);
    }));
  }
  for (const list of Object.values(samples)) list.sort();
  return {
    releaseId: release.releaseId,
    previous,
    counts,
    groups: [...groups].map(([group, value]) => ({ group, ...value }))
      .sort((a, b) => b.added + b.changed + b.removed - (a.added + a.changed + a.removed)).slice(0, 60),
    samples,
  };
}

export async function handleReleaseHistory(
  request: Request,
  env: Env,
  resolveServer: (slug: string) => Promise<Server | null>,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const match = /^\/api\/v1\/release-history\/(jp|intl)(?:\/(r-[a-f0-9]{20}))?$/u.exec(new URL(request.url).pathname);
  if (!match) return null;
  // The release list costs a bucket listing; the edge keeps it for as long as clients may.
  const cacheKey = new Request(new URL(new URL(request.url).pathname, request.url).href, { method: "GET" });
  const cached = await caches.default.match(cacheKey).catch(() => undefined);
  if (cached) return cached;
  const server = await resolveServer(match[1]!);
  if (!server) return json({ error: "not_found" }, "no-store");
  const list = await releases(env, server);
  const remember = async (response: Response) => {
    await caches.default.put(cacheKey, response.clone()).catch(() => undefined);
    return response;
  };
  if (!match[2]) return remember(json({ server: server.slug, releases: list.slice(0, 100) }, LIST_CACHE));
  const index = list.findIndex((release) => release.releaseId === match[2]);
  if (index < 0) return json({ error: "release_not_found" }, "public, max-age=60");
  const key = `${PREFIX}/${server.slug}/changes/${match[2]}.json`;
  const stored = await readJson<ReleaseChanges>(env, key);
  if (stored) return remember(json(stored, IMMUTABLE));
  const changes = await compare(env, server, list[index]!, list[index + 1] ?? null);
  await env.ASSET_BUCKET.put(key, JSON.stringify(changes), { httpMetadata: { contentType: "application/json" } });
  return remember(json(changes, IMMUTABLE));
}
