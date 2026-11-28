import { contentRequestUrl } from "../../lib/content-request";
import { publicMediaAddress, publicMediaPath } from "../../lib/document-address";
import { localizedImageCandidates } from "../../lib/localized-image";
import { knownImageSize } from "../../lib/image-dimensions";
import { sizedCandidates } from "../../lib/image-rendition";
import { createLoadingIndicator } from "./loading-indicator";

/**
 * Deferred artwork for collections.
 *
 * `tile()` renders its image as `data-src` rather than `src` so a grid of two
 * thousand thumbnails does not issue two thousand requests on first paint.
 * Something has to promote those to `src` once they approach the viewport,
 * and that something belongs with the tile: the loader used to live inside
 * catalog-screen, so every *other* screen that rendered a tile — stories, the
 * Live2D and Spine viewers — showed no artwork at all. The image sat there
 * with a `data-src` nobody read and `opacity: 0` waiting for a `load` event
 * that could never fire.
 *
 * Candidates, in order: any locale-tagged variants the caller supplies, then
 * the plain source, then the caller's `data-fallback`. `onError` walks that
 * list, so a missing Chinese banner falls back to the Japanese one and only
 * then gives up.
 */
/**
 * Locale-tagged artwork candidates.
 *
 * The pipeline writes a localized variant beside its original, as a tag
 * before the extension: `banner(zh-Hans).png` next to `banner.png`.
 * Simplified and traditional Chinese each accept the other as a second
 * choice, and every locale ends at the untagged Japanese original — so
 * artwork that has not been localized yet still appears rather than leaving
 * an empty frame. Three screens had their own copy of this; it belongs with
 * the loader that consumes it.
 */
export function localeTaggedCandidates(source: string, locale: string): string[] {
  return localizedImageCandidates(publicMediaPath(source) ?? contentRequestUrl(source), locale);
}

export function localizedAssetUrl(source: string, locale: string): string {
  return localeTaggedCandidates(source, locale)[0] || source;
}

export interface LazyImageOptions {
  /**
   * Extra sources to try before the plain one — localized artwork, usually.
   * Returning `[source]` (the default) means "no variants".
   */
  candidates?: (source: string) => readonly string[];
  /** How far ahead of the viewport to start loading. */
  rootMargin?: string;
  /** Scroll container whose nearby rows should be prefetched. */
  root?: Element | null;
  /** Restricts observation when a parent owns only part of its light-DOM tree. */
  filter?: (image: HTMLImageElement) => boolean;
  /** Observe a containing card when its offscreen subtree skips layout. */
  observationTarget?: (image: HTMLImageElement) => Element;
}

type FinishImage = (state: "loaded" | "error" | "cancelled") => void;
interface PendingImage {
  owner: LazyImages;
  inputSource: string;
  source: string;
  finish: FinishImage;
}

/*
 * The loader and the image's error listener are separate event parts in Lit.
 * Keeping the finish callback beside the element lets the shared error path
 * release the load listener too, including when a candidate list is exhausted
 * or a render removes the image before it settles.
 */
const pendingImageFinishes = new WeakMap<HTMLImageElement, PendingImage>();

function syncMediaFrame(image: HTMLImageElement, frame = image.closest<HTMLElement>(".media-loading")) {
  if (!frame) return;
  const pending = [...frame.querySelectorAll<HTMLImageElement>("img")].some((item) =>
    Boolean(item.dataset.loading || (item.dataset.src && !item.dataset.cancelled && !item.classList.contains("is-error"))),
  );
  frame.setAttribute("aria-busy", String(pending));
  if (!pending || frame.querySelector(":scope > .media-loading__progress")) return;
  frame.append(createLoadingIndicator({ className: "media-loading__progress" }));
}

function finishImage(image: HTMLImageElement, state: "loaded" | "error" | "cancelled") {
  pendingImageFinishes.get(image)?.finish(state);
}

function sourceMatches(image: HTMLImageElement, expected: string) {
  const actual = image.getAttribute("src") || image.currentSrc || image.src;
  if (!actual || !expected) return false;
  try {
    return new URL(actual, document.baseURI).href === new URL(expected, document.baseURI).href;
  } catch {
    return actual === expected;
  }
}

/** CSS width the source must cover in this box: a covering crop of a wider image needs more than the box width. */
export function drawnWidth(image: HTMLImageElement, source: string): number {
  // An offscreen card can skip layout (content-visibility); its nearest laid-out ancestor bounds the image.
  let frame = image.getBoundingClientRect();
  for (let element = image.parentElement; !frame.width && element; element = element.parentElement)
    frame = element.getBoundingClientRect();
  const width = frame.width || Number(image.getAttribute("width")) || 0;
  const height = (frame.width && frame.height) || Number(image.getAttribute("height")) || 0;
  if (!width) return 0;
  const size = knownImageSize(source);
  if (!size || !height || getComputedStyle(image).objectFit !== "cover") return width;
  return Math.max(width, (height * size.width) / size.height);
}

