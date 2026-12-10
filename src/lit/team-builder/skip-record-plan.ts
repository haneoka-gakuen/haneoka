// L3 — GEB
// Input: The frozen skip request, its current result and an optional target rank.
// Output: A same-chart record team and a skip team with the target rank applied.
// Pos: [Map](../L2-2.md); follow-up to activity skip results.
// Effects/Dependencies: Runs native score and reward searches without changing the recorded rank.
import { html, nothing } from "lit";
import { isPlayerScoreRank, PLAYER_SCORE_RANKS, type EngineHit, type EngineRequest, type EngineResponse, type Goal, type HitScore, type RewardMetric, type SongRef } from "../../lib/team-builder/engine/api";
import { clock, completeResponse } from "../../lib/team-builder/engine/execution";
import { freshGrowthRequest } from "../../lib/team-builder/team-growth";
import { icon } from "../ui/icon";
import { iconButton } from "../ui/controls";
import { modal } from "../ui/modal";
import { separator } from "../../lib/natural-text";
import type { TeamBuilder } from "../team-builder";
import { choiceField } from "./choice-field";
import { formation, resultSong } from "./results";
import { directReward, rewardLabel } from "./reward-plan-view";
import { scoreRankName, stoppedSearchLabel } from "./score-goal";
import { challengeEventForGoal } from "./workspace-state";

type SkipGoal = Extract<Goal, { kind: "event" }> & { route: "skip"; skipRank: number };
type Source = {
  request: EngineRequest;
  response: EngineResponse;
  goal: SkipGoal;
  song: SongRef;
  hit: EngineHit;
};
type RecordTeam = { rank: number; chance: number; hit: EngineHit };
type State =
  | { phase: "idle" | "score" }
  | { phase: "skip"; record: RecordTeam }
  | { phase: "complete" | "budget" | "cancelled"; record?: RecordTeam; skip?: EngineHit }
  | { phase: "unreachable" | "no-upgrade" }
  | { phase: "error"; error: string; record?: RecordTeam };
type Session = { source: Source; target: number | null; state: State };

function rankChance(score: HitScore | null | undefined, rank: number) {
  if (!score?.orders.length) return 0;
  const reaching = Object.entries(score.ranks).reduce((sum, [grade, count]) => Number(grade) >= rank ? sum + count : sum, 0);
  return reaching / score.orders.length;
}

function sameFormation(current: EngineHit, upgraded: EngineHit) {
  return current.members[0] === upgraded.members[0] && current.members.every((member, slot) => {
    const other = upgraded.members.indexOf(member);
    return other !== -1 && current.snaps[slot] === upgraded.snaps[other];
  });
}

export class SkipRecordPlan {
  private session: Session | null = null;
  private search: { stop: () => void } | null = null;
  constructor(private readonly host: TeamBuilder) {}

  private source(): Source | null {
    const { resultInputs, results, settings, tab } = this.host;
    const goal = resultInputs?.goal;
    if (!resultInputs || tab !== "pt" || settings.rewardMode !== "event" || this.host.pt.parking ||
        goal?.kind !== "event" || goal.route !== "skip" || !isPlayerScoreRank(goal.skipRank) || goal.skipRank >= 7 ||
        !goal.songs[0] || !results?.overall[0]?.event || this.host.stale) return null;
    return { request: resultInputs, response: results, goal: { ...goal, route: "skip", skipRank: goal.skipRank },
      song: goal.songs[0], hit: results.overall[0] };
  }

  private current(session: Session) {
    const source = this.source();
    return this.session === session && source?.request === session.source.request && source.response === session.source.response;
  }

  sync() {
    if (this.session && !this.current(this.session)) this.close();
  }

  stop() {
    this.search?.stop();
  }

  close() {
    if (!this.session) return;
    this.session = null;
    this.stop();
    this.host.requestUpdate();
  }

