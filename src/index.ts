/** The library version, kept in step with package.json. */
export const VERSION = '0.0.0';
export { createRng, MAX_SEED_LENGTH, type Rng } from './rng.js';
export { ConfigError, type ConfigErrorCode } from './errors.js';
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
