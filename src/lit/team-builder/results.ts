// L3 — GEB
// Input: 冻结的自动／手动配队请求、结果、设置、已存编队槽位与目录。
// Output: 排名卡片、临时和确认的竞技场基准阵容、激奏舞台逐曲排序、共用编队和评分详情、技能顺序、逐键凹分方案及其与手动实绩的分差。
// Pos: [Map](../L2-2.md)；配队结果视图与网页／API 图片共同的展示逻辑。
// Effects/Dependencies: 按冻结请求隔离时间线与展开时计算的联合教程；谱面片段按操作懒加载；导出沿用原结果。结果卡面在当前页打开卡牌编辑器。
import { evaluateResult, rankRisk } from "./result-analysis";
import { actualTimingGap } from "./opponent-score";
import { cardScopeLabel } from "./card-input-controls";
import { sectionResults } from "./section-results";
import { justWindowResults } from "./just-window-results";
import { missionMemberCounts } from "../../lib/team-builder/constraint-feasibility";
import { directReward, rewardLabel, rewardPerPlayLabel, rewardRankingLabel, trialRewardsUnavailable } from "./reward-plan-view";
import { cache } from "lit/directives/cache.js";
import { resultMetric, sampledLuck } from "./result-metric";
import { renderGrowthPriorities } from "./growth-priorities";
import { repeat } from "lit/directives/repeat.js";
import { actionMenu } from "../ui/action-menu";
import { hasProvenMaximum, improvementPercent } from "../../lib/team-builder/engine/execution";
import { compareHits } from "../../lib/team-builder/engine/merge";
/** Search results: ranked team cards, per-song rankings, plan summary, comparison. */
import { html, nothing, render, type TemplateResult } from "lit";
import type { EngineHit, EngineResponse, OrderTiming, SongRef, SongResult, Timeline, TimingGuideAction, TimingWindow } from "../../lib/team-builder/engine/api";
import { cardIdOf, engineInputs } from "../../lib/team-builder/sync/box-view";
import { neededUpgrades, neededUpgradeTerm } from "../../lib/team-builder/assumed-growth";
import { downloadBlob } from "../../lib/canvas-capture";
import { accordion } from "../ui/accordion";
import { sortControl } from "../ui/sort-control";
import { collectionList, collectionTable } from "../ui/collection-view";
import { skillTimeline } from "../shared/skill-timeline";
import { ORDERS } from "../../lib/team-builder/engine/order-equivalence";
import { icon } from "../ui/icon";
import { tileMedia } from "../ui/tile";
import type { CardGrowth } from "../shared/card-growth";
import { songPerformerAdornment } from "../shared/song-performer-adornment";
import { mobilePrerequisite, mobileSaveAction, renderChecklist } from "./tool-layout";
import { challengeEventForGoal, chartKey, farmingTrial } from "./workspace-state";
import type { TeamBuilder } from "../team-builder";
import type { Formation } from "../../lib/team-builder/song-comparison";
import type { BuildSettings } from "./types";
import { resourceResultRoute, resultRequest, resultSettings, usesPtResults, scoreGoal, scoreProof, scoreRankName, manualResultSource, resultOrderIndex, setResultOrder } from "./score-goal";
import { resolveBox } from "../../lib/team-builder/engine/box";
import { effectPercent, resolveSlotSkill } from "../../lib/team-builder/engine/skills";
import { memberEventPercent, snapEventPercent } from "../../lib/team-builder/engine/power";
import { entityHref, resourceCollectionHref } from "../../lib/resource-route";
import type { ReleaseServer } from "../../lib/release-server";
import type { Locale } from "../../i18n/locales";
import { teamPowerNeeded } from "../../lib/chart-rates";
import { specList } from "../ui/spec";
import { dataRows } from "../../lib/team-builder/data";
import { defaultGameRecordsRegion } from "../shared/game-records";
import { isPublicReleaseServer } from "../../lib/temporary-public-routing";
import "../runtime/timing-chart-preview";

import { separator } from "../../lib/natural-text";
export function justWindowValue(host: TeamBuilder, window: NonNullable<EngineHit["justWindow"]>): TemplateResult {
  const before = format(host, window.beforeMs, 2), after = format(host, window.afterMs, 2);
  return html`<span class="cluster"><span class="tabular">${before === after ? `±${before} ms` : `−${before} / +${after} ms`}</span>
    ${window.meetsTarget ? nothing : html`<span class="chip">${host.t("justWindowUnmet", "Below the desired window")}</span>`}</span>`;
}
const resultInputs = resultRequest;
function growthPolicyLabel(host: TeamBuilder, settings: BuildSettings, hit: EngineHit): string {
  const input = resultInputs(host, hit);
  if (!input) return "—";
  if (settings.goal === "event" && (settings.rewardMode === "recommendation" || settings.farming.requireGrowth))
    return host.t("farm.requireGrowth", "Complete growth first");
  return input.unknownPolicy === "max"
    ? host.t("unknownMax", "Count as max")
    : host.t("unknownMin", "Count as minimum");
}
function conditionLines(host: TeamBuilder, hit: EngineHit): string[] {
  const s = resultSettings(host, hit),
    input = resultInputs(host, hit);
  const skip = input?.goal.kind === "event" && input.goal.route === "skip" ? input.goal : null;
  const frozen = resultInputs(host)?.goal;
  const plan = s.goal === "plan" && frozen?.kind === "plan" ? frozen : null;
  const trialWithoutRewards = s.route === "trial" && !(input?.goal.kind === "event" && input.goal.trialSettlement);
  const challenge = s.route === "challenge" || !!skip && challengeEventForGoal(skip) !== null;
  const trial = s.route === "trial" || !!skip?.trialSettlement;
  const source = hit.song ? host.catalog!.songIdentity(hit.song.songId) : host.catalog!.data.identity;
  return [
    source.server.toUpperCase(),
    ...((host.challenge.total.resultSource(hit) ? host.challenge.total.stale : usesPtResults(host) ? host.pt.stale : host.stale)
      ? [host.t("stale", "Conditions changed")] : []),
    `${host.t("unknownPolicy", "Growth")}: ${growthPolicyLabel(host, s, hit)}`,
    `${host.t("scope", "Cards")}: ${cardScopeLabel(host, s)}`,
    `${host.t("goal", "Goal")}: ${primary(host, hit).label}`,
    ...(input?.goal.kind === "score" && input.goal.challengeEventId !== null
      ? [(host.challenge.isTrial(input.goal.challengeEventId)
          ? host.t("eventBonus", "Event bonus")
          : host.t("challengeRules", "Challenge live rules (event parameter bonus)")) + separator() +
          (host.catalog!.events().find(event => event.id === s.eventId)?.name ?? `#${input.goal.challengeEventId}`)]
      : []),
    ...(s.goal === "event" || s.goal === "plan"
      ? [
          `${host.t("farm.memory", "Character / song memory bonuses")}: ${s.goal === "plan" || (s.farming.includeMemory && s.rewardMode !== "recommendation") ? host.t("farm.included", "Included") : host.t("farm.excluded", "Excluded")}`,
        ]
      : []),
    ...(hit.event?.rewardPlan ? [
      `${host.t("rewardPlan.order", "Ranking")}: ${rewardRankingLabel(host, hit.event.rewardPlan)}`,
      ...(hit.event.rewardPlan.minimumRank ? [`${host.t("analysis.minimumRank", "Every order reaches")} ${scoreRankName(hit.event.rewardPlan.minimumRank)}`] : []),
      ...(trialWithoutRewards ? [trialRewardsUnavailable(host)] : Object.entries(hit.event.rewardValues ?? {})
        .filter(([metric]) => (!plan?.boostPlan || s.route === "trial" || metric === "points" || metric === "items" && plan.boostPlan.itemsKnown)
          && (metric !== "challenge-points" || s.route !== "trial" && !host.usesTrialSettlement(input?.goal.kind === "event" ? input.goal.eventId : s.eventId)))
        .map(([metric, value]) => `${rewardLabel(host, metric as "points" | "items" | "challenge-points")}: ${format(host, value.value, 4)}`)),
    ] : []),
    ...(input?.goal.kind === "event" && input.goal.weights
      ? [
          `${host.t("weightPoints", "Weight per event point")}: ${input.goal.weights.points}${separator()}${host.t("weightItems", "Weight per shop item")}: ${input.goal.weights.items}${separator()}${host.t("weightCp", "Weight per challenge point")}: ${input.goal.weights.challengePoints}`,
        ]
      : []),
    ...(input?.goal.kind === "event" && input.goal.gekiso && input.goal.rewardRoom ? [
      input.goal.rewardRoom.mode === "solo" ? host.t("rewardPlan.solo", "Solo Mission")
        : `${host.t("rewardPlan.battle", "Multiplayer")}${separator()}${host.t("rewardPlan.players", "Players")}: ${input.goal.rewardRoom.players}${separator()}${host.t("rewardPlan.otherScore", "Other players’ average score")}: ${input.goal.rewardRoom.otherAverageScore === undefined ? host.t("rewardPlan.equalScore", "Same score as you") : format(host, input.goal.rewardRoom.otherAverageScore)}`,
    ] : []),
    ...(input?.goal.kind === "score" && input.goal.target
      ? ["rank" in input.goal.target
          ? `${host.t("targetGrade", "Target grade")}: ${scoreRankName(input.goal.target.rank)}`
          : `${host.t("targetScore", "Target score")}: ${format(host, input.goal.target.score)}`]
      : []),
    ...(input && "play" in input.goal && !skip
      ? [
          Object.entries(input.goal.play)
            .map(([key, value]) =>
              key === "cumulativeTiming"
                ? host.t(value === "best" ? "criterionMaxBestTiming" : "criterionMaxWorstTiming", value === "best" ? "Maximum score, best timing" : "Maximum score, worst timing")
                : key === "frameRate"
                ? `${host.t("frameRate", "Game frame rate (FPS)")}: ${value}`
                : key === "missEvery"
                ? `${host.t("missEvery", "Miss every N notes")}: ${value}`
                : `${key.toUpperCase()} ${format(host, value * 100, 2)}%`,
            )
            .join(separator()),
        ]
      : []),
    ...(input?.goal.kind === "gekiso"
      ? [
          `GREAT ${format(host, input.goal.accuracy.great * 100, 2)}%${separator()}JUST ${format(host, input.goal.accuracy.just * 100, 2)}%${separator()}${host.t("missEvery", "Miss every N notes")}: ${input.goal.accuracy.missEvery ?? 0}`,
          input.goal.seeds === 0 ? `${host.t("pt.luckSampling", "LUCK calculation")}: ${host.t("luckExpectation", "Probability expectation")}`
            : `${host.t("luckSimulationCount", "Simulation runs")}: ${input.goal.seeds}`,
          `${host.t("gekisoPlacements", "Scoring placements")}: ${input.goal.opponents ? (host.results?.results.find((result) => result.hits.includes(hit))?.placements?.join(separator()) ?? "—") : input.goal.ranks?.join(separator()) ?? input.goal.rank}`,
          ...(input.goal.opponents ? [
            `${host.t("placementOpponents", "Opponent scores")}: ${input.goal.opponents.map(range => range.map(score => format(host, score)).join(separator()) || "—").join(" / ")}`,
          ] : []),
        ]
      : input?.goal.kind === "event" && input.goal.gekiso && s.route !== "challenge"
        ? [
            `JUST ${format(host, input.goal.gekiso.just * 100, 2)}%${separator()}${host.t("gekisoPlacements", "Scoring placements")}: 1`,
            `${host.t("pt.luckSamples", "Luck samples")}: ${input.goal.gekiso.luckSamples}`,
          ]
        : []),
    ...((s.goal === "event" || s.goal === "plan") && s.eventId !== null
      ? [
          `${s.manualEventEnabled ? host.t("manualEvent.summary", "Manual / Rules") : host.t("event", "Event")}: ${host.catalog!.events().find((event) => event.id === s.eventId)?.name ?? s.eventId}`,
          s.route === "trial"
            ? host.t("routeTrial", "Trial LIVE")
            : s.route === "challenge"
              ? host.t("routeChallenge", "Challenge live")
              : s.route === "skip"
                ? [host.t("routeSkip", "Skip"), trial ? host.t("routeTrial", "Trial LIVE")
                : challenge ? host.t("routeChallenge", "Challenge live") : null].filter(Boolean).join(separator())
                : host.t("routeLive", "Normal live"),
        ]
      : []),
    ...(s.goal === "event" && s.manualEventEnabled
      ? [
          host.t("manualEvent.attribute", "Bonus attribute") + ": " + (s.manualEvent.attributes?.length ? s.manualEvent.attributes.map(id => host.catalog!.attributeName(id)).join(separator()) : host.t("manualEvent.none", "None")),
          host.t("manualEvent.targets", "Bonus targets") + ": " + (s.manualEvent.targetKind === "none" ? host.t("manualEvent.none", "None") : s.manualEvent.targets.map(id => s.manualEvent.targetKind === "band" ? host.catalog!.bandName(id) : host.catalog!.characterName(id)).join(separator())),
          ...(["members", "snaps"] as const).flatMap(kind => s.manualEvent[kind].map(row =>
            host.catalog!.cardName(kind, row.cardId) + separator() + JSON.parse(row.tier).filter((effect: [number, number[]]) => effect[0] !== 2).map((effect: [number, number[]]) =>
              host.t(effect[0] === 0 ? "measurePoints" : "measureItems", effect[0] === 0 ? "Event points" : "Shop items") + " +" + effect[1].map(value => value / 100).join("/") + "%").join(separator()))),
        ] : []),
    ...(s.goal === "plan"
      ? [
          `${host.t("planBudget", "Boosts to spend")}: ${s.planBudget}`,
          ...(!plan?.boostPlan ? [`${host.t("planStartCp", "Challenge points now")}: ${s.planStartingCp}`] : []),
        ]
      : []),
    ...(s.goal === "event" || s.goal === "plan"
      ? [trial ? host.t("farm.boostCost", "{count} LIVE BOOST", { count: s.boosts })
        : `${challenge ? "CP" : "Boost"}: ${skip?.consumption ?? (challenge ? s.challengePoints : s.boosts)}`]
      : []),
    ...(skip?.skipRank === undefined ? [] : [`${host.t("farm.skipRecordRank", "Highest recorded score rank")} ${scoreRankName(skip.skipRank)}`]),
  ];
}

