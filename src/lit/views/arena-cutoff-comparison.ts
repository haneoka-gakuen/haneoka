// L3 — GEB
// Input: Current Arena board history and available season and league choices.
// Output: Two cutoff series aligned to time since the start of each season.
// Pos: [Map](../L2-2.md); Arena analysis comparison.
// Effects/Dependencies: Reads the selected comparison board's saved timeline.
import { separator } from "../../lib/natural-text";
import { html, LitElement, nothing } from "lit";
import { keyed } from "lit/directives/keyed.js";
import type { ArenaSeason } from "../../lib/arena";
import { ARENA_HISTORY_RANKS, arenaTimelinePath, type ArenaCutoffPoint, type ArenaHistoryBoard, type ArenaTimelineDto } from "../../lib/arena-history";
import { RequestScope } from "../../lib/request-scope";
import { clientText } from "../../i18n/client";
import { fetchJson } from "../shared/catalog";
import { arenaRankName } from "../shared/arena-rule";
import { renderDetailSectionHeading as heading } from "../shared/detail-section-heading";
import { historySelect } from "../ui/history-select";
import { emptyState, errorState, loadingState } from "../ui/state";
import { renderRankHistoryChart, type RankHistorySeries } from "./rank-history-chart";

export function arenaCutoffSeries(points: readonly ArenaCutoffPoint[], startAt: number, label = "", comparison = false): RankHistorySeries[] {
  const samples = points.filter(({ atMs }) => atMs >= startAt);
  return ARENA_HISTORY_RANKS.map((rank, index) => ({
    rank, label, comparison,
    samples: samples.map(({ atMs, scores }) => ({ atMs, elapsedMs: atMs - startAt, score: scores[index] ?? null })),
  }));
}

class ArenaCutoffComparison extends LitElement {
  static properties = {
    locale: {},
    board: { attribute: false },
    seasons: { attribute: false },
    samples: { attribute: false },
    selection: { state: true },
    compared: { state: true },
    phase: { state: true },
  };

  declare locale: string;
  declare board: ArenaHistoryBoard;
  declare seasons: readonly ArenaSeason[];
  declare samples: readonly ArenaCutoffPoint[];
  declare private selection?: [season: string, band: string];
  declare private compared: readonly ArenaCutoffPoint[];
  declare private phase: "loading" | "ready" | "error";
  private readonly requests = new RequestScope();

  constructor() {
    super();
    this.compared = [];
    this.phase = "loading";
  }

  createRenderRoot() { return this; }

  protected firstUpdated() {
    const season = this.choices().find(({ seasonId }) => String(seasonId) === this.board[1]) ?? this.choices().at(-1);
    if (season) this.chooseSeason(String(season.seasonId));
  }

  disconnectedCallback() {
    this.requests.cancel();
    super.disconnectedCallback();
  }

  private label(key: string, fallback: string) {
    return clientText(this.locale, `catalog.arena.analysis.${key}`, fallback);
  }

  private leagues(season: ArenaSeason) {
    return season.leagues.filter(({ bandId }) =>
      String(season.seasonId) !== this.board[1] || String(bandId) !== this.board[2]);
  }

  private choices() {
    return this.seasons.filter((season) => this.leagues(season).length > 0);
  }

  private chooseSeason(seasonId: string) {
    const season = this.choices().find(({ seasonId: id }) => String(id) === seasonId);
    if (!season) return;
    const leagues = this.leagues(season);
    const league = leagues.find(({ bandId }) => String(bandId) === this.board[2]) ?? leagues[0];
    if (league) void this.load(seasonId, String(league.bandId));
  }

  private async load(season: string, band: string) {
    this.selection = [season, band];
    this.phase = "loading";
    this.compared = [];
    const signal = this.requests.begin();
    try {
      const timeline = await fetchJson<ArenaTimelineDto>(arenaTimelinePath([this.board[0], season, band]), { signal });
      if (!this.requests.current(signal)) return;
      this.compared = timeline.cutoffs ?? [];
      this.phase = "ready";
    } catch {
      if (!this.requests.current(signal)) return;
      this.phase = "error";
    }
  }

  private chart() {
    if (!this.selection) return emptyState({ title: this.label("noComparison", "No comparison boards") });
    if (this.phase === "loading") return loadingState(clientText(this.locale, "common.states.loading"), { local: true });
    if (this.phase === "error") return errorState(clientText(this.locale, "common.states.unavailable"),
      clientText(this.locale, "common.actions.retry"), () => void this.load(...this.selection!));
    const [season, band] = this.selection;
    const base = this.seasons.find(({ seasonId }) => String(seasonId) === this.board[1]);
    const target = this.seasons.find(({ seasonId }) => String(seasonId) === season);
    if (!base || !target) return nothing;
    const label = (entry: ArenaSeason, league: string) => {
      const name = entry.leagues.find(({ bandId }) => String(bandId) === league)?.name;
      return `${arenaRankName(entry.title, this.locale)}${separator()}${arenaRankName(name, this.locale)}`;
    };
    const series = [
      ...arenaCutoffSeries(this.samples, base.startAt, label(base, this.board[2])),
      ...arenaCutoffSeries(this.compared, target.startAt, label(target, band), true),
    ];
    if (!series.some(({ comparison, samples }) => comparison && samples.some(({ score }) => score !== null)))
      return emptyState({ title: this.label("noSamples", "No saved rankings") });
    return keyed(this.selection.join("/"), renderRankHistoryChart({
      locale: this.locale, series, title: this.label("points", "Arena points"), label: this.label("compareCutoffs", "Cutoff comparison"),
    }));
  }

  render() {
    const season = this.choices().find(({ seasonId }) => String(seasonId) === this.selection?.[0]);
    return html`<section class="surface stack arena-cutoff-comparison">
      <header class="statistics-card__header">${heading(this.label("compareCutoffs", "Cutoff comparison"), "stats")}</header>
      ${season ? html`
        <div class="arena-cutoff-comparison__boards">
          ${historySelect(this.label("compareSeason", "Comparison season"), this.selection![0],
            this.choices().map((entry) => ({ value: String(entry.seasonId), label: arenaRankName(entry.title, this.locale) })),
            (id) => this.chooseSeason(id))}
          ${historySelect(this.label("compareLeague", "Comparison league"), this.selection![1],
            this.leagues(season).map((league) => ({ value: String(league.bandId), label: arenaRankName(league.name, this.locale) })),
            (band) => void this.load(String(season.seasonId), band))}
        </div>` : nothing}
      ${this.chart()}
    </section>`;
  }
}

if (!customElements.get("arena-cutoff-comparison")) customElements.define("arena-cutoff-comparison", ArenaCutoffComparison);
