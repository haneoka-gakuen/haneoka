// L3 — GEB
// Input: Pointer, touch and keyboard intent on same-origin page links, links resting on screen, entity previous/next links; Astro client-router preparation events.
// Output: Page documents fetched before the click, kept for revisits, and handed to the router's loader.
// Pos: [Map](L2-2.md); page navigation latency for the shell's client router.
// Effects/Dependencies: Fetches HTML documents early (at most four on-screen links per page, on fast connections only) and keeps up to sixteen in memory for five minutes, refreshing copies older than 30 s after use; falls back to the router's own loader when no document arrives.
import type { TransitionBeforePreparationEvent } from "astro:transitions/client";
import { stripDocumentVersion } from "./document-address";

interface Prefetched {
  html: string;
  mediaType: string;
  redirected?: string;
  /** Public documents may be shown again from memory; private ones only while fresh. */
  shared: boolean;
}

const FRESH = 30_000;
const TTL = 300_000;
const LIMIT = 16;
const HOVER_INTENT = 65;
const pages = new Map<string, { at: number; page: Promise<Prefetched | null> }>();

const cacheKey = (url: URL) => {
  const copy = new URL(url);
  copy.hash = "";
  return copy.href;
};

function target(element: EventTarget | null): URL | null {
  const anchor = element instanceof Element ? element.closest("a[href]") : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (
    (anchor.target && anchor.target !== "_self") ||
    anchor.hasAttribute("download") ||
    anchor.hasAttribute("data-astro-reload")
  )
    return null;
  const url = new URL(anchor.href, location.href);
  if (url.origin !== location.origin) return null;
  stripDocumentVersion(url);
  if (url.pathname === location.pathname && url.search === location.search) return null;
  // Documents only: files, APIs and media are never pages the router swaps in.
  if (
    /^\/(?:api|auth|downloads|assets|runtime|objects|sonolus)\//u.test(url.pathname) ||
    /\.[a-z0-9]{2,5}$/iu.test(url.pathname)
  )
    return null;
  return url;
}

function load(url: URL, force = false): Promise<Prefetched | null> {
  const key = cacheKey(url);
  const existing = pages.get(key);
  if (existing && !force && Date.now() - existing.at < FRESH) return existing.page;
  const page = fetch(url.href, { credentials: "same-origin" })
    .then(async (response): Promise<Prefetched | null> => {
      const mediaType = (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim();
      if (!response.ok || (mediaType !== "text/html" && mediaType !== "application/xhtml+xml")) {
        void response.body?.cancel();
        return null;
      }
      return {
        html: await response.text(),
        mediaType,
        redirected: response.redirected ? response.url : undefined,
        shared: !/\b(?:private|no-store)\b/iu.test(response.headers.get("cache-control") ?? ""),
      };
    })
    .catch(() => null);
  const at = Date.now();
  void page.then((result) => {
    if (result) return;
    const current = pages.get(key);
    if (current?.page !== page) return;
    if (existing && Date.now() - existing.at < TTL) pages.set(key, existing);
    else pages.delete(key);
  });
  pages.delete(key);
  pages.set(key, { at, page });
  while (pages.size > LIMIT) pages.delete(pages.keys().next().value!);
  return page;
}

function prefetch(url: URL): void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData || !navigator.onLine) return;
  void load(url);
}

const VIEWPORT_BUDGET = 4;
const VIEWPORT_DWELL = 1000;
let viewport: IntersectionObserver | undefined;

/**
 * Like the Next.js router, links that stay on screen are fetched ahead, but
 * only on fast connections and at most a few per page.
 */
