// L3 — GEB
// Input: A selected region, Arena season and league, plus an optional player.
// Output: Shared cutoff and individual point/position charts with an indexed player picker.
// Pos: [Map](L2-2.md); the Arena workspace Analysis tab.
// Effects/Dependencies: Reads saved series on entry or player selection. Requests follow the selected board's lifetime.
import { LitElement, html, nothing, type PropertyValues } from "lit";
import type { Catalog, MessageParams } from "@haneoka/i18n";
import { keyed } from "lit/directives/keyed.js";
import "@material/web/textfield/outlined-text-field.js";
import { clientText, initializeI18nClient } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import { EVENT_TRACKER_I18N_NAMESPACE } from "../i18n/namespaces";
import type { ArenaRank, ArenaSeason } from "../lib/arena";
import { ARENA_HISTORY_RANKS, arenaTimelinePath, type ArenaHistoryBoard, type ArenaTimelineDto } from "../lib/arena-history";
import { profileRegion, type RankingCardCatalog, type RankingPlayerMatchDto } from "../lib/game-records";
import { RequestScope } from "../lib/request-scope";
import { fetchJson } from "./shared/catalog";
import { renderDetailSectionHeading as heading } from "./shared/detail-section-heading";
import { rankingCardInfo } from "./shared/ranking-card-info";
import { segmented } from "./ui/controls";
import { icon } from "./ui/icon";
import { modal } from "./ui/modal";
import { rankingPosition } from "./ui/ranking-position";
import { emptyState, errorState, loadingState } from "./ui/state";
import { renderRankHistoryChart, type RankHistorySeries } from "./views/rank-history-chart";
import { arenaCutoffSeries } from "./views/arena-cutoff-comparison";
import { renderAnalysisCards } from "./views/ranking-analysis-cards";
import { renderArenaDistribution, renderArenaLineups, renderArenaTiers } from "./views/arena-insights";
import type { CardInfo } from "./views/event-card-analysis";

type Phase = "idle" | "loading" | "ready" | "error";
type Detail = "lineups" | "tiers";
type Mode = "overall" | "compare" | "player" | Detail;
const DAY = 86_400_000;

class ArenaAnalysis extends LitElement {
  static properties = {
    locale: { attribute: false },
    board: { attribute: false },
    seasons: { attribute: false },
    rankIcons: { attribute: false },
    ranks: { attribute: false },
    leagueName: { attribute: false },
    cardCatalog: { attribute: false },
    overall: { state: true },
    standings: { state: true },
    goal: { state: true },
    details: { state: true },
    detailPhases: { state: true },
    personal: { state: true },
    playerMatches: { state: true },
    selected: { state: true },
    mode: { state: true },
    metric: { state: true },
    picker: { state: true },
    query: { state: true },
    overallPhase: { state: true },
    playerPhase: { state: true },
    searchPhase: { state: true },
  };
  declare locale: Locale;
  declare board: ArenaHistoryBoard;
  declare seasons: readonly ArenaSeason[];
  declare rankIcons: Readonly<Record<number, string>>;
  declare ranks: readonly ArenaRank[];
  declare leagueName: string;
  declare cardCatalog: RankingCardCatalog | undefined;
  declare private overall: NonNullable<ArenaTimelineDto["cutoffs"]>;
  declare private standings: ArenaTimelineDto["standings"];
  declare private goal: string;
  declare private details: Partial<Record<Detail, ArenaTimelineDto>>;
  declare private detailPhases: Partial<Record<Detail, Phase>>;
  declare private personal: NonNullable<ArenaTimelineDto["player"]>;
  declare private playerMatches: RankingPlayerMatchDto[];
  declare private selected: { id: string; name: string } | undefined;
  declare private mode: Mode;
  declare private metric: "points" | "position";
  declare private picker: boolean;
  declare private query: string;
  declare private overallPhase: Phase;
  declare private playerPhase: Phase;
  declare private searchPhase: Phase;
  private readonly boardRequest = new RequestScope();
  private readonly playerRequest = new RequestScope();
  private readonly searchRequest = new RequestScope();
  private readonly detailRequests = { lineups: new RequestScope(), tiers: new RequestScope() };
  private teamLabels: Catalog | undefined;
  private readonly cardInfo: CardInfo = (kind, id) => rankingCardInfo(this.cardCatalog, this.locale, kind, id);

