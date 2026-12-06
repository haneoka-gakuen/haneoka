// L3 — GEB
// Input: Persistent local Box, release data, seat conditions and authenticated room state.
// Output: Same-room rounds, seat submissions and personal team saves from current and previous results.
// Pos: [Map](../L2-2.md); GEKISO section of the team builder.
// Effects/Dependencies: Shares explicit submissions and saves selected results into the local account.
import "@material/web/textfield/outlined-text-field.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import { LitElement, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { resultCard, saveFormation, saveFormationCopyButton, teamFormation } from "./results";
import { LazyImages } from "../ui/lazy-images";
import { gameToolAccountName } from "../game-tool-account-picker";
import { modal } from "../ui/modal";
import { accordion } from "../ui/accordion";
import { choiceField, sectionHeading } from "./catalog";
import { boostControl } from "./boost-control";
import { songList } from "./build-tab";
import type { SongRef } from "../../lib/team-builder/engine/api";
import { icon } from "../ui/icon";
import { iconButton } from "../ui/controls";
import { tileMedia } from "../ui/tile";
import { navigationDocumentUrl } from "../../lib/document-url";
import { songMissions } from "../../lib/catalog-filters";
import { isReleasedContent } from "../../lib/content-release";
import { snackbar } from "../../lib/snackbar";
import { availableOnServer, type Formation } from "../../lib/team-builder/song-comparison";
import type { BoxView } from "../../lib/team-builder/sync/box-view";
import { assertRoomRelease, exportRoomPlayer, type EventRoomDraft, type RoomPlayer, type RoomResult, type RoomSettings } from "../../lib/team-builder/cooperative-room";
import type { TeamBuilder } from "../team-builder";
import { RoomConnection, RoomRequestError, lastRoomId, roomIdValid, type RoomRecommendation, type RoomView } from "./room-connection";
import { toolLayout } from "./tool-layout";
import { specList } from "../ui/spec";

import { separator } from "../../lib/natural-text";
type SeatStatus = "waiting" | "checking" | "pending" | "ready";
type SeatDraft = { difficulty: number | null; just: number; great: number; missEvery: number; team: string; boost?: number };
type NextRoundDraft = { song: SongRef; expanded: boolean };
type RoomTeamSave = {
  roomId: string;
  seatId: number;
  round: number;
  source: "current" | "previous";
  owner: string;
  recommendation: RoomRecommendation;
};
type SubmissionOwners = Partial<Record<number, string>>;
const freshDraft = (h: TeamBuilder): SeatDraft => {
  const live = h.buildDrafts.live;
  return {
    difficulty: null,
    just: live.just,
    great: live.playMode === "ap" ? 0 : live.great,
    missEvery: live.playMode === "ap" ? 0 : live.missEvery,
    team: "",
  };
};
const draftKey = (id: string) => "haneoka.gekiso-room.conditions." + id;
const submittedBoxKey = (id: string) => "haneoka.gekiso-room.submitted-box." + id;
const submissionOwnersKey = (id: string) => "haneoka.gekiso-room.submission-owners." + id;

function submissionOwner(roomId: string, version: number): string | undefined {
  const key = submissionOwnersKey(roomId);
  const owner = localStorage.getItem(key + "." + version);
  if (owner !== null) return owner;

  const legacyOwners = localStorage.getItem(key);
  if (legacyOwners !== null) {
    try {
      const previous: SubmissionOwners | null = JSON.parse(legacyOwners);
      const legacyOwner = previous?.[version];
      if (typeof legacyOwner === "string") return legacyOwner;
    } catch {
      // Recover the legacy current submission from its separate key.
    }
  }
  const latest = localStorage.getItem(submittedBoxKey(roomId));
  const prefix = version + ":";
  return latest?.startsWith(prefix) ? latest.slice(prefix.length) : undefined;
}

class OnlineRoom extends LitElement {
  private readonly images = new LazyImages();
  static properties = {
    builder: { attribute: false },
    eventDraft: { attribute: false },
    box: { attribute: false },
    route: {},
    server: {},
    compactConditions: { attribute: false },
    locale: { attribute: false },
  };
  declare builder: TeamBuilder;
  declare eventDraft?: EventRoomDraft;
  declare box: BoxView;
  declare route: string;
  declare server: string;
  declare compactConditions: boolean;
  declare locale: TeamBuilder["locale"];
  private readonly room = new RoomConnection(() => {
    const view = this.room.view;
    const run = view?.run;
    if (view && view.round !== this.round) {
      this.round = view.round;
      this.nextRoundDraft = undefined;
      this.seatEditor = undefined;
      this.cardDetails.clear();
      this.otherTeamsOpen = false;
      this.previousOpen = false;
      this.confirmSave = undefined;
    }
    if (this.search && (run?.id !== this.search.id || run.revision !== this.search.revision || run.complete))
      this.search.controller.abort();
    this.requestUpdate();
  });
  private round?: number;
  private nextRoundDraft?: NextRoundDraft;
  private draft!: SeatDraft;
  private submitted?: { version: number; input: string; difficulty: number; boost?: number };
  private seatEditor?: "closed" | "before-results" | "after-results";
  private loadingSubmission = false;
  private songId = 0;
  private objective: "meanScore" | "ssRate" = "meanScore";
  private sampleCount = 8;
  private seed = 0;
  private busy = false;
  private copied = false;
  private showInvite = false;
  private samplingOpen = false;
  private playOpen = false;
  private cardDetails = new Set<number>();
  private otherTeamsOpen = false;
  private previousOpen = false;
  private confirmLeave = false;
  private confirmSave?: { save: RoomTeamSave; accountName: string };
  private workspace?: HTMLElement;
  private search?: { id: string; revision: number; controller: AbortController };
  private songs?: { owner: TeamBuilder["publicData"]; catalog: TeamBuilder["catalog"]; charts: SongRef[] };

