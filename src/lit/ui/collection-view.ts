import { html, nothing } from "lit";
import { uiText } from "../shared/catalog";
import { segmented } from "./controls";
import { icon } from "./icon";
import { nextImageCandidate } from "./lazy-images";

import { linkOpener } from "./tile";
export type CollectionView = "grid" | "list" | "table";
export const collectionView = (value: string | null): CollectionView =>
  value === "list" || value === "table" ? value : "grid";
export const viewSwitch = (locale: string, value: CollectionView, onSelect: (view: CollectionView) => void) =>
  segmented({
    label: uiText(locale, "common.actions.view"),
    value,
    onSelect,
    iconOnly: true,
    appBarSwitch: "view",
    options: [
      { value: "grid", label: uiText(locale, "common.layout.grid"), icon: "grid_view" },
      { value: "list", label: uiText(locale, "common.layout.list"), icon: "table_rows" },
      { value: "table", label: uiText(locale, "common.layout.table"), icon: "view_list" },
    ],
  });
export interface CollectionListEntry {
  id: string;
  title: unknown;
  titleLanguage?: string;
  subtitle: unknown;
  threeLine?: boolean;
  image?: string;
  media?: unknown;
  trailing?: unknown;
  /** Independent control beside the entity link. */
  action?: unknown;
  /** A row that opens a page is a link to it. */
  href?: string;
  onOpen?(): void;
  static?: boolean;
}
export function collectionList(entries: readonly CollectionListEntry[]) {
  return html`
    <ul class="list collection-list">
      ${entries.map((entry) => {
        const layout = `list-item ${entry.threeLine ? "list-item--three-line" : "list-item--two-line"}`;
        const body = html`
          <span class="list-item__leading">
            ${
              entry.media ??
              (entry.image
                ? html`
                    <img data-src=${entry.image} alt="" decoding="async" @error=${nextImageCandidate} />
                  `
                : icon("image", 24))
            }
          </span>
          <span class="list-item__body">
            <strong class="list-item__headline" lang=${entry.titleLanguage || nothing}>${entry.title}</strong>
            <span class="list-item__supporting">${entry.subtitle || "—"}</span>
          </span>
          <span class="list-item__trailing">${entry.trailing ?? nothing}${entry.static ? nothing : icon("chevron_right", 20)}</span>
        `;
        return html`
          <li class=${entry.action && entry.action !== nothing ? "collection-list__with-action" : nothing}>
            ${
              entry.static
                ? html`<div class=${layout}>${body}</div>`
                : entry.href
                ? html`
                    <a
                      class=${`${layout} list-item--interactive`}
                      href=${entry.href}
                      data-open-item=${entry.id}
                      @click=${linkOpener(entry.onOpen)}
                    >
                      ${body}
                    </a>
                  `
                : html`
                    <button
                      class=${`${layout} list-item--interactive`}
                      type="button"
                      data-open-item=${entry.id}
                      @click=${entry.onOpen}
                    >
                      ${body}
                    </button>
                  `
            }
            ${entry.action ?? nothing}
          </li>
        `;
      })}
    </ul>
  `;
}
export function collectionTable(
  label: string,
  headers: readonly unknown[],
  rows: readonly (readonly unknown[])[],
  options: { numeric?: boolean } = {},
) {
  const numeric = options.numeric ? "is-numeric" : "";
  return html`
    <div class="table-scroll" role="region" aria-label=${label} tabindex="0" data-scroll-region>
      <table class=${options.numeric ? "data-table data-table--numeric" : "data-table"}>
        <thead>
          <tr>
            ${headers.map(
              (header, index) => html`
                <th scope="col" class=${index === 0 ? "is-sticky" : numeric}>${header}</th>
              `,
            )}
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (row) => html`
              <tr>
                ${row.map((cell, index) =>
                  index === 0
                    ? html`
                        <th scope="row" class="is-sticky">${cell}</th>
                      `
                    : html`
                        <td class=${numeric}>${cell}</td>
                      `,
                )}
              </tr>
            `,
          )}
        </tbody>
      </table>
    </div>
  `;
}
