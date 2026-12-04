import { cardSkills, CARD_SKILL_FACETS, songMissions } from "../lib/catalog-filters";
import { gekisouMission } from "../lib/gekisou";
import { rarityIcon } from "./shared/rarity-icon";
import { difficultyKey, difficultyPicker } from "./ui/difficulty-picker";
import { LitElement, html, nothing } from "lit";
import { difficultyEstimatesEnabled, observeDifficultyDisplay } from "../lib/difficulty-display";
import { icon } from "./ui/icon";
import { retryImageCandidates } from "./ui/lazy-images";
import { gekisoTimingView } from "./shared/gekiso-timing";
import { formatMoney, shopEfficiency, shopPaymentKind, shopPaymentPrices, shopStarsPer100, type ShopMetric, type ShopStarRewards } from "../lib/shop-currency";

import { separator } from "../lib/natural-text";
/**
 * Catalogue table view.
 *
 * Rebuilt as a real <table> inside a single horizontal scroll region.
 *
 * The previous implementation was a div tree with role="table" and a fixed
 * `grid-template-columns` of hard pixel widths — 2,372px for the song
 * presentation — inside a container declared `min-width: max-content;
 * overflow: hidden`. Below that width the right-hand columns were clipped
 * with no scrollbar: unreachable data, no indication it was there. That is
 * the out-of-bounds bug.
 *
 * Now: widths are content-driven with a per-column ceiling, the wrapper owns
 * the overflow and is keyboard-scrollable, the header row sticks vertically,
 * the identity column sticks horizontally, headers carry aria-sort and sort
 * the collection, and numeric columns are tabular and right-aligned so they
 * can actually be compared.
 */

type Item = Record<string, unknown>;
type Controller = Record<string, any>;
type ColumnKind = "entity" | "numeric" | "mark" | "action" | "text";

interface Column {
  key: string;
  kind: ColumnKind;
  /** Sort value understood by CatalogScreen, when the column is sortable. */
  sort?: string;
  /** Sticky identity column. */
  sticky?: boolean;
}

const column = (key: string, kind: ColumnKind = "text", sort?: string, sticky = false): Column => ({
  key,
  kind,
  sort,
  sticky,
});

const SHOP_COMPARISON_COLUMNS: Partial<Record<string, ShopMetric>> = {
  comparisonTotal: "total",
  comparisonPaid: "paid",
  comparisonFree: "free",
};