  createRenderRoot() {
    return this;
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.images.disconnect();
    this.search?.controller.abort();
    this.loadingSubmission = false;
    this.room.close();
  }
  connectedCallback() {
    super.connectedCallback();
    this.requestUpdate("route");
  }
  protected updated() {
    this.images.observe(this);
    this.refreshSubmission();
    const workspace = this.querySelector<HTMLElement>(".tb-tool") ?? undefined;
    if (workspace !== this.workspace) {
      this.workspace = workspace;
      this.builder.requestUpdate();
    }
  }
  protected willUpdate(changes: PropertyValues) {
    if (!this.builder) return;
    if (changes.has("route") || changes.has("server")) {
      if (this.room.id === this.route && this.room.id && !changes.has("server")) return;
      this.search?.controller.abort();
      this.search = undefined;
      this.busy = false;
      this.round = undefined;
      this.nextRoundDraft = undefined;
      this.copied = false;
      this.showInvite = false;
      this.playOpen = false;
      this.seatEditor = undefined;
      this.cardDetails.clear();
      this.otherTeamsOpen = false;
      this.previousOpen = false;
      this.confirmLeave = false;
      this.confirmSave = undefined;
      this.submitted = undefined;
      this.loadingSubmission = false;
      this.draft = freshDraft(this.builder);
      this.room.open(this.route || "", this.server);
      if (this.route && this.room.hasSeat) {
        const saved = localStorage.getItem(draftKey(this.route));
        if (saved) {
          try {
            Object.assign(this.draft, JSON.parse(saved));
          } catch {
            /* use Box defaults */
          }
        }
      }
    }
    this.draft ??= freshDraft(this.builder);
  }
  private url(id: string) {
    const url = navigationDocumentUrl();
    url.search = "";
    url.hash = "";
    url.searchParams.set("tab", "room");
    url.searchParams.set("server", this.server);
    if (id) url.searchParams.set("room", id);
    return url;
  }
  private navigate(id: string) {
    const target = this.url(id);
    const account = navigationDocumentUrl().searchParams.get("gameAccount");
    if (account) target.searchParams.set("gameAccount", account);
    history.replaceState(history.state, "", target);
    this.route = id;
    this.requestUpdate();
  }
  private t(key: string, fallback: string, params?: Record<string, number | string>) {
    return this.builder.t("onlineRoom." + key, fallback, params);
  }
  private async action(fn: (signal: AbortSignal) => Promise<void>) {
    if (this.busy) return;
    const signal = this.room.signal;
    this.busy = true;
    this.requestUpdate();
    try {
      await fn(signal);
    } catch (e) {
      if (!signal.aborted) {
        const error =
          e instanceof RoomRequestError
            ? this.failure(e.code)
            : e instanceof Error &&
                [
                  "room-unowned-constraint",
                  "room-release-mismatch",
                  "room-search-stalled",
                  "invalid-room-checkpoint",
                ].includes(e.message)
              ? this.failure(e.message)
              : e instanceof TypeError && /fetch|network/i.test(e.message)
                ? this.t("retry", "Connection interrupted. Try again when you are online.")
                : String(e instanceof Error ? e.message : e);
        snackbar(error, { error: true });
        void this.room.sync();
      }
    } finally {
      if (!signal.aborted) {
        this.busy = false;
        this.requestUpdate();
      }
    }
  }
  private failure(code: string) {
    const known: Record<string, [string, string]> = {
      "room-unowned-constraint": [
        "missingCards",
        "A required card, leader, binding or saved team references a card you do not own.",
      ],
      "room-release-mismatch": [
        "releaseMismatch",
        "Your card data and the room use different releases. Open the room with matching game data.",
      ],
      "room-search-stalled": [
        "stalled",
        "The calculation stopped before the next checkpoint. Continue the search to try again.",
      ],
      "invalid-room-checkpoint": ["checkpointError", "The saved search progress could not be restored."],
      invalid_link: ["invalidLink", "This invitation link is invalid."],
      room_missing: ["gone", "This room has closed or expired."],
      room_expired: ["gone", "This room has closed or expired."],
      invalid_seat: ["seatLost", "Your saved seat is no longer available."],
      room_full: ["full", "All five seats are taken."],
      reconnecting: ["retrying", "Reconnecting…"],
      stale_run: ["changed", "Room inputs changed. Check the current room and continue."],
      stale_seat: ["changed", "Room inputs changed. Check the current room and continue."],
      host_required: ["hostRequired", "Only the host can change room settings."],
      seats_not_ready: ["needPlayers", "At least two players must join and everyone must submit their cards."],
    };
    const pair = known[code];
    return pair ? this.t(...pair) : this.t("serviceError", "Room request failed ({code}).", { code });
  }
  private roomCharts() {
    const h = this.builder;
    const data = h.publicData!;
    if (this.songs?.owner !== data || this.songs.catalog !== h.catalog) {
      const charts = Object.keys(data.songs).map(Number).flatMap((songId) => {
        if (!availableOnServer(data, "songs", songId) || !h.catalog!.songVisible(songId)) return [];
        const diffs = this.difficulties(songId);
        const difficulty = diffs.includes(4) ? 4 : diffs.at(-1);
        return difficulty === undefined ? [] : [{ songId, difficulty }];
      });
      this.songs = { owner: data, catalog: h.catalog, charts };
    }
    return this.songs.charts;
  }

  private eventCharts() {
    return this.roomCharts().filter(chart => {
      const missions = songMissions(this.builder.catalog!.song(chart.songId));
      return missions.length === 3 && missions.every(Boolean);
    });
  }

  private lobbyCharts() {
    if (!this.eventDraft) return this.roomCharts();
    const charts = this.eventCharts();
    const selected = this.eventDraft.songs;
    const bySong = new Map(charts.map(chart => [chart.songId, chart]));
    const choices = new Map<number, SongRef>();
    for (const chart of selected) {
      const available = bySong.get(chart.songId);
      if (available && !choices.has(chart.songId))
        choices.set(chart.songId, this.difficulties(chart.songId).includes(chart.difficulty) ? chart : available);
    }
    return choices.size ? [...choices.values()] : charts;
  }
  private selectedSong(charts: SongRef[]) {
    if (this.eventDraft) {
      return charts.find(chart => chart.songId === this.songId) ?? (charts.length === 1 ? charts[0] : undefined);
    }
    const previous = this.songId || this.builder.buildDrafts.live.songs[0]?.songId;
    return charts.find((chart) => chart.songId === previous) ?? charts[0];
  }

  private objectiveLabel(objective: RoomSettings["objective"]) {
    switch (objective) {
      case "eventPoints": return this.t("targetPoints", "Total event PT");
      case "eventBadges": return this.t("targetBadges", "Total event badges");
      case "ssRate": return this.t("targetSS", "Secure SS");
      case "meanScore": return this.t("mean", "Mean room score");
    }
  }
  private eventName(id: number) {
    return this.builder.catalog!.events().find(event => event.id === id)?.name ?? `#${id}`;
  }

