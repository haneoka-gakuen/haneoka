// L3 — GEB
// Input: Regional song catalogue, localized titles and playable song audio.
// Output: A local listening quiz with timed excerpts and a session score.
// Pos: [Map](L2-2.md); owns rounds and playback for music-quiz-view.
// Effects/Dependencies: Fetches the current track on demand and releases audio on disconnect.
import { LitElement, html } from "lit";
import type { Locale } from "../i18n/locales";
import { clientText } from "../i18n/client";
import { isReleasedContent } from "../lib/content-release";
import { contentRequestUrl } from "../lib/content-request";
import { resolveLocalizedText } from "../lib/localized-text";
import { readReleaseServer } from "../lib/release-server";
import { resourcePath } from "../lib/resource-route";
import { normalizeSearchText } from "../lib/search-text";
import { songTitle, observeSongDisplay } from "../lib/song-display";
import { catalogUrl, fetchJson, preferredLocale, uiText } from "./shared/catalog";
import { errorState, loadingState } from "./ui/state";
import { renderQuiz } from "./music-quiz-view";

export type Track = { id: number; title: string; lang: string; band: string; jacket: string; href: string };
export type QuizView = {
  t: (key: string) => string;
  phase: "setup" | "round" | "result";
  mode: "choice" | "suggest" | "type";
  seconds: number;
  count: number;
  limit: number;
  optionCount: number;
  configure: (patch: Partial<Pick<QuizView, "mode" | "seconds" | "count" | "limit" | "optionCount">>) => void;
  start: () => void;
  reset: () => void;
  index: number;
  total: number;
  score: number;
  streak: number;
  correct: number;
  remaining: number;
  strikes: number;
  maxAttempts: number;
  audio: "idle" | "loading" | "playing" | "ready" | "error";
  progress: number;
  play: () => void;
  options: Track[];
  missed: number[];
  query: string;
  input: (s: string) => void;
  suggestions: Track[];
  answer: (value: string | number) => void;
  skip: () => void;
  next: () => void;
  revealed: Track | null;
  outcome: "correct" | "wrong" | "timeout" | "skipped" | null;
  points: number;
  history: { track: Track; outcome: string; points: number }[];
};

type Song = Track & { url: string; aliases: string[]; row: Record<string, unknown> };
const key = (s: string) => normalizeSearchText(s).replace(/[\p{P}\p{Z}\s]/gu, "");
function shuffle<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

