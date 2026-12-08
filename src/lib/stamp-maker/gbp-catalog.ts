export const regions = [
  ["jp", "ja"],
  ["en", "en"],
  ["tw", "zh-Hant"],
  ["cn", "zh-Hans"],
  ["kr", "ko"],
] as const;
export type Region = (typeof regions)[number][0];
type Variants = Partial<Record<Region, string>>;
export type GbpCatalog = {
  schema: "haneoka-gbp-stamps-v1";
  rows: Record<string, { originals: Variants; textless: Variants; characterIds: string[]; textOnly?: boolean }>;
  characters: Record<string, { name: (string | null)[]; face: string; band?: string }>;
  bands: Record<string, string[]>;
};
export const GBP_CATALOG_URL = "/tools/stamp-maker/assets/gbp/catalog.json";
export const asset = (hash: string) => `/tools/stamp-maker/assets/gbp/${hash}.png`;
