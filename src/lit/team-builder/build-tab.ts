import { skillRoleControls } from "./skill-role-controls";
import { gekisoHelpButton } from "./gekiso-help";
import { rangeRankControl } from "./gekiso-rank";
import { farmingMode, justBaseWindow } from "./workspace-state";
import { enableManualEvent, renderManualEvent } from "./manual-event";
import { fixAction, toolLayout } from "./tool-layout";
import { songMissions } from "../../lib/catalog-filters";
import { multiSongControl, songRulesControl } from "./song-rules";
import { arenaSongView } from "../../lib/team-builder/arena";
import { boostControl, challengeCostControl } from "./boost-control";
import { assumedGrowthControls, cardScopeControl, cardScopeLabel, recordedGrowthControl, unknownGrowthControl } from "./card-input-controls";
/** Team search: goal, songs, play, candidates and constraints; results beside them. */
import { html, nothing, type TemplateResult } from "lit";
import { includeDifficulties, includeDifficultySelect } from "./song-picker";
import { live } from "lit/directives/live.js";
import "@material/web/progress/linear-progress.js";
import type { SongRef } from "../../lib/team-builder/engine/api";
import { CARD_RARITY_ORDER, cardRarityName } from "../../lib/card-rarity";
import { filterChip, iconButton, inputChip, rovingKeydown, segmented } from "../ui/controls";
import { selectionPane } from "../ui/selection-pane";
import { matchesCardFilters, renderCardFilters } from "./card-filters";
import { accordion } from "../ui/accordion";
import { icon } from "../ui/icon";
import { tileMedia } from "../ui/tile";
import { choiceField, sectionHeading } from "./catalog";
import { renderResults, searchMobileAction, teamFormation } from "./results";
import { renderScoreGoal } from "./score-goal";
import { CUSTOM_ACCURACY, type BuildSettings, type GoalKind, type LuckSamplingMode } from "./types";
import type { TeamBuilder } from "../team-builder";
import { farmingConditions, missionSummary, parseOpponents } from "./workspace-state";
import { ptField, ptFieldInvalid } from "./pt-fields";
import { MAX_GEKISO_COUNT, validGekisoCount } from "../../lib/team-builder/constraint-feasibility";
import "../room-ss-reference";

import { separator } from "../../lib/natural-text";
const GOALS = [
  { id: "score", icon: "music_note" },
  { id: "gekiso", icon: "local_fire_department" },
  { id: "power", icon: "bolt" },
  { id: "potential", icon: "auto_awesome" },
] as const;
const FREE_GOALS = GOALS.filter(goal => goal.id !== "gekiso");

export function gekisoSamplesControl(host: TeamBuilder, context: "score" | "rewards" = "score"): TemplateResult {
  const draft = host.tab === "arena" ? host.arena.draft.build : host.settings;
  const mode = context === "rewards" ? draft.ptSamplingMode : draft.gekisoSamplingMode;
  const samples = context === "rewards" ? draft.ptLuckSamples : draft.gekisoSeeds;
  const sections = context === "score" && host.searchSettings.arena?.objective === "sections";
  const expected = context === "score" && mode === "auto" && !sections;
  const title = sections ? host.t("arena.sections.sampling", "Random sampling") : host.t("pt.luckSampling", "LUCK calculation");
  return html`
    <div class="stack">
      <div class="row row--between">
        <span class="tb-field__label">${title}</span>
        ${gekisoHelpButton(host, sections ? "sections" : "luck")}
      </div>
      ${segmented({
      label: title,
      value: mode,
      options: [
        {
          value: "auto",
          label:
            context === "score" && !sections
              ? host.t("luckExpectation", "Probability expectation")
              : host.t("luckAutomaticSamples", "Automatic ({count} runs)", { count: 32 }),
        },
        { value: "manual", label: host.t("luckSimulation", "Random simulations") },
      ],
      onSelect: (value) =>
        host.updateSettings(
          context === "rewards"
            ? { ptSamplingMode: value as LuckSamplingMode }
            : {
                gekisoSamplingMode: value as LuckSamplingMode,
                ...(value === "manual" && samples <= 0 ? { gekisoSeeds: 32 } : {}),
              },
        ),
    })}
      ${
      mode === "manual" && !expected
        ? html`
            <md-outlined-text-field
              id="tb-luck-samples"
              data-tb-field
              type="number"
              min="1"
              max=${String(MAX_GEKISO_COUNT)}
              step="1"
              inputmode="numeric"
              label=${host.t("luckSimulationCount", "Simulation runs")}
              .value=${live(String(samples))}
              ?error=${host.submitted && !validGekisoCount(samples, 1)}
              @change=${(event: Event) =>
          host.updateSettings(
            context === "rewards"
              ? { ptLuckSamples: Number((event.target as HTMLInputElement).value) }
              : { gekisoSeeds: Number((event.target as HTMLInputElement).value) },
          )}
            ></md-outlined-text-field>
          `
        : nothing
    }
    </div>
  `;
}

export function missionMembersControl(host: TeamBuilder): TemplateResult {
  const s = host.searchSettings;
  const limits = host.constraintLimits();
  const total = s.minMissionMembers.reduce((sum, count) => sum + count, 0);
  const set = (index: number, value: number) => {
    const counts = [...s.minMissionMembers] as BuildSettings["minMissionMembers"];
    counts[index] = value;
    host.updateSettings({ minMissionMembers: counts });
  };
  return html`<div class="stack" id="tb-mission-members" data-tb-field tabindex="-1">
    <div class="row row--between">
      <span class="tb-field__label">${host.t("missionMembers", "GEKISO skill members")}</span>
      <span class="tb-results__meta tabular" role="status" aria-label=${host.t("missionMemberTotal", "Minimums set: {count} / 5", { count: total })}>${total} / 5</span>
      ${gekisoHelpButton(host, "members")}
    </div>
    ${([[0, "COMBO"], [2, "JUST"], [1, "LUCK"]] as const).map(([index, role]) => {
      const label = host.t("missionMemberMinimum", "{role} members (minimum)", { role });
      return html`<div class="stack stack--tight">
        <div class="row row--between">
          <span class="tb-field__label">${label}</span>
          <span class="cluster"><span class="tb-results__meta tabular">${host.t("constraintUpperBound", "Upper limit: {value}", { value: limits?.members[index] == null ? "—" : Math.min(limits.members[index]!, 5 - total + s.minMissionMembers[index]) })}</span><button class="button button--text" type="button" data-tb-role-reset ?disabled=${s.minMissionMembers[index] === 0}
            aria-label=${`${label}${separator()}${host.t("unlimitedCombo", "No minimum")}`} @click=${() => set(index, 0)}>${host.t("unlimitedCombo", "No minimum")}</button>
          </span>
        </div>
        ${segmented({
          label,
          value: s.minMissionMembers[index] ? String(s.minMissionMembers[index]) : "",
          options: [1, 2, 3, 4, 5].map(value => ({ value: String(value), label: String(value),
            disabled: value > Math.min(limits?.members[index] ?? 5, 5 - total + s.minMissionMembers[index]) })),
          onSelect: value => set(index, Number(value)),
        })}
      </div>`;
    })}
  </div>`;
}

/** Optional team requirements for GEKISO searches, folded until opened; the count shows how many apply. */
export function gekisoRequirements(host: TeamBuilder): TemplateResult {
  const s = host.searchSettings;
  const active = s.minMissionMembers.filter((count) => count > 0).length +
    Number(host.hasComboSongs() && s.minComboBonus > 1) +
    Number(host.hasMission("JustCount", s.songs) && s.justWindowMode !== "off");
  return accordion({
    id: "tb-gekiso-requirements",
    label: host.t("gekisoRequirements", "Team requirements"),
    expanded: host.expanded.has("gekiso-requirements"),
    metadata: active ? String(active) : undefined,
    onExpandedChange: (open) => {
      if (open) host.expanded.add("gekiso-requirements");
      else host.expanded.delete("gekiso-requirements");
      host.requestUpdate();
    },
    content: html`<div class="stack">${missionMembersControl(host)}${comboBonusControl(host)}${justWindowControl(host)}</div>`,
  });
}

export function gekisoSamplingAdvanced(host: TeamBuilder): TemplateResult | typeof nothing {
  const s = host.searchSettings;
  if (s.arena?.objective === "sections") return accordion({ id: "tb-section-sampling", label: host.t("arena.sections.sampling", "Random sampling"),
    expanded: host.expanded.has("section-sampling"), onExpandedChange: expanded => { if (expanded) host.expanded.add("section-sampling"); else host.expanded.delete("section-sampling"); host.requestUpdate(); },
    metadata: s.gekisoSamplingMode === "auto" ? host.t("luckAutomaticSamples", "Automatic ({count} runs)", { count: 32 }) : String(s.gekisoSeeds),
    content: gekisoSamplesControl(host) });
  return s.gekisoSamplingMode === "manual" || host.hasMission("Luck", s.songs) ? gekisoSamplesControl(host) : nothing;
}

