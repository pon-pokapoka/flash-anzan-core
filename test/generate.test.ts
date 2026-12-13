import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../src/errors.js';
import {
  generateSequence,
  MAX_COUNT,
  MAX_POOL_SIZE,
  MAX_VALUE,
  type SequenceOptions,
  type Term,
} from '../src/generate.js';
import { createRng } from '../src/rng.js';

const gen = (options: SequenceOptions, seed: number | string = 'seed'): Term[] =>
  generateSequence(options, createRng(seed));

const values = (terms: readonly Term[]): number[] => terms.map((t) => t.value);

const runningSums = (terms: readonly Term[]): number[] => {
  let sum = 0;
  return terms.map((t) => (sum += t.sign * t.value));
};

const expectCode = (fn: () => unknown, code: ConfigError['code']): void => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    expect((e as ConfigError).code).toBe(code);
    return;
  }
  expect.fail('expected a ConfigError');
};

describe('sources', () => {
  it('digits: n-digit numbers without a leading zero', () => {
    for (const digits of [1, 2, 3, 12]) {
      const lo = 10 ** (digits - 1);
      const hi = 10 ** digits - 1;
      for (const v of values(gen({ source: { kind: 'digits', digits }, count: 200 }))) {
        expect(v).toBeGreaterThanOrEqual(digits === 1 ? 1 : lo);
        expect(v).toBeLessThanOrEqual(hi);
      }
    }
  });

  it('range: inclusive bounds, both reached', () => {
    const seen = new Set(values(gen({ source: { kind: 'range', min: 3, max: 6 }, count: 200 })));
    expect([...seen].sort((a, b) => a - b)).toEqual([3, 4, 5, 6]);
  });

  it('pool: only listed values appear, even with gaps', () => {
    const pool = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 110];
    const seen = new Set(values(gen({ source: { kind: 'pool', values: pool }, count: 1000 })));
    expect([...seen].sort((a, b) => a - b)).toEqual(pool);
  });

  it('pool: values missing from the list never appear', () => {
    const pool = Array.from({ length: 110 }, (_, i) => i + 1).filter((v) => v !== 40 && v !== 102);
    const out = values(gen({ source: { kind: 'pool', values: pool }, count: MAX_COUNT }));
    expect(out).not.toContain(40);
    expect(out).not.toContain(102);
  });

  it('pool: the order of the list does not matter', () => {
    const options = (list: number[]): SequenceOptions => ({
      source: { kind: 'pool', values: list, weights: list.map((v) => (v % 3) + 1) },
      count: 40,
      noAdjacentRepeat: true,
    });
    expect(gen(options([5, 1, 9, 3, 7]))).toEqual(gen(options([1, 3, 5, 7, 9])));
  });

  it('pool: weights bias the choice', () => {
    const out = values(
      gen({ source: { kind: 'pool', values: [1, 2], weights: [1, 3] }, count: MAX_COUNT }),
    );
    const twos = out.filter((v) => v === 2).length / out.length;
    expect(twos).toBeGreaterThan(0.68);
    expect(twos).toBeLessThan(0.82);
  });

  it('every term is added when subtraction is off', () => {
    const terms = gen({ source: { kind: 'digits', digits: 2 }, count: 50 });
    expect(terms.every((t) => t.sign === 1)).toBe(true);
    expect(terms).toHaveLength(50);
  });
});

