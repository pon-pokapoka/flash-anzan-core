/**
 * A game session as a state machine, driven by the host's clock.
 *
 * `reduce(state, action)` is pure: the same state and action always give
 * the same next state, so a recorded action log replays exactly. The
 * host calls `tick(nowMs)` from its own loop (requestAnimationFrame, a
 * timer, a test clock); the core has no timers.
 *
 * Phases: idle → countdown → flashing → answering → result, then `start`
 * again for the next round (or `abort` back to idle at any time).
 *
 * Random streams, fixed because replays depend on them: round n uses
 * `createRng(seed).fork('round-<n>')`; its numbers come from that
 * round's `fork('sequence')` and its pictures from `presentSequence` with
 * the round's Rng (which forks `presentation`).
 */
import { checkAnswer, parseAnswer, type AnswerResult } from './answer.js';
import { generateSequence, type SequenceOptions, type Term } from './generate.js';
import { presentSequence, type Representation, type Stimulus } from './representation.js';
import { createRng } from './rng.js';
import { buildSchedule, type CountdownOptions, type Schedule, type Timing } from './schedule.js';
import { get, intIn, invalid, isRecord } from './validate.js';

/** The highest round number. */
export const MAX_ROUND = 1_000_000;

export interface SessionConfig<A> {
  /** The run's seed; every round derives from it. */
  readonly seed: number | string;
  /** What each round's numbers look like. */
  readonly sequence: SequenceOptions;
  /** How they are timed; the count comes from `sequence`. */
  readonly schedule: { readonly timing: Timing; readonly countdown?: CountdownOptions };
  /** How each number is shown. */
  readonly representation: Representation<A>;
}

/** Everything about one round, fixed by the seed and the round number. */
export interface PreparedRound<A> {
  readonly terms: readonly Term[];
  readonly stimuli: readonly Stimulus<A>[];
  readonly schedule: Schedule;
}

export type Phase = 'idle' | 'countdown' | 'flashing' | 'answering' | 'result';

export interface RoundResult {
  readonly roundIndex: number;
  readonly result: AnswerResult;
}

export interface SessionState<A> {
  /** The configuration, as given to {@link initialState}. Do not mutate it. */
  readonly config: SessionConfig<A>;
  readonly phase: Phase;
  /** The round being played, or, when idle, the round `start` will play. */
  readonly roundIndex: number;
  /** The current round; null when idle. */
  readonly round: PreparedRound<A> | null;
  /** Host time the round started; null when idle. */
  readonly startedAtMs: number | null;
  /** Host time of the last applied tick (or the start). */
  readonly lastTickMs: number | null;
  /** How many of the round's schedule events have been applied. */
  readonly cursor: number;
  /** The countdown step on screen; null outside the countdown. */
  readonly countdown: number | null;
  /** The number on screen; null when none is. */
  readonly shown: Stimulus<A> | null;
  /**
   * Numbers this round that appeared and disappeared between two ticks,
   * so they were never drawn (dropped frames). A host may void the round.
   */
  readonly droppedShows: number;
  /** Host time the answer prompt appeared (the tick that reached the end). */
  readonly promptAtMs: number | null;
  /** This round's result; null until answered. */
  readonly result: AnswerResult | null;
  /** Results of every answered round, oldest first. */
  readonly results: readonly RoundResult[];
}

export type SessionAction =
  /** Start the next round (from idle or result). */
  | { readonly type: 'start'; readonly atMs: number }
  /** The host clock advanced; apply every event now due. */
  | { readonly type: 'tick'; readonly atMs: number }
  /** The player submitted `input`. Empty input is ignored. */
  | { readonly type: 'answer'; readonly input: string; readonly atMs: number }
  /** Abandon the round; the next start plays a new one. */
  | { readonly type: 'abort' };

/**
 * Round `roundIndex` of a configuration: its numbers, pictures and
 * timeline. Deterministic; replays call it to rebuild a round.
 * @throws {ConfigError} for a malformed configuration or round number.
 */
export function prepareRound<A>(config: SessionConfig<A>, roundIndex: number): PreparedRound<A> {
  const index = intIn(roundIndex, 0, MAX_ROUND, 'roundIndex');
  const c: unknown = config;
  if (!isRecord(c)) throw invalid('config must be an object');
  const seed = get(c, 'seed');
  if (typeof seed !== 'number' && typeof seed !== 'string') {
    throw invalid('seed must be a number or a string');
  }
  let root;
  try {
    root = createRng(seed);
  } catch (e) {
    throw invalid(`seed is not usable: ${e instanceof Error ? e.message : 'unknown error'}`);
  }
  const round = root.fork(`round-${String(index)}`);
  const terms = generateSequence(get(c, 'sequence') as SequenceOptions, round.fork('sequence'));
  const sched = get(c, 'schedule');
  if (!isRecord(sched)) throw invalid('schedule must be an object');
  const countdown = get(sched, 'countdown');
  const schedule = buildSchedule({
    count: terms.length,
    timing: get(sched, 'timing') as Timing,
    ...(countdown === undefined ? {} : { countdown: countdown as CountdownOptions }),
  });
  const stimuli = presentSequence(get(c, 'representation') as Representation<A>, terms, round);
  return { terms, stimuli, schedule };
}

/**
 * An idle session at round 0. Checks the configuration by preparing
 * round 0.
 * @throws {ConfigError} for a malformed configuration.
 */
export function initialState<A>(config: SessionConfig<A>): SessionState<A> {
  prepareRound(config, 0);
  return Object.freeze({
    config,
    phase: 'idle',
    roundIndex: 0,
    round: null,
    startedAtMs: null,
    lastTickMs: null,
    cursor: 0,
    countdown: null,
    shown: null,
    droppedShows: 0,
    promptAtMs: null,
    result: null,
    results: [],
  });
}

