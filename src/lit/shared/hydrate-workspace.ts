// L3 — GEB
// Input: SSR 模板、DOM 容器与 Lit RenderOptions。
// Output: 在指定容器中完成的 Lit 水合；状态与预渲染不符时清空容器交给客户端渲染。
// Pos: [Map](../L2-2.md)；嵌套 light DOM 工作区的 SSR 标记边界。
// Effects/Dependencies: 暂存并改写嵌套标记，调用 hydrate 后在 finally 恢复；依赖 DOM。
import { hydrate } from "@lit-labs/ssr-client";
import type { RenderOptions } from "lit";
import { usesCustomDateDisplay } from "../../lib/date-format";
import { defaultJapaneseSongTitles, japaneseSongTitles } from "../../lib/song-display";

/** Each light DOM workspace owns its own SSR parts, like a shadow root owns its parts. */
export function hydrateWorkspace(value: unknown, container: Element, options: RenderOptions,
  display: { dates?: boolean; songs?: string } = {},
): void {
  // Lit adopts the client value as committed even when the server rendered different text.
  if ((display.dates && usesCustomDateDisplay()) ||
      (display.songs && japaneseSongTitles(display.songs) !== defaultJapaneseSongTitles(display.songs))) {
    container.replaceChildren();
    return;
  }
  const markers = new Map<Comment, string>();
  for (const child of container.querySelectorAll("[data-prerendered]")) {
    if (child.parentElement?.closest("[data-prerendered]") !== container) continue;
    const walker = container.ownerDocument.createTreeWalker(child, NodeFilter.SHOW_COMMENT);
    let marker: Comment | null;
    while ((marker = walker.nextNode() as Comment | null)) {
      if (markers.has(marker) || !/^(?:lit-part|\/lit-part|lit-node)(?: |$)/u.test(marker.data)) continue;
      markers.set(marker, marker.data);
      marker.data = `workspace-owned:${marker.data}`;
    }
  }
  try {
    hydrate(value, container, options);
  } catch {
    // The reader's state (drafts, release visibility, choices) differs from the
    // build-time page: drop the prerendered markup and let the render start fresh.
    markers.clear();
    container.replaceChildren();
  } finally {
    for (const [marker, data] of markers) marker.data = data;
  }
}
