// L3 — GEB
// Input: The first-party GBP filename catalogue and requested stamp language.
// Output: One picker choice per native filename in either image mode.
// Pos: [Map](../L2-2.md).
// Effects/Dependencies: Resolves original and textless hashes to immutable same-origin artwork.
import { resolveLocalizedText } from "../localized-text";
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

function fullName(value: unknown) {
  const name = resolveLocalizedText(value, "ja");
  return name.locale === "ja" ? name.text.normalize("NFKC").split("/").at(-1)!.replace(/\s/gu, "") : "";
}

function uniqueNames(entries: Iterable<[string, unknown]>) {
  const names = new Map<string, string>();
  for (const [id, value] of entries) {
    const name = fullName(value);
    if (name) names.set(name, names.has(name) ? "" : id);
  }
  return names;
}

export class GbpStamps {
  private readonly cache = new Map<string, StampChoice[]>();
  private readonly shared = new Map<string, string>();
  readonly characters: Record<string, { characterName: (string | null)[]; faceImage: string; bandId?: string }>;
  readonly bands: Record<string, { bandName: string[] }>;

  constructor(
    private readonly catalog: GbpCatalog,
    localNames: Iterable<[string, unknown]>,
  ) {
    const local = uniqueNames(localNames);
    const remote = uniqueNames(Object.entries(catalog.characters).map(([id, person]) => [id, person.name]));
    for (const [name, id] of remote) {
      const match = local.get(name);
      if (id && match) this.shared.set(id, match);
    }
    this.characters = Object.fromEntries(
      Object.entries(catalog.characters).map(([id, person]) => [
        `gbp:${id}`,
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
        characterIds: row.characterIds.map((id) => this.shared.get(id) ?? `gbp:${id}`),
        sources:
          textless && row.textOnly ? generated : [...new Set([...generated, ...variants.map((item) => item.url)])],
      };
    });
    this.cache.set(key, choices);
    return choices;
  }
}
