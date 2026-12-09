// L3 — GEB
// Input: A user-selected Global region and BHK sign-in fields.
// Output: The bounded account import request accepted by the site and collector.
// Pos: [Map](../L2-2.md); shared BHK import contract.
// Effects/Dependencies: Pure input validation.
export const BHK_IMPORT_PATH = "/api/v1/account/bhk-import";
export const BHK_REGIONS = ["tw", "en", "kr"] as const;
export type BhkRegion = typeof BHK_REGIONS[number];

export interface BhkImportRequest {
  email: string;
  password: string;
  region: BhkRegion;
  history: boolean;
}

export function parseBhkImport(input: unknown): BhkImportRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { email, password, region, history } = input as Partial<BhkImportRequest>;
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ||
    typeof password !== "string" || !password.length || password.length > 1024 ||
    !BHK_REGIONS.includes(region as BhkRegion) || typeof history !== "boolean") return null;
  return { email, password, region: region!, history };
}