export function comboBonusControl(host: TeamBuilder): TemplateResult | typeof nothing {
  if (!host.hasComboSongs()) return nothing;
  const s = host.searchSettings;
  const limit = host.constraintLimits()?.combo;
  return html`
    <div class="row">
      <md-outlined-text-field
        class="row__spacer"
        id="tb-combo"
        data-tb-field
        type="number"
        min="1"
        max=${String(MAX_GEKISO_COUNT)}
        step="1"
        inputmode="numeric"
        label=${host.t("openingComboMinimum", "Opening COMBO BONUS minimum")}
        prefix-text="×"
        .value=${live(s.minComboBonus === 1 ? "" : String(s.minComboBonus))}
        placeholder=${host.t("unlimitedCombo", "No minimum")}
        supporting-text=${host.t("constraintUpperBound", "Upper limit: {value}", { value: limit == null ? "—" : `×${limit}` })}
        ?error=${host.submitted && host.inputIssues().some((issue) => issue.field === "tb-combo" || issue.fields?.includes("tb-combo"))}
        @change=${(event: Event) => host.updateSettings({ minComboBonus: (event.target as HTMLInputElement).value === "" ? 1 : Number((event.target as HTMLInputElement).value) })}
      ></md-outlined-text-field>
      ${gekisoHelpButton(host, "combo")}
    </div>
  `;
}

export function justWindowControl(host: TeamBuilder): TemplateResult | typeof nothing {
  const s = host.searchSettings;
  if (!host.hasMission("JustCount", s.songs)) return nothing;
  const percent = s.justWindowUnit === "percent";
  const value = percent ? s.justWindowPercent : s.justWindowMs;
  const limit = host.constraintLimits()?.justMs;
  const base = justBaseWindow(host.data);
  const upper = limit == null ? "—" : limit === 0 ? host.common("common.states.unavailable", "Unavailable") : percent && base ? `+${Math.floor((limit / base - 1) * 100)}%` : `±${limit} ms`;
  const t = (key: string, fallback: string) => host.t(`justCoverage.${key}`, fallback);
  const issue = () => host.submitted && host.inputIssues().some(issue => issue.field === "tb-just-coverage" || issue.fields?.includes("tb-just-coverage"));
  const duration = (key: "justDurationSeconds" | "justContinuousSeconds", label: string) => html`<md-outlined-text-field
    type="number" min="0" step="0.1" suffix-text="s" label=${label}
    .value=${live(s[key] ? String(s[key]) : "")} placeholder=${host.t("unlimitedCombo", "No minimum")}
    ?error=${issue()} @change=${(event: Event) => host.updateSettings({ [key]: Number((event.target as HTMLInputElement).value) })}></md-outlined-text-field>`;
  return html`
    <div class="stack">
      <div class="row row--between">
        <span class="tb-field__label">${t("title", "JUST window coverage")}</span>
        ${gekisoHelpButton(host, "just")}
      </div>
      ${segmented({ label: t("title", "JUST window coverage"), value: s.justWindowMode,
        options: [{ value: "off", label: t("off", "Unrestricted") }, { value: "partial", label: t("partial", "Partial coverage") }, { value: "steady", label: t("steady", "Sustained window") }],
        onSelect: mode => host.updateSettings({ justWindowMode: mode,
          ...(mode !== "off" && !value ? percent ? { justWindowPercent: 100 } : base ? { justWindowMs: base * 2 } : {} : {}) }) })}
      ${s.justWindowMode === "off" ? nothing : html`
      ${segmented({
      label: host.t("justWindowUnit", "JUST window unit"),
      value: s.justWindowUnit,
      options: [
        { value: "percent", label: "+%" },
        { value: "ms", label: "±ms" },
      ],
      onSelect: (unit) => {
        const base = justBaseWindow(host.data ?? null);
        host.updateSettings({
          justWindowUnit: unit as BuildSettings["justWindowUnit"],
          ...(unit === "ms"
            ? { justWindowMs: s.justWindowMs }
            : base && s.justWindowMs > 0
              ? { justWindowPercent: Math.max(0, (s.justWindowMs / base - 1) * 100) }
              : { justWindowPercent: 0 }),
        });
      },
    })}
      <md-outlined-text-field
        id="tb-just-window"
        data-tb-field
        type="number"
        min="0"
        max=${String(MAX_GEKISO_COUNT)}
        step=${percent ? "100" : "0.1"}
        inputmode="numeric"
        label=${percent ? host.t("justWindowPercent", "JUST window increase (minimum)") : host.t("justWindow", "Ideal JUST tap window")}
        prefix-text=${percent ? "+" : "±"}
        suffix-text=${percent ? "%" : "ms"}
        .value=${live(value === 0 ? "" : String(value))}
        placeholder=${host.t("unlimitedCombo", "No minimum")}
        supporting-text=${host.t("constraintUpperBound", "Upper limit: {value}", { value: upper })}
        ?error=${host.submitted && host.inputIssues().some((issue) => issue.field === "tb-just-window" || issue.fields?.includes("tb-just-window"))}
        @change=${(event: Event) =>
        host.updateSettings(
          percent
            ? { justWindowPercent: Number((event.target as HTMLInputElement).value) }
            : { justWindowMs: Number((event.target as HTMLInputElement).value) },
        )}
      ></md-outlined-text-field>
      ${s.justWindowMode === "partial" ? html`<div class="stack" id="tb-just-coverage" data-tb-field tabindex="-1">
        <md-outlined-text-field type="number" min="0" max="100" step="1" suffix-text="%"
          label=${t("minimumCoverage", "Minimum note coverage")} .value=${live(s.justCoveragePercent ? String(s.justCoveragePercent) : "")}
          placeholder=${t("oneNote", "At least one note")} ?error=${issue()}
          @change=${(event: Event) => host.updateSettings({ justCoveragePercent: Number((event.target as HTMLInputElement).value) })}></md-outlined-text-field>
        ${accordion({id: "tb-just-duration", label: t("duration", "Coverage duration"), expanded: host.expanded.has("just-duration"),
          onExpandedChange: expanded => { if (expanded) host.expanded.add("just-duration"); else host.expanded.delete("just-duration"); host.requestUpdate(); },
          content: html`<div class="stack">${duration("justDurationSeconds", t("minimumDuration", "Minimum total duration"))}${duration("justContinuousSeconds", t("minimumContinuous", "Minimum continuous duration"))}</div>` })}
      </div>` : nothing}`}
    </div>
  `;
}

export function placementControl(host: TeamBuilder): TemplateResult {
  const s = host.searchSettings;
  const set = (patch: Partial<BuildSettings>) => host.updateSettings(patch);
  const missions = (song: SongRef) => {
    const row = host.catalog!.song(song.songId);
    return songMissions(s.arena ? arenaSongView(row, s.arena) : row);
  };
  return html`
    <div id="tb-placement" class="stack" tabindex="-1">
      <div class="row row--between"><span class="tb-field__label">${host.t("gekisoPlacements", "Scoring placements")}</span>${gekisoHelpButton(host, "placements")}</div>
      ${segmented({
    label: host.t("placementMode", "Placement basis"),
    value: s.gekisoPlacementMode,
    options: [
      { value: "rank", label: host.t("placementRank", "Specified placement") },
      { value: "opponents", label: host.t("placementOpponents", "Opponent scores") },
    ],
    onSelect: (gekisoPlacementMode) => set({ gekisoPlacementMode }),
  })}
      ${
    s.gekisoPlacementMode === "rank"
      ? rangeRankControl(host, s.gekisoRanks, (range, rank) => {
          const gekisoRanks = [...s.gekisoRanks] as BuildSettings["gekisoRanks"];
          gekisoRanks[range] = rank;
          set({ gekisoRanks });
        })
      : html`
          <p class="supporting-text">${host.t("opponentScoresHelp", "Enter up to four scores for each section, separated by spaces.")}</p>
          <div class="tb-number-grid">
            ${[0, 1, 2].map(
              (range) => html`
                <div class="stack">
                  <md-outlined-text-field
                    label=${`${host.t("gekisoRange", "Range {n}", { n: range + 1 })} ${missionSummary([...new Set(s.songs.map((song) => missions(song)[range]!))])}`}
                    placeholder="1200000 1500000"
                    .value=${live(s.gekisoOpponents[range])}
                    ?error=${host.submitted && parseOpponents(s.gekisoOpponents).invalid[range]}
                    @change=${(event: Event) => {
                      const next = [...s.gekisoOpponents] as BuildSettings["gekisoOpponents"];
                      next[range] = (event.target as HTMLInputElement).value;
                      set({ gekisoOpponents: next });
                    }}
                  ></md-outlined-text-field>
                  <span class="tb-results__meta">
                    ${parseOpponents(s.gekisoOpponents).ranges[range]!.length ? host.t("opponentCount", "{count} opponents", { count: parseOpponents(s.gekisoOpponents).ranges[range]!.length }) : host.t("emptyOpponentRank", "1st place (no opponents entered)")}
                  </span>
                </div>
              `,
            )}
          </div>
        `
  }
    </div>
  `;
}

