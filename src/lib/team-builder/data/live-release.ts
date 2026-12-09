// L3 — GEB
// Input: Current workspace seed and the public regional release pointers.
// Output: A coherent replacement or no change, retaining a previously loaded unavailable peer.
// Pos: [Map](L2-2.md); refresh calculation data independently of static HTML.
// Effects/Dependencies: Reads one compact vector, then only changed pinned DTOs and visuals.
import { fetchCatalogVisuals } from "../../catalog-visuals";
import { PUBLIC_RELEASE_SERVERS } from "../../temporary-public-routing";
import type { TeamBuilderPageData } from "../../../server/tool-page-data";
import { fetchCurrentTeamBuilderIdentity, fetchTeamBuilderData, type CurrentTeamBuilderIdentity } from "./fetch";

type Pin = CurrentTeamBuilderIdentity & { epoch?: number };
type Source = TeamBuilderPageData["sources"][number];
const epochs = new WeakMap<Source, number>();
const matches = (source: Source | undefined, pin: Pin) =>
  source?.identity.server === pin.server &&
  source.identity.releaseId === pin.releaseId &&
  source.identity.sourceId === pin.sourceId;

async function releases(signal: AbortSignal): Promise<Pin[]> {
  const response = await fetch("/api/v1/gameplay", { cache: "no-store", signal });
  if (response.status === 404) {
    const results = await Promise.allSettled(
      PUBLIC_RELEASE_SERVERS.map((server) => fetchCurrentTeamBuilderIdentity(server, signal)),
    );
    return results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  }
  if (!response.ok) throw new Error("team-release-unavailable");
  const pins = (await response.json()) as Pin[];
  if (
    !Array.isArray(pins) ||
    new Set(pins.map((pin) => pin.server)).size !== pins.length ||
    pins.some(
      (pin) =>
        !PUBLIC_RELEASE_SERVERS.some((server) => server === pin.server) ||
        !/^r-[a-f0-9]{20}$/u.test(pin.releaseId) ||
        !pin.sourceId,
    )
  )
    throw new Error("team-release-invalid");
  return pins;
}

export async function currentTeamPage(
  server: string,
  previous: TeamBuilderPageData | undefined,
  signal: AbortSignal,
  force = false,
  seedTime = Date.now(),
): Promise<TeamBuilderPageData | undefined> {
  const pins = await releases(signal);
  if (!pins.some((pin) => pin.server === server)) throw new Error("team-primary-unavailable");
  const prior = (peer: string) => previous?.sources.find((source) => source.identity.server === peer);
  const changed = pins.filter((pin) => {
    const source = prior(pin.server);
    if (force || !source || !matches(source, pin) || !previous?.visuals[pin.server]) return true;
    if (!epochs.has(source)) epochs.set(source, (pin.epoch ?? 0) > seedTime ? 0 : (pin.epoch ?? 0));
    return epochs.get(source) !== (pin.epoch ?? 0);
  });
  if (!changed.length) return;
  const visuals = { ...previous?.visuals };
  const sources = new Map(previous?.sources.map((source) => [source.identity.server, source]));
  const results = await Promise.allSettled(
    changed.map(async (pin) => {
      const [data, images] = await Promise.all([
        fetchTeamBuilderData(pin.server, signal, fetch, pin),
        fetchCatalogVisuals(pin, signal, true, true),
      ]);
      if (!matches(data, pin) || !data.arena) throw new Error("team-release-incomplete");
      return { data, images };
    }),
  );
  signal.throwIfAborted();
  let updated = false;
  for (const [index, result] of results.entries()) {
    const peer = changed[index]!.server;
    if (result.status === "rejected") {
      if (peer === server) throw result.reason;
      if (force) {
        sources.delete(peer);
        delete visuals[peer];
      }
      continue;
    }
    const { data, images } = result.value;
    epochs.set(data, changed[index]!.epoch ?? 0);
    sources.set(peer, data);
    visuals[peer] = { ...images, marks: [...images.marks] };
    updated = true;
  }
  if (!updated) return;
  const latest = await releases(signal);
  if (
    latest.length !== pins.length ||
    pins.some(
      (pin) =>
        !latest.some(
          (next) =>
            next.server === pin.server &&
            next.releaseId === pin.releaseId &&
            next.sourceId === pin.sourceId &&
            next.epoch === pin.epoch,
        ),
    )
  )
    throw new Error("team-release-advanced");
  return {
    schema: "haneoka-team-builder-page-v1",
    server,
    sources: [...sources.values()],
    visuals,
    unavailableServers: PUBLIC_RELEASE_SERVERS.filter((peer) => !sources.has(peer)),
  };
}
