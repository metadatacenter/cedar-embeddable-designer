import type { CedJsonObject } from '../../../ced-public-api';
import {
  compatibleDatatypesForFieldType,
  isDraftCompatibleWithFieldType,
  isValueConstraintResolutionError,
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
