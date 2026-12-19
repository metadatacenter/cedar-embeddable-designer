import { describe, expect, it } from 'vitest';
import { ControlledTermConfig, Field } from '../models/types';
import { fieldToJson, readField } from './cedar-template';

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
});