/** Renditions first, sized to the box; originals stay as the last resort. */
function withRenditions(image: HTMLImageElement, candidates: readonly string[]): string[] {
  return sizedCandidates(candidates, drawnWidth(image, candidates[0] ?? ""));
}

export class LazyImages {
  private observer?: IntersectionObserver;
  private candidates: (source: string) => readonly string[];
  private rootMargin: string;
  private root: Element | null;
  private filter: (image: HTMLImageElement) => boolean;
  private observationTarget: (image: HTMLImageElement) => Element;
  private observed = new Set<HTMLImageElement>();
  private observationInputs = new WeakMap<HTMLImageElement, { inputs: string; frame: Element | null; target: Element }>();
  private targets = new Map<Element, Set<HTMLImageElement>>();
  private imageTargets = new WeakMap<HTMLImageElement, Element>();
  private pending = new Set<HTMLImageElement>();

  constructor(options: LazyImageOptions = {}) {
    this.candidates = options.candidates ?? ((source) => [source]);
    this.rootMargin = options.rootMargin ?? "240px";
    this.root = options.root ?? null;
    this.filter = options.filter ?? (() => true);
    this.observationTarget = options.observationTarget ?? ((image) => image);
  }

  /** Call from `updated()`: picks up whatever the last render added. */
  observe(root: ParentNode) {
    const node = root as Node;
    new Set([...this.observed, ...this.pending]).forEach((image) => {
      const pending = this.pending.has(image);
      const state = pendingImageFinishes.get(image);
      const source = image.dataset.src?.trim();
      if (
        !node.contains(image) ||
        (!pending && !source) ||
        (pending && source !== undefined && source !== state?.inputSource)
      )
        this.cancel(image);
    });
    const images = [...root.querySelectorAll<HTMLImageElement>("img[data-src]")].filter((image) => {
      if (!this.filter(image)) return false;
      // A deferred image can survive keyed sorting and unrelated UI updates.
      // Register it once for the same inputs, then rebind when its source,
      // candidates or declared dimensions change. This avoids repeated frame
      // subtree scans and observe() calls for every offscreen thumbnail.
      const source = image.dataset.src?.trim() || "";
      const inputs = JSON.stringify([
        source, this.candidates(source), image.dataset.fallbacks, image.dataset.fallback,
        image.getAttribute("width"), image.getAttribute("height"),
      ]);
      const frame = image.closest(".media-loading");
      const target = this.observationTarget(image);
      const previous = this.observationInputs.get(image);
      if (this.observed.has(image) && previous?.inputs === inputs && previous.frame === frame && previous.target === target) return false;
      if (this.observed.has(image)) this.cancel(image);
      this.observationInputs.set(image, { inputs, frame, target });
      return true;
    });
    images.forEach((image) => syncMediaFrame(image));
    if (!images.length) return;
    if (!("IntersectionObserver" in window)) {
      images.forEach((image) => this.load(image));
      return;
    }
    this.observer ??= new IntersectionObserver(
      (entries) => entries.forEach((entry) => {
        if (entry.isIntersecting)
          for (const image of [...(this.targets.get(entry.target) ?? [])]) this.load(image);
      }),
      { root: this.root, rootMargin: this.rootMargin },
    );
    images.forEach((image) => {
      this.observed.add(image);
      const target = this.observationTarget(image);
      this.imageTargets.set(image, target);
      let images = this.targets.get(target);
      if (!images) {
        images = new Set();
        this.targets.set(target, images);
        this.observer?.observe(target);
      }
      images.add(image);
    });
  }