function goalText(host: TeamBuilder, goal: GoalKind): string {
  switch (goal) {
    case "score":
      return host.t("goalScore", "Live score");
    case "gekiso":
      return host.t("goalGekiso", "GEKISO score");
    case "event":
      return host.t("goalEvent", "Event rewards");
    case "plan":
      return host.t("goalPlan", "Event resource plan");
    case "power":
      return host.t("goalPower", "Highest power");
    case "potential":
      return host.t("goalPotential", "Songless potential");
  }
}

export function songList(
  host: TeamBuilder,
  songs: SongRef[],
  change: (songs: SongRef[]) => void,
  single = false,
  allowedSongIds?: number[],
  fieldId = "tb-songs",
  allowedCharts?: readonly SongRef[],
  options?: { context?: string; title?: string; expandDifficulties?: boolean; challengeEventId?: number; songRules?: ReturnType<TeamBuilder["songRules"]> | null; showMissions?: boolean; showAttribute?: boolean; removable?: boolean; poolAction?: TemplateResult | typeof nothing; compact?: boolean; compactShowDifficulty?: boolean },
): TemplateResult {
  const catalog = host.catalog!;
  const activeRules = () => options?.songRules === null ? undefined : options?.songRules ?? (host.tab === "arena" ? host.arena.rule : host.songRules());
  const rules = activeRules();
  const showMissions = options?.showMissions ?? ((host.tab !== "arena" && host.searchSettings.goal === "gekiso") || (host.tab === "pt" && host.settings.rewardMode === "recommendation" && host.searchSettings.ptMode === "gekiso"));
  const available = (song: SongRef) =>
    (!allowedSongIds || allowedSongIds.includes(song.songId)) &&
    (options?.challengeEventId === undefined || catalog.songVisible(song.songId, options.challengeEventId)) &&
    (!allowedCharts || allowedCharts.some((ref) => ref.songId === song.songId && ref.difficulty === song.difficulty)) &&
    catalog.difficultyRows(song.songId).some((row) => Number(row.difficulty) === song.difficulty);
  const open = (event: Event) => {
    host.songPicker = {
      songs: songs.map((song) => ({ ...song })),
      context: options?.context ?? `${host.tab}:${host.searchSettings.goal}:${single ? "single" : allowedSongIds ? "restricted" : "songs"}${host.tab === "arena" ? `:${host.arena.draft.leagueId}` : ""}`,
      single, expandDifficulties: options?.expandDifficulties ?? !single, recommend: !single && fieldId === "tb-songs",
      query: "", filtersOpen: false, bands: [], attributes: [], gekisouTypes: [], difficulty: 3,
      allowedSongIds, challengeEventId: options?.challengeEventId,
      allowedCharts: allowedCharts ? [...allowedCharts] : undefined, songRules: activeRules(),
      title: options?.title, change, opener: event.currentTarget as HTMLButtonElement,
    };
    host.requestUpdate();
  };
  const poolAction = options?.poolAction ?? nothing;
  const extraDifficulties = !single && poolAction !== nothing ? includeDifficultySelect(host, host.songDifficultyCeiling, (through) => {
    host.setSongPickerPreferences(host.songDifficulties, through);
    if (through !== null && songs.length) change(includeDifficulties(host, songs, through, available));
  }) : nothing;
  if (options?.compact) {
    const song = songs[0];
    const trigger = html`
      <button class="tb-condition-summary__open tb-songs__add" type="button" @click=${open}>
        ${song ? html`<span class="tb-song__art">${tileMedia({ ...catalog.songOptions(song.songId, song.difficulty), marks: [] })}</span>`
          : icon("library_music", 20)}
        <span class="tb-condition-summary__text">
          <strong lang=${song ? catalog.songTitleLanguage(song.songId) : host.locale}>${song ? catalog.songTitle(song.songId) : host.t("addSongs", "Choose songs")}</strong>
          ${song && (options.compactShowDifficulty !== false || !available(song)) ? html`<span>
            ${options.compactShowDifficulty !== false ? catalog.difficultyLabel(song.songId, song.difficulty) : nothing}
            ${songs.length > 1 ? ` +${songs.length - 1}` : nothing}
            ${!available(song) ? host.t("unavailable", "Unavailable") : nothing}</span>` : nothing}
        </span>
        ${icon("chevron_right", 20)}
      </button>`;
    return html`<div id=${fieldId} data-tb-field tabindex="-1">
      ${poolAction === nothing ? trigger : html`
        <div class="row row--wrap tb-quick-song-actions">${poolAction}${trigger}</div>
        ${extraDifficulties}
      `}
    </div>`;
  }
  return html`
    <div class="tb-songs" id=${fieldId} data-tb-field tabindex="-1">
      <div class="row row--between row--wrap tb-input-summary">
        <span class="tb-results__meta">
          ${host.t("chartCount", "{count} charts", { count: songs.filter(available).length })}
        </span>
        <div class="row row--wrap tb-song-actions">
        ${poolAction}
        <button
          class="button button--tonal tb-songs__add"
          type="button"
          @click=${open}
        >
          ${icon("add", 18)}${songs.length ? host.t("editSongs", "Change songs") : host.t("addSongs", "Choose songs")}
        </button>
        </div>
      </div>
      ${extraDifficulties}
      ${
        songs.length
          ? html`
              <div class="tb-songs__list" role="region" aria-label=${host.t("songs", "Songs")} tabindex="0">
                ${songs.map(
                  (song, index) => {
                    const attribute = options?.showAttribute
                      ? catalog.challengeMusicType(song.songId, options.challengeEventId) || Number(catalog.song(song.songId).musicType)
                      : 0;
                    const attributeIcon = attribute ? catalog.attributeIcon(attribute) : "";
                    return html`
                      <div class="list-item list-item--two-line tb-song">
                        <span class="list-item__leading tb-song__art">
                          ${tileMedia({ ...catalog.songOptions(song.songId, song.difficulty, catalog.challengeMusicType(song.songId, options?.challengeEventId)), marks: [] })}
                        </span>
                        <span class="list-item__body">
                          <strong class="list-item__headline clamp-1" lang=${catalog.songTitleLanguage(song.songId)}>${catalog.songTitle(song.songId)}</strong>
                          <span class=${attributeIcon ? "list-item__supporting row" : "list-item__supporting"}>
                            ${attributeIcon ? html`<img src=${attributeIcon} width="18" height="18" alt=${catalog.attributeName(attribute)} decoding="async" />` : nothing}
                            ${catalog.difficultyLabel(song.songId, song.difficulty)}${showMissions ? `${separator()}${missionSummary(songMissions(rules ? arenaSongView(catalog.song(song.songId), rules) : catalog.song(song.songId)))}` : ""}${!available(song) ? `${separator()}${host.t("unavailable", "Unavailable")}` : ""}
                          </span>
                        </span>
                        ${options?.removable !== false ? html`<span class="list-item__trailing">
                          ${iconButton({ icon: "close", label: host.common("common.actions.remove", "Remove"), onClick: () => change(songs.filter((_, at) => at !== index)) })}
                        </span>` : nothing}
                      </div>
                    `;
                  },
                )}
              </div>
            `
          : nothing
      }
    </div>
  `;
}

function manageEventsButton(host: TeamBuilder) {
  return html`<button class="button button--text" type="button" @click=${() => host.planner.open("events")}>${host.t("planner.manageEvents", "Manage events")}</button>`;
}

export function eventSectionHeading(host: TeamBuilder, options: { icon: string; label: string }) {
  return html`<div class="row row--between row--wrap">${sectionHeading(options)}${manageEventsButton(host)}</div>`;
}

/** The newest event that has started; upcoming catalogue-only events stay listed above it. */
export function latestStartedEvent<T extends { event: { startAt: number | null } }>(events: readonly T[], now = Date.now()): T | undefined {
  return events.find(({ event }) => event.startAt !== null && event.startAt <= now) ?? events[0];
}

