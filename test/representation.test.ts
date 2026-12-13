import { describe, expect, it, vi } from 'vitest';
import { ConfigError } from '../src/errors.js';
import { generateSequence, type Term } from '../src/generate.js';
import {
  digitRepresentation,
  MAX_ID_LENGTH,
  poolFor,
  presentSequence,
  type Representation,
} from '../src/representation.js';
import { createRng, type Rng } from '../src/rng.js';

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

/** A picture-based variant: several images for some values, gaps in its values. */
const IMAGES: Readonly<Record<number, readonly string[]>> = {
  1: ['crab-a', 'crab-b'],
  13: ['hercules'],
  31: ['andromeda-a', 'andromeda-b', 'andromeda-c'],
  42: ['orion'],
  104: ['sombrero-a', 'sombrero-b'],
};

interface ImageAsset {
  readonly imageId: string;
  readonly rotation: number;
}

const pictures: Representation<ImageAsset> = {
  id: 'test-pictures',
  values: [1, 13, 31, 42, 104],
  present(value: number, rng: Rng): ImageAsset {
    return { imageId: rng.pick(IMAGES[value] ?? []), rotation: rng.int(0, 3) * 90 };
  },
};

const terms = (...values: number[]): Term[] => values.map((value) => ({ value, sign: 1 }));

describe('digitRepresentation', () => {
  it('shows any value as its digits', () => {
    expect(digitRepresentation.id).toBe('digits');
    expect(digitRepresentation.values).toBeUndefined();
    const out = presentSequence(
      digitRepresentation,
      [
        { value: 7, sign: 1 },
        { value: 120, sign: -1 },
      ],
      createRng(1),
    );
    expect(out).toEqual([
      { value: 7, sign: 1, asset: '7' },
      { value: 120, sign: -1, asset: '120' },
    ]);
  });
});

describe('poolFor', () => {
  it('is a pool of exactly the values the variant can show', () => {
    expect(poolFor(pictures)).toEqual({ kind: 'pool', values: [1, 13, 31, 42, 104] });
  });

  it('feeds generateSequence, so only those values come up', () => {
    const seq = generateSequence({ source: poolFor(pictures), count: 200 }, createRng('g'));
    expect(seq.every((t) => pictures.values?.includes(t.value))).toBe(true);
    expect(presentSequence(pictures, seq, createRng('g'))).toHaveLength(200);
  });

  it('needs a values list', () => {
    expectInvalid(() => poolFor(digitRepresentation));
  });
});

describe('presentSequence', () => {
  it('keeps each term and adds its asset, in order', () => {
    const out = presentSequence(pictures, terms(31, 1, 104), createRng('p'));
    expect(out.map((s) => s.value)).toEqual([31, 1, 104]);
    expect(out.every((s) => IMAGES[s.value]?.includes(s.asset.imageId))).toBe(true);
  });

  it('is deterministic for the same seed', () => {
    const seq = terms(1, 31, 104, 31, 1, 13, 42);
    expect(presentSequence(pictures, seq, createRng('s'))).toEqual(
      presentSequence(pictures, seq, createRng('s')),
    );
  });

  it('pins its output (replays depend on it)', () => {
    const out = presentSequence(pictures, terms(1, 31, 104, 31), createRng('kat'));
    expect(out.map((s) => s.asset)).toEqual([
      { imageId: 'crab-a', rotation: 180 },
      { imageId: 'andromeda-b', rotation: 0 },
      { imageId: 'sombrero-b', rotation: 270 },
      { imageId: 'andromeda-b', rotation: 180 },
    ]);
  });

  it('does not depend on how much the root rng was used', () => {
    const seq = terms(1, 31, 104, 31, 1);
    const fresh = createRng('root');
    const used = createRng('root');
    for (let i = 0; i < 50; i++) used.nextUint32();
    expect(presentSequence(pictures, seq, used)).toEqual(presentSequence(pictures, seq, fresh));
  });

  it('draws from the presentation fork of the rng', () => {
    const seen: number[] = [];
    const probe: Representation<number> = {
      id: 'probe',
      present: (_value, rng) => {
        const x = rng.nextUint32();
        seen.push(x);
        return x;
      },
    };
    presentSequence(probe, terms(5, 6), createRng('fork'));
    const expected = createRng('fork').fork('presentation');
    expect(seen).toEqual([expected.nextUint32(), expected.nextUint32()]);
  });

  it('rejects values the variant cannot show, before presenting any', () => {
    const present = vi.fn((value: number, rng: Rng) => pictures.present(value, rng));
    const spy: Representation<ImageAsset> = { ...pictures, present };
    expectInvalid(() => presentSequence(spy, terms(1, 31, 40), createRng(1)));
    expect(present).not.toHaveBeenCalled();
  });

  it('rejects malformed terms', () => {
    expectInvalid(() =>
      presentSequence(digitRepresentation, [{ value: 1.5, sign: 1 }], createRng(1)),
    );
    expectInvalid(() =>
      presentSequence(
        digitRepresentation,
        [{ value: 1, sign: 2 } as unknown as Term],
        createRng(1),
      ),
    );
    expectInvalid(() =>
      presentSequence(digitRepresentation, 'x' as unknown as Term[], createRng(1)),
    );
    expectInvalid(() =>
      presentSequence(digitRepresentation, [null] as unknown as Term[], createRng(1)),
    );
    expectInvalid(() =>
      presentSequence(digitRepresentation, terms(...new Array<number>(1001).fill(1)), createRng(1)),
    );
  });
});

describe('representation validation', () => {
  const withPatch = (patch: Record<string, unknown>): Representation<unknown> => ({
    ...pictures,
    ...patch,
  });

  it.each<[string, Record<string, unknown>]>([
    ['empty id', { id: '' }],
    ['uppercase id', { id: 'Pictures' }],
    ['id with spaces', { id: 'my pictures' }],
    ['id starting with a hyphen', { id: '-pictures' }],
    ['id too long', { id: 'a'.repeat(MAX_ID_LENGTH + 1) }],
    ['non-string id', { id: 7 }],
    ['values not an array', { values: 'all' }],
    ['duplicate values', { values: [1, 1] }],
    ['empty values', { values: [] }],
    ['negative value', { values: [-1] }],
    // eslint-disable-next-line no-sparse-arrays
    ['hole in values', { values: [1, , 3] }],
    ['present not a function', { present: 'image' }],
  ])('rejects %s', (_name, patch) => {
    expectInvalid(() => presentSequence(withPatch(patch), terms(1), createRng(1)));
  });

  it('rejects a representation that is not an object', () => {
    expectInvalid(() =>
      presentSequence(null as unknown as Representation<unknown>, terms(1), createRng(1)),
    );
  });

  it('accepts the longest id', () => {
    const rep = { ...digitRepresentation, id: 'a'.repeat(MAX_ID_LENGTH) };
    expect(presentSequence(rep, terms(1), createRng(1))).toHaveLength(1);
  });
});
