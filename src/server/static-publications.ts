// L3 — GEB
// Input: Release-pinned catalogue and story routes and their payload producers.
// Output: Per-server publication fields for entity page visibility.
// Pos: [Map](L2-2.md); immutable producers shared by capture and its cache recipe.
// Effects/Dependencies: Reads pinned catalogues and emits the public visibility registry without a time cutoff.
import { publicationFields } from "../lib/content-publication";
import { visibilityType } from "../lib/content-visibility-policy";
import { resourceKindForCollection, type ReleaseServer } from "../lib/resource-route";
import { catalogEntityData, ENTITY_PAYLOAD_SCHEMA, STORY_PAYLOAD_SCHEMA } from "../lib/entity-graph";
import type { SearchableCatalogPage } from "../lib/searchable-catalog";
import type { SearchableStoryPage } from "../lib/searchable-stories";
import { searchableModelPages } from "../lib/searchable-models";
import { searchableHelpPages } from "../lib/searchable-help";
import { catalogSystemEntityData } from "./catalog-system-data";
import { skillCatalogPayload, skillPageId } from "./skill-catalog";
import { eventSongPayload } from "./event-song-release";

export async function prepareAll(tasks: Array<() => Promise<unknown>>): Promise<void> {
  let cursor = 0;
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(4, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const index = cursor++,
          task = tasks[index]!;
        try {
          await task();
        } catch (error) {
          throw new Error(`Static input producer ${task.name || index} failed`, { cause: error });
        }
      }
    }),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

export async function buildStaticPublications(
  server: ReleaseServer,
  pages: readonly SearchableCatalogPage[],
  entityPages: readonly SearchableCatalogPage[],
  stories: readonly SearchableStoryPage[],
): Promise<Record<string, Record<string, unknown>>> {
  const publications: Record<string, Record<string, unknown>> = {};
  const record = (kind: string, id: string, value: unknown) => {
    const type = visibilityType(kind);
    if (type) publications[`${type}:${id}`] = publicationFields(
      value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {},
    );
  };
  const rows = [
    ...entityPages.map(({ resource, collection, id }) => ({
      resource, kind: resourceKindForCollection(collection) || resource, id,
    })),
    ...stories.map(({ storyId }) => ({ resource: "stories", kind: "stories", id: storyId })),
  ];
  const fields: Record<string, unknown>[] = [];
  await prepareAll(rows.map(({ resource, id }, index) => async () => {
    const payload = await catalogEntityData(server, resource, id);
    const item = payload?.schema === ENTITY_PAYLOAD_SCHEMA
      ? (await eventSongPayload(payload)).item
      : payload?.schema === STORY_PAYLOAD_SCHEMA ? payload.episodes[id] : undefined;
    fields[index] = publicationFields(item && typeof item === "object" ? item as Record<string, unknown> : {});
  }));
  rows.forEach(({ kind, id }, index) => record(kind, id, fields[index]));
  for (const page of await searchableModelPages(server)) record(page.kind, page.id, page.model);
  for (const page of await searchableHelpPages(server)) record("help", page.id, page.publication);
  for (const entry of (await skillCatalogPayload(server)).entries) record("skills", skillPageId(entry), entry);
  for (const kind of ["missions", "tgw-card"] as const) {
    for (const page of pages.filter((page) => page.resource === kind)) {
      const entity = await catalogSystemEntityData(kind, server, page.id);
      record(kind, page.id, entity.document);
    }
  }
  return publications;
}
