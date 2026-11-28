import "@lit-labs/ssr/lib/install-global-dom-shim.js";
import { RENDITION_SIZES, renditionSrcset } from "../lib/image-rendition";
import { render } from "@lit-labs/ssr";
import { collectResultSync } from "@lit-labs/ssr/lib/render-result.js";
import { parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";
import { HomeDashboard, type HomeSeed } from "../lit/home-dashboard";
import { localizedAssetUrl } from "../lit/ui/lazy-images";
import { createServerI18nContext } from "../i18n/server";
import { initializeI18nClient } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import type { ReleaseServer } from "../lib/release-server";
import { homePageData } from "./home-page-data";
import { withPrerenderView } from "../lib/content-prerender";
import { withDocumentUrl } from "../lib/document-url";
import { packHomeSeed } from "../lib/cross-server/home-seed";
import { staticContentMarkup, staticPreview, staticVisibilityTime } from "./static-visibility";

const snapshots = new Map<string, Promise<HomeSeed>>();

export async function renderHome(server: ReleaseServer, locale: Locale) {
  const key = `${server}:${locale}`;
  let pending = snapshots.get(key);
  if (!pending) {
    pending = homePageData(server, locale);
    snapshots.set(key, pending);
  }
  let seed: HomeSeed | undefined;
  try {
    seed = await pending;
  } catch (error) {
    console.warn(`Home snapshot unavailable for ${server}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const i18nSeed = createServerI18nContext(locale, "/").seed();
  initializeI18nClient({ seed: i18nSeed }).adoptSeed(i18nSeed);
  return withDocumentUrl(new URL(`/${server}/${locale}/`, "https://haneoka.org"), () => {
    const now = staticVisibilityTime();
    const dashboard = new HomeDashboard();
    dashboard.locale = locale;
    dashboard.server = server;
    if (seed) dashboard.prepareHome(seed, locale);
    const full = withPrerenderView(false, () => {
      if (seed) dashboard.prepareHome(seed, locale);
      return collectResultSync(render(dashboard.render()));
    }, now);
    const publicBody = withPrerenderView(true, () => {
      if (seed) dashboard.prepareHome(seed, locale);
      return collectResultSync(render(dashboard.render()));
    }, now).result;
    const preview = seed && staticPreview(seed, undefined, full.references);
    const fragment = parseFragment(staticContentMarkup(full, publicBody, preview && {
      ...preview,
      value: withPrerenderView(true, () => {
        const dashboard = new HomeDashboard();
        dashboard.locale = locale;
        dashboard.server = server;
        dashboard.prepareHome(preview.value, locale);
        return collectResultSync(render(dashboard.render()));
      }, now, true).result,
    }));
    const promote = (node: DefaultTreeAdapterMap["node"]) => {
      if ("tagName" in node && node.tagName === "img") {
        const source = node.attrs.find((attribute) => attribute.name === "data-src");
        if (source && !node.attrs.some((attribute) => attribute.name === "src")) {
          // The client's lazy loader asks for the locale-tagged variant first;
          // prerender the same URL so hydration reuses the request.
          node.attrs.push({ name: "src", value: localizedAssetUrl(source.value, locale) });
          if (!node.attrs.some((attribute) => attribute.name === "loading"))
            node.attrs.push({ name: "loading", value: "lazy" });
        }
        const src = node.attrs.find((attribute) => attribute.name === "src")?.value;
        const srcset = src && !node.attrs.some((attribute) => attribute.name === "srcset") ? renditionSrcset(src) : undefined;
        if (srcset) node.attrs.push({ name: "srcset", value: srcset }, { name: "sizes", value: RENDITION_SIZES });
        // SSR has a real source: deferred-media CSS must not wait for client load hooks.
        if (node.attrs.some((attribute) => attribute.name === "src" && attribute.value))
          node.attrs = node.attrs.filter((attribute) => !["data-src", "data-loading"].includes(attribute.name));
      }
      if ("childNodes" in node) for (const child of node.childNodes) promote(child);
    };
    promote(fragment);
    return {
      html: serialize(fragment),
      seed: seed ? JSON.stringify(packHomeSeed(seed)).replace(/</gu, "\\u003c") : "",
    };
  });
}
