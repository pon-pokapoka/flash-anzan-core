/**
 * Decks of flash cards, for study modes: deal a group of cards in a random
 * order, each once, or draw from it at random without end.
 */
import { ConfigError } from './errors.js';
import { MAX_POOL_SIZE } from './generate.js';
import type { Rng } from './rng.js';
import { invalid } from './validate.js';

/**
 * How a deck deals:
 * - `shuffle`: a random permutation, each card once, then it runs out;
 * - `random`: every draw picks any card, uniformly, so cards may repeat.
 */
export const DECK_ORDERS = Object.freeze(['shuffle', 'random'] as const);
export type DeckOrder = (typeof DECK_ORDERS)[number];

/** A deck being dealt; frozen. To deal again, make a new deck. */
export interface Deck<T> {
  /** How many cards the deck holds. */
  readonly size: number;
  /** How many cards have been drawn so far (in random order, it can pass `size`). */
  readonly drawn: number;
  /** The next card; null once a shuffled deck has dealt every card (random: never). */
  draw(): T | null;
}

/**
 * A deck of `cards` dealt in `order`, its randomness from `rng`; the same
 * seed deals the same cards. The deck keeps its own copy of the list. The
 * generator is trusted to be a working {@link Rng}.
 * @throws {ConfigError} `invalid` for anything but an array of 1 to
 *   {@link MAX_POOL_SIZE} cards, none of them null or undefined (null marks
 *   the end), for an unknown order, or for a missing `rng`.
 */
export function createDeck<T extends string | number | bigint | boolean | symbol | object>(
  cards: readonly T[],
  order: DeckOrder,
  rng: Rng,
): Deck<T> {
  const pile = copy(cards);
  if (!(DECK_ORDERS as readonly unknown[]).includes(order))
    throw invalid(`order must be one of ${DECK_ORDERS.join(', ')}`);
  const generator: unknown = rng;
  if (
    typeof generator !== 'object' ||
    generator === null ||
    typeof (generator as Partial<Rng>).shuffle !== 'function' ||
    typeof (generator as Partial<Rng>).pick !== 'function'
  )
    throw invalid('rng must be an Rng');

  const dealt: readonly T[] = order === 'shuffle' ? rng.shuffle(pile) : pile;
  let drawn = 0;
  return Object.freeze({
    size: dealt.length,
    get drawn() {
      return drawn;
    },
    draw(): T | null {
      if (order === 'random') {
        drawn++;
        return rng.pick(dealt);
      }
      const card = dealt[drawn];
      if (card === undefined) return null;
      drawn++;
      return card;
    },
  });
}

/**
 * The cards, checked and copied by index: the length is read once, and
 * never through an iterator, so the size check holds for what is copied.
 */
function copy<T>(cards: readonly T[]): T[] {
  // Checked as given: callers may pass values from outside TypeScript.
  const list: unknown = cards;
  let pile: unknown[];
  try {
    // Inside the try: Array.isArray throws on a revoked proxy.
    if (!Array.isArray(list)) throw invalid('cards must be an array');
    // A proxy can report any length: only a whole number is one.
    const length: unknown = list.length;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
      throw invalid('cards must be an array');
    if (length === 0) throw invalid('a deck needs at least one card');
    if (length > MAX_POOL_SIZE)
      throw invalid(`a deck holds at most ${String(MAX_POOL_SIZE)} cards`);
    pile = Array.from({ length }, (_, i): unknown => (list as unknown[])[i]);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw invalid('cards could not be read');
  }
  if (pile.some((card) => card === null || card === undefined))
    throw invalid('cards must not be null or undefined');
  return pile as T[];
}
