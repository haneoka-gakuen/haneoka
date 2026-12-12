// L3 — GEB
// Input: Pointer, touch and keyboard intent on same-origin page links, links resting on screen, entity previous/next links; Astro client-router preparation events.
// Output: Page documents fetched before the click, kept for revisits, and handed to the router's loader.
// Pos: [Map](L2-2.md); page navigation latency for the shell's client router.
// Effects/Dependencies: Prefetches up to four visible links on fast connections, retaining sixteen documents for five minutes. Releases the old page to the router if preparation fails or times out.
import "../styles/components/async-region.css";
import type { TransitionBeforePreparationEvent } from "astro:transitions/client";
import { externalPageText } from "./page-data";
import { STATIC_BUILD_BASELINE, WEB_BUILD_ATTRIBUTE } from "./web-build-id";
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
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 15_000);
  const page = fetch(url.href, { credentials: "same-origin", signal: controller.signal })
    .then(async (response): Promise<Prefetched | null> => {
      const mediaType = (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim();
      if (!response.ok || (mediaType !== "text/html" && mediaType !== "application/xhtml+xml")) {
        void response.body?.cancel();
        return null;
      }
      return {
        html: await readDocument(response),
        mediaType,
        redirected: response.redirected ? response.url : undefined,
        shared: !/\b(?:private|no-store)\b/iu.test(response.headers.get("cache-control") ?? ""),
      };
    })
    .catch(() => null)
    .finally(() => clearTimeout(deadline));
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
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  if (
    !("IntersectionObserver" in window) ||
    connection?.saveData ||
    (connection?.effectiveType && connection.effectiveType !== "4g")
  )
    return;
  let budget = VIEWPORT_BUDGET;
  const timers = new Map<Element, number>();
  viewport = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) {
        clearTimeout(timers.get(entry.target));
        timers.delete(entry.target);
        continue;
      }
      timers.set(
        entry.target,
        window.setTimeout(() => {
          timers.delete(entry.target);
          viewport?.unobserve(entry.target);
          const url = target(entry.target);
          if (!url || budget <= 0) return;
          budget -= 1;
          prefetch(url);
          if (!budget) viewport?.disconnect();
        }, VIEWPORT_DWELL),
      );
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

const styles = new Map<string, Promise<void>>();

function preloadStyles(head: ParentNode, base: string): Promise<void>[] {
  const active = new Set(
    Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'), (link) => link.href),
  );
  return Array.from(head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href],link[data-material-ssr-preload][href]')).flatMap((sheet) => {
    const url = new URL(sheet.getAttribute("href")!, base);
    if (
      url.origin !== location.origin ||
      active.has(url.href) ||
      sheet.disabled ||
      (sheet.media && !matchMedia(sheet.media).matches)
    )
      return [];
    const pending = styles.get(url.href);
    if (pending) return [pending];
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "style";
    link.href = url.href;
    if (sheet.crossOrigin !== null) link.crossOrigin = sheet.crossOrigin;
    if (sheet.integrity) link.integrity = sheet.integrity;
    const ready = new Promise<void>((resolve) => {
      const finish = () => {
        link.onload = link.onerror = null;
        clearTimeout(timeout);
        styles.delete(url.href);
        link.remove();
        resolve();
      };
      const timeout = window.setTimeout(finish, 15000);
      link.onload = link.onerror = finish;
      document.head.append(link);
    });
    styles.set(url.href, ready);
    return [ready];
  });
}

// Start CSS while large inline page payloads are still arriving. A template
// keeps scripts and images inert, including on speculative requests.
async function readDocument(response: Response): Promise<string> {
  if (!response.body) return response.text();
  if (typeof TextDecoderStream === "undefined") return response.text();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let html = "";
  let scanning = true;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return html;
    const offset = html.length;
    html += chunk.value;
    if (!scanning) continue;
    const end = html.indexOf("</head>", Math.max(0, offset - 7));
    if (end < 0 && html.length < 256 * 1024) continue;
    scanning = false;
    const template = document.createElement("template");
    template.innerHTML = html.slice(0, end < 0 ? 256 * 1024 : end);
    preloadStyles(template.content, response.url);
  }
}