export function resultSong(host: TeamBuilder, song: SongRef, rule: { musicType?: number } | null = resultSettings(host).arena ?? resultInputs(host)?.songRules ?? null,
  s = resultSettings(host)): TemplateResult {
  const catalog = host.catalog!;
  const trial = (s.goal === "event" || s.goal === "plan") && farmingTrial(s);
  const challenge = s.goal === "event" || s.goal === "plan" ? (s.route === "challenge" || trial) : (s.goal === "score" || s.goal === "power") && s.challengeRules;
  const challengeType = challenge ? catalog.challengeMusicType(song.songId, s.eventId) : undefined;
  const override = trial ? challengeType : rule?.musicType || challengeType;
  const attribute = override || Number(catalog.song(song.songId).musicType);
  const attributeIcon = catalog.attributeIcon(attribute);
  const title = catalog.songTitle(song.songId);
  const href = entityHref({
    server: catalog.songIdentity(song.songId).server,
    locale: host.locale as Locale,
    kind: "songs",
    id: String(song.songId),
  });
  return html`
    <div class="tb-result-song">
      <a class="tb-result-song__cover" href=${href} aria-label=${title}>
        ${tileMedia({ ...catalog.songOptions(song.songId, song.difficulty, override || undefined), marks: [], serverMark: undefined })}
      </a>
      <div class="stack stack--tight">
        <div class="row tb-result-song__heading">
          ${
          attributeIcon
            ? html`
                <img
                  class="tb-result-song__attribute"
                  src=${attributeIcon}
                  width="24"
                  height="24"
                  alt=${catalog.attributeName(attribute)}
                  title=${catalog.attributeName(attribute)}
                  decoding="async"
                />
              `
            : nothing
        }
          <a href=${href} lang=${catalog.songTitleLanguage(song.songId)}>${title}</a>
        </div>
        <div class="cluster tb-result-song__meta">
          <span class="supporting-text">${catalog.difficultyLabel(song.songId, song.difficulty)}</span>
          <span class="row tb-result-song__band">
            ${songPerformerAdornment(catalog.songPerformer(song.songId))}
            <span>${catalog.songArtist(song.songId)}</span>
          </span>
        </div>
      </div>
    </div>
  `;
}

function resultGrowth(host: TeamBuilder, hit: EngineHit, kind: "members" | "snaps", key: string) {
  const source = resultInputs(host, hit);
  const input =
    kind === "members" ? source?.members.find((row) => row.key === key) : source?.snaps.find((row) => row.key === key);
  return input && source ? host.catalog!.resolvedGrowth(kind, input, source.unknownPolicy) : null;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
function format(host: TeamBuilder, value: number, digits = 0) {
  const key = `${host.locale}:${digits}`;
  let formatter = numberFormats.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(host.locale, { maximumFractionDigits: digits });
    numberFormats.set(key, formatter);
  }
  return formatter.format(value);
}

function eventBonusDetails(host: TeamBuilder, hit: EngineHit): TemplateResult | typeof nothing {
  if (!hit.event) return nothing;
  const input = resultInputs(host, hit), master = host.master;
  let bonuses: [number, number] | null = null;
  if (input && master && (input.goal.kind === "event" || input.goal.kind === "plan")) {
    const effects = (input.goal.kind === "event" ? input.goal.eventEffects : undefined)
      ?? master.events.get(input.goal.eventId)?.effects;
    const snapKeys = hit.snaps.filter((key): key is string => key !== null);
    const box = resolveBox(master,
      input.members.filter((row) => hit.members.includes(row.key)),
      input.snaps.filter((row) => snapKeys.includes(row.key)), input.unknownPolicy);
    if (effects && box.members.length === hit.members.length && box.snaps.length === snapKeys.length)
      bonuses = [0, 1].map((type) => (
        box.members.reduce((sum, member) => sum + memberEventPercent(effects, member, type), 0)
        + box.snaps.reduce((sum, snap) => sum + snapEventPercent(effects, snap, type), 0)
      ) / 100) as [number, number];
  }
  return html`
    <dl class="spec-list spec-list--split spec-list--numeric">
      ${[host.t("pointsBonus", "Point bonus"), host.t("itemsBonus", "Item bonus")].map((label, index) => html`
        <div>
          <dt>${label}</dt>
          <dd>${bonuses ? `${bonuses[index]! >= 0 ? "+" : ""}${format(host, bonuses[index]!, Number.isInteger(bonuses[index]) ? 0 : 2)}%` : "—"}</dd>
        </div>
      `)}
    </dl>
  `;
}

export const hitKey = (hit: EngineHit) =>
  `${hit.song ? `${hit.song.songId}:${hit.song.difficulty}` : "-"}|${hit.members.join(",")}|${hit.snaps.join(",")}`;

/** Points and items per play of a weighted-reward hit: the measure is points unless only items carry weight. */
function eventRewards(s: BuildSettings, event: NonNullable<EngineHit["event"]>) {
  const direct = event.directMean ?? event.mean,
    other = event.otherMean ?? 0;
  return s.weightPoints > 0 ? { points: direct, items: other } : { points: other, items: direct };
}

function primary(host: TeamBuilder, hit: EngineHit): { label: string; value: string; unit?: string } {
  if (hit.trial) return {
    label: host.t("trialGoal.clearRate", "Trial goal completion rate"),
    value: `${format(host, 100 * hit.trial.passed / hit.trial.attempts, 1)}%`,
  };
  const metric = resultMetric(host, hit, resultSettings(host, hit));
  return {
    label: metric.label,
    value: `${format(host, metric.value, metric.digits)}${metric.unit ? ` ${metric.unit}` : ""}`,
  };
}

function farmingResult(host: TeamBuilder, hit: EngineHit, settings: BuildSettings) {
  const goal = resultRequest(host, hit)?.goal;
  const event = hit.event;
  if (goal?.kind !== "event" || !event) return null;
  const measure = event.rewardPlan?.levels[0]?.[0]?.metric ?? settings.measure;
  const skip = goal.route === "skip";
  const trial = goal.route === "trial" || skip && !!goal.trialSettlement;
  const challenge = challengeEventForGoal(goal) !== null;
  const play = trial ? [skip ? host.t("routeSkip", "Skip") : null, host.t("routeTrial", "Trial LIVE")].filter(Boolean).join(separator())
    : challenge ? host.t("routeChallenge", "Challenge live")
    : goal.gekiso ? host.t("pt.gekiso", "GEKISO") : host.t("routeLive", "Normal live");
  const context = [
    !settings.manualEventEnabled ? host.catalog!.events().find(event => event.id === settings.eventId)?.name : host.t("manualEvent.summary", "Manual / Rules"),
    play,
    challenge ? `${goal.consumption} CP`
      : host.t("farm.boostCost", "{count} LIVE BOOST", { count: goal.consumption ?? 0 }),
  ].filter(Boolean).join(separator());
  const unknownTrial = trial && !goal.trialSettlement;
  const direct = unknownTrial ? null : directReward(event, measure, measure);
  if (!unknownTrial && direct === null) return null;
  const converted = !unknownTrial && (settings.weighted || settings.ptCycle && !challenge
    || !!(event.rewardPlan?.autoCp || (event.rewardPlan?.levels[0]?.length ?? 0) > 1));
  const perBoost = goal.trialSettlement && goal.consumption > 0 ? (["points", "items"] as const).flatMap(metric => {
    const value = directReward(event, measure, metric);
    return value === null ? [] : [`${host.t("perBoost", "Per boost")} ${format(host, value / goal.consumption, 2)} ${rewardLabel(host, metric)}`];
  }) : [];
  return {
    measure, converted,
    context: [context, ...perBoost].join(separator()),
    ...skip && goal.skipRank !== undefined && {
      title: host.t("farm.currentSkipTeam", "Current skip team"),
      rank: trial ? [host.t("farm.skipRecordRank", "Highest recorded score rank"), scoreRankName(goal.skipRank)].join(" ")
        : scoreRankName(goal.skipRank),
    },
    ...(direct === null ? primary(host, hit) : {
      label: rewardPerPlayLabel(host, measure, skip),
      value: `${format(host, direct, 4)} ${rewardLabel(host, measure)}`,
    }),
  };
}

function luckRangeLabel(host: TeamBuilder, hit: EngineHit): string | undefined {
  if (!sampledLuck(host, hit)) return undefined;
  if (hit.event) return host.t("sampledScoreRange", "Sampled score range");
  const goal = resultInputs(host, hit)?.goal;
  if (goal?.kind === "gekiso" && goal.criterion === "mean")
    return host.t("orderMeanScoreRange", "Range of skill-order averages");
}

function resultRankReach(host: TeamBuilder, hit: EngineHit) {
  const goal = resultRequest(host, hit)?.goal;
  const target = goal && goal.kind === "score" && goal.target && "rank" in goal.target ? goal.target.rank : null;
  const charts = hit.aggregate?.songs ?? [hit];
  const observed = charts.flatMap(chart => Object.entries(chart.score?.ranks ?? {}).filter(([, count]) => count > 0).map(([rank]) => Number(rank)));
  const rank = target ?? (observed.length ? Math.max(3, ...observed) : 7);
  const risks = charts.map(chart => rankRisk(chart, rank));
  const reach = risks.length && risks.every(risk => risk !== null)
    ? 100 * risks.reduce((sum, risk) => sum + (1 - risk), 0) / risks.length : null;
  return { rank, reach };
}

function chips(host: TeamBuilder, hit: EngineHit, compact = false, farming?: NonNullable<ReturnType<typeof farmingResult>>): TemplateResult[] {
  const s = resultSettings(host, hit);
  const bonusLabel = s.weighted
    ? s.weightPoints > 0
      ? host.t("pointsBonus", "Point bonus")
      : host.t("itemsBonus", "Item bonus")
    : s.measure === "items"
      ? host.t("itemsBonus", "Item bonus")
      : host.t("pointsBonus", "Point bonus");
  const labels = new Map<TemplateResult, string>();
  const chip = (label: string, value: string | TemplateResult, leading?: TemplateResult) => {
    const result = html`
      <span class="tb-chip">
        ${leading ?? nothing}
        <span class="tb-chip__label">${label}</span>
        <strong class="tabular">${value}</strong>
      </span>
    `;
    labels.set(result, label);
    return result;
  };
  const range = (min: number, max: number, digits?: number) => html`
    <span class="tb-number">${format(host, min, digits)}</span> – <span class="tb-number">${format(host, max, digits)}</span>
  `;
  const powerLabel = hit.aggregate ? host.t("arena.meanPower", "Average power") : host.t("power", "Power");
  const rangeLabel = hit.aggregate ? host.t("averageSongScoreRanges", "Average of song score ranges")
    : luckRangeLabel(host, hit) ?? host.t("scoreRange", "Range");
  const scoreRange = hit.score ? range(hit.score.min, hit.score.max) : hit.skipScore === null ? "—" : range(hit.skipScore, hit.skipScore);
  const { rank, reach } = resultRankReach(host, hit);
  const rankLabel = `${scoreRankName(rank)} ${host.t("rankReachRate", "Clear rate")}`;
  const rankReachLabel = hit.aggregate ? host.t("multiSong.average", "Average {metric}", { metric: rankLabel }) : rankLabel;
  const summary = [
    chip(powerLabel, format(host, hit.power), icon("bolt", 16)),
    chip(rangeLabel, scoreRange),
    chip(rankReachLabel, reach === null ? "—" : `${format(host, reach, 1)}%`, icon("workspace_premium", 16)),
  ];
  const out = [...summary];
  if (hit.aggregate) {
    if (sampledLuck(host, hit) && hit.event) out.push(chip(host.t("averageSongRewardRanges", "Average of song direct reward ranges"),
      range(hit.event.perPlayMin, hit.event.perPlayMax, 2)));
    return out;
  }
  if (hit.score && ((s.goal !== "score" && s.goal !== "gekiso") || scoreGoal(s) !== "mean"))
    out.push(chip(host.t("expectedScore", "Average score"), format(host, hit.score.mean)));
  const request = resultRequest(host, hit);
  const skipRank = request?.goal.kind === "event" && request.goal.route === "skip" ? request.goal.skipRank : undefined;
  const skipRankLabel = host.t("farm.skipRecordRank", "Highest recorded score rank");
  if (skipRank !== undefined && !farming?.rank) out.push(chip(skipRankLabel, scoreRankName(skipRank), icon("workspace_premium", 16)));
  const rewardPlan = hit.event?.rewardPlan;
  let rankingLabel: string | undefined;
  const unknownTrial = s.route === "trial" && !(request?.goal.kind === "event" && request.goal.trialSettlement);
  if (unknownTrial && hit.event) {
    rankingLabel = trialRewardsUnavailable(host);
    out.push(chip(rankingLabel, "—"));
  }
  if (!unknownTrial && farming && (farming.converted || rewardPlan?.maximizeBonus || rewardPlan?.criterion && rewardPlan.criterion !== "mean")) {
    const ranked = primary(host, hit);
    rankingLabel = farming.converted && (!rewardPlan?.criterion || rewardPlan.criterion === "mean")
      ? host.t("farm.convertedPerPlay", "Converted value per play") : ranked.label;
    out.push(chip(rankingLabel, ranked.value));
  }
  if (s.goal === "gekiso" && request && host.master) {
    const ids = new Map(request.members.map(member => [member.key, member.cardId]));
    const counts = missionMemberCounts(host.master, hit.members.map(key => ids.get(key)!).filter(id => id !== undefined));
    for (const [index, role] of [[0, "COMBO"], [2, "JUST"], [1, "LUCK"]] as const)
      out.push(chip(host.t("missionMemberCount", "{role} members", { role }), String(counts[index])));
  }
  if (hit.comboBonus != null)
    out.push(chip(host.t("comboBonus", "Base COMBO BONUS"), `×${format(host, hit.comboBonus)}`));
  if (!unknownTrial && hit.event?.rewardValues) {
    // A best or worst single play is not what a play earns on average; say which, and give the average beside it.
    const criterion = hit.event.rewardPlan?.criterion ?? "mean";
    const restart = hit.event.restart;
    const qualifier = criterion === "mean" ? ""
      : criterion === "restart" ? (restart ? `${host.t("analysis.restartTo", "Restart until")} ${scoreRankName(restart.rank) || restart.rank}` : "")
      : host.t(`rewardCriterion.${criterion}`, criterion === "max" ? "Best play" : "Worst play");
    const plan = s.goal === "plan" ? resultRequest(host)?.goal : undefined;
    const normalPlan = s.route !== "trial" && plan?.kind === "plan" ? plan.boostPlan : undefined;
    for (const [name, reward] of Object.entries(hit.event.rewardValues)) {
      if (normalPlan && (name === "challenge-points" || name === "items" && !normalPlan.itemsKnown)) continue;
      if (name === "challenge-points" && (s.route === "trial" || host.usesTrialSettlement(request?.goal.kind === "event" ? request.goal.eventId : s.eventId))) continue;
      if (farming && (criterion === "mean" && name === farming.measure
          || name === "challenge-points" && !reward.value)) continue;
      const label = rewardLabel(host, name as "points" | "items" | "challenge-points");
      out.push(chip(qualifier ? `${qualifier} ${label}` : label, format(host, reward.value, 4)));
    }
    if (restart) out.push(chip(host.t("rewardPlan.restartChance", "Chance per try"), `${format(host, restart.chance * 100, 1)}%${separator()}×${format(host, 1 / restart.chance, 1)}`));
    if (criterion !== "mean") {
      const { points, items } = eventRewards(s, hit.event);
      const expected = host.t("rewardCriterion.expected", "Average per play");
      if (farming?.measure !== "points") out.push(chip(`${expected} ${rewardLabel(host, "points")}`, format(host, points, 1)));
      if (farming?.measure !== "items") out.push(chip(`${expected} ${rewardLabel(host, "items")}`, format(host, items, 1)));
      if (hit.event.challengePoints) out.push(chip(`${expected} ${rewardLabel(host, "challenge-points")}`, format(host, hit.event.challengePoints, 1)));
    }
  } else if (!unknownTrial && hit.event) {
    if (!(
      s.goal === "event" &&
      ((s.measure === "challenge-points" && !s.weighted) || (s.weighted && s.weightPoints === 0 && s.weightItems === 0))
    ))
      out.push(chip(bonusLabel, `+${format(host, Math.floor(hit.event.bonusPercent), 0)}%`, icon("trending_up", 16)));
    if (s.goal === "event" && s.weighted && (s.weightPoints > 0 || s.weightItems > 0)) {
      const { points, items } = eventRewards(s, hit.event);
      out.push(chip(host.t("pointsPerPlay", "Event points per play"), format(host, points, 1)));
      out.push(chip(host.t("itemsPerPlay", "Items per play"), format(host, items, 1)));
    }
    if (
      (s.goal === "event" || s.goal === "plan") &&
      !s.weighted &&
      s.measure !== "challenge-points" &&
      hit.event.otherMean != null
    )
      out.push(
        chip(
          s.measure === "items"
            ? host.t("pointsPerPlay", "Event points per play")
            : host.t("itemsPerPlay", "Items per play"),
          format(host, hit.event.otherMean, 1),
        ),
      );
    if (hit.event.challengePoints && s.measure !== "challenge-points")
      out.push(chip(host.t("cpPerPlay", "Challenge points per play"), format(host, hit.event.challengePoints, 1)));
  }
  if (hit.event && !compact && sampledLuck(host, hit))
    out.push(chip(host.t("sampledDirectRewardRange", "Sampled direct reward range"), range(hit.event.perPlayMin, hit.event.perPlayMax, 2)));
  const frozenGoal = host.tab === "live" && !host.classicLayout ? resultInputs(host, hit)?.goal : null;
  const placements =
    s.goal === "gekiso" && s.gekisoPlacementMode === "opponents"
      ? host.results?.results.find(
          (result) => result.song?.songId === hit.song?.songId && result.song?.difficulty === hit.song?.difficulty,
        )?.placements
      : frozenGoal?.kind === "gekiso" ? frozenGoal.ranks ?? [frozenGoal.rank, frozenGoal.rank, frozenGoal.rank] : undefined;
  if (placements)
    out.push(chip(host.t("gekisoPlacements", "Placements"), placements.join(separator()), icon("leaderboard", 16)));
  const restarted = hit.event && !hit.event.restart ? host.analysis.restartFor(hit) : null;
  if (restarted) out.push(chip(
    `${host.t("analysis.restartTo", "Restart below")} ${scoreRankName(restarted.rank) || restarted.rank}`,
    `${format(host, restarted.value, Number.isInteger(restarted.value) ? 0 : 1)}${separator()}${format(host, restarted.chance * 100, 1)}%${separator()}×${format(host, restarted.tries, 1)}`,
    icon("replay", 16),
  ));
  if (hit.skipScore !== null)
    out.push(chip(host.t("skipScore", "Skip score"), format(host, hit.skipScore), icon("fast_forward", 16)));
  if (hit.potential)
    out.push(chip(host.t("skillCoverage", "Skill coverage"), `${format(host, hit.potential.area * 100, 0)}% × s`));
  if (!compact) return out;
  const selected = hit.event?.rewardPlan
    ? ["PT", "CP", rewardLabel(host, "items")]
    : s.goal === "event" || s.goal === "plan"
      ? [
          s.measure === "items"
            ? host.t("pointsPerPlay", "Event points per play")
            : host.t("itemsPerPlay", "Items per play"),
          hit.comboBonus != null ? host.t("comboBonus", "Base COMBO BONUS") : bonusLabel,
          rankReachLabel,
        ]
      : s.goal === "gekiso"
        ? [host.t("comboBonus", "Base COMBO BONUS"), host.t("gekisoPlacements", "Placements"), host.t("power", "Power")]
        : [powerLabel, rangeLabel, rankReachLabel];
  const contextual = [
    ...(skipRank === undefined ? [] : out.filter((item) => labels.get(item) === skipRankLabel)),
    ...(rankingLabel ? out.filter(item => labels.get(item) === rankingLabel) : []),
    ...selected.flatMap((label) => out.filter((item) => labels.get(item) === label)),
    ...out.filter((item) => labels.get(item) !== skipRankLabel && labels.get(item) !== rankingLabel && !selected.includes(labels.get(item)!)),
  ].slice(0, 3);
  return [...summary, ...contextual.filter(item => !summary.includes(item))];
}