  private difficulties(id: number) {
    return this.builder
      .catalog!.difficultyRows(id)
      .filter((row) => isReleasedContent(row))
      .map((row) => Number(row.difficulty));
  }
  private skillRoleMissions(songId: number) {
    const missions = songMissions(this.builder.catalog!.song(songId));
    return ["Combo", "Luck", "JustCount"].flatMap((type, index) => missions.includes(type) ? [index + 1] : []);
  }
  private seatDifficulty(view: RoomView) {
    const { song } = view.settings;
    const seat = this.ownSeat(view);
    const selected = this.draft.difficulty ?? seat.difficulty;
    return selected != null && this.difficulties(song.songId).includes(selected) ? selected : song.difficulty;
  }
  private async create() {
    const data = this.builder.publicData!;
    const song = this.selectedSong(this.lobbyCharts());
    if (!song) return;
    const id = crypto.randomUUID();
    if (data.identity.server !== "jp" && data.identity.server !== "intl") return;
    const settings: RoomSettings = {
      server: data.identity.server,
      releaseId: data.identity.releaseId,
      ...(data.identity.sourceId ? { sourceId: data.identity.sourceId } : {}),
      song,
      objective: this.eventDraft?.objective ?? this.objective,
      ...(this.eventDraft ? { event: this.eventDraft.event } : {}),
      sampling: { seed: this.seed, count: this.sampleCount, skillOrders: "uniform" },
    };
    this.navigate(id);
    await this.updateComplete;
    if (this.route === id && this.isConnected) await this.action(async () => {
      await this.room.enter(settings);
      this.builder.eventRoomDraft = undefined;
      this.eventDraft = undefined;
    });
  }
  private editDraft(patch: Partial<SeatDraft>) {
    this.seatEditor ??= this.room.view?.run ? "after-results" : "before-results";
    this.draft = { ...this.draft, ...patch };
    localStorage.setItem(draftKey(this.room.id), JSON.stringify(this.draft));
    this.requestUpdate();
  }

  private seatPlayer(view: RoomView): RoomPlayer {
    const h = this.builder;
    const { song, event } = view.settings;
    const draft = this.draft;
    const difficulty = this.seatDifficulty(view);
    const count = this.eligibleCharacters();
    if (count < 5) throw new Error(h.t("eligibleCharacters", "{count}/5 eligible characters", { count }));
    assertRoomRelease(h.publicData!, view.settings);
    const options = {
      ...h.buildDrafts.live,
      goal: "gekiso" as const,
      scope: "box" as const,
      songs: [{ ...song, difficulty }],
    };
    const goal = h.goal(options);
    if (!goal) throw new Error(this.t("noInput", "Check the song and your card settings."));
    const saved = this.box.teams.find((team) => team.id === draft.team);
    const lockedTeam = saved
      ? {
          members: saved.members.map((id) => "m" + id),
          snaps: saved.snaps.map((id) => (id === null ? null : "s" + id)),
          leader: "m" + (saved.leader ?? saved.members[0]),
        }
      : undefined;
    const constraints = h.constraintsFor(goal, options, this.box);
    if (constraints.skillRoleMissions) constraints.skillRoleMissions = this.skillRoleMissions(song.songId);
    return exportRoomPlayer(this.box, {
      difficulty,
      ...(event && draft.boost !== undefined ? { boost: draft.boost } : {}),
      accuracy: { just: draft.just / 100, great: draft.great / 100, missEvery: draft.missEvery },
      constraints,
      unknownPolicy: options.unknownPolicy,
      ...(lockedTeam ? { lockedTeam } : {}),
    });
  }

  private ownSeat(view: RoomView) {
    return view.seats.find((row) => row.id === view.seatId)!;
  }

  private rememberSubmissionOwner(view: RoomView, version: number, owner: string) {
    const active = this.ownSeat(view).version;
    const previous = view.previousRecommendation?.seatVersion;
    if (version !== active && version !== previous) return;
    const prefix = submissionOwnersKey(view.roomId) + ".";
    const key = prefix + version;
    const stored = submissionOwner(view.roomId, version);
    if (stored !== undefined && stored !== owner) return;
    localStorage.setItem(key, owner);
    if (previous !== undefined && previous !== version) {
      const previousOwner = submissionOwner(view.roomId, previous);
      if (previousOwner !== undefined) localStorage.setItem(prefix + previous, previousOwner);
    }
    for (const entry of Object.keys(localStorage)) {
      if (!entry.startsWith(prefix)) continue;
      const older = Number(entry.slice(prefix.length));
      if (older < active && older !== previous) localStorage.removeItem(entry);
    }
    const latestKey = submittedBoxKey(view.roomId);
    const latest = localStorage.getItem(latestKey);
    if (version === active && (latest === null || Number.parseInt(latest, 10) < version))
      localStorage.setItem(latestKey, version + ":" + owner);
  }

  private rememberSubmission(version: number, player: RoomPlayer) {
    const { boost, ...input } = player;
    this.submitted = {
      version, input: JSON.stringify(input), difficulty: player.difficulty, boost,
    };
  }

  private refreshSubmission() {
    const view = this.room.view;
    if (!view || this.loadingSubmission || this.room.failure) return;
    const { ready, version } = this.ownSeat(view);
    if (!ready || this.submitted?.version === version) return;
    const signal = this.room.signal;
    this.loadingSubmission = true;
    void this.room.submission(signal).then((submission) => {
      const current = this.room.view;
      if (!signal.aborted && current && submission.player &&
          this.ownSeat(current).version === submission.version) {
        this.rememberSubmission(submission.version, submission.player);
        this.requestUpdate();
      }
    }).catch(() => {
      // The next successful room poll retries reading the submission.
    }).finally(() => {
      if (!signal.aborted) this.loadingSubmission = false;
    });
  }

  private seatStatus(view: RoomView): SeatStatus {
    const seat = this.ownSeat(view);
    if (!seat.ready) return seat.version ? "pending" : "waiting";
    if (this.submitted?.version !== seat.version) return "checking";
    try {
      const { boost, ...input } = this.seatPlayer(view);
      const matchesBoost = boost === this.submitted.boost
        || (boost === undefined && this.submitted.boost === view.settings.event?.boost);
      return matchesBoost && JSON.stringify(input) === this.submitted.input ? "ready" : "pending";
    } catch {
      return "pending";
    }
  }

  private seatStatusLabel(status: SeatStatus) {
    switch (status) {
      case "ready": return this.t("ready", "Cards submitted");
      case "checking": return this.t("checkingSubmission", "Checking submission…");
      case "pending": return this.t("pendingSubmission", "Needs resubmission");
      case "waiting": return this.t("waiting", "Waiting for cards");
    }
  }

