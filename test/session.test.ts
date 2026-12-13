import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { ConfigError } from '../src/errors.js';
import { generateSequence } from '../src/generate.js';
import {
  digitRepresentation,
  presentSequence,
  type Representation,
} from '../src/representation.js';
import { createRng } from '../src/rng.js';
import {
  createSession,
  initialState,
  MAX_ROUND,
  prepareRound,
  reduce,
  type SessionAction,
  type SessionConfig,
  type SessionState,
} from '../src/session.js';

const config: SessionConfig<string> = {
  seed: 'session',
  sequence: { source: { kind: 'digits', digits: 1 }, count: 3, noAdjacentRepeat: true },
  schedule: {
    timing: { kind: 'fixed', flashMs: 500, gapMs: 100 },
    countdown: { steps: 3, stepMs: 1000 },
  },
  representation: digitRepresentation,
};
// Timeline (ms from start): countdown 3/2/1 at 0/1000/2000; number i shown
// at 3000 + 600i for 500 ms; end at 4800.

const sumOf = (s: SessionState<unknown>): number =>
  (s.round?.terms ?? []).reduce((a, t) => a + t.sign * t.value, 0);

describe('prepareRound', () => {
  it('follows the documented random streams', () => {
    const round = createRng('session').fork('round-0');
    const terms = generateSequence(config.sequence, round.fork('sequence'));
    const prepared = prepareRound(config, 0);
    expect(prepared.terms).toEqual(terms);
    expect(prepared.stimuli).toEqual(presentSequence(digitRepresentation, terms, round));
    expect(prepared.schedule.durationMs).toBe(4800);
  });

  it('gives each round its own numbers', () => {
    const rounds = [0, 1, 2, 3].map((n) => prepareRound(config, n).terms.map((t) => t.value));
    expect(new Set(rounds.map((r) => r.join())).size).toBeGreaterThan(1);
  });

  it('rejects a bad round number', () => {
    expect(() => prepareRound(config, -1)).toThrow(ConfigError);
    expect(() => prepareRound(config, 1.5)).toThrow(ConfigError);
  });
});

describe('a full round on a fake clock', () => {
  it('goes idle → countdown → flashing → answering → result', () => {
    const s = createSession(config);
    expect(s.getState()).toMatchObject({ phase: 'idle', roundIndex: 0, round: null });

    s.start(10_000);
    expect(s.getState()).toMatchObject({ phase: 'countdown', countdown: 3, shown: null });
    expect(s.tick(10_999)).toBe(false); // nothing due: no change
    expect(s.getState().countdown).toBe(3);
    s.tick(11_000);
    expect(s.getState().countdown).toBe(2);
    s.tick(12_000);
    expect(s.getState().countdown).toBe(1);

    const stimuli = prepareRound(config, 0).stimuli;
    s.tick(13_000);
    expect(s.getState()).toMatchObject({ phase: 'flashing', countdown: null, shown: stimuli[0] });
    s.tick(13_500);
    expect(s.getState()).toMatchObject({ phase: 'flashing', shown: null });
    s.tick(13_600);
    expect(s.getState().shown).toEqual(stimuli[1]);
    s.tick(14_200);
    expect(s.getState().shown).toEqual(stimuli[2]);
    s.tick(14_700);
    expect(s.getState()).toMatchObject({ phase: 'flashing', shown: null });

    s.tick(14_800);
    expect(s.getState()).toMatchObject({ phase: 'answering', promptAtMs: 14_800 });

    const sum = sumOf(s.getState());
    expect(s.answer(String(sum), 17_300)).toBe(true);
    const done = s.getState();
    expect(done.phase).toBe('result');
    expect(done.result).toMatchObject({ correct: true, expected: sum, responseMs: 2500 });
    expect(done.stats).toEqual({ answered: 1, correct: 1 });
    expect(done.droppedShows).toBe(0);
  });

  it('starts flashing at once without a countdown', () => {
    const s = createSession({ ...config, schedule: { timing: config.schedule.timing } });
    s.start(0);
    expect(s.getState()).toMatchObject({
      phase: 'flashing',
      shown: prepareRound(config, 0).stimuli[0],
    });
  });

  it('ignores an answer timed before the prompt', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(5000);
    expect(s.answer('1', 4999)).toBe(false);
    expect(s.getState().phase).toBe('answering');
  });

  it('runs with total timing too', () => {
    const s = createSession({
      ...config,
      schedule: { timing: { kind: 'total', totalMs: 900, showPercent: 50 } },
    });
    s.start(0);
    expect(s.getState().phase).toBe('flashing');
    s.tick(899); // numbers 1 and 2 both come and go within this jump
    expect(s.getState()).toMatchObject({ phase: 'flashing', shown: null, droppedShows: 2 });
    s.tick(900);
    expect(s.getState()).toMatchObject({ phase: 'answering', promptAtMs: 900 });
  });

  it('does not count a hide and the next show at the same ms as a drop', () => {
    const s = createSession({
      ...config,
      schedule: { timing: { kind: 'fixed', flashMs: 300, gapMs: 0 } },
    });
    s.start(0);
    s.tick(300); // hide 0 and show 1 at the same moment
    expect(s.getState()).toMatchObject({
      droppedShows: 0,
      shown: prepareRound(config, 0).stimuli[1],
    });
  });

  it('marks a wrong answer', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(4800);
    s.answer(String(sumOf(s.getState()) + 1), 5000);
    expect(s.getState().result).toMatchObject({ correct: false });
  });

  it('marks unparseable input wrong, but ignores empty input', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(4800);
    const before = s.getState();
    expect(s.answer('   ', 5000)).toBe(false);
    expect(s.getState()).toBe(before);
    expect(s.answer('abc', 5000)).toBe(true);
    expect(s.getState().result).toMatchObject({ correct: false, error: 'not-a-number' });
  });
});

