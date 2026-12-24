import type { CedJsonObject } from '../../../ced-public-api';
import type { Field } from '../../models/types';
import {
  compatibleDatatypesForFieldType,
  datatypeFamilyOf,
  isDraftCompatibleWithFieldType,
  isValueConstraintResolutionError,
  materializeValueConstraintToFieldPatch,
  readValueConstraint,
  referencedValueConstraintsOf,
} from './value-constraint';

const published = (rules: Record<string, unknown>): CedJsonObject => ({
  '@id': 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
  '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
  'schema:schemaVersion': '1.7.0',
  'schema:name': 'Constraint',
  'schema:description': '',
  'pav:version': '1.0.0',
  'bibo:status': 'bibo:published',
  _valueConstraints: rules as CedJsonObject,
});

const neuron = {
  type: 'class',
  sourceAcronym: 'CL',
  termIri: 'http://purl.obolibrary.org/obo/CL_0000540',
  termType: 'class',
  termLabel: 'neuron',
};

describe('compatibleDatatypesForFieldType', () => {
  it('lists the datatypes each bindable field type can bind to', () => {
    expect(compatibleDatatypesForFieldType('text')).toEqual(['xsd:string']);
    expect(compatibleDatatypesForFieldType('number')).toEqual([
      'xsd:decimal',
      'xsd:int',
      'xsd:long',
      'xsd:byte',
      'xsd:short',
      'xsd:float',
      'xsd:double',
    ]);
    expect(compatibleDatatypesForFieldType('controlledTerms')).toEqual(['iri']);
    expect(compatibleDatatypesForFieldType('date')).toEqual(['xsd:date', 'xsd:dateTime']);
    expect(compatibleDatatypesForFieldType('time')).toEqual(['xsd:time']);
    expect(compatibleDatatypesForFieldType('duration')).toEqual(['xsd:duration']);
    expect(compatibleDatatypesForFieldType('boolean')).toEqual(['xsd:boolean']);
  });

  it('lists nothing for a field type that cannot bind', () => {
    for (const type of ['email', 'link', 'radio', 'orcid', 'unknown']) {
      expect(compatibleDatatypesForFieldType(type)).toEqual([]);
    }
  });
});

describe('isDraftCompatibleWithFieldType', () => {
  const draft = (datatype: string) => readValueConstraint(published({ datatype }));

  it('binds a date field to a date or date-time constraint only', () => {
    expect(isDraftCompatibleWithFieldType(draft('xsd:date'), 'date')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:dateTime'), 'date')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:time'), 'date')).toBe(false);
  });

  it('binds a time field to a time constraint only', () => {
    expect(isDraftCompatibleWithFieldType(draft('xsd:time'), 'time')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:date'), 'time')).toBe(false);
    expect(isDraftCompatibleWithFieldType(draft('xsd:dateTime'), 'time')).toBe(false);
  });

  it('refuses a constraint of another family and a field type that cannot bind', () => {
    expect(isDraftCompatibleWithFieldType(draft('xsd:string'), 'text')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:int'), 'number')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:string'), 'number')).toBe(false);
    expect(isDraftCompatibleWithFieldType(draft('xsd:boolean'), 'boolean')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:duration'), 'duration')).toBe(true);
    expect(isDraftCompatibleWithFieldType(draft('xsd:duration'), 'time')).toBe(false);
    expect(isDraftCompatibleWithFieldType(draft('xsd:string'), 'email')).toBe(false);
  });
});

