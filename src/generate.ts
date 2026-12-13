/**
 * Number sources and sequence generation.
 *
 * Options may come from untrusted input (URLs, save files, replay codes),
 * so every field is checked at run time and all work is bounded by the
 * caps below. Generation is deterministic: the same options and Rng state
 * give the same terms on every engine. The order in which the Rng is used
 * is part of the replay format:
 *   for each term i:
 *     if subtraction is set and i > 0: one `next()` decides whether to
 *       try subtracting; a subtraction with no candidate adds instead;
 *     then one draw picks the value (see `drawRange` and `PoolPicker`).
 *   A subtracted term is never 0.
 */
import { ConfigError } from './errors.js';
import type { Rng } from './rng.js';

/** The most terms in one sequence. */
export const MAX_COUNT = 1000;
/** The most values in a pool, and the most excluded values. */
export const MAX_POOL_SIZE = 10_000;
/** The most digits for a `digits` source. */
export const MAX_DIGITS = 12;
/** The largest value any source may produce. */
export const MAX_VALUE = 10 ** MAX_DIGITS - 1;
/** The largest sum of pool weights. */
export const MAX_WEIGHT_TOTAL = 2 ** 32;

/** n-digit numbers with no leading zero (digits 1 gives 1–9). */
export interface DigitsSource {
  readonly kind: 'digits';
  readonly digits: number;
}

/** Every integer from min to max, inclusive. */
export interface RangeSource {
  readonly kind: 'range';
  readonly min: number;
  readonly max: number;
}

/**
 * An explicit list of values, which may have gaps (e.g. only the values a
 * variant has pictures for). Optional positive integer weights, one per
 * value, make some values more likely. The list's order does not matter.
 */
export interface PoolSource {
  readonly kind: 'pool';
  readonly values: readonly number[];
  readonly weights?: readonly number[];
}

export type NumberSource = DigitsSource | RangeSource | PoolSource;

export interface SubtractionOptions {
  /** The chance, from 0 to 1, that a term after the first is subtracted. */
  readonly probability: number;
  /** Let the running total go below zero. Default: false. */
  readonly allowNegativeTotal?: boolean;
}

export interface SequenceOptions {
  readonly source: NumberSource;
  /** How many terms, 1 to {@link MAX_COUNT}. */
  readonly count: number;
  /** No value directly follows itself. */
  readonly noAdjacentRepeat?: boolean;
  /** No value appears twice. */
  readonly distinct?: boolean;
  /** Values that never appear (at most {@link MAX_POOL_SIZE}). */
  readonly exclude?: readonly number[];
  /** Subtract some terms. The first term is always added. */
  readonly subtraction?: SubtractionOptions;
}

/** One flashed number: its value, and whether it is added or subtracted. */
export interface Term {
  readonly value: number;
  readonly sign: 1 | -1;
}

const TWO_POW_32 = 2 ** 32;
const TWO_POW_53 = 2 ** 53;

const invalid = (message: string): ConfigError => new ConfigError('invalid', message);
const unsatisfiable = (message: string): ConfigError => new ConfigError('unsatisfiable', message);

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** An own property only, so a polluted prototype cannot supply options. */
const get = (x: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(x, key) ? x[key] : undefined;

function intIn(x: unknown, min: number, max: number, what: string): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < min || x > max) {
    throw invalid(`${what} must be an integer from ${String(min)} to ${String(max)}`);
  }
  return x;
}

function optionalBoolean(x: unknown, what: string): boolean {
  if (x === undefined) return false;
  if (typeof x !== 'boolean') throw invalid(`${what} must be a boolean`);
  return x;
}

function intArray(x: unknown, min: number, max: number, what: string): number[] {
  if (!Array.isArray(x)) throw invalid(`${what} must be an array`);
  if (x.length > MAX_POOL_SIZE) {
    throw invalid(`${what} may hold at most ${String(MAX_POOL_SIZE)} values`);
  }
  // An indexed loop, not map(): holes read as undefined and are rejected,
  // and no subclass or own `map` gets to run.
  const length = x.length;
  const out: number[] = [];
  for (let i = 0; i < length; i++) out.push(intIn(x[i], min, max, `${what}[${String(i)}]`));
  return out;
}

/** A source checked and reduced to a contiguous range or a weighted pool. */
type Space =
  | { readonly kind: 'range'; readonly lo: number; readonly hi: number }
  | { readonly kind: 'pool'; readonly entries: readonly PoolEntry[] };

interface PoolEntry {
  readonly value: number;
  readonly weight: number;
}

