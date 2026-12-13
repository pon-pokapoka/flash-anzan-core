import { describe, expect, it } from 'vitest';
import { VERSION } from '../src/index.js';

describe('package entry', () => {
  it('exports a semver version', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
