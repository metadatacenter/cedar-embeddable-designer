/** Keeps the header version bound to `package.json` rather than a hardcoded literal. */
import { describe, expect, it } from 'vitest';
import { version } from '../../package.json';
import { CED_VERSION, versionLabel } from './version';

describe('the designer version', () => {
  it('is the version of the package that ships', () => {
    expect(CED_VERSION).toBe(version);
  });

  it('says a local build is one, rather than naming the commit last published', () => {
    expect(versionLabel('1.0.15-dev.20261225.e0ca4c2', true)).toBe('1.0.15-local');
    expect(versionLabel('1.0.15-dev.20261225.e0ca4c2', false)).toBe('1.0.15-dev.20261225.e0ca4c2');
  });

  it('is a version rather than a placeholder', () => {
    expect(CED_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
