import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";
import { html, nothing, type TemplateResult } from "lit";

export interface HistorySelectOption {
  value: string;
  label: string;
  language?: string;
}

export function historySelect(
  label: string,
  value: string,
  options: readonly HistorySelectOption[],
  onChange: (value: string) => void,
  settings: { disabled?: boolean } = {},
): TemplateResult {
  return html`<md-outlined-select
    lang=${options.find(option => option.value === value)?.language || nothing}
    label=${label}
    .value=${value}
    ?disabled=${settings.disabled}
    @change=${(event: Event) =>
      onChange((event.currentTarget as MdOutlinedSelect).value)}
  >
    ${options.map(
      (option) => html`<md-select-option
        .value=${option.value}
        .selected=${option.value === value}
      >
        <div slot="headline" lang=${option.language || nothing}>${option.label}</div>
      </md-select-option>`,
    )}
  </md-outlined-select>`;
}