describe('readValueConstraint', () => {
  it('reports whether a coded constraint composes and projects composed rules with references', () => {
    expect(readValueConstraint(published({ datatype: 'iri', values: [neuron] })).composed).toBe(false);
    const excluded = { ...neuron, termIri: 'http://purl.obolibrary.org/obo/CL_0000066', termLabel: 'epithelial cell' };
    const withExclude = published({ datatype: 'iri', values: [neuron], exclude: [excluded], includeInactive: true });
    const draft = readValueConstraint(withExclude);
    expect(draft.composed).toBe(true);
    expect(draft.controlledTermSet.constraints).toEqual([]);
    expect(draft.controlledTermSet.includeInactive).toBe(true);
    expect(draft.controlledTermSet.composed).toEqual({
      values: [expect.objectContaining({ type: 'class', termIri: neuron.termIri })],
      exclude: [expect.objectContaining({ type: 'class', termIri: excluded.termIri })],
    });
    expect(readValueConstraint(published({ datatype: 'xsd:string' })).composed).toBe(false);

    const refId = 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222';
    const base = { ...published({ datatype: 'iri', values: [neuron] }), '@id': refId };
    const referencing = published({
      datatype: 'iri',
      values: [{ type: 'reference', id: refId, version: '1.0.0' }],
    });
    expect(referencedValueConstraintsOf(referencing)).toEqual([{ id: refId, version: '1.0.0' }]);
    // Identity read without a registry succeeds without throwing.
    expect(readValueConstraint(referencing).composed).toBe(true);
    // Projection with an empty registry throws a resolution error.
    let caught: unknown;
    try {
      readValueConstraint(referencing, []);
    } catch (error) {
      caught = error;
    }
    expect(isValueConstraintResolutionError(caught)).toBe(true);
    // Projection with the referenced revision populates `resolved`.
    const resolved = readValueConstraint(referencing, [base]);
    expect(resolved.controlledTermSet.composed?.values).toEqual([
      expect.objectContaining({
        type: 'reference',
        id: refId,
        version: '1.0.0',
        resolved: expect.objectContaining({
          includeInactive: false,
          values: [expect.objectContaining({ type: 'class', termIri: neuron.termIri })],
        }),
      }),
    ]);
  });
});

describe('referencedValueConstraintsOf', () => {
  const id = (digit: string) =>
    `https://repo.metadatacenter.org/value-constraints/${'11111111-1111-4111-8111-111111111111'.replace(/1/g, digit)}`;
  const reference = (digit: string) => ({ type: 'reference', id: id(digit), version: '1.0.0' });

  it('finds a reference among the values, inside an intersection and among the exclusions, once each', () => {
    const rules = {
      datatype: 'iri',
      values: [reference('2'), { type: 'intersection', of: [reference('3'), neuron] }],
      exclude: [reference('4'), reference('2')],
    };
    const expected = ['2', '3', '4'].map((digit) => ({ id: id(digit), version: '1.0.0' }));
    expect(referencedValueConstraintsOf(published(rules))).toEqual(expected);
    expect(referencedValueConstraintsOf(JSON.stringify(published(rules)))).toEqual(expected);
  });

  it('finds none in a constraint that names only terms', () => {
    expect(referencedValueConstraintsOf(published({ datatype: 'iri', values: [neuron] }))).toEqual([]);
    expect(referencedValueConstraintsOf(published({ datatype: 'xsd:string' }))).toEqual([]);
  });
});

describe('isValueConstraintResolutionError', () => {
  it('is false for another error, and for a value that is not one', () => {
    expect(isValueConstraintResolutionError(new Error('Offline'))).toBe(false);
    expect(isValueConstraintResolutionError({ name: 'ValueConstraintResolutionError' })).toBe(false);
  });
});

/**
 * Binding copies the published rules into the field, so the field shows and enforces them. A rule
 * that is dropped here is one the author chose and the form does not apply.
 */