describe('late ticks', () => {
  it('apply every due event in order, ending in the latest state', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(3200); // countdown 2, 1 and the first show, all at once
    expect(s.getState()).toMatchObject({
      phase: 'flashing',
      shown: prepareRound(config, 0).stimuli[0],
    });
    expect(s.getState().droppedShows).toBe(0);
  });

  it('count numbers that appeared and disappeared between ticks', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(2999);
    s.tick(4000); // number 0 shown and hidden, number 1 shown
    expect(s.getState().droppedShows).toBe(1);
    s.tick(10_000); // number 1 hidden, number 2 shown and hidden, end
    expect(s.getState()).toMatchObject({ phase: 'answering', droppedShows: 2, promptAtMs: 10_000 });
  });

  it('ignore ticks earlier than the last one', () => {
    const s = createSession(config);
    s.start(1000);
    s.tick(4000);
    const before = s.getState();
    expect(s.tick(3500)).toBe(false);
    expect(s.getState()).toBe(before);
  });

  it('a tick at the start time changes nothing', () => {
    const s = createSession(config);
    s.start(500);
    expect(s.tick(500)).toBe(false);
  });

  it('rejects times beyond the safe-integer range', () => {
    const s = createSession(config);
    expect(() => s.start(2 ** 60)).toThrow(ConfigError);
  });
});

describe('abort and restart', () => {
  it('abort returns to idle; the next start is a new round', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(3000);
    expect(s.abort()).toBe(true);
    expect(s.getState()).toMatchObject({ phase: 'idle', roundIndex: 1, round: null, shown: null });
    s.start(100_000);
    expect(s.getState().round).toEqual(prepareRound(config, 1));
    expect(s.getState().stats).toEqual({ answered: 0, correct: 0 });
  });

  it.each([
    ['answering', 4800],
    ['flashing', 3000],
  ])('abort from %s', (phase, at) => {
    const s = createSession(config);
    s.start(0);
    s.tick(at);
    expect(s.getState().phase).toBe(phase);
    expect(s.abort()).toBe(true);
    expect(s.getState()).toMatchObject({ phase: 'idle', roundIndex: 1 });
  });

  it('abort from result keeps the stats', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(4800);
    s.answer('0', 4900);
    s.abort();
    expect(s.getState()).toMatchObject({ phase: 'idle', roundIndex: 1, result: null });
    expect(s.getState().stats.answered).toBe(1);
  });

  it('stops after MAX_ROUND', () => {
    const base = initialState(config);
    const last: SessionState<string> = { ...base, roundIndex: MAX_ROUND };
    const started = reduce(last, { type: 'start', atMs: 0 });
    expect(started.roundIndex).toBe(MAX_ROUND);
    const finished = reduce(reduce(started, { type: 'tick', atMs: 4800 }), {
      type: 'answer',
      input: '1',
      atMs: 4900,
    });
    expect(finished.phase).toBe('result');
    expect(reduce(finished, { type: 'start', atMs: 6000 })).toBe(finished);
    const aborted = reduce(finished, { type: 'abort' });
    expect(aborted.roundIndex).toBe(MAX_ROUND + 1);
    expect(reduce(aborted, { type: 'start', atMs: 7000 })).toBe(aborted);
    expect(reduce(aborted, { type: 'abort' })).toBe(aborted);
  });

  it('start after a result begins the next round and keeps the results', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(4800);
    s.answer('0', 4900);
    s.start(6000);
    expect(s.getState()).toMatchObject({ phase: 'countdown', roundIndex: 1 });
    expect(s.getState().stats.answered).toBe(1);
  });
});