function prefetchVisible(): void {
  viewport?.disconnect();
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!("IntersectionObserver" in window) || connection?.saveData || (connection?.effectiveType && connection.effectiveType !== "4g")) return;
  let budget = VIEWPORT_BUDGET;
  const timers = new Map<Element, number>();
  viewport = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) {
        clearTimeout(timers.get(entry.target));
        timers.delete(entry.target);
        continue;
      }
      timers.set(entry.target, window.setTimeout(() => {
        timers.delete(entry.target);
        viewport?.unobserve(entry.target);
        const url = target(entry.target);
        if (!url || budget <= 0) return;
        budget -= 1;
        prefetch(url);
        if (!budget) viewport?.disconnect();
      }, VIEWPORT_DWELL));
    }
  });
  document.querySelectorAll<HTMLAnchorElement>("main a[href]").forEach((anchor) => viewport!.observe(anchor));
}

/** The adjacent entities are the likeliest next pages; fetch them once the current one is idle. */
function prefetchAdjacent(): void {
  const idle = (window as Window & { requestIdleCallback?: (run: () => void) => number }).requestIdleCallback;
  const run = () =>
    document.querySelectorAll<HTMLAnchorElement>("a[data-entity-navigation][href]").forEach((anchor) => {
      const url = target(anchor);
      if (url) prefetch(url);
    });
  if (idle) idle(run);
  else window.setTimeout(run, 1000);
}

function preloadStyles(next: Document): Promise<unknown>[] {
  return [...next.querySelectorAll<HTMLLinkElement>("head link[rel=stylesheet]")].flatMap((sheet) => {
    const href = sheet.getAttribute("href");
    if (!href || document.querySelector(`link[rel=stylesheet][href="${CSS.escape(href)}"]`)) return [];
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "style";
    link.href = href;
    return [
      new Promise((resolve) => {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
        document.head.append(link);
      }),
    ];
  });
}

let installed = false;

/** Starts loading a page while the pointer rests on its link or the finger touches it. */
export function installNavigationPrefetch(): void {
  if (installed) return;
  installed = true;
  addEventListener("haneoka:session-changed", () => pages.clear());
  addEventListener("haneoka:spoiler-content", () => pages.clear());
  document.addEventListener("astro:page-load", prefetchAdjacent);
  prefetchAdjacent();
  document.addEventListener("astro:page-load", prefetchVisible);
  prefetchVisible();
  let hover = 0;
  document.addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType !== "mouse") return;
      const url = target(event.target);
      if (!url) return;
      clearTimeout(hover);
      hover = window.setTimeout(() => prefetch(url), HOVER_INTENT);
    },
    { passive: true },
  );
  document.addEventListener("pointerout", () => clearTimeout(hover), { passive: true });
  for (const type of ["pointerdown", "focusin"] as const)
    document.addEventListener(
      type,
      (event) => {
        if (event instanceof PointerEvent && event.button !== 0) return;
        const url = target(event.target);
        if (url) prefetch(url);
      },
      { passive: true },
    );
  document.addEventListener("astro:before-preparation", (event) => {
    const preparation = event as TransitionBeforePreparationEvent;
    if (preparation.formData) return;
    const fallback = preparation.loader;
    preparation.loader = async () => {
      const key = cacheKey(preparation.to);
      const entry = pages.get(key);
      const age = entry ? Date.now() - entry.at : Infinity;
      let page = await (age < TTL ? entry!.page : load(preparation.to));
      if (page && age >= FRESH && age < TTL) {
        if (page.shared) void load(preparation.to, true);
        else page = await load(preparation.to, true);
      }
      if (!page || preparation.signal.aborted) return fallback();
      if (page.redirected) {
        const redirected = new URL(page.redirected);
        if (redirected.origin !== preparation.to.origin) return fallback();
        redirected.hash = preparation.to.hash;
        preparation.to = redirected;
      }
      const next = new DOMParser().parseFromString(page.html, page.mediaType as DOMParserSupportedType);
      next.querySelectorAll("noscript").forEach((element) => element.remove());
      if (!next.querySelector('[name="astro-view-transitions-enabled"]')) return fallback();
      preparation.newDocument = next;
      const styles = preloadStyles(next);
      if (styles.length && !preparation.signal.aborted) await Promise.all(styles);
    };
  });
}
