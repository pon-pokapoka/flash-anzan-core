import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkAnswer,
  expectedAnswer,
  MAX_ANSWER_LENGTH,
  parseAnswer,
  type AnswerTiming,
  type ParseResult,
} from '../src/answer.js';
import { ConfigError } from '../src/errors.js';
import { generateSequence, MAX_COUNT, MAX_VALUE, type Term } from '../src/generate.js';
import { createRng } from '../src/rng.js';

const add = (...values: number[]): Term[] => values.map((value) => ({ value, sign: 1 }));

const toFullWidth = (s: string): string =>
  s.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0)).replace('-', '－');

const ok = (value: number): ParseResult => ({ ok: true, value });
const err = (error: 'empty' | 'too-long' | 'not-a-number' | 'out-of-range'): ParseResult => ({
  ok: false,
  error,
});

describe('expectedAnswer', () => {
  it('can never leave the safe-integer range', () => {
    expect(MAX_COUNT * MAX_VALUE).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it('adds and subtracts terms', () => {
    expect(expectedAnswer(add(3, 4, 5))).toBe(12);
    expect(
      expectedAnswer([
        { value: 10, sign: 1 },
        { value: 15, sign: -1 },
      ]),
    ).toBe(-5);
    expect(expectedAnswer([])).toBe(0);
  });

  it('stays exact at the largest possible sum', () => {
    const terms = add(...new Array<number>(1000).fill(MAX_VALUE));
    expect(expectedAnswer(terms)).toBe(1000 * MAX_VALUE);
    expect(Number.isSafeInteger(expectedAnswer(terms))).toBe(true);
  });

  it('rejects malformed terms', () => {
    expect(() => expectedAnswer([{ value: 1.5, sign: 1 }])).toThrow(ConfigError);
    expect(() => expectedAnswer([{ value: MAX_VALUE + 1, sign: 1 }])).toThrow(ConfigError);
    expect(() => expectedAnswer(add(...new Array<number>(1001).fill(1)))).toThrow(ConfigError);
  });
});

describe('parseAnswer', () => {
  it.each<[string, ParseResult]>([
    ['123', ok(123)],
    ['0', ok(0)],
    ['007', ok(7)],
    ['-5', ok(-5)],
    ['+7', ok(7)],
    ['-0', ok(0)],
    [' 42 ', ok(42)],
    ['\t42\n', ok(42)],
    ['１２３', ok(123)],
    ['1２3', ok(123)],
    ['－５', ok(-5)],
    ['＋５', ok(5)],
    ['−5', ok(-5)],
    ['　７　', ok(7)],
    ['1,234', ok(1234)],
    ['1,234,567', ok(1234567)],
    ['１，２３４', ok(1234)],
    ['-1,000', ok(-1000)],
    ['9007199254740991', ok(Number.MAX_SAFE_INTEGER)],
    ['0000000000000000000000000000123', ok(123)],
    ['0000000000000009007199254740991', ok(Number.MAX_SAFE_INTEGER)],
    ['-9007199254740991', ok(-Number.MAX_SAFE_INTEGER)],
    ['ー５', ok(-5)],
    ['ｰ5', ok(-5)],
    ['１、２３４', ok(1234)],
    ['ー１、２３４', ok(-1234)],
    ['–7', ok(-7)],
    [' 1,000 ', ok(1000)],
  ])('parses %j', (input, expected) => {
    expect(parseAnswer(input)).toEqual(expected);
  });

  it.each<[string, ParseResult]>([
    ['', err('empty')],
    ['   ', err('empty')],
    ['-', err('not-a-number')],
    ['abc', err('not-a-number')],
    ['1.5', err('not-a-number')],
    ['1e3', err('not-a-number')],
    ['0x10', err('not-a-number')],
    ['--1', err('not-a-number')],
    ['+-1', err('not-a-number')],
    ['1-', err('not-a-number')],
    ['1 2', err('not-a-number')],
    ['12,34', err('not-a-number')],
    [',123', err('not-a-number')],
    ['123,', err('not-a-number')],
    ['1,2345', err('not-a-number')],
    ['1,,234', err('not-a-number')],
    ['0,001', err('not-a-number')],
    ['000,123', err('not-a-number')],
    ['– 12', err('not-a-number')],
    ['١٢٣', err('not-a-number')],
    ['９ 9', err('not-a-number')],
    ['9007199254740992', err('out-of-range')],
    ['99999999999999999999', err('out-of-range')],
    ['1'.repeat(MAX_ANSWER_LENGTH + 1), err('too-long')],
  ])('rejects %j', (input, expected) => {
    expect(parseAnswer(input)).toEqual(expected);
  });

  it('accepts input up to MAX_ANSWER_LENGTH characters', () => {
    const padded = ' '.repeat(MAX_ANSWER_LENGTH - 2) + '42';
    expect(parseAnswer(padded)).toEqual(ok(42));
  });

  it('caps length before any other work, even for huge input', () => {
    // Without the cap first, this would be out-of-range, not too-long.
    expect(parseAnswer('1'.repeat(10_000_000))).toEqual(err('too-long'));
  });

  it('never throws, whatever it is given', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.anything()), (input) => {
        const r = parseAnswer(input as string);
        expect(typeof r.ok).toBe('boolean');
      }),
    );
  });

  it('round-trips every safe integer', () => {
    fc.assert(
      fc.property(fc.maxSafeInteger(), (n) => {
        expect(parseAnswer(String(n))).toEqual(ok(n));
        expect(parseAnswer(toFullWidth(String(n)))).toEqual(ok(n));
      }),
    );
  });
});

