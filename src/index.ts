/** The library version, kept in step with package.json. */
export const VERSION = '0.1.0';
export { createRng, MAX_SEED_LENGTH, type Rng } from './rng.js';
export { ConfigError, type ConfigErrorCode } from './errors.js';
export { createDeck, DECK_ORDERS, type Deck, type DeckOrder } from './deck.js';
export {
  generateSequence,
  MAX_COUNT,
  MAX_DIGITS,
  MAX_POOL_SIZE,
  MAX_VALUE,
  MAX_WEIGHT_TOTAL,
  type DigitsSource,
  type NumberSource,
  type PoolSource,
  type RangeSource,
  type SequenceOptions,
  type SubtractionOptions,
  type Term,
} from './generate.js';
export {
  buildSchedule,
  DEFAULT_SHOW_PERCENT,
  MAX_COUNTDOWN_STEPS,
  MAX_STEP_MS,
  MAX_TOTAL_MS,
  type CountdownEvent,
  type CountdownOptions,
  type EndEvent,
  type FixedTiming,
  type HideEvent,
  type Schedule,
  type ScheduleEvent,
  type ScheduleOptions,
  type ShowEvent,
  type Timing,
  type TotalTiming,
} from './schedule.js';
export {
  digitRepresentation,
  MAX_ID_LENGTH,
  poolFor,
  presentSequence,
  PRESENTATION_STREAM,
  type Representation,
  type Stimulus,
} from './representation.js';
export {
  checkAnswer,
  expectedAnswer,
  MAX_ANSWER_LENGTH,
  parseAnswer,
  type AnswerResult,
  type AnswerTiming,
  type ParsedAnswer,
  type ParseError,
  type ParseResult,
  type UnparsedAnswer,
} from './answer.js';
export {
  createSession,
  initialState,
  MAX_ROUND,
  prepareRound,
  reduce,
  type Phase,
  type PreparedRound,
  type Session,
  type SessionAction,
  type SessionConfig,
  type SessionState,
  type SessionStats,
} from './session.js';
