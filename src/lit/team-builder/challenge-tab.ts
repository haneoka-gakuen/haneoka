// L3 — GEB
// Input: An account's challenge draft, visible events with their pinned challenge or trial tracks, and an optional event or ranking link.
// Output: A scoring goal for a single trial or challenge chart or an event total, with a return link to the source.
// Pos: [Map](../L2-2.md); event challenge task in the shared team workspace.
// Effects/Dependencies: Updates the challenge draft and current URL, delegates search and saving to the existing engine and results.
import { html, nothing } from "lit";
import { join } from "lit/directives/join.js";
import type { TeamBuilder } from "../team-builder";
import type { BuildSettings } from "./types";
import type { TrialMission } from "../../lib/team-builder/trial-mission";
import { latestStartedEvent, playConditions, renderBuildRun, renderCandidates, songList } from "./build-tab";
import { choiceField, sectionHeading } from "./catalog";
import { renderResults, searchMobileAction } from "./results";
import { renderScoreGoal, scoreGoal, scoreGoalLabel } from "./score-goal";
import { countChallengeSongs } from "../../lib/team-builder/challenge-total";
import { ChallengeTotal, totalControls, totalResults } from "./challenge-total";
import { mobileSaveAction, toolLayout } from "./tool-layout";
import { icon } from "../ui/icon";
import { coverRail } from "../ui/cover-rail";
import { GAME_RECORDS_REGIONS } from "../shared/game-records";

import { separator } from "../../lib/natural-text";
const trialRuleParams = ["trialDifficulty", "trialLevel", "trialBand", "trialGoals", "trialMission"] as const;

function queryInteger(params: URLSearchParams, name: string, minimum = 1) {
  const raw = params.get(name);
  if (raw === null) return null;
  const value = Number(raw);
  return raw.trim() !== "" && Number.isSafeInteger(value) && value >= minimum ? value : NaN;
}

export class ChallengeController {
  private route = new URLSearchParams();
  private unavailable: Pick<BuildSettings, "eventId" | "songs"> | null = null;

  readonly total: ChallengeTotal;
  constructor(private readonly host: TeamBuilder) { this.total = new ChallengeTotal(host); }

  readRoute(params: URLSearchParams) {
    this.route = new URLSearchParams(params);
    this.unavailable = null;
  }
  clearOwnerRoute() {
    this.readRoute(new URLSearchParams());
    const url = new URL(location.href);
    for (const key of ["event", "challenge", "song", "difficulty", "region", "returnEvent", "returnChallenge", "ranking", "trialSongs", "returnBoard", ...trialRuleParams])
      url.searchParams.delete(key);
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }
  get settings(): BuildSettings {
    const s = this.host.settings;
    const selection = this.unavailable ? { ...s, ...this.unavailable } : s;
    const trial = this.isTrial(selection.eventId);
    const mission = this.mission(selection.eventId);
    if (mission) return {
      ...selection, goal: mission.mode === "gekiso" ? "gekiso" : "score",
      challengeRules: mission.mode === "trial", challengeTotal: false, aggregation: "individual",
      criterion: "mean", scoreTarget: "none", scoreTiming: "nominal",
      arena: undefined, gekisoPlacementMode: "rank", minComboBonus: 1, justWindowMode: "off",
      minMissionMembers: [0, 0, 0],
    };
    if (trial) {
      const challengeTotal = !this.unavailable && this.total.selected;
      return { ...selection, challengeRules: true, challengeTotal,
        ...(challengeTotal ? { goal: "score", songs: this.total.charts(selection.eventId), aggregation: "individual",
          criterion: "max", scoreTarget: "none", scoreTiming: "nominal" } as const : {}) };
    }
    if (this.unavailable) return selection;
    if (s.challengeTotal) return { ...s, songs: this.total.selected ? this.total.charts(s.eventId) : [],
      aggregation: this.total.shared ? "mean" : "individual", criterion: this.total.shared ? "mean" : "max",
      scoreTarget: "none", scoreTiming: this.total.mode === "best-timing" ? "best" : "nominal" };
    return s;
  }