  private async submit(view: RoomView) {
    await this.action(async (signal) => {
      const draft = this.draft;
      const owner = this.builder.checkpointOwner;
      const player = this.seatPlayer(view);
      const response = await this.room.mutate("/seat", "PUT", {
        round: view.round, version: this.ownSeat(view).version, player,
      }, signal);
      const version = this.ownSeat(response).version;
      const current = this.room.view;
      if (!signal.aborted && current?.roomId === response.roomId && current.seatId === response.seatId)
        this.rememberSubmissionOwner(current, version, owner);
      if (!signal.aborted && current?.round === response.round && this.ownSeat(current).version === version) {
        const key = draftKey(response.roomId);
        if (this.draft === draft && draft.difficulty !== null && draft.difficulty !== player.difficulty) {
          this.draft = { ...draft, difficulty: player.difficulty };
          localStorage.setItem(key, JSON.stringify(this.draft));
        } else if (localStorage.getItem(key) === null) {
          localStorage.setItem(key, JSON.stringify(draft));
        }
        this.rememberSubmission(version, player);
        this.seatEditor = undefined;
        this.requestUpdate();
      }
    });
  }
  private async run(view: RoomView) {
    if (this.seatStatus(view) !== "ready") return;
    await this.action(scope => this.room.withHostSearch(view, scope, current => this.calculate(current, scope)));
  }
  private async calculate(view: RoomView, scope: AbortSignal) {
    if (this.seatStatus(view) !== "ready") return;
    const active = view.run
      ? view
      : await this.room.mutate("/start", "POST", { revision: view.revision, runId: crypto.randomUUID() }, scope);
    if (scope.aborted || !active.run || active.run.complete) return;
    const { id, revision, work } = active.run,
      controller = new AbortController(),
      { signal } = controller;
    this.search = { id, revision, controller };
    this.requestUpdate();
    const stop = () => controller.abort();
    scope.addEventListener("abort", stop, { once: true });
    try {
      const { players, runId, revision: inputRevision } = await this.room.inputs(signal);
      if (runId !== id || inputRevision !== revision) throw new RoomRequestError("stale_run", "Changed room");
      const { runRoomSearch } = await import("../../lib/team-builder/cooperative-room");
      for await (const step of runRoomSearch(this.builder.publicData!, active.settings, players, work, signal)) {
        if (signal.aborted) break;
        await this.room.mutate("/progress", "PUT", { revision, runId: id, ...step }, signal);
      }
    } catch (e) {
      if (!signal.aborted) throw e;
    } finally {
      scope.removeEventListener("abort", stop);
      controller.abort();
      if (this.search?.controller === controller) this.search = undefined;
      if (!scope.aborted) void this.room.sync();
    }
  }
  private async leave() {
    await this.action(async (signal) => {
      await this.room.request("/leave", "POST", {}, signal);
      if (!signal.aborted) this.clearRoom();
    });
  }
  private leaveDialog(view: RoomView) {
    if (!this.confirmLeave) return nothing;
    const dismiss = () => {
      this.confirmLeave = false;
      this.requestUpdate();
    };
    const title = view.host ? this.t("close", "Close room") : this.t("leave", "Leave room");
    return html`
      <dialog class="dialog" aria-labelledby="tb-room-leave-title" ${modal(dismiss)}>
        <header class="dialog__header"><h2 id="tb-room-leave-title">${title}</h2></header>
        <div class="dialog__body"><p>
          ${view.host
            ? this.t("confirmClose", "Close the room for everyone?")
            : this.t("confirmLeave", "Leave this seat and remove your submitted cards?")}
        </p></div>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${dismiss} autofocus>
            ${this.builder.common("common.actions.cancel", "Cancel")}
          </button>
          <button class="button" type="button" data-room-action="confirm-leave" @click=${() => {
            dismiss();
            void this.leave();
          }}>${title}</button>
        </footer>
      </dialog>
    `;
  }
  private clearRoom() {
    localStorage.removeItem(draftKey(this.room.id));
    localStorage.removeItem(submittedBoxKey(this.room.id));
    const ownersKey = submissionOwnersKey(this.room.id);
    for (const entry of Object.keys(localStorage)) {
      if (entry === ownersKey || entry.startsWith(ownersKey + ".")) localStorage.removeItem(entry);
    }
    this.room.forget();
    this.navigate("");
  }

  private button(action: string, label: string, click: () => unknown, disabled = false, primary = false) {
    return html`
      <button
        type="button"
        class=${primary ? "button button--filled" : "button button--outlined"}
        data-room-action=${action}
        ?disabled=${disabled}
        @click=${click}
      >
        ${label}
      </button>
    `;
  }
  private number(name: string, label: string, value: number, min: number, max: number, onChange: (n: number) => void) {
    return html`
      <label class="field-stack">
        <span class="tb-field__label">${label}</span>
        <span class="field">
          <md-outlined-text-field
            aria-label=${label}
            type="number"
            name=${name}
            value=${String(value)}
            required
            min=${min}
            max=${max}
            step="1"
            @input=${(e: Event) => {
              const input = e.currentTarget as MdOutlinedTextField;
              if (input.validity.valid) onChange(input.valueAsNumber);
            }}></md-outlined-text-field>
        </span>
      </label>
    `;
  }
  private form(action: () => unknown) {
    return (event: Event) => {
      event.preventDefault();
      void action();
    };
  }
  private songField(charts: SongRef[], song: SongRef | undefined, event: boolean, change: (song?: SongRef) => void, id = "tb-room-song-picker") {
    return html`<div class="tb-free-inputs tb-room-roster">
      ${songList(this.builder, song ? [song] : [], ([selected]) => change(selected), true,
        event ? charts.map(chart => chart.songId) : undefined, id, charts, {
          context: "gekiso-room-song",
          compact: true,
          compactShowDifficulty: false,
          songRules: null,
        })}
    </div>`;
  }

  private nextRoundForm(view: RoomView) {
    const { song, event } = view.settings;
    const draft = this.nextRoundDraft ?? { song, expanded: false };
    const charts = (event ? this.eventCharts() : this.roomCharts())
      .map(chart => chart.songId === song.songId ? song : chart);
    const edit = (patch: Partial<NextRoundDraft>) => {
      this.nextRoundDraft = { ...(this.nextRoundDraft ?? draft), ...patch };
      this.requestUpdate();
    };
    const disabling = this.busy || !!this.room.failure;
    return accordion({
      id: "tb-room-next-round",
      label: this.t("nextRoundSettings", "Next-round settings"),
      expanded: draft.expanded,
      onExpandedChange: expanded => edit({ expanded }),
      content: html`<form class="stack" @submit=${this.form(() => this.action(async signal => {
        await this.room.mutate("/next-round", "POST", {
          revision: view.revision, song: draft.song, availableDifficulties: this.difficulties(draft.song.songId),
          availableSkillRoleMissions: this.skillRoleMissions(draft.song.songId),
        }, signal);
      }))}>
        ${this.songField(charts, draft.song, !!event,
          selected => {
            if (selected && this.room.id === view.roomId && this.room.view?.round === view.round)
              edit({ song: selected });
          }, "tb-room-next-song-picker")}
        <button class="button button--filled button--full tb-run__button"
          data-room-action="next-round" type="submit" ?disabled=${disabling}
        >${this.t("openNextRound", "Open next round")}</button>
      </form>`,
    });
  }