const COLUMNS: Record<string, Column[]> = {
  member: [
    column("title", "entity", "title", true),
    column("character", "entity", "character"),
    column("band", "entity", "band"),
    column("attribute", "mark", "cardType"),
    column("rarity", "mark", "rarity"),
    column("performance", "numeric", "performance"),
    column("technique", "numeric", "technique"),
    column("visual", "numeric", "visual"),
    column("total", "numeric", "total"),
    ...CARD_SKILL_FACETS.filter((facet) => (facet.kinds as readonly string[]).includes("member")).map((facet) => column(facet.key, "text", facet.key)),
    column("release", "text", "release"),
  ],
  support: [
    column("title", "entity", "title", true),
    column("character", "entity", "character"),
    column("band", "entity", "band"),
    column("attribute", "mark", "cardType"),
    column("rarity", "mark", "rarity"),
    column("performance", "numeric", "performance"),
    column("technique", "numeric", "technique"),
    column("visual", "numeric", "visual"),
    column("total", "numeric", "total"),
    ...CARD_SKILL_FACETS.filter((facet) => (facet.kinds as readonly string[]).includes("support")).map((facet) => column(facet.key, "text", facet.key)),
    column("release", "text", "release"),
  ],
  character: [
    column("title", "entity", "title", true),
    column("band", "entity", "band"),
    column("part"),
    column("school"),
  ],
  comic: [
    column("title", "entity", "title", true),
    column("subtitle", "text", "subtitle"),
    column("characters", "entity", "characters"),
    column("release", "text", "release"),
  ],
  stamp: [
    column("title", "entity", "title", true),
    column("characters", "entity", "characters"),
    column("release", "text", "release"),
  ],
  "chat-customizations": [
    column("title", "entity", "title", true),
    column("kind", "text", "kind"),
    column("initialOwnership"),
  ],
  background: [column("title", "entity", "title", true)],
  song: [
    column("play", "action"),
    column("chart", "action"),
    column("sonolus", "action"),
    column("title", "entity", "title", true),
    column("attribute", "mark", "musicType"),
    column("band", "entity", "band"),
    column("difficulty", "numeric", "level"),
    column("gekisouPhase1"), column("gekisouPhase2"), column("gekisouPhase3"),
    column("time", "numeric", "time"),
    column("nativeScore", "numeric", "nativeScore"),
    column("score", "numeric", "score"),
    column("eff", "numeric", "eff"),
    column("bpm", "numeric", "bpm"),
    column("n", "numeric", "n"),
    column("nps", "numeric", "nps"),
    column("sr", "numeric", "sr"),
    column("rankC", "numeric", "rankC"),
    column("rankB", "numeric", "rankB"),
    column("rankA", "numeric", "rankA"),
    column("rankS", "numeric", "rankS"),
    column("rankSS", "numeric", "rankSS"),
    column("deckPower", "numeric", "deckPower"),
    column("category", "text", "category"),
    column("composer", "text", "composer"),
    column("lyricist", "text", "lyrics"),
    column("arranger", "text", "arrangement"),
    column("release", "text", "release"),
  ],
  // The meta table is the songs table flattened by difficulty. Chart metrics
  // are the point, so the credit columns drop away and the difficulty cell is
  // plain text — each row already is one difficulty.
  "song-meta": [
    column("title", "entity", "title", true),
    column("attribute", "mark", "musicType"),
    column("band", "entity", "band"),
    column("difficulty", "numeric", "level"),
    column("time", "numeric", "time"),
    column("nativeScore", "numeric", "nativeScore"),
    column("score", "numeric", "score"),
    column("eff", "numeric", "eff"),
    column("deckScore", "numeric", "deckScore"),
    column("deckPower", "numeric", "deckPower"),
    column("deckPowerEvery", "numeric", "deckPowerEvery"),
    column("deckReach", "numeric", "deckReach"),
    column("deckPerMinute", "numeric", "deckPerMinute"),
    column("deckSkip", "numeric", "deckSkip"),
    column("eventPoints", "numeric", "eventPoints"),
    column("eventPointsHour", "numeric", "eventPointsHour"),
    column("eventItemsHour", "numeric", "eventItemsHour"),
    column("rankC", "numeric", "rankC"),
    column("rankB", "numeric", "rankB"),
    column("rankA", "numeric", "rankA"),
    column("rankS", "numeric", "rankS"),
    column("rankSS", "numeric", "rankSS"),
    column("bpm", "numeric", "bpm"),
    column("n", "numeric", "n"),
    column("nps", "numeric", "nps"),
    column("sr", "numeric", "sr"),
    column("gekisouPhase1"),
    column("gekisouPhase2"),
    column("gekisouPhase3"),
    column("category", "text", "category"),
    column("release", "text", "release"),
    column("play", "action"),
    column("chart", "action"),
    column("sonolus", "action"),
  ],
  // The gekisou view of the meta table keeps the identity columns and swaps
  // the live score metrics for the per-segment just/luck model.
  "song-meta-gekisou": [
    column("title", "entity", "title", true),
    column("attribute", "mark", "musicType"),
    column("band", "entity", "band"),
    column("difficulty", "numeric", "level"),
    column("time", "numeric", "time"),
    column("score", "numeric", "score"),
    column("eff", "numeric", "eff"),
    column("rankC", "numeric", "rankC"),
    column("rankB", "numeric", "rankB"),
    column("rankA", "numeric", "rankA"),
    column("rankS", "numeric", "rankS"),
    column("rankSS", "numeric", "rankSS"),
    column("justableRate", "numeric", "justableRate"),
    column("justable", "numeric", "justable"),
    column("luck", "numeric", "luck"),
    column("bpm", "numeric", "bpm"),
    column("n", "numeric", "n"),
    column("nps", "numeric", "nps"),
    column("gekisouPhase1"),
    column("gekisouPhase2"),
    column("gekisouPhase3"),
    column("gekisouTiming"),
    column("category", "text", "category"),
    column("release", "text", "release"),
    column("play", "action"),
    column("chart", "action"),
    column("sonolus", "action"),
  ],
  band: [column("title", "entity", "title", true)],
  "band-item": [
    column("title", "entity", "title", true),
    column("band", "entity", "band"),
    column("order", "numeric", "order"),
    column("levels", "numeric", "level"),
  ],
  item: [
    column("title", "entity", "title", true),
    column("type", "text", "itemTypeName"),
    column("maximum", "numeric", "max"),
    column("value", "numeric"),
  ],
  system: [
    column("title", "entity", "title", true),
    column("status", "text"),
    column("category", "text"),
    column("release", "text", "release"),
  ],
  "shop-compare": [
    column("title", "entity", undefined, true),
    column("comparisonTotal", "numeric", "shopEfficiency"),
    column("price", "numeric", "shopPrice"),
    column("comparisonPaid", "numeric", "shopEfficiency"),
    column("comparisonFree", "numeric", "shopEfficiency"),
    column("paidStars", "numeric"),
    column("freeStars", "numeric"),
    column("passStars", "numeric"),
    column("totalStars", "numeric"),
    column("limit"),
    column("status"),
  ],
  shop: [
    column("title", "entity", "title", true),
    column("status"),
    column("price", "numeric"),
    column("paidStars", "numeric", "starRewards.paid"),
    column("freeStars", "numeric", "starRewards.free"),
    column("passStars", "numeric", "starRewards.pass"),
    column("totalStars", "numeric", "starRewards.total"),
    column("starsPer100", "numeric"),
    column("release", "text", "release"),
  ],
};

