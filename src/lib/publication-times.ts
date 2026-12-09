/** Shared boundaries for edge response caching and live calculation inputs. */
export function publicationTimes(rows: Iterable<Record<string, unknown>>): number[] {
  const times = new Set<number>();
  const collect = (value: Record<string, unknown>) => {
    for (const field of ["publicStartAt", "releasedAt", "publishedAt", "releaseAt", "startAt", "eventPublishedAt"]) {
      const raw = value[field],
        first = Array.isArray(raw) ? raw.find((at) => Number(at) > 0) : raw;
      const at = typeof first === "string" && !Number.isFinite(Number(first)) ? Date.parse(first) : Number(first);
      if (Number.isFinite(at) && at > 0) times.add(at);
    }
    if (value.catalogMetadata && typeof value.catalogMetadata === "object")
      collect(value.catalogMetadata as Record<string, unknown>);
  };
  for (const row of rows) collect(row);
  return [...times].sort((a, b) => a - b);
}
