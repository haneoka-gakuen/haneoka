// L3 — GEB
// Input: Pool and game-data source identity, draw products, card targets, exchange stock and optional rewards.
// Output: Unconditional mean and first 95% stopping point at product boundaries, in draws and product currency.
// Pos: [Map](L2-2.md); recruitment target forecasts.
// Effects/Dependencies: Pure calculation over the simulator's lot tables and the pool's SP sticker earning products.
import { shopPaymentKind } from "./shop-currency";
import { budgetGameDay } from "./budget-gacha-goal";
import { cardRarityAtLeast, cardRarityName } from "./card-rarity";
import { drawCountOf, gachaDrawTables, gachaUsePrice, useLimitOf } from "./gacha-simulation";

type Row = Record<string, unknown>;
type DrawTables = ReturnType<typeof gachaDrawTables>;

export interface ForecastSource {
  server: string;
  release?: string;
  sourceId?: string;
}

export interface ForecastSealScenario {
  first: number;
  repeat: number;
  href: string;
  pickupTicket: string;
  memberTicket: string;
  products: string[];
}

export interface ForecastSettings {
  points?: number;
  prefix?: { product: string; uses: number }[];
  rewards?: {
    draw: number;
    every?: number;
    target: string;
    amount: number;
    weights?: Record<string, number>;
    counter?: "seals";
  }[];
  manualExchange?: Record<string, { cost: number; limit: number }>;
}
export interface ForecastCharge {
  product: string;
  day?: number;
  uses: number;
  cost: number;
  draws: number;
  paid: boolean;
}
export interface ForecastTarget {
  key: string;
  wanted: number;
  owned: number;
  /** Price of each successive copy from the pool's exchange, starting with its first use. */
  exchangeCosts?: readonly number[];
}
export interface ForecastResult {
  status: "complete" | "unreachable" | "limited" | "bounded" | "unsupported";
  meanCharges?: ForecastCharge[];
  p95Charges?: ForecastCharge[];
  meanDraws: number | null;
  p95Draws: number | null;
  meanCost: number | null;
  p95Cost: number | null;
  checkedDraws: number;
  completionProbability: number | null;
}

// The whole-product destination tables occupy at most 2,048² Uint16 entries (8 MiB).
export const FORECAST_MAX_STATES = 2048;
const MAX_REDRAW_STATES = 1024;
const MAX_PRODUCT_SIZE = 50;
const MAX_USES = 100_000;
const MAX_TRANSITIONS = 50_000_000;
const nonnegativeInteger = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** Mixed-radix card counts. Each digit saturates at the target's missing copies. */
function countSpace(needed: number[], size: number) {
  const strides: number[] = [];
  let stride = 1;
  const digits = needed.map((need) => {
    strides.push(stride);
    const counts = Uint16Array.from({ length: size }, (_, state) => Math.floor(state / stride) % (need + 1));
    stride *= need + 1;
    return counts;
  });
  const additions = new Map<number, Uint16Array>();
  function after(gain: number) {
    let dest = additions.get(gain);
    if (!dest) {
      dest = Uint16Array.from({ length: size }, (_, state) =>
        digits.reduce((sum, digit, i) => sum + Math.min(digit[gain]!, needed[i]! - digit[state]!) * strides[i]!, state),
      );
      additions.set(gain, dest);
    }
    return dest;
  }
  return { size, needed, strides, digits, after };
}

type CountSpace = ReturnType<typeof countSpace>;
type Mass = Map<number, number>;
function add(distribution: Mass, gain: number, value: number) {
  distribution.set(gain, (distribution.get(gain) ?? 0) + value);
}