/** Ceilings, so a long composer credit wraps instead of widening the table. */
const CELL_MAX: Record<string, string> = {
  title: "320px",
  gekisouTiming: "160px",
  character: "200px",
  characters: "260px",
  band: "180px",
  skills: "220px",
  subtitle: "260px",
  school: "220px",
  composer: "180px",
  lyricist: "180px",
  arranger: "180px",
  type: "200px",
  category: "160px",
};

const nativeSongColumns = [
  column("title", "entity", "title", true),
  column("favorite", "action"),
  ...COLUMNS.song.filter(({ key }) => key !== "title"),
];

export class CatalogTable extends LitElement {
  static properties = {
    controller: { attribute: false },
    items: { attribute: false },
    difficulty: {},
    locale: {},
    meta: { attribute: false },
    favoriteVersion: { attribute: false },
  };
  declare difficulty: string;
  declare locale: string;
  declare controller: Controller;
  declare items: Item[];
  /** song-meta view state snapshot; changing it re-renders the metric cells. */
  declare meta?: { mode: string; tier: string; band: number };
  private disposeDifficultyDisplay?: () => void;
  connectedCallback() {
    super.connectedCallback();
    this.disposeDifficultyDisplay = observeDifficultyDisplay(() => this.requestUpdate());
  }
  disconnectedCallback() {
    this.disposeDifficultyDisplay?.();
    super.disconnectedCallback();
  }
  createRenderRoot() {
    return this;
  }

