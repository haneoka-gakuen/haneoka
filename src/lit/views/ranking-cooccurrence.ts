// L3 — GEB
// Input: Weighted sets of cards recorded together on a ranked team.
// Output: Interactive member and snapshot co-occurrence heatmaps.
// Pos: [Map](../L2-2.md); shared lineup analysis for events and Arena.
// Effects/Dependencies: Local selections only.
import { separator } from "../../lib/natural-text";
import { html, LitElement, nothing, type PropertyValues } from "lit";
import type { EventCardBoard, EventCardKind } from "../../lib/event-card-analysis";
import { renderDetailSectionHeading as heading } from "../shared/detail-section-heading";
import { rankingCardThumbnail } from "../shared/game-records-cards";
import { segmented } from "../ui/controls";
import { historySelect } from "../ui/history-select";
import { emptyState } from "../ui/state";
import type { CardInfo } from "./event-card-analysis";

type Mode = "member" | "support" | "mixed";
const SIZE = 5;

class RankingCooccurrence extends LitElement {
  static properties = {
    board: { attribute: false },
    cardInfo: { attribute: false },
    t: { attribute: false },
    locale: {},
    mode: { state: true },
    row: { state: true },
    column: { state: true },
    selected: { state: true },
  };

  declare board: EventCardBoard;
  declare cardInfo: CardInfo;
  declare t: (key: string, fallback: string) => string;
  declare locale: string;
  declare private mode: Mode;
  declare private row: string;
  declare private column: string;
  declare private selected?: [number, number];

  constructor() {
    super();
    this.mode = "mixed";
    this.row = "";
    this.column = "";
  }

  createRenderRoot() { return this; }

  protected willUpdate(changes: PropertyValues<this>) {
    if (changes.has("board") && changes.get("board")?.value !== this.board.value) this.reset();
  }

  private reset() {
    this.row = "";
    this.column = "";
    this.selected = undefined;
  }

  private face(kind: EventCardKind, id: number) {
    const card = this.cardInfo(kind, id);
    return rankingCardThumbnail({
      name: card.label, href: card.href, image: card.image, attributeIcon: card.attributeIcon,
      rarityIcon: card.rarityIcon, support: kind === "support",
    });
  }

  private axis(kind: EventCardKind, selected: string) {
    const usage = kind === "member" ? this.board.members : this.board.supports;
    const options = usage.map(({ id }) => ({ value: String(id), label: this.cardInfo(kind, id).label }));
    const index = Math.max(0, options.findIndex(({ value }) => value === selected));
    const start = Math.min(index, Math.max(0, options.length - SIZE));
    return { options, value: options[index]?.value ?? "", ids: usage.slice(start, start + SIZE).map(({ id }) => id) };
  }

  render() {
    const { t, board } = this;
    const member = t("member", "Members"), support = t("support", "Snapshots");
    const title = t("cooccurrence", "Card co-occurrence");
    const rowKind = this.mode === "support" ? "support" : "member";
    const columnKind = this.mode === "member" ? "member" : "support";
    const rows = this.axis(rowKind, this.row), columns = this.axis(columnKind, this.column);
    const rowKey = rowKind === "member" ? "members" : "supports";
    const columnKey = columnKind === "member" ? "members" : "supports";
    const percentage = new Intl.NumberFormat(this.locale, { style: "percent", maximumFractionDigits: 1 });
    const countFormat = new Intl.NumberFormat(this.locale);
    const pairs = rows.ids.flatMap((row) => columns.ids.map((column) => {
      if (rowKind === columnKind && row === column) return { row, column, count: null };
      const count = (board.combinations ?? []).reduce((sum, team) =>
        team[rowKey].includes(row) && team[columnKey].includes(column) ? sum + team.count : sum, 0);
      return { row, column, count };
    }));
    const pairLabel = (row: number, column: number) =>
      `${this.cardInfo(rowKind, row).label} × ${this.cardInfo(columnKind, column).label}`;
    const selected = pairs.find(({ row, column }) => row === this.selected?.[0] && column === this.selected[1])
      ?? pairs.find(({ count }) => count !== null);
    return html`<section class="ranking-cooccurrence stack">
      ${heading(title, "cards")}
      ${segmented<Mode>({ label: title, value: this.mode, grow: false,
        options: [
          { value: "member", label: `${member} × ${member}` },
          { value: "mixed", label: `${member} × ${support}` },
          { value: "support", label: `${support} × ${support}` },
        ], onSelect: (mode) => { this.mode = mode; this.reset(); },
      })}
      ${rows.ids.length && columns.ids.length && board.combinations?.length ? html`
        <div class="ranking-cooccurrence__controls">
          ${historySelect(t("cooccurrenceRow", "Row card"), rows.value, rows.options, (id) => { this.row = id; this.selected = undefined; })}
          ${historySelect(t("cooccurrenceColumn", "Column card"), columns.value, columns.options, (id) => { this.column = id; this.selected = undefined; })}
        </div>
        <div class="ranking-cooccurrence__scroll">
          <div class="ranking-cooccurrence__grid" style=${`--cooccurrence-columns:${columns.ids.length}`} role="group" aria-label=${title}>
            <span aria-hidden="true"></span>
            ${columns.ids.map((id) => html`<span class="ranking-cooccurrence__axis">${this.face(columnKind, id)}</span>`)}
            ${rows.ids.map((id, index) => html`
              <span class="ranking-cooccurrence__axis">${this.face(rowKind, id)}</span>
              ${pairs.slice(index * columns.ids.length, (index + 1) * columns.ids.length).map((pair) => {
                if (pair.count === null) return html`<span class="ranking-cooccurrence__cell" aria-hidden="true">—</span>`;
                const share = pair.count / board.teamCount;
                const value = percentage.format(share);
                return html`<button type="button" class="ranking-cooccurrence__cell state-layer"
                  aria-label=${`${pairLabel(pair.row, pair.column)}${separator()}${value}`}
                  aria-pressed=${pair === selected}
                  style=${`--cooccurrence-tone:${share * 100}%`}
                  @click=${() => { this.selected = [pair.row, pair.column]; }}>${value}</button>`;
              })}
            `)}
          </div>
        </div>
        <output class="ranking-cooccurrence__readout">${selected?.count != null ? html`
          <span>${pairLabel(selected.row, selected.column)}</span>
          <strong>${t("cooccurrenceCount", "{count} teams").replace("{count}", countFormat.format(selected.count))}</strong>
        ` : nothing}</output>
      ` : emptyState({ title: t("noPairings", "No saved pairings") })}
    </section>`;
  }
}

if (!customElements.get("ranking-cooccurrence")) customElements.define("ranking-cooccurrence", RankingCooccurrence);