function pendingPage(event: TransitionBeforePreparationEvent): () => void {
  const main = document.querySelector<HTMLElement>(".app-shell__body > main");
  if (!main || event.to.pathname === location.pathname || event.signal.aborted) return () => {};
  const placeholder = document.createElement("div");
  placeholder.className = "app-shell__main navigation-pending";
  placeholder.setAttribute("aria-hidden", "true");
  const link = event.sourceElement?.closest("a");
  const heading = document.createElement("span");
  heading.className = "navigation-pending-title";
  heading.textContent = (
    link?.getAttribute("aria-label") ||
    link?.querySelector("h2, h3, [data-i18n]")?.textContent ||
    link?.textContent?.trim() ||
    link?.querySelector("img")?.alt ||
    document.querySelector("[data-page-progress-control]")?.getAttribute("aria-label") ||
    ""
  ).trim();
  const list = document.createElement("div");
  list.className = "async-region__placeholder";
  for (let i = 0; i < 5; i++) {
    const row = document.createElement("div");
    row.className = "async-region__skeleton";
    row.append(document.createElement("span"), document.createElement("span"));
    list.append(row);
  }
  placeholder.append(list);
  const timer = window.setTimeout(() => {
    main.after(placeholder);
    main.parentElement?.querySelector("[data-top-app-bar]")?.append(heading);
  }, 120);
  const clear = () => {
    clearTimeout(timer);
    placeholder.remove();
    heading.remove();
    event.signal.removeEventListener("abort", clear);
    document.removeEventListener("astro:after-swap", clear);
    window.removeEventListener("pagehide", clear);
  };
  event.signal.addEventListener("abort", clear, { once: true });
  document.addEventListener("astro:after-swap", clear, { once: true });
  window.addEventListener("pagehide", clear, { once: true });
  return clear;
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
    const prepare = async () => {
      const key = cacheKey(preparation.to);
      const entry = pages.get(key);
      const age = entry ? Date.now() - entry.at : Infinity;
      let page = await (age < TTL ? entry!.page : load(preparation.to));
      if (page && age >= FRESH && age < TTL) {
        if (page.shared) void load(preparation.to, true);
        else page = await load(preparation.to, true);
      }
      if (preparation.signal.aborted) return;
      if (!page) {
        preparation.preventDefault();
        return;
      }
      if (page.redirected) {
        const redirected = new URL(page.redirected);
        if (redirected.origin !== preparation.to.origin) return fallback();
        redirected.hash = preparation.to.hash;
        preparation.to = redirected;
      }
      const next = new DOMParser().parseFromString(page.html, page.mediaType as DOMParserSupportedType);
      next.querySelectorAll("noscript").forEach((element) => element.remove());
      if (!next.querySelector('[name="astro-view-transitions-enabled"]')) return fallback();
      // The short-lived renderer has its own module graph. Crossing that
      // boundary must not register a second copy of the custom elements.
      const marker = 'meta[name="haneoka-priority"]';
      if (Boolean(next.querySelector(marker)) !== Boolean(document.querySelector(marker))) {
        preparation.preventDefault();
        return;
      }
      preparation.newDocument = next;
      // Start immutable public hydration data alongside styles. Leave grant
      // selection to the page when the reader can receive a private variant.
      if (next.documentElement.getAttribute(WEB_BUILD_ATTRIBUTE) === STATIC_BUILD_BASELINE)
        for (const seed of next.querySelectorAll<HTMLScriptElement>('script[type="application/json"][data-src]')) {
          const source = seed.dataset.src;
          if (source && /^\/entity-data\/v1\/[a-f0-9]{64}\.json$/u.test(source)) void externalPageText(source);
        }
      const pending = preloadStyles(next.head, preparation.to.href);
      if (pending.length)
        await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, 150))]);
    };
    preparation.loader = async () => {
      const clear = pendingPage(preparation);
      try {
        await prepare();
        if (preparation.defaultPrevented || preparation.signal.aborted) clear();
      } catch (error) {
        clear();
        throw error;
      }
    };
  });
}
