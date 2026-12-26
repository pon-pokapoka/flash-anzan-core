import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createDeck, DECK_ORDERS, type DeckOrder } from '../src/deck.js';
import { ConfigError } from '../src/errors.js';
import { MAX_POOL_SIZE } from '../src/generate.js';
import * as entry from '../src/index.js';
import { createRng, type Rng } from '../src/rng.js';

const CARDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

function drawAll<T>(deck: { draw(): T | null }): T[] {
  const dealt: T[] = [];
  for (let card = deck.draw(); card !== null; card = deck.draw()) dealt.push(card);
  return dealt;
}

describe('createDeck', () => {
  it('offers the two orders, from the entry point too', () => {
    expect(DECK_ORDERS).toEqual(['shuffle', 'random']);
    expect(entry.createDeck).toBe(createDeck);
    expect(entry.DECK_ORDERS).toBe(DECK_ORDERS);
  });

  describe('shuffle', () => {
    it('deals each card once, then returns null', () => {
      const deck = createDeck(CARDS, 'shuffle', createRng('a'));
      expect(deck.size).toBe(8);
      expect(deck.drawn).toBe(0);
      const dealt = drawAll(deck);
      expect([...dealt].sort((a, b) => a - b)).toEqual(CARDS);
      expect(dealt).not.toEqual(CARDS);
      expect(deck.drawn).toBe(8);
      expect(deck.draw()).toBeNull();
      expect(deck.drawn).toBe(8);
    });

    it('is a permutation of the cards for any seed and list', () => {
      fc.assert(
        fc.property(
          fc.string(),
          fc.array(fc.integer(), { minLength: 1, maxLength: 50 }),
          (seed, cards) => {
            const dealt = drawAll(createDeck(cards, 'shuffle', createRng(seed)));
            expect([...dealt].sort((a, b) => a - b)).toEqual([...cards].sort((a, b) => a - b));
          },
        ),
      );
    });

    it('deals the same order for the same seed, and another for another', () => {
      const deal = (seed: string): number[] =>
        drawAll(createDeck(CARDS, 'shuffle', createRng(seed)));
      expect(deal('a')).toEqual(deal('a'));
      expect(deal('a')).not.toEqual(deal('b'));
    });

    it('deals cards of any kind, the same objects', () => {
      const cards = [{ id: 'x' }, { id: 'y' }];
      const dealt = drawAll(createDeck(cards, 'shuffle', createRng('a')));
      expect(dealt).toHaveLength(2);
      for (const card of cards) expect(dealt).toContain(card);
    });
  });

  describe('random', () => {
    it('draws from the cards without end, repeating some', () => {
      const deck = createDeck(CARDS, 'random', createRng('a'));
      const drawn = Array.from({ length: 400 }, () => deck.draw());
      expect(drawn.every((card) => card !== null && CARDS.includes(card))).toBe(true);
      expect(new Set(drawn).size).toBe(CARDS.length);
      expect(drawn.some((card, i) => i > 0 && card === drawn[i - 1])).toBe(true);
      expect(deck.drawn).toBe(400);
    });

    it('draws roughly uniformly', () => {
      const deck = createDeck(CARDS, 'random', createRng('uniform'));
      const counts = new Map<number, number>();
      for (let i = 0; i < 8000; i++) {
        const card = deck.draw() ?? 0;
        counts.set(card, (counts.get(card) ?? 0) + 1);
      }
      for (const card of CARDS) expect(counts.get(card)).toBeGreaterThan(850);
      for (const card of CARDS) expect(counts.get(card)).toBeLessThan(1150);
    });

    it('stays in the cards for any seed and list', () => {
      fc.assert(
        fc.property(
          fc.string(),
          fc.array(fc.integer(), { minLength: 1, maxLength: 20 }),
          (seed, cards) => {
            const deck = createDeck(cards, 'random', createRng(seed));
            for (let i = 0; i < 30; i++) expect(cards).toContain(deck.draw());
          },
        ),
      );
    });
  });

  it('keeps its own copy of the cards', () => {
    for (const order of DECK_ORDERS) {
      const mine = [1, 2, 3];
      const deck = createDeck(mine, order, createRng('a'));
      mine.length = 0;
      mine.push(99);
      expect(deck.size).toBe(3);
      const dealt = Array.from({ length: 3 }, () => deck.draw());
      expect(dealt.every((card) => card !== null && card >= 1 && card <= 3)).toBe(true);
    }
  });

  const refused = (call: () => unknown): void => {
    expect(call).toThrow(ConfigError);
    try {
      call();
    } catch (error) {
      expect((error as ConfigError).code).toBe('invalid');
    }
  };

  it.each([
    ['no cards', [], 'shuffle'],
    ['too many cards', Array.from({ length: MAX_POOL_SIZE + 1 }, (_, i) => i), 'random'],
    ['a list that is not one', 'cards', 'shuffle'],
    ['an array-like', { length: 2, 0: 1, 1: 2 }, 'shuffle'],
    ['a null card, which would read as the end', [1, null, 3], 'shuffle'],
    ['an undefined card', [1, undefined, 3], 'random'],
    [
      'a hole, which reads as undefined',
      Object.assign(new Array<number>(3), { 0: 1, 2: 3 }),
      'shuffle',
    ],
    ['an unknown order', CARDS, 'sorted'],
    ['an inherited name as the order', CARDS, 'toString'],
  ])('refuses %s', (_name, cards, order) => {
    refused(() => createDeck(cards as readonly number[], order as DeckOrder, createRng('a')));
  });

  it.each([
    ['a missing generator', undefined],
    ['null', null],
    ['an object without its methods', {}],
    ['a generator without pick', { shuffle: () => [] }],
    ['a generator without shuffle', { pick: () => 1 }],
  ])('refuses %s as the generator', (_name, rng) => {
    refused(() => createDeck(CARDS, 'shuffle', rng as Rng));
  });

  it('copies by index, so an iterator yielding more cannot pass the size check', () => {
    const cards = [1, 2, 3];
    Object.defineProperty(cards, Symbol.iterator, {
      *value() {
        // Far more than the list's length (an endless one would exhaust memory).
        for (let i = 0; i <= MAX_POOL_SIZE * 10; i++) yield 0;
      },
    });
    for (const order of DECK_ORDERS) {
      const deck = createDeck(cards, order, createRng('a'));
      expect(deck.size).toBe(3);
      expect([deck.draw(), deck.draw(), deck.draw()].every((c) => c !== null && c > 0)).toBe(true);
    }
  });

  it('turns a list that throws while read into a ConfigError', () => {
    const cards = new Proxy([1, 2, 3], {
      get(target, key, receiver) {
        if (key === '1') throw new Error('boom');
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    refused(() => createDeck(cards, 'shuffle', createRng('a')));
  });

  it.each([['abc'], [Number.NaN], [-1], [2.5], [Number.POSITIVE_INFINITY]])(
    'refuses a list whose length reads as %j',
    (length) => {
      const cards = new Proxy([1, 2, 3], {
        get(target, key, receiver) {
          if (key === 'length') return length;
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
      refused(() => createDeck(cards, 'random', createRng('a')));
    },
  );

  it('refuses a revoked proxy as the list', () => {
    const { proxy, revoke } = Proxy.revocable([1, 2, 3], {});
    revoke();
    refused(() => createDeck(proxy, 'shuffle', createRng('a')));
  });

  it('is frozen', () => {
    const deck = createDeck(CARDS, 'shuffle', createRng('a'));
    expect(Object.isFrozen(deck)).toBe(true);
    deck.draw();
    expect(deck.drawn).toBe(1);
  });

  // Pinned, so a change to how decks use the generator can't pass unnoticed.
  it('deals a known order for a known seed', () => {
    const shuffled = createDeck(CARDS, 'shuffle', createRng('golden'));
    expect(drawAll(shuffled)).toEqual([1, 3, 2, 6, 8, 5, 7, 4]);
    const random = createDeck(CARDS, 'random', createRng('golden'));
    expect(Array.from({ length: 10 }, () => random.draw())).toEqual([4, 2, 1, 4, 4, 2, 4, 6, 2, 4]);
  });

  it('accepts MAX_POOL_SIZE cards', () => {
    const cards = Array.from({ length: MAX_POOL_SIZE }, (_, i) => i);
    expect(drawAll(createDeck(cards, 'shuffle', createRng('a')))).toHaveLength(MAX_POOL_SIZE);
  });
});
