import { staticTransform } from "./static-transform-cache";
import { hasMaterialStyles } from "./material-ssr-styles";
import { staticVisibilityTime } from "./static-visibility";
import { contentPublished, eventStoryStarts, withEventStart } from "../lib/content-publication";
import { renderCatalogueCollection, renderWorkspacePage, useStaticLocale, type StaticWorkspacePage } from "./render-workspace";
import { CatalogScreen } from "../lit/catalog-screen";
import type { EntityPayload, StoryPayload } from "../lib/entity-graph";
import type { Locale } from "../i18n/locales";
import type { CatalogCollectionPayload } from "./catalog-collection";
import { resourcePath, resourceKindForCollection } from "../lib/resource-route";
import { eventSongPayload } from "./event-song-release";
import { eventStoryPayload } from "./story-visibility";

export async function renderCatalog(config: string, payload: EntityPayload, locale: Locale): Promise<string> {
  return (await renderCatalogPage(config, payload, locale)).body;
}

export async function renderCatalogPage(
  config: string,
  payload: EntityPayload,
  locale: Locale,
  section?: string,
): Promise<StaticWorkspacePage> {
  payload = await eventStoryPayload(await eventSongPayload(payload));
  const route = resourcePath({
    server: payload.server,
    locale,
    kind: resourceKindForCollection(payload.resource)!,
    id: payload.id,
  });
  useStaticLocale(locale, route);
  const screen = new CatalogScreen();
  await screen.prepareEntity(payload, config);
  if (section) screen.characterSection = section;
  return renderWorkspacePage(screen, locale, route);
}

export function renderCatalogCollection(
  config: string,
  payload: CatalogCollectionPayload,
  locale: Locale,
): StaticWorkspacePage {
  useStaticLocale(locale, "/catalog");
  return renderCatalogueCollection(payload, payload.resource, locale, "/catalog", (data) => {
    const screen = new CatalogScreen();
    screen.prepareCollection(data, config);
    return screen;
  });
}

export async function renderStory(payload: StoryPayload, locale: Locale): Promise<string> {
  return (await renderStoryPage(payload, locale)).body;
}

export async function renderStoryPage(payload: StoryPayload, locale: Locale, player = false): Promise<StaticWorkspacePage> {
  const { StoryWorkspace } = await import("../lit/story-workspace");
  const route = resourcePath({ server: payload.server, locale, kind: "stories", id: payload.id, view: player ? "story" : undefined });
  useStaticLocale(locale, route);
  const render = () => {
    const workspace = new StoryWorkspace();
    workspace.prepareEntity(payload, locale);
    if (player) workspace.detailMode = "play";
    return renderWorkspacePage(workspace, locale, route);
  };
  if (player || !process.env.STATIC_TRANSFORM_CACHE) return render();
  const now = staticVisibilityTime();
  const starts = eventStoryStarts(payload);
  if (Object.values(payload.episodes).some(episode => !contentPublished(withEventStart(episode, starts), now)))
    return render();

  // Text and the player's accessible transcript share this rendering. Keep
  // the release pin in the live player and in the separately serialized seed.
  const input = JSON.stringify({ ...payload, releaseId: undefined });
  const cached = staticTransform(`story-text:${locale}`, input, () => {
    const page = render();
    return { page, at: now, release: payload.releaseId };
  }, entry => {
    if (entry.at > now) return false;
    const html = [entry.page.body, ...Object.values(entry.page.appBar)].join("");
    return !html.includes("data-content-view=") && !html.includes(entry.release) && hasMaterialStyles(html);
  });
  return cached.page;
}
