// L3 — GEB
// Input: Song tile options, the selected id, band emblems and the owner's selection callback.
// Output: One scrolling row of jacket covers acting as tabs, with the selected song named beneath.
// Pos: [Map](L2-2.md); compact song choice shared by event rankings and challenge team building.
// Effects/Dependencies: Renders only; images load through the owner's lazy image loader.
import { html, nothing, type TemplateResult } from "lit";
import { rovingKeydown } from "./controls";
import { scrollableTabBar } from "./scrollable-tabs";
import { tileMedia, type TileOptions } from "./tile";

export interface CoverRailItem<T extends string | number> {
  id: T;
  options: TileOptions;
  /** Band emblem drawn over the cover's lower corner. */
  band?: string;
}

export function coverRail<T extends string | number>(options: {
  locale: string;
  label: string;
  items: readonly CoverRailItem<T>[];
  selected: T | null;
  onSelect: (id: T) => void;
  /** The id prefix and panel each cover controls. */
  idPrefix: string;
  controls?: string;
}): TemplateResult {
  const { items, selected } = options;
  const current = items.find((item) => item.id === selected);
  return html`
    <div class="cover-rail">
      ${scrollableTabBar(options.locale, html`<nav
        class="cover-rail__strip"
        role="tablist"
        aria-label=${options.label}
        @keydown=${rovingKeydown(items.map((item) => item.id), selected ?? items[0]?.id, options.onSelect)}
      >
        ${items.map((item) => html`<button
          class="cover-rail__item"
          type="button"
          role="tab"
          id=${`${options.idPrefix}-${item.id}`}
          aria-selected=${String(item.id === selected)}
          aria-controls=${options.controls ?? nothing}
          aria-label=${item.options.label}
          title=${item.options.label}
          tabindex=${item.id === (selected ?? items[0]?.id) ? 0 : -1}
          @click=${() => options.onSelect(item.id)}
        >
          ${tileMedia({ ...item.options, marks: (item.options.marks ?? []).filter((mark) => mark?.at === "start") })}
          ${item.band ? html`<img class="cover-rail__band" src=${item.band} alt="" loading="lazy" decoding="async" />` : nothing}
        </button>`)}
      </nav>`)}
      ${current ? html`<p class="cover-rail__caption">
        <strong lang=${current.options.titleLanguage ?? nothing}>${current.options.title}</strong>
        ${typeof current.options.subtitle === "string" && current.options.subtitle ? html`<span>${current.options.subtitle}</span>` : nothing}
      </p>` : nothing}
    </div>
  `;
}
