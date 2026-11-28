// L3 — GEB
// Input: Text parts and, optionally, the locale they are read in (the active interface locale otherwise).
// Output: The parts joined with the locale's own punctuation instead of slashes or dots.
// Pos: [Map](L2-2.md); shared by interface text, page titles and search metadata.
// Effects/Dependencies: Reads the active i18n client's locale when none is given.
import { getI18nClient } from "../i18n/client";

const activeLocale = (locale?: string): string =>
  locale || getI18nClient()?.committed || (typeof document === "undefined" ? "en" : document.documentElement.lang) || "en";

/** The mark between two unlike parts of one line: 「，」 in Chinese, 「、」 in Japanese, a comma elsewhere. */
export function separator(locale?: string): string {
  const value = activeLocale(locale);
  return /^zh/u.test(value) ? "，" : /^ja/u.test(value) ? "、" : ", ";
}

/** Non-empty parts joined with the locale's separator. */
export function joinNatural(parts: readonly unknown[], locale?: string): string {
  return parts.filter((part) => part !== undefined && part !== null && part !== false && part !== "").join(separator(locale));
}

/** A label and its value: 「标签：值」 in Chinese and Japanese, "Label: value" elsewhere. */
export function labelled(label: string, value: string, locale?: string): string {
  return `${label}${/^(?:zh|ja)/u.test(activeLocale(locale)) ? "：" : ": "}${value}`;
}