interface FormationSlot {
  member: number;
  snap: number | null;
  memberGrowth?: CardGrowth | null;
  snapGrowth?: CardGrowth | null;
  title?: string;
  flag?: TemplateResult;
}

export function teamFormation(host: TeamBuilder, slots: readonly FormationSlot[], leader = 0, action: boolean | ((kind: "members" | "snaps", id: number) => void) = true): TemplateResult {
  const interactive = !!action;
  const actionLabel = host.t("editGrowth", "Edit growth");
  const open = (kind: "members" | "snaps", cardId: number) => {
    if (typeof action === "function") action(kind, cardId);
    else if (action) {
      host.setTab("box");
      host.editing = { kind, cardId };
      host.requestUpdate();
    }
  };
  const catalog = host.catalog!;
  const order = slots.map((_, index) => index).filter((index) => index !== leader);
  if (leader >= 0) order.splice(Math.min(2, order.length), 0, leader);
  return html`
    <ol class=${interactive ? "tb-formation" : "tb-formation tb-formation--readonly"} aria-label=${host.t("formation", "Formation")}>
      ${order.map((index) => {
        const { member, snap, memberGrowth, snapGrowth, title, flag } = slots[index]!;
        const memberOptions = catalog.cardOptions("members", member, memberGrowth);
        const snapOptions = snap !== null ? catalog.cardOptions("snaps", snap, snapGrowth) : null;
        return html`
          <li
            class=${`tb-slot${index === leader ? " is-leader" : ""}`}
            aria-label=${index === leader ? host.t("leader", "Leader") : nothing}
            title=${title ?? catalog.characterName(catalog.member(member)?.characterId ?? 0)}
          >
            <button
              class="tb-slot__member"
              type="button"
              ?disabled=${!interactive}
              aria-label=${interactive ? `${actionLabel}: ${memberOptions?.label ?? member}` : memberOptions?.label ?? String(member)}
              @click=${() => open("members", member)}
            >
              ${memberOptions ? tileMedia(memberOptions) : nothing}
            </button>
            <button
              class="tb-slot__snap"
              type="button"
              ?disabled=${!interactive || snap === null}
              aria-label=${snapOptions ? interactive ? `${actionLabel}: ${snapOptions.label}` : snapOptions.label : host.t("noSnap", "No snap")}
              @click=${() => { if (snap !== null) open("snaps", snap); }}
            >
              ${
                snapOptions
                  ? tileMedia(snapOptions)
                  : html`
                      <span class="tb-slot__empty"><small>${host.t("noSnap", "No snap")}</small></span>
                    `
              }
            </button>
            ${flag ?? nothing}
          </li>
        `;
      })}
    </ol>
  `;
}

export function formation(host: TeamBuilder, hit: EngineHit, allowEdit = true): TemplateResult {
  const catalog = host.catalog!;
  const settings = resultSettings(host, hit);
  return teamFormation(host, hit.members.map((key, index) => {
    const member = cardIdOf(key);
    const snapKey = hit.snaps[index];
    const name = catalog.characterName(catalog.member(member)?.characterId ?? 0);
    return {
      member,
      snap: snapKey ? cardIdOf(snapKey) : null,
      memberGrowth: resultGrowth(host, hit, "members", key),
      snapGrowth: snapKey ? resultGrowth(host, hit, "snaps", snapKey) : null,
      title: `${name}${separator()}${host.t("slotPower", "Slot power")} ${format(host, hit.slotPowers[index] ?? 0)}`,
      flag: !host.view?.members.has(member) && settings.scope === "theoretical"
          ? html`<span class="tb-slot__flag">${host.t("notOwned", "Not owned")}</span>` : undefined,
    };
  }), 0, allowEdit && !host.running && ((kind, cardId) => {
    host.editing = { kind, cardId };
    host.requestUpdate();
  }));
}

type ResultRoom = { players: number; otherAverageScore?: number };

function resultRoom(host: TeamBuilder, hit: EngineHit): ResultRoom | null {
  const goal = resultInputs(host, hit)?.goal;
  const settings = resultSettings(host, hit);
  if (settings.goal === "gekiso") return { players: 5 };
  if (goal?.kind !== "event" || !goal.gekiso || settings.route !== "live" || goal.rewardRoom?.mode === "solo") return null;
  return goal.rewardRoom ?? { players: 5 };
}

/** Project a room total onto the personal score used in the result. */
function personalRankTarget(row: { required: number; battleRequired: number }, room: ResultRoom | null): number {
  if (!room) return row.required;
  const total = Math.trunc(Math.sqrt(5 / room.players) * row.battleRequired * room.players);
  return room.otherAverageScore === undefined
    ? Math.ceil(total / room.players)
    : Math.max(0, total - room.otherAverageScore * (room.players - 1));
}

function distribution(host: TeamBuilder, hit: EngineHit, chart: SongRef | null): TemplateResult {
  const score = hit.score;
  if (!score) return html``;
  const room = resultRoom(host, hit);
  const thresholds = (chart ? host.master?.scoreRanks.get(host.master.songs.get(chart.songId)?.rankGroup ?? 0) ?? [] : [])
    .filter(row => !room || row.battleRequired !== 0)
    .map(row => ({ rank: row.rank, required: personalRankTarget(row, room) }));
  const low = Math.min(
    score.min,
    ...thresholds
      .filter((row) => row.required >= score.min * 0.9 && row.required <= score.max * 1.05)
      .map((row) => row.required),
  );
  const high = Math.max(
    score.max,
    ...thresholds
      .filter((row) => row.required <= score.max * 1.1 && row.required >= score.min)
      .map((row) => row.required),
  );
  const span = Math.max(1, high - low);
  const at = (value: number) => `${(((value - low) / span) * 100).toFixed(2)}%`;
  return html`
    <div
      class="tb-dist"
      role="img"
      aria-label=${`${luckRangeLabel(host, hit) ?? host.t("scoreRange", "Range")}: ${format(host, score.min)} – ${format(host, score.max)}, ${host.t("median", "median")} ${format(host, score.median)}`}
    >
      <div class="tb-dist__track">
        <span
          class="tb-dist__range"
          style=${`inset-inline-start:${at(score.min)};inset-inline-end:calc(100% - ${at(score.max)})`}
        ></span>
        <span
          class="tb-dist__mark tb-dist__mark--median"
          style=${`inset-inline-start:${at(score.median)}`}
          title=${host.t("median", "median")}
        ></span>
        <span
          class="tb-dist__mark tb-dist__mark--mean"
          style=${`inset-inline-start:${at(score.mean)}`}
          title=${host.t("mean", "mean")}
        ></span>
        ${thresholds
          .filter((row) => row.required > low && row.required < high)
          .map(
            (row) => html`
              <span class="tb-dist__threshold" style=${`inset-inline-start:${at(row.required)}`}>
                <small>${scoreRankName(row.rank)}</small>
              </span>
            `,
          )}
      </div>
      <div class="row row--between tb-dist__labels tabular">
        <span>${format(host, score.min)}</span>
        <span>${host.t("median", "median")} ${format(host, score.median)}</span>
        <span>${format(host, score.max)}</span>
      </div>
      <div class="cluster">
        ${Object.entries(score.ranks)
          .sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(
            ([rank, count]) => html`
              <span class="tb-chip">
                <span class="tb-chip__label">${scoreRankName(Number(rank)) || rank}</span>
                <strong class="tabular">
                  ${format(host, (count / Object.values(score.ranks).reduce((sum, value) => sum + value, 0)) * 100, count === Object.values(score.ranks).reduce((sum, value) => sum + value, 0) ? 0 : 1)}%
                </strong>
              </span>
            `,
          )}
      </div>
    </div>
  `;
}

/** The power this team needs for each rank from its skill-order scores and the applicable room target. */
function powerNeeded(host: TeamBuilder, hit: EngineHit, chart: SongRef | null): TemplateResult {
  const score = hit.score;
  const song = chart ? host.master?.songs.get(chart.songId) : undefined;
  if (!score?.orders.length || !song || !hit.power) return html``;
  const notes = song.difficulties.find((row) => row.difficulty === chart!.difficulty)?.noteCount ?? 0;
  const room = resultRoom(host, hit);
  const rooms: ResultRoom[] = resultSettings(host, hit).goal === "gekiso"
    ? [1, 2, 3, 4, 5].map(players => ({ players }))
    : room ? [room] : [];
  const ranks = (host.master?.scoreRanks.get(song.rankGroup) ?? [])
    .filter((row) => row.rank >= 3 && (!rooms.length || row.battleRequired !== 0))
    .sort((a, b) => b.rank - a.rank);
  if (!ranks.length) return html``;
  const need = (target: number) => teamPowerNeeded(target, score.orders, hit.power, notes);
  return html`
    <div
      class="table-scroll"
      role="region"
      tabindex="0"
      aria-label=${host.t("powerNeeded", "Power needed")}
      data-scroll-region
    >
      <table class="data-table">
        <thead>
          <tr>
            <th scope="col">${host.t("powerNeeded", "Power needed")}</th>
            ${
              rooms.length
                ? rooms.map(
                    ({ players: count }) => html`
                      <th scope="col" class="is-numeric">
                        ${(count === 1 ? host.t("roomPlayer", "1 player") : host.t("roomPlayers", "{count} players")).replace("{count}", String(count))}
                      </th>
                    `,
                  )
                : html`
                    <th scope="col" class="is-numeric">${host.t("averageOrder", "Average of the orders")}</th>
                    <th scope="col" class="is-numeric">${host.t("everyOrder", "Every order")}</th>
                    <th scope="col" class="is-numeric">${host.t("bestOrder", "Best order")}</th>
                  `
            }
          </tr>
        </thead>
        <tbody>
          ${ranks.map(
            (row) => html`
              <tr>
                <th scope="row">${scoreRankName(row.rank)}</th>
                ${
                  rooms.length
                    ? rooms.map(
                        (room) => html`
                          <td class="is-numeric tabular">
                            ${format(host, need(personalRankTarget(row, room)).mean)}
                          </td>
                        `,
                      )
                    : (() => {
                        const value = need(personalRankTarget(row, null));
                        return html`
                          <td class="is-numeric tabular">${format(host, value.mean)}</td>
                          <td class="is-numeric tabular">${format(host, value.every)}</td>
                          <td class="is-numeric tabular">${format(host, value.best)}</td>
                        `;
                      })()
                }
              </tr>
            `,
          )}
        </tbody>
      </table>
    </div>
  `;
}