  action(hit: EngineHit) {
    const host = this.host;
    if (this.source()?.hit !== hit) return nothing;
    return html`<button class="button button--tonal" type="button" id="tb-skip-record-plan"
      ?disabled=${host.running} @click=${() => {
        const source = this.source();
        if (!source || host.running) return;
        this.session = { source, target: null, state: { phase: "idle" } };
        host.requestUpdate();
      }}>
      ${icon("workspace_premium", 20)}${host.classicLayout ? host.t("farm.recordPlan.title", "Set a record, then skip")
        : host.t("farm.recordPlan.upgrade", "Try a higher rank")}
    </button>`;
  }

  private async run(session: Session) {
    const host = this.host, engine = host.engine;
    if (!engine || !this.current(session)) return;
    const token = host.acquireTask("skip-record-plan");
    if (!token) return;
    let cancelled = false;
    const search = { stop: () => {
      if (cancelled || !host.ownsTask(token)) return;
      cancelled = true;
      engine.cancel();
    } };
    this.search = search;
    const active = () => host.isConnected && host.ownsTask(token) && host.engine === engine && this.current(session);
    const publish = (state: State) => {
      if (active()) {
        session.state = state;
        host.requestUpdate();
        if (state.phase === "complete") void host.updateComplete.then(() => {
          if (this.current(session)) host.querySelector<HTMLElement>("[data-skip-rewards]")?.focus({ preventScroll: true });
        });
      }
    };
    const source = session.source;
    const request = freshGrowthRequest(source.request);
    const deadline = request.timeLimitMs === null ? Infinity : clock() + request.timeLimitMs;
    const score = {
      kind: "score" as const,
      criterion: "max" as const,
      songs: [source.song],
      play: source.goal.play,
      challengeEventId: source.goal.trialSettlement ? source.goal.eventId : challengeEventForGoal(source.goal),
    };
    const scoreRequest = { ...request, constraints: { ...request.constraints, minBonusPercent: null }, goal: score, deadline };
    const assess = (hit: EngineHit | undefined, rank: number): RecordTeam | undefined => {
      const chance = rankChance(hit?.score, rank);
      return hit && chance > 0 ? { hit, rank, chance } : undefined;
    };
    let record: RecordTeam | undefined;
    const interrupted = (response: EngineResponse, skip?: EngineHit) => {
      if (cancelled || response.stopReason === "cancelled") publish({ phase: "cancelled", record, skip });
      else if (response.stopReason === "error") publish({ phase: "error", error: host.errorReason(response.error ?? "engine-error"), record });
      else if (!completeResponse(response)) publish({ phase: "budget", record, skip });
      else return false;
      return true;
    };
    publish({ phase: "score" });
    try {
      let target = session.target;
      if (target === null) {
        const highest = await engine.run(scoreRequest);
        const hit = highest.overall[0];
        target = Math.max(0, ...Object.keys(hit?.score?.ranks ?? {}).map(Number));
        if (target > source.goal.skipRank) record = assess(hit, target);
        if (!active() || interrupted(highest)) return;
        if (!record) {
          publish({ phase: "no-upgrade" });
          return;
        }
      }
      if (record?.chance !== 1) {
        const targetGoal = { ...score, criterion: "mean" as const, target: { kind: "at-least" as const, rank: target } };
        const ranked = await engine.run({ ...scoreRequest, goal: targetGoal });
        const candidate = assess(ranked.overall[0], target);
        if (candidate && (!record || candidate.chance > record.chance)) record = candidate;
        if (!active() || interrupted(ranked)) return;
        if (!record) {
          publish({ phase: "unreachable" });
          return;
        }
      }
      publish({ phase: "skip", record });
      const rewardPlan = source.hit.event?.rewardPlan ?? source.goal.rewardPlan;
      const reward = await engine.run({ ...request, deadline, goal: { ...source.goal, rewardPlan, skipRank: target } });
      if (!active()) return;
      const skip = reward.overall[0];
      if (interrupted(reward, skip)) return;
      publish(skip?.event ? { phase: "complete", record, skip } : { phase: "error",
        error: host.t("noTeams", "No team meets these conditions"), record });
    } catch (error) {
      if (cancelled) publish({ phase: "cancelled", record });
      else publish({ phase: "error", error: host.errorReason(error), record });
    } finally {
      if (this.search === search) this.search = null;
      host.releaseTask(token);
    }
  }

