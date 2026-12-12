/** Merges the responses of a sharded search (one shard of leaders per Worker) into one response. Every team has one
 * leader, so each shard's per-song top k is exact over its leaders; the union, deduplicated by member set (the same
 * set can lead with a different member in another shard), holds the exact global top k. */
import type { EngineHit, EngineResponse, Goal, PlanSummary, RewardFraction, SongRef, SongResult } from "./api";

const songKey = (hit: EngineHit) => (hit.song ? `${hit.song.songId}:${hit.song.difficulty}` : "-");
const identityOrder = (a: EngineHit, b: EngineHit) =>
  (a.song?.songId ?? 0) - (b.song?.songId ?? 0) ||
  (a.song?.difficulty ?? 0) - (b.song?.difficulty ?? 0) ||
  JSON.stringify([a.members, a.snaps]).localeCompare(JSON.stringify([b.members, b.snaps]));
export const compareHitRank = (a: EngineHit, b: EngineHit): number => {
  if (a.rewardRanking && b.rewardRanking) {
    for (let i = 0; i < a.rewardRanking.length; i++) {
      const x = a.rewardRanking[i]!,
        y = b.rewardRanking[i]!;
      const left = BigInt(x.numerator) * BigInt(y.denominator),
        right = BigInt(y.numerator) * BigInt(x.denominator);
      if (left !== right) return left > right ? -1 : 1;
    }
    return 0;
  }
  return (
    b.key - a.key ||
    (b.sectionRanking?.[0] ?? 0) - (a.sectionRanking?.[0] ?? 0) ||
    (b.sectionRanking?.[1] ?? 0) - (a.sectionRanking?.[1] ?? 0) ||
    (b.event?.otherMean ?? 0) - (a.event?.otherMean ?? 0) ||
    (b.score?.mean ?? 0) - (a.score?.mean ?? 0)
  );
};
export const compareHits = (a: EngineHit, b: EngineHit): number => compareHitRank(a, b) || identityOrder(a, b);
export const memberSetKey = (members: readonly string[]): string => JSON.stringify([...members].sort());
const setKey = (hit: EngineHit) => `${songKey(hit)}|${memberSetKey(hit.members)}`;

export function topDistinct(hits: readonly EngineHit[], k: number): EngineHit[] {
  const best = new Map<string, EngineHit>();
  for (const hit of hits) {
    const key = setKey(hit);
    const known = best.get(key);
    if (!known || compareHits(hit, known) < 0) best.set(key, hit);
  }
  return [...best.values()].sort(compareHits).slice(0, k);
}

export function mergeLockedGekiso(
  songs: readonly SongRef[], responses: readonly EngineResponse[], elapsedMs: number,
): EngineResponse | undefined {
  const first = responses[0]?.overall[0];
  if (!first?.score || !first.aggregate) return undefined;
  const formation = (hit: EngineHit) => JSON.stringify([hit.members, hit.snaps]);
  const expected = formation(first);
  const charts = new Map<string, EngineHit>();
  for (const response of responses) {
    const hit = response.overall[0];
    if (response.error || response.stopReason !== "complete" || response.results.length !== 1 || !response.results[0]!.proven ||
        !hit?.aggregate || formation(hit) !== expected) return undefined;
    for (const chart of hit.aggregate.songs) {
      if (!chart.song || chart.score?.orders.length !== 120 || charts.has(songKey(chart))) return undefined;
      charts.set(songKey(chart), chart);
    }
  }
  const ordered = songs.map(song => charts.get(`${song.songId}:${song.difficulty}`));
  if (charts.size !== songs.length || ordered.some(chart => !chart)) return undefined;
  const complete = ordered as EngineHit[];
  const mean = (value: (chart: EngineHit) => number) => complete.reduce((sum, chart) => sum + value(chart), 0) / complete.length;
  const hit: EngineHit = {
    ...first,
    key: mean(chart => chart.score!.mean),
    power: mean(chart => chart.power),
    slotPowers: first.slotPowers.map((_, index) => mean(chart => chart.slotPowers[index]!)),
    score: {
      ...first.score, mean: mean(chart => chart.score!.mean),
      min: mean(chart => chart.score!.min), max: mean(chart => chart.score!.max),
      median: mean(chart => chart.score!.median),
    },
    aggregate: { kind: "mean", songs: complete },
  };
  const merged = mergeShardResponses(responses, 1, elapsedMs);
  return { ...merged, overall: [hit], results: [{ ...merged.results[0]!, hits: [hit] }] };
}

