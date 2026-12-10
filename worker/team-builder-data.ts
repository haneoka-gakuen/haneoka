// L3 — GEB
// Input: 请求、资料读取器、Master／规则证据读取器。
// Output: 固定身份的配队 DTO 响应；未发布条目按读者的展示规则保留或移除。
// Pos: [Map](L2.md)；配队资料的 Worker 组合与边缘缓存。
// Effects/Dependencies: 调用注入读取器并读写边缘缓存；格式版本参与缓存键。DTO 由整个版本生成，按读者筛选后返回。
import { isPublicReleaseServer as isPublicResourceServer } from "../src/lib/temporary-public-routing";
import { TEAM_DATA_VERSION, teamDataObject } from "../src/lib/team-builder/data/version";
import { teamBuilderDataResponse } from "../src/lib/team-builder/data/response";
import { readRuntimeRulesDocument, type RuntimeMasterReader } from "../src/lib/team-builder/data/runtime-rules";
import { contentPublished } from "../src/lib/content-publication";
import { contentListing, type ContentView } from "../src/lib/content-view";
import type { VisibilityType } from "../src/lib/content-visibility-policy";
import { trialMusicTracks } from "../src/lib/event-song-release";

export type TeamBuilderCatalogReader = (request: Request) => Promise<Response | null>;
export type TeamBuilderRuntimeMasterReader = RuntimeMasterReader;
export type TeamBuilderNativeRuleEvidenceReader = (identity: Parameters<RuntimeMasterReader>[0]) => Promise<unknown | null>;