  render() {
    const c = this.controller;
    if (!c) return nothing;
    const currency: string = c.shopComparison ? c.comparisonCurrency() : "";
    const columns = c.settings.resource === "songs" && !c.isProvider() ? nativeSongColumns :
      COLUMNS[
        c.profile.perDifficulty
          ? this.meta?.mode === "gekisou"
            ? "song-meta-gekisou"
            : "song-meta"
          : c.shopComparison ? "shop-compare" : ["chat-customizations", "shop"].includes(c.settings.resource) ? c.settings.resource : c.profile.presentation
      ] || COLUMNS.item;
    const visibleColumns = columns.filter((entry) =>
      (!entry.key.startsWith("gekisouPhase") || c.settings.origin !== "bestdori") &&
      (c.settings.origin !== "sekai" || !["sonolus", "attribute"].includes(entry.key)) &&
      (entry.key !== "nativeScore" || c.hasNativeMetaReference()) &&
      (!entry.key.startsWith("deck") || c.hasChartRates()) &&
      (!entry.key.startsWith("event") || c.hasEventRates()));
    const metricLabels: Record<string, [string, string]> = {
      favorite: ["tools.teamBuilder.favoriteSongs", "Favorite songs"],
      time: ["metaTime", "Song Duration"], eff: ["metaEff", "Efficiency"], bpm: ["metaBpm", "Beats per Minute"],
      n: ["metaN", "Note Count"], nps: ["metaNps", "Notes per Second"], sr: ["metaSr", "Skill Coverage Rate"],
      deckScore: ["catalog.analysis.fields.metaDeckScore", "Expected score"],
      deckPower: ["catalog.analysis.fields.metaDeckPower", "Power needed"],
      deckPowerEvery: ["catalog.analysis.fields.metaDeckPowerEvery", "Power needed in every order"],
      deckReach: ["catalog.analysis.fields.metaDeckReach", "Reach rate"],
      deckPerMinute: ["catalog.analysis.fields.metaDeckPerMinute", "Score per minute"],
      deckSkip: ["catalog.analysis.fields.metaDeckSkip", "Skip score"],
      eventPoints: ["catalog.analysis.fields.metaEventPoints", "Event points per live"],
      eventPointsHour: ["catalog.analysis.fields.metaEventPointsHour", "Event points per hour"],
      eventItemsHour: ["catalog.analysis.fields.metaEventItemsHour", "Event items per hour"],
    };
    const rankLabel = (key: string) => c.label("catalog.analysis.fields.metaRankScore", "{rank} score").replace("{rank}", key.slice(4));
    const label = (key: string) => SHOP_COMPARISON_COLUMNS[key] ? c.shopMetricLabel(SHOP_COMPARISON_COLUMNS[key], currency)
      : c.settings.resource === "shop" && ["paidStars", "freeStars", "passStars", "totalStars", "starsPer100", "limit", "price"].includes(key)
      ? c.label(`catalog.shop.${key}`, key)
      : /^rank(?:C|B|A|S|SS)$/u.test(key) ? rankLabel(key) : (c.profile.presentation === "song" || c.profile.perDifficulty) && metricLabels[key] ? c.label(...metricLabels[key]) : key === "nativeScore" ? c.label("metaNativeScore", "Score") : key === "score" ? c.label("metaScoreFactor", c.label("metaScore", "Factor")) : c.detailLabel(key);
    return html`
      <div class="table-scroll" role="region" tabindex="0" aria-label=${c.label("table", "Table")} data-scroll-region>
        <table class="data-table" ?data-shop-comparison=${Boolean(c.shopComparison)}>
          <thead>
            <tr>${visibleColumns.map((entry) => this.header(entry, label(entry.key)))}</tr>
          </thead>
          <tbody>
            ${(this.items || []).map(
              (item) => html`
                <tr
                  class=${c.itemId(item) === c.itemId(c.selected || {}) ? "is-selected" : nothing}
                  @click=${(event: MouseEvent) => {
                    if (!(event.target as Element).closest("a, button")) c.open(item);
                  }}
                >
                  ${visibleColumns.map((entry) => this.cell(item, entry, currency))}
                </tr>
              `,
            )}
          </tbody>
        </table>
      </div>
    `;
  }

  private estimatedDifficulty(row: Item) {
    if (!difficultyEstimatesEnabled()) return undefined;
    const estimate = row.difficultyEstimate as Item | undefined;
    const quality = estimate?.quality as Item | undefined;
    const value = estimate?.estimatedConstant;
    if (
      estimate?.target !== "fc-operation-load" ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value <= 0 ||
      !["estimated", "low-confidence"].includes(String(quality?.status))
    )
      return undefined;
    const c = this.controller;
    return html`
      <small class="difficulty-constant">
        ${value.toLocaleString(this.locale || c.settings.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
      </small>
    `;
  }

