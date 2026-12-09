// L3 — GEB
// Input: Card scope, growth policy and the owning workspace's update callbacks.
// Output: Shared card/account presets, unfilled-growth, recorded-growth requirement and assumed-upgrade controls.
// Pos: [Map](../L2-2.md); identical card input controls for search, manual teams and parking.
// Effects/Dependencies: Changes only through supplied callbacks; reuses the shared Material controls.
import { html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import type { TeamBuilder } from "../team-builder";
import type { UnknownPolicy } from "../../lib/team-builder/engine/box";
import { ASSUMED_MEMBER_COLUMN_TERMS } from "../../lib/team-builder/assumed-growth";
import { segmented } from "../ui/controls";
import { choiceField } from "./catalog";
import type { BuildSettings } from "./types";

const growthOptions = (host: TeamBuilder) => [
  { value: "max" as const, label: host.t("unknownMax", "Count as max") },
  { value: "min" as const, label: host.t("unknownMin", "Count as minimum") },
];

type CardScopeSettings = Pick<BuildSettings, "scope" | "maxAccountBonuses">;
export function cardScopeLabel(host: TeamBuilder, settings: CardScopeSettings): string {
  return settings.scope === "box" ? host.t("scopeBox", "My cards")
    : settings.maxAccountBonuses ? host.t("scopeAllMax", "Max cards and account")
    : host.t("scopeAll", "All cards, full growth");
}

export function cardScopeControl(
  host: TeamBuilder,
  settings: BuildSettings,
  change: (value: Partial<BuildSettings>) => void,
  mode: "search" | "manual" = "search",
) {
  const manual = mode === "manual";
  const control = {
    label: host.t("scope", "Cards"),
    value: settings.scope === "box" ? "box" : settings.maxAccountBonuses ? "max-account"
      : manual && !settings.manualFullGrowth ? "recorded" : "all-max",
    options: [
      { value: "box", label: host.t("scopeBox", "My cards") },
      ...(manual ? [{ value: "recorded", label: host.t("manualAllCards", "All cards; unowned at max growth") }] : []),
      { value: "all-max", label: host.t("scopeAll", "All cards, full growth") },
      { value: "max-account", label: host.t("scopeAllMax", "Max cards and account") },
    ],
    onSelect: (value: string) => change({
      scope: value === "box" ? "box" : "theoretical",
      maxAccountBonuses: value === "max-account",
      ...(manual ? { manualFullGrowth: value === "all-max" } : {}),
    }),
  };
  return manual || !host.classicLayout ? choiceField({ type: "select", ...control }) : segmented(control);
}

export function unknownGrowthControl(host: TeamBuilder, value: UnknownPolicy, change: (value: UnknownPolicy) => void) {
  return html`<div class="tb-field"><span class="tb-field__label">${host.t("unknownPolicy", "Growth not entered")}</span>
    ${segmented({ label: host.t("unknownPolicy", "Growth not entered"), value, options: growthOptions(host), onSelect: change })}
  </div>`;
}

export function recordedGrowthControl(host: TeamBuilder, value: UnknownPolicy | "required", change: (value: UnknownPolicy | "required") => void, disabled = false) {
  return choiceField({
    type: "select", label: host.t("unknownPolicy", "Growth not entered"), value,
    options: [{ value: "required" as const, label: host.t("farm.requireGrowth", "Complete before calculating") }, ...growthOptions(host).reverse()]
      .map(option => ({ ...option, disabled })), onSelect: change,
  });
}

const ASSUMED_RARITIES = [[4, "SSR"], [20, "BD"], [3, "SR"], [2, "R"]] as const;
const ASSUMED_SNAP_RARITIES = [[4, "SSR"], [10, "EX"], [3, "SR"], [2, "R"]] as const;

/** Owned cards at their level cap, and per rarity at chosen Awakening and skill levels; unset fields keep their value. */
export function assumedGrowthControls(host: TeamBuilder, settings: BuildSettings, change: (value: Partial<BuildSettings>) => void) {
  const terms = (key: string, fallback: string) => host.t(`editorPreview.terms.${key}`, fallback);
  const fallbacks = { awakening: "Awaken", liveSkill: "LIVE Skill", gekisouSkill: "GEKISO Skill" } as const;
  const columns = ASSUMED_MEMBER_COLUMN_TERMS.map((key) => terms(key, fallbacks[key]));
  const target = (rarity: number, index: number, value: number | null) => {
    const next = [...(settings.assumeTargets[rarity] ?? [null, null, null])] as [number | null, number | null, number | null];
    next[index] = value;
    change({ assumeTargets: { ...settings.assumeTargets, [rarity]: next } });
  };
  return html`
    <label class="tb-check">
      <md-checkbox touch-target="wrapper" .checked=${live(settings.assumeGrowth)}
        @change=${(event: Event) => change({ assumeGrowth: (event.target as HTMLInputElement).checked })}></md-checkbox>
      <span>${host.t("assume.enabled", "Owned cards at their level cap")}</span>
    </label>
    ${settings.assumeGrowth ? html`
      <div class="tb-assume" role="table" aria-label=${host.t("assume.title", "Assumed upgrades")}>
        <div class="tb-assume__row" role="row">
          <span role="columnheader"></span>${columns.map((label) => html`<span class="tb-assume__head" role="columnheader">${label}</span>`)}
        </div>
        ${ASSUMED_RARITIES.map(([rarity, name]) => html`
          <div class="tb-assume__row" role="row">
            <span class="tb-assume__rarity" role="rowheader">${name}</span>
            ${columns.map((label, index) => html`<span role="cell">${choiceField({
              type: "select",
              label: `${name} ${label}`,
              hideLabel: true,
              displayText: { keep: "—" },
              value: String(settings.assumeTargets[rarity]?.[index] ?? "keep"),
              options: [{ value: "keep", label: host.t("assume.keep", "Current") }, ...[1, 2, 3, 4, 5].map((value) => ({ value: String(value), label: String(value) }))],
              onSelect: (value) => target(rarity, index, value === "keep" ? null : Number(value)),
            })}</span>`)}
          </div>`)}
      </div>
      <div class="tb-assume tb-assume--snaps" role="table" aria-label=${host.t("snapshots", "Snapshots")}>
        <div class="tb-assume__row" role="row">
          <span class="tb-assume__head" role="columnheader">${host.t("snapshots", "Snapshots")}</span>
          <span class="tb-assume__head" role="columnheader">${terms("limitBreak", "Limit Break")}</span>
        </div>
        ${ASSUMED_SNAP_RARITIES.map(([rarity, name]) => html`
          <div class="tb-assume__row" role="row">
            <span class="tb-assume__rarity" role="rowheader">${name}</span>
            <span role="cell">${choiceField({
              type: "select",
              label: `${name} ${terms("limitBreak", "Limit Break")}`,
              hideLabel: true,
              displayText: { keep: "—" },
              value: String(settings.assumeSnapTargets?.[rarity] ?? "keep"),
              options: [{ value: "keep", label: host.t("assume.keep", "Current") }, ...[1, 2, 3, 4, 5].map((value) => ({ value: String(value), label: String(value) }))],
              onSelect: (value) => change({ assumeSnapTargets: { ...settings.assumeSnapTargets, [rarity]: value === "keep" ? null : Number(value) } }),
            })}</span>
          </div>`)}
      </div>` : nothing}
  `;
}
