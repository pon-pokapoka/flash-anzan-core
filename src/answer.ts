/**
 * The expected answer, and parsing and checking of what the player typed.
 *
 * Player input is untrusted: its length is capped before anything else,
 * it is read one character at a time (no regular expressions), and
 * malformed input gives a typed error instead of throwing.
 */
import { readTerms, type Term } from './generate.js';
import { intIn, invalid, isRecord, get } from './validate.js';

/** The longest input looked at, in UTF-16 code units (whitespace included). */
export const MAX_ANSWER_LENGTH = 32;

/**
 * Why input is not an answer:
 * - `empty`: nothing but whitespace;
 * - `too-long`: over {@link MAX_ANSWER_LENGTH} characters;
 * - `not-a-number`: not an optionally signed whole number;
 * - `out-of-range`: beyond ±Number.MAX_SAFE_INTEGER.
 */
export type ParseError = 'empty' | 'too-long' | 'not-a-number' | 'out-of-range';

export type ParseResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly error: ParseError };

export interface AnswerTiming {
  /** When the answer prompt appeared, in ms on the host's clock. */
  readonly promptAtMs: number;
  /** When the player submitted, on the same clock. */
  readonly answeredAtMs: number;
}

export interface AnswerResult {
  readonly correct: boolean;
  readonly expected: number;
  /** The parsed answer, or null if the input did not parse. */
  readonly given: number | null;
  readonly error: ParseError | null;
  /** answeredAtMs − promptAtMs, or null without timing. */
  readonly responseMs: number | null;
}

/**
 * The sum of the terms, with signs. Always exact: at most 1000 terms of
 * at most 10^12 − 1 stay far below 2^53.
 * @throws {ConfigError} `invalid` for malformed terms.
 */
export function expectedAnswer(terms: readonly Term[]): number {
  let sum = 0;
  for (const t of readTerms(terms)) sum += t.sign * t.value;
  return sum === 0 ? 0 : sum; // never -0
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r', '\f', '\v', ' ', '　']);
const MINUS = new Set(['-', '－', '−']); // ASCII, full-width, minus sign
const PLUS = new Set(['+', '＋']);
const SEPARATOR = new Set([',', '，']); // ASCII and full-width comma
/** The most significant digits a safe integer can have. */
const MAX_DIGITS = 16;

/** 0–9 for an ASCII or full-width digit, otherwise -1. */
function digitOf(c: string): number {
  const code = c.charCodeAt(0);
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0xff10 && code <= 0xff19) return code - 0xff10;
  return -1;
}

const fail = (error: ParseError): ParseResult => ({ ok: false, error });

/**
 * Reads a whole number typed by the player: optional surrounding
 * whitespace, an optional sign, then ASCII or full-width digits,
 * optionally grouped in threes by commas ("1,234"). Never throws.
 */
export function parseAnswer(input: string): ParseResult {
  if (typeof input !== 'string') return fail('not-a-number');
  if (input.length > MAX_ANSWER_LENGTH) return fail('too-long');

  let start = 0;
  let end = input.length;
  while (start < end && WHITESPACE.has(input.charAt(start))) start++;
  while (end > start && WHITESPACE.has(input.charAt(end - 1))) end--;
  if (start === end) return fail('empty');

  let negative = false;
  const first = input.charAt(start);
  if (MINUS.has(first)) {
    negative = true;
    start++;
  } else if (PLUS.has(first)) {
    start++;
  }

  const digits: number[] = [];
  let group = 0; // digits since the last separator
  let grouped = false;
  for (let i = start; i < end; i++) {
    const c = input.charAt(i);
    const d = digitOf(c);
    if (d >= 0) {
      digits.push(d);
      group++;
    } else if (SEPARATOR.has(c)) {
      // The first group has 1–3 digits, every later one exactly 3.
      if (group === 0 || group > 3 || (grouped && group !== 3)) return fail('not-a-number');
      grouped = true;
      group = 0;
    } else {
      return fail('not-a-number');
    }
  }
  if (digits.length === 0 || (grouped && group !== 3)) return fail('not-a-number');

  let firstNonZero = 0;
  while (firstNonZero < digits.length - 1 && digits[firstNonZero] === 0) firstNonZero++;
  if (digits.length - firstNonZero > MAX_DIGITS) return fail('out-of-range');
  let value = 0;
  for (const d of digits.slice(firstNonZero)) value = value * 10 + d;
  if (value > Number.MAX_SAFE_INTEGER) return fail('out-of-range');
  return { ok: true, value: negative && value !== 0 ? -value : value };
}

function readTiming(x: unknown): number {
  if (!isRecord(x)) throw invalid('timing must be an object');
  const promptAtMs = intIn(get(x, 'promptAtMs'), 0, Number.MAX_SAFE_INTEGER, 'promptAtMs');
  const answeredAtMs = intIn(
    get(x, 'answeredAtMs'),
    promptAtMs,
    Number.MAX_SAFE_INTEGER,
    'answeredAtMs',
  );
  return answeredAtMs - promptAtMs;
}

/**
 * Checks the player's input against the terms. Unparseable input is a
 * wrong answer carrying its parse error; it does not throw.
 * @throws {ConfigError} `invalid` for malformed terms or timing (these
 *   come from the game, not the player).
 */
export function checkAnswer(
  terms: readonly Term[],
  input: string,
  timing?: AnswerTiming,
): AnswerResult {
  const expected = expectedAnswer(terms);
  const responseMs = timing === undefined ? null : readTiming(timing);
  const parsed = parseAnswer(input);
  if (!parsed.ok) {
    return { correct: false, expected, given: null, error: parsed.error, responseMs };
  }
  return {
    correct: parsed.value === expected,
    expected,
    given: parsed.value,
    error: null,
    responseMs,
  };
}
