import { defaultFormatError, defaultFromCef, defaultToCef, temporalDefaultError } from './field-default';
import { DurationSettings, Field, TemporalSettings } from '../models/types';

describe('temporal defaults at the CEF boundary', () => {
  const cases: Array<[TemporalSettings['type'], TemporalSettings['granularity'], string, string]> = [
    ['xsd:date', 'year', '2026', '2026-01-01'],
    ['xsd:date', 'month', '2026-09', '2026-09-01'],
    ['xsd:date', 'day', '2026-09-09', '2026-09-09'],
    ['xsd:time', 'hour', '14+05:30', '14:00:00+05:30'],
    ['xsd:time', 'minute', '14:30Z', '14:30:00Z'],
    ['xsd:time', 'second', '14:30:10', '14:30:10'],
    ['xsd:time', 'decimalSecond', '14:30:10.001-07:00', '14:30:10.001-07:00'],
    ['xsd:dateTime', 'day', '2026-09-09', '2026-09-09T00:00:00'],
    ['xsd:dateTime', 'hour', '2026-09-09T14', '2026-09-09T14:00:00'],
    ['xsd:dateTime', 'minute', '2026-09-09T14:30+05:30', '2026-09-09T14:30:00+05:30'],
    ['xsd:dateTime', 'second', '2026-09-09T14:30:10Z', '2026-09-09T14:30:10Z'],
    ['xsd:dateTime', 'decimalSecond', '2026-09-09T14:30:10.001Z', '2026-09-09T14:30:10.001Z'],
  ];
  it.each(cases)('converts %s at %s precision without moving the offset', (type, granularity, declared, instance) => {
    const field: Field = {
      id: 1,
      type: 'date',
      name: 'Date',
      status: 'optional',
      options: [],
      allowMultiple: false,
      temporal: { type, granularity, timezoneEnabled: true, inputTimeFormat: '24h' },
      defaultValue: { kind: 'temporal', value: declared },
    };
    expect(defaultToCef(field)).toEqual({ kind: 'temporal', value: instance });
    expect(defaultFromCef(field, { kind: 'temporal', value: instance })).toEqual(field.defaultValue);
  });
});

describe('temporal default validation', () => {
  it.each([
    ['xsd:date', 'day', '2024-02-29', true],
    ['xsd:date', 'day', '2025-02-29', false],
    ['xsd:date', 'month', '2026-13', false],
    ['xsd:date', 'month', '2026-09-01', false],
    ['xsd:time', 'minute', '23:59', true],
    ['xsd:time', 'minute', '24:00', false],
    ['xsd:time', 'second', '12:00:60', false],
    ['xsd:time', 'minute', '12:00:01', false],
    ['xsd:time', 'decimalSecond', '12:00:01.123', true],
    ['xsd:dateTime', 'minute', '2026-04-31T12:00', false],
    ['xsd:dateTime', 'minute', '2026-04-30T12:00+14:01', false],
    ['xsd:dateTime', 'minute', '2026-04-30T12:00-14:00', true],
  ] as const)('checks %s %s default %s', (type, granularity, value, valid) => {
    const field = { temporal: { type, granularity, timezoneEnabled: true } } as Field;
    expect(temporalDefaultError(field, { kind: 'temporal', value }) === null).toBe(valid);
  });
  it('rejects an offset when timezone is disabled', () => {
    const field = { temporal: { type: 'xsd:time', granularity: 'minute', timezoneEnabled: false } } as Field;
    expect(temporalDefaultError(field, { kind: 'temporal', value: '12:00Z' })).toContain('timezone');
  });
});

/** Renders a message as its key, so each test reads which diagnostic was chosen. */
const key = (name: string): string => name;

function defaultField(overrides: Partial<Field>): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Field',
    status: 'optional',
    options: [],
    allowMultiple: false,
    defaultValue: { kind: 'none' },
    ...overrides,
  };
}

function temporalField(
  type: TemporalSettings['type'],
  granularity: TemporalSettings['granularity'],
  timezoneEnabled = true,
): Field {
  return defaultField({
    type: type === 'xsd:time' ? 'time' : 'date',
    temporal: { type, granularity, timezoneEnabled, inputTimeFormat: '24h' },
  });
}

/**
 * The shared policy decides whether a temporal default is valid. The designer then explains why
 * one is not, and each explanation names a different thing to fix: the shape of the value, the
 * calendar date, the clock time, the number of parts the precision asks for, or the offset.
 */
