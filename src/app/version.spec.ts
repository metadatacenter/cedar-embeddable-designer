/** Keeps the header version bound to `package.json` rather than a hardcoded literal. */
import { describe, expect, it } from 'vitest';
import { version } from '../../package.json';
import { CED_VERSION } from './version';

describe('the designer version', () => {
  it('is the version of the package that ships', () => {
    expect(CED_VERSION).toBe(version);
  });

  it('is a version rather than a placeholder', () => {
    expect(CED_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
