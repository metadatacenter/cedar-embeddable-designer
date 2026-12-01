import { describe, expect, it } from 'vitest';
import { Field } from '../models/types';
import { reducePrecision, truncateDecimal } from './precision-change';

describe('reducing precision', () => {
  it.each([
    ['xsd:date', 'month', 'year', '2021-11', '2021'],
    ['xsd:date', 'day', 'month', '2024-02-29', '2024-02'],
    ['xsd:dateTime', 'decimalSecond', 'second', '2024-02-29T23:59:59.987-10:00', '2024-02-29T23:59:59-10:00'],
    ['xsd:dateTime', 'second', 'minute', '2024-02-29T23:59:59Z', '2024-02-29T23:59Z'],
    ['xsd:dateTime', 'minute', 'day', '2024-02-29T23:59+05:30', '2024-02-29'],
    ['xsd:time', 'minute', 'hour', '23:59+05:30', '23+05:30'],
  ])('%s %s to %s discards only hidden parts', (type, from, to, value, expected) => {
    const temporal = { type, granularity: from, timezoneEnabled: true } as Field['temporal'];
    const field = { temporal, defaultValue: { kind: 'temporal', value } } as Field;
    expect(
      reducePrecision(field, { temporal: { ...temporal!, granularity: to } as Field['temporal'] }).defaultValue,
    ).toEqual({ kind: 'temporal', value: expected });
  });
  it.each([
    [1.239, 2, 1.23],
    [-1.239, 2, -1.23],
    [1.15, 2, 1.15],
    [1.234e-7, 8, 1.2e-7],
    [-0.009, 2, 0],
    [123.4, 0, 123],
    [1e21, 2, 1e21],
  ])('truncates %s to %s decimal places', (value, places, expected) =>
    expect(truncateDecimal(value, places)).toBe(expected),
  );
  it('leaves defaults unchanged when precision is increased or unchanged', () => {
    const temporal = { type: 'xsd:date', granularity: 'year', timezoneEnabled: false, inputTimeFormat: null } as const;
    const field = { temporal, defaultValue: { kind: 'temporal', value: '2021' } } as Field;
    expect(reducePrecision(field, { temporal: { ...temporal, granularity: 'month' } }).defaultValue).toBeUndefined();
    expect(reducePrecision(field, { temporal }).defaultValue).toBeUndefined();
  });
});

it('truncates exact large decimals only when precision is explicitly reduced', () => {
  expect(truncateDecimal('9007199254740993.1234', 2)).toBe('9007199254740993.12');
  expect(truncateDecimal('-0.10000000000000001', 16)).toBe(-0.1);
});

describe('reductions that leave a default alone', () => {
  const temporal = { type: 'xsd:dateTime', granularity: 'hour', timezoneEnabled: true, inputTimeFormat: null } as const;

  it('reduces a time of day to its date', () => {
    const field = { temporal, defaultValue: { kind: 'temporal', value: '2024-02-29T23+05:30' } } as Field;
    expect(reducePrecision(field, { temporal: { ...temporal, granularity: 'day' } }).defaultValue).toEqual({
      kind: 'temporal',
      value: '2024-02-29',
    });
  });

  it('leaves the default when the temporal type changes with the precision', () => {
    const field = { temporal, defaultValue: { kind: 'temporal', value: '2024-02-29T23+05:30' } } as Field;
    expect(
      reducePrecision(field, { temporal: { ...temporal, type: 'xsd:date', granularity: 'day' } }).defaultValue,
    ).toBeUndefined();
  });

  it('adds no default to a field without one', () => {
    const field = { temporal, defaultValue: { kind: 'none' } } as Field;
    expect(reducePrecision(field, { temporal: { ...temporal, granularity: 'day' } })).not.toHaveProperty(
      'defaultValue',
    );
    const numeric = { type: 'xsd:decimal', min: 1.25, max: null, decimalPlaces: 2, unit: null } as const;
    const decimal = { numeric, defaultValue: { kind: 'none' } } as Field;
    expect(reducePrecision(decimal, { numeric: { ...numeric, decimalPlaces: 1 } })).not.toHaveProperty('defaultValue');
  });

  it('truncates bounds and default when the decimal places drop to zero', () => {
    const numeric = { type: 'xsd:decimal', min: 1.5, max: 9.75, decimalPlaces: 2, unit: null } as const;
    const field = { numeric, defaultValue: { kind: 'number', value: 2.25 } } as Field;
    expect(reducePrecision(field, { numeric: { ...numeric, decimalPlaces: 0 } })).toEqual({
      numeric: { ...numeric, decimalPlaces: 0, min: 1, max: 9 },
      defaultValue: { kind: 'number', value: 2 },
    });
  });
});

describe('truncating at the edges', () => {
  it('returns a value with exactly the kept digits as it was given', () => {
    expect(truncateDecimal('1.23', 2)).toBe('1.23');
  });

  it('truncates a value below one to zero places as zero', () => {
    expect(truncateDecimal(0.5, 0)).toBe(0);
  });

  it('truncates a value whose digits all fall past the kept places to zero', () => {
    expect(truncateDecimal('1e-2', 1)).toBe(0);
    expect(truncateDecimal(1e-7, 2)).toBe(0);
  });

  it('leaves a value that is not a number unchanged', () => {
    expect(truncateDecimal('abc', 2)).toBe('abc');
  });
});