describe('checkAnswer', () => {
  const terms: Term[] = [
    { value: 30, sign: 1 },
    { value: 12, sign: 1 },
    { value: 5, sign: -1 },
  ];

  it('marks a correct answer', () => {
    expect(checkAnswer(terms, '37')).toEqual({
      correct: true,
      expected: 37,
      given: 37,
      error: null,
      responseMs: null,
    });
  });

  it('marks a wrong answer', () => {
    expect(checkAnswer(terms, '38')).toMatchObject({ correct: false, expected: 37, given: 38 });
  });

  it('reports unparseable input as wrong, with its error', () => {
    expect(checkAnswer(terms, 'thirty')).toEqual({
      correct: false,
      expected: 37,
      given: null,
      error: 'not-a-number',
      responseMs: null,
    });
  });

  it('records the response time', () => {
    const r = checkAnswer(terms, '37', { promptAtMs: 1200, answeredAtMs: 4700 });
    expect(r.responseMs).toBe(3500);
  });

  it('accepts fractional times, as from performance.now()', () => {
    const r = checkAnswer(terms, '37', { promptAtMs: 1200.25, answeredAtMs: 4700.75 });
    expect(r.responseMs).toBe(3500.5);
  });

  it('gives no response time when the clock went backwards, but still checks', () => {
    const r = checkAnswer(terms, '37', { promptAtMs: 5000, answeredAtMs: 4000 });
    expect(r).toMatchObject({ correct: true, responseMs: null });
  });

  it.each([
    [{ promptAtMs: Number.NaN, answeredAtMs: 4000 }],
    [{ promptAtMs: 0, answeredAtMs: Infinity }],
    [{ promptAtMs: -1, answeredAtMs: 4 }],
    [{ promptAtMs: '0', answeredAtMs: 4 }],
    [null],
  ])('rejects bad timing %j', (timing) => {
    expect(() => checkAnswer(terms, '37', timing as AnswerTiming)).toThrow(ConfigError);
  });

  it('accepts the exact answer to any generated sequence, in either digit width', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 8 }), fc.integer({ min: 1, max: 50 }), (seed, count) => {
        const seq = generateSequence(
          {
            source: { kind: 'digits', digits: 4 },
            count,
            subtraction: { probability: 0.4, allowNegativeTotal: true },
          },
          createRng(seed),
        );
        const sum = expectedAnswer(seq);
        expect(checkAnswer(seq, String(sum)).correct).toBe(true);
        expect(checkAnswer(seq, toFullWidth(String(sum))).correct).toBe(true);
        expect(checkAnswer(seq, String(sum + 1)).correct).toBe(false);
      }),
    );
  });
});