const ORDER_INDEX = new Map(ORDERS.map((order, index) => [order.join(","), index]));
interface DetailState {
  id: number;
  swapPick: Map<string, number>;
  firingOrder: Map<string, number[]>;
  shownTimeline: Map<string, Timeline>;
  timelines: Map<string, Timeline | "loading" | "error">;
}
const detailStates = new WeakMap<object, DetailState>();
let timelineEpoch = 0;
function detailState(host: TeamBuilder, hit: EngineHit): DetailState {
  const source = manualResultSource(hit)?.input ?? host.challenge.total.resultSource(hit)?.input ?? resultInputs(host) ?? host;
  let state = detailStates.get(source);
  if (!state) {
    state = { id: ++timelineEpoch, swapPick: new Map(), firingOrder: new Map(), shownTimeline: new Map(), timelines: new Map() };
    detailStates.set(source, state);
  }
  return state;
}
function timelineKey(host: TeamBuilder, hit: EngineHit) {
  return `${detailState(host, hit).id}|${resultSettings(host, hit).route}|${hitKey(hit)}`;
}

function orderTimeline(host: TeamBuilder, hit: EngineHit, index: number, withTiming = false) {
  const { timelines } = detailState(host, hit);
  const key = `${timelineKey(host, hit)}|${index}|${withTiming ? "timing" : "chart"}`;
  const value = timelines.get(key);
  if (value) return value;
  const request = resultInputs(host, hit);
  const engine = host.engine;
  if (request && engine && hit.song && !host.running && !host.manualBusy) {
    timelines.set(key, "loading");
    const current = () => host.isConnected && host.engine === engine;
    const evaluation = withTiming ? evaluateResult({ hit, input: request }) : undefined;
    void engine
      .explain({
        songRules: request.songRules,
        ...(request.goal.kind === "gekiso" && request.goal.arena ? { arena: request.goal.arena } : {}),
        members: request.members,
        snaps: request.snaps,
        unknownPolicy: request.unknownPolicy,
        team: { members: hit.members, snaps: hit.snaps, leader: hit.members[0]! },
        song: hit.song,
        eventOrder: ORDERS[index]!.map((slot) => hit.members[slot]!),
        play: "play" in request.goal ? request.goal.play
          : request.goal.kind === "gekiso" ? { great: request.goal.accuracy.great, good: 0, bad: 0, miss: 0, missEvery: request.goal.accuracy.missEvery }
          : { great: 0, good: 0, bad: 0, miss: 0 },
        ...(evaluation
          ? {
              timing: {
                player: request.player,
                play: evaluation.play,
                gekiso: evaluation.gekiso,
                challengeEventId: request.goal.kind === "event" && request.goal.route === "challenge"
                  ? request.goal.eventId : evaluation.challengeEventId,
                event: evaluation.event,
              },
            }
          : {}),
      })
      .then((timeline) => {
        if (current()) timelines.set(key, timeline);
        else timelines.delete(key);
      })
      .catch((error: unknown) => {
        if (current() && !(error instanceof DOMException && error.name === "AbortError")) timelines.set(key, "error");
        else timelines.delete(key);
      })
      .finally(() => {
        if (current()) host.requestUpdate();
      });
  }
  return "loading" as const;
}

function memberFace(host: TeamBuilder, hit: EngineHit, slot: number) {
  const catalog = host.catalog!;
  const card = catalog.member(cardIdOf(hit.members[slot]!));
  const character = card?.characterId ?? 0;
  const image = card?.image || catalog.characterFace(character);
  return { name: catalog.characterName(character), card: image, color: catalog.characterColor(character) };
}

function orderFaces(host: TeamBuilder, hit: EngineHit, index: number, firing: readonly number[]) {
  const names = firing.map((event) => memberFace(host, hit, ORDERS[index]![event]!).name);
  return html`
    <ol class="tb-order-faces" aria-label=${names.map((name, position) => `${position + 1} ${name}`).join(", ")}>
      ${firing.map((event, position) => {
        const member = memberFace(host, hit, ORDERS[index]![event]!);
        return html`
          <li title=${`${position + 1}${separator()}${member.name}`} style=${`--member-color:${member.color}`}>
            <img class="tb-order-card" src=${member.card} alt="" width="28" height="28" loading="lazy" decoding="async" />
            <span aria-hidden="true">${position + 1}</span>
          </li>
        `;
      })}
    </ol>
  `;
}

/** The order's timing extrema and verified plan. */
function timingRow(host: TeamBuilder, timing: OrderTiming | null | undefined, reserve = false, fallback?: number, advanceMs = 17) {
  if (!timing && !reserve) return nothing;
  const plain = timing === null ? fallback : undefined;
  const text = (value: number | undefined) => value === undefined ? "—" : format(host, value);
  const gain = timing && timing.guideAvailable !== false ? timing.best - (timing.planBaseScore ?? timing.score) : timing === null ? 0 : undefined;
  return html`
    <div><dt>${host.t("worstTimingScore", "Worst-timing score")}</dt><dd>${text(timing?.worst ?? plain)}</dd></div>
    <div><dt>${host.t("nominalTimingScore", "Nominal-timing score")}</dt><dd>${text(timing?.score ?? plain)}</dd></div>
    <div><dt>${host.t("bestTimingScore", "Best-timing score")}</dt><dd>${text(timing?.optimal ?? plain)}</dd></div>
    <div><dt>${host.t("timingFrameOrigin", "Plan frame origin")}</dt><dd>${timing ? `${format(host, timing.frameOriginMs ?? 0, 2)} ms` : "—"}</dd></div>
    <div><dt>${host.t("timingPlanBaseScore", "Plan baseline score")}</dt><dd>${text(timing?.planBaseScore ?? timing?.score ?? plain)}</dd></div>
    <div>
      <dt>${!timing || timing.planIsOptimal ? host.t("timingOptimalPlanScore", "Optimal timing plan")
        : host.t("timingFramePlanScore", "{ms} ms plan", { ms: timing?.advanceMs ?? advanceMs })}</dt>
      <dd>${text(timing?.guideAvailable === false ? undefined : timing?.best ?? plain)} <span class="tb-delta" data-sign=${gain === undefined ? "" : gain >= 0 ? "up" : "down"}>${gain === undefined ? " " : `${gain >= 0 ? "+" : ""}${format(host, gain)}`}</span></dd>
    </div>
  `;
}
const chartClock = (ms: number) => {
  const seconds = ms / 1000;
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
};
function guideActions(timing: OrderTiming | null | undefined): TimingGuideAction[] {
  if (!timing || timing.guideAvailable === false) return [];
  return timing.windows.flatMap(window => window.steps.map(step => ({
    kind: "skill" as const, event: window.event, events: step.events, range: null, timeMs: step.timeMs,
    noteIndices: step.noteIndices, noteTimesMs: step.noteTimesMs ?? step.noteIndices.map(() => step.timeMs),
    inputTimesMs: step.inputTimesMs ?? step.noteIndices.map(() => step.timeMs - timing.advanceMs),
    inputKinds: step.inputKinds, deliveryTimesMs: step.deliveryTimesMs,
    included: false, gain: step.gain,
  }))).sort((a, b) => a.timeMs - b.timeMs);
}
function timingInputLabel(host: TeamBuilder, target: number, original: number, kind?: NonNullable<TimingGuideAction["inputKinds"]>[number], onBeat = false) {
  const offset = target - original;
  const direction = onBeat || offset === 0 ? host.t("timingOnBeat", "On time")
    : offset < 0 ? host.t("timingEarlyExact", "{ms} ms early", { ms: -offset })
    : host.t("timingLateExact", "{ms} ms late", { ms: offset });
  const operation = kind === "hold" ? host.t("timingInputHold", "Hold") : kind === "release" ? host.t("timingInputRelease", "Release")
    : kind === "flick" ? host.t("timingInputFlick", "Flick") : kind === "miss" ? host.t("timingInputMiss", "Do not hit") : "";
  return [operation, kind === "miss" ? "" : direction].filter(Boolean).join(" ");
}
function guideAction(host: TeamBuilder, hit: EngineHit, order: number, action: TimingGuideAction, labels: ReadonlyMap<number, number>, chartId: string) {
  const events = action.events ?? (action.event === null ? [] : [action.event]);
  const members = events.map(event => memberFace(host, hit, ORDERS[order]![event]!));
  const title = action.kind === "combo-opening" ? host.t("timingComboOpening", "Split the opening chord")
    : action.kind === "combo-chord" ? host.t("timingComboChord", "Split the chord at the COMBO threshold")
    : action.kind === "combo-ending" ? host.t("timingComboEnding", "Hit the ending notes early")
    : action.inputKinds ? host.t("timingOptimalInputs", "Adjust note timing") : host.t("timingSkillStep", "Advance the skill bonus");
  const numbers = action.noteIndices.map(note => labels.get(note)!);
  const focus = () => {
    const chart = host.querySelector<HTMLElement & { focusNote(number: number): void }>(`#${chartId}`)!;
    chart.focusNote(numbers[0]!);
    chart.scrollIntoView({ block: "center" });
  };
  return html`<li class="tb-timing__window" data-notes=${numbers.join(" ")}>
    <div class="tb-timing__head">
      <span class="tb-timing__badge tb-timing__badge--group">${numbers.join(", ")}</span>
      <button class="button button--text button--small tabular tb-timing__jump" type="button" @click=${focus}
        aria-label=${host.t("timingLocate", "Show {time} on the chart", { time: chartClock(action.timeMs) })}>${chartClock(action.timeMs)}</button>
      <span>${action.included ? host.t("timingIncluded", "Included in result")
        : !action.gain ? nothing : html`<span class="tb-delta" data-sign="up">+${format(host, action.gain)}</span>`}</span>
    </div>
    <div class="tb-timing__head">
      ${members.map(member => html`
        <img class="tb-order-card" style=${`--member-color:${member.color}`} src=${member.card} alt="" width="28" height="28" loading="lazy" decoding="async" />
        <span class="tb-timing__advance" data-kind="skill">${member.name}</span>`)}
      ${action.range === null ? nothing : html`<span class="tb-timing__advance" data-kind="combo">${host.t("timingComboRange", "COMBO section {section}", { section: action.range + 1 })}</span>`}
      <strong>${title}</strong>
    </div>
    ${action.comboGain ? html`<strong class="tb-delta" data-sign="up">${host.t("timingComboGain", "Gekiso COMBO +{count}", { count: format(host, action.comboGain, 2) })}</strong>` : nothing}
    <div class="scroll-x" role="region" tabindex="0" aria-label=${title} data-scroll-region>
      <table class="tb-timing__steps"><thead><tr>
        <th scope="col">${host.t("timingInputNote", "Note")}</th>
        <th scope="col">${host.t("timingInputAction", "Input")}</th>
        <th scope="col">${action.inputKinds ? host.t("timingActualInputTime", "Input time") : host.t("timingInputTime", "Judgement time")}</th>
        ${action.deliveryTimesMs ? html`<th scope="col">${host.t("timingDeliveryTime", "Delivery time")}</th>` : nothing}
      </tr></thead><tbody>${action.noteIndices.map((_, i) => {
        const target = action.inputTimesMs[i]!, original = action.noteTimesMs[i]!;
        const instruction = timingInputLabel(host, target, original, action.inputKinds?.[i], (action.kind === "combo-opening" || action.kind === "combo-chord") && i === 0);
        return html`<tr><th scope="row">${host.t("timingNoteNumber", "Note {number}", { number: numbers[i]! })}</th>
          <td>${instruction}</td><td class="tabular">${chartClock(target)}</td>
          ${action.deliveryTimesMs ? html`<td class="tabular">${chartClock(action.deliveryTimesMs[i]!)}</td>` : nothing}</tr>`;
      })}</tbody></table>
    </div>
  </li>`;
}
function timingDetails(host: TeamBuilder, hit: EngineHit, order: number, timeline: Timeline | undefined, variant = "order") {
  const { timing, guide, windowProfile, windows } = timeline ?? {};
  const coverage = windowProfile ?? undefined;
  const skillStarts = windows?.map(({ startMs }) => startMs) ?? [];
  const actions = guide?.actions ?? guideActions(timing);
  const unavailable = timing?.guideAvailable === false || timing === null || guide === null;
  if (!actions.length && !coverage && !skillStarts.length) return html`<div class="row row--between row--wrap"><strong>${host.t("timingGuide", "Timing guide")}</strong>
    <span>${unavailable ? host.t("timingPlanUnavailable", "Early-input plan unavailable")
      : timing ? !timing.planIsOptimal && timing.optimal > timing.score ? host.t("timingPlanNoGain", "No gain with this plan") : host.t("timingOrderNoGain", "No extra gain in this order")
      : guide ? host.t("timingPlanNoGain", "No gain with this plan") : nothing}</span></div>`;
  const notes = new Map<number, { timeMs: number; kind: "combo" | "skill" | "both"; instruction: string }>();
  for (const action of actions) action.noteIndices.forEach((note, index) => {
    const kind = action.kind === "skill" ? "skill" : "combo";
    const previous = notes.get(note);
    const timeMs = action.noteTimesMs[index]!;
    notes.set(note, { timeMs, kind: previous && previous.kind !== kind ? "both" : kind,
      instruction: timingInputLabel(host, action.inputTimesMs[index]!, timeMs, action.inputKinds?.[index], (action.kind === "combo-opening" || action.kind === "combo-chord") && index === 0) });
  });
  const sorted = [...notes].sort((a, b) => a[1].timeMs - b[1].timeMs || a[0] - b[0]);
  const labels = new Map(sorted.map(([note], index) => [note, index + 1]));
  const kinds = new Map(sorted.map(([, note], index) => [index + 1, note.kind]));
  const annotations = new Map(sorted.map(([, note], index) => [index + 1, note.instruction]));
  const window: TimingWindow = { event: 0, startMs: 0, endMs: 0, notes: sorted.map(([, note]) => note.timeMs), unit: 1,
    steps: sorted.map(([note, mark], index) => ({ step: index + 1, timeMs: mark.timeMs, notes: 1, noteIndices: [note], gain: 0 })) };
  const chartId = `tb-guide-chart-${timelineKey(host, hit).replace(/[^a-z0-9]/giu, "-")}-${order}-${variant}`;
  const catalog = host.catalog!, song = hit.song!;
  const difficulty = dataRows(catalog.data.songs[String(song.songId)]!.difficulty).find(row => Number(row.difficulty) === song.difficulty)!;
  const present = new Set(kinds.values());
  return html`<section class="tb-timing stack stack--flex stack--tight" aria-label=${host.t("timingGuide", "Timing guide")}>
    <div class="row row--between row--wrap"><strong class="tb-subtitle">${host.t("timingGuide", "Timing guide")}</strong>
      <span class="tb-timing__advance">${guide?.frameRate ?? resultSettings(host, hit).frameRate ?? 60} FPS</span></div>
    ${coverage ? html`<div class="stack">${justWindowResults(host, coverage.window)}<div class="cluster"><span class="chip">${guide?.actions.some(action => !action.included) ? host.t("justCoverage.plan", "Combined timing plan") : host.t("justCoverage.selected", "Selected skill order")}</span>${coverage.sampled ? html`<span class="chip">${host.t("justCoverage.sampleCurve", "Sample 1 curve")}</span>` : nothing}</div></div>` : nothing}
    <div class="cluster">${coverage ? html`<span class="chip">${host.t("justCoverage.title", "JUST HIT Zone")}</span>` : nothing}${["combo", "skill", "both"].filter(kind => present.has(kind as "combo" | "skill" | "both")).map(kind => html`
      <span class="tb-timing__advance" data-kind=${kind}>${kind === "combo" ? host.t("timingLegendCombo", "COMBO inputs")
        : kind === "skill" ? host.t("timingLegendSkill", "Skill inputs") : host.t("timingLegendBoth", "COMBO and skill inputs")}</span>`)}</div>
    <timing-chart-preview id=${chartId} .source=${{ identity: catalog.songIdentity(song.songId), file: difficulty.file as string }}
      .window=${window} .kinds=${kinds} .annotations=${annotations} .coverage=${coverage} .skillStarts=${skillStarts} .numberNotes=${true} .whole=${true} .active=${true} .locale=${host.locale}
      .label=${host.t("timingFullChart", "Annotated full chart")} .errorLabel=${host.t("timingChartFailed", "Chart could not be loaded")}></timing-chart-preview>
    ${actions.length ? html`
      <div class="row row--between row--wrap"><strong class="tb-subtitle">${host.t("timingChartOrder", "In chart order")}</strong>
        <span>${host.t("timingMarkedNotes", "{count} marked notes", { count: notes.size })}</span></div>
      <ol class="tb-timing__windows" role="list">${actions.map(action => guideAction(host, hit, order, action, labels, chartId))}</ol>` : nothing}
  </section>`;
}