class MusicQuiz extends LitElement implements QuizView {
  static properties = { locale: { type: String } };
  declare locale: string;
  createRenderRoot() {
    return this;
  }
  private library: Song[] = [];
  private failed = false;
  private unsubscribe?: () => void;
  private deck: Song[] = [];
  private context?: AudioContext;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  private request?: AbortController;
  private started = 0;
  private duration = 0;
  private deadline = 0;
  private timer?: number;
  phase: QuizView["phase"] = "setup";
  mode: QuizView["mode"] = "choice";
  seconds = 5;
  count = 10;
  limit = 45;
  optionCount = 6;
  score = 0;
  streak = 0;
  remaining = 0;
  readonly maxAttempts = 3;
  strikes = 0;
  audio: QuizView["audio"] = "idle";
  progress = 0;
  options: Track[] = [];
  missed: number[] = [];
  query = "";
  revealed: Track | null = null;
  outcome: QuizView["outcome"] = null;
  points = 0;
  history: QuizView["history"] = [];
  get correct() {
    return this.history.filter((item) => item.outcome === "correct").length;
  }
  get total() {
    return this.deck.length;
  }
  get index() {
    return this.history.length + (this.revealed ? 0 : 1);
  }
  get suggestions() {
    const q = key(this.query);
    return q && this.mode === "suggest"
      ? this.library
          .filter((s) => s.aliases.some((a) => a.includes(q)))
          .sort((a, b) => Number(b.aliases.includes(q)) - Number(a.aliases.includes(q)))
          .slice(0, 8)
      : [];
  }
  t = (name: string) => clientText(this.locale, "catalog.musicQuiz." + name);
  connectedCallback() {
    super.connectedCallback();
    this.locale = preferredLocale(this.locale);
    this.unsubscribe = observeSongDisplay(() => {
      for (const s of this.library) {
        const title = songTitle(s.row, this.locale);
        s.title = title.text;
        s.lang = title.locale;
      }
      this.requestUpdate();
    });
    void this.load();
  }
  disconnectedCallback() {
    this.unsubscribe?.();
    this.reset();
    void this.context?.close();
    this.context = undefined;
    super.disconnectedCallback();
  }
  private async load() {
    this.failed = false;
    this.requestUpdate();
    const server = readReleaseServer();
    try {
      const rows = await fetchJson<Record<string, Record<string, unknown>>>(catalogUrl("songs", "", server));
      this.library = Object.values(rows).flatMap((row) => {
        const id = Number(row.musicId);
        if (!id || typeof row.musicUrl !== "string" || !row.musicUrl || !isReleasedContent(row)) return [];
        const title = songTitle(row, this.locale);
        const aliases = [title.text, ...Object.values(row.musicTitle ?? {})]
          .filter((s): s is string => typeof s === "string")
          .map(key)
          .filter(Boolean);
        return [
          {
            id,
            row,
            aliases,
            title: title.text,
            lang: title.locale,
            band: resolveLocalizedText(row.bandName, this.locale).text,
            jacket: String(row.jacketThumbUrl || row.jacketUrl || ""),
            url: row.musicUrl,
            href: resourcePath({ server, locale: this.locale as Locale, kind: "songs", id: String(id) }),
          },
        ];
      });
      this.failed = this.library.length < 2;
    } catch {
      this.failed = true;
    }
    this.requestUpdate();
  }
  configure = (patch: Parameters<QuizView["configure"]>[0]) => {
    Object.assign(this, patch);
    this.requestUpdate();
  };
  input = (value: string) => {
    this.query = value;
    this.requestUpdate();
  };
  reset = () => {
    this.releaseRound();
    this.phase = "setup";
    this.history = [];
    this.deck = [];
    this.score = this.streak = 0;
    this.revealed = null;
    this.outcome = null;
    this.requestUpdate();
  };
  start = () => {
    this.reset();
    this.deck = shuffle(this.library).slice(0, this.count);
    this.next();
  };
  next = () => {
    this.releaseRound();
    const song = this.deck[this.history.length];
    if (!song) {
      this.phase = "result";
      this.requestUpdate();
      return;
    }
    this.phase = "round";
    this.audio = "idle";
    this.progress = 0;
    this.remaining = this.limit;
    this.revealed = null;
    this.outcome = null;
    this.query = "";
    this.missed = [];
    this.strikes = this.points = 0;
    const seen = new Set([key(song.title)]);
    const others = shuffle(this.library).filter((s) => {
      const title = key(s.title);
      if (seen.has(title)) return false;
      seen.add(title);
      return true;
    });
    this.options = shuffle([song, ...others.slice(0, this.optionCount - 1)]);
    this.requestUpdate();
  };
  private stop() {
    if (this.source) {
      this.source.onended = null;
      this.source.stop();
      this.source.disconnect();
      this.source = undefined;
    }
    this.audio = "ready";
    this.requestUpdate();
  }
  private releaseRound() {
    this.request?.abort();
    this.request = undefined;
    window.clearInterval(this.timer);
    this.deadline = 0;
    this.stop();
    this.buffer = undefined;
  }
  private tick = () => {
    const left = this.deadline - performance.now();
    const remaining = Math.max(0, Math.ceil(left / 1000));
    if (left <= 0) {
      this.finish("timeout");
      return;
    }
    if (!this.source && remaining === this.remaining) return;
    this.remaining = remaining;
    if (this.source) this.progress = Math.min(1, (this.context!.currentTime - this.started) / this.duration);
    this.requestUpdate();
  };
  play = async () => {
    if (this.audio === "playing") {
      this.stop();
      this.progress = 0;
      return;
    }
    if (this.revealed || this.audio === "loading") return;
    const request = (this.request = new AbortController());
    this.audio = "loading";
    this.requestUpdate();
    try {
      const ctx = (this.context ??= new AudioContext());
      await ctx.resume();
      if (request.signal.aborted) return;
      if (!this.buffer) {
        const response = await fetch(contentRequestUrl(this.deck[this.history.length]!.url), {
          signal: request.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        if (request.signal.aborted) return;
        const frames = Math.min(buffer.length, this.seconds * buffer.sampleRate);
        const start = Math.floor(Math.random() * Math.max(0, buffer.length - frames - 3 * buffer.sampleRate));
        const clip = ctx.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          buffer.copyFromChannel(clip.getChannelData(channel), channel, start);
        }
        this.buffer = clip;
        this.duration = clip.duration;
      }
      if (this.deadline && performance.now() >= this.deadline) {
        this.finish("timeout");
        return;
      }
      const source = (this.source = ctx.createBufferSource());
      source.buffer = this.buffer;
      const gain = ctx.createGain();
      source.connect(gain).connect(ctx.destination);
      this.started = ctx.currentTime;
      const end = this.started + this.duration;
      const fade = Math.min(0.02, this.duration / 2);
      gain.gain
        .setValueAtTime(0, this.started)
        .linearRampToValueAtTime(1, this.started + fade)
        .setValueAtTime(1, end - fade)
        .linearRampToValueAtTime(0, end);
      source.onended = () => {
        this.source = undefined;
        this.progress = 1;
        this.audio = "ready";
        this.requestUpdate();
      };
      source.start(this.started);
      this.audio = "playing";
      this.progress = 0;
      if (!this.deadline) {
        this.deadline = performance.now() + this.limit * 1000;
        this.timer = window.setInterval(this.tick, 100);
      }
    } catch {
      if (!request.signal.aborted) this.audio = "error";
    }
    this.requestUpdate();
  };
  answer = (value: string | number) => {
    if (!this.deadline || this.revealed) return;
    const now = performance.now();
    if (now >= this.deadline) {
      this.finish("timeout");
      return;
    }
    const song = this.deck[this.history.length]!;
    if (typeof value === "string" && !value.trim()) return;
    if (typeof value === "number" ? value === song.id : song.aliases.includes(key(value))) {
      this.finish("correct");
      return;
    }
    if (typeof value === "number") this.missed = [...this.missed, value];
    this.query = "";
    if (++this.strikes >= this.maxAttempts) {
      this.finish("wrong");
      return;
    }
    this.deadline = now + (this.deadline - now) / 2;
    this.tick();
    this.requestUpdate();
  };
  skip = () => this.finish("skipped");
  private finish(outcome: NonNullable<QuizView["outcome"]>) {
    if (this.revealed || this.phase !== "round") return;
    const left = Math.max(0, (this.deadline - performance.now()) / 1000);
    this.remaining = Math.ceil(left);
    this.streak = outcome === "correct" && !this.strikes ? this.streak + 1 : 0;
    const difficulty =
      ({ 2: 2.2, 5: 1.7, 15: 1.3, 30: 1 } as Record<number, number>)[this.seconds]! *
      { choice: 1, suggest: 1.3, type: 1.8 }[this.mode];
    this.points =
      outcome === "correct"
        ? Math.floor(
            1000 * Math.max(0.1, left / this.limit) * difficulty * (1 + Math.max(0, this.streak - 1) / 2) + 1e-6,
          )
        : 0;
    this.score += this.points;
    this.outcome = outcome;
    this.revealed = this.deck[this.history.length]!;
    this.history = [...this.history, { track: this.revealed, outcome, points: this.points }];
    this.releaseRound();
    this.requestUpdate();
  }
  protected updated() {
    const screen = this.phase + ":" + this.index + ":" + !!this.revealed;
    if (!this.library.length || screen === this.lastScreen) return;
    this.lastScreen = screen;
    this.closest("main")?.scrollTo({ top: 0 });
    if (this.phase === "round") {
      this.querySelector<HTMLButtonElement>(".music-quiz__play, .music-quiz__next")?.focus({ preventScroll: true });
    }
  }
  private lastScreen = "";
  render() {
    if (this.failed)
      return html`
        <section class="page">
          ${errorState(uiText(this.locale, "common.states.unavailable"), uiText(this.locale, "common.actions.retry"), () => void this.load())}
        </section>
      `;
    if (!this.library.length)
      return html`
        <section class="page">${loadingState(uiText(this.locale, "common.states.loading"))}</section>
      `;
    return renderQuiz(this);
  }
}
if (!customElements.get("music-quiz")) customElements.define("music-quiz", MusicQuiz);