export function eventSection(host: TeamBuilder, s = host.searchSettings, options: { rulesOnly?: boolean; manageInHeading?: boolean } = {}): TemplateResult {
  const catalog = host.catalog!;
  const events = catalog.events();
  const set = (patch: Partial<BuildSettings>) => host.updateSettings(patch);
  const manualAllowed = !options.rulesOnly && host.tab === "pt" && s.goal !== "plan";
  const manual = manualAllowed && s.manualEventEnabled;
  const latest = latestStartedEvent(events);
  const followLatest = latest !== undefined && !manual &&
    (host.settings.eventId === null || host.settings.eventLatestSeen !== latest.id);
  const eventId = followLatest ? latest.id : host.settings.eventId ?? null;
  const editable = eventId !== null && !manual && host.planner.events.some(event => event.id === eventId);
  if (followLatest && (host.settings.eventId !== latest.id || host.settings.eventLatestSeen !== latest.id))
    queueMicrotask(() => set({ eventId: latest.id, eventLatestSeen: latest.id }));
  return html`
    <md-outlined-select
      id="tb-event"
      data-tb-field
      label=${host.t("event", "Event")}
      .value=${live(manual ? "manual" : String(eventId ?? ""))}
      @change=${(e: Event) => {
        const value = (e.target as HTMLInputElement).value;
        if (value === "manual") enableManualEvent(host);
        else set({ eventId: Number(value), eventLatestSeen: latest?.id ?? null, manualEventEnabled: false, rewardMode: s.goal === "plan" ? "plan" : farmingMode(host.settings.farming) });
      }}
    >
      ${!events.length ? html`<md-select-option value="" disabled><div slot="headline">${host.t("manualEvent.choose", "Choose an event")}</div></md-select-option>` : nothing}
      ${manualAllowed ? html`<md-select-option value="manual"><div slot="headline">${host.t("manualEvent.manual", "Manual setup")}</div></md-select-option>` : nothing}
      ${events.map(
        (row) => html`
          <md-select-option value=${String(row.id)}>
            ${
              row.serverMark
                ? html`
                    <img
                      slot="start"
                      src=${row.serverMark.image}
                      alt=${row.serverMark.label}
                      title=${row.serverMark.label}
                      width="18"
                      height="18"
                    />
                  `
                : nothing
            }
            <div slot="headline">${row.name}</div>
          </md-select-option>
        `,
      )}
    </md-outlined-select>
    ${!options.manageInHeading || editable ? html`<div class="cluster">
      ${options.manageInHeading ? nothing : manageEventsButton(host)}
      ${editable ? html`<button class="button button--text" type="button" @click=${() => host.planner.editEvent(eventId)}>${host.t("planner.edit", "Edit")}</button>` : nothing}
    </div>` : nothing}
    ${manual ? renderManualEvent(host) : nothing}
  `;
}

export function useChallengeSongsButton(host: TeamBuilder, ids: readonly number[], change: (songs: SongRef[]) => void, single = false) {
  return useEventSongPoolButton(host, ids, change, host.t("useChallengeSongs", "Use challenge songs"), "swords", single);
}

export function useTrialSongsButton(host: TeamBuilder, ids: readonly number[], change: (songs: SongRef[]) => void) {
  return useEventSongPoolButton(host, ids, change, host.t("useTrialSongs", "Use trial songs"), "flag");
}

function useEventSongPoolButton(host: TeamBuilder, ids: readonly number[], change: (songs: SongRef[]) => void,
  label: string, glyph: "swords" | "flag", single = false) {
  if (!ids.length) return nothing;
  const catalog = host.catalog!;
  return html`
    <button class="button button--text" type="button" @click=${() => {
      const difficulties = single ? host.songDifficulties : host.songPoolDifficulties;
      const songs = [...new Set(ids)].flatMap(songId => catalog.difficultyRows(songId)
        .filter(difficulty => difficulties.includes(Number(difficulty.difficulty)))
        .map(difficulty => ({ songId, difficulty: Number(difficulty.difficulty) })));
      change(songs);
    }}>${glyph === "flag" ? icon("flag", 18) : icon("swords", 18)}${label}</button>
  `;
}

export function playConditions(host: TeamBuilder, s = host.searchSettings): TemplateResult {
  const key = `play-${host.tab}-${host.tab === "build" ? host.buildMode : s.goal}`;
  return accordion({
    id: `tb-${key}`,
    label: host.t("playJudgements", "Play judgements"),
    supportingText: s.playMode === "ap" ? host.t("playAp", "All Perfect") : host.t("playCustom", "Custom"),
    leading: icon("piano", 20),
    expanded: host.expanded.has(key),
    onExpandedChange: (expanded) => {
      if (expanded) host.expanded.add(key);
      else host.expanded.delete(key);
      host.requestUpdate();
    },
    content: html`
      <div class="stack">${playSection(host, s)}</div>
    `,
  });
}

export function playSection(
  host: TeamBuilder,
  s = host.searchSettings,
  set = (patch: Partial<BuildSettings>) => host.updateSettings(patch),
): TemplateResult {
  const slider = (label: string, key: "great" | "good" | "miss", max: number) => html`
    <div class="tb-field">
      <span class="tb-field__label">
        ${label}
        <output>${s[key]}%</output>
      </span>
      <md-slider
        class="md3-slider"
        labeled
        min="0"
        max=${max}
        step="1"
        .value=${s[key]}
        aria-label=${label}
        @change=${(e: Event) => set({ [key]: Number((e.target as HTMLInputElement).value) } as Partial<BuildSettings>)}
      ></md-slider>
    </div>
  `;
  const missEvery = html`
    <md-outlined-text-field
      class="tb-miss-every"
      type="number"
      min="0"
      step="1"
      inputmode="numeric"
      label=${host.t("missEvery", "Miss every N notes")}
      .value=${String(s.missEvery || "")}
      placeholder="0"
      @change=${(e: Event) => set({ missEvery: Math.max(0, Math.floor(Number((e.target as HTMLInputElement).value) || 0)) })}
    ></md-outlined-text-field>
  `;
  return html`
    <div class="row row--between row--wrap">
      ${segmented({
        label: host.t("playJudgements", "Play judgements"),
        value: s.playMode,
        options: [
          { value: "ap", label: host.t("playAp", "All Perfect"), icon: "workspace_premium" },
          { value: "custom", label: host.t("playCustom", "My accuracy"), icon: "tune", disabled: !CUSTOM_ACCURACY },
        ],
        onSelect: (playMode) => set({ playMode }),
      })}
      ${CUSTOM_ACCURACY ? gekisoHelpButton(host, "playJudgements") : nothing}
    </div>
    ${s.goal === "score" ? html`<div class="tb-field">
      <span class="tb-field__label">${host.t("frameRate", "Game frame rate (FPS)")}</span>
      ${segmented({
        label: host.t("frameRate", "Game frame rate (FPS)"),
        value: String(s.frameRate),
        options: [30, 60, 90, 120].map(value => ({ value: String(value), label: String(value) })),
        onSelect: value => set({ frameRate: Number(value) as BuildSettings["frameRate"] }),
      })}
    </div>` : nothing}
    ${
      s.goal === "gekiso"
        ? html`
            <div class="tb-sliders">
              ${
                s.playMode === "custom"
                  ? html`
                      ${slider("GREAT", "great", 40)}${missEvery}
                    `
                  : nothing
              }
              ${
                host.hasMission("JustCount", s.songs)
                  ? html`
                      <div class="tb-field">
                        <div class="row row--between"><span class="tb-field__label">
                          JUST
                          <output>${s.just}%</output>
                        </span>${gekisoHelpButton(host, "accuracy")}</div>
                        <md-slider
                          class="md3-slider"
                          labeled
                          min="0"
                          max="100"
                          step="1"
                          .value=${s.just}
                          aria-label="JUST"
                          @change=${(e: Event) => set({ just: Number((e.target as HTMLInputElement).value) })}
                        ></md-slider>
                      </div>
                    `
                  : nothing
              }
            </div>
          `
        : s.playMode === "custom"
          ? html`
              <div class="tb-sliders">
                ${slider("GREAT", "great", 40)}${slider("GOOD", "good", 20)}${slider("MISS", "miss", 20)}${missEvery}
              </div>
            `
          : nothing
    }
  `;
}