  /** Sortable column headers carry aria-sort; the rest are plain. */
  private header(entry: Column, label: string) {
    const c = this.controller;
    const classes = [
      entry.kind === "numeric" ? "is-numeric" : "",
      entry.kind === "mark" || entry.kind === "action" ? "is-compact" : "",
      entry.sticky ? "is-sticky" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const shopMetric = SHOP_COMPARISON_COLUMNS[entry.key];
    const active = entry.sort && c.sort === entry.sort && (!shopMetric || c.shopComparison?.metric === shopMetric);
    if (!entry.sort)
      return html`
        <th scope="col" class=${classes || nothing}>${label}</th>
      `;
    return html`
      <th
        scope="col"
        class=${classes || nothing}
        aria-sort=${active ? (c.order === "asc" ? "ascending" : "descending") : nothing}
      >
        <button class="table-sort" type="button" @click=${() => shopMetric ? c.requestShopMetricSort(shopMetric) : c.requestSort(entry.sort)}>
          <span class=${shopMetric ? "shop-comparison__metric" : "truncate"}>${label}</span>
          ${icon("arrow_upward", 18)}
        </button>
      </th>
    `;
  }

  private cell(item: Item, entry: Column, currency: string) {
    const c = this.controller;
    const key = entry.key;
    const classes = [
      entry.kind === "numeric" ? "is-numeric" : "",
      entry.kind === "mark" || entry.kind === "action" ? "is-compact" : "",
      entry.sticky ? "is-sticky" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const wrap = (value: unknown) => html`
      <td class=${classes || nothing} style=${CELL_MAX[key] ? `--cell-max:${CELL_MAX[key]}` : nothing}>${value}</td>
    `;
    if (c.settings.resource === "shop") {
      const rewards = item.starRewards as ShopStarRewards | undefined;
      const number = (value: number) => value.toLocaleString(this.locale, { maximumFractionDigits: 1 });
      if (c.shopComparison) {
        const score = c.shopScores.get(item);
        const metric = SHOP_COMPARISON_COLUMNS[key];
        if (metric) {
          const ranked = metric === c.shopComparison.metric;
          const efficiency = ranked ? score?.efficiency : shopEfficiency(rewards, score?.price, metric);
          if (efficiency === undefined) return wrap(metric === "total" && rewards?.total === 0
            ? c.label("catalog.shop.itemsOnly", "Items only") : "—");
          return wrap(ranked && score?.rank
            ? html`<span aria-label=${`${c.label("catalog.shop.rank", "Rank")} ${number(score.rank)}`}>#${number(score.rank)}</span><br><strong>${number(efficiency)}</strong>`
            : number(efficiency));
        }
        if (key === "price") {
          if (!score?.price) return wrap(shopPaymentKind((item.payment ?? {}) as Item) === "cash"
            ? c.label("catalog.shop.missingPrice", "Price unavailable") : c.shopPriceLabel(item));
          return wrap(html`${formatMoney(score.price, currency, this.locale)}${c.shopCatalog.reference.has(item)
            ? html`<br>${c.label("catalog.shop.masterReference", "Master reference")}` : nothing}`);
        }
        if (key === "limit") return wrap(html`${Number(item.limit) > 0 ? number(Number(item.limit)) : "—"}
          ${Number(item.vipRank) > 0 ? html`<br>${c.detailLabel("tgwCard")} ${number(Number(item.vipRank))}` : nothing}`);
      }
      if (key === "price") return wrap(c.shopPriceLabel(item));
      const field = { paidStars: "paid", freeStars: "free", passStars: "pass", totalStars: "total" }[key] as "paid" | "free" | "pass" | "total" | undefined;
      if (field) return wrap(rewards ? key === "passStars" && rewards.days
        ? c.label("catalog.shop.passTerm", "{stars} over {days} days").replace("{stars}", number(rewards.pass)).replace("{days}", number(rewards.days))
        : number(rewards[field]) : "—");
      if (key === "starsPer100") {
        const values = rewards ? shopStarsPer100(rewards, shopPaymentPrices(item.payment, c.itemSourceServer(item))) : [];
        return wrap(values.length ? values.map(({ code, stars }) => html`<p class="detail-copy">${number(stars)}${separator()}${formatMoney(100, code, this.locale)}</p>`) : "—");
      }
    }
    const characterIds: number[] = c.itemCharacterIds(item);
    const characterId = characterIds[0] || Number(item.characterId || 0);
    const character = c.itemCharacter(item, characterId);
    const bandId = Number(item.bandId || (c.profile.presentation === "song" ? 0 : character?.bandId) || 0);
    const band = c.itemBand(item, bandId);

    if (key === "title") {
      const image = c.image(item);
      const candidates: string[] = c.localizedImageCandidates(image);
      const difficulty = Number(item.__difficultyIndex);
      const href = c.itemEntityLink(item, c.profile.perDifficulty && Number.isFinite(difficulty) && difficulty >= 0 ? difficulty : undefined);
      const body = html`
            ${
              image
                ? html`
                    <span class="table-entity__media">
                      <img
                        src=${candidates[0] || image}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        @error=${(event: Event) => retryImageCandidates(event, candidates)}
                      />
                    </span>
                  `
                : nothing
            }
            <span class="table-entity__copy">
              <span class="table-entity__name" lang=${c.itemTitleLanguage(item)}>${c.itemTitle(item)} ${c.itemExclusive(item)}</span>
              ${
                c.settings.resource !== "shop" && c.tileDescription(item)
                  ? html`
                      <span class="table-entity__sub">${c.tileDescription(item)}</span>
                    `
                  : nothing
              }
            </span>
      `;
      return html`
        <th scope="row" class=${classes || nothing} style=${CELL_MAX.title ? `--cell-max:${CELL_MAX.title}` : nothing}>
          ${href
            ? html`<a class="table-entity state-layer" href=${href} data-open-item=${c.itemKey(item)}>${body}</a>`
            : c.itemDetailAvailable(item)
              ? html`<button class="table-entity state-layer" type="button" data-open-item=${c.itemKey(item)} @click=${() => c.open(item)}>${body}</button>`
              : html`<span class="table-entity">${body}</span>`}
        </th>
      `;
    }
    if (key === "character" || key === "characters") {
      const ids: number[] = characterIds;
      return wrap(html`
        <span class="table-entity">
          ${c.itemCharacterRelation(item).adornment}
          <span class="table-entity__copy">
            <span class="table-entity__name">${c.itemCharacterRelation(item).content}</span>
          </span>
        </span>
      `);
    }
    if (key === "band")
      return wrap(html`
        <span class="table-entity">
          ${
            band?.logo || band?.icon
              ? html`
                  <span class="table-entity__media">
                    <img
                      src=${c.imageForLocale(String(band.logo || band.icon))}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  </span>
                `
              : nothing
          }
          <span class="table-entity__copy">
            <span class="table-entity__name">
              ${c.profile.presentation === "song" ? c.itemArtistContent(item) : c.localized(band?.bandName)}
            </span>
          </span>
        </span>
      `);
    if (key === "attribute") {
      const song = c.profile.presentation === "song";
      const source = c.itemAttributeMark(item, song);
      const text = c.fieldValue(item, song ? "musicType" : "cardType");
      return wrap(
        source
          ? html`
              <img src=${source} alt=${text} title=${text} width="24" height="24" />
            `
          : html`
              ${text || "—"}
            `,
      );
    }
    if (key === "rarity") {
      const source = c.itemRarityMark(item);
      const text = c.fieldValue(item, "rarity");
      return wrap(rarityIcon(source, text));
    }
    if (["performance", "technique", "visual"].includes(key)) {
      const value = c.stat(item, key);
      return wrap(c.profile.presentation === "support" ? `${(value / 100).toLocaleString()}%` : value.toLocaleString());
    }
    if (key === "total") return wrap(c.total(item).toLocaleString());
    const skillFacet = CARD_SKILL_FACETS.find((facet) => facet.key === key);
    if (skillFacet) {
      const skills = cardSkills(item, skillFacet.role);
      return wrap(skills.length ? html`<div class="catalog-skill-cell">${skills.map((skill) => html`<span class="catalog-skill-cell__item">
        ${skill.icon ? html`<img class="catalog-skill-cell__icon" src=${c.imageForLocale(String(skill.icon))} width="24" height="24" alt="" loading="lazy" decoding="async" />` : nothing}
        <span class="catalog-skill-cell__title" lang=${c.localizedLanguage(skill.skillName)}>${c.localized(skill.skillName) || "—"}</span>
      </span>`)}</div>` : "—");
    }
    if (/^gekisouPhase[123]$/u.test(key)) {
      const mission = gekisouMission(songMissions(item)[Number(key.slice(-1)) - 1]);
      const source = mission ? c.missionIcons?.[mission.icon] : undefined;
      return wrap(mission ? html`<span class="table-entity">${source ? html`<img src=${source} width="24" height="24" alt="" loading="lazy" />` : nothing}<span>${c.label(mission.key, mission.fallback)}</span></span>` : "—");
    }
    if (key === "gekisouTiming") {
      const timings = c.songTimingSegments(item);
      return wrap(timings.some((timing: unknown) => timing) ? html`<span class="cluster">
        ${timings.map((timing: Parameters<typeof gekisoTimingView>[0], index: number) =>
          gekisoTimingView(timing, c.settings.locale, (key, fallback) => c.label(key, fallback), index))}
      </span>` : "—");
    }
    if (key === "favorite") return wrap(c.renderSongFavorite(item));
    if (key === "play")
      return wrap(
        item.musicUrl && c.itemDetailAvailable(item)
          ? html`
              <button
                class="icon-button icon-button--small"
                type="button"
                @click=${(event: Event) => {
                  event.stopPropagation();
                  void c.toggleSong(item);
                }}
                aria-label=${c.label("play", "Play")}
                title=${c.label("play", "Play")}
              >
                ${icon("play_arrow", 20)}
              </button>
            `
          : nothing,
      );
    if (key === "chart") {
      const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
      return wrap(
        c.itemDetailAvailable(item) && rows.some((row) => row.file)
          ? html`
              <button
                class="icon-button icon-button--small"
                type="button"
                @click=${(event: Event) => {
                  event.stopPropagation();
                  c.openChartFor(item);
                }}
                aria-label=${c.label("chart", "Chart")}
                title=${c.label("chart", "Chart")}
              >
                ${icon("sports_esports", 20)}
              </button>
            `
          : nothing,
      );
    }
    if (key === "difficulty") {
      const rows = Array.isArray(item.difficulty) ? (item.difficulty as Item[]) : [];
      // Meta rows are one difficulty each, so the picker would be a control
      // with a single target; the level reads as plain text instead.
      if (c.profile.perDifficulty) {
        const row = rows[0] || {};
        const name = difficultyKey(row, 0);
        const level = row.displayLevel ?? row.playLevel ?? row.level ?? "—";
        return wrap(html`
          <span
            class="difficulty-picker difficulty-picker--static"
            style=${`--chart-color:var(--md-extended-color-difficulty-${name === "special" || name === "append" ? "master" : name})`}
          >
            <span>
              <small>${name.toUpperCase()}</small>
              <b>${level}</b>
              ${this.estimatedDifficulty(row) ?? nothing}
            </span>
          </span>
        `);
      }
      return wrap(
        difficultyPicker({
          rows,
          selected: c.selectedSongDifficulty,
          locale: c.settings.locale,
          compact: true,
          onSelect: (key) => c.selectSongDifficulty(key),
        }),
      );
    }
    if (key === "sonolus") {
      const url = c.sonolusUrl(item);
      return wrap(
        url
          ? html`
              <a
                class="icon-button icon-button--small"
                href=${url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Sonolus"
                title="Sonolus"
                @click=${(event: Event) => event.stopPropagation()}
              >
                <img class="sonolus-icon" src="/images/sonolus-icon.png" alt="" />
              </a>
            `
          : nothing,
      );
    }
    if (key === "category") {
      const value =
        c.profile.presentation === "song"
          ? c.fieldValue(item, "musicCategories")
          : c.displayValue(item.type || item.category);
      return wrap(value ? c.label(value, value) : "—");
    }
    if (key === "status") return wrap(c.systemStatusLabel(item) || "—");
    if (["time", "nativeScore", "score", "eff", "bpm", "n", "nps", "sr", "justableRate", "justable", "luck", "deckScore", "deckPower", "deckPowerEvery", "deckReach", "deckPerMinute", "deckSkip", "eventPoints", "eventPointsHour", "eventItemsHour", "rankC", "rankB", "rankA", "rankS", "rankSS"].includes(key))
      return wrap(c.songListMeta(item, key));
    if (key === "release") return wrap(c.release(item.releasedAt || item.publishedAt || item.publicStartAt) || "—");
    if (key === "subtitle") return wrap(c.localized(item.subTitle) || "—");
    if (key === "part") return wrap(c.localized(item.bandPart) || "—");
    if (key === "school") return wrap(c.localized(item.school) || "—");
    if (key === "composer" || key === "lyricist" || key === "arranger")
      return wrap(html`
        <span lang=${c.localizedLanguage(item[key])}>${c.localized(item[key]) || "—"}</span>
      `);
    if (key === "order") return wrap(c.displayValue(item.displayOrder) || "—");
    if (key === "levels") return wrap(Array.isArray(item.levels) ? item.levels.length : 0);
    if (key === "type") return wrap(c.localized(item.itemTypeName) || "—");
    if (key === "maximum") return wrap(c.displayValue(item.max) || "—");
    if (key === "value") return wrap(c.displayValue(item.value) || "—");
    return wrap(c.fieldValue(item, key) || "—");
  }
}

customElements.define("catalog-table-view", CatalogTable);

export type { Column as CatalogTableColumn };
