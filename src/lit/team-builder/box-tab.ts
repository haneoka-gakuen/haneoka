// L3 — GEB
// Input: Box ownership and growth, catalogue limits and per-card editor state.
// Output: Permanent and temporary card controls with shared live stat and skill comparisons.
// Pos: [Map](../L2-2.md); My cards and its member / Snapshot editor.
// Effects/Dependencies: Confirmed card edits use BoxStore; participation applies only to the originating task; temporary edits stay in the workspace overlay until explicitly saved. Public skill details are loaded by card-editor-preview.
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import { PLANNER_ID_START } from "../../lib/team-builder/planner-data";
import { CARD_SKILL_FACETS } from "../../lib/catalog-filters";
import { matchesCardFilters, renderCardFilters } from "./card-filters";
import { plannerMetadata } from "../../lib/team-builder/planner-data";
import { cardRarityName, cardRarityRank } from "../../lib/card-rarity";
import { ptField } from "./pt-fields";
/** My cards: quick ownership entry, participation and growth, with filters and bulk edits. */
import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import type { BoxValue } from "../../lib/team-builder/sync/box-doc";
import { ownMemberChanges, ownSnapChanges, type OwnedMember, type OwnedSnap } from "../../lib/team-builder/sync/box-view";
import { iconButton, segmented } from "../ui/controls";
import { icon } from "../ui/icon";
import { modal } from "../ui/modal";
import { tile, tileMedia } from "../ui/tile";
import { cardGrowthIcons } from "../../lib/ui-marks";
import { growthStageFace } from "./growth-stage";
import "@material/web/switch/switch.js";
import type { TeamBuilder } from "../team-builder";
import { renderResourceSort, sortedCards } from "./catalog-sort";
import { chooserGroup } from "../ui/chooser-filters";
import { actionMenu } from "../ui/action-menu";
import { cardEditorPreview } from "./card-editor-preview";
import { selectionPane } from "../ui/selection-pane";
import { resourcePath } from "../../lib/resource-route";
import { isPublicReleaseServer } from "../../lib/temporary-public-routing";
import type { Locale } from "../../i18n/locales";

import { separator } from "../../lib/natural-text";
type Kind = "members" | "snaps";
interface Row {
  kind: Kind;
  id: number;
  owned: OwnedMember | OwnedSnap | undefined;
}

export function visibleCards(host: TeamBuilder): Row[] {
  const catalog = host.catalog!;
  const view = (host.boxQuickEntry ? host.persistentView : host.view)!;
  const f = host.filters;
  const kind = f.kind;
  const ids = Object.keys(kind === "members" ? catalog.data.members : catalog.data.snapshots).map(Number)
    .filter(id => !host.boxQuickEntry || id < PLANNER_ID_START);
  const owned = kind === "members" ? view.members : view.snaps;
  return sortedCards(host, kind, ids
    .filter((id) => host.boxQuickEntry || (f.show === "owned" ? owned.has(id) : f.show === "unowned" ? !owned.has(id) : true))
    .filter((id) => matchesCardFilters(host, kind, id, f)))
    .map((id) => ({ kind, id, owned: owned.get(id) }));
}

const prefix = (kind: Kind) => (kind === "members" ? "m" : "s");
function clearRequiredChanges(host: TeamBuilder) {
  return Object.entries(host.temporary.merge(host.snapshot?.entries ?? {}))
    .filter(([key, entry]) => {
      const card = /^([ms])\.([1-9]\d*)\.lock$/u.exec(key);
      if (!card || entry.v !== true) return false;
      return card[1] === "m" ? !!host.catalog?.member(Number(card[2])) : !!host.catalog?.snap(Number(card[2]));
    })
    .map(([key]) => ({ key, value: false }));
}
/** Bulk edits keep the previous values for one undo. */
function bulk(host: TeamBuilder, label: string, changes: { key: string; value: BoxValue }[], permanent = false) {
  if (!changes.length || !host.snapshot) return false;
  const previous = changes.map(({ key }) => {
    const local = permanent ? undefined : host.temporary.value(key);
    return { key, value: local === undefined ? host.snapshot!.entries[key]?.v ?? null : local };
  });
  if (!host.write(changes, permanent)) return false;
  rememberUndo(host, label, () => { host.write(previous, permanent); });
  return true;
}
/** The last bulk edit's previous values, offered while its snackbar shows. */
let undo: { notice: string; restore: () => void; store: TeamBuilder["store"]; owner: string | null | undefined; temporaryVersion: number } | null = null;
function rememberUndo(host: TeamBuilder, notice: string, restore: () => void) {
  undo = { notice, restore, store: host.store, owner: host.snapshot?.owner, temporaryVersion: host.temporary.version };
  host.notice = notice;
  host.requestUpdate();
}

