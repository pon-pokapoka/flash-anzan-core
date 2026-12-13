import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRng, MAX_SEED_LENGTH } from '../src/rng.js';

/*
 * Independent reference for the documented algorithm, in BigInt so it shares
 * no 32-bit tricks with the implementation:
 *   seed key  = "n:" + String(seed) for numbers, "s:" + seed for strings
 *   state     = hash128(key, ROOT)             (cyrb128-style, UTF-16 units)
 *   fork(l)   = hash128("f:" + l, parent's seed words)
 *   stream    = sfc32(state), first 12 outputs discarded
 */
const M = 0xffffffffn;
const ROOT = [1779033703n, 3144134277n, 1013904242n, 2773480762n] as const;
const K = [597399067n, 2869860233n, 951274213n, 2716044179n] as const;
type Words = readonly [bigint, bigint, bigint, bigint];

const mul = (a: bigint, b: bigint): bigint => (a * b) & M;

function refHash(str: string, init: Words): Words {
  let [h1, h2, h3, h4] = init;
  for (let i = 0; i < str.length; i++) {
    const k = BigInt(str.charCodeAt(i));
    h1 = h2 ^ mul(h1 ^ k, K[0]);
    h2 = h3 ^ mul(h2 ^ k, K[1]);
    h3 = h4 ^ mul(h3 ^ k, K[2]);
    h4 = h1 ^ mul(h4 ^ k, K[3]);
  }
  h1 = mul(h3 ^ (h1 >> 18n), K[0]);
  h2 = mul(h4 ^ (h2 >> 22n), K[1]);
  h3 = mul(h1 ^ (h3 >> 17n), K[2]);
  h4 = mul(h2 ^ (h4 >> 19n), K[3]);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1, h2, h3, h4];
}

function refStream(words: Words, n: number): number[] {
  let [a, b, c, d] = words;
  const out: number[] = [];
  for (let i = 0; i < 12 + n; i++) {
    const t = (a + b + d) & M;
    d = (d + 1n) & M;
    a = b ^ (b >> 9n);
    b = (c + (c << 3n)) & M;
    c = ((c << 21n) | (c >> 11n)) & M;
    c = (c + t) & M;
    if (i >= 12) out.push(Number(t));
  }
  return out;
}

const refKey = (seed: number | string): string =>
  typeof seed === 'number' ? `n:${String(seed)}` : `s:${seed}`;

/* Reference int and shuffle on a raw uint32 stream, per the documented rules. */
function refInt(next: () => number, min: number, max: number): number {
  const span = BigInt(max - min + 1);
  const limit = 2n ** 32n - (2n ** 32n % span);
  let u = BigInt(next());
  while (u >= limit) u = BigInt(next());
  return min + Number(u % span);
}