export function renderCandidates(host: TeamBuilder): TemplateResult {
  const s = host.searchSettings;
  const activity = host.tab === "pt";
  const fixed = host.liveFixedTeam;
  const catalog = host.catalog!;
  const view = host.view!;
  const set = (patch: Partial<BuildSettings>) => host.updateSettings(patch);
  const cards = host.engineCards();
  const toggleIn = (list: number[], value: number) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  const fixedMembers = [
    ...new Set([
      ...(s.scope === "box" && !fixed
        ? [...view.members.values()].filter((row) => row.use && row.lock).map((row) => row.cardId)
        : []),
      ...s.bindings.map(([id]) => id),
      ...(s.leader === null ? [] : [s.leader]),
      ...s.required.members,
    ]),
  ];
  const fixedSnaps = [
    ...new Set([
      ...(s.scope === "box" && !fixed
        ? [...view.snaps.values()].filter((row) => row.use && row.lock).map((row) => row.cardId)
        : []),
      ...s.bindings.flatMap(([, id]) => (id === null ? [] : [id])),
      ...s.required.snaps,
    ]),
  ];
  const required = fixedMembers.length + fixedSnaps.length;
  const addRequired = (kind: "members" | "snaps", excluded = false) => html`
    <div class="tb-field">
      <span class="tb-field__label">${excluded
        ? host.t(kind === "members" ? "excludedMembers" : "excludedSnaps", kind === "members" ? "Excluded members" : "Excluded Snapshots")
        : host.t(kind === "members" ? "requiredMembers" : "requiredSnaps", kind === "members" ? "Required members" : "Required snaps")}</span>
      <div class="cluster">
        <button class="button button--text button--small" type="button" @click=${() => {
          host.requiredPicker = excluded ? null : kind;
          host.excludedPicker = excluded ? kind : null;
          host.requestUpdate();
        }}>
          ${icon("add", 18)}${host.t("add", "Add card")}
        </button>
        ${excluded && s.theoreticalExcluded[kind].length ? html`<button class="button button--text button--small" type="button"
          @click=${() => set({ theoreticalExcluded: { ...s.theoreticalExcluded, [kind]: [] } })}>${host.t("clearAll", "Clear")}</button>` : nothing}
      </div>
      ${excluded ? html`<div class="cluster">${s.theoreticalExcluded[kind].map(id => inputChip(catalog.cardName(kind, id),
        host.common("common.actions.remove", "Remove"), () => set({ theoreticalExcluded: { ...s.theoreticalExcluded,
          [kind]: s.theoreticalExcluded[kind].filter(card => card !== id) } })))}</div>` : nothing}
    </div>
  `;
  const fixedChip = (kind: "members" | "snaps", id: number) =>
    s.required[kind].includes(id)
      ? inputChip(catalog.cardName(kind, id), host.common("common.actions.remove", "Remove"), () =>
          set({ required: { ...s.required, [kind]: s.required[kind].filter((item) => item !== id) } }),
        )
      : html`<span class="tb-chip">${catalog.cardName(kind, id)}</span>`;
  const ownedMembers = cards.members.map((row) => row.cardId);
  const bands = Object.keys(catalog.data.bands)
    .map(Number)
    .filter((id) => catalog.bandName(id));
  const content = html`
    <div class="stack">
      <div class="tb-field">
        <span class="tb-field__label">${host.t("cardAttribute", "Card attribute")}</span>
        <div class="cluster">
          ${[1, 2, 3, 4, 5].map((id) => filterChip({ label: catalog.attributeName(id), image: catalog.attributeIcon(id) || undefined, selected: s.attributes.includes(id), onToggle: () => set({ attributes: toggleIn(s.attributes, id) }) }))}
        </div>
      </div>
      ${
        host.tab !== "arena"
          ? html`
              <div class="tb-field">
        <span class="tb-field__label">${host.t("memberBand", "Member band")}</span>
        <div class="cluster">
          ${bands.map((id) => filterChip({ label: catalog.bandName(id), image: catalog.bandIcon(id) || undefined, selected: s.bands.includes(id), onToggle: () => set({ bands: toggleIn(s.bands, id) }) }))}
        </div>
      </div>
            `
          : nothing
      }
      <div class="tb-field">
        <span class="tb-field__label">${host.t("minRarity", "Minimum rarity")}</span>
        ${segmented({
          label: host.t("minRarity", "Minimum rarity"),
          value: String(s.minRarity),
          options: [
            { value: "0", label: host.common("common.states.all", "All") },
            ...CARD_RARITY_ORDER.slice(1).map((rarity) => ({ value: String(rarity), label: `${cardRarityName(rarity)}+` })),
          ],
          onSelect: (value) => set({ minRarity: Number(value) }),
        })}
      </div>
      ${addRequired("members")}${s.noSnaps ? nothing : addRequired("snaps")}
      ${s.scope === "theoretical" ? html`${addRequired("members", true)}${s.noSnaps ? nothing : addRequired("snaps", true)}` : nothing}
      ${choiceField({
        type: "select",
        label: host.t("leader", "Leader"),
        value: s.leader === null ? "auto" : String(s.leader),
        options: [
          { value: "auto", label: host.t("leaderAuto", "Best leader (automatic)") },
          ...ownedMembers.map(id => ({
            value: String(id),
            label: `${catalog.cardName("members", id)}${separator()}${catalog.characterName(catalog.member(id)?.characterId ?? 0)}`,
          })),
        ],
        onSelect: value => set({ leader: value === "auto" ? null : Number(value) }),
      })}
      <label class="tb-check">
        <md-checkbox
          touch-target="wrapper"
          .checked=${live(s.noSnaps)}
          @change=${(e: Event) => set({ noSnaps: (e.target as HTMLInputElement).checked })}
        ></md-checkbox>
        <span>${host.t("noSnaps", "No snaps")}</span>
      </label>
      ${
        activity
          ? html`
              ${ptField(
                host,
                "minBonus",
                html`
                  <md-outlined-text-field
                    type="number"
                    min="0"
                    supporting-text=${host.t("constraintUpperBound", "Upper limit: {value}", { value: host.constraintLimits()?.eventBonus == null ? "—" : `${host.constraintLimits()!.eventBonus}%` })}
                    step="5"
                    .error=${ptFieldInvalid(host, "minBonus")}
                    label=${host.t("minBonus", "Minimum event bonus (%)")}
                    .value=${live(s.minBonus === null ? "" : String(s.minBonus))}
                    @change=${(e: Event) => {
                      const raw = (e.target as HTMLInputElement).value;
                      set({ minBonus: raw === "" ? null : Number(raw) });
                    }}
                  ></md-outlined-text-field>
                `,
              )}
            `
          : nothing
      }
      ${
        s.bindings.length
          ? html`
              <ul class="pt-bindings">
                ${s.bindings.map(
                  ([member, snap], index) => html`
                    <li>
                      <span>
                        ${catalog.cardName("members", member)} →
                        ${snap === null ? host.t("noSnap", "No snap") : catalog.cardName("snaps", snap)}
                      </span>
                      ${iconButton({ icon: "close", label: host.common("common.actions.remove", "Remove"), onClick: () => set({ bindings: s.bindings.filter((_, at) => at !== index) }) })}
                    </li>
                  `,
                )}
              </ul>
            `
          : nothing
      }
      ${
        activity && s.rewardMode !== "plan"
          ? nothing
          : html`
              <div class="row row--wrap">
                ${choiceField({
                  type: "select",
                  label: host.t("resultCount", "Results"), value: String(s.k),
                  options: [1,3,5,10,15,20].map(k => ({value: String(k), label: String(k)})),
                  onSelect: value => set({k: Number(value)}),
                })}
              </div>
            `
      }
    </div>
  `;
  return html`
    <section class="surface stack" id="tb-cards" data-tb-field tabindex="-1">
      ${sectionHeading({ icon: "style", label: host.t("scope", "Cards") })}
      ${cardScopeControl(host, s, set)}
      ${
        activity && s.rewardMode !== "plan" && s.scope === "box"
          ? html`
              <span class="tb-results__meta">
                ${host.t("manualGrowth", "Recorded growth for owned cards; full growth for unowned cards")}
              </span>
            `
          : nothing
      }
      ${
        activity && s.rewardMode !== "plan" && s.scope === "box"
          ? html`
              ${recordedGrowthControl(host, farmingConditions(s.farming).requireGrowth ? "required" : s.unknownPolicy,
                value => host.updateFarming(value === "required" ? { requireGrowth: true } : { requireGrowth: false, unknownPolicy: value }))}
            `
          : nothing
      }
      ${host.classicLayout && s.scope === "box" && (!activity || s.rewardMode === "plan")
        ? unknownGrowthControl(host, s.unknownPolicy, unknownPolicy => set({ unknownPolicy })) : nothing}
      <div class="row row--between tb-input-summary">
        <span class="tb-results__meta">
          ${host.t("candidateSummary", "{members} member cards / {snaps} Snapshots", { members: cards.members.length, snaps: cards.snaps.length })}${required ? `${separator()}${host.t("requiredCount", "{count} fixed", { count: required })}` : ""}
        </span>
        ${
          !view.members.size
            ? html`
                <button class="button button--tonal" @click=${() => host.setTab("box")}>
                  ${host.t("enterCards", "Enter cards")}
                </button>
              `
            : nothing
        }
      </div>
      ${
        required && !fixed
          ? html`
              <div class="cluster">
                ${fixedMembers.map((id) => fixedChip("members", id))}${fixedSnaps.map((id) => fixedChip("snaps", id))}
              </div>
            `
          : nothing
      }
      ${fixed && s.scope === "theoretical" ? nothing : accordion({
        id: "tb-candidates",
        className: "tb-accordion",
        leading: icon("tune", 20),
        label: host.t("candidates", "Cards and limits"),
        metadata: s.scope === "theoretical" && (s.theoreticalExcluded.members.length || s.theoreticalExcluded.snaps.length)
          ? host.t("excludedCount", "{count} excluded", { count: s.theoreticalExcluded.members.length + s.theoreticalExcluded.snaps.length }) : undefined,
        content: html`${!host.classicLayout && s.scope === "box" && (!activity || s.rewardMode === "plan")
          ? unknownGrowthControl(host, s.unknownPolicy, unknownPolicy => set({ unknownPolicy })) : nothing}
          ${fixed ? nothing : activity ? ptField(host, "constraints", content) : content}`,
        expanded: host.expanded.has("candidates"),
        onExpandedChange: (expanded) => {
          if (expanded) host.expanded.add("candidates");
          else host.expanded.delete("candidates");
          host.requestUpdate();
        },
      })}
      ${s.scope === "box" && !(activity && s.rewardMode === "plan") ? accordion({
        id: "tb-assumed-growth",
        className: "tb-accordion",
        leading: icon("upgrade", 20),
        label: host.t("assume.title", "Assumed upgrades"),
        metadata: s.assumeGrowth ? host.t("assume.on", "On") : undefined,
        content: assumedGrowthControls(host, s, set),
        expanded: host.expanded.has("assumed-growth"),
        onExpandedChange: (expanded) => {
          if (expanded) host.expanded.add("assumed-growth");
          else host.expanded.delete("assumed-growth");
          host.requestUpdate();
        },
      }) : nothing}
    </section>
    ${requiredPicker(host)}
  `;
}

