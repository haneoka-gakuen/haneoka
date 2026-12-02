// L3 — GEB
// Input: 激奏对比控制器、当前目录与活动资料。
// Output: 条件表单、歌曲代表谱面、可展开明细与固定队伍活动加成。
// Pos: [Map](../L2-2.md)；独立激奏选曲页签的结果视图。
// Effects/Dependencies: Lit light DOM；事件回调交由控制器处理。
import { rangeRankControl } from "./gekiso-rank";
import { songRulesControl } from "./song-rules";
import { mobileSaveAction, toolLayout } from "./tool-layout";
import { html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { icon } from "../ui/icon";
import type { TeamBuilder } from "../team-builder";
import { accordion } from "../ui/accordion";
import { choiceField, sectionHeading } from "./catalog";
import { CUSTOM_ACCURACY } from "./types";
import { availableOnServer, songMetrics, type ComparisonRow } from "../../lib/team-builder/song-comparison";
import { memberEventPercent, snapEventPercent } from "../../lib/team-builder/engine/power";
import { resultSong } from "./results";
import { playerState } from "../../lib/team-builder/engine/api";

import { separator } from "../../lib/natural-text";
export const COMPARISON_TEXT = {
  title: "Song results",
  tab: "GEKISO songs",
  chooseTeam: "Use a saved team",
  useTeam: "Compare with this team",
  choose: "Playable charts",
  minLevel: "Minimum level",
  maxLevel: "Maximum level",
  target: "Room target",
  players: "Room size",
  mode: "Performance",
  ap: "AP reference",
  custom: "Custom",
  just: "JUST (%)",
  great: "GREAT (%)",
  miss: "MISS interval (0 = none)",
  rank: "Places by section",
  select: "Choose",
  start: "Compare songs",
  stop: "Stop",
  retry: "Retry",
  remove: "Remove chart",
  busy: "Another calculation is running",
  score: "Personal expected score",
  contribution: "Per-player requirement met",
  remaining: "Other players need on average",
  total: "Room target score",
  average: "Per-player requirement",
  sort: "Sort",
  conditions: "Conditions",
  play: "Normal play / Assist off",
  orders: "120 skill orders / Average score",
  luck: "LUCK / Nominal expectation",
  placement: "Every section: #{rank}",
  coverage: "{done}/{total} charts complete",
  empty: "No song results yet",
  pending: "Pending",
  running: "Calculating",
  complete: "Complete",
  failed: "Failed",
  cancelled: "Stopped",
  threshold: "Target threshold unavailable",
  source: "Unavailable on this server",
  chart: "Chart unavailable",
  missions: "GEKISO sections unavailable",
  rewards: "Placement rewards unavailable",
  scoreFailed: "Scoring failed",
  memberMissing: "Choose an owned member",
  snapMissing: "Choose an owned Snapshot",
  duplicateCharacter: "Character already in the team",
  duplicateSnap: "Snapshot already in the team",
  formation: "Complete the five slots",
  songs: "Choose playable charts",
  percent: "Enter 0–100",
  issues: "Review these fields",
  slot: "Slot {slot}",
  unknown: "Unfilled growth / Minimum values",
  recorded: "Recorded",
  defaultValue: "Base value",
  unset: "Unfilled",
  adopted: "Value used",
  greatRule: "GREAT: share of judged nodes",
  justRule: "JUST: share of eligible non-GREAT nodes",
  missRule: "MISS: every N judged nodes; overrides earlier judgements",
  event: "Current event bonuses",
  pt: "Event PT bonus",
  items: "Item bonus",
  unavailable: "Unavailable",
  account: "Account values",
  rankTotal: "Total character rank",
  vip: "T.G.W card rank",
  facilities: "Facilities",
  characterRank: "Character rank",
  characterMemory: "Character memories",
  songMemory: "Song memories",
  sourceValue: "Source",
  difficulty: "Difficulty",
  song: "Song",
  details: "Details",
  noAssist: "Assist off",
  card: "Card",
} as const;
export const scText = (
  host: TeamBuilder,
  key: keyof typeof COMPARISON_TEXT,
  params?: Record<string, string | number>,
) => host.t(`sc.${key}`, COMPARISON_TEXT[key], params);

function conditions(host: TeamBuilder) {
  const c = host.songComparison,
    team = c.team(),
    s = c.settings,
    master = host.master!,
    t = (key: keyof typeof COMPARISON_TEXT) => scText(host, key);
  const resolved = playerState(master, team.player);
  const growthFields: Record<string, string> = {
    level: host.t("level", "Level"),
    awake: host.t("training", "Training"),
    rank: host.t("awakening", "Awakening"),
    liveSkillLevel: host.t("liveSkill", "Live skill"),
    gekisoSkillLevel: host.t("gekisoSkill", "GEKISO skill"),
  };
  const missing = [...team.members, ...team.snaps].flatMap((input) => {
    const growth = (input.key.startsWith("m") ? team.box.members : team.box.snaps).find(
      (row) => row.key === input.key,
    )?.growth;
    return Object.entries(input)
      .filter(([, value]) => value === null)
      .map(([field]) => ({
        name: host.catalog!.cardName(input.key.startsWith("m") ? "members" : "snaps", input.cardId),
        field:
          field === "rank" && input.key.startsWith("s")
            ? host.t("limitBreak", "Limit break")
            : (growthFields[field] ?? field),
        value: growth ? (growth as unknown as Record<string, number>)[field] : undefined,
      }));
  });
  const account = [
    { label: t("rankTotal"), value: resolved.totalRank, recorded: team.player.characterTotalRank !== null },
    { label: t("vip"), value: resolved.vipRank, recorded: team.player.vipRank !== null },
    ...[...master.characters.keys()].map((id) => ({
      label: `${host.catalog!.characterName(id)}${separator()}${t("characterRank")}`,
      value: resolved.characterRanks.get(id) ?? 1,
      recorded: team.player.characterRanks[String(id)] != null,
    })),
    ...[...master.characters.keys()].map((id) => ({
      label: `${host.catalog!.characterName(id)}${separator()}${t("characterMemory")}`,
      value: resolved.characterMemory.get(id) ?? 0,
      recorded: team.player.characterMemory[String(id)] != null,
    })),
    ...s.songs
      .filter((song, index, all) => all.findIndex((row) => row.songId === song.songId) === index)
      .map((song) => ({
        label: html`<span lang=${host.catalog!.songTitleLanguage(song.songId)}>${host.catalog!.songTitle(song.songId)}</span>${separator()}${t("songMemory")}`,
        value: resolved.musicMemory.get(song.songId) ?? 0,
        recorded: team.player.musicMemory[String(song.songId)] != null,
      })),
    ...[...master.bandItems.keys()].map((id) => ({
      label: `${host.catalog!.text(host.data!.bandItems[String(id)]?.name) || "#" + id}${separator()}${t("facilities")}`,
      value: resolved.bandItems.get(id) ?? 0,
      recorded: team.player.bandItems[String(id)] != null,
    })),
  ];
  return html`
    <div class="stack">
      <dl class="spec-list">
        <dt>${t("play")}</dt>
        <dd>${t("orders")}</dd>
        <dt>LUCK</dt>
        <dd>${t("luck")}</dd>
        <dt>GREAT</dt>
        <dd>${s.mode === "ap" ? 0 : (s.great ?? "—")}%</dd>
        ${
          host.hasMission("JustCount", c.effectiveSettings.songs)
            ? html`
                <dt>JUST</dt>
                <dd>${s.just ?? "—"}%</dd>
              `
            : nothing
        }
        <dt>MISS</dt>
        <dd>${s.mode === "ap" ? 0 : (s.missEvery ?? "—")}</dd>
      </dl>
      <ul>
        <li>${t("greatRule")}</li>
        <li>${t("justRule")}</li>
        <li>${t("missRule")}</li>
      </ul>
      ${
        missing.length
          ? html`
              <strong>${t("unknown")}</strong>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>${t("card")}</th>
                      <th>${t("unset")}</th>
                      <th>${t("adopted")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${missing.map(
                      (row) => html`
                        <tr>
                          <th>${row.name}</th>
                          <td>${row.field}</td>
                          <td>${row.value ?? "—"}</td>
                        </tr>
                      `,
                    )}
                  </tbody>
                </table>
              </div>
            `
          : nothing
      }
      <strong>${t("account")}</strong>
      <div class="table-scroll sc-account">
        <table class="data-table">
          <thead>
            <tr>
              <th>${t("account")}</th>
              <th>${t("adopted")}</th>
              <th>${t("sourceValue")}</th>
            </tr>
          </thead>
          <tbody>
            ${account.map(
              (row) => html`
                <tr>
                  <th>${row.label}</th>
                  <td>${row.value}</td>
                  <td>${row.recorded ? t("recorded") : t("defaultValue")}</td>
                </tr>
              `,
            )}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openRewards(host: TeamBuilder, event?: { id: number; challenge: boolean }) {
  const { effectiveSettings, settings } = host.songComparison;
  host.pt.openRewards(host.comparisonFormation, effectiveSettings.songs, {
    event, just: effectiveSettings.just, players: settings.players, songRules: settings.songRules,
  });
}

function eventBonus(host: TeamBuilder) {
  const c = host.songComparison,
    team = c.team(),
    now = Date.now();
  const current = host
    .catalog!.events()
    .filter(
      ({ id, event }) =>
        availableOnServer(host.data!, "events", id) &&
        event.startAt !== null &&
        event.endAt !== null &&
        event.startAt <= now &&
        now < event.endAt &&
        event.livePoints.size,
    );
  const origin = c.settings.farmingEvent;
  const events = origin ? host.catalog!.events().filter(row => row.id === origin.id) : current;
  const t = (key: keyof typeof COMPARISON_TEXT) => scText(host, key);
  return html`
    <section class="surface stack">
      ${sectionHeading({ icon: "emoji_events", label: t("event") })}
      ${events.map(({ event, name }) => {
        const bonus = (type: number) =>
          Math.floor(
            (team.box.members.reduce((sum, member) => sum + memberEventPercent(event.effects, member, type), 0) +
              team.box.snaps.reduce((sum, snap) => sum + snapEventPercent(event.effects, snap, type), 0)) /
              100,
          );
        return html`
          <strong>${name}</strong>
          <dl class="spec-list">
            <dt>${t("pt")}</dt>
            <dd>${team.issues.length || !event.effects.length ? t("unavailable") : "+" + bonus(0) + "%"}</dd>
            <dt>${t("items")}</dt>
            <dd>${team.issues.length || !event.effects.length ? t("unavailable") : "+" + bonus(1) + "%"}</dd>
          </dl>
        `;
      })}
      ${!origin?.challenge && (c.settings.mode === "custom" || c.settings.ranks.some(rank => rank !== null && rank !== 1))
        ? html`<span class="tb-results__meta">${host.t("farm.rewardConditions", "Event rewards: All Perfect / 1st in each section")}</span>` : nothing}
      <button type="button" class="button button--tonal" ?disabled=${!c.effectiveSettings.songs.length || team.issues.length > 0 || host.running}
        @click=${() => openRewards(host, origin ?? (current.length === 1 ? { id: current[0]!.id, challenge: false } : undefined))}>${host.t("farm.teamRewards", "Check event rewards with this team")}</button>
    </section>
  `;
}

export function renderSongComparison(host: TeamBuilder, editor?: unknown) {
  const c = host.songComparison,
    s = c.settings,
    result = c.resultSettings,
    rows = c.resultRows,
    catalog = host.catalog!,
    t = (key: keyof typeof COMPARISON_TEXT, params?: Record<string, string | number>) => scText(host, key, params);
  const format = (value: number, digits = 0) =>
    new Intl.NumberFormat(host.locale, { maximumFractionDigits: digits }).format(value);
  const select = (
    id: string,
    type: "buttons" | "select",
    label: string,
    value: string,
    options: { value: string; label: string; disabled?: boolean }[],
    change: (value: string) => void,
  ) => html`<div id=${id} data-sc-field>
    ${choiceField({type, label, value, options, onSelect: change})}
  </div>`;
  const number = (
    id: string,
    label: string,
    value: number | null,
    change: (value: number | null) => void,
    max?: number,
  ) => html`
    <md-outlined-text-field
      id=${id}
      data-sc-field
      type="number"
      min="0"
      max=${max ?? nothing}
      label=${label}
      .value=${live(value === null ? "" : String(value))}
      @input=${(e: Event) => {
        const value = (e.target as HTMLInputElement).value;
        change(value === "" ? null : Number(value));
      }}
    ></md-outlined-text-field>
  `;
  const metricsCells = (row?: ComparisonRow) => {
    const score = row?.status === "complete" ? row.hit?.score?.mean : undefined;
    const metrics = score === undefined ? null : songMetrics(host.master!, row!.song, result, score);
    return html`
      <td class="tabular">${score === undefined ? "—" : format(score)}</td>
      <td class="tabular">${metrics ? format(metrics.contribution, 1) + "%" : "—"}</td>
      <td class="tabular">${metrics ? format(Math.ceil(metrics.remaining)) : "—"}</td>
    `;
  };
  const mobileMetrics = (row: ComparisonRow) => {
    const score = row.status === "complete" ? row.hit?.score?.mean : undefined;
    const metrics = score === undefined ? null : songMetrics(host.master!, row.song, result, score);
    return html`
      <dl class="spec-list sc-primary">
        <dt>${t("score")}</dt>
        <dd>${score === undefined ? "—" : format(score)}</dd>
        <dt>${t("remaining")}</dt>
        <dd>${metrics ? format(Math.ceil(metrics.remaining)) : "—"}</dd>
        <dt>${t("contribution")}</dt>
        <dd>${metrics ? `${format(metrics.contribution, 1)}%` : "—"}</dd>
      </dl>
    `;
  };
  const mobileResults = () => html`
    <div class="sc-mobile">
      ${c.groups().map((group) => {
        const row = group.representative ?? group.charts[0]!,
          open = c.expanded.has(group.id);
        return html`
          <article class="surface stack">
            ${resultSong(host, row.song)}${mobileMetrics(row)}
            <button
              class="button button--text"
              aria-expanded=${String(open)}
              aria-controls=${`sc-mobile-${group.id}`}
              @click=${() => {
                if (open) c.expanded.delete(group.id);
                else c.expanded.add(group.id);
                host.requestUpdate();
              }}
            >
              ${group.charts.length > 1 ? t("coverage", {
                done: group.charts.filter(chart => chart.status === "complete").length, total: group.charts.length,
              }) + separator() : nothing}${t("details")}
            </button>
            <div id=${`sc-mobile-${group.id}`} class="stack" ?hidden=${!open}>
              ${group.charts.map((chart) => {
                const metrics = chart.hit?.score
                  ? songMetrics(host.master!, chart.song, result, chart.hit.score.mean)
                  : null;
                return html`
                  <section class="stack">
                    <strong>${catalog.difficultyLabel(group.id, chart.song.difficulty)}</strong>
                    <span>
                      ${chart.reason ? t(chart.reason as keyof typeof COMPARISON_TEXT) : chart.status === "running" ? host.computationStatus() : chart.status === "complete" && !metrics ? t("threshold") : t(chart.status)}
                    </span>
                    ${mobileMetrics(chart)}
                    <dl class="spec-list">
                      <dt>${t("total")}</dt>
                      <dd>${metrics ? format(metrics.total) : "—"}</dd>
                      <dt>${t("average")}</dt>
                      <dd>${metrics ? format(Math.ceil(metrics.average)) : "—"}</dd>
                    </dl>
                    <div class="cluster">
                      ${
                        chart.status === "failed" || chart.status === "cancelled"
                          ? html`
                              <button
                                class="button button--text"
                                ?disabled=${host.running}
                                @click=${() => void c.start(chart.song)}
                              >
                                ${t("retry")}
                              </button>
                            `
                          : nothing
                      }
                      <button
                        class="button button--text"
                        @click=${() => c.update({ songs: s.songs.filter((song) => song.songId !== chart.song.songId || song.difficulty !== chart.song.difficulty) })}
                      >
                        ${t("remove")}
                      </button>
                    </div>
                  </section>
                `;
              })}
            </div>
          </article>
        `;
      })}
    </div>
  `;
  const headers = html`
    <th>${t("score")}</th>
    <th>${t("contribution")}</th>
    <th>${t("remaining")}</th>
  `;
  const done = rows.filter((row) => row.status === "complete").length;
  const origin = s.farmingEvent;
  const charts = (compact = false) => html`
    <button id="sc-songs" data-sc-field type="button"
      class=${compact ? "tb-condition-summary__open" : "button button--tonal button--full"}
      @click=${() => c.choose()}>
      ${compact ? html`${icon("library_music", 20)}
        <span class="tb-condition-summary__text">
          <strong>${t("choose")}</strong>
          <span>${host.t("chartCount", "{count} charts", { count: c.rows.length })}</span>
        </span>${icon("chevron_right", 20)}` : html`${t("choose")}${separator()}${c.rows.length}`}
    </button>`;
  return toolLayout(
    host,
    html`
      <section class="surface stack">
        ${sectionHeading({ icon: "tune", label: t("conditions") })}
        ${host.classicLayout || !host.compactConditions ? charts() : nothing}
        ${songRulesControl(host, s.songRules, songRules => c.update({songRules}), true)}
        ${select(
          "sc-target",
          "buttons",
          t("target"),
          s.target,
          [
            { value: "SS", label: "SS" },
            { value: "S", label: "S" },
          ],
          (value) => c.update({ target: value as "S" | "SS" }),
        )}
        ${select(
          "sc-players",
          "buttons",
          t("players"),
          String(s.players),
          [2, 3, 4, 5].map((value) => ({ value: String(value), label: String(value) })),
          (value) => c.update({ players: Number(value) }),
        )}
        ${select(
          "sc-mode",
          "buttons",
          t("mode"),
          s.mode ?? "",
          [
            { value: "", label: t("select") },
            { value: "ap", label: t("ap") },
            { value: "custom", label: t("custom"), disabled: !CUSTOM_ACCURACY },
          ],
          (value) => c.update({ mode: value === "ap" || value === "custom" ? value : null }),
        )}
        ${host.hasMission("JustCount", c.effectiveSettings.songs) ? number("sc-just", t("just"), s.just, (value) => c.update({ just: value }), 100) : nothing}
        ${
          s.mode === "custom"
            ? html`
                ${number("sc-great", t("great"), s.great, (value) => c.update({ great: value }), 100)}${number("sc-miss", t("miss"), s.missEvery, (value) => c.update({ missEvery: value }))}
              `
            : nothing
        }
        <div id="sc-rank" tabindex="-1">
          ${rangeRankControl(host, s.ranks, (range, rank) => {
            const ranks = [...s.ranks] as typeof s.ranks;
            ranks[range] = rank;
            c.update({ ranks });
          }, s.players)}
        </div>
        ${accordion({
          id: "sc-conditions",
          label: t("details"),
          supportingText: [...c.team().members, ...c.team().snaps].some((card) => Object.values(card).includes(null))
            ? t("unknown")
            : t("play"),
          expanded: c.expanded.has(-1),
          onExpandedChange: (open) => {
            if (open) c.expanded.add(-1);
            else c.expanded.delete(-1);
            host.requestUpdate();
          },
          content: conditions(host),
        })}
        ${
          c.submitted && c.issues.length
            ? html`
                <div id="sc-issues" tabindex="-1">
                  <strong>${t("issues")}</strong>
                  <ul>
                    ${c.issues.map(
                      (issue) => html`
                        <li>
                          <a
                            href=${"#" + issue.field}
                            @click=${(e: Event) => {
                              e.preventDefault();
                              void host.focusInput(issue.field);
                            }}
                          >
                            ${issue.slot === undefined ? "" : t("slot", { slot: issue.slot + 1 }) + separator()}${t(issue.reason as keyof typeof COMPARISON_TEXT)}
                          </a>
                        </li>
                      `,
                    )}
                  </ul>
                </div>
              `
            : nothing
        }
      </section>
      ${
        rows.length
          ? html`
              <button
                class="button button--text tb-run__results"
                type="button"
                @click=${() => host.querySelector("#sc-results")?.scrollIntoView({ block: "start" })}
              >
                ${host.t("viewResults", "View results")}
              </button>
            `
          : nothing
      }
      ${eventBonus(host)}
    `,
    html`
      <div class="tb-run">
        <button
          class="button button--full tb-run__button"
          type="button"
          ?disabled=${host.running && !c.running}
          @click=${() => (c.running ? c.stop() : void c.start())}
        >
          ${c.running ? t("stop") : host.running ? t("busy") : t("start")}
        </button>
      </div>
    `,
    html`
      <div class="stack stack--loose">
        ${editor}
        <section id="sc-results" class="surface stack">
          ${sectionHeading({ icon: "music_note", label: t("title") })}
          ${
            rows.length
              ? html`
                  <div class="row row--wrap">
                    <span role="status" class="tabular">${c.stale ? host.t("stale", "Conditions changed") : t("coverage", { done, total: rows.length })}</span>
                  </div>
                  <md-linear-progress
                    .value=${rows.length ? done / rows.length : 0}
                    aria-label=${t("coverage", { done, total: rows.length })}
                  ></md-linear-progress>
                  ${select(
                    "sc-sort",
                    host.compactConditions ? "select" : "buttons",
                    t("sort"),
                    s.sort,
                    [
                      { value: "contribution", label: t("contribution") },
                      { value: "score", label: t("score") },
                      { value: "remaining", label: t("remaining") },
                    ],
                    (value) => c.update({ sort: value as typeof s.sort }),
                  )}
                `
              : nothing
          }
          ${
            rows.length
              ? html`
                  ${mobileResults()}
                  <div class="table-scroll sc-desktop" role="region" tabindex="0" aria-label=${t("title")}>
                    <table class="data-table sc-results">
                      <thead>
                        <tr>
                          <th>${t("song")}</th>
                          ${headers}
                        </tr>
                      </thead>
                      <tbody>
                        ${repeat(
                          c.groups(),
                          (group) => group.id,
                          (group) => {
                            const row = group.representative,
                              open = c.expanded.has(group.id),
                              completed = group.charts.filter((chart) => chart.status === "complete").length;

                            return html`
                              <tr data-sc-song=${group.id}>
                                <th scope="row">
                                  ${resultSong(host, row?.song ?? group.charts[0]!.song)}
                                  <button
                                    class="button button--text"
                                    type="button"
                                    aria-expanded=${String(open)}
                                    aria-controls=${`sc-chart-${group.id}`}
                                    @click=${() => {
                                    if (open) c.expanded.delete(group.id);
                                    else c.expanded.add(group.id);
                                    host.requestUpdate();
                                  }}
                                  >
                                    ${group.charts.length > 1
                                      ? t("coverage", { done: completed, total: group.charts.length }) : t("details")}
                                  </button>
                                </th>
                                ${metricsCells(row)}
                              </tr>
                              <tr id=${`sc-chart-${group.id}`} ?hidden=${!open}>
                                <td colspan="4">
                                  <table class="data-table">
                                    <thead>
                                      <tr>
                                        <th>${t("difficulty")}</th>
                                        ${headers}
                                        <th>${t("details")}</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      ${group.charts.map((chart) => {
                                      const metrics = chart.hit?.score
                                        ? songMetrics(host.master!, chart.song, result, chart.hit.score.mean)
                                        : null;
                                      const missions = host
                                        .master!.songs.get(group.id)
                                        ?.gekisoMissions.map(
                                          (id) => ({ 1: "COMBO", 2: "LUCK", 3: "JUST" })[id as 1 | 2 | 3] ?? "—",
                                        )
                                        .join(separator());
                                      return html`
                                        <tr>
                                          <th>${catalog.difficultyLabel(group.id, chart.song.difficulty)}</th>
                                          ${metricsCells(chart)}
                                          <td>
                                            <span>
                                              ${chart.reason ? t(chart.reason as keyof typeof COMPARISON_TEXT) : chart.status === "complete" && !metrics ? t("threshold") : chart.status === "running" ? host.computationStatus() : t(chart.status)}
                                            </span>
                                            <dl class="spec-list">
                                              <dt>${t("total")}</dt>
                                              <dd>${metrics ? format(metrics.total) : "—"}</dd>
                                              <dt>${t("average")}</dt>
                                              <dd>${metrics ? format(Math.ceil(metrics.average)) : "—"}</dd>
                                              <dt>${t("score")}</dt>
                                              <dd>${chart.hit?.score ? format(chart.hit.score.mean) : "—"}</dd>
                                              <dt>${t("rank")}</dt>
                                              <dd>${missions}${separator()}${result.ranks.map(rank => rank ?? "—").join(" / ")}</dd>
                                            </dl>
                                            ${
                                              chart.status === "failed" || chart.status === "cancelled"
                                                ? html`
                                                    <button
                                                      class="button button--text"
                                                      type="button"
                                                      ?disabled=${host.running}
                                                      @click=${() => void c.start(chart.song)}
                                                    >
                                                      ${t("retry")}
                                                    </button>
                                                  `
                                                : nothing
                                            }
                                            <button
                                              class="button button--text"
                                              type="button"
                                              @click=${() => c.update({ songs: s.songs.filter((song) => song.songId !== chart.song.songId || song.difficulty !== chart.song.difficulty) })}
                                            >
                                              ${t("remove")}
                                            </button>
                                          </td>
                                        </tr>
                                      `;
                                    })}
                                    </tbody>
                                  </table>
                                </td>
                              </tr>
                            `;
                          },
                        )}
                      </tbody>
                    </table>
                  </div>
                `
              : html`
                  <div class="state">
                    <p class="state__title">${t("empty")}</p>
                  </div>
                `
          }
        </section>
      </div>
    `,
    { quickInputs: !host.classicLayout ? charts(true) : undefined,
      mobileAction: !host.classicLayout && !host.running && rows.length && done === rows.length && !c.stale
      ? origin ? html`<button type="button" class="button button--full tb-run__button"
          @click=${() => openRewards(host, origin)}>${host.t("farm.teamRewards", "Check event rewards with this team")}</button>`
        : mobileSaveAction(host, 1)
      : null },
  );
}