function productLaw(tables: DrawTables, space: CountSpace, targets: ForecastTarget[], count: number, redraw: boolean) {
  const ordinary: Mass = new Map(),
    qualifying: Mass = new Map(),
    failed: Mass = new Map(),
    ensured: Mass = new Map();
  const indices = new Map(targets.map((target, i) => [target.key, i]));
  const threshold = tables.guarantee?.rarity ?? 0;
  for (const [lots, distribution] of [
    [tables.ordinary, ordinary],
    [tables.ensured, ensured],
  ] as const) {
    const total = lots.reduce((sum, lot) => sum + lot.weight, 0);
    for (const lot of lots) {
      const inner = lot.prizes.reduce((sum, entry) => sum + entry.weight, 0);
      for (const { weight, prize } of lot.prizes) {
        const i = indices.get(prize.key);
        const copies = Number(prize.source.count ?? 1);
        if (!nonnegativeInteger(copies)) return null;
        const gain = i === undefined ? 0 : Math.min(copies, space.needed[i]!) * space.strides[i]!;
        const probability = (lot.weight / total) * (weight / inner);
        add(distribution, gain, probability);
        if (distribution === ordinary && redraw) {
          add(cardRarityAtLeast(prize.rarity, threshold) ? qualifying : failed, gain, probability);
        }
      }
    }
  }

  function slots(distribution: Float64Array, draws: number, chances: Mass): Float64Array {
    const total = [...chances.values()].reduce((sum, mass) => sum + mass, 0);
    for (let draw = 0; draw < draws; draw++) {
      const next = new Float64Array(space.size);
      for (const [gain, mass] of chances) {
        const probability = mass / total,
          dest = space.after(gain);
        for (let s = 0; s < next.length; s++) next[dest[s]!]! += distribution[s]! * probability;
      }
      distribution = next;
    }
    return distribution;
  }

  const empty = new Float64Array(space.size);
  empty[0] = 1;
  const guaranteed = tables.guarantee?.count ?? 0;
  if (!redraw) {
    const stages = [
      { draws: count - guaranteed, chances: ordinary },
      { draws: guaranteed, chances: ensured },
    ].filter(({ draws }) => draws > 0);
    return { law: slots(slots(empty, count - guaranteed, ordinary), guaranteed, ensured), stages };
  }

  // Condition on the number of ordinary draws that satisfied the simulator's rarity check.
  // Of the failed draws, only the shortfall is replaced. The kept draws remain conditionally independent.
  const good = [...qualifying.values()].reduce((sum, mass) => sum + mass, 0);
  const bad = [...failed.values()].reduce((sum, mass) => sum + mass, 0);
  const weights = new Float64Array(count + 1);
  weights[0] = 1;
  for (let draw = 0; draw < count; draw++) {
    for (let k = draw + 1; k >= 0; k--) {
      weights[k] = (weights[k]! * bad + (k > 0 ? weights[k - 1]! * good : 0)) / (good + bad);
    }
  }
  const result = new Float64Array(space.size);
  for (let k = 0; k <= count; k++) {
    if (weights[k] === 0) continue;
    const replacements = Math.max(0, guaranteed - k);
    let law = slots(empty, k, qualifying);
    law = slots(law, count - k - replacements, failed);
    law = slots(law, replacements, ensured);
    for (let s = 0; s < result.length; s++) result[s]! += weights[k]! * law[s]!;
  }
  return { law: result, stages: [] };
}

function compileTransitions(space: CountSpace, law: Float64Array | Mass) {
  let total = 0;
  for (const mass of law.values()) total += mass;
  if (!(total > 0) || !Number.isFinite(total)) return [];
  return Array.from(law.entries(), ([gain, mass]) =>
    mass > 0 ? { p: mass / total, dest: space.after(gain) } : null,
  ).filter((t) => t !== null);
}

function distribution(item: Row, option: Row, space: CountSpace, active: ForecastTarget[]) {
  const tables = gachaDrawTables(item, option);
  const count = drawCountOf(option);
  if (
    !tables.ordinary.length ||
    option.guaranteedNew ||
    count > MAX_PRODUCT_SIZE ||
    (Number(option.guaranteedCount) > 0 &&
      (!tables.guarantee || !tables.ensured.length || !["slot", "redraw"].includes(String(item.guaranteeRule))))
  )
    return;
  const redraw = !!tables.guarantee && item.guaranteeRule === "redraw";
  if (redraw && space.size > MAX_REDRAW_STATES) return;
  const product = productLaw(tables, space, active, count, redraw);
  if (!product) return;
  const transitions = compileTransitions(space, product.law);
  if (!transitions.length) return;
  const work = product.stages.reduce((sum, step) => sum + step.draws * step.chances.size, 0);
  const stages =
    work && work < transitions.length
      ? product.stages.map(({ draws, chances }) => ({ draws, transitions: compileTransitions(space, chances) }))
      : [{ draws: 1, transitions }];
  return {
    count,
    transitions,
    stages,
    paid: shopPaymentKind(option) === "paidStars",
    work: space.size * stages.reduce((sum, s) => sum + s.draws * s.transitions.length, 0),
  };
}