  constructor() {
    super();
    this.overall = [];
    this.ranks = [];
    this.rankIcons = {};
    this.leagueName = "";
    this.goal = "";
    this.details = {};
    this.detailPhases = {};
    this.personal = [];
    this.playerMatches = [];
    this.mode = "overall";
    this.metric = "points";
    this.query = "";
    this.overallPhase = "loading";
    this.playerPhase = "idle";
    this.searchPhase = "idle";
    this.picker = false;
  }

  createRenderRoot() { return this; }

  disconnectedCallback() {
    this.boardRequest.cancel();
    this.playerRequest.cancel();
    this.searchRequest.cancel();
    this.detailRequests.lineups.cancel();
    this.detailRequests.tiers.cancel();
    super.disconnectedCallback();
  }

  protected updated(changes: PropertyValues<this>) {
    if (changes.has("board") && changes.get("board")?.join("/") !== this.board.join("/")) {
      this.closePicker();
      this.playerRequest.cancel();
      this.detailRequests.lineups.cancel();
      this.detailRequests.tiers.cancel();
      this.selected = undefined;
      this.overall = [];
      this.standings = undefined;
      this.details = {};
      this.detailPhases = {};
      this.goal = "";
      this.personal = [];
      this.playerPhase = "idle";
      this.mode = "overall";
      void this.loadBoard();
    } else if (changes.has("locale") && this.mode === "lineups") {
      void this.loadDetail("lineups");
    }
  }

  private label = (key: string, fallback: string, params?: MessageParams) => {
    return clientText(this.locale, `catalog.arena.analysis.${key}`, fallback, params);
  };

  private selectMode(mode: Mode) {
    if (mode === "player" && !this.selected) {
      this.openPicker();
      return;
    }
    this.mode = mode;
    if ((mode === "lineups" || mode === "tiers") && !this.detailPhases[mode]) void this.loadDetail(mode);
  }

  private async loadDetail(detail: Detail) {
    const request = this.detailRequests[detail];
    const signal = request.begin();
    this.detailPhases = { ...this.detailPhases, [detail]: "loading" };
    try {
      const data = this.details[detail] ?? fetchJson<ArenaTimelineDto>(this.endpoint(new URLSearchParams({ detail })), { signal });
      const [result, labels] = await Promise.all([
        data,
        detail === "lineups" ? initializeI18nClient().ensure(this.locale, [EVENT_TRACKER_I18N_NAMESPACE], signal) : undefined,
        detail === "lineups" ? import("./views/event-card-analysis") : undefined,
      ]);
      if (!request.current(signal)) return;
      if (labels) this.teamLabels = labels;
      this.details = { ...this.details, [detail]: result };
      this.detailPhases = { ...this.detailPhases, [detail]: "ready" };
    } catch {
      if (request.current(signal)) this.detailPhases = { ...this.detailPhases, [detail]: "error" };
    }
  }

  private endpoint(params = new URLSearchParams()) {
    return arenaTimelinePath(this.board, params);
  }

  private async loadBoard() {
    this.overallPhase = "loading";
    const signal = this.boardRequest.begin();
    try {
      const result = await fetchJson<ArenaTimelineDto>(this.endpoint(), { signal });
      if (!this.boardRequest.current(signal)) return;
      this.overall = result.cutoffs ?? [];
      this.standings = result.standings;
      this.overallPhase = "ready";
    } catch {
      if (this.boardRequest.current(signal)) this.overallPhase = "error";
    }
  }

  private async selectPlayer(id: string, name: string) {
    this.closePicker();
    this.selected = { id, name };
    this.mode = "player";
    this.playerPhase = "loading";
    this.personal = [];
    const signal = this.playerRequest.begin();
    try {
      const result = await fetchJson<ArenaTimelineDto>(this.endpoint(new URLSearchParams({ profileId: id })), { signal });
      if (!this.playerRequest.current(signal)) return;
      this.personal = result.player ?? [];
      this.playerPhase = "ready";
    } catch {
      if (this.playerRequest.current(signal)) this.playerPhase = "error";
    }
  }

  private openPicker() {
    this.query = "";
    this.playerMatches = [];
    this.searchPhase = "idle";
    this.picker = true;
  }

  private closePicker = () => {
    this.picker = false;
    this.searchRequest.cancel();
  };