describe('illegal actions', () => {
  it.each<[string, (s: ReturnType<typeof createSession<string>>) => boolean]>([
    ['tick while idle', (s) => s.tick(5)],
    ['answer while idle', (s) => s.answer('1', 5)],
    ['abort while idle', (s) => s.abort()],
  ])('%s changes nothing', (_name, act) => {
    const s = createSession(config);
    const before = s.getState();
    expect(act(s)).toBe(false);
    expect(s.getState()).toBe(before);
  });

  it('start while a round runs changes nothing', () => {
    const s = createSession(config);
    s.start(0);
    const before = s.getState();
    expect(s.start(100)).toBe(false);
    expect(s.getState()).toBe(before);
  });

  it('answer while flashing changes nothing', () => {
    const s = createSession(config);
    s.start(0);
    s.tick(3000);
    const before = s.getState();
    expect(s.answer('1', 3100)).toBe(false);
    expect(s.getState()).toBe(before);
  });

  it('rejects malformed actions with ConfigError, leaving the state as it was', () => {
    const s = createSession(config);
    s.start(0);
    const before = s.getState();
    expect(() => s.tick(Number.NaN)).toThrow(ConfigError);
    expect(() => s.dispatch({ type: 'jump' } as unknown as SessionAction)).toThrow(ConfigError);
    expect(() => s.dispatch(null as unknown as SessionAction)).toThrow(ConfigError);
    expect(() =>
      s.dispatch({ type: 'answer', input: 5, atMs: 1 } as unknown as SessionAction),
    ).toThrow(ConfigError);
    expect(s.getState()).toBe(before);
  });
});

describe('reduce', () => {
  it('is pure: same inputs give equal states, and inputs are not changed', () => {
    const a = initialState(config);
    expect(Object.isFrozen(a)).toBe(true);
    const b1 = reduce(a, { type: 'start', atMs: 0 });
    const b2 = reduce(a, { type: 'start', atMs: 0 });
    expect(b1).toEqual(b2);
    expect(a.phase).toBe('idle');
    expect(Object.isFrozen(b1)).toBe(true);
  });

  it('replays a recorded action log to the expected states', () => {
    const terms = prepareRound(config, 0).terms;
    const sum = terms.reduce((a, t) => a + t.sign * t.value, 0);
    const log: SessionAction[] = [
      { type: 'start', atMs: 0 },
      { type: 'tick', atMs: 3100 },
      { type: 'tick', atMs: 4900 },
      { type: 'answer', input: String(sum), atMs: 6000 },
      { type: 'start', atMs: 7000 },
      { type: 'abort' },
    ];
    let s = initialState(config);
    const seen = log.map((action) => {
      s = reduce(s, action);
      return [s.phase, s.roundIndex, s.cursor, s.promptAtMs, s.result?.responseMs ?? null];
    });
    expect(seen).toEqual([
      ['countdown', 0, 1, null, null],
      ['flashing', 0, 4, null, null],
      ['answering', 0, 10, 4900, null],
      ['result', 0, 10, 4900, 1100],
      ['countdown', 1, 1, null, null],
      ['idle', 2, 0, null, null],
    ]);
    expect(s.stats).toEqual({ answered: 1, correct: 1 });
  });

  it('freezes the round it prepares', () => {
    const round = prepareRound(config, 0);
    expect(Object.isFrozen(round.terms)).toBe(true);
    expect(Object.isFrozen(round.terms[0])).toBe(true);
    expect(Object.isFrozen(round.schedule.events)).toBe(true);
  });

  it('keeps its invariants under any sequence of actions', () => {
    const action = fc.oneof(
      fc.record({ type: fc.constant('start' as const), atMs: fc.integer({ min: 0, max: 20_000 }) }),
      fc.record({ type: fc.constant('tick' as const), atMs: fc.integer({ min: 0, max: 20_000 }) }),
      fc.record({
        type: fc.constant('answer' as const),
        input: fc.oneof(fc.constant(''), fc.constant('15'), fc.string({ maxLength: 6 })),
        atMs: fc.integer({ min: 0, max: 20_000 }),
      }),
      fc.constant({ type: 'abort' as const }),
    );
    fc.assert(
      fc.property(fc.array(action, { maxLength: 40 }), (actions) => {
        let s = initialState(config);
        let answers = 0;
        for (const a of actions) {
          const before = s;
          s = reduce(s, a);
          if (a.type === 'answer' && s !== before) answers++;
          if (before.round !== null && s.round === before.round && before.lastTickMs !== null) {
            expect(s.lastTickMs ?? 0).toBeGreaterThanOrEqual(before.lastTickMs);
          }
          expect(s.cursor).toBeLessThanOrEqual(s.round?.schedule.events.length ?? 0);
          expect(s.droppedShows).toBeLessThanOrEqual(config.sequence.count);
          expect(s.stats.answered).toBe(answers);
          expect(s.shown === null || s.phase === 'flashing').toBe(true);
          expect(s.countdown === null || s.phase === 'countdown').toBe(true);
          expect(s.round === null).toBe(s.phase === 'idle');
          expect(s.result === null).toBe(s.phase !== 'result');
          expect(s.promptAtMs === null).toBe(s.phase !== 'answering' && s.phase !== 'result');
        }
      }),
    );
  });
});

