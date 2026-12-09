// L3 — GEB
// Input: the Live2D workspace as StudioView (studio state, viewer data, stage output hooks).
// Output: app bar controls, unified controls, transport, curve graph panel and dialogs of the studio.
// Pos: [Map](../L2-2.md); Live2D studio rendering, shared by entity pages and the collection pane.
// Effects/Dependencies: Material Web controls, shared chips/segmented/action menu/modal; events call studio actions.
import { html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { live } from "lit/directives/live.js";
import { uiText } from "../shared/catalog";
import { iconButton, segmented, filterChip } from "../ui/controls";
import { icon } from "../ui/icon";
import { actionMenu } from "../ui/action-menu";
import { modal } from "../ui/modal";
import { curveRange, type Interpolation } from "./clip";
import "./curve-graph";
import {
  PAD_DEFINITIONS,
  PARAMETER_GROUPS,
  parameterGroup,
  parameterLabel,
  partLabel,
  type ParameterGroup,
} from "./parameters";
import { SPEEDS, type StudioHost, type StudioMode } from "./studio";
import type { Parameter } from "./viewer";

export interface StudioView extends StudioHost {
  readonly modelScale: number;
  readonly packaging: boolean;
  displaySettings(): TemplateResult;
  zoomBy(ratio: number): void;
  downloadModelPackage(): void;
  stageExports(): unknown;
  artLabel(): string;
  artPanel(): unknown;
  exportOpen: boolean;
}

const s = (view: StudioView, key: string) => uiText(view.locale, `media.models.studio.${key}`);
const common = (view: StudioView, key: string) => uiText(view.locale, `common.actions.${key}`);
const number = (value: number, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : "");

// ------------------------------------------------------------------ app bar

export function studioActions(view: StudioView): TemplateResult {
  const studio = view.studio;
  const mode = studio.mode;
  const ready = view.modelPhase === "ready";
  const open = () => {
    view.exportOpen = true;
    view.requestUpdate();
  };
  const fileInput = html`
    <input
      class="l2d-file"
      type="file"
      accept="application/json,.json"
      data-studio-import
      @change=${(event: Event) => {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = "";
        if (file) void studio.importFile(file);
      }}
    />
  `;
  const importButton = iconButton({
    label: common(view, "import"),
    icon: "file_upload",
    disabled: !ready,
    onClick: () => view.querySelector<HTMLInputElement>("[data-studio-import]")?.click(),
  });
  const history = html`
    ${iconButton({ label: s(view, "undo"), shortcut: "Ctrl+Z", icon: "undo", disabled: !studio.canUndo, onClick: () => studio.undo() })}
    ${iconButton({ label: s(view, "redo"), shortcut: "Ctrl+Shift+Z", icon: "redo", disabled: !studio.canRedo, onClick: () => studio.redo() })}
    ${iconButton({ label: s(view, "revert"), icon: "restart_alt", disabled: mode === "pose" ? !studio.poseChanged.length : !studio.clipBase, onClick: () => studio.revert() })}
  `;
  const exportButton = iconButton({ label: common(view, "export"), icon: "download", disabled: !ready, onClick: open });
  const save = html`
    <button class="button" type="button" ?disabled=${!ready} @click=${() => studio.openSave()}>
      ${icon("save", 20)}
      <span>${s(view, "save")}</span>
    </button>
  `;
  const zoom = html`
    <span class="l2d-zoom" role="group" aria-label=${s(view, "zoom")}>
      ${iconButton({ label: s(view, "zoomOut"), icon: "zoom_out", disabled: !ready, onClick: () => view.zoomBy(1 / 1.25) })}
      <output>${Math.round(view.modelScale * 100)}%</output>
      ${iconButton({ label: s(view, "zoomIn"), icon: "zoom_in", disabled: !ready, onClick: () => view.zoomBy(1.25) })}
    </span>
  `;
  return html`
    <span class="l2d-actions" data-app-bar-keep>
      ${segmented<StudioMode>({
        label: s(view, "workspace"),
        value: mode,
        iconOnly: true,
        grow: false,
        options: [
          { value: "model", label: s(view, "workspaces.model"), icon: "face" },
          { value: "pose", label: s(view, "workspaces.pose"), icon: "accessibility_new", disabled: !ready },
          { value: "animation", label: s(view, "workspaces.animation"), icon: "animation", disabled: !ready },
        ],
        onSelect: (value) => studio.guard(() => studio.setMode(value)),
      })}
    </span>
    ${
      mode === "pose"
        ? html`
            ${history}
            ${iconButton({ label: s(view, "defaults"), icon: "accessibility_new", disabled: !ready, onClick: () => studio.defaultPose() })}
            ${iconButton({ label: s(view, "mirror"), icon: "flip", disabled: !ready, onClick: () => studio.mirrorPose() })}
            ${importButton}${exportButton}${save}
          `
        : mode === "animation"
          ? html`
              ${history}
              ${iconButton({ label: s(view, "addKey"), shortcut: "K", icon: "add_circle", disabled: !studio.selectedCurve, onClick: () => studio.addKey() })}
              ${iconButton({ label: s(view, "deleteKeys"), shortcut: "Delete", icon: "delete", disabled: !studio.selection?.indices.length, onClick: () => studio.deleteSelectedKeys() })}
              ${iconButton({
                label: s(view, "snap"),
                icon: "grid_on",
                toggle: true,
                pressed: studio.snap,
                onClick: () => {
                  studio.snap = !studio.snap;
                  view.requestUpdate();
                },
              })}
              ${iconButton({
                label: s(view, "multiSelect"),
                icon: "checklist",
                toggle: true,
                pressed: studio.multiSelect,
                onClick: () => {
                  studio.multiSelect = !studio.multiSelect;
                  view.requestUpdate();
                },
              })}
              ${iconButton({ label: s(view, "newMotion"), icon: "add", disabled: !ready, onClick: () => studio.guard(() => studio.newClip()) })}
              ${importButton}${exportButton}${save}
            `
          : html`
              ${exportButton}
            `
    }
    ${zoom}${fileInput}
  `;
}

export function studioIdentity(view: StudioView): TemplateResult {
  const studio = view.studio;
  if (studio.mode === "model") {
    return studio.motion
      ? html`
          <span class="chip chip--assist l2d-mark">
            ${icon("play_arrow", 18)}
            <span class="chip__label">${studio.motionTitle}</span>
          </span>
        `
      : html``;
  }
  const name = studio.mode === "pose" ? studio.poseName || s(view, "untitledPose") : studio.clipName;
  const source = studio.mode === "pose" ? studio.poseSource : studio.clipSource;
  const dirty = studio.mode === "pose" ? studio.poseChanged.length > 0 : studio.clipDirty;
  return html`
    <span class="chip chip--assist l2d-mark"><span class="chip__label">${name}</span></span>
    ${
      source && source !== name
        ? html`
            <span class="l2d-mark__source">
              ${s(view, "source")}
              <strong>${source}</strong>
            </span>
          `
        : nothing
    }
    ${
      dirty
        ? html`
            <span class="chip chip--assist l2d-mark l2d-mark--unsaved">
              <span class="chip__label">${s(view, "unsaved")}</span>
            </span>
          `
        : nothing
    }
  `;
}

// ------------------------------------------------------------------ inspector

function parts(view: StudioView) {
  const visible = view.parts.filter((part) => part.opacity > 0.5).length;
  return html`
    <div class="l2d-status">
      <span>
        ${s(view, "visibleParts").replace("{count}", String(visible)).replace("{total}", String(view.parts.length))}
      </span>
      <button
        class="button button--text button--small"
        type="button"
        ?disabled=${view.parts.every((part) => Math.abs(part.opacity - view.initialPartOpacity(part.id)) < 1e-3)}
        @click=${() => view.setStudioParts(Object.fromEntries(view.parts.map((part) => [part.id, view.initialPartOpacity(part.id)])))}
      >
        ${icon("restart_alt", 18)}${s(view, "showAll")}
      </button>
    </div>
    <div class="l2d-parts">
      ${view.parts.map(
        (part) => html`
          <button
            class="l2d-part"
            type="button"
            aria-pressed=${String(part.opacity > 0.5)}
            title=${part.id}
            @click=${() => view.setStudioPart(part.id, part.opacity > 0.5 ? 0 : 1)}
          >
            <canvas
              class="l2d-part__thumb"
              width="96"
              height="96"
              data-part-thumb=${part.id}
              aria-hidden="true"
            ></canvas>
            <span class="l2d-part__fallback" aria-hidden="true">${icon("layers", 24)}</span>
            <span class="l2d-part__label">${partLabel(part.id)}</span>
          </button>
        `,
      )}
    </div>
  `;
}

function groupsPresent(view: StudioView) {
  const present = new Set(view.parameters.map((parameter) => parameterGroup(parameter.id)));
  return PARAMETER_GROUPS.filter((group) => present.has(group));
}

function parameterPanel(view: StudioView) {
  const studio = view.studio;
  const groups = groupsPresent(view);
  if (!groups.includes(studio.group) && groups[0]) studio.group = groups[0];
  const query = studio.query.trim().toLowerCase();
  const list = query
    ? view.parameters.filter(
        (parameter) =>
          parameter.id.toLowerCase().includes(query) ||
          parameterLabel(parameter.id, view.locale).toLowerCase().includes(query),
      )
    : view.parameters.filter((parameter) => parameterGroup(parameter.id) === studio.group);
  const byId = new Map(view.parameters.map((parameter) => [parameter.id, parameter]));
  const pads = query
    ? []
    : [
        ...PAD_DEFINITIONS.flatMap((pad) => {
          const x = pad.x.find((id) => byId.has(id));
          const y = pad.y.find((id) => byId.has(id));
          return x && y && parameterGroup(x) === studio.group
            ? [{ key: pad.key, label: s(view, pad.label), x, y, custom: false }]
            : [];
        }),
        ...studio.pads
          .filter((pad) => byId.has(pad.x) && byId.has(pad.y) && parameterGroup(pad.x) === studio.group)
          .map((pad) => ({
            key: pad.key,
            label: `${parameterLabel(pad.x, view.locale)} ${s(view, "by")} ${parameterLabel(pad.y, view.locale)}`,
            x: pad.x,
            y: pad.y,
            custom: true,
          })),
      ];
  const ids = list.map((parameter) => parameter.id);
  const changed = studio.mode === "pose" ? new Set(studio.poseChanged) : new Set<string>();
  const status =
    studio.mode === "pose"
      ? changed.size
        ? s(view, "changedCount").replace("{count}", String(changed.size))
        : s(view, "noChanges")
      : s(view, "movingCurves")
          .replace("{moving}", String(studio.movingCount))
          .replace("{total}", String(view.parameters.length));
  return html`
    <div class="l2d-chips" role="radiogroup" aria-label=${s(view, "groups.label")}>
      ${groups.map((group: ParameterGroup) =>
        filterChip({
          label: s(view, `groups.${group}`),
          selected: !query && group === studio.group,
          onToggle: () => {
            studio.group = group;
            studio.query = "";
            view.requestUpdate();
          },
        }),
      )}
    </div>
    <div class="l2d-status">
      <span>${status}</span>
      <button
        class="button button--text button--small"
        type="button"
        ?disabled=${!ids.length}
        @click=${() => studio.resetParameters(ids, "source")}
      >
        ${icon("restart_alt", 18)}${s(view, query ? "resetResults" : "resetGroup")}
      </button>
    </div>
    <div class="l2d-scroll">
      ${
        pads.length
          ? html`
              <div class="l2d-pads">${pads.map((pad) => xyPad(view, pad, byId.get(pad.x)!, byId.get(pad.y)!))}</div>
            `
          : nothing
      }
      ${
        query
          ? nothing
          : html`
              <button
                class="button button--outlined button--small l2d-add-pad"
                type="button"
                @click=${() => {
                  studio.dialog = { kind: "pad", x: ids[0] ?? "", y: ids[1] ?? "" };
                  view.requestUpdate();
                }}
              >
                ${icon("add", 18)}${s(view, "pads.add")}
              </button>
            `
      }
      ${
        list.length
          ? html`
              <div class="l2d-params">
                ${list.map((parameter) => parameterRow(view, parameter, changed.has(parameter.id)))}
              </div>
            `
          : html`
              <p class="l2d-empty">${s(view, "noMatches")}</p>
            `
      }
    </div>
  `;
}

function parameterRow(view: StudioView, parameter: Parameter, changed: boolean) {
  const studio = view.studio;
  const value = studio.valueOf(parameter);
  const step = Math.max((parameter.maximum - parameter.minimum) / 200, 0.001);
  const label = parameterLabel(parameter.id, view.locale);
  const selected = studio.selection?.id === parameter.id;
  return html`
    <div
      class=${`l2d-param${changed ? " is-changed" : ""}${selected ? " is-selected" : ""}`}
      data-param=${parameter.id}
    >
      ${
        studio.mode === "animation"
          ? html`
              <input
                class="l2d-check"
                type="checkbox"
                .checked=${live(studio.visible.has(parameter.id))}
                aria-label=${`${s(view, "showInGraph")}: ${label}`}
                title=${s(view, "showInGraph")}
                @change=${() => studio.toggleVisible(parameter.id)}
              />
            `
          : nothing
      }
      <button
        class="l2d-param__label"
        type="button"
        title=${parameter.id}
        @click=${() => studio.mode === "animation" && studio.select({ id: parameter.id, indices: [] })}
      >
        <span>${label}</span>
        ${
          label !== parameter.id
            ? html`
                <small>${parameter.id}</small>
              `
            : nothing
        }
      </button>
      <md-slider
        class="l2d-param__slider"
        aria-label=${label}
        min=${parameter.minimum}
        max=${parameter.maximum}
        step=${step}
        .value=${value}
        @input=${(event: Event) => studio.setParameter(parameter.id, Number((event.target as HTMLInputElement).value), false)}
        @change=${(event: Event) => studio.setParameter(parameter.id, Number((event.target as HTMLInputElement).value), true)}
      ></md-slider>
      <input
        class="l2d-number"
        type="number"
        inputmode="decimal"
        aria-label=${label}
        min=${parameter.minimum}
        max=${parameter.maximum}
        step=${step}
        .value=${live(number(value))}
        @change=${(event: Event) => {
          const next = Number((event.target as HTMLInputElement).value);
          if (Number.isFinite(next))
            studio.setParameter(parameter.id, Math.min(parameter.maximum, Math.max(parameter.minimum, next)), true);
        }}
      />
    </div>
  `;
}

function xyPad(
  view: StudioView,
  pad: { key: string; label: string; x: string; y: string; custom: boolean },
  x: Parameter,
  y: Parameter,
) {
  const studio = view.studio;
  const xValue = studio.valueOf(x);
  const yValue = studio.valueOf(y);
  const left = ((xValue - x.minimum) / (x.maximum - x.minimum || 1)) * 100;
  const top = (1 - (yValue - y.minimum) / (y.maximum - y.minimum || 1)) * 100;
  const apply = (event: PointerEvent, commit: boolean) => {
    const area = event.currentTarget as HTMLElement;
    const rect = area.getBoundingClientRect();
    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    studio.setPad(
      x.id,
      x.minimum + px * (x.maximum - x.minimum),
      y.id,
      y.maximum - py * (y.maximum - y.minimum),
      commit,
    );
  };
  const nudge = (event: KeyboardEvent) => {
    const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const dy = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    const clampTo = (parameter: Parameter, value: number) =>
      Math.min(parameter.maximum, Math.max(parameter.minimum, value));
    studio.setPad(
      x.id,
      clampTo(x, xValue + (dx * (x.maximum - x.minimum)) / 20),
      y.id,
      clampTo(y, yValue + (dy * (y.maximum - y.minimum)) / 20),
      true,
    );
  };
  return html`
    <figure class="l2d-pad">
      <figcaption>
        <span>${pad.label}</span>
        ${pad.custom ? iconButton({ label: s(view, "pads.remove"), icon: "close", size: 18, onClick: () => studio.removePad(pad.key) }) : nothing}
      </figcaption>
      <div
        class="l2d-pad__area"
        role="slider"
        tabindex="0"
        aria-label=${pad.label}
        aria-valuetext=${`${parameterLabel(x.id, view.locale)} ${number(xValue)}, ${parameterLabel(y.id, view.locale)} ${number(yValue)}`}
        @keydown=${nudge}
        @pointerdown=${(event: PointerEvent) => {
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          apply(event, false);
        }}
        @pointermove=${(event: PointerEvent) => (event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId) && apply(event, false)}
        @pointerup=${(event: PointerEvent) => {
          if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) apply(event, true);
        }}
      >
        <span class="l2d-pad__dot" style=${`left:${left}%;top:${top}%`}></span>
      </div>
      <div class="l2d-pad__values">
        <output>${number(xValue)}</output>
        <output>${number(yValue)}</output>
      </div>
    </figure>
  `;
}

// ------------------------------------------------------------------ library

export function controls(view: StudioView): TemplateResult {
  const studio = view.studio;
  type Tab = typeof studio.tab;
  const tab = studio.tab;
  const select = (value: Tab) => {
    studio.tab = value;
    view.requestUpdate();
  };
  return html`
    ${segmented<Tab>({
      label: s(view, "inspector"),
      value: tab,
      options: [
        { value: "motions", label: s(view, "tabs.motions") },
        { value: "expressions", label: s(view, "tabs.expressions") },
        ...(studio.mode === "model"
          ? [
              { value: "display" as const, label: s(view, "tabs.display") },
              { value: "parts" as const, label: s(view, "tabs.parts") },
            ]
          : [{ value: "parameters" as const, label: uiText(view.locale, "media.models.labels.parameters") }]),
        ...(studio.mode === "animation" ? [{ value: "keys" as const, label: s(view, "keyframes") }] : []),
        { value: "custom", label: s(view, "tabs.custom") },
        { value: "art", label: view.artLabel() },
      ],
      onSelect: select,
    })}
    ${
      tab === "motions" && studio.hasFacing
        ? html`
            <div class="l2d-field">
              <span>${s(view, "facing.label")}</span>
              ${segmented({
                label: s(view, "facing.label"),
                value: studio.facing,
                grow: false,
                options: (["L", "C", "R"] as const).map((value) => ({
                  value,
                  label: s(view, `facing.${value === "L" ? "left" : value === "R" ? "right" : "center"}`),
                })),
                onSelect: (value) => studio.changeFacing(value),
              })}
            </div>
          `
        : nothing
    }
    ${keyed(
      tab,
      tab === "parameters"
        ? parameterPanel(view)
        : html`
            <div class="l2d-scroll">${panelContent(view, tab)}</div>
          `,
    )}
  `;
}

function panelContent(view: StudioView, tab: Exclude<StudioView["studio"]["tab"], "parameters">) {
  switch (tab) {
    case "motions":
      return motionList(view);
    case "expressions":
      return expressionList(view);
    case "custom":
      return customList(view);
    case "display":
      return view.displaySettings();
    case "parts":
      return parts(view);
    case "keys":
      return keyInspector(view);
    case "art":
      return view.artPanel();
  }
}

function motionList(view: StudioView) {
  const studio = view.studio;
  const active = studio.mode === "animation" ? studio.clipSource : studio.motion;
  const choose = (name: string) => {
    if (studio.mode === "model") studio.playMotion(name);
    else if (studio.mode === "pose") studio.openPickFrame(name);
    else studio.guard(() => void studio.openMotion(name));
  };
  return html`
    <ul class="l2d-list" aria-label=${s(view, "tabs.motions")}>
      ${studio.motionRows.map(
        (name) => html`
          <li>
            <button
              class="l2d-item"
              type="button"
              aria-current=${name === active ? "true" : nothing}
              @click=${() => choose(name)}
            >
              ${name}
            </button>
          </li>
        `,
      )}
    </ul>
    ${
      studio.mode === "model" && studio.motion
        ? html`
            <button class="button button--text button--small" type="button" @click=${() => studio.stopMotion()}>
              ${icon("stop", 18)}${common(view, "stop")}
            </button>
          `
        : nothing
    }
  `;
}

function expressionList(view: StudioView) {
  const studio = view.studio;
  return html`
    <ul class="l2d-list" aria-label=${s(view, "tabs.expressions")}>
      ${studio.expressions.map((item) => {
        const name = String(item.name || "");
        return html`
          <li>
            <button
              class="l2d-item"
              type="button"
              aria-current=${name === studio.expression ? "true" : nothing}
              @click=${() => studio.playExpression(name)}
            >
              ${name}
            </button>
          </li>
        `;
      })}
    </ul>
  `;
}

function customList(view: StudioView) {
  const studio = view.studio;
  if (!studio.library.length)
    return html`
      <p class="l2d-empty">${s(view, "noCustom")}</p>
    `;
  return html`
    <ul class="l2d-list" aria-label=${s(view, "tabs.custom")}>
      ${studio.library.map(
        (item) => html`
          <li class="l2d-custom">
            <button
              class="l2d-item"
              type="button"
              aria-current=${studio.motion === `custom:${item.id}` ? "true" : nothing}
              @click=${() => (item.kind === "pose" ? studio.openLibraryPose(item) : studio.mode === "model" ? studio.playLibraryMotion(item) : studio.guard(() => studio.openLibraryMotion(item)))}
            >
              ${icon(item.kind === "pose" ? "accessibility_new" : "animation", 18)}
              <span>${item.name}</span>
              ${
                item.kind === "motion"
                  ? html`
                      <code>${number(item.clip.duration)}s</code>
                    `
                  : nothing
              }
            </button>
            ${actionMenu({
              id: `l2d-item-${item.id}`,
              label: icon("more_vert", 20),
              items: [
                ...(item.kind === "motion"
                  ? [
                      {
                        label: s(view, "edit"),
                        icon: "edit",
                        run: () => studio.guard(() => studio.openLibraryMotion(item)),
                      },
                    ]
                  : []),
                {
                  label: common(view, "rename"),
                  icon: "edit_note",
                  run: () => {
                    studio.dialog = { kind: "rename", id: item.id, name: item.name, attempted: false };
                    view.requestUpdate();
                  },
                },
                ...(item.kind === "pose"
                  ? [
                      {
                        label: s(view, "exports.pose"),
                        icon: "data_object",
                        run: () => studio.exportPose("pose", item),
                      },
                      {
                        label: s(view, "exports.motion"),
                        icon: "animation",
                        run: () => studio.exportPose("motion", item),
                      },
                      {
                        label: s(view, "exports.expression"),
                        icon: "emoji_emotions",
                        run: () => studio.exportPose("expression", item),
                      },
                    ]
                  : [{ label: s(view, "exports.motion"), icon: "animation", run: () => studio.exportClip(item) }]),
                { label: common(view, "remove"), icon: "delete", run: () => studio.deleteItem(item.id) },
              ],
            })}
          </li>
        `,
      )}
    </ul>
  `;
}

const INTERPOLATIONS: readonly [Interpolation, string][] = [
  ["L", "linear"],
  ["B", "smooth"],
  ["S", "stepped"],
  ["I", "inverseStepped"],
];

function keyInspector(view: StudioView) {
  const studio = view.studio;
  const clip = studio.clip;
  if (!clip) return nothing;
  const curve = studio.selectedCurve;
  const indices = studio.selection?.indices ?? [];
  const key = curve && indices.length === 1 ? curve.keys[indices[0]] : null;
  const range = curve ? view.parameters.find((parameter) => parameter.id === curve.id) : undefined;
  const [minimum, maximum] = curve ? curveRange(curve, range) : [0, 1];
  const interpolation = curve && indices.length ? curve.keys[Math.max(...indices)].i : null;
  const field = (
    label: string,
    value: number,
    options: { min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean },
    commit: (value: number) => void,
  ) => html`
    <label class="l2d-prop">
      <span>${label}</span>
      <span class="l2d-prop__input">
        <input
          class="l2d-number"
          type="number"
          inputmode="decimal"
          .value=${live(number(value))}
          min=${options.min ?? nothing}
          max=${options.max ?? nothing}
          step=${options.step ?? 0.01}
          ?disabled=${options.disabled}
          @change=${(event: Event) => {
            const next = Number((event.target as HTMLInputElement).value);
            if (Number.isFinite(next)) commit(next);
          }}
        />
        ${
          options.suffix
            ? html`
                <small>${options.suffix}</small>
              `
            : nothing
        }
      </span>
    </label>
  `;
  return html`
    <section class="l2d-section" aria-labelledby="l2d-keyframes">
      <h3 class="l2d-section__title" id="l2d-keyframes">${s(view, "keyframes")}</h3>
      ${
        curve
          ? html`
              <p class="l2d-key-curve">${parameterLabel(curve.id, view.locale)}</p>
              ${
                key && indices.length === 1
                  ? html`
                      <div class="l2d-props">
                        ${field(s(view, "time"), key.t, { min: 0, max: clip.duration, step: 1 / clip.fps, suffix: "s", disabled: indices[0] === 0 || indices[0] === curve.keys.length - 1 }, (t) => studio.setKey(indices[0], t, key.v))}
                        ${field(s(view, "value"), key.v, { min: range?.minimum ?? minimum, max: range?.maximum ?? maximum }, (v) => studio.setKey(indices[0], key.t, v))}
                      </div>
                    `
                  : indices.length > 1
                    ? html`
                        <p class="l2d-count">${s(view, "selectedKeys").replace("{count}", String(indices.length))}</p>
                      `
                    : html`
                        <p class="l2d-count">${s(view, "pickKey")}</p>
                      `
              }
              ${
                interpolation && indices.some((index) => index > 0)
                  ? segmented<Interpolation>({
                      label: s(view, "interpolation"),
                      value: interpolation,
                      options: INTERPOLATIONS.map(([value, label]) => ({ value, label: s(view, `easing.${label}`) })),
                      onSelect: (value) => studio.setKeyInterpolation(value),
                    })
                  : nothing
              }
            `
          : html`
              <p class="l2d-count">${s(view, "pickCurve")}</p>
            `
      }
    </section>
    <section class="l2d-section" aria-labelledby="l2d-clip">
      <h3 class="l2d-section__title" id="l2d-clip">${s(view, "motionProperties")}</h3>
      <div class="l2d-props">
        ${field(s(view, "duration"), clip.duration, { min: 1 / clip.fps, max: 600, step: 1 / clip.fps, suffix: "s" }, (value) => studio.setDuration(value))}
        <label class="l2d-prop l2d-prop--switch">
          <span>${common(view, "loop")}</span>
          <md-switch
            .selected=${clip.loop}
            aria-label=${common(view, "loop")}
            @change=${() => studio.toggleLoop()}
          ></md-switch>
        </label>
        ${field(s(view, "fadeIn"), clip.fadeIn, { min: 0, max: 10, step: 0.1, suffix: "s" }, (value) => studio.setClipProperty("fadeIn", value))}
        ${field(s(view, "fadeOut"), clip.fadeOut, { min: 0, max: 10, step: 0.1, suffix: "s" }, (value) => studio.setClipProperty("fadeOut", value))}
        <label class="l2d-prop l2d-prop--switch l2d-prop--wide">
          <span>${s(view, "scaleKeys")}</span>
          <md-switch
            .selected=${studio.scaleKeys}
            aria-label=${s(view, "scaleKeys")}
            @change=${() => {
              studio.scaleKeys = !studio.scaleKeys;
              view.requestUpdate();
            }}
          ></md-switch>
        </label>
      </div>
    </section>
  `;
}

// ------------------------------------------------------------------ stage transport and graph

export function transport(view: StudioView): TemplateResult {
  const studio = view.studio;
  if (studio.mode === "pose")
    return html`
      <span class="l2d-transport l2d-transport--empty"></span>
    `;
  const duration = studio.duration;
  const time = studio.currentTime;
  const frame = Math.round(time * studio.fps);
  const disabled = view.modelPhase !== "ready" || (studio.mode === "model" && !studio.motionRows.length);
  return html`
    <div class="l2d-transport" role="group" aria-label=${s(view, "transport")}>
      ${iconButton({ label: s(view, "previousFrame"), shortcut: "←", icon: "skip_previous", disabled, onClick: () => studio.step(-1) })}
      ${iconButton({ label: common(view, studio.playing ? "pause" : "play"), shortcut: studio.mode === "animation" ? "Space" : undefined, icon: studio.playing ? "pause" : "play_arrow", variant: "filled", disabled, onClick: () => studio.togglePlay() })}
      ${iconButton({ label: s(view, "nextFrame"), shortcut: "→", icon: "skip_next", disabled, onClick: () => studio.step(1) })}
      <span class="l2d-time">
        <strong>${number(time)}</strong>
        <small>${number(duration)}s，${s(view, "frame").replace("{frame}", String(frame))}</small>
      </span>
      ${
        studio.mode === "model"
          ? html`
              <input
                class="l2d-progress"
                type="range"
                min="0"
                max=${duration || 1}
                step=${1 / studio.fps}
                .value=${live(String(time))}
                aria-label=${common(view, "seek")}
                ?disabled=${!studio.motion || !duration}
                @input=${(event: Event) => studio.seek(Number((event.target as HTMLInputElement).value))}
              />
            `
          : html`
              <span class="l2d-transport__spacer"></span>
            `
      }
      ${actionMenu({
        id: "l2d-speed",
        label: html`
          <span class="l2d-speed">${studio.speed}×</span>
        `,
        items: SPEEDS.map((speed) => ({
          label: `${speed}×`,
          icon: speed === studio.speed ? "check" : undefined,
          run: () => studio.setSpeed(speed),
        })),
      })}
      ${iconButton({ label: common(view, "loop"), icon: "repeat", toggle: true, pressed: studio.looping, disabled: view.modelPhase !== "ready", onClick: () => studio.toggleLoop() })}
    </div>
  `;
}

export function graphPanel(view: StudioView): TemplateResult {
  const studio = view.studio;
  if (studio.mode !== "animation" || !studio.clip) return html``;
  const labels = new Map(view.parameters.map((parameter) => [parameter.id, parameterLabel(parameter.id, view.locale)]));
  return html`
    <section class=${studio.graphExpanded ? "l2d-graph is-expanded" : "l2d-graph"} aria-label=${s(view, "graph")}>
      <live2d-curve-graph
        .clip=${studio.clip}
        .ranges=${studio.ranges}
        .visible=${studio.visible}
        .labels=${labels}
        .selection=${studio.selection}
        .playhead=${studio.playhead}
        ?snap=${studio.snap}
        ?multi-select=${studio.multiSelect}
        aria-label=${s(view, "graph")}
        @graph-seek=${(event: CustomEvent<number>) => studio.seek(event.detail)}
        @graph-select=${(event: CustomEvent) => {
          if (event.detail?.indices.length) studio.tab = "keys";
          studio.select(event.detail);
        }}
        @graph-edit-start=${() => studio.graphEditStart()}
        @graph-edit=${(event: CustomEvent) => studio.graphEdit(event.detail)}
        @graph-edit-end=${() => studio.graphEditEnd()}
      ></live2d-curve-graph>
      ${iconButton({
        label: s(view, studio.graphExpanded ? "collapseGraph" : "expandGraph"),
        icon: studio.graphExpanded ? "collapse_content" : "expand_content",
        className: "l2d-graph__toggle",
        size: 20,
        onClick: () => {
          studio.graphExpanded = !studio.graphExpanded;
          view.requestUpdate();
        },
      })}
    </section>
  `;
}

// ------------------------------------------------------------------ dialogs

export function dialogs(view: StudioView): TemplateResult {
  return html`
    ${studioDialog(view)}${view.exportOpen ? exportDialog(view) : nothing}
  `;
}

function nameDialog(view: StudioView, title: string, name: string, attempted: boolean, submit: (name: string) => void) {
  const studio = view.studio;
  const invalid = attempted && !name.trim();
  return html`
    <dialog class="dialog" aria-labelledby="l2d-name-title" ${modal(() => studio.closeDialog())}>
      <form
        method="dialog"
        @submit=${(event: Event) => {
          event.preventDefault();
          submit(String(new FormData(event.currentTarget as HTMLFormElement).get("name") || ""));
        }}
      >
        <header class="dialog__header"><h2 id="l2d-name-title">${title}</h2></header>
        <div class="dialog__body">
          <label class=${invalid ? "l2d-name is-invalid" : "l2d-name"}>
            <span>${s(view, "name")}</span>
            <input name="name" .value=${name} autofocus maxlength="80" aria-invalid=${invalid ? "true" : nothing} />
          </label>
          ${
            invalid
              ? html`
                  <p class="l2d-error" role="alert">${s(view, "nameRequired")}</p>
                `
              : nothing
          }
        </div>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${() => studio.closeDialog()}>
            ${common(view, "cancel")}
          </button>
          <button class="button" type="submit">${s(view, "save")}</button>
        </footer>
      </form>
    </dialog>
  `;
}

function studioDialog(view: StudioView) {
  const studio = view.studio;
  const dialog = studio.dialog;
  if (!dialog) return nothing;
  if (dialog.kind === "save")
    return nameDialog(
      view,
      s(view, studio.mode === "pose" ? "savePose" : "saveMotion"),
      dialog.name,
      dialog.attempted,
      (name) => studio.saveItem(name),
    );
  if (dialog.kind === "rename")
    return nameDialog(view, common(view, "rename"), dialog.name, dialog.attempted, (name) =>
      studio.renameItem(dialog.id, name),
    );
  if (dialog.kind === "discard")
    return html`
      <dialog class="dialog" aria-labelledby="l2d-discard-title" ${modal(() => studio.closeDialog())}>
        <header class="dialog__header"><h2 id="l2d-discard-title">${s(view, "discardTitle")}</h2></header>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" autofocus @click=${() => studio.closeDialog()}>
            ${common(view, "cancel")}
          </button>
          <button
            class="button"
            type="button"
            @click=${() => {
              const run = dialog.run;
              studio.dialog = null;
              studio.clipDirty = false;
              run();
              view.requestUpdate();
            }}
          >
            ${s(view, "discard")}
          </button>
        </footer>
      </dialog>
    `;
  if (dialog.kind === "pad") {
    const option = (parameter: Parameter, value: string) => html`
      <md-select-option value=${parameter.id} ?selected=${parameter.id === value}>
        <div slot="headline">${parameterLabel(parameter.id, view.locale)}</div>
        <div slot="supporting-text">${parameter.id}</div>
      </md-select-option>
    `;
    const pick = (axis: "x" | "y") => (event: Event) => {
      studio.dialog = { ...dialog, [axis]: String((event.target as HTMLElement & { value: string }).value) };
      view.requestUpdate();
    };
    return html`
      <dialog class="dialog" aria-labelledby="l2d-pad-title" ${modal(() => studio.closeDialog())}>
        <header class="dialog__header"><h2 id="l2d-pad-title">${s(view, "pads.add")}</h2></header>
        <div class="dialog__body stack">
          <md-outlined-select class="l2d-select" label=${s(view, "pads.x")} .value=${dialog.x} @change=${pick("x")}>
            ${view.parameters.map((parameter) => option(parameter, dialog.x))}
          </md-outlined-select>
          <md-outlined-select class="l2d-select" label=${s(view, "pads.y")} .value=${dialog.y} @change=${pick("y")}>
            ${view.parameters.map((parameter) => option(parameter, dialog.y))}
          </md-outlined-select>
        </div>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${() => studio.closeDialog()}>
            ${common(view, "cancel")}
          </button>
          <button
            class="button"
            type="button"
            ?disabled=${!dialog.x || !dialog.y || dialog.x === dialog.y}
            @click=${() => studio.addPad(dialog.x, dialog.y)}
          >
            ${s(view, "pads.addShort")}
          </button>
        </footer>
      </dialog>
    `;
  }
  const fps = dialog.clip.fps;
  const frame = Math.round(dialog.time * fps);
  return html`
    <dialog class="dialog l2d-pick" aria-labelledby="l2d-pick-title" ${modal(() => studio.closeDialog())}>
      <header class="dialog__header"><h2 id="l2d-pick-title">${s(view, "pickFrame")}</h2></header>
      <div class="dialog__body stack">
        <p class="l2d-pick__motion">${dialog.motion}</p>
        <md-slider
          labeled
          min="0"
          max=${Math.round(dialog.clip.duration * fps)}
          step="1"
          .value=${frame}
          aria-label=${s(view, "time")}
          @input=${(event: Event) => {
            const time = Number((event.target as HTMLInputElement).value) / fps;
            studio.dialog = { ...dialog, time };
            studio.previewFrame(dialog.clip, time);
            view.requestUpdate();
          }}
        ></md-slider>
        <p class="l2d-count">${number(dialog.time)}s，${s(view, "frame").replace("{frame}", String(frame))}</p>
      </div>
      <footer class="dialog__actions">
        <button class="button button--text" type="button" @click=${() => studio.closeDialog()}>
          ${common(view, "cancel")}
        </button>
        <button class="button" type="button" @click=${() => studio.pickFrame()}>${s(view, "pick")}</button>
      </footer>
    </dialog>
  `;
}

function exportDialog(view: StudioView) {
  const studio = view.studio;
  const close = () => {
    view.exportOpen = false;
    view.requestUpdate();
  };
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const item = (iconName: string, label: string, action: () => void, disabled = false) => html`
    <button class="l2d-export" type="button" ?disabled=${disabled} @click=${run(action)}>
      ${icon(iconName, 20)}
      <span>${label}</span>
    </button>
  `;
  return html`
    <dialog class="dialog l2d-export-dialog" aria-labelledby="l2d-export-title" ${modal(close)}>
      <header class="dialog__header"><h2 id="l2d-export-title">${common(view, "export")}</h2></header>
      <div class="dialog__body">
        <h3 class="l2d-section__title">${s(view, "exports.stage")}</h3>
        ${view.stageExports()}
        <h3 class="l2d-section__title">${s(view, "exports.data")}</h3>
        <div class="l2d-export-group">
          ${
            studio.mode === "model"
              ? item(
                  "animation",
                  s(view, "exports.motion"),
                  () => void studio.exportCurrentMotion(),
                  !studio.motion || studio.motion.startsWith("custom:"),
                )
              : studio.mode === "pose"
                ? html`
                    ${item("data_object", s(view, "exports.pose"), () => studio.exportPose("pose"))}
                    ${item("animation", s(view, "exports.motion"), () => studio.exportPose("motion"))}
                    ${item("emoji_emotions", s(view, "exports.expression"), () => studio.exportPose("expression"))}
                  `
                : item("animation", s(view, "exports.motion"), () => studio.exportClip(), !studio.clip)
          }
          ${item("archive", uiText(view.locale, "media.models.labels.downloadModel"), () => view.downloadModelPackage(), view.packaging)}
        </div>
      </div>
      <footer class="dialog__actions">
        <button class="button button--text" type="button" @click=${close}>${common(view, "close")}</button>
      </footer>
    </dialog>
  `;
}
