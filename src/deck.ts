/**
 * Decks of flash cards, for study modes: deal a group of cards in a random
 * order, each once, or draw from it at random without end.
 */
import { ConfigError } from './errors.js';
import { MAX_POOL_SIZE } from './generate.js';
import type { Rng } from './rng.js';

/**
 * How a deck deals:
 * - `shuffle`: a random permutation, each card once, then it runs out;
 * - `random`: every draw picks any card, uniformly, so cards may repeat.
 */
export const DECK_ORDERS = Object.freeze(['shuffle', 'random'] as const);
export type DeckOrder = (typeof DECK_ORDERS)[number];

/** A deck being dealt. */
export interface Deck<T> {
  /** How many cards the deck holds. */
  readonly size: number;
  /** How many cards have been drawn so far. */
  readonly drawn: number;
  /** The next card; null once a shuffled deck has dealt every card (random: never). */
  draw(): T | null;
}

/**
 * A deck of `cards` dealt in `order`, its randomness from `rng`; the same
 * seed deals the same cards. The deck keeps its own copy of the list.
 * @throws {ConfigError} `invalid` for an empty list, more than
 *   {@link MAX_POOL_SIZE} cards, an unknown order or a missing `rng`.
 */
export function createDeck<T>(cards: readonly T[], order: DeckOrder, rng: Rng): Deck<T> {
  // Checked as given: callers may pass values from outside TypeScript.
  const list: unknown = cards;
  const generator: unknown = rng;
  if (!Array.isArray(list)) throw new ConfigError('invalid', 'cards must be a list');
  if (cards.length === 0) throw new ConfigError('invalid', 'a deck needs at least one card');
  if (cards.length > MAX_POOL_SIZE)
    throw new ConfigError('invalid', `a deck holds at most ${String(MAX_POOL_SIZE)} cards`);
  if (!(DECK_ORDERS as readonly unknown[]).includes(order))
    throw new ConfigError('invalid', `order must be one of ${DECK_ORDERS.join(', ')}`);
  if (
    typeof generator !== 'object' ||
    generator === null ||
    typeof (generator as Partial<Rng>).shuffle !== 'function' ||
    typeof (generator as Partial<Rng>).pick !== 'function'
  )
    throw new ConfigError('invalid', 'rng must be an Rng');

  const pile: readonly T[] = order === 'shuffle' ? rng.shuffle(cards) : [...cards];
  let drawn = 0;
  return {
    size: pile.length,
    get drawn() {
      return drawn;
    },
    draw(): T | null {
      if (order === 'random') {
        drawn++;
        return rng.pick(pile);
      }
      if (drawn >= pile.length) return null;
      // In range: pile[drawn] is a card (which may itself be undefined).
      return pile[drawn++] as T;
    },
  };
}
