// L3 — GEB
// Input: Pool and game-data source identity, repeated product, desired/owned card counts and remaining exchange prices.
// Output: Unconditional mean and first 95% stopping point at product boundaries, in draws and product currency.
// Pos: [Map](L2-2.md); recruitment target forecasts.
// Effects/Dependencies: Pure calculation over the simulator's ordinary and guaranteed lot tables.
import { cardRarityAtLeast } from "./card-rarity";
import { drawCountOf, gachaDrawTables, gachaUsePrice, useLimitOf } from "./gacha-simulation";

type Row = Record<string, unknown>;
type DrawTables = ReturnType<typeof gachaDrawTables>;

export interface ForecastSource {
  server: string;
  release?: string;
  sourceId?: string;
}

// Rebuilding a catalog can create another release of the same game master. These sources award
// birthday picks for stickers/materials; member copies use the separate gacha points.
const birthdayPickSources = new Map([
  ["r-4d2c0092692b9c499e95", "v104-c3ca45666d84-16db79ec5c9f-m2bd250492443-n5c77f3eb"],
  ["r-b603f13ae156ed1b0c78", "v104-c3ca45666d84-8eac7a90c7b8-m4c54a6ed0035-n5c77f3eb"],
]);
const verifiedPickSources = new Set(birthdayPickSources.values());
// In this master, bonuses 9/10 grant item 3000002. Exchange 38 grants items and stickers.
const verifiedBirthday25Source = "v104-c3ca45666d84-4e05435a7a03-m1a0fa78040a5-n5c77f3eb";
const birthdayProducts = [["4", 1], ["5", 10], ["21", 1], ["3", 10]] as const;
const birthdayPickPools = new Map<string, { target: string; groups: number[] }>([
  ["11", { target: "member:64", groups: [1, 2, 1, 2] }],
  ["15", { target: "member:71", groups: [3, 4, 3, 4] }],
  ["22", { target: "member:75", groups: [7, 8, 7, 8] }],
  ["25", { target: "member:82", groups: [9, 10, 9, 10] }],
]);

function supportsBonuses(item: Row, option: Row, targets: readonly ForecastTarget[], source?: ForecastSource) {
  const groups = item.bonuses;
  if (groups === undefined || (Array.isArray(groups) && !groups.length)) return true;
  if (!Array.isArray(groups) || source?.server !== "intl" || !source.release) return false;
  const historicalSource = birthdayPickSources.get(source.release);
  const sourceId = source.sourceId ?? historicalSource;
  if (!sourceId || (!verifiedPickSources.has(sourceId) &&
      !(String(item.id) === "25" && sourceId === verifiedBirthday25Source))) return false;
  if (historicalSource && sourceId !== historicalSource) return false;
  const products = item.drawOptions;
  if (!Array.isArray(products) || products.length !== birthdayProducts.length) return false;
  const index = products.findIndex((product) => product.id === option.id && product.drawCount === option.drawCount);
  const product = birthdayProducts[index];
  const pool = birthdayPickPools.get(String(item.id));
  return (
    pool !== undefined &&
    product !== undefined &&
    product[0] === option.id &&
    product[1] === option.drawCount &&
    groups.length === pool.groups.length &&
    pool.groups.every((group, index) => group === groups[index]) &&
    targets.every((target) => target.key === pool.target)
  );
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
    mass > 0 ? { p: mass / total, dest: space.after(gain) } : null).filter((t) => t !== null);
}