export function renderUndoAction(host: TeamBuilder) {
  if (!undo || undo.notice !== host.notice || undo.store !== host.store || undo.owner !== host.snapshot?.owner || undo.temporaryVersion !== host.temporary.version) return nothing;
  const restore = undo.restore;
  return html`<button class="button button--text" type="button" @click=${() => {
    restore();
    undo = null;
    host.notice = "";
    host.requestUpdate();
  }}>${host.t("undo", "Undo")}</button>`;
}

function maxGrowth(host: TeamBuilder, row: Row): Partial<OwnedMember> {
  const catalog = host.catalog!;
  if (row.kind === "members") {
    const limits = catalog.memberLimits(row.id, null);
    return limits ? { level: limits.level, awake: limits.awake, rank: limits.rank, skill: limits.liveSkillLevel, gekisoSkill: limits.gekisoSkillLevel } : {};
  }
  const limits = catalog.snapLimits(row.id, null);
  return limits ? { level: limits.level, rank: limits.rank } : {};
}

function maxChanges(host: TeamBuilder, row: Row): { key: string; value: BoxValue }[] {
  const growth = maxGrowth(host, row);
  if (!Object.keys(growth).length) return [];
  return row.kind === "members" ? ownMemberChanges(row.id, growth) : ownSnapChanges(row.id, growth);
}

function renderCard(host: TeamBuilder, row: Row): TemplateResult {
  const catalog = host.catalog!;
  const quick = host.boxQuickEntry;
  const options = catalog.cardOptions(row.kind, row.id, quick ? null : undefined);
  if (!options) return html``;
  const owned = row.owned;
  const canParticipate = host.cardCandidateScope === "box";
  const temporary = !quick && host.temporary.has(row.kind, row.id);
  const using = !!owned && (quick || (canParticipate && owned.use));
  const toggle = () => {
    const p = prefix(row.kind);
    if (quick) host.write([{ key: `${p}.${row.id}.own`, value: !owned }], true);
    else if (owned) host.setParticipation(row.kind, [{ id: row.id, use: !owned.use }]);
  };
  const checkLabel = host.t("useInSearch", "Use for this search");
  const open = () => {
    if (quick) { toggle(); return; }
    host.editing = { kind: row.kind, cardId: row.id };
    host.requestUpdate();
  };
  return html`
    <div class=${`tb-card${owned ? "" : " is-unowned"}${using ? " is-used" : ""}${quick && owned ? " is-selected" : ""}${owned?.lock ? " is-locked" : ""}`}>
      ${tile({
        ...(owned || quick ? options : { ...options, marks: [...(options.marks ?? []), { at: "bottom-start", text: host.t("notOwned", "Not owned") }] }),
        kind: row.kind === "members" ? "member" : "support",
        label: `${quick ? host.t("showOwned", "Owned") : host.t("editGrowth", "Edit growth")}: ${options.label}`,
        onOpen: open,
      })}
      ${temporary ? html`<span class="badge badge--primary tb-card__temporary">${host.t("temporaryBadge", "Temporary")}</span>` : nothing}
      ${quick || (canParticipate && owned) ? html`<button class="tb-card__check" type="button" role="checkbox" aria-checked=${String(using)}
        aria-label=${`${quick ? host.t("showOwned", "Owned") : checkLabel}: ${options.label}`} title=${quick ? host.t("showOwned", "Owned") : checkLabel} @click=${toggle}>
        <span class="tb-card__selection" aria-hidden="true">${using ? icon("check", 16) : nothing}</span>
      </button>` : nothing}
      ${!quick && owned?.lock ? html`<span class="tb-card__lock" title=${host.t("required", "Always include")}>${icon("push_pin", 16)}</span>` : nothing}
    </div>
  `;
}

const clearing = new WeakMap<
  TeamBuilder,
  { store: TeamBuilder["store"]; owner: string | null | undefined; changes: { key: string; value: BoxValue }[] }
>();

function clearOwnershipDialog(host: TeamBuilder) {
  const pending = clearing.get(host);
  if (!pending) return nothing;
  const close = () => {
    clearing.delete(host);
    host.requestUpdate();
  };
  return html`
    <dialog ${modal(close)} class="dialog" aria-labelledby="tb-clear-ownership-title">
      <header class="dialog__header"><h2 id="tb-clear-ownership-title">${host.t("clearOwnership", "Mark all members and snapshots not owned")}</h2></header>
      <p class="dialog__body">
        ${host.t("clearOwnershipScope", "{count} owned cards. Training values, account bonuses, teams and preferences stay saved.", { count: pending.changes.length })}
      </p>
      <div class="dialog__actions">
        <button class="button button--text" type="button" @click=${close}>
          ${host.common("common.actions.cancel", "Cancel")}
        </button>
        <button
          class="button"
          type="button"
          @click=${() => {
        if (host.store === pending.store && host.snapshot?.owner === pending.owner)
          bulk(
            host,
            host.t("clearedOwnership", "Marked {count} members and snapshots not owned", {
              count: pending.changes.length,
            }),
            pending.changes,
            true,
          );
        close();
      }}
        >
          ${host.t("clearOwnershipConfirm", "Mark all not owned")}
        </button>
      </div>
    </dialog>
  `;
}