describe('constraints', () => {
  it('noAdjacentRepeat: no value follows itself', () => {
    const out = values(
      gen({ source: { kind: 'range', min: 1, max: 2 }, count: 100, noAdjacentRepeat: true }),
    );
    for (let i = 1; i < out.length; i++) expect(out[i]).not.toBe(out[i - 1]);
  });

  it('distinct: every value once; can use the whole pool', () => {
    const pool = [2, 4, 6, 8, 10];
    const out = values(gen({ source: { kind: 'pool', values: pool }, count: 5, distinct: true }));
    expect([...out].sort((a, b) => a - b)).toEqual(pool);
  });

  it('exclude: excluded values never appear', () => {
    const out = values(
      gen({ source: { kind: 'range', min: 1, max: 9 }, count: 500, exclude: [1, 5, 9] }),
    );
    expect(out.some((v) => v === 1 || v === 5 || v === 9)).toBe(false);
  });

  it('works on a huge range with exclusions and distinct values', () => {
    const out = values(
      gen({
        source: { kind: 'digits', digits: 12 },
        count: MAX_COUNT,
        distinct: true,
        exclude: [100_000_000_000],
      }),
    );
    expect(new Set(out).size).toBe(MAX_COUNT);
  });

  it('holds every requested constraint for any seed', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 8 }),
        fc.uniqueArray(fc.integer({ min: 0, max: 200 }), { minLength: 3, maxLength: 40 }),
        fc.boolean(),
        fc.boolean(),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (seed, pool, noAdjacentRepeat, distinct, probability) => {
          const exclude = pool.slice(0, 1);
          const count = distinct ? pool.length - 1 : 30;
          const terms = gen(
            {
              source: { kind: 'pool', values: pool },
              count,
              noAdjacentRepeat,
              distinct,
              exclude,
              subtraction: { probability },
            },
            seed,
          );
          const out = values(terms);
          expect(out).toHaveLength(count);
          expect(out.every((v) => pool.includes(v) && !exclude.includes(v))).toBe(true);
          if (distinct) expect(new Set(out).size).toBe(out.length);
          if (noAdjacentRepeat)
            for (let i = 1; i < out.length; i++) expect(out[i]).not.toBe(out[i - 1]);
          expect(runningSums(terms).every((s) => s >= 0)).toBe(true);
          expect(terms[0]?.sign).toBe(1);
        },
      ),
    );
  });
});

