// L3 — GEB
// Input: The mirrored stable app release and a package filename.
// Output: The current package for a stable download filename.
// Pos: [Map](L2-2.md); shared by the download page and Worker.
// Effects/Dependencies: Pure; the release manifest is resolved by the caller.
export const APP_LATEST_DOWNLOADS = "/downloads/app/latest";

export interface AppReleaseAsset {
  name: string;
  size: number;
}

export interface AppDownloadRelease {
  tag_name: string;
  assets: AppReleaseAsset[];
}

export function appReleaseAsset(release: AppDownloadRelease, filename: string): AppReleaseAsset | undefined {
  const prefix = "haneoka-";
  const versioned = filename.startsWith(prefix)
    ? `${prefix}${release.tag_name.slice(1)}-${filename.slice(prefix.length)}`
    : filename;
  return release.assets.find((asset) => asset.name === versioned)
    ?? release.assets.find((asset) => asset.name === filename);
}
