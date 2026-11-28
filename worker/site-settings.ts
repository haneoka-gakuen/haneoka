import { isPublicReleaseServer as isPublicResourceServer } from "../src/lib/temporary-public-routing";
export { isPublicReleaseServer as isPublicResourceServer } from "../src/lib/temporary-public-routing";
import { WEB_BUILD_ATTRIBUTE } from "../src/lib/web-build-id";
import {
  COMMUNITY_VISIBILITY_ATTRIBUTE,
  communityVisibilityCss,
  communityPagesEnabled,
} from "../src/lib/site-community";
import { providerEntityFromUrl } from "../src/lib/provider-entity-routing";
import { requestContentView, type RequestContentView } from "./content-view";
import { contentListing, contentVisible, filterContentData, type ContentReference } from "../src/lib/content-view";
import { decodePageData } from "../src/lib/page-data-codec";
import { unrestricted } from "./content-resources";
import { isCardVisibilityType, isModelVisibilityType, visibilityType } from "../src/lib/content-visibility-policy";
import { SPOILER_COOKIE } from "../src/lib/spoiler-cookie";
import { contentPublished } from "../src/lib/content-publication";
import { parseHtmlJson } from "../src/lib/html-json";
import { parseResourceRoute } from "../src/lib/resource-route";
import { isAssetBrowserDocument } from "../src/lib/asset-static-routing";
import { formatDocumentTitle } from "../src/lib/document-title";

export function requestedResourceServers(request: Request): string[] {
  const url = new URL(request.url);
  const matches = [
    /^\/(?:assets|runtime|objects|artifacts|game-client|static-views)\/([^/]+)/u.exec(url.pathname),
    /^\/api\/v1\/(?:servers|team-builder(?!\/image\.png$)|meta-reference)\/([^/]+)/u.exec(url.pathname),
    /^\/([^/]*(?:-test|-cbt)[^/]*)\/(?:.*)?$/u.exec(url.pathname),
    /^\/([^/]+)\/(?:ja|en|ko|zh-CN|zh-TW)(?:\/|$)/u.exec(url.pathname),
  ];
  const values = matches.flatMap((match) => (match?.[1] ? [match[1]] : []));
  if (!/^\/api\/v1\/(?:garupa|sekai|bestdori|community)(?:\/|$)/u.test(url.pathname))
    values.push(...url.searchParams.getAll("server"));
  return [
    ...new Set(
      values.map((value) => {
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      }),
    ),
  ];
}
export const restrictedResourceRequest = (request: Request): boolean =>
  requestedResourceServers(request).some((server) => !isPublicResourceServer(server));

export interface DocumentContentContext {
  epoch?: string;
  freshUntil?: number;
  publication?: Record<string, unknown>;
  publications?: Record<string, Record<string, unknown>>;
  unavailable?: boolean;
  authorizedView?: boolean;
}
export function anonymousDocument(request: Request, view: RequestContentView): boolean {
  const preferences = (request.headers.get("Cookie") || "").split(";");
  return view.group === "guest" && !view.override &&
    !preferences.some((cookie) => {
      const value = cookie.trim();
      return value === `${SPOILER_COOKIE}=0` || value === `${SPOILER_COOKIE}=1`;
    });
}

type ResourceIntroduction = { title: string; titleKey: string; description: string; descriptionKey: string; image: string };

