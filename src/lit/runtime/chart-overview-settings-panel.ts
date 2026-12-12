// L3 — GEB
// Input: Flat chart appearance preferences and the available timeline markings.
// Output: Material settings sheet for notes, markers, layout and output quality.
// Pos: [Map](L2-2.md); official and community chart previews share this panel.
// Effects/Dependencies: Edits the view through the simulator's callbacks.
import { html } from "lit";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import "@material/web/slider/slider.js";
import "@material/web/switch/switch.js";
import { OUR_NOTES_NOTE_SKINS, OUR_NOTES_NOTE_SKIN_NAMES } from "@haneoka/cassiopeia-plugin-our-notes";
import { iconButton, segmented } from "../ui/controls";
import { modal } from "../ui/modal";
import { uiText } from "../shared/catalog";
import {
  DEFAULT_CHART_OVERVIEW, OVERVIEW_BEAT_DIVISIONS, OVERVIEW_IMAGE_SCALES,
  OVERVIEW_SKILL_WINDOWS, OVERVIEW_TIME_STEPS, type ChartOverviewSettings,
} from "./chart-overview-settings";

export type OverviewSettingsSection = "notes" | "markers" | "layout";

export function chartOverviewSettingsPanel(config: {
  locale: string;
  settings: ChartOverviewSettings;
  section: OverviewSettingsSection;
  hasFever: boolean;
  hasGekisou: boolean;
  skinReady: boolean;
  hasSkills: boolean;
  onSection: (section: OverviewSettingsSection) => void;
  onChange: (settings: ChartOverviewSettings) => void;
  close: () => void;
  confirm: () => void;
}) {
  const { locale, settings, section, onChange, close } = config;
  const t = (key: string) => uiText(locale, key);
  const name = (key: string) => t(`media.chartOverview.${key}`);
  const percent = new Intl.NumberFormat(locale, { style: "percent" });
  const seconds = new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "short" });
  const set = <Key extends keyof ChartOverviewSettings>(key: Key, value: ChartOverviewSettings[Key]) =>
    onChange({ ...settings, [key]: value });
  const off = name("off");
  const select = <Key extends keyof ChartOverviewSettings>(
    key: Key, label: string, choices: readonly ChartOverviewSettings[Key][],
    labelValue: (value: ChartOverviewSettings[Key]) => string, disabled = false,
  ) => html`
    <md-outlined-select class="chart-runtime__setting--select" menu-positioning="fixed" label=${label} .value=${String(settings[key])}
      ?disabled=${disabled} @change=${(event: Event) => {
        const selection = choices.find(value => String(value) === (event.currentTarget as HTMLSelectElement).value);
        if (selection !== undefined) set(key, selection);
      }}>
      ${choices.map(value => html`<md-select-option value=${String(value)}>
        <div slot="headline">${labelValue(value)}</div>
      </md-select-option>`)}
    </md-outlined-select>
  `;
  const slider = (key: "noteScale" | "longAlpha" | "verticalScale", label: string, min: number, max: number) => html`
    <label class="chart-runtime__setting chart-runtime__setting--slider">
      <span><span>${label}</span><output>${percent.format(settings[key])}</output></span>
      <md-slider class="md3-slider md3-slider--runtime" min=${min} max=${max} step="0.05" .value=${settings[key]}
        labeled .valueLabel=${percent.format(settings[key])} aria-label=${label}
        @input=${(event: Event) => set(key, Number((event.currentTarget as HTMLInputElement).value))}
      ></md-slider>
    </label>
  `;
  const toggle = (key: "mirror" | "simultaneous" | "colorAssist" | "combo" | "fever" | "bpm", label: string, disabled = false) => html`
    <label class="chart-runtime__setting chart-runtime__setting--toggle">
      <span>${label}</span>
      <md-switch aria-label=${label} .selected=${settings[key]} ?disabled=${disabled}
        @change=${(event: Event) => set(key, (event.currentTarget as HTMLElement & { selected: boolean }).selected)}
      ></md-switch>
    </label>
  `;

  const controls = section === "notes" ? html`
    ${select("noteSkin", t("media.chartPlayer.noteSkin"), OUR_NOTES_NOTE_SKINS,
      skin => OUR_NOTES_NOTE_SKIN_NAMES[skin][locale] ?? OUR_NOTES_NOTE_SKIN_NAMES[skin].en!, !config.skinReady)}
    ${slider("noteScale", name("noteSize"), 0.5, 1.5)}
    ${slider("longAlpha", t("media.chartPlayer.longOpacity"), 0.1, 1)}
    ${toggle("mirror", t("media.chartPlayer.mirror"))}
    ${toggle("simultaneous", t("media.chartPlayer.simultaneousLine"))}
    ${toggle("colorAssist", name("colorAssist"))}
  ` : section === "markers" ? html`
    ${toggle("combo", t("catalog.items.combo"))}
    ${toggle("fever", name(config.hasGekisou ? "gekisouRanges" : "fever"), !config.hasFever)}
    ${toggle("bpm", t("catalog.analysis.fields.bpm"))}
    ${select("timeStep", name("timeStep"), OVERVIEW_TIME_STEPS, value => value ? seconds.format(value) : off)}
    ${select("beatDivision", name("beatDivision"), OVERVIEW_BEAT_DIVISIONS, value => value ? `1/${value}` : off)}
    ${select("skillWindow", name("skillWindow"), OVERVIEW_SKILL_WINDOWS,
      value => value === "all" ? name("allActivations") : value ? seconds.format(value) : off, !config.hasSkills)}
  ` : html`
    ${slider("verticalScale", name("verticalScale"), 0.5, 2)}
    ${select("imageScale", name("imageScale"), OVERVIEW_IMAGE_SCALES, value => percent.format(value))}
  `;

  return html`
    <dialog class="dialog chart-overview-settings" aria-label=${name("title")} ${modal(close)}>
      <header class="chart-overview-settings__header">
        <h2>${name("title")}</h2>
        <span class="row">
          ${iconButton({ label: t("common.actions.reset"), icon: "restart_alt", onClick: () => onChange({ ...DEFAULT_CHART_OVERVIEW }) })}
          ${iconButton({ label: t("common.actions.close"), icon: "close", onClick: close })}
        </span>
      </header>
      <div class="chart-overview-settings__sections">
        ${segmented<OverviewSettingsSection>({
          label: name("title"), value: section, onSelect: config.onSection,
          options: [
            { value: "notes", label: t("media.chartPlayer.notes") },
            { value: "markers", label: name("markers") },
            { value: "layout", label: name("layout") },
          ],
        })}
      </div>
      <div class="chart-overview-settings__content">${controls}</div>
      <footer class="dialog__actions"><button class="button button--filled" type="button" @click=${config.confirm}>${t("common.actions.done")}</button></footer>
    </dialog>
  `;
}