// Once the product, grants and redeemable states stop changing, solve the
// remaining waiting time exactly. Every non-self transition increases the state.
function tailUses(
  live: Float64Array,
  required: Float64Array,
  points: number,
  transitions: ReturnType<typeof compileTransitions>,
) {
  const remaining = new Float64Array(live.length);
  let total = 0;
  for (let s = live.length - 1; s >= 0; s--) {
    if (required[s] <= points) continue;
    let advance = 0,
      future = 0;
    for (const { p, dest } of transitions)
      if (dest[s] !== s) {
        advance += p;
        future += p * remaining[dest[s]];
      }
    remaining[s] = advance ? (1 + future) / advance : Infinity;
    if (live[s]) total += live[s] * remaining[s];
  }
  return total;
}

export function forecastGacha(
  item: Row,
  option: Row,
  targets: readonly ForecastTarget[],
  source?: ForecastSource,
  settings: ForecastSettings = {},
): ForecastResult {
  let draws = 0,
    seals = 0,
    points = settings.points ?? 0,
    survival = 1,
    completed = 0;
  const costs = new Map<string, ForecastCharge>(),
    expected = new Map<string, ForecastCharge>();
  let mean: ForecastCharge[] | undefined, p95: ForecastCharge[] | undefined;
  const copy = (map: Map<string, ForecastCharge>) => [...map.values()].map((x) => ({ ...x }));
  const sum = (rows: ForecastCharge[] | undefined, key: "cost" | "draws") =>
    rows ? rows.reduce((s, x) => s + x[key], 0) : null;
  const result = (status: ForecastResult["status"]): ForecastResult => ({
    status,
    checkedDraws: draws,
    completionProbability: status === "unsupported" ? null : completed,
    meanDraws: sum(mean, "draws"),
    meanCost: sum(mean, "cost"),
    p95Draws: sum(p95, "draws"),
    p95Cost: sum(p95, "cost"),
    meanCharges: mean,
    p95Charges: p95,
  });
  const active = targets.filter((t) => t.wanted > t.owned);
  const rewards = settings.rewards ?? [],
    prefix = settings.prefix ?? [];
  if (
    !nonnegativeInteger(points) ||
    new Set(targets.map((t) => t.key)).size !== targets.length ||
    targets.some(
      (t) =>
        !nonnegativeInteger(t.wanted) ||
        !nonnegativeInteger(t.owned) ||
        t.exchangeCosts?.some((n) => !nonnegativeInteger(n)),
    ) ||
    rewards.some(
      (r) =>
        !nonnegativeInteger(r.draw) || !nonnegativeInteger(r.amount) || !r.amount || !nonnegativeInteger(r.every ?? 0),
    ) ||
    prefix.some((p) => !nonnegativeInteger(p.uses)) ||
    Number(item.pickUpSelectCount) > 0 ||
    (Array.isArray(item.ceilings) && item.ceilings.length)
  )
    return result("unsupported");
  const need = active.map((t) => t.wanted - t.owned);
  const states = need.reduce((n, count) => n * (count + 1), 1);
  if (states > FORECAST_MAX_STATES) return result("bounded");
  const space = countSpace(need, states);
  const prices = active.map((t, i) => {
    const sums = [0];
    for (const price of (t.exchangeCosts ?? []).slice(0, need[i])) sums.push(sums.at(-1)! + price);
    return sums;
  });
  const required = Float64Array.from({ length: states }, (_, s) =>
    prices.reduce((sum, p, i) => sum + (p[need[i] - space.digits[i][s]] ?? Infinity), 0),
  );
  if (required[0] <= points) {
    completed = 1;
    mean = [];
    p95 = [];
    return result("complete");
  }
  const maxPoints = required.reduce((m, n) => (Number.isFinite(n) ? Math.max(m, n) : m), 0);
  const stamp = (value: unknown) => Number((Array.isArray(value) ? value : [value]).find((v) => Number(v) > 0));
  const gameDay = (ms: number) => Date.parse(budgetGameDay(source?.server ?? "", ms)) / 86400000;
  const start = stamp(item.startAt),
    end = stamp(item.endAt);
  const days = start && end ? 1 + gameDay(end) - gameDay(start) : undefined;
  const options = (item.drawOptions ?? []) as Row[];
  const runs = prefix
    .filter((x) => x.uses)
    .map((x) => ({ option: options.find((o) => String(o.id) === x.product), left: x.uses }));
  if (
    runs.length &&
    (!["stars", "paidStars"].includes(shopPaymentKind(option)) ||
      runs.some((run) => !run.option || !["stars", "paidStars", "free"].includes(shopPaymentKind(run.option))))
  )
    return result("unsupported");
  const forecastOptions = item.forecastOptions as { seals?: ForecastSealScenario } | undefined;
  const sealProducts = new Set(forecastOptions?.seals?.products);
  const laws = new Map<string, ReturnType<typeof distribution>>();
  let live = new Float64Array(states),
    next = new Float64Array(states),
    work = 0;
  live[0] = 1;
  const apply = (move: (s: number) => number) => {
    next.fill(0);
    for (let s = 0; s < states; s++) next[move(s)] += live[s];
    [live, next] = [next, live];
  };
  const granted = new Map<string, number>();
  const occurrences = (r: (typeof rewards)[number], n: number) =>
    n < r.draw ? 0 : 1 + (r.every ? Math.floor((n - r.draw) / r.every) : 0);
  const random = new Map<(typeof rewards)[number], ReturnType<typeof compileTransitions>>();
  for (const reward of rewards) {
    if (!reward.target.startsWith("lot:")) continue;
    const mass = new Map<number, number>();
    const give = (key: string, weight: number) => {
      const i = active.findIndex((t) => t.key === key);
      if (weight > 0 && Number.isFinite(weight)) add(mass, i < 0 ? 0 : space.strides[i], weight);
    };
    if (reward.target === "lot:custom" || reward.target.startsWith("lot:ticket:")) {
      for (const [key, weight] of Object.entries(reward.weights ?? {})) give(key, weight);
    } else {
      for (const lot of gachaDrawTables(item, option).ordinary) {
        const total = lot.prizes.reduce((s, x) => s + x.weight, 0);
        for (const { prize, weight } of lot.prizes) {
          if (reward.target === "lot:pickup" && !prize.pickup) continue;
          if (reward.target === "lot:member" && (prize.kind !== "member" || cardRarityName(prize.rarity) !== "SSR"))
            continue;
          if (reward.target === "lot:support" && (prize.kind !== "support" || cardRarityName(prize.rarity) !== "SSR"))
            continue;
          give(prize.key, (lot.weight * weight) / total);
        }
      }
    }
    const transitions = compileTransitions(space, mass);
    if (!transitions.length) return result("unsupported");
    random.set(reward, transitions);
  }
  const bonus = (r: (typeof rewards)[number], amount: number) => {
    if (r.target === "points") {
      points += amount;
      return true;
    }
    const transitions = random.get(r);
    if (transitions) {
      work += states * amount * transitions.length;
      if (work > MAX_TRANSITIONS) return false;
      for (let n = 0; n < amount; n++) {
        next.fill(0);
        for (let s = 0; s < states; s++)
          if (live[s]) for (const { dest, p } of transitions) next[dest[s]] += live[s] * p || Number.MIN_VALUE;
        [live, next] = [next, live];
      }
    } else {
      const i = active.findIndex((t) => t.key === r.target);
      if (i < 0) return true;
      granted.set(r.target, (granted.get(r.target) ?? 0) + amount);
      const dest = space.after(Math.min(need[i], amount) * space.strides[i]);
      apply((s) => dest[s]);
    }
    return true;
  };
  const pending = (r: (typeof rewards)[number], earnedSeals: number) => {
    if (r.counter === "seals" && !earnedSeals) return false;
    if ((r.counter === "seals" ? seals : draws) >= r.draw && !r.every) return false;
    if (r.target.startsWith("lot:")) return true;
    if (r.target === "points") return points < maxPoints;
    const i = active.findIndex((t) => t.key === r.target);
    return i >= 0 && (granted.get(r.target) ?? 0) < need[i];
  };
  let impossible = false,
    day = 0;
  const usage = new Map<string, { count: number; day: number; today: number }>();
  for (const reward of rewards) if (reward.draw === 0 && !bonus(reward, reward.amount)) return result("bounded");
  survival = 0;
  for (let i = 0; i < states; i++) {
    if (required[i] <= points) {
      completed += live[i];
      live[i] = 0;
    } else survival += live[i];
  }
  if (survival <= 0.05) p95 = [];
  if (!survival) {
    mean = [];
    return result("complete");
  }
  for (let use = 0; use < MAX_USES; use++) {
    const run = runs[0],
      product = run?.option ?? option,
      id = String(product.id);
    const previous = usage.get(id);
    const used = previous?.count ?? 0;
    const limit = useLimitOf(product);
    const daily = Number(product.resetType) === 2;
    if (limit && daily && previous?.day === day && previous.today >= limit) day++;
    if (limit && daily && days === undefined) return result("unsupported");
    if (days !== undefined && day >= days) return result(completed ? "limited" : "unreachable");
    const chargeKey = id + "/" + day;
    if (limit && used >= limit && !daily) return result(completed ? "limited" : "unreachable");
    if (!laws.has(id)) laws.set(id, distribution(item, product, space, active));
    const law = laws.get(id);
    if (!law) return result("unsupported");
    const { count, paid } = law;
    const perUse = Number(product.gachaPoint) || 0;
    const price = gachaUsePrice(product, used);
    const earnedSeals = price > 0 && sealProducts.has(id) ? count : 0;
    const addCharge = (map: Map<string, ForecastCharge>, uses: number, cost: number) => {
      const row = map.get(chargeKey) ?? { product: id, day, uses: 0, cost: 0, draws: 0, paid };
      row.uses += uses;
      row.cost += cost;
      row.draws += count * uses;
      map.set(chargeKey, row);
    };
    if (!mean && !impossible && !run && !limit && (!perUse || points >= maxPoints)) {
      const tail = tailUses(live, required, points, law.transitions);
      // Future grants can only shorten the no-bonus tail. Bound the residual in both units.
      if (rewards.some((reward) => pending(reward, earnedSeals))) {
        if (tail * Math.max(count, price, 1) < 1e-9) mean = copy(expected);
      } else if (!Number.isFinite(tail)) impossible = true;
      else {
        const full = gachaUsePrice(product, 1);
        const totals = new Map(copy(expected).map((x) => [x.product + "/" + x.day, x]));
        addCharge(totals, tail, tail * full + survival * (price - full));
        mean = copy(totals);
      }
    }
    if (mean && p95) return result("complete");
    if (impossible && (p95 || (!completed && live[0] === 1 && law.transitions.every((t) => t.dest[0] === 0))))
      return result("unreachable");
    work += law.work;
    if (work > MAX_TRANSITIONS) return result("bounded");
    usage.set(id, { count: used + 1, day, today: previous?.day === day ? previous.today + 1 : 1 });
    addCharge(costs, 1, price);
    addCharge(expected, survival, survival * price);
    if (run && !--run.left) runs.shift();
    for (const stage of law.stages)
      for (let j = 0; j < stage.draws; j++) {
        next.fill(0);
        for (let s = 0; s < states; s++)
          if (live[s]) for (const { dest, p } of stage.transitions) next[dest[s]] += live[s] * p || Number.MIN_VALUE;
        [live, next] = [next, live];
      }
    points += perUse;
    for (const r of rewards) {
      const before = r.counter === "seals" ? seals : draws;
      const advance = r.counter === "seals" ? earnedSeals : count;
      const amount = (occurrences(r, before + advance) - occurrences(r, before)) * r.amount;
      if (!amount) continue;
      if (!bonus(r, amount)) return result("bounded");
    }
    draws += count;
    seals += earnedSeals;
    survival = 0;
    for (let s = 0; s < states; s++) {
      if (required[s] <= points) {
        completed += live[s];
        live[s] = 0;
      } else survival += live[s];
    }
    if (!p95 && (survival <= 0.05 || completed >= 0.95)) p95 = copy(costs);
    if (!survival) {
      completed = 1;
      mean = copy(expected);
      return result("complete");
    }
  }
  return result("bounded");
}