function readSource(x: unknown): Space {
  if (!isRecord(x)) throw invalid('source must be an object');
  switch (get(x, 'kind')) {
    case 'digits': {
      const digits = intIn(get(x, 'digits'), 1, MAX_DIGITS, 'digits');
      return { kind: 'range', lo: digits === 1 ? 1 : 10 ** (digits - 1), hi: 10 ** digits - 1 };
    }
    case 'range': {
      const lo = intIn(get(x, 'min'), 0, MAX_VALUE, 'min');
      const hi = intIn(get(x, 'max'), 0, MAX_VALUE, 'max');
      if (lo > hi) throw invalid('min must not exceed max');
      return { kind: 'range', lo, hi };
    }
    case 'pool': {
      const values = intArray(get(x, 'values'), 0, MAX_VALUE, 'values');
      if (values.length === 0) throw invalid('values must not be empty');
      if (new Set(values).size !== values.length) throw invalid('values must be unique');
      let weights: number[];
      if (get(x, 'weights') === undefined) {
        weights = values.map(() => 1);
      } else {
        weights = intArray(get(x, 'weights'), 1, MAX_WEIGHT_TOTAL, 'weights');
        if (weights.length !== values.length) {
          throw invalid('weights must have one entry per value');
        }
        if (weights.reduce((a, b) => a + b, 0) > MAX_WEIGHT_TOTAL) {
          throw invalid(`weights must sum to at most ${String(MAX_WEIGHT_TOTAL)}`);
        }
      }
      const entries = values.map((value, i) => ({ value, weight: weights[i] ?? 1 }));
      entries.sort((a, b) => a.value - b.value);
      return { kind: 'pool', entries };
    }
    default:
      throw invalid('source.kind must be "digits", "range" or "pool"');
  }
}

interface Plan {
  readonly space: Space;
  readonly count: number;
  readonly noAdjacentRepeat: boolean;
  readonly distinct: boolean;
  /** Excluded values inside the source, ascending, unique. */
  readonly excluded: readonly number[];
  readonly subtraction: { readonly probability: number; readonly allowNegative: boolean } | null;
}

function readOptions(x: unknown): Plan {
  if (!isRecord(x)) throw invalid('options must be an object');
  const space = readSource(get(x, 'source'));
  const count = intIn(get(x, 'count'), 1, MAX_COUNT, 'count');
  const noAdjacentRepeat = optionalBoolean(get(x, 'noAdjacentRepeat'), 'noAdjacentRepeat');
  const distinct = optionalBoolean(get(x, 'distinct'), 'distinct');
  const exclude =
    get(x, 'exclude') === undefined
      ? []
      : intArray(get(x, 'exclude'), -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 'exclude');

  let subtraction: Plan['subtraction'] = null;
  if (get(x, 'subtraction') !== undefined) {
    const s = get(x, 'subtraction');
    if (!isRecord(s)) throw invalid('subtraction must be an object');
    const p = get(s, 'probability');
    if (typeof p !== 'number' || !(p >= 0 && p <= 1)) {
      throw invalid('subtraction.probability must be a number from 0 to 1');
    }
    subtraction = {
      probability: p,
      allowNegative: optionalBoolean(
        get(s, 'allowNegativeTotal'),
        'subtraction.allowNegativeTotal',
      ),
    };
  }

  const poolValues =
    space.kind === 'pool' ? new Set(space.entries.map((e) => e.value)) : new Set<number>();
  const inSource = (v: number): boolean =>
    space.kind === 'range' ? v >= space.lo && v <= space.hi : poolValues.has(v);
  const excluded = [...new Set(exclude.filter(inSource))].sort((a, b) => a - b);

  const available =
    space.kind === 'range'
      ? space.hi - space.lo + 1 - excluded.length
      : space.entries.length - excluded.length;
  if (available === 0) throw unsatisfiable('every value of the source is excluded');
  if (distinct && available < count) {
    throw unsatisfiable(
      `${String(count)} distinct values requested, but the source has ${String(available)}`,
    );
  }
  if (noAdjacentRepeat && count > 1 && available < 2) {
    throw unsatisfiable('noAdjacentRepeat needs at least two available values');
  }

  return { space, count, noAdjacentRepeat, distinct, excluded, subtraction };
}

/** A uniform integer in [0, span) for any span up to 2^53. */
function uniformBelow(rng: Rng, span: number): number {
  if (span <= TWO_POW_32) return rng.int(0, span - 1);
  // Two draws give 53 bits: 21 high bits, then 32 low bits. Rejection
  // keeps it unbiased; with spans up to MAX_VALUE it almost never rejects.
  const limit = TWO_POW_53 - (TWO_POW_53 % span);
  for (;;) {
    const x = (rng.nextUint32() >>> 11) * TWO_POW_32 + rng.nextUint32();
    if (x < limit) return x % span;
  }
}

