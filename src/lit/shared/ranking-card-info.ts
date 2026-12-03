// L3 — GEB
// Input: A ranking-card catalog and a member or snapshot card ID.
// Output: Localized card identity, art and entity link for ranking analysis.
// Pos: [Map](../L2-2.md); shared by event and Arena card analysis.
// Effects/Dependencies: Reads existing catalog records without requesting data.
import type { EventCardKind } from "../../lib/event-card-analysis";
import type { RankingCardCatalog } from "../../lib/game-records";
import { resolveLocalizedText } from "../../lib/localized-text";
import { cardRarityName } from "../../lib/card-rarity";
import { resourcePath } from "../../lib/resource-route";
import { clientText } from "../../i18n/client";
import type { Locale } from "../../i18n/locales";
import { localizedAssetUrl } from "../ui/lazy-images";

export function rankingCardInfo(catalog: RankingCardCatalog | undefined, locale: string, kind: EventCardKind, id: number) {
  const card = catalog?.[kind][id];
  if (!card) return { label: `#${id}` };
  const name = resolveLocalizedText(card.name, locale);
  const color = ["", "red", "blue", "green", "yellow", "purple"][card.cardType ?? 0];
  const characters = (card.characterIds ?? []).flatMap(id => {
    const character = catalog?.characters?.[id];
    return character ? [{ id, ...character }] : [];
  });
  const bands = [...new Set(characters.map(character => character.bandId))].flatMap(id => {
    const band = id === undefined ? undefined : catalog?.bands?.[id];
    return id !== undefined && band ? [{ id, label: resolveLocalizedText(band.name, locale).text, image: band.icon }] : [];
  });
  return {
    label: name.text || `#${id}`, titleLanguage: name.locale,
    image: card.image ? localizedAssetUrl(card.image, locale) : undefined,
    characters, bands, cardType: card.cardType, rarity: card.rarity,
    filterItem: { image: card.image, releasedAt: card.releasedAt, stat: card.stat, resolvedSkills: card.resolvedSkills },
    attributeLabel: color ? clientText(locale, `catalog.songs.liveTypes.${color}`, color) : "",
    attributeIcon: card.attributeIcon, rarityIcon: card.rarityIcon, rarityLabel: cardRarityName(card.rarity),
    href: resourcePath({ server: card.server, locale: locale as Locale,
      kind: kind === "member" ? "member-cards" : "support-cards", id: String(id) }),
  };
}