  private async find(event: Event) {
    event.preventDefault();
    const query = this.query.normalize("NFKC").trim();
    if (profileRegion(query) === this.board[0]) {
      await this.selectPlayer(query, query);
      return;
    }
    if (!query || query.length > 40) return;
    this.searchPhase = "loading";
    this.playerMatches = [];
    const signal = this.searchRequest.begin();
    try {
      const result = await fetchJson<ArenaTimelineDto>(this.endpoint(new URLSearchParams({ query })), { signal });
      if (!this.searchRequest.current(signal)) return;
      this.playerMatches = (result.matches ?? []).filter(({ profileId }) => profileId !== null && profileRegion(profileId) === this.board[0]);
      this.searchPhase = "ready";
    } catch {
      if (this.searchRequest.current(signal)) this.searchPhase = "error";
    }
  }

  private renderPicker() {
    if (!this.picker) return nothing;
    const search = this.label("findPlayer", "Find player");
    return html`<dialog class="dialog" ${modal(this.closePicker)} aria-label=${search}>
      <div class="dialog__surface">
        <header class="dialog__header"><h2>${search}</h2></header>
        <div class="dialog__body stack">
          <form class="cluster" @submit=${this.find}>
            <md-outlined-text-field type="search" name="query" required maxlength="40"
              label=${this.label("playerQuery", "Player name or ID")} .value=${this.query}
              @input=${(event: Event) => { this.query = (event.currentTarget as HTMLInputElement).value; }}>
            </md-outlined-text-field>
            <button type="submit" class="button button--tonal" ?disabled=${this.searchPhase === "loading"}>
              ${icon("search", 18)}${search}
            </button>
          </form>
          ${this.searchPhase === "loading" ? loadingState(clientText(this.locale, "common.states.loading"), { local: true })
            : this.searchPhase === "error" ? html`<p role="alert">${clientText(this.locale, "common.states.unavailable")}</p>`
            : this.searchPhase === "ready" && !this.playerMatches.length
              ? emptyState({ title: this.label("noMatches", "No matching players") }) : nothing}
          ${this.playerMatches.length ? html`<ul class="ranking-analysis__player" role="list">
            ${this.playerMatches.map((match) => html`<li><button type="button" class="state-layer"
              @click=${() => void this.selectPlayer(match.profileId!, match.name || match.profileId!)}>
              <span>${match.name || match.profileId}</span>
              <small>${rankingPosition(match.rank, `#${match.rank.toLocaleString(this.locale)}`)}</small>
            </button></li>`)}
          </ul>` : nothing}
        </div>
        <footer class="dialog__actions"><button type="button" class="button button--text" @click=${this.closePicker}>
          ${clientText(this.locale, "common.actions.close", "Close")}
        </button></footer>
      </div>
    </dialog>`;
  }

  private renderDetail(detail: Detail) {
    const phase = this.detailPhases[detail];
    if (phase === "loading" || !phase) return loadingState(clientText(this.locale, "common.states.loading"), { local: true });
    if (phase === "error") return errorState(clientText(this.locale, "common.states.unavailable"),
      clientText(this.locale, "common.actions.retry"), () => void this.loadDetail(detail));
    const view = { locale: this.locale, t: this.label };
    const result = this.details[detail];
    if (detail === "tiers" && result?.population)
      return renderArenaTiers(result.population, this.ranks, this.rankIcons, view);
    if (detail === "lineups" && result?.teams?.selected.teamCount) {
      const selected = { ...result.teams.selected, label: this.leagueName };
      const analysis = { ...result.teams, selected, boards: [selected] };
      const teamLabel = (key: string, fallback: string, params?: MessageParams) =>
        this.teamLabels?.text(`tools.eventTracker.stats.${key}`, params, fallback) ?? fallback;
      return renderArenaLineups(analysis, this.cardInfo, teamLabel, view);
    }
    return emptyState({ title: this.label(detail === "lineups" ? "noTeams" : "noPopulation",
      detail === "lineups" ? "No saved teams" : "No saved population") });
  }

  private renderChart() {
    const player = this.mode === "player";
    const position = player && this.metric === "position";
    const phase = player ? this.playerPhase : this.overallPhase;
    const pointsLabel = this.label("points", "Arena points");
    const title = position ? this.label("position", "Rank") : pointsLabel;
    const retry = () => player && this.selected
      ? void this.selectPlayer(this.selected.id, this.selected.name) : void this.loadBoard();
    if (phase === "loading") return loadingState(clientText(this.locale, "common.states.loading"), { local: true });
    if (phase === "error") return errorState(clientText(this.locale, "common.states.unavailable"),
      clientText(this.locale, "common.actions.retry"), retry);
    if (player && !this.selected) return nothing;
    const start = (player ? this.personal[0]?.[0] : this.overall[0]?.atMs) ?? 0;
    const series: RankHistorySeries[] = player ? [{
      rank: 1, label: this.selected?.name ?? "", comparison: false,
      samples: this.personal.map(([atMs, rank, points]) => ({ atMs, elapsedMs: atMs - start, score: String(position ? rank : points) })),
    }] : arenaCutoffSeries(this.overall, start);
    if (!series.some(({ samples }) => samples.some(({ score }) => score !== null)))
      return emptyState({ title: this.label("noSamples", "No saved rankings") });
    const last = this.overall.at(-1);
    const baseline = last ? this.overall.find(({ atMs }) => atMs >= last.atMs - DAY && atMs < last.atMs) : undefined;
    const score = new Intl.NumberFormat(this.locale);
    const delta = new Intl.NumberFormat(this.locale, { signDisplay: "exceptZero" });
    const spanMs = last && baseline ? last.atMs - baseline.atMs : 0;
    const unit = spanMs >= 3_600_000 ? "hour" : "minute";
    const change = this.label("changeSince", "Change over {time}", { time:
      new Intl.NumberFormat(this.locale, { style: "unit", unit, maximumFractionDigits: 1 }).format(spanMs / (unit === "hour" ? 3_600_000 : 60_000)) });
    return html`<div class="statistics-card">
      ${keyed(`${this.board.join("/")}/${this.selected?.id ?? ""}/${player ? this.metric : "overall"}`,
        renderRankHistoryChart({ locale: this.locale, series, title, label: title, position, single: player, originMs: start }))}
      ${!player && last ? renderAnalysisCards("cutoffs", ARENA_HISTORY_RANKS.flatMap((rank, index) => {
        const lp = last.scores[index], earlier = baseline?.scores[index];
        if (lp == null) return [];
        return [{
          title: rankingPosition(rank, `#${rank}`),
          metrics: [{ label: pointsLabel, value: score.format(Number(lp)) }, ...(earlier == null ? [] : [{
            label: change, value: delta.format(Number(lp) - Number(earlier)),
          }])],
        }];
      })) : nothing}
    </div>`;
  }

  render() {
    const title = this.label("title", "Ranking analysis");
    const points = this.label("points", "Arena points");
    const position = this.label("position", "Rank");
    const player = this.mode === "player";
    const detail = this.mode === "lineups" || this.mode === "tiers" ? this.mode : undefined;
    const comparison = this.mode === "compare";
    return html`<section class="ranking-statistics stack">
      <header class="statistics-card__header">
        ${heading(title, "stats")}
        ${!detail && !comparison ? html`<button class="button button--tonal" type="button" @click=${this.openPicker}>
          ${icon("search", 18)}${this.label("findPlayer", "Find player")}
        </button>` : nothing}
      </header>
      <div class="ranking-analysis__scope">
        ${segmented<Mode>({ label: title, value: this.mode, grow: false,
          options: [
            { value: "overall", label: this.label("overall", "Overall") },
            { value: "compare", label: this.label("compare", "Compare") },
            { value: "player", label: this.label("playerHistory", "Player history") },
            { value: "lineups", label: this.label("lineups", "Lineups") },
            { value: "tiers", label: this.label("tiers", "Tiers") },
          ], onSelect: (mode) => this.selectMode(mode) })}
        ${player && this.selected ? html`
          <div class="ranking-analysis__player">
            <output>${icon("person", 18)}${this.selected.name}</output>
          </div>
          ${segmented({ label: this.label("metric", "Metric"), value: this.metric, grow: false,
            options: [{ value: "points", label: points }, { value: "position", label: position }],
            onSelect: (metric) => { this.metric = metric as "points" | "position"; } })}
        ` : nothing}
      </div>
      ${detail ? this.renderDetail(detail) : comparison && this.overallPhase === "ready"
        ? keyed(this.board.join("/"), html`<arena-cutoff-comparison .locale=${this.locale} .board=${this.board}
            .seasons=${this.seasons} .samples=${this.overall}></arena-cutoff-comparison>`)
        : this.renderChart()}
      ${this.mode === "overall" && this.overallPhase === "ready" && this.standings
        ? renderArenaDistribution(this.standings, this.goal, (value) => { this.goal = value; }, { locale: this.locale, t: this.label })
        : nothing}
      ${this.renderPicker()}
    </section>`;
  }
}

if (!customElements.get("arena-analysis")) customElements.define("arena-analysis", ArenaAnalysis);
