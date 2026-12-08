// L3 — GEB
// Input: A QuizView snapshot from the music quiz controller.
// Output: Setup, round and result templates for the listening quiz.
// Pos: [Map](L2-2.md); view half of the music quiz.
// Effects/Dependencies: Calls the controller callbacks carried by QuizView; no state of its own.
import { html, nothing, type TemplateResult } from "lit";
import { segmented } from "./ui/controls";
import { icon } from "./ui/icon";
import type { QuizView } from "./music-quiz";
import "../styles/music-quiz.css";

type Track = QuizView["options"][number];

const SECONDS = [2, 5, 15, 30] as const;
const COUNTS = [10, 20, 30] as const;
const LIMITS = [15, 30, 45, 60, 90, 120] as const;
const OPTION_COUNTS = [4, 6, 8, 10] as const;

function setting(label: string, control: TemplateResult) {
  return html`
    <div class="music-quiz__setting">
      <span class="field__label" aria-hidden="true">${label}</span>
      ${control}
    </div>
  `;
}

function numbers<T extends number>(
  label: string,
  values: readonly T[],
  value: number,
  unit: string,
  onSelect: (value: T) => void,
) {
  return setting(
    label,
    segmented({
      label,
      value: String(value),
      options: values.map((item) => ({ value: String(item), label: `${item}${unit}` })),
      onSelect: (item) => onSelect(Number(item) as T),
    }),
  );
}

function heading(label: string, glyph: TemplateResult) {
  return html`
    <h2 class="detail-section-title">
      <span class="detail-section-title__icon">${glyph}</span>
      <span class="detail-section-title__label">${label}</span>
    </h2>
  `;
}

function moveFocus(event: KeyboardEvent, selector: string) {
  const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 };
  if (!(event.key in step)) return;
  const container = event.currentTarget as HTMLElement;
  const items = [...container.querySelectorAll<HTMLElement>(selector)].filter((item) => !item.matches(":disabled"));
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = items[index + step[event.key]!];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

function setup(v: QuizView) {
  return html`
    <div class="music-quiz__stage music-quiz__stage--setup">
      <div class="music-quiz__disc" aria-hidden="true">${icon("music_note", 48)}</div>
      <p class="music-quiz__brand">${v.t("title")}</p>
    </div>
    <aside class="music-quiz__settings stack">
      <section class="surface stack">
        ${heading(v.t("mode"), icon("keyboard", 20))}
        ${segmented({
          label: v.t("mode"),
          value: v.mode,
          options: [
            { value: "choice", label: v.t("choice") },
            { value: "suggest", label: v.t("suggest") },
            { value: "type", label: v.t("type") },
          ],
          onSelect: (mode) => v.configure({ mode }),
        })}
        ${
          v.mode === "choice"
            ? numbers(v.t("options"), OPTION_COUNTS, v.optionCount, "", (optionCount) => v.configure({ optionCount }))
            : nothing
        }
      </section>
      <section class="surface stack">
        ${heading(v.t("questions"), icon("library_music", 20))}
        ${segmented({
          label: v.t("questions"),
          value: String(v.count),
          options: COUNTS.map((item) => ({ value: String(item), label: String(item) })),
          onSelect: (count) => v.configure({ count: Number(count) }),
        })}
        ${numbers(v.t("clip"), SECONDS, v.seconds, v.t("seconds"), (seconds) => v.configure({ seconds }))}
        ${numbers(v.t("limit"), LIMITS, v.limit, v.t("seconds"), (limit) => v.configure({ limit }))}
      </section>
      <button class="button button--full music-quiz__primary" type="button" @click=${v.start}>
        ${icon("play_arrow", 20)}
        <span>${v.t("start")}</span>
      </button>
    </aside>
  `;
}