function refShuffle<T>(next: () => number, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = refInt(next, 0, i);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function refSource(seed: number | string): () => number {
  const all = refStream(refHash(refKey(seed), ROOT), 400);
  let i = 0;
  return () => {
    const v = all[i++];
    if (v === undefined) throw new Error('reference stream exhausted');
    return v;
  };
}

const draws = (rng: { nextUint32(): number }, n: number): number[] =>
  Array.from({ length: n }, () => rng.nextUint32());

describe('createRng', () => {
  it.each([0, 1, -42, 2 ** 53 - 1, '', 'messier', 'ｆｌａｓｈ', '🌌'])(
    'matches the reference algorithm for seed %j',
    (seed) => {
      const expected = refStream(refHash(refKey(seed), ROOT), 200);
      expect(draws(createRng(seed), 200)).toEqual(expected);
    },
  );

  it('treats -0 like 0', () => {
    expect(draws(createRng(-0), 8)).toEqual(draws(createRng(0), 8));
  });

  it('gives the same stream for the same seed', () => {
    expect(draws(createRng('abc'), 1000)).toEqual(draws(createRng('abc'), 1000));
  });

  it('distinguishes number and string seeds', () => {
    expect(draws(createRng(1), 8)).not.toEqual(draws(createRng('1'), 8));
  });

  it.each([Number.NaN, Infinity, 1.5, 2 ** 53, -(2 ** 53)])('rejects number seed %s', (seed) => {
    expect(() => createRng(seed)).toThrow(RangeError);
  });

  it('rejects over-long string seeds', () => {
    expect(() => createRng('x'.repeat(MAX_SEED_LENGTH))).not.toThrow();
    expect(() => createRng('x'.repeat(MAX_SEED_LENGTH + 1))).toThrow(RangeError);
  });

  it('rejects seeds of other types', () => {
    expect(() => createRng({} as unknown as string)).toThrow(TypeError);
  });
});

// Literal outputs. Every stored replay depends on them: a change here is a
// breaking change to the replay format, never a test to update casually.
describe('known-answer vectors', () => {
  it('nextUint32', () => {
    expect(draws(createRng(0), 4)).toEqual([448506859, 3613789443, 3625933366, 1155739929]);
    expect(draws(createRng('flash'), 4)).toEqual([1223075482, 278182437, 3656402999, 3794863428]);
  });

  it('int with a small span', () => {
    const r = createRng('kat');
    expect(Array.from({ length: 8 }, () => r.int(1, 9))).toEqual([7, 2, 4, 3, 1, 2, 8, 9]);
  });

  it('int with a negative min', () => {
    const r = createRng('kat');
    expect(Array.from({ length: 8 }, () => r.int(-5, 5))).toEqual([-2, -1, 3, 5, -2, -1, 0, -4]);
  });

  it('int with a span that rejects about half of all draws', () => {
    // 13 of the underlying draws are rejected while producing these 8.
    const r = createRng('kat');
    expect(Array.from({ length: 8 }, () => r.int(0, 2 ** 31))).toEqual([
      1448353603, 613563816, 341644511, 641591171, 1334748576, 559328369, 1561439696, 752170099,
    ]);
  });

  it('int over all 2^32 values (no rejection)', () => {
    const r = createRng('kat');
    expect([r.int(0, 2 ** 32 - 1), r.int(0, 2 ** 32 - 1)]).toEqual([2301275760, 1448353603]);
  });

  it('shuffle', () => {
    expect(createRng('kat').shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([
      4, 7, 2, 6, 8, 3, 5, 9, 1, 0,
    ]);
  });

  it('pick', () => {
    const r = createRng('kat');
    const items = ['a', 'b', 'c', 'd', 'e'];
    expect(Array.from({ length: 6 }, () => r.pick(items))).toEqual(['a', 'd', 'b', 'b', 'a', 'b']);
  });

  it('next', () => {
    const r = createRng('kat');
    expect([r.next(), r.next()]).toEqual([0.535807516425848, 0.33722110162489116]);
  });

  it('fork', () => {
    expect(draws(createRng('root').fork('sequence'), 4)).toEqual([
      3392671227, 981127435, 3152326683, 4173773099,
    ]);
  });

  it('int and shuffle follow the reference rules', () => {
    for (const [min, max] of [
      [1, 9],
      [-5, 5],
      [0, 2 ** 31],
      [0, 2 ** 32 - 1],
    ] as const) {
      const r = createRng('ref');
      const next = refSource('ref');
      for (let i = 0; i < 20; i++) expect(r.int(min, max)).toBe(refInt(next, min, max));
    }
    const items = Array.from({ length: 30 }, (_, i) => i);
    expect(createRng('ref').shuffle(items)).toEqual(refShuffle(refSource('ref'), items));
  });
});

describe('next', () => {
  it('returns floats in [0, 1)', () => {
    const rng = createRng('next');
    for (let i = 0; i < 10_000; i++) {
      const x = rng.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('is nextUint32 / 2^32', () => {
    const a = createRng(7);
    const b = createRng(7);
    expect(a.next()).toBe(b.nextUint32() / 2 ** 32);
  });
});

describe('int', () => {
  it('covers both bounds', () => {
    const rng = createRng('bounds');
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) seen.add(rng.int(-2, 2));
    expect([...seen].sort((x, y) => x - y)).toEqual([-2, -1, 0, 1, 2]);
  });

  it('returns min when min equals max', () => {
    expect(createRng(3).int(5, 5)).toBe(5);
  });

  it('accepts the widest range of 2^32 values', () => {
    const x = createRng(3).int(0, 2 ** 32 - 1);
    expect(Number.isInteger(x)).toBe(true);
  });

  it.each([
    [2, 1],
    [0.5, 3],
    [0, Number.NaN],
    [0, 2 ** 32],
    [-(2 ** 53), 0],
  ])('rejects int(%s, %s)', (min, max) => {
    expect(() => createRng(1).int(min, max)).toThrow(RangeError);
  });

  it('is roughly uniform (chi-square, 10 bins)', () => {
    const rng = createRng('uniform');
    const n = 100_000;
    const counts = new Array<number>(10).fill(0);
    for (let i = 0; i < n; i++) {
      const v = rng.int(0, 9);
      counts[v] = (counts[v] ?? 0) + 1;
    }
    const expected = n / 10;
    const chi2 = counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    // 9 degrees of freedom: p = 0.001 at 27.88.
    expect(chi2).toBeLessThan(27.88);
  });

  it('stays within bounds for any range and seed', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 20 }),
        fc.integer({ min: -1e9, max: 1e9 }),
        fc.integer({ min: 0, max: 2 ** 32 - 1 }),
        (seed, min, span) => {
          const v = createRng(seed).int(min, min + span);
          return Number.isInteger(v) && v >= min && v <= min + span;
        },
      ),
    );
  });
});