function hasCumulativeSkill(host: TeamBuilder, hit: EngineHit) {
  const input = resultInputs(host, hit), master = host.master;
  return !!master && (input?.goal.kind === "score" || input?.goal.kind === "event") && hit.snaps.some(key => {
    const snap = input.snaps.find(row => row.key === key);
    return snap && master.snaps.get(snap.cardId)?.supportSkillIds.some(id => master.supportSkills.get(id)?.some(row => row.type === 2001));
  });
}

const comparingTiming = new WeakSet<EngineHit>();
export function manualTimingTools(host: TeamBuilder, hit: EngineHit) {
  if (!hit.song || !hasCumulativeSkill(host, hit)) return undefined;
  return {
    open(order?: number) {
      if (order !== undefined) setResultOrder(host, hit, order);
      comparingTiming.add(hit);
      host.requestUpdate();
    },
    view() {
      if (!comparingTiming.has(hit)) return nothing;
      const order = resultOrderIndex(host, hit);
      const replay = orderTimeline(host, hit, order, true);
      if (typeof replay !== "object") return html`<span role="status">${replay === "loading"
        ? host.common("common.states.loading", "Loading") : host.t("timingFailed", "Timing could not be calculated")}</span>`;
      const timing = replay.timing;
      const firing = [...replay.windows].sort((a, b) => a.startMs - b.startMs || a.event - b.event).map(row => row.event);
      return html`<section class="stack" aria-label=${host.t("timingGuide", "Timing guide")}>
        <strong>${host.t("skillOrder", "Skill order")}</strong>
        ${orderFaces(host, hit, order, firing)}
        ${timing?.guideAvailable ? html`<dl class="spec-list spec-list--split spec-list--numeric">
          <div><dt>${host.t("opponent.replay", "Replayed timing plan")}</dt><dd>${format(host, timing.best)}</dd></div>
          ${actualTimingGap(host, hit, timing)}
          <div><dt>${host.t("timingFrameOrigin", "Plan frame origin")}</dt><dd>${format(host, timing.frameOriginMs ?? 0, 2)} ms</dd></div>
        </dl>
        ${timingDetails(host, hit, order, replay, "comparison")}`
          : host.t("timingPlanUnavailable", "Early-input plan unavailable")}
      </section>`;
    },
  };
}

function skillOrderView(host: TeamBuilder, hit: EngineHit): TemplateResult {
  const score = hit.score;
  if (!hit.song || !score?.orders?.length) return html``;
  const key = timelineKey(host, hit);
  const { swapPick, firingOrder, shownTimeline } = detailState(host, hit);
  const ranked = score.orders
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value || a.index - b.index);
  const best = ranked[0]!;
  const current = resultOrderIndex(host, hit);
  const requested = orderTimeline(host, hit, current);
  if (typeof requested === "object") shownTimeline.set(key, requested);
  const timeline = typeof requested === "object" ? requested : (shownTimeline.get(key) ?? requested);
  if (typeof timeline === "object" && !firingOrder.has(key))
    firingOrder.set(
      key,
      [...timeline.windows].sort((a, b) => a.startMs - b.startMs || a.event - b.event).map((window) => window.event),
    );
  const firing = firingOrder.get(key) ?? [0, 1, 2, 3, 4];
  const value = score.orders[current]!;
  const inputs = resultInputs(host, hit);
  const gekisoTiming = inputs?.goal.kind === "gekiso" || (inputs?.goal.kind === "event" && !!inputs.goal.gekiso);
  const reserveTiming = gekisoTiming || hasCumulativeSkill(host, hit);
  const timingKey = `${key}|timing`;
  const timingOpen = host.expanded.has(timingKey);
  const timingResult = reserveTiming && timingOpen ? orderTimeline(host, hit, current, true) : undefined;
  const timing = typeof timingResult === "object" ? timingResult.timing : undefined;
  const guide = typeof timingResult === "object" ? timingResult.guide : undefined;
  const rank = score.orders.filter((other) => other > value).length + 1;
  const gap = (other: number) => (other === best.value ? "±0" : `−${format(host, best.value - other)}`);
  const choose = (index: number) => {
    setResultOrder(host, hit, index);
    swapPick.delete(key);
    host.requestUpdate();
  };
  const picked = swapPick.get(key);
  const pick = (position: number) => {
    if (picked === undefined) swapPick.set(key, position);
    else if (picked === position) swapPick.delete(key);
    else {
      const order = [...ORDERS[current]!];
      const a = firing[picked]!,
        b = firing[position]!;
      [order[a], order[b]] = [order[b]!, order[a]!];
      choose(ORDER_INDEX.get(order.join(","))!);
      return;
    }
    host.requestUpdate();
  };
  const first = firing[0]!;
  const byFirst = [0, 1, 2, 3, 4]
    .filter((slot) => slot < hit.members.length)
    .map((slot) => ranked.find((entry) => ORDERS[entry.index]![first] === slot)!)
    .sort((a, b) => b.value - a.value);
  const topOpen = host.expanded.has(`${key}|orders`);
  const rankOf = (other: number) => score.orders.filter((entry) => entry > other).length + 1;
  return html`
    <section class="tb-order stack stack--flex">
      <div class="row row--wrap row--between">
        <strong class="tb-subtitle">${host.t("skillOrder", "Skill order")}</strong>
        <div class="cluster">
          <button
            class="button button--text button--small"
            type="button"
            ?disabled=${current === best.index}
            @click=${() => choose(best.index)}
          >
            ${host.t("bestOrder", "Best order")}
          </button>
          <button
            class="button button--text button--small"
            type="button"
            ?disabled=${current === ranked.at(-1)!.index}
            @click=${() => choose(ranked.at(-1)!.index)}
          >
            ${host.t("worstOrder", "Worst order")}
          </button>
        </div>
      </div>
      <ol class="tb-order-editor" role="list" aria-label=${host.t("skillOrder", "Skill order")}>
        ${firing.map((event, position) => {
          const member = memberFace(host, hit, ORDERS[current]![event]!);
          return html`
            <li>
              <button
                type="button"
                class="tb-order-slot"
                aria-pressed=${String(picked === position)}
                ?data-swap=${picked !== undefined && picked !== position}
                aria-label=${`${position + 1}${separator()}${member.name}`}
                title=${member.name}
                style=${`--member-color:${member.color}`}
                @click=${() => pick(position)}
              >
                <span class="tb-order-slot__index">${position + 1}</span>
                <img class="tb-order-card" src=${member.card} alt="" width="48" height="48" decoding="async" />
                <span class="tb-order-slot__swap">${icon("swap_horiz", 18)}</span>
              </button>
            </li>
          `;
        })}
      </ol>
      <dl class="spec-list spec-list--split spec-list--numeric">
        <div>
          <dt>${host.t("score", "Score")}</dt>
          <dd>${format(host, value)}</dd>
        </div>
        <div>
          <dt>${host.t("orderRank", "Rank")}</dt>
          <dd>${rank} / ${score.orders.length}</dd>
        </div>
        <div>
          <dt>${host.t("orderGap", "From best")}</dt>
          <dd>${gap(value)}</dd>
        </div>
      </dl>
      ${reserveTiming ? accordion({
        id: `tb-timing-analysis-${key.replace(/[^a-z0-9]/giu, "-")}`,
        label: host.t("timingAnalysis", "Judgement timing"),
        expanded: timingOpen,
        metadata: timingResult === "loading" ? host.common("common.states.loading", "Loading")
          : timingResult === "error" ? host.t("timingFailed", "Timing could not be calculated") : nothing,
        onExpandedChange: (open) => {
          if (open) host.expanded.add(timingKey);
          else host.expanded.delete(timingKey);
          host.requestUpdate();
        },
        content: html`<div class="stack stack--flex">
          <dl class="spec-list spec-list--split spec-list--numeric">
            ${gekisoTiming ? guide?.score != null && guide.best != null ? html`
              <div><dt>${host.t("nominalTimingScore", "Nominal-timing score")}</dt><dd>${format(host, guide.score)}</dd></div>
              <div><dt>${host.t("timingCombinedScore", "Combined plan score")}</dt><dd>${format(host, guide.best)}
                <span class="tb-delta" data-sign="up">+${format(host, guide.best - guide.score)}</span></dd></div>` : nothing
              : timingRow(host, timing, true, value, Math.ceil(1000 / (resultSettings(host, hit).frameRate ?? 60)))}
          </dl>
          ${timingDetails(host, hit, current, typeof timingResult === "object" ? timingResult : undefined)}
        </div>`,
      }) : nothing}
      <div class="tb-order__timeline" aria-busy=${String(typeof requested !== "object")}>
        ${
          typeof timeline === "object"
            ? skillTimeline({
                label: host.t("timeline", "Skill timeline"),
                durationMs: timeline.durationMs,
                density: timeline.density,
                fever: timeline.fever,
                feverLabel: (index) => `${host.t("gekiso", "GEKISO")} ${index + 1}`,
                windows: timeline.windows.map((window) => {
                  const member = memberFace(host, hit, hit.members.indexOf(window.member));
                  const boost = (percent: number) => `${percent >= 0 ? "+" : ""}${format(host, percent, 0)}%`;
                  const branches = window.lifeBranches?.map(({ minLife, maxLifeExclusive, percent, perfectPercent }) => {
                    const condition = minLife === null ? `LIFE < ${format(host, maxLifeExclusive!)}`
                      : maxLifeExclusive === null ? `LIFE ≥ ${format(host, minLife)}`
                      : `${format(host, minLife)} ≤ LIFE < ${format(host, maxLifeExclusive)}`;
                    return `${condition} ${boost(percent + perfectPercent)}`;
                  });
                  const extension = window.extensionMs ? `+${(window.extensionMs / 1000).toFixed(1)}s` : "";
                  const value = branches
                    ? html`${branches.map((label, index) => html`${index ? html`<br>` : nothing}${label}`)}${extension ? html`<br>${extension}` : nothing}`
                    : `${boost(window.percent + window.perfectPercent)}${extension ? `${separator()}${extension}` : ""}`;
                  return {
                    startMs: window.startMs,
                    endMs: window.endMs,
                    color: member.color,
                    image: member.card,
                    label: member.name,
                    value,
                  };
                }),
              })
            : timeline === "error"
              ? html`
                  <p class="inline-message">${host.t("timelineFailed", "The timeline could not be drawn.")}</p>
                `
              : html`
                  <div
                    class="skill-timeline__plot"
                    aria-label=${host.t("loadingTimeline", "Loading skill timeline")}
                  ></div>
                `
        }
      </div>
      <div class="stack stack--flex stack--tight">
        <strong class="tb-subtitle">${host.t("firstSkill", "Best order by first skill")}</strong>
        ${collectionList(
          byFirst.map((entry) => {
            const member = memberFace(host, hit, ORDERS[entry.index]![first]!);
            return {
              id: String(entry.index),
              title: member.name,
              subtitle: html`
                <span class="tb-order-line">
                  <span class="tabular" title=${format(host, entry.value)}>${gap(entry.value)}</span>
                  ${orderFaces(host, hit, entry.index, firing)}
                </span>
              `,
              media: html`
                <img class="tb-order-card" src=${member.card} alt="" width="42" height="42" loading="lazy" decoding="async" />
              `,
              onOpen: () => choose(entry.index),
            };
          }),
        )}
      </div>
      ${accordion({
        id: `tb-orders-${key.replace(/[^a-z0-9]/giu, "-")}`,
        label: host.t("topOrders", "Top orders"),
        metadata: "10",
        expanded: topOpen,
        onExpandedChange: (open) => {
          if (open) host.expanded.add(`${key}|orders`);
          else host.expanded.delete(`${key}|orders`);
          host.requestUpdate();
        },
        content: cache(topOpen ? collectionList(
          ranked.slice(0, 10).map((entry) => ({
            id: String(entry.index),
            title: orderFaces(host, hit, entry.index, firing),
            subtitle: html`
              <span class="tabular">${format(host, entry.value)}${separator()}${gap(entry.value)}</span>
            `,
            media: html`
              <span class="tb-order-rank tabular">${rankOf(entry.value)}</span>
            `,
            onOpen: () => choose(entry.index),
          })),
        ) : nothing),
      })}
    </section>
  `;
}

/**
 * One team over several charts: how each chart's thresholds sit against the
 * team's scores, easiest first, so the chart that reaches the target rank most
 * reliably is the obvious pick.
 */