function player(v: QuizView) {
  const state = v.audio;
  const label =
    state === "playing"
      ? v.t("stop")
      : state === "loading"
        ? v.t("loading")
        : state === "error"
          ? v.t("retry")
          : state === "ready"
            ? v.t("replay")
            : v.t("play");
  const glyph =
    state === "playing"
      ? icon("stop", 40)
      : state === "error"
        ? icon("refresh", 40)
        : state === "ready"
          ? icon("replay", 40)
          : icon("play_arrow", 40);
  return html`
    <div class="music-quiz__player" data-state=${state} style=${`--progress:${v.progress}`}>
      <button
        class="music-quiz__play"
        type="button"
        aria-label=${label}
        title=${label}
        ?disabled=${state === "loading"}
        @click=${v.play}
      >
        <span class="music-quiz__play-shape">${glyph}</span>
      </button>
      <span class="music-quiz__wave" aria-hidden="true">
        ${[0, 1, 2, 3, 4].map(
          () => html`
            <i></i>
          `,
        )}
      </span>
      <span class="music-quiz__audio-state" role="status">
        ${state === "error" ? v.t("audioError") : state === "loading" ? v.t("loading") : nothing}
      </span>
    </div>
  `;
}

function reveal(v: QuizView, track: Track) {
  const outcome = v.outcome;
  return html`
    <a class="music-quiz__reveal" href=${track.href} data-outcome=${outcome ?? nothing}>
      <span class="music-quiz__jacket">
        <img src=${track.jacket} alt="" width="96" height="96" loading="lazy" decoding="async" />
      </span>
      <span class="music-quiz__reveal-copy">
        <strong lang=${track.lang}>${track.title}</strong>
        <small>${outcomeLabel(v, outcome)}</small>
      </span>
      <span class="music-quiz__points" title=${v.t("points")}>+${v.points}</span>
    </a>
  `;
}

function outcomeLabel(v: QuizView, outcome: string | null) {
  return outcome === "correct"
    ? v.t("correct")
    : outcome === "wrong"
      ? v.t("wrong")
      : outcome === "timeout"
        ? v.t("timeout")
        : outcome === "skipped"
          ? v.t("skipped")
          : "";
}

function outcomeIcon(outcome: string | null) {
  return outcome === "correct"
    ? icon("check_circle", 20)
    : outcome === "skipped"
      ? icon("skip_next", 20)
      : outcome === "timeout"
        ? icon("schedule", 20)
        : icon("close", 20);
}

function choices(v: QuizView, locked: boolean) {
  const onKey = (event: KeyboardEvent) => {
    const digit = event.key === "0" ? 10 : Number(event.key);
    const option = Number.isInteger(digit) && digit > 0 ? v.options[digit - 1] : undefined;
    if (option && !locked && !v.missed.includes(option.id)) {
      event.preventDefault();
      v.answer(option.id);
      return;
    }
    moveFocus(event, ".music-quiz__option");
  };
  return html`
    <ol class="music-quiz__options" role="list" aria-label=${v.t("answer")} @keydown=${onKey}>
      ${v.options.map((track, index) => {
        const missed = v.missed.includes(track.id);
        const state = v.revealed?.id === track.id ? "correct" : missed ? "wrong" : "";
        return html`
          <li>
            <button
              class="music-quiz__option"
              type="button"
              data-state=${state || nothing}
              ?disabled=${locked || missed}
              @click=${() => v.answer(track.id)}
            >
              <kbd aria-hidden="true">${index === 9 ? 0 : index + 1}</kbd>
              <span lang=${track.lang}>${track.title}</span>
              ${state === "correct" ? icon("check_circle", 20) : state === "wrong" ? icon("close", 20) : nothing}
            </button>
          </li>
        `;
      })}
    </ol>
  `;
}

