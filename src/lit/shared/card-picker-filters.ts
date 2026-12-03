// L3 — GEB
// Input: Candidate card identities, catalogue metadata and the current filter selections.
// Output: Shared card picker filter controls and matching for catalogue fields.
// Pos: [Map](../L2-2.md); ranking analysis and team-builder card choosers.
// Effects/Dependencies: Uses catalogue labels and Material chooser controls.
import { html } from "lit";
import { live } from "lit/directives/live.js";
import { clientText } from "../../i18n/client";
import { CARD_SKILL_FACETS, cardArtwork, cardSkills, matchesSelections, skillTypeKey, skillTypeTitle, type CatalogRecord } from "../../lib/catalog-filters";
import { cardRarityRank } from "../../lib/card-rarity";
import { filterDateBound } from "../../lib/filter-date";
import { resolveLocalizedText } from "../../lib/localized-text";
import { chooserGroup, chooserMultiFacet, type ChooserOption } from "../ui/chooser-filters";
import { dateField } from "../ui/date-field";

export interface CardPickerFacets {
  bands: number[];
  characters: number[];
  attributes: number[];
  rarities: number[];
  facets: Record<string, string[]>;
}
type Kind = "member" | "support";
type Identity = "bands" | "characters" | "attributes" | "rarities";
type IdentityOption = Omit<ChooserOption, "value">;

export interface CardPickerCandidate {
  bands: readonly number[];
  characters: readonly number[];
  attribute: number;
  rarity: number;
  item: CatalogRecord;
}

export const emptyCardPickerFacets = (): CardPickerFacets => ({
  bands: [], characters: [], attributes: [], rarities: [], facets: {},
});

function comparableSkill(kind: Kind, title: string) {
  const name = skillTypeTitle(title);
  return kind === "member" ? name : name.replace(/\s*(?:\([^()]+(?:ボーナス| Bonus| 보너스)\)|（[^（）]+加成）)$/u, "");
}

export function matchesCardPickerFacets(card: CardPickerCandidate, kind: Kind, filters: CardPickerFacets): boolean {
  const { item, bands, characters, attribute, rarity } = card;
  if (!matchesSelections(bands.map(String), filters.bands.map(String)) ||
      !matchesSelections(characters.map(String), filters.characters.map(String)) ||
      !matchesSelections([String(attribute)], filters.attributes.map(String)) ||
      !matchesSelections([String(rarity)], filters.rarities.map(String))) return false;
  for (const facet of CARD_SKILL_FACETS) {
    if (!(facet.kinds as readonly string[]).includes(kind)) continue;
    const selected = filters.facets[facet.key]?.map(name => comparableSkill(kind, name));
    if (selected?.length && !cardSkills(item, facet.role).some(skill =>
      selected.includes(comparableSkill(kind, skillTypeKey(skill))))) return false;
  }
  if (!matchesSelections([cardArtwork(item) ? "yes" : "no"], filters.facets.artwork || [])) return false;
  const min = filters.facets.minTotal?.[0], max = filters.facets.maxTotal?.[0];
  if (min || max) {
    const total = ["performance", "technique", "visual"].reduce((sum, key) => {
      const value = (item.stat as CatalogRecord | undefined)?.[key];
      return sum + Number(typeof value === "number" && !Number.isFinite(value) ? value : value || item[key] || 0);
    }, 0);
    if (!Number.isFinite(total) || total <= 0 || (min && total < Number(min)) || (max && total > Number(max))) return false;
  }
  const raw = item.releasedAt;
  const date = Number((Array.isArray(raw) ? raw.find(value => Number(value) > 0) : raw) || 0);
  const from = filterDateBound(filters.facets.releaseFrom?.[0]);
  const to = filterDateBound(filters.facets.releaseTo?.[0], true);
  return !(from !== undefined && (!date || date < from) || to !== undefined && (!date || date >= to));
}

export function renderCardPickerFilters(options: {
  cards: readonly CardPickerCandidate[];
  kind: Kind;
  locale: string;
  filters: CardPickerFacets;
  change: (patch: Partial<CardPickerFacets>) => void;
  identity: Record<Identity, (id: number) => IdentityOption>;
}) {
  const { cards, kind, locale, filters, change, identity } = options;
  const label = (key: string, fallback: string) => clientText(locale, key, fallback);
  const allLabel = label("common.states.all", "All");
  const group = (title: string, values: string[], items: ChooserOption[], set: (values: string[]) => void) =>
    chooserMultiFacet({ label: title, allLabel, values, options: items, change: set });
  const numeric = (key: Identity, title: string, ids: number[]) =>
    group(title, filters[key].map(String), ids.map(id => ({ value: String(id), ...identity[key](id) })),
      values => change({ [key]: values.map(Number) }));
  const feat = (key: string, values: string[]) => change({ facets: { ...filters.facets, [key]: values } });
  const ordered = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);
  return html`
    ${numeric("bands", label("catalog.fields.band", "Band"), ordered(cards.flatMap(card => card.bands)))}
    ${numeric("characters", label("catalog.fields.character", "Character"), ordered(cards.flatMap(card => card.characters)))}
    ${numeric("attributes", label("catalog.fields.attribute", "Attribute"),
      ordered(cards.map(card => card.attribute)).filter(id => id >= 1 && id <= 5))}
    ${numeric("rarities", label("catalog.cards.fields.rarity", "Rarity"),
      ordered(cards.map(card => card.rarity)).sort((a, b) => cardRarityRank(b) - cardRarityRank(a)))}
    ${CARD_SKILL_FACETS.filter(facet => (facet.kinds as readonly string[]).includes(kind)).map(facet => {
      const values = new Map<string, ChooserOption>();
      for (const { item } of cards) for (const skill of cardSkills(item, facet.role)) {
        const value = comparableSkill(kind, skillTypeKey(skill));
        if (value && !values.has(value)) values.set(value, {
          value,
          label: comparableSkill(kind, resolveLocalizedText(skill.skillName, locale).text) || value,
          image: String(skill.icon || "") || undefined,
        });
      }
      return group(label(`catalog.cards.fields.${facet.key}`, facet.key),
        [...new Set((filters.facets[facet.key] || []).map(value => comparableSkill(kind, value)))],
        [...values.values()], selected => feat(facet.key, selected));
    })}
    ${group(label("media.availability.availableImage", "Available artwork"), filters.facets.artwork || [],
      [{value:"yes",label:label("common.states.yes", "Yes")},{value:"no",label:label("common.states.no", "No")}],
      values => feat("artwork", values))}
    ${chooserGroup(label("common.fields.total", "Total"), html`<div class="chooser-filter-options">
      ${["minTotal", "maxTotal"].map((key, index) => html`<md-outlined-text-field type="number" min="0"
        label=${index ? label("common.fields.maximum", "Maximum") : label("common.fields.minimum", "Minimum")}
        .value=${live(filters.facets[key]?.[0] || "")} @input=${(event: Event) => {
          const value = (event.currentTarget as HTMLInputElement).value;
          feat(key, value ? [value] : []);
        }}></md-outlined-text-field>`)}
    </div>`)}
    ${chooserGroup(label("catalog.fields.release", "Release"), html`<div class="chooser-filter-options">
      ${["releaseFrom", "releaseTo"].map((key, index) => dateField({
        label: index ? label("common.fields.maximum", "Maximum") : label("common.fields.minimum", "Minimum"),
        value: filters.facets[key]?.[0] || "",
        onChange: value => feat(key, value ? [value] : []),
      }))}
    </div>`)}
  `;
}