const freeze = <A>(s: SessionState<A>): SessionState<A> => Object.freeze(s);

function hostTime(x: unknown): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) {
    throw invalid('atMs must be a finite number of ms, at least 0');
  }
  return x;
}

/** Applies every schedule event due at `atMs`. */
function advance<A>(s: SessionState<A>, atMs: number): SessionState<A> {
  const { round, startedAtMs } = s;
  if (round === null || startedAtMs === null) return s;
  if (s.lastTickMs !== null && atMs < s.lastTickMs) return s;
  const events = round.schedule.events;
  let { phase, cursor, countdown, shown, droppedShows, promptAtMs } = s;
  const shownThisTick = new Set<number>();
  for (
    let e = events[cursor];
    e !== undefined && startedAtMs + e.atMs <= atMs;
    e = events[cursor]
  ) {
    cursor++;
    switch (e.kind) {
      case 'countdown':
        phase = 'countdown';
        countdown = e.remaining;
        break;
      case 'show':
        phase = 'flashing';
        countdown = null;
        shown = round.stimuli[e.index] ?? null;
        shownThisTick.add(e.index);
        break;
      case 'hide':
        shown = null;
        if (shownThisTick.has(e.index)) droppedShows++;
        break;
      case 'end':
        phase = 'answering';
        countdown = null;
        shown = null;
        promptAtMs = atMs;
        break;
    }
  }
  if (cursor === s.cursor && atMs === s.lastTickMs) return s;
  return freeze({
    ...s,
    phase,
    cursor,
    countdown,
    shown,
    droppedShows,
    promptAtMs,
    lastTickMs: atMs,
  });
}

function startRound<A>(s: SessionState<A>, roundIndex: number, atMs: number): SessionState<A> {
  const round = prepareRound(s.config, roundIndex);
  const started = freeze<A>({
    ...s,
    phase: 'countdown',
    roundIndex,
    round,
    startedAtMs: atMs,
    lastTickMs: null,
    cursor: 0,
    countdown: null,
    shown: null,
    droppedShows: 0,
    promptAtMs: null,
    result: null,
  });
  return advance(started, atMs);
}

/**
 * The next state. An action that does not apply in the current phase (or
 * a tick earlier than the last one) returns `state` itself, unchanged.
 * @throws {ConfigError} for a malformed action; `state` is not changed.
 */
export function reduce<A>(state: SessionState<A>, action: SessionAction): SessionState<A> {
  const a: unknown = action;
  if (!isRecord(a)) throw invalid('action must be an object');
  const type = get(a, 'type');
  switch (type) {
    case 'start': {
      const atMs = hostTime(get(a, 'atMs'));
      if (state.phase === 'idle') return startRound(state, state.roundIndex, atMs);
      if (state.phase === 'result') return startRound(state, state.roundIndex + 1, atMs);
      return state;
    }
    case 'tick': {
      const atMs = hostTime(get(a, 'atMs'));
      if (state.phase !== 'countdown' && state.phase !== 'flashing') return state;
      return advance(state, atMs);
    }
    case 'answer': {
      const atMs = hostTime(get(a, 'atMs'));
      const input = get(a, 'input');
      if (typeof input !== 'string') throw invalid('input must be a string');
      if (state.phase !== 'answering' || state.round === null || state.promptAtMs === null) {
        return state;
      }
      const parsed = parseAnswer(input);
      if (!parsed.ok && parsed.error === 'empty') return state;
      const result = checkAnswer(state.round.terms, input, {
        promptAtMs: state.promptAtMs,
        answeredAtMs: atMs,
      });
      return freeze({
        ...state,
        phase: 'result',
        result,
        results: [...state.results, { roundIndex: state.roundIndex, result }],
      });
    }
    case 'abort':
      if (state.phase === 'idle') return state;
      return freeze<A>({
        ...state,
        phase: 'idle',
        roundIndex: state.roundIndex + 1,
        round: null,
        startedAtMs: null,
        lastTickMs: null,
        cursor: 0,
        countdown: null,
        shown: null,
        droppedShows: 0,
        promptAtMs: null,
        result: null,
      });
    default:
      throw invalid('action.type must be "start", "tick", "answer" or "abort"');
  }
}

export interface Session<A> {
  getState(): SessionState<A>;
  /** Applies an action; true if the state changed. */
  dispatch(action: SessionAction): boolean;
  start(atMs: number): boolean;
  tick(atMs: number): boolean;
  answer(input: string, atMs: number): boolean;
  abort(): boolean;
  /**
   * Calls `listener` after every change. Returns a function that removes
   * it. If listeners throw, all are still called; the first error is then
   * rethrown from the action (the state has already changed).
   */
  subscribe(listener: (state: SessionState<A>) => void): () => void;
}

/**
 * A session holding its state, with change notifications for UI layers.
 * @throws {ConfigError} for a malformed configuration.
 */
export function createSession<A>(config: SessionConfig<A>): Session<A> {
  let state = initialState(config);
  const listeners = new Set<(state: SessionState<A>) => void>();

  const dispatch = (action: SessionAction): boolean => {
    const next = reduce(state, action);
    if (next === state) return false;
    state = next;
    let failure: { error: unknown } | null = null;
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure !== null) throw failure.error;
    return true;
  };

  return {
    getState: () => state,
    dispatch,
    start: (atMs) => dispatch({ type: 'start', atMs }),
    tick: (atMs) => dispatch({ type: 'tick', atMs }),
    answer: (input, atMs) => dispatch({ type: 'answer', input, atMs }),
    abort: () => dispatch({ type: 'abort' }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