describe('copying the rules of a bound constraint into a field', () => {
  const fieldOf = (type: Field['type'], extra: Partial<Field> = {}): Field => ({
    id: 1,
    type,
    name: 'Field',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    ...extra,
  });
  const patch = (rules: Record<string, unknown>, field: Field) =>
    materializeValueConstraintToFieldPatch(readValueConstraint(published(rules)), field);
  const binding = (fieldType: string) => ({
    id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
    version: '1.0.0',
    fieldType,
    name: 'Constraint',
  });

  it('copies the lengths and the pattern of text', () => {
    expect(patch({ datatype: 'xsd:string', minLength: 2, maxLength: 8, regex: '[A-Z]+' }, fieldOf('text'))).toEqual({
      valueConstraintBinding: binding('text'),
      textConstraints: { minLength: 2, maxLength: 8, regex: '[A-Z]+' },
    });
    expect(patch({ datatype: 'xsd:string' }, fieldOf('text')).textConstraints).toEqual({
      minLength: null,
      maxLength: null,
      regex: null,
    });
  });

  it('copies the type, range, precision and unit of a number', () => {
    const rules = { datatype: 'xsd:decimal', minValue: 0, maxValue: 10.5, decimalPlaces: 1, unit: 'kg' };
    expect(patch(rules, fieldOf('number'))).toEqual({
      valueConstraintBinding: binding('number'),
      numeric: { type: 'xsd:decimal', min: '0', max: '10.5', decimalPlaces: 1, unit: 'kg' },
    });
    expect(patch({ datatype: 'xsd:int' }, fieldOf('number')).numeric).toEqual({
      type: 'xsd:int',
      min: null,
      max: null,
      decimalPlaces: null,
      unit: null,
    });
  });

  it('copies the precision and time zone of a time, and keeps the clock the field displays', () => {
    const rules = { datatype: 'xsd:time', granularity: 'second', timezoneEnabled: true };
    const legacy = fieldOf('time', {
      legacyTemporal: 'ui',
      temporal: { type: 'xsd:time', granularity: 'hour', timezoneEnabled: false, inputTimeFormat: '24h' },
    });
    expect(patch(rules, legacy)).toEqual({
      valueConstraintBinding: binding('time'),
      temporal: { type: 'xsd:time', granularity: 'second', timezoneEnabled: true, inputTimeFormat: '24h' },
      legacyTemporal: undefined,
    });
    expect(patch(rules, fieldOf('time')).temporal?.inputTimeFormat).toBeNull();
  });

  it('copies the precision and range of a duration', () => {
    const rules = {
      datatype: 'xsd:duration',
      coarsestGranularity: 'day',
      finestGranularity: 'minute',
      minValue: 'PT1M',
      maxValue: 'P2D',
    };
    expect(patch(rules, fieldOf('duration'))).toEqual({
      valueConstraintBinding: binding('duration'),
      duration: { coarsestGranularity: 'day', finestGranularity: 'minute', minValue: 'PT1M', maxValue: 'P2D' },
    });
  });

  it('records only the binding for a Boolean, which has no rules', () => {
    expect(patch({ datatype: 'xsd:boolean' }, fieldOf('boolean'))).toEqual({
      valueConstraintBinding: binding('boolean'),
    });
  });

  it('refuses a constraint that is not saved, or has no version', () => {
    const draft = readValueConstraint(published({ datatype: 'xsd:string' }));
    for (const missing of [{ id: null }, { version: null }])
      expect(() => materializeValueConstraintToFieldPatch({ ...draft, ...missing }, fieldOf('text'))).toThrow(
        'requires an id and version',
      );
  });
});

describe('what an author sees of a constraint', () => {
  it('is its status, and nothing in the place of a rule it does not state', () => {
    const read = (change: CedJsonObject) =>
      readValueConstraint({ ...published({ datatype: 'xsd:string' }), ...change });
    expect(read({}).status).toBe('bibo:published');
    expect(read({ 'bibo:status': 'bibo:draft' }).status).toBe('bibo:draft');
    expect(read({})).toMatchObject({
      regex: '',
      minValue: '',
      maxValue: '',
      unit: '',
      coarsestGranularity: null,
      durationMin: null,
      timezoneEnabled: null,
      controlledTermSet: { constraints: [], actions: [] },
    });
  });

  it('is no terms for a draft, which cannot be bound', () => {
    const rules = { datatype: 'iri', values: [neuron] };
    const draft = (extra: CedJsonObject) =>
      readValueConstraint({ ...published({ ...rules, ...extra }), 'bibo:status': 'bibo:draft' });
    expect(draft({}).controlledTermSet).toEqual({ constraints: [], actions: [] });
    expect(draft({ includeInactive: true }).controlledTermSet).toEqual({
      constraints: [],
      actions: [],
      includeInactive: true,
    });
  });
});

describe('datatypeFamilyOf', () => {
  it('is nothing for an absent or unknown datatype', () => {
    expect(datatypeFamilyOf('xsd:long')).toBe('numeric');
    for (const datatype of [null, undefined, '', 'xsd:anyURI']) expect(datatypeFamilyOf(datatype)).toBeNull();
  });
});