/** How many entries of an ascending array are <= v. */
function countAtMost(sorted: readonly number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const m = sorted[mid];
    if (m !== undefined && m <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * A uniform value in [lo, hi] that is in neither ascending list. The lists
 * must be disjoint. Draws k, then binary-searches for the k-th allowed
 * value: no retries, O(log) work per step.
 */
function drawRange(
  rng: Rng,
  lo: number,
  hi: number,
  a: readonly number[],
  b: readonly number[],
): number | undefined {
  if (hi < lo) return undefined;
  const a0 = countAtMost(a, lo - 1);
  const b0 = countAtMost(b, lo - 1);
  const allowedUpTo = (v: number): number =>
    v - lo + 1 - (countAtMost(a, v) - a0) - (countAtMost(b, v) - b0);
  const allowed = allowedUpTo(hi);
  if (allowed <= 0) return undefined;
  const k = uniformBelow(rng, allowed) + 1;
  // The smallest v with k allowed values in [lo, v] is itself allowed.
  let l = lo;
  let h = hi;
  while (l < h) {
    const mid = l + Math.floor((h - l) / 2);
    if (allowedUpTo(mid) >= k) h = mid;
    else l = mid + 1;
  }
  return l;
}

/**
 * Weighted picks from a pool sorted by value, in O(log n) each: a Fenwick
 * tree holds the current weights (0 for excluded and used values).
 */
class PoolPicker {
  private readonly values: number[];
  private readonly weights: number[];
  private readonly tree: number[];

  constructor(entries: readonly PoolEntry[], excluded: ReadonlySet<number>) {
    this.values = entries.map((e) => e.value);
    this.weights = entries.map(() => 0);
    this.tree = new Array<number>(entries.length + 1).fill(0);
    entries.forEach((e, i) => {
      if (!excluded.has(e.value)) this.setWeight(i, e.weight);
    });
  }

  /** The index of `value`, which must be in the pool. */
  indexOf(value: number): number {
    return countAtMost(this.values, value) - 1;
  }

  weightAt(i: number): number {
    return this.weights[i] ?? 0;
  }

  setWeight(i: number, weight: number): void {
    const delta = weight - this.weightAt(i);
    this.weights[i] = weight;
    for (let j = i + 1; j < this.tree.length; j += j & -j) {
      this.tree[j] = (this.tree[j] ?? 0) + delta;
    }
  }

  /** The total weight of the first n entries. */
  private prefix(n: number): number {
    let sum = 0;
    for (let j = n; j > 0; j -= j & -j) sum += this.tree[j] ?? 0;
    return sum;
  }

  /** A weighted pick among values in [floor, cap], or undefined if none. */
  pick(rng: Rng, floor: number, cap: number): number | undefined {
    const from = countAtMost(this.values, floor - 1);
    const to = countAtMost(this.values, cap);
    const before = this.prefix(from);
    const total = this.prefix(to) - before;
    if (total <= 0) return undefined;
    // Find the entry whose cumulative weight first exceeds r.
    let r = before + rng.int(0, total - 1);
    let pos = 0;
    for (let step = 1 << Math.floor(Math.log2(this.tree.length)); step > 0; step >>= 1) {
      const next = pos + step;
      const t = this.tree[next];
      if (t !== undefined && next < this.tree.length && t <= r) {
        pos = next;
        r -= t;
      }
    }
    return this.values[pos];
  }
}

function insertSorted(sorted: number[], v: number): void {
  sorted.splice(countAtMost(sorted, v), 0, v);
}

/**
 * Generates `options.count` terms from `options.source`, honouring every
 * constraint, using only `rng` for randomness.
 * @throws {ConfigError} `invalid` for malformed options, `unsatisfiable`
 *   when the constraints cannot all hold.
 */
export function generateSequence(options: SequenceOptions, rng: Rng): Term[] {
  const plan = readOptions(options);
  const { space, excluded } = plan;
  const pool = space.kind === 'pool' ? new PoolPicker(space.entries, new Set(excluded)) : null;
  const [lo, hi] = space.kind === 'range' ? [space.lo, space.hi] : [0, -1];
  const used: number[] = []; // ascending; only kept when distinct (range sources)
  const terms: Term[] = [];
  let prev: number | undefined;
  let sum = 0;

  const draw = (floor: number, cap: number): number | undefined => {
    if (pool !== null) {
      // Hide the previous value for this one draw.
      const hidden = plan.noAdjacentRepeat && prev !== undefined ? pool.indexOf(prev) : -1;
      const weight = hidden >= 0 ? pool.weightAt(hidden) : 0;
      if (weight > 0) pool.setWeight(hidden, 0);
      const value = pool.pick(rng, floor, cap);
      if (weight > 0) pool.setWeight(hidden, weight);
      return value;
    }
    // drawRange needs disjoint lists: drawn values are never excluded.
    let dynamic: readonly number[] = plan.distinct ? used : [];
    if (plan.noAdjacentRepeat && !plan.distinct && prev !== undefined) dynamic = [prev];
    return drawRange(rng, Math.max(lo, floor), Math.min(hi, cap), excluded, dynamic);
  };

  for (let i = 0; i < plan.count; i++) {
    let value: number | undefined;
    let sign: 1 | -1 = 1;
    const sub = plan.subtraction;
    if (sub !== null && i > 0 && rng.next() < sub.probability) {
      value = draw(1, sub.allowNegative ? MAX_VALUE : sum);
      if (value !== undefined) sign = -1;
    }
    value ??= draw(0, MAX_VALUE);
    /* v8 ignore next 3 */
    if (value === undefined) {
      throw new Error('unreachable: feasibility was checked up front');
    }
    terms.push({ value, sign });
    sum += sign * value;
    prev = value;
    if (plan.distinct) {
      if (pool !== null) pool.setWeight(pool.indexOf(value), 0);
      else insertSorted(used, value);
    }
  }
  return terms;
}