describe('pick', () => {
  it('returns an element of the array', () => {
    const items = ['a', 'b', 'c'] as const;
    const rng = createRng('pick');
    for (let i = 0; i < 100; i++) expect(items).toContain(rng.pick(items));
  });

  it('rejects an empty array', () => {
    expect(() => createRng(1).pick([])).toThrow(RangeError);
  });
});

describe('shuffle', () => {
  it('returns a permutation and leaves the input untouched', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const copy = [...input];
    const out = createRng('shuffle').shuffle(input);
    expect(input).toEqual(copy);
    expect([...out].sort((a, b) => a - b)).toEqual(copy);
  });

  it('reaches every permutation of three items', () => {
    const rng = createRng('perms');
    const seen = new Set<string>();
    for (let i = 0; i < 600; i++) seen.add(rng.shuffle(['a', 'b', 'c']).join(''));
    expect(seen.size).toBe(6);
  });

  it('is deterministic', () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    expect(createRng(9).shuffle(items)).toEqual(createRng(9).shuffle(items));
  });
});

describe('fork', () => {
  it('matches the reference derivation', () => {
    const parentWords = refHash('s:root', ROOT);
    const expected = refStream(refHash('f:sequence', parentWords), 50);
    expect(draws(createRng('root').fork('sequence'), 50)).toEqual(expected);
  });

  it('differs from the parent and between labels', () => {
    const parent = draws(createRng('root'), 8);
    const a = draws(createRng('root').fork('a'), 8);
    const b = draws(createRng('root').fork('b'), 8);
    expect(a).not.toEqual(parent);
    expect(a).not.toEqual(b);
  });

  it('does not depend on how much the parent has drawn', () => {
    const fresh = createRng('root');
    const used = createRng('root');
    draws(used, 100);
    expect(draws(used.fork('x'), 8)).toEqual(draws(fresh.fork('x'), 8));
  });

  it('nests deterministically', () => {
    const a = createRng(1).fork('a').fork('b');
    const b = createRng(1).fork('a').fork('b');
    expect(draws(a, 8)).toEqual(draws(b, 8));
  });

  it('rejects labels that are not strings', () => {
    expect(() => createRng(1).fork(1 as unknown as string)).toThrow(TypeError);
  });

  it('rejects over-long labels', () => {
    expect(() => createRng(1).fork('x'.repeat(MAX_SEED_LENGTH + 1))).toThrow(RangeError);
  });
});