/** Save points and exchange only when all remaining copies can be bought at once. */
export function forecastGacha(
  item: Row,
  option: Row,
  targets: readonly ForecastTarget[],
  source?: ForecastSource,
): ForecastResult {
  const size = drawCountOf(option);
  function result(
    status: ForecastResult["status"],
    uses = 0,
    probability: number | null = null,
    mean: number | null = null,
    p95: number | null = null,
  ): ForecastResult {
    const cost = (n: number | null) =>
      n === null ? null : n === 0 ? 0 : gachaUsePrice(option, 0) + (n - 1) * gachaUsePrice(option, 1);
    return {
      status,
      meanDraws: mean === null ? null : mean * size,
      p95Draws: p95 === null ? null : p95 * size,
      meanCost: cost(mean),
      p95Cost: cost(p95),
      checkedDraws: uses * size,
      completionProbability: probability,
    };
  }
  if (
    new Set(targets.map((t) => t.key)).size !== targets.length ||
    targets.some(
      (t) =>
        !nonnegativeInteger(t.wanted) ||
        !nonnegativeInteger(t.owned) ||
        t.exchangeCosts?.some((price) => !nonnegativeInteger(price)),
    )
  )
    return result("unsupported");
  const active = targets.filter((t) => t.wanted > t.owned);
  const need = active.map((t) => t.wanted - t.owned);
  if (!active.length) return result("complete", 0, 1, 0, 0);
  const tables = gachaDrawTables(item, option);
  if (
    !tables.ordinary.length ||
    option.guaranteedNew ||
    Number(item.pickUpSelectCount) > 0 ||
    !supportsBonuses(item, option, targets, source) ||
    (Array.isArray(item.ceilings) && item.ceilings.length > 0) ||
    (Number(option.guaranteedCount) > 0 &&
      (!tables.guarantee || !tables.ensured.length || !["slot", "redraw"].includes(String(item.guaranteeRule))))
  )
    return result("unsupported");
  const states = need.reduce((n, count) => n * (count + 1), 1);
  const redraw = !!tables.guarantee && item.guaranteeRule === "redraw";
  if (states > (redraw ? MAX_REDRAW_STATES : FORECAST_MAX_STATES) || size > MAX_PRODUCT_SIZE) return result("bounded");
  const space = countSpace(need, states);
  const product = productLaw(tables, space, active, size, redraw);
  if (!product) return result("unsupported");
  const transitions = compileTransitions(space, product.law);
  if (!transitions.length) return result("unsupported");

  const prices = active.map((t, i) => {
    const cumulative = [0];
    for (const price of (t.exchangeCosts ?? []).slice(0, need[i]))
      cumulative.push(cumulative[cumulative.length - 1]! + price);
    return cumulative;
  });
  const required = Float64Array.from({ length: states }, (_, state) =>
    prices.reduce((sum, price, i) => sum + (price[need[i]! - space.digits[i]![state]!] ?? Infinity), 0),
  );
  if (required[0] === 0) return result("complete", 0, 1, 0, 0);
  const points = Number(option.gachaPoint) || 0;
  const lastBudget = points > 0 ? required.reduce((max, v) => (Number.isFinite(v) ? Math.max(max, v) : max), 0) : 0;
  const stableAt = points > 0 ? Math.ceil(lastBudget / points) : 0;
  // After the last exchange threshold, a non-self transition always increases the count state.
  // Solve the remaining mean exactly by backward substitution, including the self-loop waiting time.
  const remaining = new Float64Array(states);
  for (let s = states - 1; s >= 0; s--) {
    if (required[s]! <= lastBudget) continue;
    let advance = 0,
      future = 0;
    for (const { p, dest } of transitions) {
      const next = dest[s]!;
      if (s === next) continue;
      advance += p;
      future += p * remaining[next]!;
    }
    remaining[s] = advance > 0 ? (1 + future) / advance : Infinity;
  }
  if (!Number.isFinite(remaining[0])) return result("unreachable", 0, 0);

  let live = new Float64Array(states),
    survival = 1,
    meanSoFar = 0,
    completed = 0;
  live[0] = 1;
  let mean: number | null = null,
    p95: number | null = null;
  const limit = useLimitOf(option);
  // Fixed slots can be advanced separately. Redemption is tested only after the last slot.
  const slotWork = product.stages.reduce((sum, { draws, chances }) => sum + draws * chances.size, 0);
  const stages = slotWork > 0 && slotWork < transitions.length
    ? product.stages.map(({ draws, chances }) => ({ draws, transitions: compileTransitions(space, chances) }))
    : [{ draws: 1, transitions }];
  const workPerUse = states * stages.reduce((sum, stage) => sum + stage.draws * stage.transitions.length, 0);
  const maxUses = Math.min(MAX_USES, Math.max(1, Math.floor(MAX_TRANSITIONS / workPerUse)));
  let next = new Float64Array(states);
  for (let use = 0; ; use++) {
    if (survival === 0) return result("complete", use, 1, meanSoFar, p95);
    if (limit && use === limit)
      return result(completed > 0 ? "limited" : "unreachable", use, Math.min(1, completed), null, p95);
    if (!limit && use === stableAt) {
      mean = meanSoFar;
      for (let s = 0; s < states; s++) if (live[s]! > 0) mean += live[s]! * remaining[s]!;
    }
    if (mean !== null && p95 !== null) return result("complete", use, Math.min(1, completed), mean, p95);
    if (use === maxUses) return result("bounded", use, Math.min(1, completed), mean, p95);
    meanSoFar += survival;
    for (const stage of stages) {
      for (let draw = 0; draw < stage.draws; draw++) {
        next.fill(0);
        for (let s = 0; s < states; s++) {
          if (live[s] === 0) continue;
          for (const { p, dest } of stage.transitions) next[dest[s]!]! += (live[s]! * p) || Number.MIN_VALUE;
        }
        [live, next] = [next, live];
      }
    }
    const budget = (use + 1) * points;
    survival = 0;
    for (let s = 0; s < states; s++) {
      if (required[s]! <= budget) {
        completed += live[s]!;
        live[s] = 0;
      } else survival += live[s]!;
    }
    if (p95 === null && (survival <= 0.05 || completed >= 0.95)) p95 = use + 1;
  }
}
