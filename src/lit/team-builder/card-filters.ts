/** Shared card filters for My Cards and team-building pickers. */
import { normalizeSearchText } from "../../lib/search-text";
import { html } from "lit";
import { matchesSelections } from "../../lib/catalog-filters";
import { catalogQueryNames, matchesCatalogRarity, parseCatalogQuery, type CatalogQuery } from "../../lib/catalog-query";
import { chooserGroup } from "../ui/chooser-filters";
import { filterChip } from "../ui/controls";
import { plannerMetadata } from "../../lib/team-builder/planner-data";
import { cardRarityName } from "../../lib/card-rarity";
import { emptyCardPickerFacets, matchesCardPickerFacets, renderCardPickerFilters } from "../shared/card-picker-filters";
import type { TeamBuilder } from "../team-builder";
import type { BoxFilters } from "./types";

const queryCache = new WeakMap<object, { query: string; plan: CatalogQuery }>();
function cardQuery(host: TeamBuilder, query: string): CatalogQuery {
  const catalog = host.catalog!;
  const cached = queryCache.get(catalog);
  if (cached?.query === query) return cached.plan;
  const plan = parseCatalogQuery(query, {
    game: "our-notes", kind: "card",
    aliases: [
      ...Object.entries(catalog.data.characters).map(([id, row]) => ({ key: "character", value: id, names: catalogQueryNames(row, "character") })),
      ...Object.entries(catalog.data.bands).map(([id, row]) => ({ key: "collectionBand", value: id, names: catalogQueryNames({ ...row, bandName: row.bandName ?? row.name }, "band") })),
    ],
  });
  queryCache.set(catalog, { query, plan });
  return plan;
}

export function matchesCardFilters(host: TeamBuilder, kind: "members" | "snaps", id: number, f: BoxFilters): boolean {
  const catalog = host.catalog!;
  const card = kind === "members" ? catalog.member(id) : catalog.snap(id);
  if (!card || plannerMetadata(card).active === false) return false;
  if (f.facets.hideRequired?.includes("yes") &&
      ((kind === "members" ? host.view?.members : host.view?.snaps)?.get(id)?.lock || host.searchSettings.required[kind].includes(id))) return false;
  if (!matchesCardPickerFacets({
    bands: catalog.bandIds(kind, id), characters: catalog.characterIds(kind, id),
    attribute: card.attribute, rarity: card.rarity, item: catalog.cardFilterItem(kind, id),
  }, kind === "members" ? "member" : "support", f)) return false;
  const plan = cardQuery(host, f.query);
  if (!matchesSelections(catalog.bandIds(kind, id).map(String), plan.facets.collectionBand || []) ||
      !matchesSelections(catalog.characterIds(kind, id).map(String), plan.facets.character || []) ||
      !matchesSelections([String(card.attribute)], plan.facets.type || []) ||
      !matchesSelections([String(card.rarity)], plan.facets.rarity || []) ||
      !matchesCatalogRarity(card.rarity, plan.facets, true)) return false;
  const query = normalizeSearchText(plan.text, host.locale).trim();
  const haystack = normalizeSearchText([`#${id}`, catalog.cardName(kind, id), ...catalog.characterIds(kind, id).map((id) => catalog.characterName(id)), ...catalog.bandIds(kind, id).map((id) => catalog.bandName(id))].join(" "), host.locale);
  return !query || haystack.includes(query);
}
export function renderCardFilters(host: TeamBuilder, f: BoxFilters, set: (patch: Partial<BoxFilters>) => void) {
  const catalog = host.catalog!;
  const kind = f.kind;
  const cards = Object.values(kind === "members" ? catalog.data.members : catalog.data.snapshots)
    .filter((card) => plannerMetadata(card).active !== false);
  const hideRequired = f.facets.hideRequired?.includes("yes") ?? false;
  return html`
    ${chooserGroup(host.t("required", "Always include"), filterChip({
      label: host.t("hideRequired", "Hide required cards"),
      selected: hideRequired,
      onToggle: () => set({ facets: { ...f.facets, hideRequired: hideRequired ? [] : ["yes"] } }),
    }))}
    ${renderCardPickerFilters({
      kind: kind === "members" ? "member" : "support", locale: host.locale, filters: f, change: set,
      cards: cards.map(card => ({
        bands: catalog.bandIds(kind, card.id), characters: catalog.characterIds(kind, card.id),
        attribute: card.attribute, rarity: card.rarity, item: catalog.cardFilterItem(kind, card.id),
      })),
      identity: {
        bands: id => ({ label: catalog.bandName(id), image: catalog.bandIcon(id) || undefined }),
        characters: id => ({ label: catalog.characterName(id), image: catalog.characterFace(id) || undefined }),
        attributes: id => ({ label: catalog.attributeName(id), image: catalog.attributeIcon(id) || undefined }),
        rarities: id => {
          const image = catalog.rarityIcon(id) || undefined;
          return { label: cardRarityName(id), image, imageOnly: !!image };
        },
      },
    })}
    <button class="button button--text" type="button" @click=${() => set(emptyCardPickerFacets())}>
      ${host.t("clearFilters", "Clear filters")}
    </button>
  `;
}
