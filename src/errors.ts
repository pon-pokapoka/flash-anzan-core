/**
 * Why a configuration was refused:
 * - `invalid`: malformed or out of bounds (wrong type, too large, …).
 * - `unsatisfiable`: well-formed, but its constraints cannot all hold
 *   (e.g. more distinct values requested than the source has).
 */
export type ConfigErrorCode = 'invalid' | 'unsatisfiable';

/** A configuration the library refuses, with a machine-readable reason. */
export class ConfigError extends RangeError {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string) {
    super(message);
    this.name = 'ConfigError';
    this.code = code;
  }
}
