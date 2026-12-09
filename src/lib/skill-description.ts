// L3 — GEB
// Input: Multilingual skill levels or the localized growth projection.
// Output: Plain text, source language and paired UTF-16 offsets for changing expressions.
// Pos: [Map](L2-2.md); shared by growth data and skill views.
// Effects/Dependencies: Pure localization.
import { resolveLocalizedText, TEXT_LOCALES } from "./localized-text";

export interface SkillDescriptionLevel {
  level?: unknown;
  description?: unknown;
  descriptionLocales?: unknown;
  descriptionRanges?: number[][];
  language?: string;
  ranges?: number[];
}

export function localizedSkillLevel(row: SkillDescriptionLevel, locale: string) {
  const value = resolveLocalizedText(row.description, locale);
  const index = TEXT_LOCALES.findIndex((language) => language === value.locale);
  const source = Array.isArray(row.descriptionLocales) ? row.descriptionLocales[index] : undefined;
  return {
    level: Number(row.level),
    description: value.text,
    language: row.language ?? (typeof source === "string" ? source : value.locale),
    ranges: row.ranges ?? row.descriptionRanges?.[index] ?? [],
  };
}