describe('constraints on ranges, for any seed', () => {
  it('hold with random exclusions (duplicates and outside values included)', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 8 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 1, max: 30 }),
        fc.array(fc.integer({ min: -5, max: 90 }), { maxLength: 12 }),
        fc.boolean(),
        fc.boolean(),
        fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
        (seed, min, span, exclude, noAdjacentRepeat, distinct, probability) => {
          const max = min + span;
          const available = span + 1 - new Set(exclude.filter((v) => v >= min && v <= max)).size;
          const count = distinct ? Math.min(available, 10) : 25;
          fc.pre(available >= 2 && count >= 1);
          const terms = gen(
            {
              source: { kind: 'range', min, max },
              count,
              noAdjacentRepeat,
              distinct,
              exclude,
              ...(probability === undefined ? {} : { subtraction: { probability } }),
            },
            seed,
          );
          const out = values(terms);
          expect(out).toHaveLength(count);
          expect(out.every((v) => v >= min && v <= max && !exclude.includes(v))).toBe(true);
          if (distinct) expect(new Set(out).size).toBe(out.length);
          if (noAdjacentRepeat)
            for (let i = 1; i < out.length; i++) expect(out[i]).not.toBe(out[i - 1]);
          expect(runningSums(terms).every((s) => s >= 0)).toBe(true);
          expect(terms.some((t) => t.sign === -1 && t.value === 0)).toBe(false);
        },
      ),
    );
  });

  it('distinct and noAdjacentRepeat together', () => {
    const out = values(
      gen({
        source: { kind: 'range', min: 1, max: 9 },
        count: 9,
        distinct: true,
        noAdjacentRepeat: true,
      }),
    );
    expect([...out].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('draws uniformly around exclusions', () => {
    const counts = new Map<number, number>();
    for (const v of values(
      gen({ source: { kind: 'range', min: 1, max: 9 }, count: MAX_COUNT, exclude: [5] }),
    )) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect([...counts.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
    for (const c of counts.values()) {
      expect(c).toBeGreaterThan(80);
      expect(c).toBeLessThan(170);
    }
  });

  it('ignores excluded values that are duplicated or outside the source', () => {
    const out = values(
      gen({
        source: { kind: 'pool', values: [1, 2] },
        count: 2,
        distinct: true,
        exclude: [3, 3, -1],
      }),
    );
    expect([...out].sort((a, b) => a - b)).toEqual([1, 2]);
  });
});

describe('subtraction', () => {
  const base = { source: { kind: 'range', min: 1, max: 9 }, count: 200 } as const;

  it('never lets the running sum go negative by default', () => {
    const terms = gen({ ...base, subtraction: { probability: 0.9 } });
    expect(terms.some((t) => t.sign === -1)).toBe(true);
    expect(runningSums(terms).every((s) => s >= 0)).toBe(true);
    expect(terms[0]?.sign).toBe(1);
  });

  it('never subtracts 0', () => {
    for (const source of [
      { kind: 'range', min: 0, max: 3 },
      { kind: 'pool', values: [0, 2, 5] },
    ] as const) {
      const terms = gen({ source, count: 300, subtraction: { probability: 1 } });
      expect(terms.some((t) => t.sign === -1)).toBe(true);
      expect(terms.some((t) => t.sign === -1 && t.value === 0)).toBe(false);
    }
  });

  it('subtracts nothing with probability 0', () => {
    expect(gen({ ...base, subtraction: { probability: 0 } }).every((t) => t.sign === 1)).toBe(true);
  });

  it('may go negative when allowed', () => {
    const terms = gen({ ...base, subtraction: { probability: 1, allowNegativeTotal: true } });
    expect(runningSums(terms).some((s) => s < 0)).toBe(true);
    expect(terms[0]?.sign).toBe(1);
  });
});

describe('determinism', () => {
  it('gives the same sequence for the same seed', () => {
    const options: SequenceOptions = {
      source: { kind: 'digits', digits: 3 },
      count: 30,
      noAdjacentRepeat: true,
      subtraction: { probability: 0.3 },
    };
    expect(gen(options, 'x')).toEqual(gen(options, 'x'));
    expect(gen(options, 'x')).not.toEqual(gen(options, 'y'));
  });
});

// Literal outputs. Stored replays depend on them: a change here is a
// breaking change to the replay format.
describe('known-answer vectors', () => {
  const signed = (terms: readonly Term[]): number[] => terms.map((t) => t.sign * t.value);

  it.each<[string, SequenceOptions, number[]]>([
    [
      'digits',
      { source: { kind: 'digits', digits: 2 }, count: 10 },
      [70, 83, 76, 21, 55, 11, 35, 81, 42, 76],
    ],
    [
      'wide digits, distinct, excluded',
      {
        source: { kind: 'digits', digits: 12 },
        count: 4,
        distinct: true,
        exclude: [100_000_000_000],
      },
      [423054887990, 733888823307, 433872957139, 948177341963],
    ],
    [
      'range, noAdjacentRepeat, subtraction',
      {
        source: { kind: 'range', min: 1, max: 9 },
        count: 12,
        noAdjacentRepeat: true,
        subtraction: { probability: 0.4 },
      },
      [7, -1, -2, 9, -5, -3, 9, -2, -7, 4, 5, 1],
    ],
    [
      'weighted pool with gaps, distinct, excluded',
      {
        source: {
          kind: 'pool',
          values: [1, 3, 31, 42, 45, 51, 57, 104, 110],
          weights: [1, 2, 3, 1, 1, 1, 1, 2, 1],
        },
        count: 8,
        distinct: true,
        exclude: [45],
      },
      [1, 31, 3, 110, 42, 57, 104, 51],
    ],
    [
      'negative totals allowed',
      {
        source: { kind: 'range', min: 1, max: 9 },
        count: 8,
        subtraction: { probability: 1, allowNegativeTotal: true },
      },
      [7, -4, -1, -8, -6, -4, -5, -8],
    ],
  ])('%s', (_name, options, expected) => {
    expect(signed(gen(options, 'kat'))).toEqual(expected);
  });

  it('accepts weights summing to exactly MAX_WEIGHT_TOTAL', () => {
    expect(
      gen({ source: { kind: 'pool', values: [1, 2], weights: [2 ** 31, 2 ** 31] }, count: 3 }),
    ).toHaveLength(3);
  });
});

describe('validation', () => {
  const ok: SequenceOptions = { source: { kind: 'range', min: 1, max: 9 }, count: 5 };
  const bad = (patch: Record<string, unknown>): SequenceOptions => ({ ...ok, ...patch });

  it.each([
    ['count 0', { count: 0 }],
    ['count too large', { count: MAX_COUNT + 1 }],
    ['fractional count', { count: 1.5 }],
    ['digits 0', { source: { kind: 'digits', digits: 0 } }],
    ['digits 13', { source: { kind: 'digits', digits: 13 } }],
    ['range min > max', { source: { kind: 'range', min: 5, max: 4 } }],
    ['negative range', { source: { kind: 'range', min: -1, max: 4 } }],
    ['range above MAX_VALUE', { source: { kind: 'range', min: 1, max: MAX_VALUE + 1 } }],
    ['fractional range', { source: { kind: 'range', min: 1, max: 4.5 } }],
    ['empty pool', { source: { kind: 'pool', values: [] } }],
    // eslint-disable-next-line no-sparse-arrays
    ['hole in pool values', { source: { kind: 'pool', values: [1, , 3] } }],
    // eslint-disable-next-line no-sparse-arrays
    ['hole in weights', { source: { kind: 'pool', values: [1, 2, 3], weights: [1, , 1] } }],
    ['duplicate pool values', { source: { kind: 'pool', values: [1, 1] } }],
    ['fractional pool value', { source: { kind: 'pool', values: [1.5] } }],
    ['negative pool value', { source: { kind: 'pool', values: [-1] } }],
    [
      'pool too large',
      { source: { kind: 'pool', values: Array.from({ length: MAX_POOL_SIZE + 1 }, (_, i) => i) } },
    ],
    ['weights length mismatch', { source: { kind: 'pool', values: [1, 2], weights: [1] } }],
    ['zero weight', { source: { kind: 'pool', values: [1, 2], weights: [1, 0] } }],
    ['fractional weight', { source: { kind: 'pool', values: [1, 2], weights: [1, 0.5] } }],
    [
      'weights total too large',
      { source: { kind: 'pool', values: [1, 2], weights: [2 ** 31, 2 ** 31 + 1] } },
    ],
    ['unknown source kind', { source: { kind: 'dice' } }],
    ['missing source', { source: undefined }],
    ['exclude too long', { exclude: Array.from({ length: MAX_POOL_SIZE + 1 }, (_, i) => i) }],
    ['exclude not an array', { exclude: 3 }],
    ['probability above 1', { subtraction: { probability: 1.5 } }],
    ['probability NaN', { subtraction: { probability: Number.NaN } }],
    ['non-boolean flag', { distinct: 'yes' }],
  ])('rejects %s', (_name, patch) => {
    expectCode(() => gen(bad(patch)), 'invalid');
  });

  it('ignores inherited properties', () => {
    const inherited = Object.create({ count: 5 }) as Record<string, unknown>;
    inherited['source'] = { kind: 'range', min: 1, max: 9 };
    expectCode(() => gen(inherited as unknown as SequenceOptions), 'invalid');
  });

  it('rejects options that are not an object', () => {
    expectCode(() => generateSequence(null as unknown as SequenceOptions, createRng(1)), 'invalid');
  });
});

describe('unsatisfiable options', () => {
  it.each<[string, SequenceOptions]>([
    [
      'distinct with too few values',
      { source: { kind: 'pool', values: [1, 2, 3] }, count: 4, distinct: true },
    ],
    [
      'noAdjacentRepeat with one value',
      { source: { kind: 'pool', values: [7] }, count: 2, noAdjacentRepeat: true },
    ],
    [
      'everything excluded',
      { source: { kind: 'range', min: 1, max: 3 }, count: 1, exclude: [1, 2, 3] },
    ],
    [
      'distinct after exclusions',
      { source: { kind: 'digits', digits: 1 }, count: 9, distinct: true, exclude: [5] },
    ],
  ])('reports %s', (_name, options) => {
    expectCode(() => gen(options), 'unsatisfiable');
  });

  it('allows a single value once with noAdjacentRepeat', () => {
    expect(
      values(gen({ source: { kind: 'pool', values: [7] }, count: 1, noAdjacentRepeat: true })),
    ).toEqual([7]);
  });
});