describe('temporal default diagnostics', () => {
  it.each([
    ['xsd:date', 'day', '2026-9-1', 'defaultValue.temporal.pattern'],
    ['xsd:date', 'day', '1900-02-29', 'defaultValue.temporal.date'],
    ['xsd:date', 'day', '2026-00-10', 'defaultValue.temporal.date'],
    ['xsd:date', 'day', '2026-13-01', 'defaultValue.temporal.date'],
    ['xsd:date', 'day', '2026-04-00', 'defaultValue.temporal.date'],
    ['xsd:date', 'day', '2026-04-31', 'defaultValue.temporal.date'],
    ['xsd:date', 'year', '2026-09', 'defaultValue.temporal.precision'],
    ['xsd:date', 'month', '2026', 'defaultValue.temporal.precision'],
    ['xsd:date', 'month', '2026-09-01', 'defaultValue.temporal.precision'],
    ['xsd:time', 'minute', '24:00', 'defaultValue.temporal.time'],
    ['xsd:time', 'minute', '12:60', 'defaultValue.temporal.time'],
    ['xsd:time', 'second', '12:00:60', 'defaultValue.temporal.time'],
    ['xsd:time', 'hour', '12:30', 'defaultValue.temporal.precision'],
    ['xsd:time', 'minute', '12', 'defaultValue.temporal.precision'],
    ['xsd:time', 'second', '12:00:01.5', 'defaultValue.temporal.precision'],
    ['xsd:time', 'minute', '2026-04-30T12:00', 'defaultValue.temporal.pattern'],
    ['xsd:time', 'minute', '12:00+15:00', 'defaultValue.temporal.offset'],
    ['xsd:time', 'minute', '12:00+14:30', 'defaultValue.temporal.offset'],
    ['xsd:time', 'minute', '12:00+13:60', 'defaultValue.temporal.offset'],
    ['xsd:dateTime', 'minute', '2026-04-31T12:00', 'defaultValue.temporal.date'],
    ['xsd:dateTime', 'minute', '2026-04-30T25:00', 'defaultValue.temporal.time'],
    ['xsd:dateTime', 'minute', '2026-04-30 12:00', 'defaultValue.temporal.pattern'],
    ['xsd:dateTime', 'minute', '2026-04-30T12:00:01', 'defaultValue.temporal.precision'],
    ['xsd:dateTime', 'day', '2026-04-30T12:00', 'defaultValue.temporal.pattern'],
    ['xsd:dateTime', 'hour', '2026-04', 'defaultValue.temporal.pattern'],
    ['xsd:dateTime', 'day', '2026-04-31', 'defaultValue.temporal.date'],
    // Values at the edge of a calendar or clock range, refused only for their precision.
    ['xsd:date', 'year', '2026-12', 'defaultValue.temporal.precision'],
    ['xsd:date', 'month', '2024-02-29', 'defaultValue.temporal.precision'],
    ['xsd:date', 'month', '2000-02-29', 'defaultValue.temporal.precision'],
    ['xsd:time', 'hour', '23:30', 'defaultValue.temporal.precision'],
    ['xsd:time', 'minute', '12:59:01', 'defaultValue.temporal.precision'],
    ['xsd:time', 'minute', '12:00:59', 'defaultValue.temporal.precision'],
    ['xsd:time', 'decimalSecond', '12:00:01.5+15:00', 'defaultValue.temporal.offset'],
  ] as const)('explains a %s %s default %s as %s', (type, granularity, value, expected) => {
    expect(temporalDefaultError(temporalField(type, granularity), { kind: 'temporal', value }, key)).toBe(expected);
  });

  it.each([
    ['xsd:date', 'day', '2000-02-29'],
    ['xsd:time', 'decimalSecond', '12:00:01.5'],
    ['xsd:time', 'minute', '12:00+14:00'],
    ['xsd:time', 'minute', '12:00-13:59'],
    ['xsd:time', 'minute', '12:00Z'],
    ['xsd:time', 'minute', '12:59:00'],
    ['xsd:dateTime', 'minute', '2026-04-30T12:00:00'],
    ['xsd:dateTime', 'day', '2026-04-30'],
    ['xsd:dateTime', 'hour', '2026-04-30T12'],
  ] as const)('accepts a %s %s default %s', (type, granularity, value) => {
    expect(temporalDefaultError(temporalField(type, granularity), { kind: 'temporal', value }, key)).toBeNull();
  });

  it('explains any offset on a field without a time zone as the disabled time zone', () => {
    for (const value of ['12:00Z', '12:00+01:00'])
      expect(temporalDefaultError(temporalField('xsd:time', 'minute', false), { kind: 'temporal', value }, key)).toBe(
        'defaultValue.temporal.timezoneDisabled',
      );
  });

  it('reads a date or time field without temporal settings at day or minute precision', () => {
    const date = defaultField({ type: 'date' });
    expect(temporalDefaultError(date, { kind: 'temporal', value: '2026-09-09' }, key)).toBeNull();
    expect(temporalDefaultError(date, { kind: 'temporal', value: '2026-09' }, key)).toBe(
      'defaultValue.temporal.precision',
    );
    const time = defaultField({ type: 'time' });
    expect(temporalDefaultError(time, { kind: 'temporal', value: '10:00' }, key)).toBeNull();
    expect(temporalDefaultError(time, { kind: 'temporal', value: '10:00:00' }, key)).toBeNull();
    expect(temporalDefaultError({ ...time, legacyTemporal: 'ui' }, { kind: 'temporal', value: '10:00:00' }, key)).toBe(
      'defaultValue.temporal.precision',
    );
    expect(temporalDefaultError(time, { kind: 'temporal', value: '10:00:01' }, key)).toBe(
      'defaultValue.temporal.precision',
    );
    expect(temporalDefaultError(time, { kind: 'temporal', value: '10:00Z' }, key)).toBe(
      'defaultValue.temporal.timezoneDisabled',
    );
  });

  it('leaves a default that is not temporal to other checks', () => {
    expect(temporalDefaultError(temporalField('xsd:date', 'day'), { kind: 'literal', value: 'x' }, key)).toBeNull();
  });
});

