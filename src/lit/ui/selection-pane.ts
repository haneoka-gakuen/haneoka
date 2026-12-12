import { html, nothing } from "lit";
import "../../styles/components/selection-pane.css";
import { live } from "lit/directives/live.js";
import "@material/web/checkbox/checkbox.js";
import "@material/web/textfield/outlined-text-field.js";
import { tile, tileMedia, type TileOptions } from "./tile";
import { rovingKeydown } from "./controls";
import { chooserHeader, chooserFilters } from "./chooser-filters";
import { backdropPress, isBackdropClick, modal } from "./modal";

type SelectionPaneTab = {
  selected: boolean;
  role: "tab";
  controls: string;
  tabIndex: number;
};

/** Native chooser dialog, matching the stamp selector above the app shell. */
export function selectionPane(options: {
  id: string;
  managed?: boolean;
  title: string;
  closeLabel: string;
  close: () => void;
  searchLabel: string;
  filterLabel: string;
  filtersOpen: boolean;
  toggleFilters: () => void;
  query: string;
  search: (value: string) => void;
  filters: unknown;
  quickFilters?: unknown;
  layout?: "grid" | "list";
  filterCount?: number;
  status?: unknown;
  /** Stamp-style chip groups; existing other callers may still supply fields. */
  filterLayout?: "facets" | "fields";
  kind: "member" | "support" | "song" | "system" | "model" | "story";
  collectionClass?: string;
  groups?: readonly { title: string; values: ReadonlySet<string> }[];
  renderGroup?: (title: string, count: number, content: unknown) => unknown;
  renderItem?: (item: TileOptions & { value: string; disabled?: boolean }, index: number, tab: SelectionPaneTab) => unknown;
  items: ReadonlyArray<TileOptions & { value: string; disabled?: boolean; mediaAction?: unknown }>;
  /** Keeps unavailable choices visible with the native disabled state. */
  disabled?: boolean;
  selected: string;
  /** Multi-select uses native checkboxes; ordinary choosers retain tab navigation. */
  selectedValues?: ReadonlySet<string>;
  select: (value: string) => void;
  countLabel: string;
  countActions?: unknown;
  emptyLabel: string;
  /** Optional source paging for other tools. Team pickers pass the full domain. */
  moreLabel?: string;
  more?: () => void;
  preview: unknown;
}) {
  const previewId = `${options.id}-preview`;
  const orderedItems =
    options.groups && options.renderGroup
      ? options.groups.flatMap((group) => options.items.filter((item) => group.values.has(item.value)))
      : options.items;
  const indexes = new Map(orderedItems.map((item, index) => [item, index]));
  const selectedVisible = orderedItems.some((item) => item.value === options.selected);
  const collection = (items: typeof options.items, grouped = false) => html`
    <div
      class=${options.collectionClass ?? `collection collection--${options.kind}`}
      role=${grouped ? nothing : options.selectedValues ? "group" : "tablist"}
      aria-label=${options.title}
      @keydown=${
            grouped || options.selectedValues
              ? nothing
              : rovingKeydown(
                  options.items.map((item) => item.value),
                  options.selected,
                  options.select,
                )
          }
    >
      ${items.map((item) => {
            const index = indexes.get(item)!;
            const selected = item.value === options.selected;
            const tab: SelectionPaneTab = {
              selected,
              role: "tab",
              controls: previewId,
              tabIndex: selected || (!selectedVisible && index === 0) ? 0 : -1,
            };
            const choice = options.selectedValues
              ? html`
                  <label
                    class=${`tile tile--${item.kind ?? options.kind} selection-pane__choice${options.selectedValues.has(item.value) ? " is-selected" : ""}`}
                    style=${item.style || nothing}
                  >
                    <span class="selection-pane__choice-media">
                      ${tileMedia(item)}
                      <md-checkbox
                        class="selection-pane__choice-checkbox"
                        touch-target="wrapper"
                        ?disabled=${options.disabled || item.disabled}
                        .checked=${live(options.selectedValues.has(item.value))}
                        aria-label=${item.label}
                        @change=${() => {
                          if (!options.disabled && !item.disabled) options.select(item.value);
                        }}
                      ></md-checkbox>
                    </span>
                    <span class="tile__identity">
                      <strong class="tile__title" lang=${item.titleLanguage || nothing}>${item.title}</strong>
                      ${
                        item.subtitle === undefined || item.subtitle === null
                          ? nothing
                          : html`
                              <small class="tile__subtitle">
                                ${item.adornment ?? nothing}
                                <span>${item.subtitle}</span>
                              </small>
                            `
                      }
                    </span>
                  </label>
                `
              : options.renderItem
                ? options.renderItem(item, index, tab)
                : tile({
                    ...item,
                    ...tab,
                    onOpen: () => options.select(item.value),
                  });
            return item.mediaAction ? html`
              <div class="selection-pane__choice-with-action">
                ${choice}
                <div class="selection-pane__media-action" style=${`aspect-ratio: ${item.aspectRatio ?? 1}`}>
                  ${item.mediaAction}
                </div>
              </div>
            ` : choice;
          })}
    </div>
  `;
  return html`
    <dialog
      ?data-managed-modal=${options.managed}
      ${options.managed ? modal(options.close) : nothing}
      class=${`selection-pane${options.layout === "list" ? " selection-pane--list" : ""}${options.filtersOpen ? " is-filtering" : ""}`}
      aria-label=${options.title}
      @cancel=${options.managed ? nothing : (event: Event) => {
        event.preventDefault();
        options.close();
      }}
      @pointerdown=${options.managed ? nothing : backdropPress}
      @click=${options.managed ? nothing : (event: MouseEvent) => {
        if (isBackdropClick(event)) options.close();
      }}
    >
      ${chooserHeader({
        title: options.title,
        filterLabel: options.filterLabel,
        filtersOpen: options.filtersOpen,
        toggleFilters: options.toggleFilters,
        closeLabel: options.closeLabel,
        close: options.close,
        actions: options.filterCount
          ? html`
              <span class="badge">${options.filterCount}</span>
            `
          : nothing,
      })}
      ${chooserFilters(
        options.filtersOpen,
        options.filterLayout === "facets"
          ? options.filters
          : html`
              <div class="chooser-facet">
                <div class="team-builder__fields" aria-label=${options.filterLabel}>${options.filters}</div>
              </div>
            `,
      )}
      <div class="selection-pane__body">
        <md-outlined-text-field
          type="search"
          label=${options.searchLabel}
          .value=${live(options.query)}
          @input=${(event: Event) => options.search((event.currentTarget as HTMLInputElement).value)}
        ></md-outlined-text-field>
        ${options.quickFilters ?? nothing}
        ${options.countActions ? html`<div class="row row--wrap selection-pane__results-heading">
          <p role="status" class="team-builder__hint">${options.countLabel}</p>
          ${options.countActions}
        </div>` : html`<p role="status" class="team-builder__hint">${options.countLabel}</p>`}
        ${options.status ?? nothing}
        ${
          options.groups && options.renderGroup
            ? html`
                <div
                  role="tablist"
                  aria-label=${options.title}
                  @keydown=${rovingKeydown(
                    orderedItems.map((item) => item.value),
                    options.selected,
                    options.select,
                  )}
                >
                  ${options.groups.map((group) => {
            const items = options.items.filter((item) => group.values.has(item.value));
            return options.renderGroup!(group.title, items.length, collection(items, true));
          })}
                </div>
              `
            : collection(options.items)
        }
        ${
          !options.items.length
            ? html`
                <p>${options.emptyLabel}</p>
              `
            : nothing
        }
        ${
          options.more
            ? html`
                <button class="button button--text" @click=${options.more}>${options.moreLabel ?? "More"}</button>
              `
            : nothing
        }
      </div>
      <footer class="selection-pane__footer">
        <div id=${previewId} role=${options.selectedValues ? "group" : "tabpanel"} class="team-builder__picker-preview">
          ${options.preview}
        </div>
      </footer>
    </dialog>
  `;
}