  events() {
    const { catalog, data } = this.host;
    return catalog?.events().filter(({ id }) =>
      (data?.crossServer?.owners.events?.[String(id)] ?? data?.identity.server) === this.host.server &&
      data?.events[String(id)]?.kind !== "planner-event") ?? [];
  }

  isTrial(eventId: number | null) {
    return eventId !== null && this.host.data?.events[String(eventId)]?.eventType === 2;
  }

  missions(eventId: number | null) {
    return this.host.data?.trialMissions?.filter(row => row.eventId === eventId) ?? [];
  }

  mission(eventId: number | null = this.host.settings.eventId) {
    if (this.route.get("trialGoals") !== "1" || !this.isTrial(eventId)) return undefined;
    const rows = this.missions(eventId);
    const selected = queryInteger(this.route, "trialMission");
    return rows.find(row => row.id === selected) ?? rows[0];
  }

  selectMission(eventId: number, id?: number) {
    const url = new URL(location.href);
    url.searchParams.set("event", String(eventId));
    for (const key of ["challenge", "song", "difficulty", "region", "ranking", "trialSongs", ...trialRuleParams])
      url.searchParams.delete(key);
    url.searchParams.set("trialGoals", "1");
    if (id) url.searchParams.set("trialMission", String(id));
    this.readRoute(url.searchParams);
    history.replaceState(history.state, "", url);
    this.applyRoute();
  }

  label(eventId: number | null) {
    return this.isTrial(eventId) ? this.host.t("challenge.trial", "Trial Songs")
      : this.host.t("nav.challenge", "Challenge song ranking");
  }

  tracks(eventId: number | null, scopeToMission = true) {
    const { catalog, data } = this.host;
    if (eventId === null || !catalog) return [];
    const now = Date.now();
    if (this.isTrial(eventId)) {
      const event = this.host.master?.events.get(eventId);
      if (!event?.startAt || event.startAt > now) return [];
      const mission = scopeToMission ? this.mission(eventId) : undefined;
      if (mission && mission.mode !== "trial") {
        const section = mission.objective.kind === "gekiso-combo" ? 1
          : mission.objective.kind === "luck" ? 2 : mission.objective.kind === "just" ? 3 : 0;
        return catalog.normalEventSongIds(eventId).flatMap(liveMusicId => {
          const song = this.host.master?.songs.get(liveMusicId);
          if (!song || (mission.mode === "gekiso" && (!song.gekisoMissions.length ||
              section && !song.gekisoMissions.includes(section))) ||
              !this.difficultyRows(liveMusicId, eventId).length) return [];
          return [{ id: liveMusicId, liveMusicId, eventId, musicType: song.musicType }];
        });
      }
      const startAt = event.startAt;
      return (data?.trialMusic ?? []).filter(track => track.eventId === eventId &&
        track.startAt <= now && (!event.endAt || track.startAt < event.endAt) &&
        (!track.endAt || Math.max(startAt, track.startAt) < track.endAt) &&
        (scopeToMission ? this.difficultyRows(track.liveMusicId, eventId) : catalog.difficultyRows(track.liveMusicId)).length > 0);
    }
    const regional = this.total.rankedEvent(eventId);
    // A challenge song may debut with its event, so the event's own tracks count as visible.
    return catalog.challengeSongs(eventId).filter(track =>
      catalog.difficultyRows(track.liveMusicId).length > 0 &&
      (regional?.challenges.find(row => Number(row.id) === track.id)?.enabled ??
        data?.events[String(eventId)]?.musicRankingDisabled !== true));
  }

