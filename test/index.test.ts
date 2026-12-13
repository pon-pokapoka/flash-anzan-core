import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { VERSION } from '../src/index.js';

describe('package entry', () => {
  it('exports the version in package.json', () => {
    expect(VERSION).toBe(pkg.version);
  });
});