describe('subscribe', () => {
  it('notifies on changes only, until unsubscribed', () => {
    const s = createSession(config);
    const listener = vi.fn();
    const off = s.subscribe(listener);
    s.tick(5); // illegal: no change
    expect(listener).not.toHaveBeenCalled();
    s.start(0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(s.getState());
    off();
    s.tick(1000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('never shows listeners states out of order when one dispatches', () => {
    const s = createSession(config);
    const seenByB: string[] = [];
    s.subscribe((state) => {
      if (state.phase === 'countdown' && state.countdown === 3) s.tick(3000);
    });
    s.subscribe((state) => seenByB.push(`${state.phase}:${String(state.cursor)}`));
    s.start(0);
    expect(seenByB).toEqual(['flashing:4']);
    expect(s.getState().phase).toBe('flashing');
  });

  it('stops calling a listener removed during a notification', () => {
    const s = createSession(config);
    const late = vi.fn();
    let off = (): void => undefined;
    s.subscribe(() => {
      off();
    });
    off = s.subscribe(late);
    s.start(0);
    expect(late).not.toHaveBeenCalled();
  });

  it('still notifies every listener when one throws, then rethrows', () => {
    const s = createSession(config);
    const bad = vi.fn(() => {
      throw new Error('ui bug');
    });
    const good = vi.fn();
    s.subscribe(bad);
    s.subscribe(good);
    expect(() => s.start(0)).toThrow('ui bug');
    expect(good).toHaveBeenCalledTimes(1);
    expect(s.getState().phase).toBe('countdown');
  });
});

describe('configuration', () => {
  it('is checked when the session is created', () => {
    const bad = (patch: Partial<SessionConfig<string>>): SessionConfig<string> => ({
      ...config,
      ...patch,
    });
    expect(() => createSession(bad({ sequence: { ...config.sequence, count: 0 } }))).toThrow(
      ConfigError,
    );
    expect(() =>
      createSession(bad({ schedule: { timing: { kind: 'fixed', flashMs: 0, gapMs: 0 } } })),
    ).toThrow(ConfigError);
    expect(() => createSession(bad({ seed: { s: 1 } as unknown as string }))).toThrow();
  });

  it('is snapshotted: changing the original afterwards changes nothing', () => {
    const mine = {
      ...config,
      sequence: { ...config.sequence, source: { kind: 'digits' as const, digits: 1 } },
    };
    const s = createSession(mine);
    (mine.sequence.source as { digits: number }).digits = 5;
    (mine as { seed: string }).seed = 'other';
    s.start(0);
    expect(s.getState().round).toEqual(prepareRound(config, 0));
    expect(Object.isFrozen(s.getState().config.sequence)).toBe(true);
  });

  it('rejects configs and schedules that are not objects', () => {
    expect(() => createSession(null as unknown as SessionConfig<string>)).toThrow(ConfigError);
    expect(() =>
      createSession({
        ...config,
        schedule: 'fast' as unknown as SessionConfig<string>['schedule'],
      }),
    ).toThrow(ConfigError);
    expect(() => createSession({ ...config, seed: 1.5 })).toThrow(ConfigError);
  });

  it('rejects a representation that cannot show the generated values', () => {
    const fewDigits: Representation<string> = {
      id: 'few',
      values: [1, 2],
      present: (v) => String(v),
    };
    expect(() => createSession({ ...config, representation: fewDigits })).toThrow(ConfigError);
  });
});
