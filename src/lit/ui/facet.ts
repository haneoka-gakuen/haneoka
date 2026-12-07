import { normalizeSearchText } from "../../lib/search-text";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { uiText } from "../shared/catalog";
import { hydrateWorkspace } from "../shared/hydrate-workspace";
import { orderFacetOptions } from "../../lib/facet-order";
import { rarityIcon } from "../shared/rarity-icon";
import { focusedValue } from "./focused-value";
import "@material/web/checkbox/checkbox.js";
import "@material/web/textfield/outlined-text-field.js";

import { separator } from "../../lib/natural-text";
export interface FacetOption {
  id?: string | number;
  value: string;
  label: string;
  language?: string;
  image?: string;
  referrerPolicy?: ReferrerPolicy;
  imageOnly?: boolean;
  count?: number;
}
export class FilterFacet extends LitElement {
  static properties = {
    label: {},
    locale: {},
    options: { attribute: false },
    selected: { attribute: false },
    onToggle: { attribute: false },
    query: { state: true },
    limit: { state: true },
  };
  declare label: string;
  declare locale: string;
  declare options: readonly FacetOption[];
  declare selected: readonly string[];
  declare onToggle: (value: string) => void;
  declare query: string;
  declare limit: number;
  constructor() {
    super();
    this.label = "";
    this.locale = "en";
    this.options = [];
    this.selected = [];
    this.onToggle = () => {};
    this.query = "";
    this.limit = 40;
  }
  createRenderRoot() {
    return this;
  }
  protected override update(changed: PropertyValues): void {
    if (this.hasAttribute("data-prerendered")) {
      hydrateWorkspace(this.render(), this, this.renderOptions);
      this.removeAttribute("data-prerendered");
    }
    super.update(changed);
  }
  render() {
    const query = normalizeSearchText(this.query, this.locale);
    const options = this.options.filter((option) =>
      normalizeSearchText(option.label, this.locale).includes(query),
    );
    return html`
      <details class="filter-facet" ?open=${this.selected.length > 0 || this.options.length <= 8}>
        <summary>
          <span>${this.label}</span>
          <span class="filter-facet__summary">${this.selected.length || this.options.length}</span>
        </summary>
        ${
          this.options.length > 8
            ? html`
                <md-outlined-text-field
                  class="filter-facet__search is-search"
                  type="search"
                  .value=${focusedValue(this.query)}
                  aria-label=${`${uiText(this.locale, "common.actions.search")}${separator()}${this.label}`}
                  label=${uiText(this.locale, "common.actions.search")}
                  @input=${(event: Event) => {
                    this.query = (event.currentTarget as HTMLInputElement).value;
                    this.limit = 40;
                  }}
                ></md-outlined-text-field>
              `
            : nothing
        }
        <div class="filter-facet__options">
          ${options.slice(0, this.limit).map(
            (option) => html`
              <label
                class=${`filter-facet__option${option.imageOnly ? " filter-facet__option--icon" : ""}`}
                title=${option.imageOnly ? option.label : nothing}
              >
                <md-checkbox
                  .checked=${this.selected.includes(option.value)}
                  ?disabled=${option.count === 0 && !this.selected.includes(option.value)}
                  aria-label=${option.label}
                  @change=${() => this.onToggle(option.value)}
                ></md-checkbox>
                ${
                  option.imageOnly
                    ? rarityIcon(option.image || "", option.label)
                    : option.image
                      ? html`
                          <img
                            src=${option.image}
                            referrerpolicy=${option.referrerPolicy || nothing}
                            alt=""
                            loading="lazy"
                            @error=${(event: Event) => {
                            (event.target as HTMLImageElement).hidden = true;
                          }}
                          />
                        `
                      : nothing
                }
                ${
                  option.imageOnly
                    ? nothing
                    : html`
                        <span lang=${option.language || nothing}>${option.label}</span>
                      `
                }
                ${
                  option.count === undefined
                    ? nothing
                    : html`
                        <small>${option.count.toLocaleString(this.locale)}</small>
                      `
                }
              </label>
            `,
          )}
        </div>
        ${
          options.length > this.limit
            ? html`
                <button
                  class="button button--text"
                  type="button"
                  @click=${() => {
                    this.limit += 80;
                  }}
                >
                  ${uiText(this.locale, "common.actions.loadMore")}
                </button>
              `
            : nothing
        }
      </details>
    `;
  }
}
if (!customElements.get("filter-facet")) customElements.define("filter-facet", FilterFacet);
export const facet = (
  label: string,
  locale: string,
  options: readonly FacetOption[],
  selected: readonly string[],
  onToggle: (value: string) => void,
) => html`
  <filter-facet
    .label=${label}
    .locale=${locale}
    .options=${orderFacetOptions(options)}
    .selected=${selected}
    .onToggle=${onToggle}
  ></filter-facet>
`;
