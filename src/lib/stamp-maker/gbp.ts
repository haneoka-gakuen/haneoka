// L3 — GEB
// Input: Pinned GBP original hashes and separately reviewed textless hashes.
// Output: Game-qualified picker choices and regional original variants.
// Pos: [Map](../L2-2.md).
// Effects/Dependencies: Pure; shares the stamp maker asset namespace, not its release identity.
import manifest from "./gbp-manifest.json";
import digests from "./gbp-original-digests.json";
import filenames from "./gbp-originals.json";
import type { StampChoice } from "./catalog";
import { STAMP_LANGUAGES } from "./languages";

type RecordRow = {
  id: string;
  textless: string;
  size: [number, number];
  originals: Record<string, string>;
  sourceName?: string;
};

const records = manifest.records as RecordRow[];
const familyCounts = new Map<string, number>();
for (const record of records) {
  const id = record.id.split(":")[1]!;
  familyCounts.set(id, (familyCounts.get(id) ?? 0) + 1);
}
const asset = (sha: string) => `/tools/stamp-maker/assets/gbp/${sha}.png`;

export type StampGame = "our-notes" | "gbp";
export const stampGames = ["our-notes", "gbp"] as const;
const regions = [
  ["jp", "ja"], ["en", "en"], ["tw", "zh-Hant"], ["cn", "zh-Hans"], ["kr", "ko"],
] as const;
const originalsById = Object.entries(digests).sort(([a], [b]) => Number(a) - Number(b));
export const hasGbpStamps = originalsById.length > 0 || records.length > 0;
const gbpLanguages = new Set<string>(regions
  .filter((_, i) => originalsById.some(([, names]) => names[i]))
  .map(([, language]) => language));
export const hasGbpStampLanguage = (language: string) => gbpLanguages.has(language);
const cache = new Map<string, readonly StampChoice[]>();

export function gbpStampChoices(language: string, textless: boolean): readonly StampChoice[] {
  const key = textless ? "textless" : gbpLanguages.has(language) ? language : "";
  const cached = cache.get(key);
  if (cached) return cached;
  const choices: StampChoice[] = textless ? records.map((record) => {
    const variants = Object.entries(record.originals).map(([language, sha]) => ({ language, url: asset(sha) }));
    const id = record.id.split(":")[1]!;
    const family = STAMP_LANGUAGES[variants[0]?.language ?? ""]?.label;
    return {
      id: `gbp-${record.id}`,
      game: "gbp",
      resourceName: `gbp-${record.id.replace(":", "-")}`,
      label: familyCounts.get(id) === 1 || !family ? record.sourceName ?? `GBP #${id}` : `${record.sourceName ?? `GBP #${id}`} · ${family}`,
      variants,
      sources: [asset(record.textless)],
      characterIds: [],
      effectiveSize: { width: record.size[0], height: record.size[1] },
    };
  }) : originalsById.map(([id, hashes]) => {
    const names = filenames[id as keyof typeof filenames];
    const variants = regions.flatMap(([, language], i) => {
      const digest = hashes[i];
      const name = names[i];
      return digest && name ? [{ language, url: asset(digest), name }] : [];
    });
    const requested = variants.find((variant) => variant.language === language);
    const sources = [...new Set((requested ? [requested, ...variants] : variants).map((variant) => variant.url))];
    return { id: `gbp:${id}`, game: "gbp", resourceName: `gbp-${id}`, label: (requested ?? variants[0])!.name, variants, sources, characterIds: [] };
  });
  cache.set(key, choices);
  return choices;
}
