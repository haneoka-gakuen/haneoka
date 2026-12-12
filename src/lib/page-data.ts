// L3 — GEB
// Input: Static page seeds, display attributes and the initial authorized view.
// Output: One-pass owner initialization, cached data reads and in-place seed adoption.
// Pos: [Map](L2-2.md); shared transport for embedded and immutable external page data.
// Effects/Dependencies: Shares bounded external reads; keeps SSR links active while the visibility and data requests settle.
import { currentContentGroup, preparePublicStaticData, visibilityPolicyKey } from "./content-policy-browser";
import { showUnreleasedContent } from "./content-release";
import { spoilerContentEnabled } from "./spoiler-content";
import { decodePageData } from "./page-data-codec";
export { decodePageData, serializePageData } from "./page-data-codec";

const parsedPages = new WeakMap<Element, Map<string, { scope: string; value: unknown }>>();
const externalReads = new Map<string, Promise<string | undefined>>();
const externalOwners = new WeakSet<Element>();
const preparedOwners = new WeakSet<Element>();

async function loadExternalPage(source: string): Promise<string | undefined> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 12_000);
  try {
    for (const cache of ["force-cache", "reload"] as const) {
      try {
        const response = await fetch(source, { cache, signal: controller.signal });
        if (response.ok && !response.headers.get("content-type")?.includes("text/html")) {
          const text = await response.text();
          if (text) return text;
        } else {
          void response.body?.cancel();
          if (response.status === 403 || response.status === 429) return;
        }
      } catch {
        if (controller.signal.aborted || !navigator.onLine) return;
      }
    }
  } finally {
    clearTimeout(deadline);
  }
}

export function externalPageText(source: string): Promise<string | undefined> {
  let pending = externalReads.get(source);
  if (!pending) {
    pending = loadExternalPage(source).finally(() => externalReads.delete(source));
    externalReads.set(source, pending);
  }
  return pending;
}
type Owner = HTMLElement & { adoptPageData?: () => boolean | void | Promise<boolean | void> };
const OWNERS = "main#main-content [data-page-data]";
const SEED_ATTRIBUTES = ["data-page-data", "data-view-data", "data-collection-data"] as const;
const displayAttribute = (name: string): boolean => name.startsWith("data-content-") || name === "data-spoiler-content" || name === "data-web-build-id";