function typed(v: QuizView, locked: boolean) {
  const suggest = v.mode === "suggest";
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!locked && v.query.trim()) v.answer(v.query.trim());
  };
  const onInputKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" || !suggest) return;
    const first = (event.currentTarget as HTMLElement)
      .closest("form")
      ?.querySelector<HTMLElement>(".music-quiz__suggestion");
    if (!first) return;
    event.preventDefault();
    first.focus();
  };
  const onListKey = (event: KeyboardEvent) => {
    const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".music-quiz__suggestion")];
    if (event.key === "ArrowUp" && document.activeElement === items[0]) {
      event.preventDefault();
      (event.currentTarget as HTMLElement).closest("form")?.querySelector<HTMLInputElement>("input")?.focus();
      return;
    }
    moveFocus(event, ".music-quiz__suggestion");
  };
  const suggestions = v.revealed ? [] : v.suggestions;
  const listId = "music-quiz-suggestions";
  return html`
    <form class="music-quiz__entry" @submit=${submit}>
      <div class="music-quiz__field-row">
        <label class="field field--pill music-quiz__field">
          ${suggest ? icon("search", 20) : icon("keyboard", 20)}
          <input
            type="text"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="send"
            aria-label=${v.t("answer")}
            placeholder=${v.t("answer")}
            aria-controls=${suggest ? listId : nothing}
            .value=${v.query}
            ?disabled=${!!v.revealed}
            @input=${(event: Event) => v.input((event.currentTarget as HTMLInputElement).value)}
            @keydown=${onInputKey}
          />
        </label>
        <button
          class="icon-button icon-button--filled music-quiz__send"
          type="submit"
          aria-label=${v.t("submit")}
          title=${v.t("submit")}
          ?disabled=${locked || !v.query.trim()}
        >
          ${icon("send", 24)}
        </button>
      </div>
      ${
        suggest
          ? html`
              <ul
                class="music-quiz__suggestions"
                id=${listId}
                role="list"
                aria-label=${v.t("answer")}
                @keydown=${onListKey}
              >
                ${suggestions.map(
                  (track) => html`
                    <li>
                      <button
                        class="music-quiz__suggestion"
                        type="button"
                        ?disabled=${locked || v.missed.includes(track.id)}
                        data-state=${v.missed.includes(track.id) ? "wrong" : nothing}
                        @click=${() => v.answer(track.id)}
                      >
                        <span class="music-quiz__suggestion-art">
                          <img src=${track.jacket} alt="" width="40" height="40" loading="lazy" decoding="async" />
                        </span>
                        <span class="music-quiz__suggestion-copy">
                          <span lang=${track.lang}>${track.title}</span>
                          <small>${track.band}</small>
                        </span>
                      </button>
                    </li>
                  `,
                )}
              </ul>
            `
          : nothing
      }
    </form>
  `;
}