export function mergeShardResponses(
  responses: readonly EngineResponse[],
  k: number,
  elapsedMs: number,
): EngineResponse {
  const first = responses[0]!;
  const results: SongResult[] = first.results.map((result, index) => {
    const parts = responses.map((response) => response.results[index]!);
    const bounds = parts.map((part) => part.bound).filter((bound): bound is number => bound !== null);
    const floors = parts.map((part) => part.floor).filter((floor): floor is number => floor !== undefined);
    const hits = topDistinct(
      parts.flatMap((part) => part.hits),
      k,
    );
    const exclusions = parts.flatMap((part) => (part.excludedBelow === undefined ? [] : [part.excludedBelow]));
    const allExhausted = parts.every(
      (part) => part.proven || part.excludedBelow !== undefined || part.exclusion !== undefined,
    );
    const excludedBelow = allExhausted && !hits.length && exclusions.length ? Math.max(...exclusions) : undefined;
    const exclusion = allExhausted && !hits.length ? parts.find((part) => part.exclusion)?.exclusion : undefined;
    const proven =
      !exclusion &&
      allExhausted &&
      excludedBelow === undefined &&
      parts.every(
        (part) =>
          (part.exclusion === undefined || (hits.length >= k && hits[k - 1]!.key >= part.exclusion.key)) &&
          (part.excludedBelow === undefined || (hits.length >= k && hits[k - 1]!.key >= part.excludedBelow)),
      );
    const phase = parts[0]!.rewardPhase;
    const proof = parts[0]!.physicalProof;
    const layoutProof = proven && proof?.version === 1 && parts.every(part => part.physicalProof?.scope === proof.scope)
      && (parts.length === 1 || parts.every((part, index) => part.physicalProof?.shard?.index === index && part.physicalProof.shard.count === parts.length))
      ? { ...proof, shard: parts.length > 1 ? null : proof.shard } : undefined;
    return {
      ...(parts.some(part => part.positionDomain) ? {
        positionDomain: parts.every(part => part.positionDomain === "physical") ? "physical" as const : "canonical" as const,
      } : {}),
      ...(layoutProof ? { physicalProof: layoutProof } : {}),
      ...(phase && parts.every((part) => part.rewardPhase === phase) ? { rewardPhase: phase } : {}),
      ...(exclusion ? { exclusion } : {}),
      ...(floors.length ? { floor: Math.max(...floors) } : {}),
      ...(excludedBelow === undefined ? {} : { excludedBelow }),
      song: result.song,
      hits,
      proven,
      bound: proven ? null : bounds.length ? Math.max(...bounds) : null,
      stats: parts.reduce(
        (total, part) => ({
          leaders: total.leaders + part.stats.leaders,
          memberNodes: total.memberNodes + part.stats.memberNodes,
          snapNodes: total.snapNodes + part.stats.snapNodes,
          candidates: total.candidates + part.stats.candidates,
          exact: total.exact + part.stats.exact,
          sampleComputations: total.sampleComputations + (part.stats.sampleComputations ?? 0),
          sampleCacheHits: total.sampleCacheHits + (part.stats.sampleCacheHits ?? 0),
          sampleEarlyStops: total.sampleEarlyStops + (part.stats.sampleEarlyStops ?? 0),
          elapsedMs: Math.max(total.elapsedMs, part.stats.elapsedMs),
        }),
        {
          leaders: 0,
          memberNodes: 0,
          snapNodes: 0,
          candidates: 0,
          exact: 0,
          elapsedMs: 0,
          sampleComputations: 0,
          sampleCacheHits: 0,
          sampleEarlyStops: 0,
        },
      ),
    };
  });
  const overall = results
    .flatMap((result) => result.hits)
    .sort(compareHits)
    .slice(0, k);
  return { results, overall, unknownCards: first.unknownCards, elapsedMs };
}

/** Whether every song of a merged aspiration search kept k hits at or above its floor (otherwise it must rerun). */
export function aspirationHeld(response: EngineResponse, k: number): boolean {
  return response.results.every(
    (result) =>
      result.excludedBelow !== undefined ||
      result.floor === undefined ||
      result.hits.filter((hit) => hit.key >= result.floor!).length >= k,
  );
}

type PlanGoal = Extract<Goal, { kind: "plan" }>;
type PlanBudget = Pick<PlanGoal, "boostBudget" | "boostsPerLive">;
const normalLives = ({ boostBudget, boostsPerLive }: PlanBudget) =>
  boostsPerLive > 0 ? Math.floor(boostBudget / boostsPerLive) : boostBudget;

export function settleNormalResourcePlan(
  budget: PlanBudget,
  { measure, itemsKnown }: NonNullable<PlanGoal["boostPlan"]>,
  response: EngineResponse,
): EngineResponse {
  const normal = response.overall[0];
  const rewards = normal?.event?.rewardValues;
  if (!normal || !rewards) return response;
  const lives = normalLives(budget);
  const spent = lives * budget.boostsPerLive;
  const eventPoints = lives * rewards.points.value;
  return {
    ...response,
    plan: {
      normal,
      challenge: null,
      normalLives: lives,
      challengeLives: 0,
      challengePointsEarned: 0,
      leftoverChallengePoints: 0,
      eventPoints,
      eventItems: itemsKnown ? lives * rewards.items.value : null,
      leftoverBoosts: budget.boostBudget - spent,
      perBoost: spent ? rewards[measure].value / budget.boostsPerLive : 0,
    },
  };
}

export interface ResourceBoostAllocation {
  normal: EngineHit | null;
  trial: EngineHit | null;
  normalLives: number;
  trialLives: number;
  leftoverBoosts: number;
  eventPoints: number;
  eventItems: number | null;
  perBoost: number;
}