  render() {
    const session = this.session, host = this.host;
    if (!session || !this.current(session)) return nothing;
    const { state, source, target } = session;
    const running = state.phase === "score" || state.phase === "skip";
    const complete = state.phase === "complete";
    const record = "record" in state ? state.record : undefined;
    const skip = "skip" in state ? state.skip : undefined;
    const reuse = skip && sameFormation(source.hit, skip);
    const t = (key: string, fallback: string) => host.t(`farm.recordPlan.${key}`, fallback);
    const rank = scoreRankName(source.goal.skipRank);
    const available = PLAYER_SCORE_RANKS.filter(grade => grade > source.goal.skipRank);
    const candidates = !!record || !!skip;
    const status = state.phase === "score" ? t("findingRecord", "Finding a record-setting team")
      : state.phase === "skip" ? t("findingSkip", "Finding a skip team")
      : state.phase === "unreachable" ? t("unreachable", "No team reaches the target rank")
      : state.phase === "no-upgrade" ? t("noUpgrade", "No team exceeds the recorded rank")
      : state.phase === "budget" || state.phase === "cancelled" ? stoppedSearchLabel(host, state.phase, candidates)
      : state.phase === "error" ? host.t("searchFailed", "The search failed: {reason}", { reason: state.error }) : "";
    const number = new Intl.NumberFormat(host.locale, { maximumFractionDigits: 2 });
    const percent = new Intl.NumberFormat(host.locale, { style: "percent", maximumFractionDigits: 1 });
    const challenge = challengeEventForGoal(source.goal) !== null;
    const cpAvailable = !challenge && !source.goal.trialSettlement && !host.usesTrialSettlement(source.goal.eventId);
    const primary = source.goal.measure;
    const metrics: RewardMetric[] = [primary, ...(["points", "items", "challenge-points"] as const)
      .filter(metric => metric !== primary && (cpAvailable || metric !== "challenge-points"))];
    const delta = new Intl.NumberFormat(host.locale, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
    const rewards = (upgraded: EngineHit, rankAfter: number, metric: RewardMetric) => {
      const before = directReward(source.hit.event!, primary, metric);
      const after = directReward(upgraded.event!, primary, metric);
      return before === null || after === null ? nothing : html`
        <div data-skip-reward=${metric}>
          <dt>${rewardLabel(host, metric)}</dt>
          <dd class="tabular">
            ${rank} ${number.format(before)} → ${scoreRankName(rankAfter)} ${number.format(after)}
            ${state.phase === "complete" ? html`<strong data-skip-gain>${delta.format(after - before)} ${rewardLabel(host, metric)}</strong>` : nothing}
          </dd>
        </div>`;
    };
    const showTeam = (team: "record" | "skip") => {
      const section = host.querySelector<HTMLElement>(`[data-skip-plan-team="${team}"]`);
      section?.scrollIntoView({ block: "start" });
      section?.focus({ preventScroll: true });
    };
    const comparison = skip?.event && record ? html`
      <section class="surface stack stack--tight" data-skip-rewards tabindex="-1">
        <h3 class="detail-section-title">${t("rewards", "Rewards per skip")}</h3>
        <dl class="spec-list spec-list--trailing">${rewards(skip, record.rank, primary)}</dl>
        ${complete ? html`<div class="cluster">
          ${reuse ? html`<strong class="supporting-text" data-skip-team-unchanged>${t("sameTeam", "Keep using the current skip team")}</strong>`
            : html`<button type="button" class="button button--tonal" @click=${() => showTeam("skip")}>
                ${t("viewSkipTeam", "View the team to switch to")}
              </button>`}
          <button type="button" class="button button--text" @click=${() => showTeam("record")}>
            ${t("viewRecordTeam", "View the record-setting team")}
          </button>
        </div>` : nothing}
        <dl class="spec-list spec-list--trailing">${metrics.filter(metric => metric !== primary)
          .map(metric => rewards(skip, record.rank, metric))}</dl>
      </section>` : nothing;
    return html`
      <dialog class="dialog tb-skip-record-dialog" id="tb-skip-record-dialog" data-managed-modal aria-labelledby="tb-skip-record-title" ${modal(() => this.close())}>
        <header class="dialog__header">
          <h2 id="tb-skip-record-title">${t("title", "Set a record, then skip")}</h2>
          <div class="cluster">
            ${resultSong(host, source.song)}
            <span class="tb-chip"><span class="tb-chip__label">${host.t("farm.skipRecordRank", "Highest recorded score rank")}</span><strong>${rank}</strong></span>
          </div>
        </header>
        <div class="dialog__body stack">
          ${comparison}
          ${complete ? nothing : html`<div id="tb-skip-record-target">${choiceField({
            type: "select", label: t("target", "Target rank"), value: target === null ? "auto" : String(target),
            options: [
              { value: "auto", label: t("auto", "Highest reachable rank"), disabled: running },
              ...available.map(grade => ({ value: String(grade), label: scoreRankName(grade), disabled: running })),
            ],
            onSelect: value => {
              session.target = value === "auto" ? null : Number(value);
              session.state = { phase: "idle" };
              host.requestUpdate();
            },
          })}</div>`}
          ${!complete ? html`<div class="cluster">
            <span class="tb-chip">${host.t("playAp", "All Perfect")}</span>
            ${host.resultSettings?.farming.fixedTeam ? html`<span class="tb-chip">${host.t("farm.fixedTeam", "Fixed team")}</span>` : nothing}
          </div>` : nothing}
          <span class="supporting-text" ?hidden=${complete} role="status" data-skip-plan-status=${state.phase}>${status}</span>
          ${record ? html`
            <section class="surface stack stack--tight" data-skip-plan-team="record" tabindex="-1">
              <h3 class="detail-section-title">${t("recordTeam", "Record-setting team")}${separator()}${scoreRankName(record.rank)}</h3>
              ${complete ? html`<span class="supporting-text">${host.t("playAp", "All Perfect")}</span>` : nothing}
              <dl class="spec-list spec-list--trailing">
                <div><dt>${t("chance", "Skill orders reaching the target")}</dt><dd class="tabular">${percent.format(record.chance)}</dd></div>
                <div><dt>${t("attempts", "Expected attempts")}</dt><dd class="tabular">${number.format(1 / record.chance)}</dd></div>
              </dl>
              ${formation(host, record.hit, false)}
            </section>` : nothing}
          ${skip && record && !reuse ? html`
            <section class="surface stack stack--tight" data-skip-plan-team="skip" tabindex="-1">
              <h3 class="detail-section-title">${t("skipTeam", "Skip team after setting the record")}${separator()}${scoreRankName(record.rank)}</h3>
              ${formation(host, skip, false)}
            </section>` : nothing}
        </div>
        <footer class="dialog__actions">
          ${complete ? html`
            <button type="button" class="button button--text" @click=${() => {
              session.state = { phase: "idle" };
              host.requestUpdate();
              void host.updateComplete.then(() => host.querySelector<HTMLElement>("#tb-skip-record-target md-outlined-select")?.focus());
            }}>${t("changeTarget", "Change target rank")}</button>
            <button type="button" class="button" @click=${() => this.close()}>${host.common("common.actions.close", "Close")}</button>
          ` : html`${iconButton({ icon: "close", label: host.common("common.actions.close", "Close"), onClick: () => this.close() })}
          <button class="button" type="button" id="tb-skip-record-run" ?disabled=${host.running && !running}
            @click=${() => running ? this.stop() : void this.run(session)}>
            ${running ? host.common("common.actions.stop", "Stop") : t("run", "Recommend both teams")}
          </button>`}
        </footer>
      </dialog>
    `;
  }
}
