// L3 — GEB
// Input: The current region's song, character and card catalogues.
// Output: Cropped song jacket or card artwork rounds and visit-local scores.
// Pos: [Map](L2-2.md); shared guessing game for the two routes.
// Effects/Dependencies: Loads catalogue collections and the current clue's image; keeps answers in the browser.
import "@lit-labs/ssr-client/lit-element-hydrate-support.js";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { hydrateWorkspace as hydrate } from "./shared/hydrate-workspace";
import { readPageData } from "../lib/page-data";
import type { PublicSongsPageData } from "../server/tool-page-data";
import { beginLoading } from "../lib/loading-progress";
import { resourcePath } from "../lib/resource-route";
import { defaultJapaneseSongTitles, japaneseSongTitles, observeSongDisplay, songTitle } from "../lib/song-display";
import { catalogUrl, currentReleaseServer, fetchJson, preferredLocale, uiText } from "./shared/catalog";
import { segmented } from "./ui/controls";
import { errorState, loadingState } from "./ui/state";
import { icon } from "./ui/icon";
import { clientText } from "../i18n/client";
import { resolveLocalizedText } from "../lib/localized-text";
import { isReleasedContent } from "../lib/content-release";
import { sizedCandidates } from "../lib/image-rendition";
import { contentRequestUrl } from "../lib/content-request";
import type { Locale } from "@haneoka/i18n";
import type { ReleaseServer } from "../lib/release-server";
import "../styles/song-guess.css";

interface Choice {
  id: number;
  title: string;
  titleLanguage: string;
  bandId: number;
}
interface Song extends Choice {
  source: Record<string, unknown>;
  jacket: string;
}
type CardKind = "cards" | "support-cards";
type Catalog = Record<string, Record<string, unknown>>;
interface Clue {
  kind: "songs" | CardKind;
  id: number;
  image: string;
  cast: Choice[];
}
interface Round {
  clue: Clue;
  options: Choice[];
  correct: Choice[];
  selected: Choice[];
  misses: Choice[];
  attempts: number;
  focus: [number, number];
  artworks: string[];
  artwork: number;
  feedback?: "wrong" | "incomplete";
  solved: boolean;
}
type Pool = "all" | "band";
const SONG_ZOOMS = [6, 3.5, 2, 1];
const CARD_ZOOMS = [16, 6, 2.5, 1];
const CARD_KINDS = ["cards", "support-cards"] as const;

