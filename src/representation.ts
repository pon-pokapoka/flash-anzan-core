/**
 * The hook through which a game variant decides how each number is shown.
 *
 * The core only knows the contract: an id (recorded in replays), the
 * values a variant can show, and a deterministic `present`. Assets,
 * credits and rendering belong to each game. A representation is trusted
 * game code (a plain object or a class instance); the terms it is given
 * may come from untrusted replay data and are checked.
 */
import { MAX_COUNT, MAX_POOL_SIZE, MAX_VALUE, type PoolSource, type Term } from './generate.js';
import type { Rng } from './rng.js';
import { get, intArray, intIn, invalid, isRecord } from './validate.js';

/** The longest representation id. */
export const MAX_ID_LENGTH = 64;

/** The fork of the run's Rng that every `present` call draws from. */
export const PRESENTATION_STREAM = 'presentation';

/** Lowercase letters, digits and hyphens, not starting with a hyphen. */
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export interface Representation<A> {
  /**
   * A stable id, recorded in replay codes: lowercase letters, digits and
   * hyphens, at most {@link MAX_ID_LENGTH} characters. It names one
   * version of the variant: `present`'s output for a given rng is part of
   * the replay format, so change the id (e.g. `messier-2`) whenever the
   * values, the assets per value or the draws `present` makes change.
   */
  readonly id: string;
  /**
   * The values this variant can show (e.g. those it has pictures for),
   * unique, gaps allowed. Omitted: any value.
   */
  readonly values?: readonly number[];
  /**
   * A render-agnostic description of `value` (an image id, a text, …).
   * Any randomness must come from `rng`, so a replay shows the same.
   * Called with the representation as `this`.
   */
  present(value: number, rng: Rng): A;
}

/** One term as the player sees it. */
export interface Stimulus<A> extends Term {
  readonly asset: A;
}

/** Shows any value as its decimal digits. */
export const digitRepresentation: Representation<string> = Object.freeze({
  id: 'digits',
  present: (value: number) => String(value),
});

interface CheckedRepresentation<A> {
  readonly id: string;
  /** undefined: any value. */
  readonly values: ReadonlySet<number> | undefined;
  readonly list: readonly number[] | undefined;
  readonly present: (value: number, rng: Rng) => A;
}

function checkRepresentation<A>(r: Representation<A>): CheckedRepresentation<A> {
  const x: unknown = r;
  if (!isRecord(x)) throw invalid('representation must be an object');
  // Normal property reads: a class instance keeps its methods (and may
  // keep id or values) on its prototype. Each field is read once.
  const id = x['id'];
  if (typeof id !== 'string' || id.length > MAX_ID_LENGTH || !ID_PATTERN.test(id)) {
    throw invalid(
      `representation id must be 1 to ${String(MAX_ID_LENGTH)} lowercase letters, digits or hyphens`,
    );
  }
  const present = x['present'];
  if (typeof present !== 'function') throw invalid('representation.present must be a function');
  const raw = x['values'];
  let list: number[] | undefined;
  if (raw !== undefined) {
    list = intArray(raw, 0, MAX_VALUE, MAX_POOL_SIZE, 'representation.values');
    if (list.length === 0) throw invalid('representation.values must not be empty');
    if (new Set(list).size !== list.length) throw invalid('representation.values must be unique');
  }
  return {
    id,
    values: list && new Set(list),
    list,
    present: (value, rng) => (present as Representation<A>['present']).call(r, value, rng),
  };
}

/**
 * A pool of exactly the values `representation` can show, for
 * `generateSequence`.
 * @throws {ConfigError} `invalid` if it has no `values` list.
 */
export function poolFor(representation: Representation<unknown>): PoolSource {
  const { list } = checkRepresentation(representation);
  if (list === undefined) throw invalid('representation has no values list to build a pool from');
  return { kind: 'pool', values: list };
}

function checkTerms(x: unknown): Term[] {
  if (!Array.isArray(x)) throw invalid('terms must be an array');
  const length = x.length;
  if (length > MAX_COUNT) throw invalid(`at most ${String(MAX_COUNT)} terms`);
  const out: Term[] = [];
  for (let i = 0; i < length; i++) {
    const t: unknown = x[i];
    if (!isRecord(t)) throw invalid(`terms[${String(i)}] must be an object`);
    const value = intIn(get(t, 'value'), 0, MAX_VALUE, `terms[${String(i)}].value`);
    const sign = get(t, 'sign');
    if (sign !== 1 && sign !== -1) throw invalid(`terms[${String(i)}].sign must be 1 or -1`);
    out.push({ value, sign });
  }
  return out;
}

/**
 * The stimuli for one round's sequence, in order. Every value is checked
 * against the representation before any is presented. `present` draws
 * from `rng.fork(PRESENTATION_STREAM)`, which ignores how much `rng`
 * itself has been used. Pass the round's Rng (e.g. `root.fork('round-3')`),
 * not the run's root: rounds sharing one Rng would show the same picture
 * for the same value.
 * @throws {ConfigError} `invalid` for a malformed representation or
 *   terms, or a value the representation cannot show. Errors thrown by
 *   the representation's own `present` pass through unchanged.
 */
export function presentSequence<A>(
  representation: Representation<A>,
  terms: readonly Term[],
  rng: Rng,
): Stimulus<A>[] {
  const rep = checkRepresentation(representation);
  const checked = checkTerms(terms);
  if (rep.values !== undefined) {
    const values = rep.values;
    const missing = checked.find((t) => !values.has(t.value));
    if (missing !== undefined) {
      // Both are validated (an integer, and an id of [a-z0-9-]) by now.
      throw invalid(`value ${String(missing.value)} is not shown by "${rep.id}"`);
    }
  }
  const stream = rng.fork(PRESENTATION_STREAM);
  return checked.map((t) => ({
    value: t.value,
    sign: t.sign,
    asset: rep.present(t.value, stream),
  }));
}
