// L3 — GEB
// Input: The first-party GBP filename catalogue and requested stamp language.
// Output: One picker choice per native filename in either image mode.
// Pos: [Map](../L2-2.md).
// Effects/Dependencies: Resolves original and textless hashes to immutable same-origin artwork.
import { asset, regions, type GbpCatalog } from "./gbp-catalog";
import legacyNames from "./gbp-legacy-drafts.json";
import type { StampChoice } from "./catalog";

export type StampGame = "our-notes" | "gbp";
export const stampGames = ["our-notes", "gbp"] as const;
export function legacyGbpFilename(id: string, language: string): string | undefined {
  const match = /^(?:gbp:(\d+)|gbp-(jp|en|tw|cn|kr):(\d+))$/u.exec(id);
  if (!match) return;
  const names = legacyNames[(match[1] ?? match[3]) as keyof typeof legacyNames];
  const index = regions.findIndex(([region, lang]) => (match[2] ? region === match[2] : lang === language));
  return names?.[index] || names?.find(Boolean) || undefined;
}

// GBP 036–040 and 041–045 follow the Our Notes member order for MyGO!!!!! and Ave Mujica.
const sharedCharacters = new Map(Array.from({ length: 10 }, (_, i) => [String(36 + i), String(1 + i)] as const));
const characterKey = (id: string) => sharedCharacters.get(id) ?? `gbp:${id}`;

export class GbpStamps {
  private readonly cache = new Map<string, StampChoice[]>();
  readonly characters: Record<string, { characterName: string[]; faceImage: string; bandId?: string }>;
  readonly bands: Record<string, { bandName: string[] }>;

  constructor(private readonly catalog: GbpCatalog) {
    this.characters = Object.fromEntries(
      Object.entries(catalog.characters).map(([id, person]) => [
        characterKey(id),
        {
          characterName: person.name,
          faceImage: asset(person.face),
          bandId: person.band ? `gbp:${person.band}` : undefined,
        },
      ]),
    );
    this.bands = Object.fromEntries(Object.entries(catalog.bands).map(([id, bandName]) => [`gbp:${id}`, { bandName }]));
  }

  choices(language: string, textless: boolean): StampChoice[] {
    const key = `${language}/${textless}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const preferred = regions.find(([, lang]) => lang === language);
    const order = preferred ? [preferred, ...regions.filter((region) => region !== preferred)] : regions;
    const choices = Object.entries(this.catalog.rows).map(([name, row]): StampChoice => {
      const variants = order.flatMap(([region, lang]) =>
        row.originals[region] ? [{ language: lang, url: asset(row.originals[region]!) }] : [],
      );
      const generated = textless
        ? order.flatMap(([region]) => (row.textless[region] ? [asset(row.textless[region]!)] : []))
        : [];
      return {
        id: `gbp:${name}`,
        game: "gbp",
        resourceName: name,
        label: name,
        variants,
        characterIds: row.characterIds.map(characterKey),
        sources: [...new Set([...generated, ...variants.map((item) => item.url)])],
      };
    });
    this.cache.set(key, choices);
    return choices;
  }
}