  private lobby() {
    if (this.room.id)
      return html`
        <section class="surface stack tb-room-panel tb-room-lobby">
          <header class="tb-room-heading">
            <h2 class="detail-section-title">${this.t("invitation", "Room invitation")}</h2>
            ${this.room.failure ? html`<p role="status">${this.failure(this.room.failure)}</p>` : nothing}
            ${this.room.hasSeat && !this.room.failure
              ? html`<p role="status">${this.t("connecting", "Connecting to your seat…")}</p>` : nothing}
          </header>
          <div class="tb-room-actions">
            ${!this.room.failure && !this.room.hasSeat ? this.button("join", this.t("join", "Join room"), () => this.action(() => this.room.enter()), this.busy, true) : nothing}
            ${this.button("back", this.t("lobby", "Return to lobby"), () => {
              if (["room_missing", "room_expired", "invalid_seat", "room_full"].includes(this.room.failure))
                this.clearRoom();
              else this.navigate("");
            })}
          </div>
        </section>
      `;
    const charts = this.lobbyCharts();
    const song = this.selectedSong(charts);
    const farming = this.eventDraft;
    const last = lastRoomId(this.server);
    const goal = this.t("objective", "Optimize for");
    return html`
      <form class="surface stack tb-room-panel tb-room-lobby" @submit=${this.form(() => this.create())}>
        ${sectionHeading({ icon: "groups", label: this.t("title", "Co-op room") })}
        ${farming ? html`<div class="stack stack--tight" data-room-event>
          <strong>${this.eventName(farming.event.eventId)}</strong>
          <span>${this.objectiveLabel(farming.objective)}</span>
        </div>` : nothing}
        ${this.songField(charts, song, !!farming, selected => {
          this.songId = selected?.songId ?? 0;
          this.requestUpdate();
        })}
        ${farming && charts.length === 0 ? html`<span role="status">${this.t("noEventSongs", "No GEKISO songs in this selection")}</span>` : nothing}
        ${farming ? nothing : choiceField<"meanScore" | "ssRate">({
          type: "buttons",
          label: goal,
          value: this.objective,
          options: [
            { value: "meanScore", label: this.objectiveLabel("meanScore") },
            { value: "ssRate", label: this.objectiveLabel("ssRate") },
          ],
          onSelect: (value) => {
            this.objective = value;
            this.requestUpdate();
          },
        })}
        ${accordion({
          id: "tb-room-sampling",
          label: this.t("advanced", "Advanced settings"),
          expanded: this.samplingOpen,
          onExpandedChange: (open) => { this.samplingOpen = open; this.requestUpdate(); },
          content: html`
            <fieldset class="tb-room-fields" ?disabled=${!this.samplingOpen}>
              ${this.number("room-samples", this.t("samples", "Samples"), this.sampleCount, 1, 4096, (n) => {
                this.sampleCount = n;
              })}
              ${this.number("room-seed", this.t("seed", "Random seed"), this.seed, 0, 4294967295, (n) => {
                this.seed = n;
              })}
            </fieldset>
          `,
        })}
        <button class="button button--filled tb-run__button" data-room-action="create" type="submit"
          ?disabled=${!song || this.busy}
        >${this.t("create", "Create room")}</button>
        ${farming ? this.button("back-event", this.t("backEvent", "Back to farming recommendations"), () => this.builder.setTab("pt"))
          : last && roomIdValid(last) ? this.button("resume", this.t("resume", "Return to my room"), () => this.navigate(last)) : nothing}
      </form>
    `;
  }
  private eligibleCharacters() {
    const h = this.builder;
    return h.characterCount(
      [...this.box.members.values()].filter((card) => card.use && availableOnServer(h.publicData!, "members", card.cardId)),
    );
  }

  private seatForm(view: RoomView, status: SeatStatus) {
    const { song, event } = view.settings;
    const h = this.builder;
    const seat = this.ownSeat(view);
    const diffs = this.difficulties(song.songId);
    const difficulty = this.seatDifficulty(view);
    const members = [...this.box.members.values()].filter((card) => card.use).length;
    const snaps = [...this.box.snaps.values()].filter((card) => card.use).length;
    const count = this.eligibleCharacters();
    const selectedTeam = this.box.teams.find(team => team.id === this.draft.team);
    const automatic = this.t("all", "Auto-build from my cards");
    const locked = (name: string) => this.t("lockedTeamChoice", "{team} (locked)", { team: name });
    const chart = (id: number) => h.catalog!.difficultyLabel(song.songId, id);
    const previous = this.submitted?.version === seat.version ? this.submitted.difficulty : undefined;
    const editor = html`
      <div class="stack">
        <div id="tb-room-difficulty">${choiceField({
          type: "select", label: this.t("difficulty", "My difficulty"), value: String(difficulty),
          options: diffs.map(id => ({ value: String(id), label: chart(id) })),
          onSelect: value => this.editDraft({ difficulty: Number(value) }),
        })}</div>
        ${event ? boostControl(h, this.draft.boost ?? event.boost, boost => this.editDraft({ boost })) : nothing}
        <div class="tb-free-inputs tb-room-roster">
          <button class="tb-condition-summary__open" data-room-action="cards" type="button" @click=${() => h.setTab("box")}>
            ${icon("style", 20)}
            <span class="tb-condition-summary__text">
              <strong>${h.t("tabBox", "My cards")}</strong>
              <span>${count < 5
                ? h.t("eligibleCharacters", "{count}/5 eligible characters", { count })
                : this.t("owned", "{members} available member cards, {snaps} snapshots", { members, snaps })}</span>
            </span>
            ${icon("chevron_right", 20)}
          </button>
        </div>
        <div id="tb-room-team-source">${choiceField({
          type: "select", label: this.t("formation", "Team selection"), value: selectedTeam?.id ?? "",
          options: [
            { value: "", label: automatic },
            ...this.box.teams.map(team => ({ value: team.id, label: locked(team.name || team.id) })),
          ],
          onSelect: team => this.editDraft({ team }),
        })}</div>
        ${accordion({
          id: "tb-room-play",
          label: this.t("playSettings", "Play settings"),
          expanded: this.playOpen,
          onExpandedChange: (open) => { this.playOpen = open; this.requestUpdate(); },
          content: html`
            <fieldset class="tb-room-fields" ?disabled=${!this.playOpen}>
              ${this.number("seat-just", this.t("just", "JUST on eligible notes (%)"), this.draft.just, 0, 100, (n) => {
                this.editDraft({ just: n });
              })}
              ${this.number("seat-great", this.t("great", "GREAT (%)"), this.draft.great, 0, 100, (n) => {
                this.editDraft({ great: n });
              })}
              ${this.number("seat-miss", this.t("miss", "MISS every N notes (0 = off)"), this.draft.missEvery, 0, 1000000, (n) => {
                this.editDraft({ missEvery: n });
              })}
            </fieldset>
          `,
        })}
        <button class="button button--filled tb-run__button"
          data-room-action="submit" type="submit"
          ?disabled=${this.busy || !!this.room.failure || status === "ready" || status === "checking" || !diffs.length || count < 5}
        >${seat.version ? this.t("update", "Resubmit") : this.t("submit", "Submit my cards")}</button>
      </div>`;
    const label = this.t("mySeat", "My seat, {id}", { id: view.seatId });
    const expanded = this.seatEditor ? this.seatEditor !== "closed" : status === "pending";
    const state = html`<span role="status" data-room-seat-status=${status} class=${status === "ready" ? "tb-room-ready" : status === "pending" ? "tb-room-pending" : "muted"}>${this.seatStatusLabel(status)}</span>`;
    return html`
      <form class="surface stack tb-room-panel tb-room-settings tb-room-seat-form" @submit=${this.form(() => this.submit(view))}>
        ${seat.ready ? accordion({
          id: "tb-room-seat-settings",
          label: html`<span class="row row--between row--wrap"><span>${label}</span><small>${state}</small></span>`,
          headingLevel: 2,
          supportingText: html`${chart(difficulty)}${separator()}${selectedTeam ? locked(selectedTeam.name || selectedTeam.id) : automatic}${event
            ? html`${separator()}${this.t("boostAmount", "{n} LIVE BOOST", { n: this.draft.boost ?? event.boost })}` : nothing}${previous !== undefined && (expanded || previous !== difficulty)
            ? html`<br>${this.t("submittedDifficulty", "Last submitted: {difficulty}", { difficulty: chart(previous) })}` : nothing}`,
          expanded,
          onExpandedChange: open => {
            this.seatEditor = open ? (view.run ? "after-results" : "before-results") : "closed";
            this.requestUpdate();
          },
          content: editor,
        }) : html`<div class="row row--between row--wrap">${sectionHeading({ icon: "person", label })}${state}</div>${editor}`}
      </form>
    `;
  }

