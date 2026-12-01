import { describe, expect, it } from 'vitest';
import { LocalizedError, message } from '../../i18n/messages';
import { failureRule, sameRule } from './validation-rule';

describe('the rule a failure breaks', () => {
  it('is the key and parameters of a localized failure', () => {
    const failure = new LocalizedError(message('errors.numeric.minAboveMax', { min: '2' }));
    expect(failureRule(failure, { probe: 1 })).toEqual({
      code: 'errors.numeric.minAboveMax',
      parameters: { min: '2' },
    });
  });

  it('is the cause of a failure that only names the field', () => {
    const cause = new LocalizedError(message('errors.text.lengths'));
    const named = new LocalizedError(message('errors.namedField', { name: 'Title', message: '' }), { cause });
    expect(failureRule(named, null)).toEqual({ code: 'errors.text.lengths', parameters: undefined });
    const uncaused = new LocalizedError(message('errors.namedField', { name: 'Title' }));
    expect(failureRule(uncaused, null).code).toBe('errors.namedField');
    const otherWithCause = new LocalizedError(message('errors.media.dimensions'), { cause });
    expect(failureRule(otherWithCause, null).code).toBe('errors.media.dimensions');
  });

  it('identifies a model failure by its kind and the probe that raised it, never by its text', () => {
    expect(failureRule(new TypeError('Some English text'), { setting: 'regex' })).toEqual({
      code: 'model.TypeError',
      parameters: { setting: 'regex' },
    });
    expect(failureRule('thrown text', 7)).toEqual({ code: 'model.string', parameters: 7 });
  });
});

describe('comparing rules', () => {
  it('ignores the order of keys at every depth', () => {
    expect(
      sameRule(
        { code: 'a', parameters: { b: 1, a: { d: [1, { y: 2, x: 1 }], c: 2 } } },
        { parameters: { a: { c: 2, d: [1, { x: 1, y: 2 }] }, b: 1 }, code: 'a' },
      ),
    ).toBe(true);
  });

  it('tells apart rules that differ in a code, a value or the order of a list', () => {
    expect(sameRule({ code: 'a' }, { code: 'b' })).toBe(false);
    expect(sameRule({ code: 'a', parameters: { x: 1 } }, { code: 'a', parameters: { x: 2 } })).toBe(false);
    expect(sameRule({ code: 'a', parameters: [1, 2] }, { code: 'a', parameters: [2, 1] })).toBe(false);
    expect(sameRule({ code: 'a', parameters: { x: { y: 1 } } }, { code: 'a', parameters: { x: { y: 2 } } })).toBe(
      false,
    );
  });
});