describe('default formats', () => {
  it('refuses a default IRI that is not an absolute IRI', () => {
    const link = defaultField({ type: 'link' });
    expect(defaultFormatError(link, { kind: 'iri', iri: 'not an iri', label: null }, key)).toBe(
      'defaultValue.invalidIri',
    );
    expect(defaultFormatError(link, { kind: 'iri', iri: 'https://example.org/x', label: null }, key)).toBeNull();
  });

  it('checks an email or phone default by its own field type', () => {
    const email = defaultField({ type: 'email' });
    const phone = defaultField({ type: 'phone' });
    expect(defaultFormatError(email, { kind: 'literal', value: 'nobody' }, key)).toBe('defaultValue.invalidEmail');
    expect(defaultFormatError(email, { kind: 'literal', value: '+1 650 555 0100' }, key)).toBe(
      'defaultValue.invalidEmail',
    );
    expect(defaultFormatError(email, { kind: 'literal', value: 'a@example.org' }, key)).toBeNull();
    expect(defaultFormatError(phone, { kind: 'literal', value: 'a@example.org' }, key)).toBe(
      'defaultValue.invalidPhone',
    );
    expect(defaultFormatError(phone, { kind: 'literal', value: '+1 650 555 0100' }, key)).toBeNull();
  });

  it('applies no format to a text default or to an absent default', () => {
    const text = defaultField({ type: 'text' });
    for (const value of ['nobody', 'a@example.org', 'not an iri'])
      expect(defaultFormatError(text, { kind: 'literal', value }, key)).toBeNull();
    expect(defaultFormatError(defaultField({ type: 'email' }), { kind: 'none' }, key)).toBeNull();
    expect(defaultFormatError(defaultField({ type: 'link' }), { kind: 'none' }, key)).toBeNull();
  });
});

describe('a duration default', () => {
  const duration = (rules: Partial<DurationSettings>) =>
    defaultField({
      type: 'duration',
      duration: { coarsestGranularity: null, finestGranularity: null, minValue: null, maxValue: null, ...rules },
    });
  const error = (rules: Partial<DurationSettings>, value: string) =>
    defaultFormatError(duration(rules), { kind: 'duration', value }, key);

  it('is accepted inside its bounds, and on a bound', () => {
    for (const value of ['PT1H', 'PT2H', 'P1D']) expect(error({ minValue: 'PT1H', maxValue: 'P1D' }, value)).toBeNull();
    expect(defaultFormatError(defaultField({ type: 'duration' }), { kind: 'duration', value: 'PT1H' }, key)).toBeNull();
  });

  it('says which bound it is outside', () => {
    expect(error({ minValue: 'PT1H' }, 'PT59M')).toBe('fieldSettings.duration.below');
    expect(error({ maxValue: 'P1D' }, 'PT25H')).toBe('fieldSettings.duration.above');
  });

  it('says that it cannot be compared with a bound, as a month cannot with thirty days', () => {
    expect(error({ minValue: 'P30D' }, 'P1M')).toBe('fieldSettings.duration.incomparable');
    expect(error({ maxValue: 'P30D' }, 'P1M')).toBe('fieldSettings.duration.incomparable');
  });

  it('says that it is finer than the field records', () => {
    expect(error({ finestGranularity: 'minute' }, 'PT90S')).toBe('fieldSettings.duration.inexact');
  });

  it('is refused when it is not a duration', () => {
    expect(error({}, 'an hour')).toBe('defaultValue.invalid');
  });
});

describe('defaults at the CEF boundary beyond the declared precision', () => {
  it('drops the fraction CEF adds to a value declared to the second', () => {
    const dateTime = temporalField('xsd:dateTime', 'second');
    expect(defaultFromCef(dateTime, { kind: 'temporal', value: '2026-09-09T14:30:10.250Z' })).toEqual({
      kind: 'temporal',
      value: '2026-09-09T14:30:10Z',
    });
    const time = temporalField('xsd:time', 'second');
    expect(defaultFromCef(time, { kind: 'temporal', value: '14:30:10.5' })).toEqual({
      kind: 'temporal',
      value: '14:30:10',
    });
  });

  it('passes a default that is not temporal through unchanged in both directions', () => {
    const value = { kind: 'literal', value: 'x' } as const;
    const text = defaultField({ type: 'text', defaultValue: value });
    expect(defaultFromCef(text, value)).toBe(value);
    expect(defaultToCef(text)).toBe(value);
  });
});
