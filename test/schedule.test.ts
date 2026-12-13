import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../src/errors.js';
import {
  buildSchedule,
  MAX_COUNTDOWN_STEPS,
  MAX_STEP_MS,
  MAX_TOTAL_MS,
  type CountdownOptions,
  type Schedule,
  type ScheduleEvent,
  type ScheduleOptions,
} from '../src/schedule.js';

const expectInvalid = (fn: () => unknown): void => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    expect((e as ConfigError).code).toBe('invalid');
    return;
  }
  expect.fail('expected a ConfigError');
};

const ofKind = <K extends ScheduleEvent['kind']>(
  s: Schedule,
  kind: K,
): Extract<ScheduleEvent, { kind: K }>[] =>
  s.events.filter((e): e is Extract<ScheduleEvent, { kind: K }> => e.kind === kind);

/** Invariants every schedule must satisfy. */
function checkInvariants(s: Schedule, count: number): void {
  const countdown = ofKind(s, 'countdown');
  expect(countdown.map((e) => e.remaining)).toEqual(
    Array.from({ length: countdown.length }, (_, i) => countdown.length - i),
  );
  expect(s.events.slice(0, countdown.length)).toEqual(countdown);
  for (let i = 1; i < s.events.length; i++) {
    const a = s.events[i - 1];
    const b = s.events[i];
    expect(a && b && a.atMs <= b.atMs).toBe(true);
  }
  const shows = ofKind(s, 'show');
  const hides = ofKind(s, 'hide');
  expect(shows.map((e) => e.index)).toEqual(Array.from({ length: count }, (_, i) => i));
  expect(hides.map((e) => e.index)).toEqual(Array.from({ length: count }, (_, i) => i));
  for (let i = 0; i < count; i++) {
    const show = shows[i];
    const hide = hides[i];
    const nextShow = shows[i + 1];
    expect(show && hide && hide.atMs > show.atMs).toBe(true);
    if (hide && nextShow) {
      expect(hide.atMs).toBeLessThanOrEqual(nextShow.atMs);
      // A hide at the same moment as the next show comes first.
      expect(s.events.indexOf(hide)).toBeLessThan(s.events.indexOf(nextShow));
    }
  }
  const last = s.events[s.events.length - 1];
  expect(last?.kind).toBe('end');
  expect(ofKind(s, 'end')).toHaveLength(1);
  expect(s.durationMs).toBe(last?.atMs);
  for (const e of s.events) expect(Number.isSafeInteger(e.atMs) && e.atMs >= 0).toBe(true);
}

describe('fixed timing', () => {
  it('gives each number a slot of flashMs + gapMs, the last one included', () => {
    const s = buildSchedule({ count: 3, timing: { kind: 'fixed', flashMs: 500, gapMs: 200 } });
    expect(s.events).toEqual([
      { atMs: 0, kind: 'show', index: 0 },
      { atMs: 500, kind: 'hide', index: 0 },
      { atMs: 700, kind: 'show', index: 1 },
      { atMs: 1200, kind: 'hide', index: 1 },
      { atMs: 1400, kind: 'show', index: 2 },
      { atMs: 1900, kind: 'hide', index: 2 },
      { atMs: 2100, kind: 'end' },
    ]);
    expect(s.durationMs).toBe(2100);
  });

  it('allows no gap: hide comes before the next show at the same moment', () => {
    const s = buildSchedule({ count: 2, timing: { kind: 'fixed', flashMs: 300, gapMs: 0 } });
    checkInvariants(s, 2);
    expect(s.events.map((e) => e.kind)).toEqual(['show', 'hide', 'show', 'hide', 'end']);
  });
});