/** Adds and removes this search's required cards; the pane stays open for several. */
function requiredPicker(host: TeamBuilder): TemplateResult | typeof nothing {
  const excluded = host.excludedPicker !== null;
  const kind = host.excludedPicker ?? host.requiredPicker;
  if (!kind) return nothing;
  const catalog = host.catalog!;
  const s = host.searchSettings;
  const close = () => {
    host.requiredPicker = null;
    host.excludedPicker = null;
    host.slotFilters = { ...host.slotFilters, query: "", bands: [], characters: [], attributes: [], rarities: [], facets: {} };
    host.slotFiltersOpen = false;
    host.requestUpdate();
  };
  const filters = { ...host.slotFilters, kind };
  const setFilters = (patch: Partial<typeof filters>) => {
    host.slotFilters = { ...filters, ...patch };
    host.requestUpdate();
  };
  const owned = kind === "members" ? host.view!.members : host.view!.snaps;
  const ids = (s.scope === "theoretical" ? Object.keys(kind === "members" ? catalog.data.members : catalog.data.snapshots).map(Number) : [...owned.keys()])
    .filter((id) => matchesCardFilters(host, kind, id, filters))
    .sort((a, b) => b - a);
  return selectionPane({
    id: excluded ? "tb-excluded-picker" : "tb-required-picker",
    title: excluded ? host.t(kind === "members" ? "excludedMembers" : "excludedSnaps", kind === "members" ? "Excluded members" : "Excluded Snapshots")
      : host.t(kind === "members" ? "requiredMembers" : "requiredSnaps", kind === "members" ? "Required members" : "Required snaps"),
    closeLabel: host.common("common.actions.close", "Close"),
    close,
    searchLabel: host.common("common.actions.search", "Search"),
    filterLabel: host.t("filters", "Filters"),
    filtersOpen: host.slotFiltersOpen,
    toggleFilters: () => {
      host.slotFiltersOpen = !host.slotFiltersOpen;
      host.requestUpdate();
    },
    query: filters.query,
    search: (value) => setFilters({ query: value }),
    filterLayout: "facets",
    filters: renderCardFilters(host, filters, setFilters),
    kind: kind === "members" ? "member" : "support",
    items: ids.map((id) => ({ ...catalog.cardOptions(kind, id)!, value: String(id) })),
    selected: "",
    selectedValues: new Set((excluded ? s.theoreticalExcluded : s.required)[kind].map(String)),
    select: (value) => {
      const id = Number(value);
      const current = host.searchSettings;
      if (excluded) {
        const adding = !current.theoreticalExcluded[kind].includes(id);
        const list = adding ? [...current.theoreticalExcluded[kind], id] : current.theoreticalExcluded[kind].filter(card => card !== id);
        const required = { ...current.required, [kind]: adding ? current.required[kind].filter(card => card !== id) : current.required[kind] };
        if (adding && kind === "snaps") required.members = [...new Set([...required.members,
          ...current.bindings.filter(([, snap]) => snap === id).map(([member]) => member)])];
        host.updateSettings({ theoreticalExcluded: { ...current.theoreticalExcluded, [kind]: list }, required,
          ...(adding ? { leader: kind === "members" && current.leader === id ? null : current.leader,
            bindings: current.bindings.filter(([member, snap]) => kind === "members" ? member !== id : snap !== id) } : {}),
        });
      } else {
        const adding = !current.required[kind].includes(id);
        const list = adding ? [...current.required[kind], id] : current.required[kind].filter(card => card !== id);
        host.updateSettings({ required: { ...current.required, [kind]: list },
          ...(adding ? { theoreticalExcluded: { ...current.theoreticalExcluded, [kind]: current.theoreticalExcluded[kind].filter(card => card !== id) } } : {}),
        });
      }
    },
    countLabel: host.t("cardCount", "{count} cards", { count: ids.length }),
    emptyLabel: host.t("noMatches", "No cards match"),
    preview: html``,
  });
}