function songRanks(host: TeamBuilder, hit: EngineHit) {
  const parts = hit.aggregate?.songs.filter((part) => part.song && part.score) ?? [];
  const master = host.master;
  if (parts.length < 2 || !master) return nothing;
  const target = host.analysis.targetRank;
  const room = resultRoom(host, hit);
  const rows = parts.map((part) => {
    const score = part.score!;
    const thresholds = (master.scoreRanks.get(master.songs.get(part.song!.songId)?.rankGroup ?? 0) ?? [])
      .filter((row) => !room || row.battleRequired !== 0)
      .map((row) => ({ rank: row.rank, required: personalRankTarget(row, room) }));
    const reached = (value: number) => Math.max(0, ...thresholds.filter((row) => row.required <= value).map((row) => row.rank));
    const line = thresholds.find((row) => row.rank === target)?.required ?? null;
    const counts = Object.entries(score.ranks);
    const total = counts.reduce((sum, [, count]) => sum + count, 0);
    const chance = total ? counts.reduce((sum, [rank, count]) => sum + (Number(rank) >= target ? count : 0), 0) / total : null;
    return { part, score, safe: reached(score.min), typical: reached(score.mean), chance, margin: line ? (score.min - line) / line : null };
  }).sort((a, b) => (b.margin ?? -Infinity) - (a.margin ?? -Infinity));
  const rankName = scoreRankName(target) || String(target);
  const safe = rows.filter((row) => row.safe >= target).length;
  const percent = (value: number | null, signed = false) =>
    value === null ? "—" : `${signed && value > 0 ? "+" : ""}${format(host, value * 100, 1)}%`;
  return html`<div class="stack">
    <h4 class="detail-section-title">${host.t("bestSong.title", "Ranks by chart")}</h4>
    <span class="tb-results__meta">${host.t("bestSong.safe", "{rank} on every order: {count} of {total} charts", { rank: rankName, count: safe, total: rows.length })}</span>
    ${collectionTable(host.t("bestSong.title", "Ranks by chart"), [
      host.t("bestSong.chart", "Chart"),
      host.t("mean", "mean"),
      host.t("bestSong.safeRank", "Safe rank"),
      host.t("bestSong.chance", "{rank} per play", { rank: rankName }),
      host.t("bestSong.margin", "Worst vs {rank}", { rank: rankName }),
    ], rows.map((row) => [
      html`<span lang=${host.catalog!.songTitleLanguage(row.part.song!.songId)}>${host.catalog!.songTitle(row.part.song!.songId)}</span> ${host.catalog!.difficultyLabel(row.part.song!.songId, row.part.song!.difficulty)}`,
      format(host, row.score.mean),
      scoreRankName(row.safe) || "—",
      percent(row.chance),
      percent(row.margin, true),
    ]), { numeric: true })}
  </div>`;
}

/** With assumed upgrades on, what this team asks of the recorded Box, card by card. */
function upgradesNeeded(host: TeamBuilder, hit: EngineHit) {
  if (host.challenge.total.resultSource(hit) && host.challenge.total.stale) return nothing;
  const settings = resultSettings(host, hit);
  if (!settings.assumeGrowth || settings.scope !== "box" || !host.view || !host.catalog || manualResultSource(hit)) return nothing;
  const recorded = engineInputs(host.view, true);
  const members = new Set(hit.members.map(cardIdOf));
  const snaps = new Set(hit.snaps.flatMap((key) => (key ? [cardIdOf(key)] : [])));
  const team = {
    members: recorded.members.filter((row) => members.has(row.cardId)),
    snaps: recorded.snaps.filter((row) => snaps.has(row.cardId)),
  };
  const needed = neededUpgrades(team, host.assumedInputs(team, settings));
  const label = host.t("assume.needed", "Upgrades needed");
  if (!needed.length) return specList([{ label, value: host.t("assume.none", "None") }]);
  const termFallbacks = {
    level: "Level",
    awakening: "Awaken",
    limitBreak: "Limit Break",
    liveSkill: "LIVE Skill",
    gekisouSkill: "GEKISO Skill",
  } as const;
  const cards = [...new Set(needed.map((row) => `${row.kind}:${row.cardId}`))];
  return html`<div class="stack">
    <h4 class="detail-section-title">${label}</h4>
    ${specList(cards.map((key) => {
      const [kind, id] = key.split(":") as ["members" | "snaps", string];
      return {
        label: host.catalog!.cardName(kind, Number(id)),
        value: needed.filter((row) => row.kind === kind && row.cardId === Number(id))
          .map((row) => {
            const term = neededUpgradeTerm(row.kind, row.field);
            return `${host.t(`editorPreview.terms.${term}`, termFallbacks[term])} ${row.from} → ${row.to}`;
          }).join(separator()),
      };
    }))}
  </div>`;
}

export function renderResultDetails(host: TeamBuilder, hit: EngineHit, showSectionReference?: boolean): TemplateResult {
  const reference = hit.sectionPerformance?.reference;
  return html`
    <div class="tb-hit__detail stack stack--flex">
      ${host.results && !usesPtResults(host) && !manualResultSource(hit) && !host.challenge.total.resultSource(hit)
        ? html`<span class="tb-results__meta">
            ${host.results.results.some((result) => result.stats.exact > 0)
              ? host.t("resultMeta", "{ms} ms / {exact} teams simulated exactly", { ms: format(host, host.results.elapsedMs), exact: host.results.results.reduce((total, result) => total + result.stats.exact, 0) })
              : host.t("resultElapsed", "{ms} ms", { ms: format(host, host.results.elapsedMs) })}
          </span>` : nothing}
      <div class="cluster">${chips(host, hit)}</div>
      ${hit.sectionPerformance ? sectionResults(host, hit, reference && showSectionReference !== false ? html`
        ${formation(host, reference, false)}
        ${showSectionReference ? html`<div class="tb-hit__actions">${saveResultButton(host, reference, host.stale)}</div>` : nothing}
      ` : undefined) : nothing}
      ${eventBonusDetails(host, hit)}
      ${hit.justWindow ? specList([{ label: host.t("justWindowActual", "JUST tap window"), value: justWindowValue(host, hit.justWindow) }]) : nothing}
      ${hit.justWindow?.coverage ? justWindowResults(host, hit.justWindow) : nothing}
      ${hit.event && hit.score && hit.song ? (() => {
        const rank = host.analysis.targetRank, room = resultRoom(host,hit), rows = host.master?.scoreRanks.get(host.master.songs.get(hit.song!.songId)?.rankGroup ?? 0) ?? [];
        const target = rows.find(row => row.rank === rank), risk = rankRisk(hit,rank);
        const threshold = target ? personalRankTarget(target,room) : null;
        const next = rows.filter(row => personalRankTarget(row,room) > hit.score!.min).sort((a,b) => a.rank-b.rank)[0];
        return specList([{ label: `${scoreRankName(rank)}${separator()}${host.t("analysis.margin", "Score margin")}`, value: threshold === null ? "—" : format(host,hit.score!.min-threshold) },
          { label: host.t("analysis.dropRisk", "Orders below target"), value: risk === null ? "—" : `${format(host,risk*100,1)}%` },
          { label: host.t("analysis.nextRank", "Next grade gap"), value: next ? format(host,personalRankTarget(next,room)-hit.score!.min) : "—" }]);
      })() : nothing}
      ${distribution(host, hit, hit.song)} ${powerNeeded(host, hit, hit.song)} ${songRanks(host, hit)} ${upgradesNeeded(host, hit)} ${skillOrderView(host, hit)}
    </div>
  `;
}

export function resultImageDecorator(host: TeamBuilder, hit: EngineHit, assetsBase = location.href) {
  const input = resultInputs(host, hit);
  const selectedSong = hit.song ?? (input?.goal.kind === "power" ? input.goal.song : input && "songs" in input.goal && input.goal.songs.length === 1 ? input.goal.songs[0]! : null);
  const song = selectedSong ? resultSong(host, selectedSong, resultSettings(host, hit).arena ?? input?.songRules ?? null, resultSettings(host, hit)) : nothing;
  const metrics = chips(host, hit);
  const catalog = host.catalog!;
  const identities = { ...catalog.data.crossServer?.identities, [catalog.data.identity.server]: catalog.data.identity };
  return (card: HTMLElement) => {
    const summary = card.querySelector<HTMLElement>(".tb-hit__chips");
    if (summary) { summary.replaceChildren(); render(metrics, summary); }
    if (selectedSong && !card.querySelector(".tb-result-song")) {
      const header = document.createElement("div"); render(song, header); card.prepend(...Array.from(header.childNodes));
    }
    for (const image of card.querySelectorAll<HTMLImageElement>("img")) {
      const source = image.dataset.src || image.getAttribute("src");
      if (!source || source.startsWith("data:")) continue;
      const url = new URL(source, assetsBase);
      const server = /^\/(?:assets|runtime)\/([^/]+)\//u.exec(url.pathname)?.[1];
      if (server && identities[server]) url.searchParams.set("release", identities[server]!.releaseId);
      if (image.dataset.src) image.dataset.src = url.href;
      else image.src = url.href;
    }
  };
}

async function exportImage(host: TeamBuilder, key: string, hit: EngineHit) {
  const element = [...host.querySelectorAll<HTMLElement>(".tb-hit")].find((card) => card.dataset.resultKey === key);
  if (!element) return;
  try {
    const { renderTeamResultImage } = await import("../shared/team-result-image");
    if (!element.isConnected) return;
    const blob = await renderTeamResultImage(element, { decorate: resultImageDecorator(host, hit) });
    await downloadBlob(blob, "team.png");
  } catch {
    host.error = host.common("common.states.captureFailed", "The image could not be captured. Try again.");
    host.requestUpdate();
  }
}

function copyText(host: TeamBuilder, hit: EngineHit) {
  const catalog = host.catalog!;
  const main = primary(host, hit);
  const lines = [
    hit.song
      ? `${catalog.songTitle(hit.song.songId)} ${catalog.difficultyLabel(hit.song.songId, hit.song.difficulty)}`
      : "",
    `${main.label}: ${main.value}${separator()}${host.t("power", "Power")}: ${format(host, hit.power)}`,
    ...conditionLines(host, hit),
    ...hit.members.map((key, index) => {
      const snap = hit.snaps[index];
      return `${index === 0 ? `[${host.t("leader", "Leader")}] ` : ""}${catalog.cardName("members", cardIdOf(key))} (${catalog.characterName(catalog.member(cardIdOf(key))?.characterId ?? 0)}) + ${snap ? catalog.cardName("snaps", cardIdOf(snap)) : "—"}`;
    }),
  ].filter(Boolean);
  void navigator.clipboard?.writeText(lines.join("\n")).then(() => {
    host.notice = host.t("copied", "Copied");
    host.requestUpdate();
  });
}

export function saveTeam(
  host: TeamBuilder,
  members: number[],
  snaps: (number | null)[],
  song: SongRef | null,
  name?: string,
) {
  const id = (crypto.randomUUID?.() ?? `${Date.now()}`).replace(/[^a-z0-9-]/gu, "").slice(0, 36);
  const catalog = host.catalog!;
  const label =
    name ??
    `${catalog.characterName(catalog.member(members[0]!)?.characterId ?? 0)}${separator()}${song ? catalog.songTitle(song.songId) : host.t("noSong", "No song")}`;
  const saved = host.write([
    {
      key: `team.${id}`,
      value: { name: label.slice(0, 80), members, snaps, leader: members[0] ?? null, song, createdAt: Date.now() },
    },
  ]);
  if (!saved) return;
  host.notice = host.t("savedTeam", "Saved to Teams");
  host.requestUpdate();
}

export function saveFormation(host: TeamBuilder, team: Formation, song: SongRef | null, name?: string) {
  const order = [team.leader, ...team.members.map((_, i) => i).filter(i => i !== team.leader)];
  saveTeam(host, order.map(i => team.members[i]!), order.map(i => team.snaps[i] ?? null), song, name);
}

export function saveFormationCopyButton(host: TeamBuilder, onSave: () => void, disabled = false) {
  return html`<button class="button button--tonal" type="button" data-tb-save-team ?disabled=${disabled}
    @click=${onSave}>
    ${icon("bookmark_add", 18)}${host.t("liveFormation.saveAs", "Save as a new team")}
  </button>`;
}

function saveResultButton(host: TeamBuilder, hit: EngineHit, stale: boolean) {
  return html`<button class="button button--tonal" type="button" data-tb-save-team ?disabled=${stale}
    @click=${() => saveResultTeam(host, hit)}>${host.t("saveTeam", "Save team")}</button>`;
}

export function saveResultTeam(host: TeamBuilder, hit: EngineHit) {
  saveTeam(host, hit.members.map(cardIdOf), hit.snaps.map(snap => snap ? cardIdOf(snap) : null), hit.song);
}

/** Song analysis for this team: its power and each member's score and Perfect score skills with their snap extension. */
function songMetaHref(host: TeamBuilder, hit: EngineHit): string | null {
  const inputs = resultInputs(host, hit);
  const master = host.master;
  if (!inputs || !master || hit.members.length !== 5) return null;
  const box = resolveBox(
    master,
    inputs.members.filter((row) => hit.members.includes(row.key)),
    inputs.snaps.filter((row) => hit.snaps.includes(row.key)),
    inputs.unknownPolicy,
  );
  const members = hit.members.map((key) => box.members.find((item) => item.key === key));
  const snaps = hit.snaps.map((key) => (key ? (box.snaps.find((item) => item.key === key) ?? null) : null));
  const slots = members.map((member, slot) => {
    if (!member) return "0:0:0";
    const skill = resolveSlotSkill(master, member, snaps[slot] ?? null);
    return `${effectPercent(skill, 2000)}:${effectPercent(skill, 2004)}:${skill.extensionMs}`;
  });
  const query = new URLSearchParams({ deckPower: String(hit.power), deckSlots: slots.join(",") });
  const settings = resultSettings(host, hit);
  if (settings.arena || inputs.songRules) return null;
  if (settings.manualEventEnabled && settings.goal === "event") return null;
  const event = settings.eventId !== null ? master.events.get(settings.eventId) : undefined;
  if (hit.event && (settings.goal === "event" || settings.goal === "plan") && settings.route !== "challenge" && event) {
    const bonus = (type: number) =>
      Math.floor(
        (members.reduce((sum, member) => sum + (member ? memberEventPercent(event.effects, member, type) : 0), 0) +
          snaps.reduce((sum, snap) => sum + (snap ? snapEventPercent(event.effects, snap, type) : 0), 0)) /
          100,
      );
    // An event live earns both bonuses; `hit.event.bonusPercent` only carries the ranked measure's one.
    query.set("deckPointBonus", String(bonus(0)));
    query.set("deckItemBonus", String(bonus(1)));
    query.set("deckEvent", String(settings.eventId));
    query.set("deckBoosts", String(settings.boosts));
  }
  return (
    resourceCollectionHref(
      `catalog/song-meta?${query}`,
      (hit.song ? host.catalog!.songIdentity(hit.song.songId).server : host.server) as ReleaseServer,
      host.locale as Locale,
    ) ?? null
  );
}

export function resultCard(options: {
  label: string | TemplateResult; value: string | TemplateResult; rank?: string | TemplateResult;
  key?: string; best?: boolean; ariaLabel?: string; heading?: TemplateResult; song?: TemplateResult;
  chips?: TemplateResult[]; formation?: TemplateResult; content?: TemplateResult;
  songs?: TemplateResult; actions?: TemplateResult; details?: TemplateResult;
}): TemplateResult {
  return html`<article data-result-key=${options.key ?? nothing}
    class=${`card card--outlined tb-hit${options.best ? " is-best" : ""}`} aria-label=${options.ariaLabel ?? nothing}>
    ${options.heading ?? nothing}
    ${options.song ?? nothing}
    <header class="tb-hit__header">
      <div class="tb-hit__main">
        <span class="tb-hit__label">
          ${options.rank !== undefined ? html`<span class="tb-hit__rank">${options.rank}</span>` : nothing}
          ${options.label}
        </span>
        <strong class="tb-hit__value tabular">${options.value}</strong>
      </div>
    </header>
    ${options.chips?.length ? html`<div class="cluster tb-hit__chips">${options.chips}</div>` : nothing}
    ${options.content ?? nothing}
    ${options.formation ?? nothing}
    ${options.songs ?? nothing}
    ${options.actions ? html`<div class="tb-hit__actions">${options.actions}</div>` : nothing}
    ${options.details ?? nothing}
  </article>`;
}