  difficultyRows(songId: number, eventId: number | null) {
    const catalog = this.host.catalog!;
    const rows = catalog.difficultyRows(songId);
    if (!this.isTrial(eventId) || queryInteger(this.route, "event") !== eventId || this.route.has("trialSongs"))
      return rows;
    const mission = this.mission(eventId);
    const difficulty = mission?.minimumDifficulty ?? (queryInteger(this.route, "trialDifficulty") || 0);
    const level = mission?.minimumLevel ?? (queryInteger(this.route, "trialLevel") || 0);
    const band = mission?.bandId ?? (queryInteger(this.route, "trialBand") || 0);
    if (band && !catalog.songBands(songId).includes(band)) return [];
    if (mission?.musicType) {
      const trial = mission.mode === "trial" ? this.host.data?.trialMusic?.find(
        track => track.eventId === eventId && track.liveMusicId === songId,
      ) : undefined;
      if ((trial?.musicType || this.host.master?.songs.get(songId)?.musicType) !== mission.musicType) return [];
    }
    return rows.filter(row => Number(row.difficulty) >= difficulty && (!level || Number(row.playLevel) >= level));
  }

  private chart(songId: number, requested: number | null, eventId: number | null) {
    const rows = this.difficultyRows(songId, eventId);
    const levels = rows.map(row => Number(row.difficulty));
    const difficulty = requested ?? this.host.songDifficulties.find(id => levels.includes(id)) ?? levels[0];
    return difficulty !== undefined && levels.includes(difficulty) ? [{ songId, difficulty }] : [];
  }

  private trackFor(eventId: number | null, tracks = this.tracks(eventId)) {
    if (!this.wantedChart || (this.wantedEvent && eventId !== queryInteger(this.route, "event"))) return undefined;
    const challenge = queryInteger(this.route, "challenge");
    const song = queryInteger(this.route, "song");
    return tracks.find(track => (challenge === null || challenge === track.id) && (song === null || song === track.liveMusicId));
  }

  get waitingForDifficulty() {
    return this.fromSingleBoard && !this.route.has("difficulty") && !!this.trackFor(this.settings.eventId);
  }

  applyRoute() {
    const host = this.host;
    if (!host.view || !host.catalog || (this.route.has("server") && this.route.get("server") !== host.data?.identity.server)) return;
    const current = host.settings;
    const events = this.events();
    const requestedEvent = queryInteger(this.route, "event");
    // A newer started event replaces a remembered choice once, as in the other event workspaces.
    const latest = latestStartedEvent(events);
    const follow = requestedEvent === null && latest !== undefined && (current.eventId === null || current.eventLatestSeen !== latest.id);
    const newest = latestStartedEvent(events.filter(event => this.tracks(event.id).length));
    const eventId = requestedEvent ?? (follow ? newest?.id ?? null : current.eventId) ?? newest?.id ?? null;
    const event = events.find(row => row.id === eventId);
    const tracks = this.tracks(event?.id ?? null);
    const difficulty = queryInteger(this.route, "difficulty", 0);
    const selected = this.trackFor(event?.id ?? null, tracks);
    const waiting = !!selected && this.fromSingleBoard && difficulty === null;
    let songs = current.songs.filter(ref => tracks.some(track => track.liveMusicId === ref.songId) &&
      this.difficultyRows(ref.songId, event?.id ?? null).some(row => Number(row.difficulty) === ref.difficulty)).slice(0, 1);
    if (this.wantedChart) {
      songs = selected && !waiting ? this.chart(selected.liveMusicId, difficulty, event?.id ?? null) : [];
    } else if (requestedEvent !== null && current.eventId !== requestedEvent) songs = [];
    const trial = this.isTrial(event?.id ?? null);
    const challengeTotal = trial
      ? !this.wantedChart && !this.mission(event?.id ?? null) && this.route.get("trialSongs") === "all"
      : this.route.get("ranking") === "total" || (!this.wantedEvent && !!current.challengeTotal && !this.isTrial(current.eventId));
    if (trial && !this.wantedChart && !challengeTotal && !songs.length && tracks[0])
      songs = this.chart(tracks[0].liveMusicId, null, event!.id);
    const selection = { eventId: event?.id ?? null, eventLatestSeen: follow || requestedEvent !== null ? latest?.id ?? null : current.eventLatestSeen, songs, challengeTotal };
    if ((requestedEvent !== null && !event) || (this.wantedChart && !songs.length && !waiting)) {
      this.unavailable = selection;
    } else {
      this.unavailable = null;
      const challengeBoard = this.routeBoard();
      const oldSong = current.songs[0], newSong = songs[0];
      if (challengeTotal !== !!current.challengeTotal || selection.eventId !== current.eventId || selection.eventLatestSeen !== current.eventLatestSeen || oldSong?.songId !== newSong?.songId || oldSong?.difficulty !== newSong?.difficulty ||
          challengeBoard?.region !== current.challengeBoard?.region || challengeBoard?.eventId !== current.challengeBoard?.eventId ||
          challengeBoard?.challengeId !== current.challengeBoard?.challengeId) {
        const patch = { ...selection, challengeBoard };
        if (requestedEvent !== null && host.snapshot?.owner !== undefined) host.updateSettings(patch);
        else host.settings = { ...current, ...patch };
      }
    }
    host.requestUpdate();
  }