export function renderBuildTab(host: TeamBuilder, leading?: TemplateResult): TemplateResult {
  const s = host.searchSettings;
  const catalog = host.catalog!;
  const free = host.tab === "build" && !host.classicLayout;
  const liveSearch = host.tab === "live" && !host.classicLayout;
  const fixed = host.liveFixedTeam;
  const fixedSlots = fixed?.members.flatMap((member, slot) =>
    member === null ? [] : [{ member, snap: fixed.snaps[slot] ?? null, slot }]) ?? [];
  const streamlined = free || liveSearch;
  const showQuick = liveSearch || free && (!host.hasTaskResults || host.stale);
  const goals = host.classicLayout ? GOALS : FREE_GOALS;
  const selectGoal = (goal: GoalKind) => {
    const tab = goal === "gekiso" ? "live" : "build";
    if (tab !== host.tab) {
      host.buildMode = "automatic";
      host.setTab(tab, { keepPanel: true });
    }
    if (goal !== "gekiso") host.updateSettings({ goal });
  };
  const challengeSongs =
    s.eventId === null ? [] : host.catalog!.challengeSongs(s.eventId).map((row) => row.liveMusicId);
  const challenge =
    s.goal === "event" ? s.route === "challenge" : (s.goal === "score" || s.goal === "power") && s.challengeRules;
  const allowedSongIds = challenge
    ? challengeSongs
    : s.goal === "event" || s.goal === "plan"
      ? host.catalog!.normalEventSongIds(s.manualEventEnabled ? null : s.eventId)
      : undefined;
  const set = (patch: Partial<BuildSettings>) => host.updateSettings(patch);
  const planMode = s.goal === "plan" ? host.resourcePlanMode(s.eventId) : null;
  const normalPlan = planMode?.kind === "normal" ? planMode : null;
  const trialPlan = normalPlan ? host.trialSettlementScope(s.eventId) : null;
  const trialChart = s.planTrialChart?.eventId === s.eventId ? s.planTrialChart?.chart : undefined;
  const needsSongs =
    s.goal === "score" ||
    s.goal === "gekiso" ||
    s.goal === "plan" ||
    (s.goal === "event" && s.route !== "skip") ||
    (s.goal === "power" && s.powerSong);
  const prerequisite = streamlined && host.inputIssues().find(issue => issue.field === "tb-cards");
  const next = prerequisite && (prerequisite.rosterFix === "add"
    ? { label: host.t("addCards", "Add cards"), run: () => { host.rosterEntryOpen = true; host.requestUpdate(); } }
    : fixAction(host, prerequisite));
  const quickSongs = () => songList(host, streamlined || s.goal === "power" ? s.songs : host.settings.songs, songs => {
    set({ songs });
    if (host.compactConditions && host.conditionsOpen) host.closeConditions();
  }, s.goal === "power", allowedSongIds, "tb-songs", undefined, { compact: true });
  const primarySongs = !host.classicLayout && !challenge && needsSongs && !streamlined;
  const quickInputs = () => html`
    ${needsSongs ? quickSongs() : nothing}
    ${fixed ? nothing : html`<div class="tb-free-roster">
      ${icon("style", 20)}
      <span class="tb-condition-summary__text">
        <strong>${cardScopeLabel(host, s)}</strong>
        <span>${host.t("freeCardCount", "{cards} cards, {characters}/5 characters", {
          cards: s.scope === "box" ? host.view!.members.size : host.engineCards().members.length,
          characters: Math.min(5, host.characterCount(host.engineCards().members)),
        })}</span>
      </span>
    </div>`}
    ${liveSearch ? html`
      <div class="stack" id="tb-live-team">
        ${fixed ? html`
          ${sectionHeading({ icon: "groups", label: host.t("farm.fixedTeam", "Fixed team") })}
          ${teamFormation(host, fixedSlots, fixedSlots.findIndex(({ slot }) => slot === fixed.leader), false)}
        ` : nothing}
        <div class="cluster">
          ${fixed ? html`
            <button class="button button--tonal" id="tb-live-team-edit" type="button" ?disabled=${host.running}
              @click=${() => host.openLiveTeamEditor(fixed)}>${icon("edit", 18)}${host.t("liveFormation.edit", "Edit lineup")}</button>
            <button class="button button--text" type="button" ?disabled=${host.running}
              @click=${() => host.updateSettings({ liveFormation: null })}>${host.t("liveFormation.clear", "Clear fixed lineup")}</button>
          ` : nothing}
          <button class="button ${fixed ? "button--text" : "button--tonal"}" id="tb-live-team-load" type="button"
            ?disabled=${host.running || !s.songs.length} @click=${() => {
              host.closeConditions();
              host.liveTeamPickerOpen = true;
              host.requestUpdate();
            }}>${icon("bookmarks", 18)}${host.t("liveFormation.load", "Load a saved team")}</button>
        </div>
      </div>
    ` : nothing}
    ${liveSearch && referenceCharts.length ? ssReference() : nothing}
  `;
  const referenceCharts = host.tab === "live" && s.goal === "gekiso"
    ? s.songs.filter(song => catalog.songVisible(song.songId) &&
        catalog.difficultyRows(song.songId).some(row => Number(row.difficulty) === song.difficulty))
    : [];
  const ssReference = () => html`
    <room-ss-reference
      .charts=${referenceCharts.map(song => ({
        song,
        identity: catalog.songIdentity(song.songId),
        language: catalog.songTitleLanguage(song.songId),
        label: `${catalog.songTitle(song.songId)}${separator(host.locale)}${catalog.difficultyLabel(song.songId, song.difficulty)}`,
      }))}
      .sources=${host.releaseSources}
      locale=${host.locale}
      panel-id="team-room-ss-reference"
    ></room-ss-reference>`;
  const songsSection = () => html`${needsSongs
          ? html`
              <section class="surface stack">
                ${sectionHeading({ icon: "library_music", label: challenge ? host.t("planChallengeSongs", "Challenge songs") : s.goal === "plan" ? host.t("planNormalSongs", "Normal-live songs") : host.t("songs", "Songs"), count: s.songs.length || undefined })}
                ${free || primarySongs ? nothing : songList(host, s.goal === "power" ? s.songs : host.settings.songs, (songs) => set({ songs }),
                  s.goal === "power", allowedSongIds, "tb-songs", undefined, {
                    challengeEventId: challenge ? s.eventId ?? undefined : undefined,
                    poolAction: challenge && !s.manualEventEnabled
                      ? useChallengeSongsButton(host, challengeSongs, (songs) => set({ songs: s.goal === "power" ? songs.slice(0, 1) : songs }), s.goal === "power")
                      : nothing,
                  })}
                ${referenceCharts.length ? ssReference() : nothing}
                ${multiSongControl(host)}
              ${songRulesControl(host)}
              </section>
            `
          : nothing}`;
  return toolLayout(
    host,
    () => html`
      ${leading ?? nothing}
      ${streamlined && host.compactConditions && !showQuick ? html`<section class="tb-free-inputs">${quickInputs()}</section>` : nothing}
      ${
        host.tab === "build" || host.tab === "live"
          ? html`
              <section class="surface stack">
                ${sectionHeading({ icon: "flag", label: host.t("goal", "Goal") })}
                ${host.classicLayout ? html`<div
                  class="cluster tb-goals"
                  role="radiogroup"
                  aria-label=${host.t("goal", "Goal")}
                  @keydown=${rovingKeydown(
                    goals.map(({ id }) => id as GoalKind),
                    s.goal,
                    selectGoal,
                  )}
                >
                  ${goals.map(
                    ({ id, icon: name }) => html`
                      <button
                        class="chip"
                        type="button"
                        role="radio"
                        aria-checked=${String(s.goal === id)}
                        tabindex=${s.goal === id ? "0" : "-1"}
                        @click=${() => selectGoal(id)}
                      >
                        ${icon(s.goal === id ? "check" : name, 18)}<span class="chip__label">${goalText(host, id)}</span>
                      </button>
                    `,
                  )}
                </div>` : host.tab === "build" ? segmented({
                  label: host.t("goal", "Goal"),
                  value: s.goal === "gekiso" ? "score" : s.goal,
                  grow: true,
                  options: goals.map(({ id }) => ({ value: id as GoalKind, label: goalText(host, id) })),
                  onSelect: (goal) => selectGoal(goal as GoalKind),
                }) : nothing}
                ${
                  s.goal === "score" || s.goal === "gekiso"
                    ? renderScoreGoal(host, s, set)
                    : nothing
                }
                ${
                  s.goal === "gekiso"
                    ? html`
                        ${host.classicLayout
                          ? html`${missionMembersControl(host)} ${skillRoleControls(host)} ${comboBonusControl(host)} ${justWindowControl(host)} ${placementControl(host)}`
                          : html`${placementControl(host)} ${gekisoRequirements(host)} ${skillRoleControls(host)}`}
                      `
                    : nothing
                }
                ${
                  s.goal === "potential"
                    ? segmented({
                        label: host.t("window", "Reference window"),
                        value: String(s.window),
                        options: [60, 120, 180].map((window) => ({ value: String(window), label: `${window} s` })),
                        onSelect: (value) => set({ window: Number(value) }),
                      })
                    : nothing
                }
                ${
                  s.goal === "power"
                    ? html`
                        <label class="tb-check">
                          <md-checkbox
                            touch-target="wrapper"
                            .checked=${live(s.powerSong)}
                            @change=${(e: Event) => set({ powerSong: (e.target as HTMLInputElement).checked })}
                          ></md-checkbox>
                          <span>${host.t("powerSong", "Include a song's type and tag bonus")}</span>
                        </label>
                      `
                    : nothing
                }
                ${s.goal === "score" || s.goal === "gekiso" ? playConditions(host, s) : nothing}
                ${s.goal === "gekiso" ? gekisoSamplingAdvanced(host) : nothing}
                ${liveSearch ? html`${multiSongControl(host)}${songRulesControl(host)}` : nothing}
              </section>
            `
          : nothing
      }
      ${host.classicLayout || liveSearch ? nothing : songsSection()}
      ${
        host.tab === "build" && host.classicLayout && s.goal !== "plan"
          ? html`
              <section class="surface stack">
                ${eventSectionHeading(host, { icon: "event", label: host.t("event", "Event") })}
                ${eventSection(host, s, { manageInHeading: true })}
                ${s.goal === "score" || s.goal === "power" ? html`
                  <label class="tb-check">
                    <md-checkbox
                      touch-target="wrapper"
                      .checked=${live(s.challengeRules)}
                      @change=${(event: Event) => set({ challengeRules: (event.target as HTMLInputElement).checked })}
                    ></md-checkbox>
                    <span>${host.t("challengeRules", "Challenge live rules (event parameter bonus)")}</span>
                  </label>
                ` : nothing}
              </section>
            `
          : nothing
      }
      ${
        s.goal === "plan"
          ? html`
              <section class="surface stack">
                ${sectionHeading({ icon: "cycle", label: host.t("planSetup", "Resource plan") })}
                ${eventSectionHeading(host, { icon: "event", label: host.t("event", "Event") })}
                ${eventSection(host, s, { manageInHeading: true })}
                ${normalPlan ? html`
                  ${trialPlan ? html`<label class="tb-check">
                    <md-checkbox touch-target="wrapper" .checked=${Boolean(s.planIncludeTrial)}
                      @change=${(event: Event) => set({ planIncludeTrial: (event.target as HTMLInputElement).checked })}></md-checkbox>
                    <span>${host.t("routeTrial", "Trial LIVE")}</span>
                  </label>
                  ${s.planIncludeTrial ? html`
                    ${songList(host, trialChart ? [trialChart] : [], ([chart]) =>
                      set({ planTrialChart: chart ? { eventId: s.eventId!, chart } : undefined }), true,
                      host.trialFarmingTracks(s.eventId).map(track => track.liveMusicId), "tb-plan-trial-songs", undefined,
                      { challengeEventId: s.eventId ?? undefined, context: `plan:trial:${s.eventId}`, showMissions: false, showAttribute: true, songRules: null })}
                    ${boostControl(host, s.planTrialBoostsPerLive ?? 1, planTrialBoostsPerLive => set({ planTrialBoostsPerLive }), trialPlan.boosts, true)}
                  ` : nothing}` : host.usesTrialSettlement(s.eventId) ? html`<span class="tb-results__meta">
                    ${host.t("rewardPlan.trialRewardsUnavailable", "Trial PT and badge data unavailable")}
                  </span>` : nothing}
                  ${normalPlan.itemsKnown ? segmented({
                    label: host.t("farm.reward", "Prioritize"), value: s.planMeasure,
                    options: [
                      { value: "points", label: "PT" },
                      { value: "items", label: host.t("rewardPlan.badges", "Badges") },
                    ],
                    onSelect: planMeasure => set({ planMeasure }),
                  }) : nothing}
                ` : nothing}
                ${playConditions(host, s)}
                <span class="tb-results__meta">
                  ${host.t("farm.memory", "Character / song memory bonuses")}: ${host.t("farm.included", "Included")}
                </span>
                <div class=${normalPlan ? "stack" : "tb-number-grid"}>
                  <md-outlined-text-field
                    id="tb-plan-budget" data-tb-field
                    type="number"
                    min="0" step="1"
                    label=${host.t("planBudget", "Boosts to spend")}
                    .value=${live(String(s.planBudget))}
                    @change=${(e: Event) => set({ planBudget: Math.max(0, Number((e.target as HTMLInputElement).value) || 0) })}
                  ></md-outlined-text-field>
                  ${normalPlan && trialPlan && s.planIncludeTrial ? html`<span class="tb-field__label">${host.t("routeLive", "Normal LIVE")}</span>` : nothing}
                  ${boostControl(host, s.planBoostsPerLive, (planBoostsPerLive) => set({ planBoostsPerLive }), undefined, !!normalPlan)}
                  ${planMode?.kind === "challenge" ? html`<md-outlined-text-field
                    type="number"
                    min="0"
                    label=${host.t("planStartCp", "Challenge points now")}
                    .value=${live(String(s.planStartingCp))}
                    @change=${(e: Event) => set({ planStartingCp: Math.max(0, Number((e.target as HTMLInputElement).value) || 0) })}
                  ></md-outlined-text-field>` : nothing}
                </div>
                ${planMode?.kind === "challenge" ? html`
                  ${challengeCostControl(host, s.challengePoints, challengePoints => set({ challengePoints }))}
                  <span class="tb-field__label">${host.t("planChallengeSongs", "Challenge songs")}</span>
                  ${songList(host, host.settings.planChallengeSongs, (planChallengeSongs) => set({ planChallengeSongs }),
                    false, challengeSongs, "tb-challenge-songs", undefined,
                    { challengeEventId: s.eventId ?? undefined, poolAction: useChallengeSongsButton(host, challengeSongs, (planChallengeSongs) => set({ planChallengeSongs })) })}
                ` : nothing}
              </section>
            `
          : nothing
      }
      ${renderCandidates(host)}
      ${host.classicLayout ? songsSection() : nothing}
    `,
    renderBuildRun(host, !fixed, fixed ? undefined : next || undefined),
    renderResults(host, { empty: streamlined ? html`<div class="surface state" role="status">
      <p class="state__title">${host.running ? host.t("searching", "Searching teams") : host.t("noTeamsYet", "No teams yet")}</p>
    </div>` : undefined }),
    { mobileAction: streamlined ? undefined : searchMobileAction(host),
      primaryInputs: streamlined && (!host.compactConditions || showQuick) ? quickInputs() : primarySongs ? quickSongs() : undefined },
  );
}