/** Owned out of released cards, overall and per rarity, for the kind on show. */
function renderCollection(host: TeamBuilder, kind: Kind) {
  const catalog = host.catalog!;
  const owned = kind === "members" ? host.persistentView!.members : host.persistentView!.snaps;
  const ids = Object.keys(kind === "members" ? catalog.data.members : catalog.data.snapshots).map(Number)
    .filter((id) => {
      const card = kind === "members" ? catalog.member(id) : catalog.snap(id);
      return card && plannerMetadata(card).active !== false;
    });
  const groups = new Map<number, { total: number; owned: number }>();
  for (const id of ids) {
    const rarity = Number((kind === "members" ? catalog.member(id) : catalog.snap(id))!.rarity);
    const group = groups.get(rarity) ?? { total: 0, owned: 0 };
    group.total += 1;
    if (owned.has(id)) group.owned += 1;
    groups.set(rarity, group);
  }
  const total = ids.length, have = ids.filter((id) => owned.has(id)).length;
  const percent = new Intl.NumberFormat(host.locale, { style: "percent", maximumFractionDigits: 0 });
  const meter = (label: unknown, value: number, max: number) => html`
    <div class="tb-collection__item">
      <span class="tb-collection__label">${label}</span>
      <span class="tb-collection__count tabular">${value} / ${max}</span>
      <span class="tb-collection__bar" role="meter" aria-valuemin="0" aria-valuemax=${max} aria-valuenow=${value}>
        <i style=${`inline-size:${max ? (100 * value) / max : 0}%`}></i>
      </span>
    </div>`;
  return html`<section class="tb-collection" aria-label=${host.t("collection", "Collection")}>
    ${meter(html`<strong>${host.t("collection", "Collection")}</strong> ${percent.format(total ? have / total : 0)}`, have, total)}
    ${[...groups].sort(([a], [b]) => cardRarityRank(b) - cardRarityRank(a)).map(([rarity, group]) => {
      const image = catalog.rarityIcon(rarity);
      return meter(image ? html`<img src=${image} alt=${cardRarityName(rarity)} height="20" />` : cardRarityName(rarity), group.owned, group.total);
    })}
  </section>`;
}