function orderedSample<T>(values: readonly T[], count: number): T[] {
  const pool = [...values];
  for (let i = 0; i < Math.min(count, pool.length); i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}

export class SongGuess extends LitElement {
  static properties = {
    locale: { type: String },
    subject: { type: String },
    phase: { state: true },
    pool: { state: true },
    round: { state: true },
  };
  declare locale: string;
  declare subject: "songs" | "characters";
  declare phase: "loading" | "ready" | "error";
  declare pool: Pool;
  declare round: Round | null;
  private songs: Song[] = [];
  private clues: Clue[] = [];
  private choices: Choice[] = [];
  private pageData?: PublicSongsPageData;
  private server: ReleaseServer = "intl";
  private stats = { played: 0, firstTry: 0, streak: 0, best: 0 };
  constructor() {
    super();
    this.locale = "ja";
    this.subject = "songs";
    this.phase = "loading";
    this.pool = "all";
    this.round = null;
  }
  createRenderRoot() {
    return this;
  }
  private disposeSongDisplay?: () => void;
  connectedCallback() {
    const payload = readPageData<PublicSongsPageData>(this);
    if (payload?.schema === "haneoka-public-songs-page-v1") this.preparePage(payload);
    super.connectedCallback();
    this.disposeSongDisplay = observeSongDisplay(() => {
      if (this.subject === "characters") return;
      for (const song of this.songs) {
        const title = songTitle(song.source, this.locale);
        song.title = title.text;
        song.titleLanguage = title.locale;
      }
      this.requestUpdate();
    });
    this.locale = preferredLocale(this.locale);
    if (payload) void this.updateComplete.then(() => {
      this.server = currentReleaseServer() as ReleaseServer;
      void this.load();
    });
    else {
      this.server = currentReleaseServer() as ReleaseServer;
      void this.load();
    }
  }
  disconnectedCallback() {
    this.disposeSongDisplay?.();
    super.disconnectedCallback();
  }
  preparePage(payload: PublicSongsPageData, server = payload.server) {
    this.pageData = payload;
    this.server = server as ReleaseServer;
    const source = payload.variants[server];
    if (!source) { this.phase = "error"; this.round = null; return; }
    this.applySongs(source.songs);
    this.phase = "ready";
    // A stable initial round lets hydration adopt the final HTML. Each visit then uses next().
    const options = this.choices.slice(0, 4);
    this.round = options.length === 4 ? this.makeRound(this.clues[0]!, options, [options[0]!], [50, 50]) : null;
  }
  protected update(changed: PropertyValues) {
    if (this.hasAttribute("data-prerendered") && japaneseSongTitles(this.locale) !== defaultJapaneseSongTitles(this.locale)) {
      this.replaceChildren();
      this.removeAttribute("data-prerendered");
    }
    if (this.hasAttribute("data-prerendered")) {
      hydrate(this.render(), this, this.renderOptions);
      this.removeAttribute("data-prerendered");
    }
    super.update(changed);
  }
  private applySongs(songs: Catalog) {
    this.songs = Object.values(songs)
      .map(song => ({ id: Number(song.musicId), title: songTitle(song, this.locale).text, titleLanguage: songTitle(song, this.locale).locale, source: song,
        bandId: Number(song.bandId || 0),
        jacket: String(song.jacketUrl || song.jacketThumbUrl || "") }))
      .filter(song => song.id && song.jacket && song.title);
    this.choices = this.songs;
    this.clues = this.songs.map(song => ({ kind: "songs", id: song.id, image: song.jacket, cast: [song] }));
  }
  private async loadCards() {
    const read = (kind: string) => fetchJson<Catalog>(catalogUrl(kind, "", this.server));
    const [catalog, cards] = await Promise.all([read("characters"), Promise.allSettled(CARD_KINDS.map(read))]);
    const characters = new Map(Object.values(catalog).flatMap(row => {
      const id = Number(row.characterId);
      const title = resolveLocalizedText(row.characterName, this.locale);
      return id && title.text && isReleasedContent(row)
        ? [[id, { id, title: title.text, titleLanguage: title.locale, bandId: Number(row.bandId || 0) }] as const]
        : [];
    }));
    const clues = CARD_KINDS.flatMap((kind, index) => {
      const result = cards[index]!;
      if (result.status !== "fulfilled") return [];
      return Object.values(result.value).flatMap((row): Clue[] => {
        const id = Number(kind === "cards" ? row.cardId : row.supportCardId);
        const image = (row.images as Catalog[string] | undefined)?.full;
        if (!id || typeof image !== "string" || !image || !isReleasedContent(row)) return [];
        const ids = kind === "cards" ? [Number(row.characterId)]
          : Array.isArray(row.characterIds) ? [...new Set(row.characterIds.map(Number))] : [];
        const cast = ids.map(id => characters.get(id));
        if (!cast.length || !cast.every((choice): choice is Choice => !!choice)) return [];
        return [{ kind, id, image, cast }];
      });
    });
    this.choices = [...new Set(clues.flatMap(clue => clue.cast))];
    this.clues = clues;
    if (!this.clues.length || this.choices.length < 4) throw new Error("No playable card artwork");
  }
  private text(key: string, fallback: string) {
    return clientText(this.locale, `catalog.songGuess.${key}`, fallback);
  }
  private async load() {
    if (this.pageData?.variants[this.server]) { this.preparePage(this.pageData, this.server); this.next(); return; }
    const progress = beginLoading(uiText(this.locale, "common.states.loading"), { scope: "owner" });
    try {
      if (this.subject === "characters") {
        await this.loadCards();
      } else {
        this.applySongs(await fetchJson<Catalog>(catalogUrl("songs", "", this.server)));
      }
      this.round = null;
      this.phase = "ready";
      this.next();
      progress.finish();
    } catch (error) {
      this.phase = "error";
      progress.fail(error);
    }
  }
  private makeRound(clue: Clue, options: Choice[], correct: Choice[], focus: [number, number]): Round {
    const artworks = clue.kind === "songs" ? [clue.image] : sizedCandidates([clue.image], 1280).reverse().map(contentRequestUrl);
    return { clue, options, correct, focus, artworks, artwork: 0, selected: [], misses: [], attempts: 0, solved: false };
  }
  private next() {
    if (this.choices.length < 4) return;
    const fresh = this.clues.filter(clue => clue !== this.round?.clue);
    const [clue] = orderedSample(fresh.length ? fresh : this.clues, 1);
    if (!clue) return;
    const distractors = this.choices.filter(choice => !clue.cast.includes(choice));
    // Unlisted cast members are valid answers about the artwork, so they never become distractors.
    const min = Math.max(1, 4 - distractors.length);
    const max = Math.min(4, clue.cast.length);
    const correct = orderedSample(clue.cast, min + Math.floor(Math.random() * (max - min + 1)));
    const sameBand = distractors.filter(choice => correct.some(answer => answer.bandId === choice.bandId));
    const needed = 4 - correct.length;
    const incorrect = orderedSample(this.pool === "band" && sameBand.length >= needed ? sameBand : distractors, needed);
    const [origin, span] = clue.kind === "songs" ? [10, 80] : [30, 40];
    this.round = this.makeRound(clue, orderedSample([...correct, ...incorrect], 4), correct,
      [origin + Math.random() * span, origin + Math.random() * span]);
  }
  private choose(choice: Choice) {
    const round = this.round;
    if (!round || round.solved || round.misses.includes(choice)) return;
    if (round.clue.kind !== "songs") {
      const selected = round.selected.includes(choice) ? round.selected.filter(item => item !== choice) : [...round.selected, choice];
      this.round = { ...round, selected, feedback: undefined };
    } else this.check([choice]);
  }
  private check(selected: Choice[]) {
    const round = this.round;
    if (!round || round.solved || !selected.length) return;
    const wrong = selected.filter(choice => !round.correct.includes(choice));
    if (!wrong.length && selected.length === round.correct.length) {
      this.stats.played++;
      if (!round.attempts) {
        this.stats.firstTry++;
        this.stats.streak++;
        this.stats.best = Math.max(this.stats.best, this.stats.streak);
      } else this.stats.streak = 0;
      this.round = { ...round, solved: true };
    } else {
      this.round = {
        ...round,
        attempts: round.attempts + 1,
        selected: selected.filter(choice => round.correct.includes(choice)),
        misses: [...round.misses, ...wrong],
        feedback: wrong.length ? "wrong" : "incomplete",
      };
    }
  }
  private advanceArtwork(clue: Clue) {
    const round = this.round;
    if (round?.clue === clue) this.round = { ...round, artwork: round.artwork + 1 };
  }
  render() {
    if (this.phase === "loading") return html`<section class="page song-guess">${loadingState(uiText(this.locale, "common.states.loading"))}</section>`;
    if (this.phase === "error")
      return html`<section class="page song-guess">${errorState(uiText(this.locale, "common.states.unavailable"), uiText(this.locale, "common.actions.retry"), () => void this.load())}</section>`;
    const round = this.round;
    if (!round) return nothing;
    const { clue, options } = round;
    const cards = clue.kind !== "songs";
    const zooms = cards ? CARD_ZOOMS : SONG_ZOOMS;
    const zoom = round.solved ? 1 : zooms[Math.min(round.attempts, zooms.length - 1)]!;
    const [x, y] = round.focus;
    const image = round.artworks[round.artwork];
    const href = resourcePath({
      server: this.server,
      locale: this.locale as Locale,
      kind: clue.kind === "cards" ? "member-cards" : clue.kind,
      id: String(clue.id),
    });
    const song = round.correct[0]!;
    const number = (value: number) => value.toLocaleString(this.locale);
    return html`
      <section class="page song-guess">
        <div class="song-guess__layout">
          <div class="song-guess__stage">
            <div class=${cards ? "song-guess__jacket song-guess__jacket--card" : "song-guess__jacket"} role="img"
              aria-label=${cards ? this.text("artwork", "Card artwork") : round.solved ? song.title : this.text("jacket", "Jacket")}>
              ${image ? keyed(clue, html`<img
                src=${image}
                alt=""
                decoding="async"
                style=${`transform-origin:${x}% ${y}%;transform:scale(${zoom})`}
                @error=${() => this.advanceArtwork(clue)}
              />`) : uiText(this.locale, "common.states.unavailable")}
            </div>
            ${cards ? html`<p class="song-guess__prompt" id="card-guess-prompt">${this.text("cardPrompt", "Select the characters shown in the artwork")}</p>` : nothing}
            <ol class="song-guess__options" role="list" aria-labelledby=${cards ? "card-guess-prompt" : nothing}>
              ${options.map((choice) => {
                const selected = round.selected.includes(choice);
                const state = round.solved && round.correct.includes(choice) ? "correct"
                  : round.misses.includes(choice) ? "wrong" : selected ? "selected" : "";
                return html`<li>
                  <button
                    class="song-guess__option"
                    type="button"
                    data-state=${state || nothing}
                    aria-pressed=${cards && !round.solved ? String(selected) : nothing}
                    ?disabled=${round.solved || !image || state === "wrong"}
                    @click=${() => this.choose(choice)}
                  >
                    ${state === "correct" || state === "selected" ? icon("check_circle", 20) : state === "wrong" ? icon("close", 20) : nothing}
                    <span lang=${choice.titleLanguage}>${choice.title}</span>
                  </button>
                </li>`;
              })}
            </ol>
            <div class="song-guess__bar">
              ${round.solved
                ? html`<a class="button button--text" href=${href}>${cards ? this.text("viewCard", "View card") : html`
                    ${icon("library_music", 18)}<span lang=${song.titleLanguage}>${song.title}</span>`}</a>`
                : html`<span role="status">${cards && round.feedback === "incomplete" ? this.text("incomplete", "Select the remaining answers")
                    : cards && round.feedback === "wrong" ? this.text("tryAgain", "Try again") : nothing}</span>`}
              <div class="cluster">
                <button class=${cards && !round.solved ? "button button--text" : "button"} type="button" @click=${() => this.next()}>
                  ${icon(round.solved ? "arrow_forward" : "skip_next", 18)}${round.solved ? this.text("next", "Next") : this.text("skip", "Skip")}
                </button>
                ${cards && !round.solved ? html`<button class="button" type="button"
                  ?disabled=${!round.selected.length || !!round.feedback || !image}
                  @click=${() => this.check(round.selected)}>${uiText(this.locale, "common.actions.confirm")}</button>` : nothing}
              </div>
            </div>
          </div>
          <aside class="surface stack song-guess__panel">
            ${segmented({
              label: this.text("choices", "Choices"),
              value: this.pool,
              options: [
                { value: "all", label: cards ? this.text("allCharacters", "All characters") : this.text("anyBand", "All songs") },
                { value: "band", label: this.text("sameBand", "Same band") },
              ],
              onSelect: (pool) => {
                this.pool = pool;
                this.next();
              },
            })}
            <dl class="spec-list spec-list--split spec-list--numeric">
              <div><dt>${this.text("played", "Played")}</dt><dd>${number(this.stats.played)}</dd></div>
              <div><dt>${this.text("firstTry", "First try")}</dt><dd>${number(this.stats.firstTry)}</dd></div>
              <div><dt>${this.text("streak", "Streak")}</dt><dd>${number(this.stats.streak)}</dd></div>
              <div><dt>${this.text("best", "Best streak")}</dt><dd>${number(this.stats.best)}</dd></div>
            </dl>
          </aside>
        </div>
      </section>
    `;
  }
}

if (!customElements.get("song-guess")) customElements.define("song-guess", SongGuess);
