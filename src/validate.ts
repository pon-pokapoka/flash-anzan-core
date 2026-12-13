/**
 * Run-time checks for options that may come from untrusted input (parsed
 * JSON from URLs, save files, replay codes). Every failure is a
 * ConfigError. Messages never echo raw input, only values that have
 * already passed validation (numbers, ids of [a-z0-9-]). Options must be plain
 * data (as JSON.parse produces): a getter or Proxy that throws passes its
 * own error through.
 */
import { ConfigError } from './errors.js';

export const invalid = (message: string): ConfigError => new ConfigError('invalid', message);

export const unsatisfiable = (message: string): ConfigError =>
  new ConfigError('unsatisfiable', message);

export const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** An own property only, so a polluted prototype cannot supply options. */
export const get = (x: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(x, key) ? x[key] : undefined;

/** A safe integer in [min, max]. */
export function intIn(x: unknown, min: number, max: number, what: string): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < min || x > max) {
    throw invalid(`${what} must be an integer from ${String(min)} to ${String(max)}`);
  }
  return x;
}

/** A boolean, or false when absent. */
export function optionalBoolean(x: unknown, what: string): boolean {
  if (x === undefined) return false;
  if (typeof x !== 'boolean') throw invalid(`${what} must be a boolean`);
  return x;
}

/** An array of at most maxLength safe integers in [min, max]. */
export function intArray(
  x: unknown,
  min: number,
  max: number,
  maxLength: number,
  what: string,
): number[] {
  if (!Array.isArray(x)) throw invalid(`${what} must be an array`);
  const length = x.length;
  if (length > maxLength) {
    throw invalid(`${what} may hold at most ${String(maxLength)} values`);
  }
  // An indexed loop, not map(): holes read as undefined and are rejected,
  // and no subclass or own `map` gets to run.
  const out: number[] = [];
  for (let i = 0; i < length; i++) out.push(intIn(x[i], min, max, `${what}[${String(i)}]`));
  return out;
}