export function renderBoxTab(host: TeamBuilder): TemplateResult {
  const view = (host.boxQuickEntry ? host.persistentView : host.view)!;
  const inventory = host.persistentView!;
  const candidateScope = host.cardCandidateScope;
  const f = host.filters;
  const rows = visibleCards(host);
  const set = (patch: Partial<typeof f>) => {
    host.filters = { ...f, ...patch };
    host.requestUpdate();
  };
  const ownedRows = rows.filter((row) => row.owned);
  const participate = (use: boolean) => {
    const task = host.participationTask;
    const previous = ownedRows.map(row => ({ id: row.id, use: row.owned!.use }));
    host.setParticipation(f.kind, previous.map(row => ({ id: row.id, use })));
    const label = use ? host.t("bulkUsedDone", "{count} cards take part", { count: previous.length })
      : host.t("bulkUnusedDone", "{count} cards left out", { count: previous.length });
    rememberUndo(host, label, () => host.setParticipation(f.kind, previous, task));
  };
  const activeFilters = f.bands.length + f.characters.length + f.attributes.length + f.rarities.length + Object.values(f.facets).reduce((sum, values) => sum + values.length, 0);
  const ownedCount = f.kind === "members" ? inventory.members.size : inventory.snaps.size;
  const usedCount = [...(f.kind === "members" ? view.members : view.snaps).values()].filter((row) => row.use).length;
  const requiredCount = clearRequiredChanges(host).length;
  const compact = host.compactConditions;
  const emptyOwned = !host.boxQuickEntry && f.show === "owned" && !ownedCount;
  return html`
    <div class=${`tb-box${host.pt.showIssues && host.pt.issues.some((issue) => issue.code === "inventory") ? " pt-field--invalid" : ""}`} data-pt-field="inventory" tabindex="-1">
      
      <div class="tb-box__bar">
        <div class="tb-box__kind">${segmented({
          label: host.t("cardKind", "Card kind"),
          value: f.kind,
          grow: false,
          options: [
            { value: "members", label: `${host.t("members", "Members")} ${inventory.members.size}`, icon: "person" },
            { value: "snaps", label: `${host.t("snapshots", "Snaps")} ${inventory.snaps.size}`, icon: "photo" },
          ],
          onSelect: (kind) => {
            const presentation = kind === "members" ? "member" : "support";
            const inactive = new Set(CARD_SKILL_FACETS.filter((facet) => !(facet.kinds as readonly string[]).includes(presentation)).map((facet) => facet.key as string));
            set({kind, facets: Object.fromEntries(Object.entries(f.facets).filter(([key]) => !inactive.has(key)))});
          },
        })}</div>
        ${host.boxQuickEntry ? nothing : html`<div class="tb-box__show">${segmented({
          label: host.t("showCards", "Show"),
          value: f.show,
          grow: false,
          options: [
            { value: "owned", label: host.t("showOwned", "Owned") },
            { value: "all", label: host.t("showAll", "All") },
            { value: "unowned", label: host.t("showUnowned", "Not owned") },
          ],
          onSelect: (show) => set({ show }),
        })}</div>`}
        ${iconButton({
          icon: "filter_list",
          label: host.t("filters", "Filters"),
          toggle: true,
          pressed: host.filtersOpen,
          badge: activeFilters,
          onClick: () => {
            host.filtersOpen = !host.filtersOpen;
            host.requestUpdate();
          },
        })}
        ${compact && !host.boxQuickEntry ? nothing : html`<span class="row__spacer"></span>
        ${host.boxQuickEntry ? nothing : html`
          <button class="button button--tonal" type="button" @click=${() => host.imports.openBox()}>${icon("upload_file", 18)}${host.t("importBox", "Import")}</button>
        `}`}
      </div>
      ${host.filtersOpen
        ? html`
            <div class="surface chooser-filters tb-box__filters">${renderCardFilters(host, f, set)}${chooserGroup(host.common("common.actions.sort", "Sort"), renderResourceSort(host, f.kind))}</div>
          `
        : nothing}
      <div class="tb-box__status">
        <span class="tb-results__meta">${host.t("quickEntrySummary", "{owned} owned / {shown} shown", { owned: ownedCount, shown: rows.length })}</span>
        ${host.boxQuickEntry || !candidateScope ? nothing : html`<span class="chip chip--tonal chip--static" role="status">${candidateScope === "box"
          ? host.t("boxParticipating", "Taking part this time, {count}", { count: usedCount })
          : candidateScope === "fixed" ? host.t("farm.fixedTeam", "Fixed team")
          : host.t("scopeAll", "All cards, full growth")}</span>`}
        ${host.boxQuickEntry && f.kind === "members" && host.lastTaskTab === "build" && host.settings.scope === "box"
          ? html`<span class="tb-results__meta" role="status">${host.t("eligibleCharacters", "{count}/5 eligible characters", {
              count: Math.min(5, host.characterCount(host.engineCards().members)),
            })}</span>`
          : nothing}
        <span class="row__spacer"></span>
        ${compact ? renderTemporaryActions(host) : nothing}
        ${host.boxQuickEntry
          ? html`<button class="button button--text" type="button" ?disabled=${!rows.length}
              @click=${() => bulk(host, host.t("bulkOwned", "Marked {count} cards as owned", { count: rows.length }), rows.map((row) => ({ key: `${prefix(row.kind)}.${row.id}.own`, value: true })), true)}>
              ${icon("library_add_check", 18)}${host.t("quickOwnAll", "Select all")}</button>`
          : actionMenu({
              id: "tb-box-actions",
              label: compact ? host.common("common.actions.moreActions", "More") : host.t("bulkActions", "Edit shown cards"),
              items: [
                ...(compact
                  ? [{ label: host.t("importBox", "Import"), icon: "upload_file", run: () => host.imports.openBox() }]
                  : []),
                { label: host.t("bulkOwn", "Own all shown"), icon: "library_add_check", disabled: !rows.length,
                  run: () => bulk(host, host.t("bulkOwned", "Marked {count} cards as owned", { count: rows.length }), rows.flatMap((row) => [{ key: `${prefix(row.kind)}.${row.id}.own`, value: true }, ...(row.owned ? [] : [{ key: `${prefix(row.kind)}.${row.id}.use`, value: true }])])) },
                ...(candidateScope === "box" ? [{ label: host.t("bulkUse", "Use all"), icon: "check_box", disabled: !ownedRows.length,
                  run: () => participate(true) },
                { label: host.t("bulkUnuse", "Use none"), icon: "check_box_outline_blank", disabled: !ownedRows.length,
                  run: () => participate(false) }] : []),
                { label: host.t("bulkMax", "Full growth"), icon: "upgrade", disabled: !ownedRows.length,
                  run: () => bulk(host, host.t("bulkMaxDone", "Set {count} cards to full growth", { count: ownedRows.length }), ownedRows.flatMap((row) => maxChanges(host, row))) },
                { label: host.t("clearRequired", "Clear all required marks"), icon: "push_pin", disabled: !requiredCount,
                  run: () => {
                    const changes = clearRequiredChanges(host);
                    bulk(host, host.t("clearRequiredDone", "Cleared required marks on {count} cards", { count: changes.length }), changes);
                  } },
                { label: host.common("common.actions.export", "Export"), icon: "download", run: () => host.imports.exportJson() },
                { label: host.t("clearOwnership", "Mark all members and snapshots not owned"), icon: "remove_circle", disabled: !host.persistentView!.members.size && !host.persistentView!.snaps.size,
                  run: () => {
                    clearing.set(host, { store: host.store, owner: host.snapshot?.owner, changes: Object.entries(host.snapshot?.entries ?? {}).filter(([key, entry]) => /^[ms]\.[1-9]\d*\.own$/u.test(key) && entry.v === true).map(([key]) => ({ key, value: false })) });
                    host.requestUpdate();
                  } },
              ],
            })}
      </div>
      ${clearOwnershipDialog(host)}
      ${temporaryPicker(host)}
      ${rows.length
        ? html`<div class=${`collection collection--${f.kind === "members" ? "member" : "support"} tb-grid${host.boxQuickEntry ? " tb-grid--quick" : ""}`}>${rows.map((row) => renderCard(host, row))}</div>`
        : html`<div class="state">
            <p class="state__title">${emptyOwned ? host.t("emptyBox", "No cards yet") : host.t("noMatches", "No cards match")}</p>
            ${emptyOwned ? html`<div class="state__actions">
              <button class="button button--tonal" type="button" @click=${() => host.openRoster(true)}>${host.t("quickEntry", "Quick add")}</button>
              <button class="button button--outlined" type="button" @click=${() => host.imports.openScreenshots()}>${host.t("boxImport.screenshots", "Screenshots or screen recording")}</button>
              <button class="button button--outlined" type="button" @click=${() => host.imports.openBox()}>${host.t("importBox", "Import")}</button>
            </div>` : nothing}
          </div>`}
      ${host.boxQuickEntry ? nothing : renderCollection(host, f.kind)}
    </div>
  `;
}