  private saveCurrentRecommendation(view: RoomView, runId: string, team: RoomRecommendation["team"]) {
    const { difficulty, version } = this.ownSeat(view);
    if (difficulty == null) {
      snackbar(this.builder.t("saveRejected", "That value cannot be saved."), { error: true });
      return;
    }
    this.saveRecommendation(view, {
      runId, seatVersion: version, song: { songId: view.settings.song.songId, difficulty }, team,
    }, "current");
  }

  private saveRecommendation(view: RoomView, recommendation: RoomRecommendation, source: RoomTeamSave["source"]) {
    const { builder } = this;
    const stored = submissionOwner(view.roomId, recommendation.seatVersion);
    const owner = builder.checkpointOwner;
    if (view.settings.server !== builder.server || stored !== undefined && stored !== owner) {
      this.saveAccountMismatch();
      return;
    }
    const save = { roomId: view.roomId, seatId: view.seatId, round: view.round, source, owner, recommendation };
    if (stored === owner) {
      this.writeRecommendation(save);
      return;
    }
    this.confirmSave = { save, accountName: gameToolAccountName(builder.gameAccount!, this.locale) };
    this.requestUpdate();
  }

  private saveAccountMismatch() {
    snackbar(this.builder.common("catalog.gachaHistory.cloudAccountMismatch", "Select the matching game account."), { error: true });
  }

  private writeRecommendation({ roomId, seatId, round, source, owner, recommendation }: RoomTeamSave) {
    const { builder } = this;
    const current = this.room.view;
    const { runId, seatVersion, song, team } = recommendation;
    const matchesRun = current && (source === "current"
      ? current.run?.id === runId && this.ownSeat(current).version === seatVersion
      : current.previousRecommendation?.runId === runId && current.previousRecommendation.seatVersion === seatVersion);
    if (!current || current.roomId !== roomId || current.seatId !== seatId || current.round !== round || !matchesRun) {
      snackbar(this.failure("stale_run"), { error: true });
      return;
    }
    const stored = submissionOwner(roomId, seatVersion);
    if (current.settings.server !== builder.server || builder.checkpointOwner !== owner || stored !== undefined && stored !== owner) {
      this.saveAccountMismatch();
      return;
    }
    const leader = team.members.indexOf(team.leader);
    if (leader < 0) {
      snackbar(builder.t("saveRejected", "That value cannot be saved."), { error: true });
      return;
    }
    const formation: Formation = { members: team.members, snaps: team.snaps, leader };
    if (stored === undefined) this.rememberSubmissionOwner(current, seatVersion, owner);
    saveFormation(builder, formation, song);
  }

  private saveDialog() {
    const confirmation = this.confirmSave;
    if (!confirmation) return nothing;
    const dismiss = () => {
      this.confirmSave = undefined;
      this.requestUpdate();
    };
    const title = this.t("saveDestination", "Save this team to {account}?", { account: confirmation.accountName });
    return html`
      <dialog class="dialog" aria-labelledby="tb-room-save-title" ${modal(dismiss)}>
        <header class="dialog__header"><h2 id="tb-room-save-title">${title}</h2></header>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${dismiss} autofocus>
            ${this.builder.common("common.actions.cancel", "Cancel")}
          </button>
          ${saveFormationCopyButton(this.builder, () => {
            dismiss();
            this.writeRecommendation(confirmation.save);
          })}
        </footer>
      </dialog>
    `;
  }