  select(eventId: number, challengeId?: number, difficulty?: number, total = false, regular = false) {
    const track = this.tracks(eventId).find(row => row.id === challengeId);
    const url = new URL(location.href);
    const board = this.isTrial(eventId) ? null : this.routeBoard();
    if (this.isTrial(eventId)) url.searchParams.delete("region");
    const songs = track && (difficulty !== undefined || !this.fromSingleBoard) ? this.chart(track.liveMusicId, difficulty ?? null, eventId) : [];
    if (regular || total || queryInteger(this.route, "event") !== eventId)
      for (const key of trialRuleParams) url.searchParams.delete(key);
    url.searchParams.set("event", String(eventId));
    for (const key of ["challenge", "song", "difficulty", "returnEvent", "returnChallenge", "ranking", "trialSongs", "returnBoard"]) url.searchParams.delete(key);
    if (board) {
      url.searchParams.set("region", board.region);
      if (eventId !== board.eventId) url.searchParams.set("returnEvent", String(board.eventId));
      if (board.challengeId === 0) url.searchParams.set("returnBoard", "total");
      else if (challengeId !== board.challengeId) url.searchParams.set("returnChallenge", String(board.challengeId));
    }
    if (total) {
      if (this.isTrial(eventId)) url.searchParams.set("trialSongs", "all");
      else url.searchParams.set("ranking", "total");
    }
    if (track) {
      url.searchParams.set("challenge", String(track.id));
      url.searchParams.set("song", String(track.liveMusicId));
      if (songs[0]) url.searchParams.set("difficulty", String(songs[0].difficulty));
    }
    this.readRoute(url.searchParams);
    history.replaceState(history.state, "", url);
    this.host.updateSettings({ eventId, songs, challengeBoard: board, challengeTotal: total });
  }

  private routeBoard(): NonNullable<BuildSettings["challengeBoard"]> | null {
    if (this.isTrial(queryInteger(this.route, "event") ?? this.host.settings.eventId)) return null;
    if (!this.wantedEvent) return this.host.settings.challengeBoard ?? null;
    const region = this.route.get("region");
    const eventId = queryInteger(this.route, "returnEvent") ?? queryInteger(this.route, "event");
    const challengeId = this.route.get("returnBoard") === "total" ? 0 :
      queryInteger(this.route, "returnChallenge") ?? queryInteger(this.route, "challenge");
    if (!eventId || challengeId === null || !Number.isFinite(challengeId)) return null;
    return ((this.host.server === "jp" && region === "jp") ||
      (this.host.server === "intl" && (region === "en" || region === "tw" || region === "kr"))) ? { eventId, challengeId, region } : null;
  }
  get region() { return this.routeBoard()?.region; }
  get fromSingleBoard() { return (this.routeBoard()?.challengeId ?? 0) > 0; }