type ArenaSongSortKey = "mean" | "upper" | "grade" | "level";
type ArenaSongSort = { sort: "original"; order: "asc" } | { sort: ArenaSongSortKey; order: "asc" | "desc" };
const arenaSongSorts = new WeakMap<TeamBuilder, ArenaSongSort>();

function renderArenaSongSort(host: TeamBuilder, state: ArenaSongSort) {
  const options: { value: ArenaSongSort["sort"]; label: string }[] = [
    { value: "original", label: host.t("arena.scoreSortDefault", "Default order") },
    { value: "mean", label: host.t("expectedScore", "Average score") },
    { value: "upper", label: host.t("arena.scoreSortUpper", "Upper score bound") },
    { value: "grade", label: host.common("catalog.fields.scoreRanks", "Score Ranks") },
    { value: "level", label: host.t("difficulty", "Difficulty") },
  ];
  const update = (sort: ArenaSongSort) => {
    arenaSongSorts.set(host, sort);
    host.requestUpdate();
  };
  return sortControl({
    ...state, options,
    label: host.common("common.actions.sort", "Sort"),
    ascendingLabel: host.common("common.layout.ascending", "Ascending"),
    descendingLabel: host.common("common.layout.descending", "Descending"),
    directionDisabled: state.sort === "original",
    changeSort: value => {
      const option = options.find(option => option.value === value);
      if (!option) return;
      const sort = option.value;
      if (sort === "original") update({ sort, order: "asc" });
      else update({ sort, order: sort === "level" ? "asc" : "desc" });
    },
    changeOrder: order => {
      if (state.sort !== "original") update({ sort: state.sort, order });
    },
  });
}

function sortedArenaSongs(host: TeamBuilder, songs: readonly EngineHit[], state: ArenaSongSort) {
  const { sort, order } = state;
  if (sort === "original") return songs;
  const direction = order === "asc" ? 1 : -1;
  return songs.map(part => {
    if (sort === "grade") {
      const { rank, reach } = resultRankReach(host, part);
      return { part, value: reach === null ? undefined : rank, tie: reach ?? 0 };
    }
    let value: number | undefined;
    if (sort === "level") {
      const { song } = part;
      const chart = song && host.catalog!.difficultyRows(song.songId).find(row => Number(row.difficulty) === song.difficulty);
      const level = chart?.displayLevel ?? chart?.playLevel;
      if (typeof level === "number" || (typeof level === "string" && level.trim())) value = Number(level);
    } else {
      value = sort === "mean" ? part.score?.mean : part.score?.max;
    }
    return { part, value: Number.isFinite(value) ? value : undefined, tie: 0 };
  }).sort((left, right) => {
    if (left.value === undefined) return right.value === undefined ? 0 : 1;
    if (right.value === undefined) return -1;
    return direction * ((left.value - right.value) || (left.tie - right.tie));
  }).map(({ part }) => part);
}

function renderAggregateSongs(host: TeamBuilder, songs: readonly EngineHit[], sortable: boolean) {
  const settings = resultSettings(host);
  const state: ArenaSongSort = arenaSongSorts.get(host) ?? { sort: "original", order: "asc" };
  const parts = sortable ? sortedArenaSongs(host, songs, state) : songs;
  return html`<div class="stack">
    ${sortable ? renderArenaSongSort(host, state) : nothing}
    ${parts.map(part => {
      const metric = resultMetric(host, part, settings);
      const showAverage = sortable && metric.id !== "mean" && scoreGoal(settings) === "mean" && part.score;
      return html`
        <div class="surface stack">
          ${part.song ? resultSong(host, part.song) : nothing}
          <div class="row row--between row--wrap">
            <span class="supporting-text">${metric.label}</span>
            <strong class="tabular">${format(host, metric.value, metric.digits)}</strong>
          </div>
          <div class="cluster">
            ${chips(host, part, true)}
            ${showAverage ? html`<span class="tb-chip">
              <span class="tb-chip__label">${host.t("expectedScore", "Average score")}</span>
              <strong class="tabular">${format(host, showAverage.mean)}</strong>
            </span>` : nothing}
          </div>
        </div>`;
    })}
  </div>`;
}

export function renderHit(
  host: TeamBuilder,
  hit: EngineHit,
  index: number,
  options: {
    rank?: TemplateResult; subtitle?: string; stale?: boolean; content?: TemplateResult; saveInFooter?: boolean;
    farming?: boolean; action?: TemplateResult | typeof nothing; unranked?: boolean;
    showSectionReference?: boolean;
  } = {},
): TemplateResult {
  const key = resultCardKey(host, hit);
  const expanded = host.expanded.has(key);
  const songsKey = `${key}|songs`;
  const songsExpanded = host.expanded.has(songsKey);
  const reference = host.comparison.idFor(host, hit);
  const compared = !!reference && host.comparison.items.some((item) => item.id === reference);
  const stale = options.stale ?? host.stale;
  const analysisHref = songMetaHref(host, hit);
  const goal = resultRequest(host, hit)?.goal;
  const exactPt = hit.event?.perPlayMin;
  const paceHref = !stale && goal?.kind === "event" && goal.measure === "points" && !goal.eventEffects
    && !goal.weights && isPublicReleaseServer(host.server) && !hit.gekiso?.sampled
    && exactPt !== undefined && exactPt === hit.event?.perPlayMax && Number.isSafeInteger(exactPt) && exactPt > 0
    && goal.eventId > 0
    ? resourceCollectionHref(`/catalog/events/tracker?${new URLSearchParams({
        board: "pace", event: String(goal.eventId), perPlay: String(exactPt),
        region: defaultGameRecordsRegion(host.server, host.locale),
      })}`, host.server, host.locale as Locale)
    : undefined;
  const source = resultRequest(host, hit);
  const settings = resultSettings(host, hit);
  const farming = options.farming || farmingTrial(settings) ? farmingResult(host, hit, settings) : null;
  const main = farming ?? primary(host, hit);
  const position = options.unranked ? null : `#${index + 1}`;
  const accessibleLabel = [options.subtitle ?? position, `${main.label} ${main.value}`].filter(Boolean).join(separator());
  const songs = hit.aggregate?.songs.flatMap(part => part.song ? [part.song] : []) ?? (hit.song ? [hit.song] : []);
  const team = { members: hit.members.map(cardIdOf), snaps: hit.snaps.map(key => key ? cardIdOf(key) : null), leader: 0 };
  const fromEvent = host.tab === "pt" && settings.goal === "event" && source?.goal.kind === "event" && !source.goal.eventEffects && settings.route !== "skip" && settings.route !== "trial";
  const fromLive = host.tab === "live" && source?.goal.kind === "gekiso" && settings.scope !== "theoretical";
  const comparisonSongs = fromLive && !host.classicLayout
    ? [...new Map([...songs, ...host.songComparison.settings.songs].map(song => [chartKey(song), song])).values()]
    : null;
  const hasPresentation = !usesPtResults(host) || !!host.pt.job?.presentation;
  const edit = !settings.arena && hit.song && !hit.aggregate && hasPresentation && settings.route !== "skip" ? {
    label: host.t("editCompare", "Edit and compare"), disabled: stale || host.running, run: () => host.compareTeam(hit),
  } : null;
  const mistakes = hit.song && hit.score && settings.route !== "skip" ? {
    label: host.t("analysis.mistakes", "Mistake positions"), disabled: stale || host.running, run: () => host.analysis.openMistakes(hit),
  } : null;
  const pressure = source?.goal.kind === "gekiso" ? {
    label: host.t("analysis.pressure", "Opponent scenarios"), disabled: stale || host.running, run: () => host.analysis.openPressure(hit),
  } : null;
  const selectSong = !settings.arena && settings.scope !== "theoretical" && hasPresentation ? {
    label: fromEvent ? host.t("farm.tuneTeam", "Adjust this team in GEKISO") : host.t("sc.useTeam", "Compare songs with this team"),
    disabled: stale || host.running,
    run: () => host.openSongComparison(fromEvent ? host.pt.fixedTeam ?? team : team, source,
      fromEvent && source.goal.kind === "event" ? {
        farmingEvent: { id: source.goal.eventId, challenge: settings.route === "challenge" },
        songs, mode: "ap", just: settings.ptJust, ranks: [1, 1, 1],
        players: source.goal.rewardRoom?.mode === "battle" ? Math.max(2, source.goal.rewardRoom.players) : 5,
        songRules: settings.route === "challenge" ? undefined : source.songRules,
      } : comparisonSongs ? { songs: comparisonSongs } : undefined),
  } : null;
  const compare = reference ? {
    label: host.t(compared ? "comparisonAdded" : "addComparison", compared ? "Added to comparison" : "Add to comparison"),
    run: () => host.comparison.toggle(host, hit),
  } : null;
  const actions = [
    selectSong, edit, compare, mistakes, pressure,
    fromLive && source.goal.kind === "gekiso" && songs.length ? {
      label: host.t("farm.teamRewards", "Check event rewards with this team"), disabled: stale || host.running,
      run: () => host.pt.openRewards(team, songs, { just: source.goal.kind === "gekiso" ? source.goal.accuracy.just * 100 : null, songRules: source.songRules }),
    } : null,
    source && host.analysis.canShowLuckScore({ hit, input: source }) ? {
      label: host.t("analysis.luckDistribution", "LUCK score distribution"), disabled: stale || host.running, run: () => host.analysis.openLuckScore(hit),
    } : null,
    settings.scope !== "theoretical" && settings.goal !== "plan" && source ? {
      label: host.t("tg.title", "Team growth comparison"), disabled: host.running, run: () => host.teamGrowth.openResult(hit),
    } : null,
  ].filter(action => action !== null);
  const next = fromEvent || fromLive ? selectSong : host.tab === "challenge" ? mistakes : settings.arena ? pressure : edit;
  const onCard = host.classicLayout ? actions : next ? [next] : [];
  return resultCard({
    key, best: index === 0 && !!position,
    ariaLabel: accessibleLabel,
    heading: farming?.title ? html`<h3 class="detail-section-title" data-farming-current>${farming.title}${separator()}${farming.rank}</h3>` : undefined,
    song: hit.song ? resultSong(host, hit.song, settings.arena ?? source?.songRules ?? null, settings) : undefined,
    label: options.subtitle ? `${main.label}${separator()}${options.subtitle}` : main.label,
    rank: position && !(farming?.title && index === 0) ? options.rank ?? position : undefined,
    value: main.value,
    chips: chips(host, hit, true, farming ?? undefined),
    content: html`${farming ? html`<span class="supporting-text" data-farming-context>${farming.context}</span>` : nothing}${options.content ?? nothing}`,
    formation: formation(host, hit),
    songs: hit.aggregate
          ? accordion({
              id: `tb-songs-${key.replace(/[^a-z0-9]/giu, "-")}`,
              label: host.t("arena.scoreDetails", "Scores by song"),
              metadata: String(hit.aggregate.songs.length),
              expanded: songsExpanded,
              onExpandedChange: (open) => {
                if (open) host.expanded.add(songsKey);
                else host.expanded.delete(songsKey);
                host.requestUpdate();
              },
              content: cache(songsExpanded ? renderAggregateSongs(host, hit.aggregate.songs,
                host.tab === "arena" && !!settings.arena && hit.aggregate.songs.length > 1) : nothing),
            })
          : undefined,
    details: hit.aggregate ? undefined : accordion({
        id: `tb-detail-${key.replace(/[^a-z0-9]/giu, "-")}`,
        label: host.t("moreDetail", "Details"),
        expanded,
        onExpandedChange: (open) => {
          if (open) host.expanded.add(key);
          else host.expanded.delete(key);
          host.requestUpdate();
        },
        content: cache(expanded ? renderResultDetails(host, hit, options.showSectionReference) : nothing),
      }),
    actions: html`
        ${options.action ?? nothing}
        ${options.saveInFooter ? nothing : saveResultButton(host, hit, stale)}
        ${paceHref ? html`<a class="button button--text" href=${paceHref}>${host.t("openPacePlanner", "Plan with these points")}</a>` : nothing}
        ${onCard.map(action => html`<button class="button button--text" type="button"
          ?disabled=${"disabled" in action && action.disabled}
          aria-pressed=${action === compare ? String(compared) : nothing}
          @click=${action.run}>${action.label}</button>`)}
        ${actionMenu({
          id: `tb-result-actions-${index}`,
          label: host.compactConditions && !host.classicLayout
            ? html`${icon("more_horiz", 20)}<span class="sr-only">${host.common("common.actions.moreActions", "More")}</span>`
            : host.common("common.actions.moreActions", "More"),
          items: [
            ...actions.filter(action => !onCard.includes(action)),
            ...(host.compactConditions && host.comparison.items.length >= 2 ? [host.comparison.compareAction(host)] : []),
            { label: host.t("copyTeam", "Copy as text"), icon: "content_copy", run: () => copyText(host, hit) },
            { label: host.t("saveImage", "Save image"), icon: "image", run: () => void exportImage(host, key, hit) },
            ...(() => {
              const goal = source?.goal;
              if (!source || stale || !hit.event || !hit.score || !hit.song || hit.aggregate || goal?.kind !== "event" ||
                  goal.eventEffects || goal.gekiso || goal.route === "skip" ||
                  (goal.route === "trial" ? !goal.trialSettlement : goal.measure !== "points" || !!goal.rewardPlan && settings.goal !== "plan")) return [];
              const seed = { eventId: goal.eventId, song: hit.song, team,
                route: goal.route, consumption: goal.consumption,
                ...(goal.route === "trial" ? {
                  evaluation: {
                    members: source.members.filter(member => hit.members.includes(member.key)),
                    snaps: source.snaps.filter(snap => hit.snaps.includes(snap.key)),
                    player: source.player, unknownPolicy: source.unknownPolicy,
                  },
                  settings: { scope: settings.scope, maxAccountBonuses: settings.maxAccountBonuses,
                    unknownPolicy: source.unknownPolicy, manualFullGrowth: settings.manualFullGrowth },
                } : {}),
              };
              return [{ label: host.t("parking.useTeam", "Park with this team"), icon: "emoji_events", run: () => { void import("./parking-view").then(module => module.openParking(host, seed)); } }];
            })(),
            ...(analysisHref
              ? [
                  {
                    label: host.t("songMetaWithTeam", "Song analysis with this team"),
                    icon: "query_stats",
                    href: analysisHref,
                  },
                ]
              : []),
          ],
        })}
    `,
  });
}

function bestResultsBySong(results: SongResult[], criterion: BuildSettings["criterion"]) {
  const best = new Map<number, { result: SongResult; score: number }>();
  for (const result of results) {
    if (!result.song) continue;
    let score = -Infinity;
    for (const hit of result.hits) {
      if (hit.sectionReference) continue;
      const value = hit.score?.[criterion] ?? hit.skipScore;
      if (typeof value === "number" && Number.isFinite(value)) score = Math.max(score, value);
    }
    const previous = best.get(result.song.songId);
    if (!previous || score > previous.score) best.set(result.song.songId, { result, score });
  }
  return best;
}

