/**
 * The flash timeline: when each number appears and disappears.
 *
 * A schedule is pure data, in whole milliseconds from the start of the
 * run; the host plays it against its own clock. Options may come from
 * untrusted input and are checked at run time.
 */
import { MAX_COUNT } from './generate.js';
import { get, intIn, invalid, isRecord } from './validate.js';

/** The longest flashing phase (countdown excluded): one hour. */
export const MAX_TOTAL_MS = 3_600_000;
/** The most countdown steps. */
export const MAX_COUNTDOWN_STEPS = 10;
/** The longest countdown step. */
export const MAX_STEP_MS = 10_000;
/** How much of each slot a number is shown for, when not given. */
export const DEFAULT_SHOW_PERCENT = 75;

/**
 * `count` numbers in exactly `totalMs`: each gets an equal slot (to within
 * 1 ms) and is shown for `showPercent` of it, then blank until the next.
 */
export interface TotalTiming {
  readonly kind: 'total';
  readonly totalMs: number;
  /** 1 to 100; default {@link DEFAULT_SHOW_PERCENT}. */
  readonly showPercent?: number;
}

/**
 * Each number gets a slot of `flashMs + gapMs`: shown for `flashMs`, then
 * blank for `gapMs` (also after the last number).
 */
export interface FixedTiming {
  readonly kind: 'fixed';
  readonly flashMs: number;
  readonly gapMs: number;
}

export type Timing = TotalTiming | FixedTiming;

export interface CountdownOptions {
  /** How many steps (e.g. 3 for "3, 2, 1"); 0 for none. */
  readonly steps: number;
  /** Required unless `steps` is 0. */
  readonly stepMs: number;
}

export interface ScheduleOptions {
  /** How many numbers, 1 to {@link MAX_COUNT}. */
  readonly count: number;
  readonly timing: Timing;
  readonly countdown?: CountdownOptions;
}

/** A countdown step; `remaining` counts down to 1. */
export interface CountdownEvent {
  readonly atMs: number;
  readonly kind: 'countdown';
  readonly remaining: number;
}

/** Number `index` (0-based) appears. */
export interface ShowEvent {
  readonly atMs: number;
  readonly kind: 'show';
  readonly index: number;
}

/** Number `index` (0-based) disappears. */
export interface HideEvent {
  readonly atMs: number;
  readonly kind: 'hide';
  readonly index: number;
}

/** The last slot is over; the answer phase may begin. */
export interface EndEvent {
  readonly atMs: number;
  readonly kind: 'end';
}

export type ScheduleEvent = CountdownEvent | ShowEvent | HideEvent | EndEvent;

export interface Schedule {
  /**
   * In time order. At equal times a hide comes before the next show, and
   * the last hide before the end.
   */
  readonly events: readonly ScheduleEvent[];
  /**
   * When the `end` event happens: the countdown plus every number's slot.
   * Both timings end one full slot after the last number appears, so a
   * blank (if any) follows the last number before the answer phase.
   */
  readonly durationMs: number;
}

/** Start and end of each number's display, relative to the first show. */
type Spans = { readonly show: number; readonly hide: number }[];

function totalSpans(count: number, t: Record<string, unknown>): { spans: Spans; length: number } {
  const totalMs = intIn(get(t, 'totalMs'), 1, MAX_TOTAL_MS, 'totalMs');
  const raw = get(t, 'showPercent');
  const percent = raw === undefined ? DEFAULT_SHOW_PERCENT : intIn(raw, 1, 100, 'showPercent');
  // Slot i starts at round(i * totalMs / count), in exact integer math
  // (i * totalMs stays below 2^53).
  const start = (i: number): number => Math.floor((i * totalMs + Math.floor(count / 2)) / count);
  const spans: Spans = [];
  for (let i = 0; i < count; i++) {
    const show = start(i);
    const shown = Math.floor(((start(i + 1) - show) * percent) / 100);
    if (shown < 1) {
      throw invalid('each slot is too short to show its number for 1 ms at this showPercent');
    }
    spans.push({ show, hide: show + shown });
  }
  return { spans, length: totalMs };
}

function fixedSpans(count: number, t: Record<string, unknown>): { spans: Spans; length: number } {
  const flashMs = intIn(get(t, 'flashMs'), 1, MAX_TOTAL_MS, 'flashMs');
  const gapMs = intIn(get(t, 'gapMs'), 0, MAX_TOTAL_MS, 'gapMs');
  const length = count * (flashMs + gapMs);
  if (length > MAX_TOTAL_MS) {
    throw invalid(`the numbers must all be shown within ${String(MAX_TOTAL_MS)} ms`);
  }
  const spans: Spans = [];
  for (let i = 0; i < count; i++) {
    const show = i * (flashMs + gapMs);
    spans.push({ show, hide: show + flashMs });
  }
  return { spans, length };
}

/**
 * The timeline for `options.count` numbers: an optional countdown, then
 * one slot per number (with total timing the slots fill exactly `totalMs`).
 * @throws {ConfigError} `invalid` for malformed or out-of-range options.
 */
export function buildSchedule(options: ScheduleOptions): Schedule {
  const o: unknown = options;
  if (!isRecord(o)) throw invalid('options must be an object');
  const count = intIn(get(o, 'count'), 1, MAX_COUNT, 'count');

  const t = get(o, 'timing');
  if (!isRecord(t)) throw invalid('timing must be an object');
  let timed: { spans: Spans; length: number };
  switch (get(t, 'kind')) {
    case 'total':
      timed = totalSpans(count, t);
      break;
    case 'fixed':
      timed = fixedSpans(count, t);
      break;
    default:
      throw invalid('timing.kind must be "total" or "fixed"');
  }

  const events: ScheduleEvent[] = [];
  let lead = 0;
  const c = get(o, 'countdown');
  if (c !== undefined) {
    if (!isRecord(c)) throw invalid('countdown must be an object');
    const steps = intIn(get(c, 'steps'), 0, MAX_COUNTDOWN_STEPS, 'countdown.steps');
    const stepMs = steps === 0 ? 0 : intIn(get(c, 'stepMs'), 1, MAX_STEP_MS, 'countdown.stepMs');
    for (let i = 0; i < steps; i++) {
      events.push({ atMs: i * stepMs, kind: 'countdown', remaining: steps - i });
    }
    lead = steps * stepMs;
  }

  timed.spans.forEach(({ show, hide }, index) => {
    events.push({ atMs: lead + show, kind: 'show', index });
    events.push({ atMs: lead + hide, kind: 'hide', index });
  });
  const durationMs = lead + timed.length;
  events.push({ atMs: durationMs, kind: 'end' });
  return { events, durationMs };
}