  selectedTrack(eventId: number | null, songId: number | undefined, tracks = this.tracks(eventId)) {
    return songId === undefined ? this.trackFor(eventId, tracks) : tracks.find(row => row.liveMusicId === songId);
  }

  get returnHref() {
    const { host } = this;
    const base = `/${host.server}/${host.locale}/events/`;
    const board = this.routeBoard();
    if (board) {
      const params = new URLSearchParams({ event: String(board.eventId), region: board.region, board: board.challengeId === 0 ? "total" : "challenge" });
      if (board.challengeId) params.set("challenge", String(board.challengeId));
      return `${base}tracker/?${params}`;
    }
    const event = this.settings.eventId ?? queryInteger(this.route, "event");
    return event && host.data?.events[String(event)] ? `${base}${event}/` : null;
  }
  get sourceIsTotal() { return this.routeBoard()?.challengeId === 0; }
  get wantedEvent() { return this.route.has("event"); }
  get wantedChart() { return this.route.has("challenge") || this.route.has("song"); }
}

const missionLabels = {
  score: "Score", life: "LIFE", judgement: "Judgement", combo: "Combo",
  "gekiso-score": "GEKISO score", just: "GEKISO JUST", "gekiso-combo": "GEKISO COMBO", luck: "GEKISO LUCK",
} as const;

function missionKindLabel(host: TeamBuilder, row: TrialMission) {
  return host.t(`trialGoal.${row.objective.kind}`, missionLabels[row.objective.kind]);
}

function missionControls(host: TeamBuilder, challenge: ChallengeController, selected: TrialMission, missions: TrialMission[]) {
  const firstByKind = [...new Map(missions.slice().reverse().map(row => [row.objective.kind, row])).values()].reverse();
  const sameKind = missions.filter(row => row.objective.kind === selected.objective.kind);
  const normalMax = Math.max(0, ...missions.filter(row => !row.ex).map(row => row.level));
  const target = selected.objective;
  const grade = ["", "MISS", "BAD", "GOOD", "GREAT", "PERFECT", "JUST"][target.judgement ?? 0];
  const value = target.target.toLocaleString(host.locale);
  const rule = target.fullCombo ? "FULL COMBO" : target.kind === "judgement" ? `≤ ${value} ${grade}` : `≥ ${value}`;
  return html`
    <div class="row row--wrap">
      ${choiceField({
        type: "select", label: host.common("catalog.events.labels.trialObjectives", "Trial Goals"),
        value: selected.objective.kind,
        options: firstByKind.map(row => ({ value: row.objective.kind, label: missionKindLabel(host, row) })),
        onSelect: value => challenge.selectMission(selected.eventId, firstByKind.find(row => row.objective.kind === value)?.id),
      })}
      ${choiceField({
        type: "select", label: host.common("common.fields.level", "Level"), value: String(selected.id),
        options: sameKind.map(row => ({
          value: String(row.id), label: row.ex ? `EX Lv.${row.level - normalMax}` : `Lv.${row.level}`,
        })),
        onSelect: value => challenge.selectMission(selected.eventId, Number(value)),
      })}
    </div>
    <span class="tb-results__meta">${rule}</span>
  `;
}

