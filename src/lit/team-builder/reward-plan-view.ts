// L3 — GEB
// Input: Farming reward draft and immutable result plan.
// Output: Shared reward controls and localized ranking labels.
// Pos: [Map](../L2-2.md); activity reward setup and result presentation.
// Effects/Dependencies: Updates the host's farming draft through its existing setter.
import { html, nothing } from "lit";
import { live } from "lit/directives/live.js";
import type { TeamBuilder } from "../team-builder";
import type { EngineHit, RewardMetric, RewardRankingPlan } from "../../lib/team-builder/engine/api";
import {
  changePrimaryReward,
  changeRewardMode,
  effectiveRewardPlan,
  legacyRewardPlan,
  MAX_REWARD_RATE,
  REWARD_METRICS,
  rewardFirst,
  type RewardPlan,
} from "../../lib/team-builder/reward-plan";
import { segmented } from "../ui/controls";
import { sectionHeading } from "./catalog";
import { accordion } from "../ui/accordion";
import { rankTargetControl, scoreRankName } from "./score-goal";
import { choiceField } from "./catalog";

import { separator } from "../../lib/natural-text";
export const rewardLabel = (host: TeamBuilder, metric: RewardMetric): string =>
  metric === "points" ? "PT" : metric === "challenge-points" ? "CP" : host.t("rewardPlan.badges", "Badges");
export const trialRewardsUnavailable = (host: TeamBuilder): string =>
  host.t("rewardPlan.trialRewardsUnavailable", "Trial PT and badge data unavailable");
export const bonusMetricLabel = (host: TeamBuilder, metric: RewardMetric): string =>
  metric === "items" ? host.t("itemsBonus", "Item bonus") : host.t("pointsBonus", "Point bonus");
const rewardIcon = (host: TeamBuilder, metric: RewardMetric) => {
  const settings = host.searchSettings;
  const eventId = settings.manualEventEnabled ? settings.manualEvent.templateId : settings.eventId;
  const source = host.catalog!.rewardIcon(metric, eventId);
  return html`<span class="tb-game-icon">${source ? html`<img src=${source} width="24" height="24" alt="" loading="lazy" />` : nothing}</span>`;
};
const tieLabels = (host: TeamBuilder, tie: RewardRankingPlan["tieBreak"]): string[] => [
  ...(tie === "score" ? [host.t("expectedScore", "Average score")] : []),
  ...(tie ? [host.t("power", "Power")] : []),
];
export const rewardRankingLabel = (host: TeamBuilder, plan: RewardRankingPlan): string =>
  [...plan.levels
    .map((level, index) => {
      const label = level
        .map(
          (term) =>
            plan.maximizeBonus ? bonusMetricLabel(host, term.metric)
              : `${rewardLabel(host, term.metric)}${index === 0 && term.weight !== plan.unit ? ` × ${new Intl.NumberFormat(host.locale, { maximumFractionDigits: 4 }).format(term.weight / plan.unit)}` : ""}`,
        )
        .join(" + ");
      return index ? `${host.t("rewardPlan.tie", "Tie-break")} ${label}` : label;
    }), ...tieLabels(host, plan.tieBreak)]
    .join(" › ");

export function directReward(event: NonNullable<EngineHit["event"]>, primary: RewardMetric, metric: RewardMetric) {
  if (metric === "challenge-points") return event.challengePoints;
  if (primary === metric) return event.directMean ?? event.mean;
  if (primary !== "challenge-points") return event.otherMean ?? null;
  return event.rewardPlan?.criterion === "mean" ? event.rewardValues?.[metric]?.value ?? null : null;
}

export function rewardPerPlayLabel(host: TeamBuilder, metric: RewardMetric, skip = false) {
  if (skip) return host.t("farm.recordPlan.rewards", "Rewards per skip");
  return metric === "points" ? host.t("pointsPerPlay", "Event points per play")
    : metric === "items" ? host.t("rewardPlan.itemsPerPlay", "Badges per play") : host.t("cpPerPlay", "Challenge points per play");
}

const setRewardPlan = (host: TeamBuilder, rewardPlan: RewardPlan) => {
  const settings = host.searchSettings;
  host.updateFarming(settings.route === "trial" ? { trialRewardPlan: rewardPlan }
    : settings.route === "skip" && settings.farming.skipRecord.mode === "trial" ? { trialSkipRewardPlan: rewardPlan }
    : { rewardPlan, ptCycle: false, weighted: false, measure: rewardPlan.primary });
};

export function renderPrimaryReward(host: TeamBuilder, plan: RewardPlan) {
  const metrics = REWARD_METRICS.filter(metric => metric !== "challenge-points"
    || (host.farmingEarnsCp() && (host.classicLayout || plan.primary === metric)));
  const label = host.t("farm.reward", "Prioritize");
  return html`
    <div class="stack stack--tight" id="tb-primary-reward">
      <span class="tb-field__label">${label}</span>
      ${segmented({
        label, value: plan.primary, grow: true,
        options: metrics.map(value => ({ value, label: rewardLabel(host, value), leading: rewardIcon(host, value) })),
        onSelect: metric => {
          if (host.classicLayout) setRewardPlan(host, changePrimaryReward(plan, metric));
          else if (metric !== plan.primary || plan.bonus) setRewardPlan(host, { ...changePrimaryReward(plan, metric), bonus: undefined });
        },
      })}
    </div>`;
}