export async function applySiteSettings(
  request: Request,
  response: Response,
  buildId: string,
  env: Env,
  context: DocumentContentContext = {},
): Promise<Response> {
  const visibilityEpoch = context.epoch ?? String(Math.floor(Date.now() / 60_000));
  const currentPublication = context.publication;
  if (!response.headers.get("Content-Type")?.toLowerCase().includes("text/html")) return response;
  const view = await requestContentView(request, env);
  const { settings: visibility, group } = view;
  const url = new URL(request.url);
  let resource = parseResourceRoute(url.pathname);
  let kind = resource && visibilityType(resource.kind);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, max-age=0, must-revalidate");
  headers.set("X-Haneoka-Content-View", view.key);
  if (context.freshUntil) headers.set("X-Haneoka-Content-Until", String(context.freshUntil));
  const vary = new Set(
    (headers.get("Vary") || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  vary.add("Cookie");
  vary.add("Authorization");
  vary.add("Accept-Encoding");
  headers.set("Vary", [...vary].join(", "));
  headers.delete("Content-Length");
  const assetEtag = headers.get("ETag");
  const community = communityPagesEnabled(url.hostname, env.COMMUNITY_HIDDEN_HOSTS);
  const provider = providerEntityFromUrl(url);
  const providerId = provider && (provider.resource !== "songs" || provider.view) ? provider.id : undefined;
  const spoilers = view.override || view.spoilers;
  const sourceBrowser = isAssetBrowserDocument(new URL(request.url));
  const completeView = sourceBrowser || unrestricted(view);
  headers.delete("X-Haneoka-Offline-Document");
  const guestUnpublished = Object.entries(view.policy.types).some(
    ([kind, rule]) => !["live2d", "spine"].includes(kind) && rule.groups.includes("guest") &&
      (rule.mode === "visible" || rule.show.length > 0),
  );
  if (group === "guest" && !spoilers && !completeView && !guestUnpublished)
    headers.set("X-Haneoka-Offline-Document", "public");
  let usePublicView = false;
  let detailPublication: Record<string, unknown> = currentPublication ?? {};
  let placeholder = "",
    unavailableTitle = "";
  let siteTitle = "",
    introduction: ResourceIntroduction | undefined;
  let blockedJson = false;
  let jsonText = "";
  let jsonId = "";
  const unpublished = () => Boolean(resource?.id && kind && !isModelVisibilityType(kind) && !contentPublished(detailPublication, view.now));
  const publicDiscovery = !context.authorizedView && anonymousDocument(request, view);
  const hideIdentity = () =>
    Boolean(
      context.unavailable || (publicDiscovery && unpublished()) ||
      (resource?.id && kind && !contentVisible(view, kind, detailPublication, resource.id)),
    );
  const generalTitle = () => introduction?.title || unavailableTitle;
  const generalDocumentTitle = () => formatDocumentTitle(generalTitle(), siteTitle || "BanG Dream! Our Notes Database");
  const etag = assetEtag?.replace(
    /"$/u,
    `${providerId ? `:entity-${encodeURIComponent(providerId)}` : ""}:web-${buildId}:canonical-self-v5-${url.host}:${view.key}:public-${Number(publicDiscovery)}:content-${visibilityEpoch}:community-${community ? 1 : 0}"`,
  );
  if (etag) {
    headers.set("ETag", etag);
    if (request.headers.get("If-None-Match") === etag) {
      await response.body?.cancel();
      return new Response(null, { status: 304, headers });
    }
  }
  const output = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  if (request.method === "HEAD") {
    await output.body?.cancel();
    return new Response(null, { status: output.status, headers });
  }
  return new HTMLRewriter()
    .on("style[data-community-visibility]", { element(element) { element.remove(); } })
    .on('meta[name="haneoka-content-route"]', {
      element(element) {
        if (!resource?.id) {
          resource = parseResourceRoute(element.getAttribute("content") || "");
          kind = resource && visibilityType(resource.kind);
        }
        element.remove();
      },
    })
    .on('meta[name="haneoka-content-placeholder"]', {
      element(element) {
        placeholder = parseHtmlJson<string>(element.getAttribute("content") || '""');
        unavailableTitle = parseHtmlJson<string>(element.getAttribute("data-title") || '""');
        siteTitle = element.getAttribute("data-site-title") || "";
        const generic = element.getAttribute("data-introduction");
        if (generic) introduction = parseHtmlJson<ResourceIntroduction>(generic);
        element.remove();
      },
    })
    .on("main#main-content", {
      element(element) {
        if (hideIdentity()) {
          element.setAttribute("data-content-unavailable", "");
          if (placeholder) element.setInnerContent(placeholder, { html: true });
        }
      },
    })
    .on("[data-content-view]", {
      element(element) {
        const variant = element.getAttribute("data-content-view");
        const full = variant === "full";
        if (full) {
          const refs = parseHtmlJson<ContentReference[]>(element.getAttribute("data-content-references") || "[]");
          if (
            refs.some(
              (ref) => {
                const publication = { ...ref.publication, ...context.publications?.[`${ref.kind}:${ref.id}`] };
                if (ref.publication.rarity !== undefined) publication.rarity = ref.publication.rarity;
                return contentListing(view, ref.kind, publication, ref.id) !== "full" ||
                  (isCardVisibilityType(ref.kind) &&
                    contentListing(view, ref.kind, ref.publication, ref.id) !== "full");
              },
            )
          )
            usePublicView = true;
        }
        const preview = usePublicView && view.spoilers && !view.override &&
          element.getAttribute("data-content-preview-version") === String(visibility.version) &&
          view.now < Number(element.getAttribute("data-content-preview-until") ?? Infinity);
        const show = full ? !usePublicView : variant === "preview" ? preview : usePublicView && !preview;
        if (!show) element.remove();
        else element.removeAndKeepContent();
      },
    })
    .on('script[type="application/json"]:not(#haneoka-i18n-seed)', {
      element(element) {
        jsonText = "";
        jsonId = element.getAttribute("id") || "";
        blockedJson = hideIdentity() && jsonId !== "haneoka-birthdays";
        if (blockedJson) element.remove();
      },
      text(chunk) {
        if (blockedJson) {
          chunk.remove();
          return;
        }
        if (completeView || jsonId === "team-builder-page") return;
        jsonText += chunk.text;
        if (!chunk.lastInTextNode) {
          chunk.remove();
          return;
        }
        const input = decodePageData(JSON.parse(jsonText));
        const filtered = filterContentData(input, view, resource?.kind, true, context.publications);
        if (filtered.changed) usePublicView = true;
        chunk.replace(filtered.changed
          ? JSON.stringify(filtered.value).replace(/</gu, "\\u003c").replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029")
          : jsonText, { html: true });
        jsonText = "";
      },
    })
    .on('script[type="application/ld+json"], meta[name="keywords"], meta[data-pagefind-meta]', {
      element(element) { if (hideIdentity()) element.remove(); },
    })
    .on('meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]', {
      element(element) {
        if (!hideIdentity()) return;
        if (!introduction) { element.remove(); return; }
        const field = element.getAttribute("property") ?? element.getAttribute("name");
        switch (field) {
          case "description":
          case "og:description":
          case "twitter:description":
            element.setAttribute("content", introduction.description);
            element.setAttribute("data-interface-description-key", introduction.descriptionKey);
            break;
          case "og:title":
          case "twitter:title":
            element.setAttribute("content", generalDocumentTitle());
            break;
          case "og:image":
          case "twitter:image":
            element.setAttribute("content", new URL(introduction.image, url).href);
            break;
          case "og:image:alt":
            element.setAttribute("content", introduction.title);
            element.setAttribute("data-interface-title-key", introduction.titleKey);
            break;
          case "og:url":
            element.setAttribute("content", url.origin + url.pathname);
            break;
          case "og:type":
          case "og:site_name":
          case "twitter:card":
            break;
          default:
            element.remove();
        }
      },
    })
    .on('link[rel="canonical"]', {
      element(element) {
        if (hideIdentity() && introduction) element.setAttribute("href", url.origin + url.pathname);
      },
    })
    .on("html", {
      element(element) {
        element.setAttribute(WEB_BUILD_ATTRIBUTE, buildId);
        element.setAttribute(COMMUNITY_VISIBILITY_ATTRIBUTE, community ? "1" : "0");
        element.removeAttribute("data-show-test-server-content");
        for (const attribute of [
          "data-content-access",
          "data-content-sources",
          "data-content-source-families",
          "data-site-settings-version",
        ])
          element.removeAttribute(attribute);
        element.setAttribute("data-spoiler-content", spoilers ? "1" : "0");
        element.setAttribute("data-content-visibility-policy", JSON.stringify(visibility.policy));
        element.setAttribute("data-content-visibility-version", String(visibility.version));
        element.setAttribute("data-content-visibility-at", String(Date.now()));
        element.setAttribute("data-content-group", group);
        element.setAttribute("data-content-response-key", view.key);
      },
    })
    .on("img[src], audio[src], video[src], source[src], video[poster], a[href], link[href]", {
      element(element) {
        const attribute = element.tagName === "a" || element.tagName === "link" ? "href" : element.hasAttribute("poster") ? "poster" : "src";
        const source = element.getAttribute(attribute);
        if (!source) return;
        const target = new URL(source, request.url);
        if (target.origin !== new URL(request.url).origin) return;
        const kind = /^\/api\/v1\/([^/]+)/u.exec(target.pathname)?.[1];
        if (
          !/^\/(?:assets|runtime|objects|downloads\/stories|api\/v1\/(?:servers|team-builder|meta-reference))(?:\/|$)/u.test(
            target.pathname,
          ) &&
          !(kind && visibilityType(kind))
        )
          return;
        target.searchParams.set("__content", "1");
        if (view.override && !target.searchParams.has("spoiler"))
          target.searchParams.set("spoiler", new URL(request.url).searchParams.get("spoiler")!);
        if (/^\/(?:assets|runtime|objects)\//u.test(target.pathname)) {
          if (hideIdentity() && element.tagName === "link") { element.remove(); return; }
          target.searchParams.set("asset", "1");
          for (const key of ["cv", "spoiler", "__content"]) target.searchParams.delete(key);
        }
        element.setAttribute(attribute, target.pathname + target.search + target.hash);
      },
    })
    .on("head", {
      element(element) {
        element.append(
          `<style data-community-visibility>${communityVisibilityCss(new URL(request.url).origin)}</style>`,
          { html: true },
        );
      },
    })
    .on('meta[name="haneoka-content-publication"]', {
      element(element) {
        const value = element.getAttribute("content");
        if (value && !currentPublication) {
          detailPublication = parseHtmlJson(value);
        }
        if (hideIdentity()) element.remove();
      },
    })
    .on("[data-entity-navigation]", {
      element(element) {
        const label = element.getAttribute("aria-label");
        if (label) element.setAttribute("aria-label", label.split(":")[0]!);
      },
    })
    .on("h1", {
      element(element) {
        if (!hideIdentity()) return;
        element.setInnerContent(generalTitle());
        element.removeAttribute("lang");
        if (introduction) {
          element.setAttribute("data-i18n", introduction.titleKey);
          element.setAttribute("data-i18n-fallback", introduction.title);
        }
      },
    })
    .on("[data-app-bar-static]", {
      element(element) {
        if (hideIdentity() || usePublicView) element.remove();
      },
    })
    .on("title", {
      element(element) {
        if (!hideIdentity()) return;
        element.setInnerContent(generalDocumentTitle());
        element.setAttribute("data-interface-title-original", generalDocumentTitle());
        element.setAttribute("data-interface-title-key", introduction?.titleKey || "common.states.unpublished");
      },
    })
    .on("story-workspace[data-provider-entity-shell]", {
      element(element) {
        if (providerId) element.setAttribute("entity-id", providerId);
      },
    })
    .transform(output);
}