export function renderChallengeTab(host: TeamBuilder) {
  const { challenge, catalog } = host;
  const s = host.searchSettings;
  const events = challenge.events();
  const event = events.find(row => row.id === s.eventId);
  const tracks = challenge.tracks(event?.id ?? null);
  const song = s.songs[0];
  const track = challenge.selectedTrack(event?.id ?? null, song?.songId, tracks);
  const trial = challenge.isTrial(event?.id ?? null);
  const mission = challenge.mission(s.eventId);
  const ordinaryGoal = event && mission && mission.mode !== "trial" ? mission : undefined;
  const missions = challenge.missions(s.eventId);
  const total = !mission && challenge.total.selected;
  const objectives = host.common("catalog.events.labels.trialObjectives", "Trial Goals");
  const allLabel = trial ? host.t("challenge.allTrial", "Calculate all trial songs") : host.t("challenge.all", "All challenge songs");
  const title = mission ? objectives : trial ? challenge.label(s.eventId) : host.t("challenge.title", "Challenge song ranking");
  const goal = mission ? missionKindLabel(host, mission) : scoreGoalLabel(host, scoreGoal(s), trial);
  const unavailable = host.t("unavailable", "Unavailable");
  const region = trial ? undefined : GAME_RECORDS_REGIONS.find(option => option.value === challenge.region);
  const scope = region && [
    host.common(`community.stories.assetRegions.${host.server}`, host.server === "jp" ? "Japan" : "Global"),
    host.common(`catalog.rankings.songs.${region.key}`, region.value),
  ].join(host.locale.startsWith("zh") ? "、" : separator(host.locale));
  const compact = host.compactConditions && !host.classicLayout;
  const goalSongs = ordinaryGoal ? songList(host, s.songs, ([chart]) => {
    challenge.select(ordinaryGoal.eventId, chart?.songId, chart?.difficulty);
  }, true, undefined, "tb-songs", tracks.flatMap(({ liveMusicId }) =>
    challenge.difficultyRows(liveMusicId, ordinaryGoal.eventId).map(row => ({
      songId: liveMusicId, difficulty: Number(row.difficulty),
    }))), {
    compact: !host.classicLayout,
    context: `trial-goal:${ordinaryGoal.eventId}:${ordinaryGoal.id}`,
    songRules: null,
  }) : undefined;
  const summaryParts = (total ? [event?.name, allLabel, challenge.total.modeLabel()] :
    ordinaryGoal && !host.classicLayout ? [event?.name, goal] :
    [scope, event?.name, track && catalog!.songTitleContent(track.liveMusicId), song && catalog!.difficultyLabel(song.songId, song.difficulty), goal])
    .filter(Boolean);
  const summary = html`${join(summaryParts, separator())}`;
  const back = challenge.returnHref;
  const returnLink = back ? html`<a class="button button--text" href=${back}>${icon("arrow_back", 18)}${host.t(
    challenge.sourceIsTotal ? "challenge.backTotal" : challenge.region ? "challenge.backRanking" : "challenge.backEvent",
    challenge.region ? "Return to ranking" : "Return to event")}</a>` : nothing;
  const returnWithResults = challenge.fromSingleBoard && !total && !!host.results?.results.length && !host.stale;
  const quickChart = compact && !ordinaryGoal && challenge.fromSingleBoard && !total && !!track;
  const difficulty = (type: "buttons" | "select") => track ? choiceField({
    type, label: host.t("difficulty", "Difficulty"), value: String(song?.difficulty ?? ""),
    options: challenge.difficultyRows(track.liveMusicId, event?.id ?? null).map(row => ({
      value: String(row.difficulty), label: catalog!.difficultyLabel(track.liveMusicId, Number(row.difficulty)),
    })),
    onSelect: value => challenge.select(event!.id, track.id, Number(value)),
  }) : nothing;
  const completed = total && challenge.total.result && !challenge.total.stale && !challenge.total.resumable
    ? countChallengeSongs(challenge.total.result) : null;
  return toolLayout(host, () => html`
    <section class="surface stack">
      <div class="row row--between row--wrap">
        ${sectionHeading({ icon: "emoji_events", label: title })}
        ${!compact && !returnWithResults ? returnLink : nothing}
      </div>
      ${scope ? html`<span class="tb-results__meta">${scope}</span>` : nothing}
      <div id="tb-event" data-tb-field tabindex="-1">${choiceField({
        type: "select", label: host.t("event", "Event"), value: String(event?.id ?? ""),
        options: [...(event ? [] : [{ value: "", label: challenge.wantedEvent ? unavailable : host.t("needEvent", "Choose an event"), disabled: true }]),
          ...events.map(row => ({ value: String(row.id), label: row.name }))],
        onSelect: value => challenge.select(Number(value)),
      })}</div>
      <div id=${goalSongs ? nothing : "tb-songs"} class="stack" ?data-tb-field=${!goalSongs} tabindex=${goalSongs ? nothing : "-1"}>
        ${(missions.length || challenge.total.enabled(event?.id ?? null)) ? choiceField({
          type: "buttons", label: trial ? challenge.label(s.eventId) : host.t("challenge.board", "Ranking"),
          value: mission ? "mission" : total ? "all" : "single",
          options: [{ value: "single", label: trial ? host.t("challenge.singleTrial", "Single song") : host.t("challenge.single", "Single song"), disabled: !mission && !tracks.length },
            { value: "all", label: allLabel }, ...(missions.length ? [{ value: "mission", label: objectives }] : [])],
          onSelect: value => value === "mission" ? challenge.selectMission(event!.id) :
            challenge.select(event!.id, undefined, undefined, value === "all", true),
        }) : nothing}
        ${mission ? missionControls(host, challenge, mission, missions) : nothing}
        ${goalSongs ? host.classicLayout ? goalSongs : nothing : !total ? tracks.length ? coverRail({
          locale: host.locale,
          label: trial ? title : host.t("planChallengeSongs", "Challenge songs"),
          idPrefix: "tb-challenge-song",
          selected: track?.id ?? null,
          onSelect: (id) => challenge.select(event!.id, id),
          items: tracks.map((row) => {
            const band = catalog!.bandIcon(catalog!.songBands(row.liveMusicId)[0] ?? 0);
            return { id: row.id, options: catalog!.songOptions(row.liveMusicId, undefined, row.musicType), band: band || undefined };
          }),
        }) : html`<span class="tb-results__meta">${unavailable}</span>` : nothing}
        ${total ? totalControls(host) : track && !goalSongs ? html`
          <div id=${quickChart && !host.conditionsOpen ? nothing : "tb-challenge-difficulty"} data-tb-field tabindex="-1">${difficulty("buttons")}</div>` : nothing}
      </div>
      ${trial ? nothing : html`<span class="tb-results__meta">${host.t("challengeRules", "Challenge live rules (event parameter bonus)")}${total ? html`${separator()}${goal}` : nothing}</span>`}
      ${total || mission ? nothing : renderScoreGoal(host, s, patch => host.updateSettings(patch), trial)}
      ${playConditions(host, s)}
    </section>
    ${renderCandidates(host)}`, renderBuildRun(host), html`
      ${total ? html`${totalResults(host)}
        ${!trial && !challenge.sourceIsTotal ? html`<a class="button button--text" href=${`/${host.server}/${host.locale}/events/tracker/?event=${s.eventId}&region=${challenge.total.region}&board=total`}>${host.t("challenge.regional","Regional leaderboard")}</a>` : nothing}` :
        renderResults(host, { resultAction: returnWithResults ? returnLink : nothing })}`, {
    summary,
    primaryInputs: host.classicLayout ? undefined : goalSongs,
    quickInputs: compact && (quickChart || (back && !returnWithResults)) ? html`
      <div class="row row--between row--wrap tb-challenge-quick">
        ${quickChart && !host.conditionsOpen ? html`<div id="tb-challenge-difficulty" data-tb-field tabindex="-1">${difficulty("select")}</div>` : nothing}
        ${!returnWithResults ? returnLink : nothing}
      </div>` : nothing,
    mobileAction: total ? mobileSaveAction(host, completed?.covered ?? 0) : searchMobileAction(host),
  });
}