export function renderRewardPlan(host: TeamBuilder, plan: RewardPlan) {
  const set = (rewardPlan: RewardPlan) =>
    setRewardPlan(host, rewardPlan);
  const settings = host.searchSettings;
  const trial = settings.route === "trial";
  const trialPayout = trial ? host.trialPayoutAvailable(settings.eventId, settings.boosts) : null;
  if (trial && !trialPayout) {
    const saved = settings.farming.trialRewardPlan ?? { ...legacyRewardPlan(settings), bonus: undefined };
    return html`<section class="surface stack" id="tb-reward-plan" data-tb-field tabindex="-1">
      ${sectionHeading({ icon: "emoji_events", label: host.t("rewardPlan.maximizeBonus", "Maximum bonus") })}
      ${rankTargetControl(host, plan.minimumRank ?? 7, null,
        rank => set({ ...saved, minimumRank: rank ?? 7 }), host.t("analysis.minimumRank", "Every order reaches"))}
      ${segmented({
        label: host.t("rewardPlan.maximizeBonus", "Maximum bonus"),
        value: plan.primary === "items" ? "items" : "points",
        options: (["points", "items"] as const).map(value => ({ value, label: bonusMetricLabel(host, value) })),
        onSelect: measure => set({ ...changePrimaryReward(saved, measure),
          ...(saved.bonus ? { bonus: measure } : {}) }),
      })}
      <span class="tb-results__meta">${trialRewardsUnavailable(host)}</span>
    </section>`;
  }
  const canRank = settings.route !== "skip";
  const canEarnCp = host.farmingEarnsCp(settings);
  const bonus = canRank ? plan.bonus : undefined;
  const preview =
    [
      rewardLabel(host, plan.primary),
      ...REWARD_METRICS.filter((metric) => metric !== plan.primary && plan.options[metric].mode === "convert").map(
        (metric) =>
          `${rewardLabel(host, metric)} × ${plan.options[metric].auto ? host.t("rewardPlan.auto", "Automatic") : (plan.options[metric].rate ?? "—")}`,
      ),
    ].join(" + ") +
    plan.tieOrder
      .filter((metric) => plan.options[metric].mode === "tie")
      .map((metric) => ` › ${host.t("rewardPlan.tie", "Tie-break")} ${rewardLabel(host, metric)}`)
      .join("") + tieLabels(host, host.searchSettings.rewardPlan || host.searchSettings.weighted
        ? host.searchSettings.route === "skip" ? "power" : "score" : undefined).map(label => ` › ${label}`).join("");
  const controls = html`<div class="stack">
      ${canRank ? segmented({
        label: host.t("rewardPlan.objective", "Optimization target"),
        value: bonus ? "bonus" : "reward",
        options: [
          { value: "reward", label: host.t("rewardPlan.rewards", "Rewards") },
          { value: "bonus", label: host.t("rewardPlan.maximizeBonus", "Maximum bonus") },
        ],
        onSelect: value => set({ ...plan, bonus: value === "bonus" ? plan.primary === "items" ? "items" : "points" : undefined }),
      }) : nothing}
      ${bonus ? html`
        ${rankTargetControl(host, plan.minimumRank ?? 7, null,
          rank => set({ ...plan, minimumRank: rank ?? 7 }), host.t("analysis.minimumRank", "Every order reaches"))}
        ${segmented({
          label: host.t("rewardPlan.maximizeBonus", "Maximum bonus"), value: bonus,
          options: (["points", "items"] as const).map(value => ({ value, label: bonusMetricLabel(host, value) })),
          onSelect: bonus => set({ ...plan, bonus }),
        })}
      ` : html`
      ${canRank ? choiceField({
        type: "select",
        label: host.t("rewardPlan.criterion", "Reward target"),
        value: plan.criterion ?? "mean",
        options: [
          { value: "mean", label: host.t("rewardPlan.mean", "Average reward") },
          { value: "restart", label: host.t("rewardPlan.restart", "Restart until a rank") },
          { value: "max", label: host.t("rewardPlan.max", "Highest reward") },
          { value: "min", label: host.t("rewardPlan.min", "Minimum reward") },
        ],
        onSelect: (criterion) => set({ ...plan, criterion, restart: criterion === "restart" ? plan.restart ?? { chance: 25 } : undefined }),
      }) : nothing}
      ${canRank && plan.criterion === "restart" ? html`
        ${choiceField({
          type: "select",
          label: host.t("analysis.restartTo", "Restart until"),
          value: String(plan.restart?.rank ?? 0),
          options: [
            { value: "0", label: host.t("analysis.restartAuto", "Auto") },
            ...[7, 6, 5, 4, 3].map((rank) => ({ value: String(rank), label: scoreRankName(rank) })),
          ],
          onSelect: (value) => set({ ...plan, restart: Number(value) ? { rank: Number(value), chance: plan.restart?.chance ?? 25 } : { chance: plan.restart?.chance ?? 25 } }),
        })}
        ${plan.restart?.rank ? nothing : choiceField({
          type: "select",
          label: host.t("analysis.restartChance", "Lowest chance for auto"),
          value: String(plan.restart?.chance ?? 25),
          options: [10, 25, 50, 75].map((chance) => ({ value: String(chance), label: `${chance}%` })),
          onSelect: (value) => set({ ...plan, restart: { chance: Number(value) } }),
        })}
      ` : nothing}
      ${canRank ? rankTargetControl(host, plan.minimumRank ?? null, host.t("skillRoles.unlimited", "Any"),
        rank => set({ ...plan, minimumRank: rank ?? undefined }), host.t("analysis.minimumRank", "Every order reaches")) : nothing}
      ${!host.classicLayout && canEarnCp && plan.primary !== "challenge-points" ? html`
        <button type="button" class="button button--outlined" @click=${() => set(changePrimaryReward(plan, "challenge-points"))}>
          ${host.t("farm.prioritizeCp", "Prioritize CP")}
        </button>` : nothing}
      ${REWARD_METRICS.filter(
        (metric) =>
          metric !== plan.primary && (canEarnCp || metric !== "challenge-points"),
      ).map((metric) => {
        const option = plan.options[metric];
        return html`
          <div class="stack">
            <span class="tb-field__label"><span class="cluster">${rewardIcon(host, metric)}<span>${rewardLabel(host, metric)}</span></span></span>
            ${segmented({
            label: rewardLabel(host, metric),
            value: option.mode,
            options: [
              { value: "ignore", label: host.t("rewardPlan.ignore", "Ignore") },
              { value: "convert", label: host.t("rewardPlan.convert", "Convert") },
              { value: "tie", label: host.t("rewardPlan.tie", "Tie-break") },
            ],
            onSelect: (mode) => set(changeRewardMode(plan, metric, mode)),
          })}
            ${
            option.mode === "convert"
              ? html`
                  ${
                  metric === "challenge-points" && !host.searchSettings.manualEventEnabled
                    ? segmented({
                        label: host.t("rewardPlan.rate", "Conversion rate"),
                        value: option.auto ? "auto" : "manual",
                        options: [
                          { value: "manual", label: host.t("rewardPlan.manual", "Manual") },
                          { value: "auto", label: host.t("rewardPlan.auto", "Automatic") },
                        ],
                        onSelect: (value) =>
                          set({
                            ...plan,
                            options: { ...plan.options, [metric]: { ...option, auto: value === "auto" } },
                          }),
                      })
                    : nothing
                }
                  ${
                  !option.auto
                    ? html`
                        <md-outlined-text-field
                          type="number"
                          min="0"
                          max=${MAX_REWARD_RATE}
                          step="0.0001"
                          label=${`${rewardLabel(host, plan.primary)}${separator()}${rewardLabel(host, metric)}`}
                          .value=${live(option.rate === null ? "" : String(option.rate))}
                          @change=${(event: Event) => {
                      const value = (event.target as HTMLInputElement).value;
                      set({
                        ...plan,
                        options: {
                          ...plan.options,
                          [metric]: { ...option, rate: value.trim() ? Number(value) : null },
                        },
                      });
                    }}
                        ></md-outlined-text-field>
                      `
                    : nothing
                }
                `
              : nothing
          }
            ${
            option.mode === "tie" && plan.tieOrder.indexOf(metric) > 0
              ? html`
                  <button type="button" class="button button--outlined" @click=${() => set(rewardFirst(plan, metric))}>
                    ${host.t("rewardPlan.first", "Compare this first")}
                  </button>
                `
              : nothing
          }
          </div>
        `;
      })}
      <span class="tb-results__meta">${host.t("rewardPlan.order", "Ranking")}: ${preview}</span>
      `}
    </div>`;
  const title = host.t("rewardPlan.title", "Reward plan");
  return html`<section class="surface stack" id="tb-reward-plan" data-tb-field tabindex="-1">
    ${host.classicLayout ? html`${sectionHeading({ icon: "emoji_events", label: title })}
      ${renderPrimaryReward(host, plan)}${controls}` : accordion({
        id: "tb-reward-options", label: title, expanded: host.expanded.has("farm-reward-options"),
        onExpandedChange: expanded => {
          if (expanded) host.expanded.add("farm-reward-options");
          else host.expanded.delete("farm-reward-options");
          host.requestUpdate();
        },
        content: controls,
      })}
  </section>`;

}

export const farmingRewardPlan = (host: TeamBuilder): RewardPlan =>
  effectiveRewardPlan(
    host.searchSettings.rewardPlan ?? legacyRewardPlan(host.searchSettings),
    !host.farmingEarnsCp(),
  );