export function renderBuildRun(host: TeamBuilder, showTimeLimit = true, next?: { label: string; run: () => void }): TemplateResult {
  const s = host.searchSettings,
    progress = host.progress;
  const total = host.tab === "challenge" && host.challenge.total.selected ? host.challenge.total : null;
  const resumable = total ? total.resumable : host.resumable;
  const budget = total ? total.budgetSeconds : host.searchBudgetSeconds;
  const resumeAction = !resumable ? "start" : s.timeLimit === null ? "verify" : budget === s.timeLimit ? "extend" : "start";
  const proof = progress?.proof;
  const totalProgress = total?.runningProgress;
  let status = host.computationStatus();
  if (totalProgress) status = host.t("provenChartProgress", "Charts proven {done}/{total}", totalProgress);
  else if (proof && progress) {
    const counts = { done: progress.done, total: progress.total };
    if (proof.unit === "charts")
      status = host.t("provenChartProgress", "Charts proven {done}/{total}", counts);
    else if (proof.unit === "shards")
      status = host.t("provenShardProgress", "Search parts proven {done}/{total}", counts);
    if (proof.checkedTeams !== undefined)
      status += separator() + host.t("teamChecks", "{count} team checks", {
        count: new Intl.NumberFormat(host.locale).format(proof.checkedTeams),
      });
  }
  return html`
    <div class="tb-run">
      ${
        showTimeLimit
          ? html`
              ${choiceField({
                type: "select",
                label: host.t("timeLimit", "Time limit"), value: String(s.timeLimit ?? 0),
                options: [3,5,15,60,0].map(limit => ({value: String(limit), label: limit
                  ? host.t("secondsShort", "{count} s", {count: limit}) : host.t("noLimit", "Until proven")})),
                onSelect: value => host.updateSettings({timeLimit: Number(value) || null}),
              })}
            `
          : nothing
      }
      ${
        host.hasTaskResults
          ? html`
              <button
                class="button button--text tb-run__results"
                @click=${() => host.querySelector(".tb-results-column")?.scrollIntoView({ block: "start" })}
              >
                ${host.t("viewResults", "View results")}
              </button>
            `
          : nothing
      }
      ${
        host.taskKind === "build" || host.taskKind === "challenge-total"
          ? html`
              <button
                class="button button--tonal button--full tb-run__button"
                type="button"
                data-search-action="cancel"
                @click=${() => host.cancel()}
              >
                ${icon("stop", 18)}${host.common("common.actions.cancel", "Cancel")}
              </button>
              <span role="status">${status}</span>
              <md-linear-progress
                .value=${totalProgress?.total ? totalProgress.done / totalProgress.total : progress?.total ? progress.done / progress.total : 0}
                ?indeterminate=${!totalProgress && !proof && !progress?.done}
                aria-label=${host.t("searching", "Searching teams")}
              ></md-linear-progress>
            `
          : next && !host.running ? html`<button class="button button--full tb-run__button" type="button" @click=${next.run}>${next.label}</button>` : html`
              <button
                class="button button--full tb-run__button"
                type="button"
                data-search-action=${resumeAction}
                ?disabled=${host.running}
                @click=${() => void host.run(resumeAction === "extend" ? "extend" : resumeAction === "verify")}
              >
                ${
                  host.running
                    ? host.t("sc.busy", "Another calculation is running")
                    : host.submitted && host.inputIssues().length
                      ? host.t("fixConditions", "Adjust {count} conditions", { count: host.inputIssues().length })
                    : resumable && s.timeLimit !== null
                      ? host.t("search.extend", "Search another {count} s", { count: s.timeLimit })
                    : resumeAction === "verify"
                      ? host.t("search.verify", "Continue until optimal")
                      : host.liveFixedTeam
                        ? html`${icon("calculate", 20)}${host.t("liveFormation.score", "Calculate GEKISO score")}`
                        : (total ? total.stale : host.stale)
                        ? host.t("rerun", "Search again")
                        : html`
                            ${icon("search", 20)}${total?.trial ? host.t("challenge.allTrial", "Calculate all trial songs")
                              : total ? host.t("challenge.runTotal", "Calculate song total")
                              : host.tab === "pt" ? (s.goal === "plan" ? host.t("farm.planRun", "Calculate resource plan") : s.route === "skip" ? host.t("farm.skipRun", "Recommend skip team") : host.t("farm.run", "Recommend songs and teams"))
                              : host.t("findTeams", "Find teams")}
                          `
                }
              </button>
              ${resumable && resumeAction !== "verify" && !(host.submitted && host.inputIssues().length)
                ? html`<button type="button" class="button button--text" data-search-action="verify"
                    ?disabled=${host.running} @click=${() => void host.run(true)}>${host.t("search.verify", "Continue until optimal")}</button>` : nothing}
            `
      }
    </div>
  `;
}