type BoostStage = { hit: EngineHit; rewards: NonNullable<NonNullable<EngineHit["event"]>["rewardValues"]> };
const boostStage = (hit: EngineHit | undefined): BoostStage | null =>
  hit?.event?.rewardValues ? { hit, rewards: hit.event.rewardValues } : null;

const commonUnits = (normal: RewardFraction, trial: RewardFraction): [bigint, bigint] => [
  BigInt(normal.numerator) * BigInt(trial.denominator),
  BigInt(trial.numerator) * BigInt(normal.denominator),
];

export function trialResourceAllocations(
  { boostBudget, boostsPerLive }: PlanBudget,
  { measure, itemsKnown, trial }: NonNullable<PlanGoal["boostPlan"]>,
  normalHit: EngineHit | undefined,
  trialHit: EngineHit | undefined,
): { trial: ResourceBoostAllocation | null; mixed: ResourceBoostAllocation | null } {
  if (!trial) return { trial: null, mixed: null };
  const trialCost = trial.boostCost;
  if (boostBudget < trialCost) return { trial: {
    normal: null, trial: null, normalLives: 0, trialLives: 0, leftoverBoosts: boostBudget,
    eventPoints: 0, eventItems: 0, perBoost: 0,
  }, mixed: null };
  const ordinary = boostStage(normalHit);
  const observed = boostStage(trialHit);
  if (!observed) return { trial: null, mixed: null };
  const allocate = (normalLives: number, trialLives: number): ResourceBoostAllocation => {
    const spent = normalLives * boostsPerLive + trialLives * trialCost;
    const total = (metric: "points" | "items") =>
      normalLives * (ordinary?.rewards[metric].value ?? 0) + trialLives * observed.rewards[metric].value;
    const eventPoints = total("points");
    const eventItems = !normalLives || itemsKnown ? total("items") : null;
    return {
      normal: normalLives ? ordinary!.hit : null,
      trial: observed.hit,
      normalLives,
      trialLives,
      leftoverBoosts: boostBudget - spent,
      eventPoints,
      eventItems,
      perBoost: (measure === "points" ? eventPoints : eventItems ?? 0) / spent,
    };
  };
  const trialOnly = allocate(0, Math.floor(boostBudget / trialCost));
  const maxTrial = Math.floor((boostBudget - boostsPerLive) / trialCost);
  if (!ordinary || maxTrial < 1) return { trial: trialOnly, mixed: null };

  const other = measure === "points" ? "items" : "points";
  const primary = commonUnits(ordinary.rewards[measure], observed.rewards[measure]);
  const secondary = itemsKnown ? commonUnits(ordinary.rewards[other], observed.rewards[other]) : [0n, 0n] as const;
  let divisor = boostsPerLive;
  for (let next = trialCost; next;) [divisor, next] = [next, divisor % next];
  const period = boostsPerLive / divisor;
  let best: { n: number; t: number; left: number; primary: bigint; secondary: bigint } | undefined;
  // Each residue has fixed leftover boosts. Both rewards are linear between its endpoints.
  for (let first = 1; first <= Math.min(period, maxTrial); first++) {
    const last = first + Math.floor((maxTrial - first) / period) * period;
    for (const t of [first, last]) {
      const n = Math.floor((boostBudget - t * trialCost) / boostsPerLive);
      const left = boostBudget - n * boostsPerLive - t * trialCost;
      const p = BigInt(n) * primary[0] + BigInt(t) * primary[1];
      const s = BigInt(n) * secondary[0] + BigInt(t) * secondary[1];
      if (!best || p > best.primary || p === best.primary &&
        (s > best.secondary || s === best.secondary && (left < best.left || left === best.left && t < best.t)))
        best = { n, t, left, primary: p, secondary: s };
    }
  }
  return { trial: trialOnly, mixed: best ? allocate(best.n, best.t) : null };
}

/** The cycle a plan settles into: normal lives spend the boosts and earn challenge points, challenge lives spend those. */
export function planSummary(
  goal: PlanGoal,
  bestNormal: EngineHit | null,
  bestChallenge: EngineHit | null,
  pointsPerChallenge: number,
): PlanSummary {
  const lives = normalLives(goal);
  const earned = Math.floor(lives * (bestNormal?.event?.challengePoints ?? 0));
  const pool = goal.startingChallengePoints + earned;
  const challengeLives = goal.challengePointsPerLive > 0 ? Math.floor(pool / goal.challengePointsPerLive) : 0;
  const eventPointsTotal = lives * (bestNormal?.event?.mean ?? 0) + challengeLives * pointsPerChallenge;
  return {
    normal: bestNormal,
    challenge: bestChallenge,
    normalLives: lives,
    challengeLives,
    challengePointsEarned: earned,
    leftoverChallengePoints: pool - challengeLives * goal.challengePointsPerLive,
    eventPoints: eventPointsTotal,
    perBoost: goal.boostBudget
      ? eventPointsTotal / Math.max(1, goal.boostsPerLive > 0 ? lives * goal.boostsPerLive : goal.boostBudget)
      : 0,
  };
}