export function renderTemporaryActions(host: TeamBuilder) {
  if (!host.catalog || !host.view || !host.snapshot || !host.store) return nothing;
  const open = (kind: Kind) => { host.temporaryPicker = kind; host.requestUpdate(); };
  return html`<span data-app-bar-keep>${actionMenu({
    id: "tb-temporary-actions",
    label: html`${icon("add_circle", 20)}<span class="sr-only">${host.t("temporaryCards", "Temporary cards")}</span>
      ${host.temporary.size ? html`<span class="badge">${host.temporary.size}</span>` : nothing}`,
    items: [
      { label: host.t("addTemporaryMembers", "Add temporary member"), leading: icon("person_add", 18), run: () => open("members") },
      { label: host.t("addTemporarySnaps", "Add temporary Snapshot"), leading: icon("library_add", 18), run: () => open("snaps") },
      { label: host.t("planner.newMember", "New hypothetical member"), leading: icon("person_add", 18), run: () => host.planner.editCard("members") },
      { label: host.t("planner.newSnap", "New hypothetical Snapshot"), leading: icon("library_add", 18), run: () => host.planner.editCard("snaps") },
      { label: host.t("planner.manageCards", "Manage hypothetical cards"), leading: icon("edit",18), run:()=>host.planner.open("cards") },
      { label: host.t("clearTemporaryCards", "Clear temporary cards"), leading: icon("clear_all", 18), disabled: !host.temporary.size,
        run: () => { for (const kind of ["members","snaps"] as const) for(const id of host.temporary.ids(kind)) if(!host.planner.cardById(id))host.temporary.remove(kind,id); host.refreshTemporaryView(); host.notice = host.t("temporaryCleared", "Temporary cards cleared"); } },
    ],
  })}</span>`;
}

function temporaryPicker(host: TeamBuilder) {
  const kind = host.temporaryPicker;
  if (!kind) return nothing;
  const catalog = host.catalog!;
  const close = () => {
    host.temporaryPicker = null;
    host.slotFilters = { ...host.slotFilters, query: "", bands: [], characters: [], attributes: [], rarities: [], facets: {} };
    host.slotFiltersOpen = false;
    host.requestUpdate();
  };
  const filters = { ...host.slotFilters, kind };
  const setFilters = (patch: Partial<typeof filters>) => { host.slotFilters = { ...filters, ...patch }; host.requestUpdate(); };
  const ids = sortedCards(host, kind, Object.keys(kind === "members" ? catalog.data.members : catalog.data.snapshots).map(Number)
    .filter(id => matchesCardFilters(host, kind, id, filters)));
  return selectionPane({
    id: "tb-temporary-picker",
    title: host.t(kind === "members" ? "addTemporaryMembers" : "addTemporarySnaps", kind === "members" ? "Add temporary member" : "Add temporary Snapshot"),
    closeLabel: host.common("common.actions.close", "Close"), close,
    searchLabel: host.common("common.actions.search", "Search"), filterLabel: host.t("filters", "Filters"),
    filtersOpen: host.slotFiltersOpen, toggleFilters: () => { host.slotFiltersOpen = !host.slotFiltersOpen; host.requestUpdate(); },
    query: filters.query, search: query => setFilters({ query }), filterLayout: "facets",
    filters: renderCardFilters(host, filters, setFilters),
    kind: kind === "members" ? "member" : "support",
    items: ids.map(id => ({ ...catalog.cardOptions(kind, id)!, value: String(id) })),
    selected: "",
    select: value => {
      const id = Number(value), row: Row = { kind, id, owned: (kind === "members" ? host.view!.members : host.view!.snaps).get(id) };
      if (!host.temporary.has(kind, id)) {
        const changes = row.owned ? kind === "members" ? ownMemberChanges(id, row.owned) : ownSnapChanges(id, row.owned)
          : [...maxChanges(host, row), { key: `${prefix(kind)}.${id}.use`, value: true }, { key: `${prefix(kind)}.${id}.lock`, value: false }];
        host.temporary.add(kind, id, changes);
        host.temporaryDraft = { kind, cardId: id };
        host.refreshTemporaryView();
      }
      close();
      host.editing = { kind, cardId: id };
      host.requestUpdate();
    },
    countLabel: host.t("cardCount", "{count} cards", { count: ids.length }), emptyLabel: host.t("noMatches", "No cards match"),
    preview: html``,
  });
}