  private resultTeam(team: NonNullable<RoomResult["teams"]>[number], seatId: number, own: boolean, score: string, reward?: TemplateResult, save?: () => void) {
    const catalog = this.builder.catalog!;
    const label = own ? this.t("myTeam", "My team") : this.t("seat", "Seat {id}", { id: seatId });
    return html`<section data-room-team=${seatId}>${resultCard({
      label: `${label}${separator()}${this.t("meanSeat", "Personal mean score")}`,
      value: score,
      actions: save ? saveFormationCopyButton(this.builder, save) : undefined,
      content: html`${specList([{ label: this.builder.t("power", "Power"), value: team.power.toLocaleString(this.locale) }])}${reward ?? nothing}`,
      formation: teamFormation(this.builder, team.members.map((member, i) => ({
        member, snap: team.snaps[i] ?? null,
      })), team.members.indexOf(team.leader), false),
      details: accordion({
          id: "tb-room-team-" + seatId,
          label: this.t("cardList", "Cards by slot"),
          expanded: this.cardDetails.has(seatId),
          onExpandedChange: (open) => {
            if (open) this.cardDetails.add(seatId);
            else this.cardDetails.delete(seatId);
            this.requestUpdate();
          },
          content: html`
            <ul class="stack stack--tight tb-room-card-list">
              ${team.members.map((member, slot) => {
                const snap = team.snaps[slot];
                return html`<li>${catalog.cardName("members", member)} (#${member})
                  ${snap != null ? html`${separator()}${catalog.cardName("snaps", snap)} (#${snap})` : nothing}
                </li>`;
              })}
            </ul>
          `,
      }),
    })}</section>`;
  }

  private readyStatus(view: RoomView, ready: boolean) {
    if (view.seats.length < 2) return this.t("waitJoin", "Waiting for a player to join");
    if (!ready) return this.t("waitSubmit", "Waiting for card submissions");
    return this.t("waitHost", "Waiting for the host to calculate");
  }

  private result(view: RoomView, status: SeatStatus) {
    const run = view.run;
    if (!run) return nothing;
    const result = run.result;
    const phase = !result || result.phase === "inventory"
      ? this.t("phaseInventory", "Preparing each player’s teams")
      : result.phase === "bounds" ? this.t("phaseBounds", "Checking possible room scores")
      : this.t("phaseSearch", "Comparing room combinations");
    const format = new Intl.NumberFormat(this.locale, { maximumFractionDigits: 2 }).format;
    const rate = new Intl.NumberFormat(this.locale, { style: "percent", maximumFractionDigits: 2 }).format;
    const ownIndex = view.seats.findIndex((seat) => seat.id === view.seatId);
    const myTeam = result?.teams?.[ownIndex];
    const meanScore = result?.meanTotal ?? null;
    const rewards = result?.teams?.flatMap(team => team.reward ? [team.reward] : []);
    const roomReward = rewards?.length ? rewards.reduce((sum, reward) => ({
      points: sum.points + reward.points,
      badges: sum.badges + reward.badges,
      cp: sum.cp + reward.cp,
      boost: sum.boost + reward.boost,
    }), { points: 0, badges: 0, cp: 0, boost: 0 }) : null;
    const badgesFirst = view.settings.objective === "eventBadges";
    const rewardRow = ({ points, badges, cp, boost }: NonNullable<typeof roomReward>, seat?: number) => {
      const pt = html`${format(points)} PT`;
      const badgeAmount = this.t("badgesAmount", "{n} badges", { n: format(badges) });
      const label = seat === undefined ? this.t("rewardTotal", "Room total")
        : seat === view.seatId ? this.t("mySeat", "My seat, {id}", { id: seat }) : this.t("seat", "Seat {id}", { id: seat });
      return html`<dl class="tb-room-reward-row" data-reward-seat=${seat ?? nothing}
        ?data-own-seat=${seat === view.seatId} ?data-room-reward-total=${seat === undefined}>
        <dt>${label}</dt>
        <dd class="tb-room-reward-primary" data-reward=${badgesFirst ? "badges" : "points"}>${badgesFirst ? badgeAmount : pt}</dd>
        <dd class="tb-room-reward-secondary" data-reward=${badgesFirst ? "points" : "badges"}>${badgesFirst ? pt : badgeAmount}</dd>
        <dd class="tb-room-reward-detail muted">
          ${cp > 0 ? html`<span data-reward="cp">${this.t("cpEarned", "{n} CP earned", { n: format(cp) })}</span>${separator()}` : nothing}
          <span data-reward="boost">${this.t("boostAmount", "{n} LIVE BOOST", { n: format(boost) })}</span>
        </dd>
      </dl>`;
    };
    return html`
      <section class="surface stack tb-room-panel tb-room-result" data-room-result ?data-room-metrics=${!!myTeam}>
        <header class="tb-room-heading">
          ${sectionHeading({ icon: "emoji_events", label: this.t("results", "Room results") })}
          <span class="tb-room-run-status" role="status">${run.complete ? this.t("complete", "Search complete")
            : this.search ? this.t("calculating", "Calculating…") : this.t("partial", "Search incomplete")}</span>
          ${status === "pending" ? html`<span class="tb-room-pending" role="status">${this.t("previousSubmission", "Previous submission")}</span>` : nothing}
        </header>
        ${myTeam && result && meanScore !== null ? html`
          <dl class="tb-room-metrics">
            <div><dt>${this.t("mean", "Mean room score")}</dt><dd data-room-metric="mean">${format(meanScore)}</dd></div>
            <div><dt>${this.t("samples", "Samples")}</dt><dd>${format(result.sampleCount)}</dd></div>
            <div><dt>${this.t("ssHits", "SS hits")}</dt><dd data-room-metric="ss-hits">${result.ssHits === null ? "—" : format(result.ssHits)}</dd></div>
            <div><dt>${this.builder.t("roomSSRatio", "Room SS rate")}</dt><dd>${result.ssRate === null ? "—" : rate(result.ssRate)}</dd></div>
            <div><dt>${this.t("threshold", "Room SS threshold")}</dt><dd data-room-metric="ss-threshold">${result.ssThreshold === null ? "—" : format(result.ssThreshold)}</dd></div>
          </dl>` : html`<p>${run.complete ? this.t("none", "No legal room formation was found.") : phase}</p>`}
        ${roomReward ? html`<div data-room-rewards>${rewardRow(roomReward)}</div>` : nothing}
        ${myTeam ? this.resultTeam(myTeam, view.seatId, true, format(myTeam.meanScore), myTeam.reward ? rewardRow(myTeam.reward, view.seatId) : undefined, () => this.saveCurrentRecommendation(view, run.id, myTeam)) : nothing}
        ${!run.complete && run.work > 0 ? html`<span class="muted">${this.t("workDone", "{count} work units saved", { count: format(run.work) })}</span>` : nothing}
        ${myTeam && result?.teams && result.teams.length > 1 ? accordion({
          id: "tb-room-other-teams",
          label: this.t("otherTeams", "Other seats"),
          expanded: this.otherTeamsOpen,
          onExpandedChange: (open) => { this.otherTeamsOpen = open; this.requestUpdate(); },
          content: html`<div class="tb-room-result-teams">
            ${result.teams.flatMap((team, index) => {
              if (index === ownIndex) return [];
              const seatId = view.seats[index]!.id;
              return [this.resultTeam(team, seatId, false, format(team.meanScore), team.reward ? rewardRow(team.reward, seatId) : undefined)];
            })}
          </div>`,
        }) : nothing}
      </section>
    `;
  }
  private previousRound(view: RoomView) {
    const recommendation = view.previousRecommendation;
    if (!recommendation) return nothing;
    const { song, team } = recommendation;
    const catalog = this.builder.catalog!;
    return html`<section class="surface stack tb-room-panel" data-room-previous>
      ${accordion({
        id: "tb-room-previous-round",
        label: this.t("previousRound", "Previous round"),
        headingLevel: 2,
        supportingText: html`<span lang=${catalog.songTitleLanguage(song.songId)}>${catalog.songTitle(song.songId)}</span>
          ${separator()}${catalog.difficultyLabel(song.songId, song.difficulty)}`,
        expanded: this.previousOpen,
        onExpandedChange: open => {
          this.previousOpen = open;
          this.requestUpdate();
        },
        content: html`<div class="stack">
          ${teamFormation(this.builder, team.members.map((member, i) => ({ member, snap: team.snaps[i] ?? null })),
            team.members.indexOf(team.leader), false)}
          <div class="cluster">${saveFormationCopyButton(this.builder, () => this.saveRecommendation(view, recommendation, "previous"))}</div>
        </div>`,
      })}
    </section>`;
  }

  private async copyInvite(href: string) {
    const signal = this.room.signal;
    try {
      await navigator.clipboard.writeText(href);
      if (!signal.aborted) this.copied = true;
    } catch {
      if (signal.aborted) return;
      this.showInvite = true;
      this.requestUpdate();
      await this.updateComplete;
      if (!signal.aborted) this.querySelector<HTMLInputElement>('[name="room-invite"]')?.focus();
    }
    if (!signal.aborted) this.requestUpdate();
  }

  private roomSong(settings: RoomSettings) {
    const catalog = this.builder.catalog!;
    const { songId, difficulty } = settings.song;
    return html`
      <div class="list-item list-item--two-line tb-song tb-room-song">
        <span class="list-item__leading tb-song__art">
          ${tileMedia({ ...catalog.songOptions(songId, difficulty), marks: [] })}
        </span>
        <span class="list-item__body">
          <strong class="list-item__headline" lang=${catalog.songTitleLanguage(songId)}>${catalog.songTitle(songId)}</strong>
          <span class="list-item__supporting">${this.objectiveLabel(settings.objective)}</span>
          ${settings.event ? html`<span class="list-item__supporting" data-room-event>${this.eventName(settings.event.eventId)}</span>` : nothing}
        </span>
      </div>
    `;
  }

  private roomHeader(view: RoomView) {
    const href = this.url(view.roomId).href;
    const inviting = view.host && view.seats.length < 2 && !view.run;
    const inviteLabel = this.copied ? this.t("copied", "Copied") : this.t("copy", "Copy invitation");
    return html`
      <header class="tb-room-header" data-room-header ?data-invite-first=${inviting}>
        ${this.roomSong(view.settings)}
        <div class="cluster tb-room-header-actions">
          <span class="tb-room-connection muted" role="status" data-room-connection-status ?data-reconnecting=${!!this.room.failure}>
            <span aria-hidden=${String(!!this.room.failure)}>${this.t("connected", "Connected")}</span>
            <span aria-hidden=${String(!this.room.failure)}>${this.t("retrying", "Reconnecting…")}</span>
          </span>
          ${this.builder.compactConditions && !inviting ? html`<span data-room-action="copy">
            ${iconButton({ icon: "content_copy", content: this.copied ? icon("check") : undefined, label: inviteLabel, onClick: () => this.copyInvite(href) })}
          </span>` : this.button("copy", inviteLabel, () => this.copyInvite(href), false, inviting)}
        </div>
        ${this.showInvite ? html`
          <label class="field-stack">
            <span class="tb-field__label">${this.t("invite", "Invitation link")}</span>
            <span class="field"><md-outlined-text-field aria-label=${this.t("invite", "Invitation link")} name="room-invite" type="url" readonly .value=${href}
              @focus=${(e: Event) => (e.currentTarget as MdOutlinedTextField).select()}></md-outlined-text-field></span>
          </label>
        ` : nothing}
      </header>`;
  }

  private roomOverview(view: RoomView, status: SeatStatus) {
    const { seats } = view;
    const seatState = (seat: RoomView["seats"][number]) => seat.id === view.seatId ? status : seat.ready ? "ready" : seat.version ? "pending" : "waiting";
    const readyCount = seats.filter(seat => seatState(seat) === "ready").length;
    const ready = seats.length >= 2 && readyCount === seats.length;
    return html`
      <section class="surface stack tb-room-panel" data-room-overview>
        <div class="row row--between row--wrap">
          ${sectionHeading({ icon: "groups", label: this.t("roster", "Room seats") })}
          <span class="muted" data-room-counts>
            ${this.t("joinedPlayers", "{count} joined", { count: seats.length })}${separator()}
            ${ready ? this.t("allReady", "Everyone is ready") : this.t("readyCount", "{ready}/{count} ready", { ready: readyCount, count: seats.length })}
          </span>
        </div>
        <ul class="list tb-room-seats">
          ${seats.map((seat) => html`
            <li class="row row--between row--wrap" data-room-seat=${seat.id}>
              <span>${this.t("seat", "Seat {id}", { id: seat.id })}
                ${seat.id === 1 ? html`${separator()}${this.t("host", "Host")}` : nothing}
                ${seat.id === view.seatId ? html`${separator()}${this.t("you", "You")}` : nothing}
                ${seat.ready && seat.difficulty != null ? html`${separator()}${this.builder.catalog!.difficultyLabel(view.settings.song.songId, seat.difficulty)}` : nothing}
              </span>
              <span class=${seatState(seat) === "ready" ? "tb-room-ready" : seatState(seat) === "pending" ? "tb-room-pending" : "muted"}>
                ${this.seatStatusLabel(seatState(seat))}
              </span>
            </li>
          `)}
        </ul>
        ${this.searchAction(view, ready)}
        ${view.host && view.run ? this.nextRoundForm(view) : nothing}
        ${view.run || (ready && view.host) ? nothing : html`<span class="muted" role="status">${this.readyStatus(view, ready)}</span>`}
        <div class="cluster">
          ${this.button("leave", view.host ? this.t("close", "Close room") : this.t("leave", "Leave room"), () => {
            this.confirmLeave = true;
            this.requestUpdate();
          }, this.busy)}
        </div>
      </section>
    `;
  }
  private searchAction(view: RoomView, ready: boolean) {
    if (!view.host || view.run?.complete) return nothing;
    const searching = !!this.search;
    return html`
      <button
        class=${`button ${searching ? "button--tonal" : "button--filled"} button--full tb-run__button`}
        type="button"
        data-room-action=${searching ? "pause" : view.run ? "continue" : "start"}
        ?disabled=${!searching && (this.busy || !ready || !!this.room.failure)}
        @click=${() => {
          if (searching) this.search?.controller.abort();
          else void this.run(view);
        }}
      >
        ${searching
          ? this.t("pause", "Pause search")
          : view.run ? this.t("continue", "Continue search") : this.t("start", "Start calculation")}
      </button>
    `;
  }
  private active(view: RoomView) {
    const status = this.seatStatus(view);
    const overview = this.roomOverview(view, status);
    const running = !!view.run;
    const order = running && this.seatEditor !== "before-results" ? "after-results" : "before-results";
    const seat = this.seatForm(view, status);
    return html`
      <div class="tb-room-active">
        ${this.roomHeader(view)}
        ${toolLayout(this.builder, html`${seat}${running ? overview : nothing}`, nothing,
          html`${running ? this.result(view, status) : overview}${this.previousRound(view)}`,
          { inlineConditions: order, validate: false })}
      </div>
    `;
  }
  protected render() {
    if (!this.builder?.publicData || !this.box || !this.draft) return nothing;
    if (this.builder.publicData.identity.server !== "jp" && this.builder.publicData.identity.server !== "intl")
      return html`
        <p class="surface">
          ${this.t("unsupportedServer", "Choose the Japanese or international server to use co-op rooms.")}
        </p>
      `;
    const view = this.room.view;
    return view ? html`${this.active(view)}${this.leaveDialog(view)}${this.saveDialog()}` : this.lobby();
  }
}
if (!customElements.get("gekiso-online-room")) customElements.define("gekiso-online-room", OnlineRoom);