/** Public pages with a private payload let the full data replace the public seed before it is fetched. */
function privatePreparation(document: Document): Promise<unknown> {
  const content = document.head?.querySelector('meta[name="haneoka-public-static"]')?.getAttribute("content");
  try {
    if (!content) return Promise.resolve();
    const descriptor = JSON.parse(content) as { private?: unknown; functional?: unknown; preview?: unknown };
    if (descriptor.private !== true && descriptor.functional !== true && descriptor.preview !== true) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return preparePublicStaticData().catch(() => undefined);
}

export function waitForPageData(owner: HTMLElement, connect: () => void): boolean {
  const id = owner.getAttribute("data-page-data");
  const document = owner.ownerDocument;
  if (!id) return false;
  const source = document.getElementById(id)?.getAttribute("data-src");
  const privatePage = document.head?.querySelector('meta[name="haneoka-public-static"]');
  if (!source && (!privatePage || preparedOwners.has(owner))) return false;
  if (externalOwners.has(owner)) return true;
  externalOwners.add(owner);
  const previousBusy = owner.getAttribute("aria-busy");
  owner.setAttribute("aria-busy", "true");
  void privatePreparation(document).then(async () => {
    if (!owner.isConnected) return;
    const seed = document.getElementById(id);
    const source = seed?.getAttribute("data-src");
    if (seed && source) {
      const text = await externalPageText(source);
      // Full data installed while the public file loaded takes precedence.
      if (seed.getAttribute("data-src") === source) {
        if (text !== undefined) seed.textContent = text;
        seed.removeAttribute("data-src");
      }
    }
  }).finally(() => {
    externalOwners.delete(owner);
    if (previousBusy === null) owner.removeAttribute("aria-busy");
    else owner.setAttribute("aria-busy", previousBusy);
    if (!owner.isConnected) return;
    preparedOwners.add(owner);
    connect();
  });
  return true;
}

/** Replaces the root display attributes with those of the view the page data belongs to. */
export function applyDisplayAttributes(attributes: Iterable<readonly [string, string]>): void {
  const root = document.documentElement;
  for (const attribute of [...root.attributes]) if (displayAttribute(attribute.name)) root.removeAttribute(attribute.name);
  for (const [name, value] of attributes) if (displayAttribute(name)) root.setAttribute(name, value);
}
const attributesOf = (element: Element): [string, string][] =>
  [...element.attributes].map((attribute) => [attribute.name, attribute.value]);

/**
 * Writes the seeds of `next` into the current document when no owner has read
 * its page data yet, so owners hydrate once with it. False when one already has.
 */
export function installPageData(next: Document): boolean {
  const owners = [...document.querySelectorAll<Owner>(OWNERS)];
  if (!owners.length || owners.some((owner) => parsedPages.has(owner))) return false;
  const seeds: [HTMLElement, string, string | null][] = [];
  for (const owner of owners)
    for (const attribute of SEED_ATTRIBUTES) {
      const id = owner.getAttribute(attribute);
      if (!id) continue;
      const current = document.getElementById(id);
      const source = next.getElementById(id);
      if (!current || !source) return false;
      seeds.push([current, source.textContent ?? "", source.getAttribute("data-src")]);
    }
  applyDisplayAttributes(attributesOf(next.documentElement));
  for (const [seed, text, source] of seeds) {
    seed.textContent = text;
    if (source) seed.setAttribute("data-src", source);
    else seed.removeAttribute("data-src");
  }
  return true;
}

export async function adoptPageData(next: Document): Promise<boolean> {
  const body = document.body;
  const owners = [...document.querySelectorAll<Owner>(OWNERS)];
  if (!owners.length || owners.some((owner) => !owner.adoptPageData)) return false;
  const seeds = new Map<string, HTMLElement>();
  for (const owner of owners) {
    for (const attribute of SEED_ATTRIBUTES) {
      const id = owner.getAttribute(attribute);
      if (!id) continue;
      const seed = next.getElementById(id);
      if (!seed) return false;
      if (seed.getAttribute("data-src")) {
        const text = await externalPageText(seed.getAttribute("data-src")!);
        if (text === undefined) return false;
        seed.textContent = text;
        seed.removeAttribute("data-src");
      }
      seeds.set(id, seed);
    }
  }
  if (document.body !== body || owners.some((owner) => !owner.isConnected)) return false;
  applyDisplayAttributes(attributesOf(next.documentElement));
  for (const [id, seed] of seeds) {
    const copy = document.importNode(seed, true);
    const previous = document.getElementById(id);
    if (previous) previous.replaceWith(copy);
    else document.body.append(copy);
  }
  for (const owner of owners) parsedPages.delete(owner);
  const adopted = await Promise.all(owners.map((owner) => owner.adoptPageData!()));
  return adopted.every((result) => result !== false);
}

export function pageDataViewCurrent(owner: Element): boolean {
  const data = owner.ownerDocument?.documentElement?.dataset;
  if (!data) return false;
  const currentKey = `view-v1-${data.contentVisibilityVersion}-${currentContentGroup()}-${Number(spoilerContentEnabled())}-${Number(showUnreleasedContent())}`;
  return !data.contentResponseKey || data.contentResponseKey === currentKey;
}
export function readPageData<T>(owner: Element, attribute = "data-page-data"): T | undefined {
  if (!pageDataViewCurrent(owner)) return undefined;
  const scope = JSON.stringify([visibilityPolicyKey(), showUnreleasedContent()]);
  const cached = parsedPages.get(owner)?.get(attribute);
  if (cached?.scope === scope) return cached.value as T;
  const id = owner.getAttribute(attribute);
  const element = id ? owner.ownerDocument.getElementById(id) : null;
  if (!element?.textContent) return undefined;
  try {
    const data = decodePageData(JSON.parse(element.textContent)) as T;
    const pages = parsedPages.get(owner) || new Map<string, { scope: string; value: unknown }>();
    pages.set(attribute, { scope, value: data });
    parsedPages.set(owner, pages);
    if (owner.isConnected) element.remove();
    return data;
  } catch {
    return undefined;
  }
}