describe('total timing', () => {
  it('spans exactly totalMs', () => {
    for (const [count, totalMs] of [
      [15, 3000],
      [7, 1000],
      [3, 10],
      [1, 2],
      [1000, 3_600_000],
    ] as const) {
      const s = buildSchedule({ count, timing: { kind: 'total', totalMs } });
      checkInvariants(s, count);
      expect(s.durationMs).toBe(totalMs);
      expect(ofKind(s, 'show')[0]?.atMs).toBe(0);
    }
  });

  it('gives every number an equal slot, to within 1 ms', () => {
    const s = buildSchedule({ count: 7, timing: { kind: 'total', totalMs: 1000 } });
    const starts = [...ofKind(s, 'show').map((e) => e.atMs), s.durationMs];
    const slots = starts.slice(1).map((t, i) => t - (starts[i] ?? 0));
    expect(Math.max(...slots) - Math.min(...slots)).toBeLessThanOrEqual(1);
    expect(slots.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it('starts slot i at round(i * totalMs / count)', () => {
    const s = buildSchedule({ count: 3, timing: { kind: 'total', totalMs: 10, showPercent: 100 } });
    expect(ofKind(s, 'show').map((e) => e.atMs)).toEqual([0, 3, 7]);
    const t = buildSchedule({
      count: 6,
      timing: { kind: 'total', totalMs: 1000, showPercent: 50 },
    });
    expect(ofKind(t, 'show').map((e) => e.atMs)).toEqual([0, 167, 333, 500, 667, 833]);
    expect(ofKind(t, 'hide').map((e) => e.atMs)).toEqual([83, 250, 416, 583, 750, 916]);
  });

  it('shows each number for showPercent of its slot', () => {
    const s = buildSchedule({
      count: 4,
      timing: { kind: 'total', totalMs: 4000, showPercent: 50 },
    });
    expect(ofKind(s, 'hide').map((e) => e.atMs)).toEqual([500, 1500, 2500, 3500]);
  });

  it('defaults to showing for 75% of each slot', () => {
    const s = buildSchedule({ count: 2, timing: { kind: 'total', totalMs: 2000 } });
    expect(ofKind(s, 'hide').map((e) => e.atMs)).toEqual([750, 1750]);
  });

  it('with showPercent 100, hides each number as the next appears', () => {
    const s = buildSchedule({
      count: 3,
      timing: { kind: 'total', totalMs: 300, showPercent: 100 },
    });
    checkInvariants(s, 3);
    expect(ofKind(s, 'hide').map((e) => e.atMs)).toEqual([100, 200, 300]);
  });
});

describe('countdown', () => {
  it('counts down before the first number', () => {
    const s = buildSchedule({
      count: 1,
      timing: { kind: 'fixed', flashMs: 400, gapMs: 0 },
      countdown: { steps: 3, stepMs: 1000 },
    });
    expect(s.events).toEqual([
      { atMs: 0, kind: 'countdown', remaining: 3 },
      { atMs: 1000, kind: 'countdown', remaining: 2 },
      { atMs: 2000, kind: 'countdown', remaining: 1 },
      { atMs: 3000, kind: 'show', index: 0 },
      { atMs: 3400, kind: 'hide', index: 0 },
      { atMs: 3400, kind: 'end' },
    ]);
  });

  it('adds its length to the total duration', () => {
    const s = buildSchedule({
      count: 5,
      timing: { kind: 'total', totalMs: 2000 },
      countdown: { steps: 2, stepMs: 500 },
    });
    checkInvariants(s, 5);
    expect(s.durationMs).toBe(3000);
  });

  it('allows zero steps', () => {
    const s = buildSchedule({
      count: 1,
      timing: { kind: 'fixed', flashMs: 1, gapMs: 0 },
      countdown: { steps: 0 } as CountdownOptions,
    });
    expect(ofKind(s, 'countdown')).toHaveLength(0);
    expect(s.durationMs).toBe(1);
  });
});

describe('any valid options', () => {
  it('satisfy the invariants', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: 1, max: 200 }), fc.constant(1000)),
        fc.oneof(
          fc.record({
            kind: fc.constant('total' as const),
            perSlot: fc.integer({ min: 1, max: 3000 }),
            extra: fc.integer({ min: 0, max: 199 }),
            showPercent: fc.integer({ min: 1, max: 100 }),
          }),
          fc.record({
            kind: fc.constant('fixed' as const),
            // count <= 1000 slots of up to 3600 ms stay within the cap.
            flashMs: fc.integer({ min: 1, max: 1800 }),
            gapMs: fc.integer({ min: 0, max: 1800 }),
          }),
        ),
        fc.option(
          fc.record({
            steps: fc.integer({ min: 0, max: MAX_COUNTDOWN_STEPS }),
            stepMs: fc.integer({ min: 1, max: MAX_STEP_MS }),
          }),
          { nil: undefined },
        ),
        (count, t, countdown) => {
          // Slots long enough that showPercent of each is at least 1 ms.
          const timing: ScheduleOptions['timing'] =
            t.kind === 'total'
              ? {
                  kind: 'total',
                  totalMs: count * Math.max(t.perSlot, Math.ceil(100 / t.showPercent)) + t.extra,
                  showPercent: t.showPercent,
                }
              : t;
          const s = buildSchedule({ count, timing, ...(countdown ? { countdown } : {}) });
          checkInvariants(s, count);
          const lead = countdown ? countdown.steps * countdown.stepMs : 0;
          const starts = [...ofKind(s, 'show').map((e) => e.atMs), s.durationMs];
          const slots = starts.slice(1).map((t, i) => t - (starts[i] ?? 0));
          const hides = ofKind(s, 'hide').map((e) => e.atMs);
          if (timing.kind === 'total') {
            expect(s.durationMs).toBe(lead + timing.totalMs);
            expect(Math.max(...slots) - Math.min(...slots)).toBeLessThanOrEqual(1);
            const percent = timing.showPercent ?? 75;
            hides.forEach((h, i) => {
              expect(h).toBe((starts[i] ?? 0) + Math.floor(((slots[i] ?? 0) * percent) / 100));
            });
          } else {
            expect(s.durationMs).toBe(lead + count * (timing.flashMs + timing.gapMs));
            expect(slots.every((l) => l === timing.flashMs + timing.gapMs)).toBe(true);
            hides.forEach((h, i) => {
              expect(h).toBe((starts[i] ?? 0) + timing.flashMs);
            });
          }
        },
      ),
    );
  });
});

