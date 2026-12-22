import { describe, expect, it } from 'vitest';
import { ControlledTermConfig, Field } from '../models/types';
import {
  buildTemplate,
  fieldToJson,
  materializeValueConstraintToFieldPatch,
  newFieldIdentity,
  readField,
  readTemplate,
  readValueConstraint,
  templateToJson,
  templateToYaml,
  toDesignerTemplate,
} from './cedar-template';

function terms(...constraints: ControlledTermConfig[]): Field {
  return {
    id: 1,
    type: 'controlledTerms',
    name: 'Organism',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    controlledTermConstraints: { constraints, actions: [] },
  };
}

/** The written `_valueConstraints` of a controlled-term field. */
function constraintsOf(field: Field): Record<string, unknown> {
  const written: unknown = JSON.parse(JSON.stringify(fieldToJson(field)))['_valueConstraints'];
  if (!written || typeof written !== 'object' || Array.isArray(written)) throw new Error('no value constraints');
  return { ...written };
}

describe('controlled-term constraints as written', () => {
  it('round trips an explicitly unversioned distribution without a release or canonical IRI', () => {
    const saved = fieldToJson(
      terms({
        sourceType: 'ontology',
        ontologyId: 'GAZ',
        ontologyName: 'Gazetteer',
        sourceSystem: 'bioportal-current',
      }),
    );
    const reread = readField(JSON.stringify(saved));
    expect(constraintsOf(reread)['ontologies']).toEqual([
      { acronym: 'GAZ', name: 'Gazetteer', sourceSystem: 'bioportal-current' },
    ]);
  });

  it('writes a new ontology by its system, acronym, name and IRI, and derives no service address', () => {
    const written = constraintsOf(
      terms(
        {
          sourceType: 'ontology',
          ontologyId: 'OBI',
          ontologyName: 'Ontology for Biomedical Investigations',
          sourceSystem: 'bioportal',
          iri: 'http://purl.obolibrary.org/obo/obi.owl',
        },
        { sourceType: 'ontology', ontologyId: 'http://purl.example.org/onto', ontologyName: 'Onto' },
      ),
    );
    expect(written['ontologies']).toEqual([
      {
        acronym: 'OBI',
        name: 'Ontology for Biomedical Investigations',
        sourceSystem: 'bioportal',
        iri: 'http://purl.obolibrary.org/obo/obi.owl',
      },
      { acronym: 'http://purl.example.org/onto', name: 'Onto' },
    ]);
    expect(JSON.stringify(written)).not.toContain('data.bioontology.org');
  });

  it.each(['https://data.bioontology.org/ontologies/DOID', 'https://terms.example.org/doid'])(
    'reads a stored ontology that states its service address (%s) and writes the address back unchanged',
    (uri) => {
      const stored = fieldToJson(
        terms({ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Human Disease Ontology', uri }),
      );
      const reread = readField(JSON.stringify(stored));
      expect(reread.controlledTermConstraints?.constraints).toEqual([
        expect.objectContaining({ sourceType: 'ontology', ontologyId: 'DOID', uri }),
      ]);
      expect(constraintsOf(reread)['ontologies']).toEqual([expect.objectContaining({ acronym: 'DOID', uri })]);
    },
  );

  it('reads an ontology that states no service address without inventing one', () => {
    const reread = readField(
      JSON.stringify(fieldToJson(terms({ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease' }))),
    );
    expect(reread.controlledTermConstraints?.constraints[0]).not.toHaveProperty('uri');
  });

  it('writes no entry for a source the author has not identified yet', () => {
    const written = constraintsOf(
      terms(
        { sourceType: 'ontology', ontologyId: '' },
        { sourceType: 'ontology-branch', branchRootId: '' },
        { sourceType: 'ontology-term', sourceId: '' },
        { sourceType: 'value-set', sourceId: '' },
      ),
    );
    expect([written['ontologies'], written['branches'], written['classes'], written['valueSets']]).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });

  it('preserves per-source exclusions on ontologies and value sets across write and read', () => {
    const field = terms(
      {
        sourceType: 'ontology',
        ontologyId: 'DOID',
        ontologyName: 'Human Disease Ontology',
        exclusions: ['http://purl.obolibrary.org/obo/DOID_4'],
      },
      {
        sourceType: 'value-set',
        sourceId: 'http://vs/sex',
        ontologyId: 'CEDARVS',
        sourceName: 'Sex',
        exclusions: ['http://vs/unknown'],
      },
    );
    const written = fieldToJson(field);
    const constraints = written['_valueConstraints'] as Record<string, unknown>;
    expect(constraints['ontologies']).toEqual([
      expect.objectContaining({ acronym: 'DOID', exclusions: ['http://purl.obolibrary.org/obo/DOID_4'] }),
    ]);
    expect(constraints['valueSets']).toEqual([
      expect.objectContaining({ uri: 'http://vs/sex', exclusions: ['http://vs/unknown'] }),
    ]);

    const reread = readField(JSON.stringify(written));
    expect(reread.controlledTermConstraints?.constraints).toEqual([
      expect.objectContaining({ sourceType: 'ontology', exclusions: ['http://purl.obolibrary.org/obo/DOID_4'] }),
      expect.objectContaining({ sourceType: 'value-set', exclusions: ['http://vs/unknown'] }),
    ]);
  });

  it('writes, reads and exports a composed bound controlled-term field with empty grouped arrays', () => {
    const baseId = 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111';
    const refId = 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222';
    const refVc = {
      '@id': refId,
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Base',
      'schema:description': '',
      'pav:version': '1.0.0',
      'bibo:status': 'bibo:published',
      _valueConstraints: {
        datatype: 'iri',
        values: [
          {
            type: 'class',
            sourceAcronym: 'ISSVA',
            termIri: 'http://purl.example.org/ISSVA_019',
            termType: 'class',
            termLabel: 'Arteriovenous fistula',
          },
        ],
      },
    };
    const vc = {
      '@id': baseId,
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Vascular',
      'schema:description': '',
      'pav:version': '1.0.0',
      'bibo:status': 'bibo:published',
      _valueConstraints: {
        datatype: 'iri',
        includeInactive: true,
        values: [
          {
            type: 'branch',
            sourceAcronym: 'ISSVA',
            sourceName: 'ISSVA',
            termBaseIri: 'http://purl.example.org/ISSVA_036',
            termBaseLabel: 'Capillary malformation',
            termMaxDepth: 1,
            operator: 'descendant-of',
          },
          { type: 'reference', id: refId, version: '1.0.0' },
        ],
        exclude: [
          {
            type: 'class',
            sourceAcronym: 'ISSVA',
            termIri: 'http://purl.example.org/ISSVA_103',
            termType: 'class',
            termLabel: 'Nevus simplex',
          },
        ],
      },
    };
    const baseField: Field = { ...terms(), ...newFieldIdentity() };
    const draft = readValueConstraint(vc, [refVc]);
    const bound: Field = { ...baseField, ...materializeValueConstraintToFieldPatch(draft, baseField) };

    const written = fieldToJson(bound);
    const writtenVc = written['_valueConstraints'] as Record<string, unknown>;
    expect(written['schema:schemaVersion']).toBe('1.7.0');
    expect(written['_valueConstraintRef']).toEqual({ id: baseId, version: '1.0.0' });
    expect([writtenVc['ontologies'], writtenVc['branches'], writtenVc['classes'], writtenVc['valueSets']]).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(writtenVc['includeInactive']).toBe(true);
    expect(writtenVc['values']).toHaveLength(2);
    expect((writtenVc['values'] as Record<string, unknown>[])[1]).toMatchObject({
      type: 'reference',
      id: refId,
      version: '1.0.0',
      resolved: { includeInactive: false, values: [expect.objectContaining({ termLabel: 'Arteriovenous fistula' })] },
    });
    expect(writtenVc['exclude']).toEqual([expect.objectContaining({ termLabel: 'Nevus simplex' })]);

    // Round-trip as standalone field and inside a template (JSON + YAML).
    const rereadField = readField(JSON.stringify(written));
    expect(rereadField.valueConstraintBinding).toMatchObject({ id: baseId, version: '1.0.0' });
    expect(rereadField.controlledTermConstraints?.composed).toEqual(bound.controlledTermConstraints?.composed);
    expect(fieldToJson(rereadField)['_valueConstraints']).toEqual(writtenVc);

    const template = buildTemplate({
      name: 'Study',
      description: '',
      identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
      version: '0.0.1',
      fields: [{ ...rereadField, displayLabel: rereadField.name, displayDescription: '' }],
    });
    const templateJson = templateToJson(template);
    const reopened = toDesignerTemplate(readTemplate(templateJson)).fields[0];
    expect(reopened.controlledTermConstraints?.composed).toEqual(bound.controlledTermConstraints?.composed);
    expect(templateToYaml(template)).toContain('constraint:');
  });
});
