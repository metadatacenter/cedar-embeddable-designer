import { Field } from '../models/types';
import { fieldToJson, readField, defaultValueError, undescribedFieldToJson } from './cedar-template';
import { PLACEMENTS } from './field-placements.testing';
import { defaultToCef } from './field-default';

const ref = {
  id: 'https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000042',
  version: '1.2.2',
};
const field: Field = {
  id: 1,
  type: 'duration',
  name: 'Procedure',
  helpText: 'How long?',
  status: 'required',
  allowMultiple: true,
  options: [],
  defaultValue: { kind: 'duration', value: 'PT1H30M' },
  duration: { coarsestGranularity: 'minute', finestGranularity: 'minute', minValue: 'PT0S', maxValue: 'P2D' },
};
const bound = { ...field, valueConstraintBinding: { ...ref, fieldType: 'duration' } };
const reopen = (f: Field) => readField(JSON.stringify(fieldToJson(f)));

it.each(PLACEMENTS)('preserves native duration and version at $name', (placement) => {
  for (const candidate of [field, bound]) {
    const json = placement.write(candidate);
    expect(json['schema:schemaVersion']).toBe(candidate === field ? '1.6.0' : '1.7.0');
    const restored = placement.roundTrip(candidate, 'json');
    expect(restored.duration).toEqual(field.duration);
    expect(restored.defaultValue).toEqual(field.defaultValue);
    expect(restored.valueConstraintBinding).toEqual(candidate.valueConstraintBinding);
    if (placement.parent) expect(restored.allowMultiple).toBe(true);
  }
});
it('supplies a native preview and keeps the exact snapshot when editing local metadata', () => {
  const edited = {
    ...reopen(bound),
    helpText: 'Revised',
    preferredLabel: 'Elapsed',
    defaultValue: { kind: 'duration' as const, value: 'PT90M' },
  };
  expect(undescribedFieldToJson(edited)).toMatchObject({
    _ui: { inputType: 'duration' },
    _valueConstraintRef: ref,
    _valueConstraints: { ...field.duration, durationType: 'xsd:duration', defaultValue: 'PT90M' },
  });
  expect(reopen(edited)).toMatchObject({
    helpText: 'Revised',
    preferredLabel: 'Elapsed',
    defaultValue: edited.defaultValue,
  });
});
it.each(['PT1.5H', 'PT90S', 'P1M', '-PT1M', 'PT0.25S', 'P3D'])(
  'blocks incompatible default %s inline and bound',
  (value) => {
    for (const f of [field, bound]) expect(defaultValueError(f, { kind: 'duration', value })).toBeTruthy();
  },
);
it.each([
  { minValue: 'P1M', maxValue: 'P30D' },
  { minValue: 'PT2H', maxValue: 'PT1H' },
  { coarsestGranularity: 'second', finestGranularity: 'hour' },
])('rejects invalid rules %j', (rules) => {
  expect(() =>
    fieldToJson({ ...field, duration: { ...field.duration!, ...rules }, defaultValue: { kind: 'none' } }),
  ).toThrow();
});
it.each([undefined, false, true])('preserves legacy timezone %s through local and bound edits', (zone) => {
  const time: Field = {
    ...field,
    type: 'time',
    duration: undefined,
    defaultValue: { kind: 'none' },
    temporal: { type: 'xsd:time', granularity: 'minute', timezoneEnabled: zone ?? false, inputTimeFormat: '12h' },
  };
  for (const pinned of [false, true]) {
    const json = fieldToJson({
      ...time,
      legacyTemporal: zone === undefined ? 'absentZone' : 'ui',
      valueConstraintBinding: pinned ? { ...ref, fieldType: 'time' } : undefined,
    });
    const restored = readField(JSON.stringify(json));
    const output = fieldToJson({ ...restored, helpText: 'Edited' });
    expect(output['_ui']).toEqual(json['_ui']);
    expect(output['_ui']).toMatchObject({ temporalGranularity: 'minute' });
    expect((output['_ui'] as Record<string, unknown>)['timezoneEnabled']).toBe(zone);
    expect(output['_valueConstraints']).not.toHaveProperty('temporalGranularity');
  }
});
it('keeps migrated clock precision, padded default, explicit false and a local display clock', () => {
  const time: Field = {
    ...field,
    type: 'time',
    duration: undefined,
    defaultValue: { kind: 'temporal', value: '14:35:00' },
    valueConstraintBinding: { ...ref, fieldType: 'time' },
    temporal: { type: 'xsd:time', granularity: 'minute', timezoneEnabled: false, inputTimeFormat: '12h' },
  };
  const restored = reopen(time);
  expect(defaultToCef(restored)).toEqual(time.defaultValue);
  const json = fieldToJson({ ...restored, temporal: { ...restored.temporal!, inputTimeFormat: '24h' } });
  expect(json).toMatchObject({
    _ui: { inputTimeFormat: '24h' },
    _valueConstraints: { temporalGranularity: 'minute', timezoneEnabled: false, defaultValue: '14:35:00' },
    _valueConstraintRef: ref,
  });
  expect(json['_ui']).not.toHaveProperty('temporalGranularity');
  expect(() =>
    readField(JSON.stringify({ ...json, _ui: { ...(json['_ui'] as object), timezoneEnabled: true } })),
  ).toThrow();
});

it('retains published snapshots and never applies local rule edits to a published definition', () => {
  const published = readField(
    JSON.stringify({ ...fieldToJson(bound), 'bibo:status': 'bibo:published', 'pav:version': '1.2.2' }),
  );
  expect(published.publishedDefinition).toBeTruthy();
  expect(fieldToJson({ ...published, duration: undefined, defaultValue: { kind: 'none' } })).toMatchObject({
    'bibo:status': 'bibo:published',
    'pav:version': '1.2.2',
    _valueConstraintRef: ref,
    _valueConstraints: { ...field.duration, defaultValue: 'PT1H30M' },
  });
});
it('writes new date rules inline at 1.6 and retains legacy date precision in its original location', () => {
  for (const legacyTemporal of [undefined, 'ui'] as const) {
    const date: Field = { ...field, type: 'date', legacyTemporal, duration: undefined, defaultValue: { kind: 'none' } };
    const json = fieldToJson(reopen(date));
    expect(json['schema:schemaVersion']).toBe('1.6.0');
    expect(json[legacyTemporal ? '_ui' : '_valueConstraints']).toMatchObject({ temporalGranularity: 'day' });
    expect(json[legacyTemporal ? '_valueConstraints' : '_ui']).not.toHaveProperty('temporalGranularity');
    expect(json['_valueConstraints']).not.toHaveProperty('timezoneEnabled');
  }
});
it.each(['second', 'decimalSecond'] as const)('handles one-sided %s precision', (finestGranularity) => {
  const f = { ...field, duration: { minValue: null, maxValue: null, coarsestGranularity: null, finestGranularity } };
  expect(defaultValueError(f, { kind: 'duration', value: 'PT0.25S' }) === null).toBe(
    finestGranularity === 'decimalSecond',
  );
});
