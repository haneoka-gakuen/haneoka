// L3 — GEB
// Input: `/img/{width}/{assets|public-media}/…` requests, the original image response, the IMAGES binding, R2 and D1.
// Output: A WebP rendition no wider than the requested width, or the original when a rendition cannot be made.
// Pos: [Map](L2.md); resized artwork for pages that show images smaller than their source.
// Effects/Dependencies: Reads and writes the edge cache, stores renditions permanently in ASSET_BUCKET under `derived/v1/`, records each transformation in D1 `image_derivatives` and stops transforming past the monthly limit.

export const IMAGE_WIDTHS = [160, 320, 480, 640, 960, 1280] as const;
const PREFIX = "derived/v1";
const FORMAT = "image/webp";
const QUALITY = 82;
/** Sources this small are not worth a transformation. */
const MIN_SOURCE_BYTES = 24 * 1024;
const DEFAULT_MONTHLY_LIMIT = 4500;
const COUNT_TTL_MS = 60_000;
const FAILURE_BACKOFF_MS = 10 * 60_000;
const RENDITION_CACHE_CONTROL = "public, max-age=31536000, immutable";
const UNPINNED_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400";
const FALLBACK_CACHE_CONTROL = "public, max-age=600";

type SourceLoader = (request: Request, path: string) => Promise<Response | null>;

let monthly: { month: string; count: number; at: number } | undefined;
let pausedUntil = 0;
const inflight = new Map<string, Promise<ArrayBuffer | null>>();

const monthOf = (time: number) => new Date(time).toISOString().slice(0, 7);

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function limit(env: Env): number {
  const value = Number(env.IMAGE_TRANSFORM_MONTHLY_LIMIT);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MONTHLY_LIMIT;
}

async function withinBudget(env: Env): Promise<boolean> {
  const now = Date.now();
  const month = monthOf(now);
  if (!monthly || monthly.month !== month || now - monthly.at > COUNT_TTL_MS) {
    const start = Date.parse(`${month}-01T00:00:00Z`);
    const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM image_derivatives WHERE created_at >= ?")
      .bind(start)
      .first<{ count: number }>()
      .catch(() => null);
    monthly = { month, count: row?.count ?? monthly?.count ?? 0, at: now };
  }
  return monthly.count < limit(env);
}

function respond(body: BodyInit | null, type: string, cacheControl: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": cacheControl,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
}

function original(source: Response, reason: string): Response {
  const headers = new Headers(source.headers);
  headers.set("Cache-Control", FALLBACK_CACHE_CONTROL);
  headers.set("X-Haneoka-Rendition", reason);
  return new Response(source.body, { status: source.status, headers });
}

async function transform(env: Env, source: Response, width: number): Promise<ArrayBuffer | null> {
  const images = env.IMAGES as ImagesBinding | undefined;
  if (!images || !source.body || Date.now() < pausedUntil) return null;
  try {
    const result = await images
      .input(source.body)
      .transform({ width, fit: "scale-down" })
      .output({ format: FORMAT, quality: QUALITY });
    return await result.response().arrayBuffer();
  } catch (error) {
    pausedUntil = Date.now() + FAILURE_BACKOFF_MS;
    console.warn("image_rendition_failed", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Parses `/img/{width}/{path}`; other paths are not renditions. */
export function renditionTarget(pathname: string): { width: number; path: string } | null {
  const match = /^\/img\/(\d+)\/((?:assets\/(?:jp|intl)\/|public-media\/).+)$/u.exec(pathname);
  if (!match) return null;
  const width = Number(match[1]);
  if (!(IMAGE_WIDTHS as readonly number[]).includes(width) || match[2]!.includes("..")) return null;
  return { width, path: `/${match[2]}` };
}

export async function handleImageRendition(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  loadSource: SourceLoader,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const target = renditionTarget(url.pathname);
  if (!target) return null;
  const release = url.searchParams.get("release");
  const pinned = Boolean(release) || target.path.startsWith("/public-media/");
  const cacheControl = pinned ? RENDITION_CACHE_CONTROL : UNPINNED_CACHE_CONTROL;

  const cacheUrl = new URL(url.pathname, url.origin);
  if (release) cacheUrl.searchParams.set("release", release);
  const cacheKey = new Request(cacheUrl.href, { method: "GET" });
  const hit = await caches.default.match(cacheKey);
  if (hit) return request.method === "HEAD" ? new Response(null, { headers: hit.headers }) : hit;

  const sourceUrl = new URL(target.path, url.origin);
  if (release) sourceUrl.searchParams.set("release", release);
  const source = await loadSource(new Request(sourceUrl.href, { method: "GET" }), target.path);
  if (!source || !source.ok || source.status !== 200) {
    if (source?.body) ctx.waitUntil(source.body.cancel());
    return new Response("not found", { status: 404, headers: { "Cache-Control": FALLBACK_CACHE_CONTROL } });
  }
  const type = (source.headers.get("Content-Type") || "").split(";", 1)[0]!.trim();
  const bytes = Number(source.headers.get("Content-Length") || 0);
  if (!/^image\/(?:png|jpeg|webp)$/u.test(type) || (bytes > 0 && bytes < MIN_SOURCE_BYTES))
    return original(source, "source");

  const identity = await digest(`${target.path.startsWith("/public-media/") ? target.path : source.headers.get("ETag") || target.path}:${bytes}`);
  const key = `${PREFIX}/${identity}/w${target.width}.webp`;
  const store = (body: ArrayBuffer | ReadableStream, size?: number) => {
    const response = respond(body, FORMAT, cacheControl, {
      ...(size ? { "Content-Length": String(size) } : {}),
      "X-Haneoka-Rendition": `w${target.width}`,
    });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => {}));
    return request.method === "HEAD" ? new Response(null, { headers: response.headers }) : response;
  };

  const stored = await env.ASSET_BUCKET.get(key);
  if (stored) {
    if (source.body) ctx.waitUntil(source.body.cancel());
    return store(stored.body, stored.size);
  }
  if (!(await withinBudget(env))) return original(source, "budget");

  let pending = inflight.get(key);
  if (!pending) {
    pending = transform(env, source, target.width).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  } else if (source.body) ctx.waitUntil(source.body.cancel());
  const rendered = await pending;
  if (!rendered) {
    const retry = await loadSource(new Request(sourceUrl.href, { method: "GET" }), target.path);
    return retry ? original(retry, "unavailable") : new Response("not found", { status: 404 });
  }
  if (monthly) monthly.count += 1;
  ctx.waitUntil(
    Promise.all([
      env.ASSET_BUCKET.put(key, rendered, { httpMetadata: { contentType: FORMAT, cacheControl: RENDITION_CACHE_CONTROL } }),
      env.DB.prepare(
        "INSERT OR IGNORE INTO image_derivatives (identity, width, format, source_path, source_bytes, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(identity, target.width, "webp", target.path, bytes, rendered.byteLength, Date.now())
        .run(),
    ]).catch((error: unknown) => console.warn("image_rendition_store_failed", error instanceof Error ? error.message : String(error))),
  );
  return store(rendered, rendered.byteLength);
}