function round(v: QuizView) {
  const locked = !!v.revealed || (v.audio !== "ready" && v.audio !== "playing");
  const left = Math.max(0, v.maxAttempts - v.strikes);
  const fraction = Math.max(0, Math.min(1, v.remaining / v.limit));
  return html`
    <div class="music-quiz__stage stack">
      <div class="music-quiz__head">
        <span class="music-quiz__counter">
          ${v.t("round")}
          <strong>${v.index}</strong>
          /${v.total}
        </span>
        <span class="music-quiz__lives" role="img" aria-label=${`${v.t("attempts")} ${left}/${v.maxAttempts}`}>
          ${Array.from(
            { length: v.maxAttempts },
            (_, index) => html`
              <span data-spent=${index >= left ? "" : nothing}>${icon("favorite", 20)}</span>
            `,
          )}
        </span>
      </div>
      <div
        class="music-quiz__timer"
        data-low=${fraction <= 0.25 && !v.revealed ? "" : nothing}
        style=${`--fill:${fraction}`}
      >
        <span class="music-quiz__timer-track" aria-hidden="true"><span></span></span>
        <span class="music-quiz__timer-value">
          ${icon("schedule", 18)}
          <span>${Math.ceil(v.remaining)}${v.t("seconds")}</span>
        </span>
      </div>
      ${v.revealed ? reveal(v, v.revealed) : player(v)} ${v.mode === "choice" ? choices(v, locked) : typed(v, locked)}
      <div class="music-quiz__actions">
        ${
          v.revealed
            ? html`
                <button class="button music-quiz__next" type="button" @click=${v.next}>
                  <span>${v.index >= v.total ? v.t("results") : v.t("next")}</span>
                  ${icon("arrow_forward", 20)}
                </button>
              `
            : html`
                <button class="button button--tonal" type="button" @click=${v.skip}>
                  ${icon("skip_next", 20)}
                  <span>${v.t("skip")}</span>
                </button>
              `
        }
      </div>
    </div>
    <aside class="music-quiz__settings stack">
      <section class="surface stack">
        ${heading(v.t("score"), icon("emoji_events", 20))}
        <p class="music-quiz__score" aria-live="polite">${v.score.toLocaleString()}</p>
        <dl class="spec-list spec-list--split spec-list--numeric">
          <div>
            <dt>${v.t("streak")}</dt>
            <dd>${v.streak}</dd>
          </div>
          <div>
            <dt>${v.t("correct")}</dt>
            <dd>${v.correct}</dd>
          </div>
          <div>
            <dt>${v.t("remaining")}</dt>
            <dd>${Math.ceil(v.remaining)}${v.t("seconds")}</dd>
          </div>
          <div>
            <dt>${v.t("attempts")}</dt>
            <dd>${left}/${v.maxAttempts}</dd>
          </div>
        </dl>
      </section>
      <button class="button button--outlined button--full" type="button" @click=${v.reset}>
        ${icon("restart_alt", 20)}
        <span>${v.t("reset")}</span>
      </button>
    </aside>
  `;
}

function result(v: QuizView) {
  return html`
    <div class="music-quiz__stage stack">
      ${heading(v.t("results"), icon("library_music", 20))}
      <ol class="detail-object-list music-quiz__history" role="list">
        ${v.history.map(
          (entry, index) => html`
            <li>
              <a class="detail-object music-quiz__history-row" href=${entry.track.href} data-outcome=${entry.outcome}>
                <span class="music-quiz__history-index">${index + 1}</span>
                <span class="music-quiz__jacket music-quiz__jacket--small">
                  <img src=${entry.track.jacket} alt="" width="48" height="48" loading="lazy" decoding="async" />
                </span>
                <span class="music-quiz__history-copy">
                  <span lang=${entry.track.lang}>${entry.track.title}</span>
                  <small>${entry.track.band}</small>
                </span>
                <span class="music-quiz__history-outcome" title=${outcomeLabel(v, entry.outcome)}>
                  ${outcomeIcon(entry.outcome)}
                  <span class="sr-only">${outcomeLabel(v, entry.outcome)}</span>
                </span>
                <strong title=${v.t("points")}>+${entry.points}</strong>
              </a>
            </li>
          `,
        )}
      </ol>
    </div>
    <aside class="music-quiz__settings stack">
      <section class="surface stack">
        ${heading(v.t("score"), icon("emoji_events", 20))}
        <p class="music-quiz__score">${v.score.toLocaleString()}</p>
        <dl class="spec-list spec-list--split spec-list--numeric">
          <div>
            <dt>${v.t("correct")}</dt>
            <dd>${v.correct}/${v.total}</dd>
          </div>
          <div>
            <dt>${v.t("streak")}</dt>
            <dd>${v.streak}</dd>
          </div>
        </dl>
      </section>
      <button class="button button--full music-quiz__primary" type="button" @click=${v.start}>
        ${icon("replay", 20)}
        <span>${v.t("again")}</span>
      </button>
      <button class="button button--outlined button--full" type="button" @click=${v.reset}>
        ${icon("restart_alt", 20)}
        <span>${v.t("reset")}</span>
      </button>
    </aside>
  `;
}

export function renderQuiz(v: QuizView) {
  return html`
    <section class="page music-quiz" data-phase=${v.phase}>
      <div class="music-quiz__layout">
        ${v.phase === "setup" ? setup(v) : v.phase === "round" ? round(v) : result(v)}
      </div>
    </section>
  `;
}