export function resultSelection(host: TeamBuilder, results: NonNullable<TeamBuilder["results"]>) {
  const settings = resultSettings(host);
  const multi = results.results.length > 1 && settings.goal !== "plan";
  const chartResults = multi ? results.results.filter((result) => result.song) : [];
  const hasMultipleDifficulties = new Set(chartResults.map((result) => result.song!.songId)).size < chartResults.length;
  const best = hasMultipleDifficulties && host.bestDifficultyOnly ? bestResultsBySong(chartResults, settings.criterion) : undefined;
  const visibleCharts = best ? chartResults.filter((result) => best.get(result.song!.songId)?.result === result) : chartResults;
  const selected = chartResults.find((result) => chartKey(result.song!) === host.resultTab);
  const selectedChart = selected && (best?.get(selected.song!.songId)?.result ?? selected);
  const tab = multi ? selectedChart ? chartKey(selectedChart.song!) : "overall" : "all";
  const groups = selectedChart ? [selectedChart] : results.results;
  const provisional = groups.flatMap(({ hits }) => {
    const leader = hits[0];
    return leader?.sectionReference ? [leader] : [];
  });
  const overall = tab === "overall" && results.overall.some(hit => hit.sectionReference)
    ? groups.flatMap(group => group.hits.filter(hit => !hit.sectionReference)).sort(compareHits).slice(0, resultRequest(host)?.k ?? settings.k)
    : results.overall;
  const unfiltered = results.plan
    ? [results.plan.normal, results.plan.challenge, results.plan.trialAlternatives?.trial?.trial]
      .filter((hit): hit is EngineHit => hit != null)
    : tab === "overall" ? overall : (groups[0]?.hits ?? []);
  const candidates = unfiltered.filter(hit => !hit.sectionReference);
  const shown = settings.goal === "event" && settings.route !== "skip" ? host.analysis.filter(candidates) : candidates;
  return {
    multi, hasMultipleDifficulties, visibleCharts, tab, shown, groups, provisional,
    hadCandidates: candidates.length > 0,
  };
}

function sectionReferences(shown: readonly EngineHit[]) {
  const confirmed = new Map<string, EngineHit>();
  const shownKeys = new Set(shown.map(hitKey));
  const details = new Set<string>();
  for (const hit of shown) {
    const reference = hit.sectionPerformance?.reference;
    if (!reference) continue;
    const key = hitKey(reference);
    if (confirmed.has(key)) continue;
    confirmed.set(key, reference);
    if (!shownKeys.has(key)) details.add(hitKey(hit));
  }
  return { confirmed, details, separate: [...confirmed.values()].filter(hit => !shownKeys.has(hitKey(hit))) };
}

function resultCardKey(host: TeamBuilder, hit: EngineHit) {
  const route = resourceResultRoute(host, hit);
  return route ? `${route}|${hitKey(hit)}` : hitKey(hit);
}

function referenceCard(host: TeamBuilder, hit: EngineHit, label: string, stale: boolean) {
  return html`<article class="card card--outlined tb-hit" data-result-key=${hitKey(hit)} aria-label=${label}>
    <h3 class="detail-section-title">${label}</h3>
    ${hit.song ? resultSong(host, hit.song) : nothing}
    ${formation(host, hit, false)}
    <div class="tb-hit__actions">${saveResultButton(host, hit, stale)}</div>
  </article>`;
}

function taskResults(host: TeamBuilder) {
  const results = host.results;
  if (
    !results ||
    ["event", "plan"].includes(host.resultSettings?.goal ?? "score") !== (host.tab === "pt") ||
    (host.tab === "pt" && (host.resultSettings?.goal === "plan") !== (host.settings.rewardMode === "plan"))
  ) {
    return null;
  }
  return results;
}

export function searchMobileAction(host: TeamBuilder) {
  if (!host.compactConditions || host.classicLayout || host.running) return null;
  const prerequisite = mobilePrerequisite(host);
  const results = taskResults(host);
  if (prerequisite || !results) return prerequisite;
  const { shown } = resultSelection(host, results);
  const count = mobileResultCount(host, results, shown);
  const single = host.tab === "challenge" && count === 1 ? shown[0] : undefined;
  return mobileSaveAction(host, count, single ? () => saveResultTeam(host, single) : undefined);
}

function mobileResultCount(host: TeamBuilder, results: EngineResponse, shown: readonly EngineHit[]) {
  return host.compactConditions && !host.classicLayout && !host.running && !host.stale &&
    results.results.length && results.results.every(row => row.proven || row.canonicalComplete)
    ? shown.length + Number(!!results.cpChallenge) : 0;
}

export function renderResults(
  host: TeamBuilder,
  { empty, cpFollowUp, resultAction, hitAction }: {
    empty?: TemplateResult;
    cpFollowUp?: TemplateResult;
    resultAction?: TemplateResult | typeof nothing;
    hitAction?: (hit: EngineHit) => TemplateResult | typeof nothing;
  } = {},
): TemplateResult {
  const results = taskResults(host);
  if (!results) return empty ?? renderChecklist(host);
  const catalog = host.catalog!;
  const stale = host.stale;
  const { multi, hasMultipleDifficulties, visibleCharts, tab, shown, groups, hadCandidates, provisional } = resultSelection(host, results);
  const { confirmed, details, separate } = sectionReferences(shown);
  const leadingLabel = host.t("arena.sections.leadingReference", "Current leading reference team");
  const confirmedLabel = host.t("arena.sections.confirmedReference", "Confirmed reference team");
  const saveInFooter = host.tab === "challenge" && mobileResultCount(host, results, shown) === 1;
  const alternatives = results.plan?.trialAlternatives;
  const proven = groups.length > 0 && groups.every(result => hasProvenMaximum(result, resultInputs(host))) && (alternatives?.proven ?? true);
  const sampled = proven && groups.some(group => group.hits.some(hit => sampledLuck(host, hit)));
  const gap = proven || provisional.length || alternatives ? null : improvementPercent(groups);
  const goal = resultRequest(host)?.goal;
  const fixed = goal?.kind === "gekiso" && !!host.liveFixedTeam;
  const unranked = fixed && goal.songs.length === 1;
  const farming = host.tab === "pt" && !host.classicLayout && goal?.kind !== "plan";
  const normalPlan = goal?.kind === "plan" ? goal.boostPlan : undefined;
  const pointsTitle = host.t("planTotal", "Total event points");
  const itemsTitle = host.t("pt.totalItems", "Total medals");
  const followUp = cpFollowUp ?? (results.cpChallenge
    ? renderHit(host, results.cpChallenge, -1, { rank: icon("swords", 18),
        subtitle: host.t("pt.challengeBest", "Challenge team"), stale })
    : nothing);
  const preparing = host.running && provisional.length > 0 && !hadCandidates;
  const status = preparing ? host.t("arena.sections.findingReference", "Checking other lineups and positions")
    : fixed && proven && hadCandidates ? [
      host.t("liveFormation.result", "Fixed lineup score"),
      ...(sampled ? [host.t("luckSimulation", "Random simulations")] : []),
    ].join(separator()) : scoreProof(host, proven, sampled, hadCandidates || provisional.length > 0);
  return html`
    <section class="tb-results stack stack--flex">
      <div class="row row--wrap row--between tb-results__summary">
        ${resultSettings(host).goal === "event" && resultSettings(host).route !== "skip" ? host.analysis.filters() : nothing}
        <span class=${`tb-proof${proven && !stale ? " is-proven" : ""}`} role="status">
          ${stale ? host.t("recomputeNeeded", "Recalculation needed") : html`${icon(proven ? "verified" : groups.every(row => row.canonicalComplete) ? "group" : "hourglass_bottom", 18)}${status}`}
        </span>
        ${resultAction ?? nothing}
        ${goal?.kind === "score" && (host.tab !== "challenge" || goal.songs.length !== 1) ? html`
          <span class="tb-results__meta">${host.t("calculationChartCount", "Charts in this search, {count}", { count: goal.songs.length })}</span>
        ` : nothing}
        ${
          gap === null
            ? nothing
            : html`
                <span class="tb-results__meta">
                  ${host.t("improvementBound", "Up to {percent}% improvement", { percent: format(host, gap, 1) })}
                </span>
              `
        }
        ${
          multi
            ? html`
                <md-outlined-select
                  class="tb-results__selector"
                  label=${host.t("songs", "Songs")}
                  .value=${tab}
                  @change=${(event: Event) => {
                    host.resultTab = (event.target as HTMLInputElement).value;
                    host.requestUpdate();
                  }}
                >
                  <md-select-option value="overall">
                    <div slot="headline">${host.t("overall", "Overall")}</div>
                  </md-select-option>
                  ${visibleCharts.map(
                    (result) => html`
                      <md-select-option value=${`${result.song!.songId}:${result.song!.difficulty}`}>
                        <div slot="headline">
                          <span lang=${catalog.songTitleLanguage(result.song!.songId)}>${catalog.songTitle(result.song!.songId)}</span>
                          ${catalog.difficultyLabel(result.song!.songId, result.song!.difficulty)}
                        </div>
                      </md-select-option>
                    `,
                  )}
                </md-outlined-select>
                ${hasMultipleDifficulties ? html`
                  <label class="tb-check">
                    <md-checkbox touch-target="wrapper"
                      .checked=${host.bestDifficultyOnly}
                      @change=${(event: Event) => {
                        host.bestDifficultyOnly = (event.target as HTMLInputElement).checked;
                        host.requestUpdate();
                      }}
                    ></md-checkbox>
                    <span>${host.t("bestDifficultyOnly", "Only show each song’s highest-scoring difficulty")}</span>
                  </label>
                ` : nothing}
              `
            : nothing
        }
      </div>
      ${
        results.unknownCards.length
          ? html`
              <p class="inline-message">
                ${host.t("unknownCards", "{count} saved cards are not in this data release and were skipped.", { count: results.unknownCards.length })}
              </p>
            `
          : nothing
      }
      ${
        results.plan && (!normalPlan || results.plan.normal)
          ? html`
              <section class="surface surface--tonal stack tb-plan">
                ${alternatives ? html`<strong>${host.t("routeLive", "Normal LIVE")}</strong>` : nothing}
                <strong class="tb-subtitle">${normalPlan?.measure === "items" ? itemsTitle : pointsTitle}</strong>
                <strong class="tb-hit__value tabular">${format(host, normalPlan?.measure === "items" ? results.plan.eventItems! : results.plan.eventPoints, normalPlan ? 4 : 0)}</strong>
                <div class="cluster">
                  ${normalPlan ? html`
                    <span class="tb-chip">
                      <span class="tb-chip__label">${normalPlan.measure === "items" ? pointsTitle : itemsTitle}</span>
                      <strong>${normalPlan.measure === "items" ? format(host, results.plan.eventPoints, 4)
                        : results.plan.eventItems == null ? "—" : format(host, results.plan.eventItems, 4)}</strong>
                    </span>` : nothing}
                  <span class="tb-chip">
                    <span class="tb-chip__label">${host.t("normalLives", "Normal lives")}</span>
                    <strong>${results.plan.normalLives}</strong>
                  </span>
                  ${normalPlan ? html`
                    <span class="tb-chip">
                      <span class="tb-chip__label">${host.t("planBoostsLeft", "LIVE BOOST left")}</span>
                      <strong>${format(host, results.plan.leftoverBoosts ?? 0)}</strong>
                    </span>
                  ` : html`
                  <span class="tb-chip">
                    <span class="tb-chip__label">${host.t("challengeLives", "Challenge lives")}</span>
                    <strong>
                      ${results.plan.challengeLives.toLocaleString(host.locale, { maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                  <span class="tb-chip">
                    <span class="tb-chip__label">${host.t("cpEarned", "Challenge points earned")}</span>
                    <strong>
                      ${results.plan.challengePointsEarned.toLocaleString(host.locale, { maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                  <span class="tb-chip">
                    <span class="tb-chip__label">${host.t("cpLeft", "Left over")}</span>
                    <strong>
                      ${results.plan.leftoverChallengePoints.toLocaleString(host.locale, { maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                  `}
                  <span class="tb-chip">
                    <span class="tb-chip__label">${host.t("perBoost", "Per boost")}</span>
                    <strong>${format(host, results.plan.perBoost, 1)}${normalPlan ? ` ${rewardLabel(host, normalPlan.measure)}` : nothing}</strong>
                  </span>
                </div>
              </section>
            `
          : nothing
      }
      ${alternatives && normalPlan ? ([
        [host.t("routeTrial", "Trial LIVE"), alternatives.trial],
        [host.t("planMixed", "Normal and Trial LIVE"), alternatives.mixed],
      ] as const).map(([title, allocation]) => html`<section class="surface surface--tonal stack tb-plan">
        <strong>${title}</strong>
        ${allocation ? specList([
          { label: pointsTitle, value: format(host, allocation.eventPoints, 4) },
          { label: itemsTitle, value: allocation.eventItems === null ? "—" : format(host, allocation.eventItems, 4) },
          { label: host.t("normalLives", "Normal lives"), value: format(host, allocation.normalLives) },
          { label: host.t("planTrialLives", "Trial lives"), value: format(host, allocation.trialLives) },
          { label: host.t("planBoostsLeft", "LIVE BOOST left"), value: format(host, allocation.leftoverBoosts) },
          { label: host.t("perBoost", "Per boost"), value: `${format(host, allocation.perBoost, 2)} ${rewardLabel(host, normalPlan.measure)}` },
        ]) : html`<span class="tb-results__meta">${host.running ? host.t("searching", "Searching teams")
          : host.common("common.states.unavailable", "Unavailable")}</span>`}
      </section>`) : nothing}
      ${farming ? nothing : followUp}
      ${repeat(provisional, hitKey, hit => referenceCard(host, hit, leadingLabel, stale))}
      ${
        shown.length
          ? repeat(shown, hit => resultCardKey(host, hit), (hit, index) =>
              renderHit(
                host,
                hit,
                index,
                results.plan
                  ? {
                      stale,
                      subtitle:
                        hit === results.plan.challenge
                          ? host.t("routeChallenge", "Challenge live")
                          : hit === alternatives?.trial?.trial ? host.t("routeTrial", "Trial LIVE")
                            : host.t("routeLive", "Normal live"),
                    }
                  : { stale, saveInFooter, farming, unranked,
                      subtitle: confirmed.has(hitKey(hit)) ? confirmedLabel : undefined,
                      showSectionReference: tab === "overall" && details.has(hitKey(hit)),
                      action: hitAction?.(hit) },
              ),
            )
          : provisional.length ? nothing : html`
              <div class="state">
                <p class="state__title">
                  ${host.analysis.emptyRewards(hadCandidates, proven, host.running)}
                </p>
              </div>
            `
      }
      ${tab === "overall" ? nothing : repeat(separate, hitKey, hit => referenceCard(host, hit, confirmedLabel, stale))}
      ${farming ? followUp : nothing}
      ${shown.length && resultSettings(host).goal !== "plan" && resultSettings(host).scope !== "theoretical" && !stale ? renderGrowthPriorities(host, shown[0]!) : nothing}
    </section>
  `;
}
