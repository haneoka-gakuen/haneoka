// L3 — GEB
// Input: Recorded region codes and the display language.
// Output: Localized IP region labels for public community metadata and staff views.
// Pos: [Map](L2-2.md); presentation of recorded network location.
// Effects/Dependencies: Caches Intl region formatters in memory.

import { clientText } from "../i18n/client";

const regions = new Map<string, Intl.DisplayNames>();

export function ipRegionName(countryCode: string, locale: string): string | undefined {
  if (countryCode === "HK" || countryCode === "MO" || countryCode === "TW") {
    const localized = clientText(locale, `common.ipRegions.${countryCode}`, "");
    if (localized) return localized;
  }
  try {
    let names = regions.get(locale);
    if (!names) {
      names = new Intl.DisplayNames([locale], { type: "region" });
      regions.set(locale, names);
      if (regions.size > 8) regions.delete(regions.keys().next().value!);
    }
    return names.of(countryCode) || countryCode;
  } catch {
    return undefined;
  }
}

export function publicIpLocationLabel(value: unknown, locale: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const countryCode = String((value as { countryCode?: unknown }).countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(countryCode) || countryCode === "XX") return "";
  const country = ipRegionName(countryCode, locale);
  return country && country !== countryCode ? country : "";
}