/** Entries not yet published when the DTO was built: `[collection, id, time]`. */
const PENDING_HEADER = "x-haneoka-pending-publications";
const PENDING_KINDS: Record<string, VisibilityType> = { members: "cards", snapshots: "support-cards", events: "events" };
type Row = Record<string, unknown>;
const publicationTime = (row: Row): number => {
  const sources = [row, (row.catalogMetadata ?? {}) as Row];
  for (const source of sources) {
    const value = source.publicStartAt ?? source.releasedAt ?? source.publishedAt ?? source.releaseAt ?? source.startAt;
    const first = Array.isArray(value) ? value.find((entry) => Number(entry) > 0) : value;
    const time = typeof first === "string" && !Number.isFinite(Number(first)) ? Date.parse(first) : Number(first);
    if (time > 0) return time;
  }
  return 0;
};
function pendingPublications(dto: Row, now: number): [string, string, number][] {
  return Object.keys(PENDING_KINDS).flatMap((collection) =>
    Object.entries((dto[collection] ?? {}) as Record<string, Row>).flatMap(([id, row]) =>
      row && typeof row === "object" && row.kind !== "planner-event" && !contentPublished(row, now)
        ? [[collection, id, publicationTime(row)] as [string, string, number]]
        : []));
}
/** Removes what the reader may not even list; listed-only entries stay whole so teams still compute, and the page masks them. */
async function presentTeamBuilderData(response: Response, view: ContentView): Promise<{ response: Response; until: number | null }> {
  let pending: [string, string, number][] = [];
  try { pending = JSON.parse(response.headers.get(PENDING_HEADER) || "[]"); } catch { pending = []; }
  const open = pending.filter(([, , time]) => !(time > 0 && time <= view.now));
  if (!open.length) return { response, until: null };
  const until = Math.min(...open.map(([, , time]) => (time > view.now ? time : Infinity)));
  const dto = (await response.json()) as Row;
  for (const [collection, id] of open) {
    const rows = dto[collection] as Record<string, Row> | undefined;
    const row = rows?.[id];
    if (row && contentListing(view, PENDING_KINDS[collection]!, row, id) === "hidden") delete rows[id];
  }
  if (dto.trialMusic) {
    const events = dto.events as Record<string, Row>;
    dto.trialMusic = trialMusicTracks(dto.trialMusic).filter(track => Object.hasOwn(events, String(track.eventId)));
  }
  if (Array.isArray(dto.trialMissions)) {
    const events = dto.events as Record<string, Row>;
    dto.trialMissions = dto.trialMissions.filter(row =>
      row && typeof row === "object" && Object.hasOwn(events, String((row as Row).eventId)));
  }
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return { response: new Response(JSON.stringify(dto), { status: response.status, headers }), until: Number.isFinite(until) ? until : null };
}
/** A release's DTO never changes; the edge keeps it a day so a cold colo rebuilds it at most daily. */
const EDGE_TTL_SECONDS = 86400;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Expose-Headers": "X-Haneoka-Release-Id, X-Haneoka-Source-Id" };
const edgeCache = (): Cache | undefined => (typeof caches === "undefined" ? undefined : (caches as unknown as { default?: Cache }).default);
/** Public wrapper reuses the dispatcher's catalog handler, including its server/pin validation. */
export async function handleTeamBuilderData(
  request: Request,
  readCatalog: TeamBuilderCatalogReader,
  readRuntimeMaster?: TeamBuilderRuntimeMasterReader,
  readNativeRuleEvidence?: TeamBuilderNativeRuleEvidenceReader,
  waitUntil?: (promise: Promise<unknown>) => void,
  readView?: () => Promise<ContentView | null>,
  prepared?: R2Bucket,
): Promise<Response | null> {
  const url = new URL(request.url),
    match = /^\/api\/v1\/team-builder\/([^/]+)\/?$/u.exec(url.pathname);
  if (!match) return null;
  const error = (status: number, code: string) => Response.json({ error: { code } }, { status, headers: CORS });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "HEAD"].includes(request.method)) return error(405, "method_not_allowed");
  let server: string;
  try {
    server = decodeURIComponent(match[1]!);
  } catch {
    return error(400, "invalid_server");
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(server)) return error(400, "invalid_server");
  const releases = url.searchParams.getAll("release");
  if (releases.length > 1 || (releases[0] !== undefined && !/^r-[a-f0-9]{20}$/u.test(releases[0])))
    return error(400, "invalid_release");
  const prefix = `/api/v1/servers/${encodeURIComponent(server)}/`;
  const pinUrl = new URL(`${prefix}release`, url);
  pinUrl.searchParams.set("projection", "identity");
  if (releases[0]) pinUrl.searchParams.set("release", releases[0]);
  const pin = await readCatalog(new Request(pinUrl, { method: "HEAD", signal: request.signal, headers: request.headers }));
  if (!pin) return error(404, "resource_not_found");
  if (!pin.ok) return pin;
  const releaseId = pin.headers.get("x-haneoka-release-id") || "",
    sourceId = pin.headers.get("x-haneoka-source-id") || "";
  if (!/^r-[a-f0-9]{20}$/u.test(releaseId) || !sourceId || (releases[0] && releases[0] !== releaseId))
    return error(502, "release_identity_invalid");
  const read = async (path: string): Promise<unknown> => {
    const target = new URL(prefix + path, url);
    target.searchParams.set("release", releaseId);
    const response = await readCatalog(
      new Request(target, { signal: request.signal, headers: new Headers([...request.headers, ["accept", "application/json"]]) }),
    );
    if (!response?.ok) throw new Error(`team-data-catalog:${path}/${response?.status ?? 404}`);
    if (
      response.headers.get("x-haneoka-release-id") !== releaseId ||
      response.headers.get("x-haneoka-source-id") !== sourceId
    )
      throw new Error("team-data-release-mismatch");
    return response.json();
  };
  // Building the DTO reads every song and card entity of the release (seconds of
  // Worker time), but its content is fixed by (server, release, source): serve it
  // from the edge cache, and let a release-pinned URL live in the browser cache.
  const cacheKey = new Request(
    `https://team-builder.cache.invalid/v${TEAM_DATA_VERSION}/${encodeURIComponent(server)}/${releaseId}/${encodeURIComponent(sourceId)}`,
  );
  const clientCacheControl = !isPublicResourceServer(server) ? "private, no-store" : releases[0] ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate";
  const toClient = async (stored: Response) => {
    const view = readView && stored.ok && request.method === "GET" ? await readView() : null;
    const { response, until } = view ? await presentTeamBuilderData(stored, view) : { response: stored, until: null };
    const headers = new Headers(response.headers);
    headers.delete(PENDING_HEADER);
    if (until) headers.set("x-haneoka-team-next", String(until));
    const personal = response !== stored || Boolean(readView && !view);
    // While anything is unpublished the copy depends on the reader and on the clock.
    headers.set("cache-control", personal
      ? "private, no-store"
      : clientCacheControl);
    headers.set("vary", personal ? "accept-encoding, cookie, authorization" : "accept-encoding");
    for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
    return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers });
  };
  const cache = isPublicResourceServer(server) ? edgeCache() : null;
  const hit = await cache?.match(cacheKey).catch(() => undefined);
  if (hit) return toClient(hit);
  try {
    const identity = { server, releaseId, sourceId };
    const evidence = await readNativeRuleEvidence?.(identity);
    const ready = prepared && await readPrepared(prepared, identity, evidence).catch(() => undefined);
    const built = ready ?? await teamBuilderDataResponse({
      identity: { server, releaseId, sourceId },
      readCollection: read,
      readEntity: (resource, id) => read(`${resource}/${encodeURIComponent(id)}`),
      ...(readRuntimeMaster
        ? { readRuntimeRules: () => readRuntimeRulesDocument({ server, releaseId, sourceId }, readRuntimeMaster) }
        : {}),
      ...(readNativeRuleEvidence
        ? { readNativeRuleEvidence: () => evidence }
        : {}),
    });
    if (!ready && prepared && built.ok && waitUntil) {
      const bytes = built.clone().body!.pipeThrough(new CompressionStream("gzip"));
      waitUntil(new Response(bytes).arrayBuffer().then(body => prepared.put(teamDataObject(server, releaseId), body,
        { httpMetadata: { contentType: "application/gzip", cacheControl: "private, no-store" } })).catch(() => undefined));
    }
    let response = built;
    if (built.ok) {
      const body = await built.text();
      const headers = new Headers(built.headers);
      headers.set(PENDING_HEADER, JSON.stringify(pendingPublications(JSON.parse(body) as Row, Date.now())));
      response = new Response(body, { status: built.status, headers });
    }
    if (cache && response.ok) {
      const stored = new Response(response.clone().body, { status: response.status, headers: response.headers });
      stored.headers.set("cache-control", `public, max-age=${EDGE_TTL_SECONDS}`);
      const put = cache.put(cacheKey, stored).catch(() => undefined);
      if (waitUntil) waitUntil(put);
      else await put;
    }
    return toClient(response);
  } catch (errorValue) {
    if (request.signal.aborted) throw errorValue;
    return error(
      502,
      errorValue instanceof Error && errorValue.message === "team-data-release-mismatch"
        ? "release_identity_mismatch"
        : "team_data_unavailable",
    );
  }
}

async function readPrepared(bucket: R2Bucket, identity: { server: string; releaseId: string; sourceId: string }, evidence: unknown) {
  const object = await bucket.get(teamDataObject(identity.server, identity.releaseId));
  if (!object) return;
  const body = await new Response(object.body.pipeThrough(new DecompressionStream("gzip"))).text();
  const data = JSON.parse(body);
  if (data.schema !== "haneoka-team-builder-data-v1" || data.identity?.server !== identity.server ||
      data.identity.releaseId !== identity.releaseId || data.identity.sourceId !== identity.sourceId ||
      JSON.stringify(data.identity.nativeRuleEvidence ?? null) !== JSON.stringify(evidence ?? null)) return;
  return new Response(body, { headers: {
    "content-type": "application/json", "x-content-type-options": "nosniff",
    "x-haneoka-release-id": identity.releaseId, "x-haneoka-source-id": identity.sourceId,
  } });
}
