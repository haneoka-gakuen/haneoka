// L3 — GEB
// Input: A first-party artwork URL and the CSS width it is drawn at.
// Output: The `/img/{width}/…` rendition address sized for the device, or the original when no rendition applies.
// Pos: [Map](L2-2.md); shared by lazy artwork, eager page artwork and the Worker rendition route.
// Effects/Dependencies: Reads `devicePixelRatio` in the browser; pure during SSR.

export const RENDITION_WIDTHS = [160, 320, 480, 640, 960, 1280] as const;
/** Prerendered markup lists every other width to keep documents small. */
const SRCSET_WIDTHS = [320, 640, 1280] as const;
const SOURCE = /^\/(?:assets\/(?:jp|intl)\/[^?#]+\.(?:png|jpe?g|webp)|public-media\/[a-f0-9]{64}\.(?:png|jpe?g|webp))$/iu;

/** Device pixels for a CSS width, capped at 2x so high-density phones do not pull desktop-sized files. */
function devicePixels(cssWidth: number): number {
  const ratio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? Math.min(devicePixelRatio, 2) : 2;
  return Math.ceil(cssWidth * ratio);
}

export function isRendition(source: string): boolean {
  return /^\/img\/\d+\//u.test(source);
}

/** The original address behind a rendition, or the source itself. */
export function renditionOriginal(source: string): string {
  const match = /^\/img\/\d+(\/.*)$/u.exec(source);
  if (!match) return source;
  const original = new URL(match[1]!, "https://haneoka.invalid");
  original.searchParams.delete("rendition");
  return original.pathname + original.search + original.hash;
}

/**
 * Rewrites first-party artwork to the smallest rendition at least as wide as
 * the drawn box. Sources that would need more than the largest rendition stay
 * original, as do foreign and non-image URLs.
 */
export function imageRendition(source: string, cssWidth: number): string {
  if (!source || !(cssWidth > 0) || isRendition(source)) return source;
  let url: URL;
  try {
    url = new URL(source, "https://haneoka.invalid");
  } catch {
    return source;
  }
  if (url.origin !== "https://haneoka.invalid" && (typeof location === "undefined" || url.origin !== location.origin))
    return source;
  if (!SOURCE.test(url.pathname)) return source;
  const wanted = devicePixels(cssWidth);
  const largest = RENDITION_WIDTHS[RENDITION_WIDTHS.length - 1];
  const width = RENDITION_WIDTHS.find((candidate) => candidate >= wanted) ?? (cssWidth <= largest ? largest : undefined);
  if (!width) return source;
  const release = url.searchParams.get("release");
  const query = new URLSearchParams({ rendition: "2" });
  if (release) query.set("release", release);
  return `/img/${width}${url.pathname}?${query}`;
}

/** Renditions of each candidate first, then the originals, for `@error` candidate walks. */
export function sizedCandidates(candidates: readonly string[], cssWidth: number): string[] {
  return [...new Set([...candidates.map((candidate) => imageRendition(candidate, cssWidth)), ...candidates])];
}

/** Sizes for prerendered lazy images: the drawn width where `auto` is supported, a viewport share elsewhere. */
export const RENDITION_SIZES = "auto, (max-width: 599px) 100vw, 50vw";

/** A `srcset` of every rendition width, for prerendered images whose drawn size is unknown to the server. */
export function renditionSrcset(source: string): string | undefined {
  const sized = imageRendition(source, 1);
  // Icons are already small; a set of renditions would only add markup.
  if (sized === source || /icon[^/]*$/iu.test(sized.split("?", 1)[0]!)) return undefined;
  const [, path] = /^\/img\/\d+(\/.*)$/u.exec(sized)!;
  return SRCSET_WIDTHS.map((width) => `/img/${width}${path} ${width}w`).join(", ");
}
