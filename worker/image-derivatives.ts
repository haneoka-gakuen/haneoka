// L3 — GEB
// Input: A rendition width and an authorized original identified by its content hash.
// Output: A WebP rendition at the effective width, or the original when conversion is unavailable.
// Pos: [Map](L2.md); resized artwork for pages that show images smaller than their source.
// Effects/Dependencies: Reads public edge bytes and private R2 derivatives before opening the original. Stores source width and WebP output in R2.

export const IMAGE_WIDTHS = [160, 320, 480, 640, 960, 1280] as const;
const PREFIX = "derived/v2";
const FORMAT = "image/webp";
const QUALITY = 82;
const MIN_SOURCE_BYTES = 24 * 1024;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const FAILURE_BACKOFF_MS = 10 * 60_000;
const IMMUTABLE = "public, max-age=31536000, immutable";
const CURRENT = "public, max-age=3600, stale-while-revalidate=86400";
const FALLBACK = "public, max-age=600";
const PRIVATE = "private, no-store";

export interface RenditionSource {
  digest: string;
  bytes?: number;
  mediaType?: string;
  public: boolean;
  immutable: boolean;
  load(method: "GET" | "HEAD"): Promise<Response | null>;
}

let pausedUntil = 0;
const inflight = new Map<string, Promise<ArrayBuffer | null>>();

export function renditionTarget(pathname: string): { width: number; path: string; digest?: string } | null {
  const match = /^\/img\/(\d+)\/(assets\/(?:jp|intl)\/.+|public-media\/([a-f0-9]{64})\.(?:png|jpe?g|webp))$/iu.exec(pathname);
  if (!match || match[2]!.includes("..")) return null;
  const width = Number(match[1]);
  if (!(IMAGE_WIDTHS as readonly number[]).includes(width)) return null;
  return { width, path: `/${match[2]}`, ...(match[3] ? { digest: match[3] } : {}) };
}

function convertible(type: string | undefined, bytes: number | undefined): boolean {
  return (!type || /^image\/(?:png|jpeg|webp)$/iu.test(type.split(";", 1)[0]!.trim())) &&
    (bytes === undefined || (bytes >= MIN_SOURCE_BYTES && bytes <= MAX_SOURCE_BYTES));
}

function original(response: Response | null, source: RenditionSource, reason: string): Response {
  if (!response) return new Response("not found", { status: 404, headers: { "Cache-Control": PRIVATE } });
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", source.public && response.ok ? FALLBACK : PRIVATE);
  headers.set("X-Haneoka-Rendition", reason);
  return new Response(response.body, { status: response.status, headers });
}

function rendition(method: string, response: Response, cacheControl: string, ctx: ExecutionContext): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  if (method === "HEAD" && response.body) ctx.waitUntil(response.body.cancel());
  return new Response(method === "HEAD" ? null : response.body, { headers });
}

function webp(body: BodyInit | null, size: number, width: number): Response {
  return new Response(body, { headers: {
    "Content-Type": FORMAT,
    "Content-Length": String(size),
    "Cache-Control": IMMUTABLE,
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "X-Haneoka-Rendition": `w${width}`,
  } });
}

async function transform(env: Env, body: ReadableStream<Uint8Array>, width: number): Promise<ArrayBuffer | null> {
  try {
    const result = await env.IMAGES.input(body).transform({ width, fit: "scale-down" }).output({ format: FORMAT, quality: QUALITY });
    return await result.response().arrayBuffer();
  } catch (error) {
    pausedUntil = Date.now() + FAILURE_BACKOFF_MS;
    console.warn("image_rendition_failed", error instanceof Error ? error.message : String(error));
    return null;
  }
}

export async function handleImageRendition(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  requestedWidth: number,
  source: RenditionSource,
): Promise<Response> {
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  const cacheControl = source.public ? (source.immutable ? IMMUTABLE : CURRENT) : PRIVATE;
  const prefix = `${PREFIX}/${source.digest}`;
  const keyFor = (width: number) => `${prefix}/w${width}.webp`;
  const cacheKey = new Request(new URL(`/.haneoka-cache/${keyFor(requestedWidth)}`, request.url));
  const store = (response: Response) => {
    if (source.public && response.body) ctx.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => {}));
    return rendition(method, response, cacheControl, ctx);
  };
  if (source.public) {
    const hit = await caches.default.match(cacheKey);
    if (hit) return rendition(method, hit, cacheControl, ctx);
  }
  if (!convertible(source.mediaType, source.bytes)) return original(await source.load(method), source, "source");

  const lookup = async (width: number) => {
    const key = keyFor(width);
    if (method === "HEAD") {
      const object = await env.ASSET_BUCKET.head(key);
      return object ? webp(null, object.size, width) : null;
    }
    const object = await env.ASSET_BUCKET.get(key);
    return object ? webp(object.body, object.size, width) : null;
  };
  const exact = await lookup(requestedWidth);
  if (exact) return store(exact);
  const widthKey = `${prefix}/source`;
  const marker = await env.ASSET_BUCKET.head(widthKey);
  const knownWidth = Number(marker?.customMetadata?.width) || undefined;
  let width = Math.min(requestedWidth, knownWidth ?? requestedWidth);
  if (width !== requestedWidth) {
    const stored = await lookup(width);
    if (stored) return store(stored);
  }
  if (method === "HEAD") return original(await source.load(method), source, "source");

  let input: Response | null = null;
  if (!env.IMAGES || Date.now() < pausedUntil) return original(await source.load(method), source, "unavailable");
  if (knownWidth === undefined || !inflight.has(keyFor(width))) {
    input = await source.load(method);
    if (!input?.ok || !input.body) return original(input, source, "source");
    const bytes = Number(input.headers.get("Content-Length")) || source.bytes;
    if (!convertible(input.headers.get("Content-Type") || source.mediaType, bytes))
      return original(input, source, "source");
  }
  if (knownWidth === undefined && input) {
    try {
      const info = await env.IMAGES.info(input.clone().body!);
      if ("width" in info && Number.isSafeInteger(info.width) && info.width > 0) {
        if (!convertible(info.format, info.fileSize || undefined)) return original(input, source, "source");
        width = Math.min(requestedWidth, info.width);
        ctx.waitUntil(env.ASSET_BUCKET.put(widthKey, "", { customMetadata: { width: String(info.width) } })
          .catch(reportStoreFailure));
        if (width !== requestedWidth) {
          const stored = await lookup(width);
          if (stored) {
            ctx.waitUntil(input.body!.cancel());
            return store(stored);
          }
        }
      } else return original(input, source, "source");
    } catch (error) {
      console.warn("image_rendition_info_failed", error instanceof Error ? error.message : String(error));
      return original(input, source, "unavailable");
    }
  }

  const key = keyFor(width);
  let pending = inflight.get(key);
  if (pending && input?.body) ctx.waitUntil(input.body.cancel());
  if (!pending && input?.body) {
    pending = transform(env, input.body, width).then((bytes) => {
      if (bytes) ctx.waitUntil(env.ASSET_BUCKET.put(key, bytes, { httpMetadata: { contentType: FORMAT } })
        .catch(reportStoreFailure).finally(() => inflight.delete(key)));
      else inflight.delete(key);
      return bytes;
    });
    inflight.set(key, pending);
  }
  const rendered = await pending;
  return rendered ? store(webp(rendered, rendered.byteLength, width)) : original(await source.load(method), source, "unavailable");
}

function reportStoreFailure(error: unknown) {
  console.warn("image_rendition_store_failed", error instanceof Error ? error.message : String(error));
}
