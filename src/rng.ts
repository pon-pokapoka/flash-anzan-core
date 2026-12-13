/**
 * Seeded, deterministic pseudo-random numbers.
 *
 * Every game run derives all of its randomness from one seed, so a run can
 * be replayed exactly on any JavaScript engine. The algorithm is fixed;
 * changing it breaks every stored replay.
 *
 * - Seed key: `"n:" + String(seed)` for numbers, `"s:" + seed` for strings.
 *   Strings compare by exact UTF-16 code units with no Unicode
 *   normalisation: normalise seeds taken from users before passing them.
 * - State: a cyrb128-style 128-bit hash of the key's UTF-16 code units.
 * - Stream: sfc32 on that state, with the first 12 outputs discarded.
 * - `fork(label)`: the state from hashing `"f:" + label`, seeded with the
 *   parent's seed words, so it ignores how much the parent has drawn.
 *
 * It is not cryptographically secure and must not be used for secrets.
 */

/** The longest string seed or fork label accepted, in UTF-16 code units. */
export const MAX_SEED_LENGTH = 1024;

export interface Rng {
  /** A uniform integer in [0, 2^32). */
  nextUint32(): number;
  /** A uniform float in [0, 1), with 32 bits of resolution. */
  next(): number;
  /**
   * A uniform integer in [min, max], both inclusive. Both must be safe
   * integers, and the range may hold at most 2^32 values.
   * @throws {RangeError} for any other bounds.
   */
  int(min: number, max: number): number;
  /**
   * A uniformly chosen element of a non-empty array.
   * @throws {RangeError} for an empty array.
   */
  pick<T>(items: readonly T[]): T;
  /** A uniformly shuffled copy of the array; the input is not changed. */
  shuffle<T>(items: readonly T[]): T[];
  /**
   * An independent stream derived from this one's seed and `label`.
   * The same seed and label always give the same stream, however much this
   * stream has drawn: forking one label twice returns the same stream, so
   * use a distinct label for every sub-stream (e.g. `round-3`, not `round`).
   * @throws {TypeError} when `label` is not a string.
   * @throws {RangeError} when it is longer than {@link MAX_SEED_LENGTH}.
   */
  fork(label: string): Rng;
}

type Words = readonly [number, number, number, number];

const ROOT: Words = [1779033703, 3144134277, 1013904242, 2773480762];
const WARM_UP = 12;
const TWO_POW_32 = 2 ** 32;

function hash128(str: string, init: Words): Words {
  let [h1, h2, h3, h4] = init;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

function checkLength(str: string, what: string): void {
  if (str.length > MAX_SEED_LENGTH) {
    throw new RangeError(`${what} is longer than ${String(MAX_SEED_LENGTH)} characters`);
  }
}

function seedKey(seed: unknown): string {
  if (typeof seed === 'number') {
    if (!Number.isSafeInteger(seed)) {
      throw new RangeError('A number seed must be a safe integer');
    }
    return `n:${String(seed)}`;
  }
  if (typeof seed === 'string') {
    checkLength(seed, 'The seed');
    return `s:${seed}`;
  }
  throw new TypeError('The seed must be a number or a string');
}

function fromWords(seedWords: Words): Rng {
  let [a, b, c, d] = seedWords;

  const nextUint32 = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };

  for (let i = 0; i < WARM_UP; i++) nextUint32();

  const int = (min: number, max: number): number => {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
      throw new RangeError('int(min, max) needs safe integers with min <= max');
    }
    const span = max - min + 1;
    if (span > TWO_POW_32) {
      throw new RangeError('int(min, max) supports at most 2^32 values');
    }
    // Rejection sampling removes modulo bias. Fewer than half of all
    // draws are rejected for any span, so this ends after about two draws.
    const limit = TWO_POW_32 - (TWO_POW_32 % span);
    let u = nextUint32();
    while (u >= limit) u = nextUint32();
    return min + (u % span);
  };

  return {
    nextUint32,
    next: () => nextUint32() / TWO_POW_32,
    int,
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError('pick() needs a non-empty array');
      return items[int(0, items.length - 1)] as T;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j] as T, out[i] as T];
      }
      return out;
    },
    fork(label: string): Rng {
      if (typeof label !== 'string') throw new TypeError('A fork label must be a string');
      checkLength(label, 'The fork label');
      return fromWords(hash128(`f:${label}`, seedWords));
    },
  };
}

/**
 * A deterministic random stream for `seed`.
 * @throws {TypeError} when `seed` is neither a number nor a string.
 * @throws {RangeError} for a number that is not a safe integer, or a string
 *   longer than {@link MAX_SEED_LENGTH}.
 */
export function createRng(seed: number | string): Rng {
  return fromWords(hash128(seedKey(seed), ROOT));
}
