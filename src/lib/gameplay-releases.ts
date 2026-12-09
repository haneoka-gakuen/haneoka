import type { CrossCatalogIdentity } from "./cross-server/catalog";
import { isPublicReleaseServer } from "./temporary-public-routing";

export type CatalogPins = Record<string, CrossCatalogIdentity>;
let observation: { until: number; value: Promise<CatalogPins> } | undefined;

/** Share a short observation across home, search and collection navigations. */
export function catalogPins(): Promise<CatalogPins> {
  if (observation && observation.until > Date.now()) return observation.value;
  const value = fetch("/api/v1/gameplay", { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error("Catalog releases unavailable");
    const rows = (await response.json()) as (CrossCatalogIdentity & { catalog?: CrossCatalogIdentity | null })[];
    const pins: CatalogPins = {};
    for (const row of rows) {
      const selected = row.catalog === undefined ? row : row.catalog;
      if (
        isPublicReleaseServer(row.server) &&
        selected &&
        /^r-[a-f0-9]{20}$/u.test(selected.releaseId) &&
        selected.sourceId
      )
        pins[row.server] = { server: row.server, releaseId: selected.releaseId, sourceId: selected.sourceId };
    }
    return pins;
  });
  observation = { until: Date.now() + 30000, value };
  return value;
}

export async function newerCatalogPins(embedded: Partial<CatalogPins>) {
  const pins = await catalogPins();
  const active = Object.values(embedded).filter((pin): pin is CrossCatalogIdentity => !!pin);
  if (!active.length) return;
  if (!Object.values(pins).some((pin) => embedded[pin.server]?.releaseId !== pin.releaseId)) return;
  return { ...Object.fromEntries(active.map((pin) => [pin.server, pin])), ...pins };
}

export async function pinnedCollection<T>(pin: CrossCatalogIdentity, name: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1/servers/${pin.server}/${name}?release=${pin.releaseId}`, { signal });
  if (
    !response.ok ||
    response.headers.get("x-haneoka-release-id") !== pin.releaseId ||
    response.headers.get("x-haneoka-source-id") !== pin.sourceId
  )
    throw new Error("Catalog identity changed");
  return response.json();
}