const growthFields = { awk: "awake", rnk: "rank", lvl: "level", sk: "skill", gsk: "gekisoSkill" } as const;
type GrowthField = keyof typeof growthFields;
type GrowthDraft = { growth: Partial<OwnedMember>; participation?: boolean; remove?: boolean };
const cardDrafts = new WeakMap<NonNullable<TeamBuilder["editing"]>, GrowthDraft>();

/** The dialog owns its pending fields until its confirmation action succeeds. */
export function renderCardEditor(host: TeamBuilder): TemplateResult | typeof nothing {
  const editing = host.editing;
  if (!editing || !host.catalog || !host.view) return nothing;
  const catalog = host.catalog;
  const { kind, cardId } = editing;
  const options = catalog.cardOptions(kind, cardId);
  if (!options) return nothing;
  const temporary = host.temporary.has(kind, cardId);
  const draft = host.temporaryDraft?.kind === kind && host.temporaryDraft.cardId === cardId;
  const close = () => {
    if (host.temporaryDraft?.kind === kind && host.temporaryDraft.cardId === cardId) {
      host.temporaryDraft = null;
      host.removeTemporary(kind, cardId);
    }
    host.editing = null;
    host.requestUpdate();
  };
  const p = prefix(kind);
  const saved = kind === "members" ? host.view.members.get(cardId) : host.view.snaps.get(cardId);
  const form: GrowthDraft = cardDrafts.get(editing) ?? { growth: {} };
  cardDrafts.set(editing, form);
  const hasGrowth = Object.keys(form.growth).length > 0;
  const owned = !form.remove && (saved || hasGrowth) ? {
    cardId, level: null, rank: null, awake: null, skill: null, gekisoSkill: null, use: true, lock: false,
    ...saved, ...form.growth, ...(form.participation === undefined ? {} : { use: form.participation }),
  } : undefined;
  const preview = cardEditorPreview(host, owned);
  const characterId = kind === "members" ? catalog.member(cardId)?.characterId : undefined;
  const characterRequired = characterId !== undefined && !owned?.lock && [...host.view.members.values()].some(
    (row) => row.cardId !== cardId && row.lock && catalog.member(row.cardId)?.characterId === characterId,
  );
  const write = (field: GrowthField | "use" | "lock", value: number | boolean | null) => {
    form.remove = false;
    if (field === "use") form.participation = value === true;
    else if (field === "lock") form.growth.lock = value === true;
    else {
      if (typeof value === "boolean") return;
      form.growth[growthFields[field]] = value;
      if (field === (kind === "members" ? "awk" : "rnk") && typeof value === "number" && owned?.level != null) {
        const cap = (kind === "members" ? catalog.memberLimits(cardId, value) : catalog.snapLimits(cardId, value))?.levelCap;
        if (cap !== undefined && owned.level > cap) form.growth.level = cap;
      }
    }
    host.requestUpdate();
  };
  const commit = () => {
    if (host.editing !== editing) return false;
    if (form.remove) {
      if (temporary) host.removeTemporary(kind, cardId);
      else return bulk(host, host.t("removedCard", "Removed from your cards"), [{ key: `${p}.${cardId}.own`, value: false }, { key: `${p}.${cardId}.lock`, value: false }]);
      return true;
    }
    if (hasGrowth) {
      const changes = kind === "members" ? ownMemberChanges(cardId, form.growth) : ownSnapChanges(cardId, form.growth);
      if (!saved) changes.push({ key: `${p}.${cardId}.use`, value: true });
      if (!host.write(changes)) return false;
    }
    if (form.participation !== undefined) host.setParticipation(kind, [{ id: cardId, use: form.participation }]);
    return true;
  };
  const fieldKey = (field: string) => `${kind === "members" ? "m" : "s"}${cardId}.${({ awk: "awake", lvl: "level", rnk: "rank", sk: "liveSkillLevel", gsk: "gekisoSkillLevel" } as Record<string,string>)[field] ?? field}`;
  const marks = cardGrowthIcons((name) => catalog.visuals?.marks.get(name) ?? "");
  const unset = host.t("growthUnset", "Not entered");
  /** One growth stage row: the game's own stage marks where it has them, numbers otherwise. */
  const stages = (
    label: string,
    field: GrowthField,
    value: number | null,
    max: number,
    face: (stage: number) => TemplateResult,
    leading?: string,
  ) => ptField(host, fieldKey(field), html`
    <div class="tb-growth-field">
      <span class="tb-growth-field__label">
        ${leading ? html`<img class="tb-growth-field__icon" src=${leading} alt="" width="24" height="24" />` : nothing}
        <span>${label}</span>
        <output>${value === null ? unset : nothing}</output>
      </span>
      <div class="tb-stages" role="radiogroup" aria-label=${label}>
        ${Array.from({ length: max }, (_, index) => index + 1).map((stage) => html`
          <button class="tb-stage" type="button" role="radio" aria-checked=${String(value === stage)}
            @click=${() => write(field, stage)}>${face(stage)}</button>
        `)}
      </div>
    </div>
  `);
  const number = (stage: number) => html`<span class="tb-stage__number">${stage}</span>`;
  const stageFace = (action: "training" | "awakening" | "break", label: string) =>
    (stage: number) => growthStageFace(action, stage, marks, label);
  const levelField = (value: number | null, cap: number) => ptField(host, fieldKey("lvl"), html`
    <div class="tb-growth-field">
      <span class="tb-growth-field__label">
        <span>${host.t("editorPreview.terms.level", "Level")}</span>
        <output>${value === null ? unset : html`Lv.<strong>${Math.min(value, cap)}</strong> / ${cap}`}</output>
      </span>
      <div class="tb-level">
        ${iconButton({ icon: "remove", label: `${host.t("editorPreview.terms.level", "Level")} −1`, disabled: value !== null && value <= 1, onClick: () => write("lvl", Math.max(1, Math.min(cap, (value ?? 2) - 1))) })}
        <md-outlined-text-field class="tb-level__value" type="number" inputmode="numeric" min="1" max=${cap} step="1" placeholder="—" aria-label=${host.t("editorPreview.terms.level", "Level")}
          .value=${live(value === null ? "" : String(Math.min(value, cap)))}
          @input=${(event: Event) => {
            const input = event.currentTarget as MdOutlinedTextField;
            if (input.validity.valid) write("lvl", input.value === "" ? null : input.valueAsNumber);
          }}
          @change=${(event: Event) => {
            const input = event.currentTarget as MdOutlinedTextField;
            if (input.validity.badInput) {
              input.value = value === null ? "" : String(Math.min(value, cap));
              return;
            }
            const next = input.value === "" ? null : Math.max(1, Math.min(cap, Math.round(input.valueAsNumber)));
            input.value = next === null ? "" : String(next);
            write("lvl", next);
          }}></md-outlined-text-field>
        ${iconButton({ icon: "add", label: `${host.t("editorPreview.terms.level", "Level")} +1`, disabled: value !== null && value >= cap, onClick: () => write("lvl", Math.min(cap, (value ?? 0) + 1)) })}
        <md-slider class="md3-slider" min="1" max=${cap} .value=${live(Math.min(value ?? cap, cap))} aria-label=${host.t("editorPreview.terms.level", "Level")}
          @change=${(event: Event) => write("lvl", Number((event.currentTarget as HTMLInputElement).value))}></md-slider>
        <button class="button button--tonal button--small" type="button" ?disabled=${value === cap} @click=${() => write("lvl", cap)}>MAX</button>
      </div>
    </div>
  `);
  let fields: TemplateResult;
  let skills: TemplateResult;
  if (kind === "members") {
    const row = owned as OwnedMember | undefined;
    const limits = catalog.memberLimits(cardId, row?.awake ?? null)!;
    const training = host.t("editorPreview.terms.training", "Training");
    const awakening = host.t("editorPreview.terms.awakening", "Awaken");
    fields = html`
      ${stages(training, "awk", row?.awake ?? null, limits.awake, stageFace("training", training))}
      ${levelField(row?.level ?? null, limits.levelCap)}
      ${stages(awakening, "rnk", row?.rank ?? null, limits.rank, stageFace("awakening", awakening))}
    `;
    skills = html`${preview.skill("leader")}
      ${preview.skill("live", 0, stages(host.t("editorPreview.terms.liveSkill", "LIVE Skill"), "sk", row?.skill ?? null, limits.liveSkillLevel, number))}
      ${preview.skill("gekisou", 0, stages(host.t("editorPreview.terms.gekisouSkill", "GEKISO Skill"), "gsk", row?.gekisoSkill ?? null, limits.gekisoSkillLevel, number))}`;
  } else {
    const row = owned as OwnedSnap | undefined;
    const limits = catalog.snapLimits(cardId, row?.rank ?? null)!;
    const limitBreak = host.t("editorPreview.terms.limitBreak", "Limit Break");
    fields = html`${stages(limitBreak, "rnk", row?.rank ?? null, limits.rank, stageFace("break", limitBreak))}${levelField(row?.level ?? null, limits.levelCap)}`;
    skills = html`${(["support", "gekisouSupport"] as const).map(group => [0, 1].map(slot => preview.skill(group, slot)))}`;
  }
  const flag = (label: string, field: "use" | "lock", value: boolean, disabled = false) => html`
    <label class="tb-switch-row">
      <span>${label}</span>
      <md-switch ?disabled=${disabled} .selected=${live(value)} aria-label=${label}
        @change=${(event: Event) => write(field, (event.target as HTMLInputElement & { selected: boolean }).selected)}></md-switch>
    </label>
  `;
  const server = host.data?.crossServer?.owners[kind === "members" ? "members" : "snapshots"]?.[String(cardId)] ?? host.data?.identity.server;
  const details = !host.planner.cardById(cardId) && isPublicReleaseServer(server)
    ? resourcePath({ server, locale: host.locale as Locale, kind: kind === "members" ? "member-cards" : "support-cards", id: String(cardId) })
    : "";
  return html`
    <dialog ${modal(close)} class="dialog tb-editor" aria-labelledby="tb-editor-title">
      <header class="tb-editor__header">
        <span class=${`tb-editor__art tb-editor__art--${kind}`}>${tileMedia(options)}</span>
        <div class="tb-editor__heading">
          <h2 id="tb-editor-title" class="tb-editor__title" lang=${options.titleLanguage || nothing}>${options.title}</h2>
          <span class="tb-editor__subtitle">${options.subtitle}</span>
          ${temporary ? html`<span class="badge badge--primary tb-editor__state">${host.t("temporaryBadge", "Temporary")}${separator()}${host.t("temporaryLifetime", "Cleared when leaving this page")}</span>` : nothing}
          ${temporary ? nothing : html`<span class="badge badge--primary tb-editor__state">${owned ? host.t("showOwned", "Owned") : host.t("notOwned", "Not owned")}</span>`}
        </div>
        ${iconButton({ icon: "close", label: host.common("common.actions.close", "Close"), onClick: close })}
      </header>
      <div class="tb-editor__body">
        ${preview.statistics}
        <div class="tb-editor__layout">
        <section class="tb-editor__settings">
        <div class="tb-editor__fields">${fields}${preview.bonuses}</div>
        ${ptField(host, fieldKey("use"), html`<div class="tb-editor__flags">
          ${host.cardCandidateScope === "box" ? flag(host.t("useInSearch", "Use for this search"), "use", owned?.use ?? false, !owned) : nothing}
          ${flag(characterRequired ? host.t("requiredOnePerCharacter", "One required card per character") : host.t("required", "Always include"), "lock", owned?.lock ?? false, characterRequired)}
        </div>`)}
        </section>
        <div class="tb-editor__skills">${skills}</div>
        </div>
        ${preview.materials}
      </div>
      <footer class="tb-editor__actions">
        ${details ? html`<a class="button button--text" href=${details}>${host.common("common.actions.details", "Details")}</a>` : nothing}
        <button class="button button--text" type="button" @click=${() => { form.remove = false; Object.assign(form.growth, maxGrowth(host, { kind, id: cardId, owned })); host.requestUpdate(); }}>${icon("upgrade", 18)}${host.t("fullGrowth", "Full growth")}</button>
        ${saved && !draft
          ? html`<button class="button button--text button--danger" type="button" aria-pressed=${String(!!form.remove)} @click=${() => {
              form.remove = !form.remove;
              host.requestUpdate();
            }}>${form.remove ? icon("check", 18) : icon("remove_circle", 18)}${temporary ? host.t("removeTemporary", "Remove temporary card") : host.t("removeOwned", "Not owned")}</button>`
          : nothing}
        ${temporary && !draft && !host.planner.cardById(cardId) ? html`<button class="button button--text" type="button" ?disabled=${form.remove} @click=${() => { if (commit() && host.saveTemporary(kind, cardId)) close(); }}>${host.t("saveTemporary", "Save to My cards")}</button>` : nothing}
        <span class="row__spacer"></span>
        ${draft ? html`<button class="button button--text" type="button" @click=${close}>${host.common("common.actions.cancel", "Cancel")}</button>` : nothing}
        <button class="button" type="button" @click=${() => {
          if (!commit()) return;
          if (draft) {
            host.temporaryDraft = null;
            host.editing = null;
            host.notice = host.t("temporaryAdded", "Temporary card added");
            host.requestUpdate();
          } else close();
        }}>${draft ? host.t("addTemporaryConfirm", "Add temporary card") : host.t("done", "Done")}</button>
      </footer>
    </dialog>
  `;
}
