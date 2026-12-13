/**
 * The expected answer, and parsing and checking of what the player typed.
 *
 * Player input is untrusted: its length is capped before anything else,
 * it is read one character at a time (no regular expressions), and
 * malformed input gives a typed error instead of throwing.
 */
import { readTerms, type Term } from './generate.js';
import { get, invalid, isRecord } from './validate.js';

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

/** Times on the host's clock, in ms; fractions are fine (performance.now()). */
export interface AnswerTiming {
  /** When the answer prompt appeared. */
  readonly promptAtMs: number;
  /** When the player submitted. */
  readonly answeredAtMs: number;
}

interface ResultBase {
  readonly expected: number;
  /**
   * answeredAtMs - promptAtMs; null without timing, or when the answer
   * time is before the prompt time (a clock that went backwards).
   */
  readonly responseMs: number | null;
}

/** The input parsed: right or wrong. */
export interface ParsedAnswer extends ResultBase {
  readonly correct: boolean;
  readonly given: number;
  readonly error: null;
}

/** The input did not parse: always wrong. */
export interface UnparsedAnswer extends ResultBase {
  readonly correct: false;
  readonly given: null;
  readonly error: ParseError;
}

export type AnswerResult = ParsedAnswer | UnparsedAnswer;

/**
 * The sum of the terms, with signs. Always exact: at most MAX_COUNT terms
 * of at most MAX_VALUE stay below 2^53 (checked in the tests).
 * @throws {ConfigError} `invalid` for malformed terms.
 */
export function expectedAnswer(terms: readonly Term[]): number {
  let sum = 0;
  for (const t of readTerms(terms)) sum += t.sign * t.value;
  return sum === 0 ? 0 : sum; // never -0
}

// Characters a player may type, including what Japanese IMEs produce
// (the minus key gives U+30FC, the comma key U+3001 in hiragana mode).
const WHITESPACE = new Set([
  ' ',
  '\t',
  '\n',
  '\r',
  '\f',
  '\v',
  ' ', // no-break space
  ' ', // figure space
  ' ', // thin space
  ' ', // narrow no-break space
  '　', // ideographic space
]);
const MINUS = new Set([
  '-',
  '‐', // hyphen
  '‑', // non-breaking hyphen
  '‒', // figure dash
  '–', // en dash
  '−', // minus sign
  'ー', // katakana prolonged sound mark (IME minus key)
  '﹣', // small hyphen-minus
  '－', // full-width hyphen-minus
  'ｰ', // half-width prolonged sound mark
]);
const PLUS = new Set(['+', '＋']);
const SEPARATOR = new Set([
  ',',
  '、', // ideographic comma (IME comma key)
  '，', // full-width comma
  '､', // half-width ideographic comma
]);
/** The most significant digits a safe integer can have. */
const MAX_SAFE_DIGITS = 16;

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
 * optionally grouped in threes by commas ("1,234"; a grouped number may
 * not start with 0). Never throws.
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
      if (!grouped && digits[0] === 0) return fail('not-a-number'); // e.g. 0,001
      grouped = true;
      group = 0;
    } else {
      return fail('not-a-number');
    }
  }
  if (digits.length === 0 || (grouped && group !== 3)) return fail('not-a-number');

  let firstNonZero = 0;
  while (firstNonZero < digits.length - 1 && digits[firstNonZero] === 0) firstNonZero++;
  if (digits.length - firstNonZero > MAX_SAFE_DIGITS) return fail('out-of-range');
  let value = 0;
  for (const d of digits.slice(firstNonZero)) value = value * 10 + d;
  if (value > Number.MAX_SAFE_INTEGER) return fail('out-of-range');
  return { ok: true, value: negative && value !== 0 ? -value : value };
}

function time(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) {
    throw invalid(`${what} must be a finite number of ms, at least 0`);
  }
  return x;
}

function readTiming(x: unknown): number | null {
  if (!isRecord(x)) throw invalid('timing must be an object');
  const promptAtMs = time(get(x, 'promptAtMs'), 'promptAtMs');
  const answeredAtMs = time(get(x, 'answeredAtMs'), 'answeredAtMs');
  return answeredAtMs >= promptAtMs ? answeredAtMs - promptAtMs : null;
}

/**
 * Checks the player's input against the terms. Unparseable input is a
 * wrong answer carrying its parse error; it does not throw. To treat
 * empty input as "not submitted yet", call {@link parseAnswer} first.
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