  /** Promotes one image immediately, whether or not it is on screen. */
  load(image: HTMLImageElement) {
    this.cancel(image, true);
    if (!image.isConnected) return;
    image.removeAttribute("src");
    const source = image.dataset.src?.trim() || "";
    let fallbacks: string[] = [];
    try {
      const value = JSON.parse(image.dataset.fallbacks || "[]");
      if (Array.isArray(value)) fallbacks = value.filter((entry): entry is string => typeof entry === "string");
    } catch {}
    const candidates = withRenditions(image, [
      ...this.candidates(source),
      ...fallbacks,
      ...(image.dataset.fallback ? [image.dataset.fallback] : []),
    ]
      .map((value) => (typeof value === "string" ? publicMediaAddress(value.trim()) : ""))
      .filter((value, index, values) => value && values.indexOf(value) === index));
    image.classList.remove("is-loaded", "is-error");
    this.observed.delete(image);
    image.removeAttribute("data-candidates");
    image.removeAttribute("data-candidate-index");
    if (!candidates.length) {
      delete image.dataset.loading;
      image.dataset.error = "true";
      image.classList.add("is-error");
      image.removeAttribute("data-src");
      syncMediaFrame(image);
      return;
    }

    const frame = image.closest<HTMLElement>(".media-loading");
    const controller = new AbortController();
    const settle: FinishImage = (state) => {
      if (pendingImageFinishes.get(image)?.finish !== settle) return;
      pendingImageFinishes.delete(image);
      this.pending.delete(image);
      controller.abort();
      delete image.dataset.loading;
      if (state === "loaded") {
        delete image.dataset.cancelled;
        delete image.dataset.error;
        image.classList.remove("is-error");
        image.classList.add("is-loaded");
      } else if (state === "error") {
        delete image.dataset.cancelled;
        image.dataset.error = "true";
        image.classList.add("is-error");
      } else {
        image.dataset.cancelled = "true";
        delete image.dataset.candidates;
        delete image.dataset.candidateIndex;
        delete image.dataset.error;
        image.classList.remove("is-loaded", "is-error");
      }
      syncMediaFrame(image);
      if (frame && frame !== image.closest(".media-loading")) syncMediaFrame(image, frame);
    };
    const first = candidates[0];
    const request: PendingImage = { owner: this, inputSource: source, source: publicMediaPath(first) ?? contentRequestUrl(first), finish: settle };
    pendingImageFinishes.set(image, request);
    this.pending.add(image);
    delete image.dataset.cancelled;
    image.dataset.loading = "true";
    image.addEventListener(
      "load",
      () => {
        const current = pendingImageFinishes.get(image);
        if (current?.finish === settle && sourceMatches(image, current.source)) settle("loaded");
      },
      { once: true, signal: controller.signal },
    );
    image.dataset.candidates = JSON.stringify(candidates);
    image.dataset.candidateIndex = "0";
    image.src = request.source;
    image.removeAttribute("data-src");
    syncMediaFrame(image);
  }

  private cancel(image: HTMLImageElement, force = false) {
    const pending = pendingImageFinishes.get(image);
    if (pending && (force || pending.owner === this)) {
      pending.finish("cancelled");
      image.removeAttribute("src");
    }
    this.pending.delete(image);
    this.observed.delete(image);
    this.observationInputs.delete(image);
    const target = this.imageTargets.get(image);
    if (target) {
      this.imageTargets.delete(image);
      const images = this.targets.get(target);
      images?.delete(image);
      if (!images?.size) {
        this.targets.delete(target);
        this.observer?.unobserve(target);
      }
    }
  }

  disconnect() {
    this.pending.forEach((image) => this.cancel(image));
    this.pending.clear();
    this.observed.clear();
    this.targets.clear();
    this.observer?.disconnect();
    this.observer = undefined;
  }
}

/** Eager markup uses the same candidate order as deferred artwork. */
export function retryImageCandidates(event: Event, candidates: readonly string[]) {
  const image = event.currentTarget as HTMLImageElement;
  image.dataset.candidates = JSON.stringify(candidates);
  image.dataset.candidateIndex = String(candidates.findIndex((source) => sourceMatches(image, source)));
  nextImageCandidate(event);
}

/**
 * The `@error` handler for a lazily-loaded image: steps to the next candidate
 * and hides the element once they are all exhausted, so a broken source shows
 * the media box's own surface instead of a broken-image glyph.
 */
export function nextImageCandidate(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.dataset.cancelled) return;
  const request = pendingImageFinishes.get(image);
  if (request && !sourceMatches(image, request.source)) return;
  const candidates = (() => {
    try {
      const parsed = JSON.parse(image.dataset.candidates || "[]");
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  })();
  const next = Number(image.dataset.candidateIndex || 0) + 1;
  if (candidates[next]) {
    image.dataset.candidateIndex = String(next);
    const candidate = candidates[next]!;
    const source = publicMediaPath(candidate) ?? contentRequestUrl(candidate);
    if (request) request.source = source;
    // A prerendered srcset would keep winning over the next candidate.
    image.removeAttribute("srcset");
    image.src = source;
    return;
  }
  finishImage(image, "error");
  delete image.dataset.candidateIndex;
  delete image.dataset.candidates;
  image.classList.add("is-error");
}