describe('validation', () => {
  const total = (totalMs: unknown, extra: Record<string, unknown> = {}): ScheduleOptions =>
    ({ count: 5, timing: { kind: 'total', totalMs, ...extra } }) as ScheduleOptions;
  const fixed = (flashMs: unknown, gapMs: unknown): ScheduleOptions =>
    ({ count: 5, timing: { kind: 'fixed', flashMs, gapMs } }) as ScheduleOptions;

  it.each<[string, ScheduleOptions]>([
    ['count 0', { count: 0, timing: { kind: 'fixed', flashMs: 100, gapMs: 0 } }],
    ['count 1001', { count: 1001, timing: { kind: 'fixed', flashMs: 100, gapMs: 0 } }],
    ['totalMs 0', total(0)],
    ['negative totalMs', total(-1000)],
    ['NaN totalMs', total(Number.NaN)],
    ['infinite totalMs', total(Infinity)],
    ['fractional totalMs', total(1000.5)],
    ['totalMs above the cap', total(MAX_TOTAL_MS + 1)],
    ['string totalMs', total('1000')],
    ['slots too short to show anything', total(5, { showPercent: 10 })],
    ['one number in 1 ms at the default 75%', { count: 1, timing: { kind: 'total', totalMs: 1 } }],
    ['showPercent 0', total(1000, { showPercent: 0 })],
    ['showPercent 101', total(1000, { showPercent: 101 })],
    ['fractional showPercent', total(1000, { showPercent: 50.5 })],
    ['flashMs 0', fixed(0, 0)],
    ['negative gapMs', fixed(100, -1)],
    ['NaN gapMs', fixed(100, Number.NaN)],
    ['flash run above the cap', fixed(MAX_TOTAL_MS, 0)],
    [
      'slots 1 ms over the cap',
      { count: 2, timing: { kind: 'fixed', flashMs: 1_000_000, gapMs: 800_001 } },
    ],
    ['unknown timing kind', { count: 5, timing: { kind: 'random' } } as unknown as ScheduleOptions],
    ['missing timing', { count: 5 } as unknown as ScheduleOptions],
    [
      'countdown that is not an object',
      {
        count: 1,
        timing: { kind: 'fixed', flashMs: 100, gapMs: 0 },
        countdown: 3,
      } as unknown as ScheduleOptions,
    ],
    [
      'too many countdown steps',
      {
        count: 1,
        timing: { kind: 'fixed', flashMs: 100, gapMs: 0 },
        countdown: { steps: MAX_COUNTDOWN_STEPS + 1, stepMs: 1000 },
      },
    ],
    [
      'countdown step of 0 ms',
      {
        count: 1,
        timing: { kind: 'fixed', flashMs: 100, gapMs: 0 },
        countdown: { steps: 3, stepMs: 0 },
      },
    ],
    [
      'countdown step above the cap',
      {
        count: 1,
        timing: { kind: 'fixed', flashMs: 100, gapMs: 0 },
        countdown: { steps: 3, stepMs: MAX_STEP_MS + 1 },
      },
    ],
  ])('rejects %s', (_name, options) => {
    expectInvalid(() => buildSchedule(options));
  });

  it('accepts slots that fill exactly the cap', () => {
    const s = buildSchedule({
      count: 2,
      timing: { kind: 'fixed', flashMs: 1_000_000, gapMs: 800_000 },
    });
    expect(s.durationMs).toBe(MAX_TOTAL_MS);
  });

  it('rejects options that are not an object', () => {
    expectInvalid(() => buildSchedule(null as unknown as ScheduleOptions));
  });

  it('ignores inherited properties', () => {
    const options = Object.create({ count: 5 }) as Record<string, unknown>;
    options['timing'] = { kind: 'fixed', flashMs: 100, gapMs: 0 };
    expectInvalid(() => buildSchedule(options as unknown as ScheduleOptions));
  });
});
