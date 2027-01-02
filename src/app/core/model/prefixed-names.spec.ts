/**
 * A prefixed name, such as `schema:name`, where an artifact states the IRI of a property, a term or a class.
 *
 * The model library's strict readers refuse one. The designer opens the artifact as it was stored, so
 * that the author can repair it, and writes back whatever the author leaves alone.
 */
import { describe, expect, it } from 'vitest';
import { Field } from '../models/types';
import { buildContainer, fieldToJson, newContainer, readContainer, readField, templateToJson } from './cedar-template';
import { templateToYaml } from './cedar-model/template-yaml.testing';
import { ContainerDraft, fieldNode } from './container-draft';
import { replacePrefixedNames } from './cedar-model/prefixed-names';
import { validateDocument } from './document-validation';

const FULL = 'https://example.org/x/';
const PREFIX = 'ex:';

/** The document with every IRI under `FULL` written as a prefixed name. */
const prefixed = (document: string): string => document.replaceAll(FULL, PREFIX);

const terms: Field = {
  id: 2,
  type: 'controlledTerms',
  name: 'Terms',
  status: 'optional',
  options: [],
  defaultValue: { kind: 'iri', iri: FULL + 'default', label: 'Default' },
  propertyIri: FULL + 'terms',
  allowMultiple: false,
  controlledTermConstraints: {
    constraints: [
      { sourceType: 'ontology', sourceId: 'DOID', ontologyId: 'DOID', ontologyName: 'Disease' },
      {
        sourceType: 'ontology-branch',
        sourceId: 'DOID',
        source: 'Disease (DOID)',
        ontologyName: 'Disease',
        branchRootId: FULL + 'branch',
        branchRootName: 'Branch',
        searchDepth: 0,
      },
      {
        sourceType: 'ontology-term',
        sourceId: FULL + 'class',
        ontologyId: 'DOID',
        source: 'DOID',
        label: 'Class',
        sourceName: 'Class',
        termType: 'OntologyClass',
      },
    ],
    actions: [
      {
        action: 'delete',
        termUri: FULL + 'action',
        sourceUri: 'https://example.org/DOID',
        source: 'DOID',
        type: 'OntologyClass',
      },
    ],
  },
};

const text: Field = {
  id: 1,
  type: 'text',
  name: 'Name',
  status: 'optional',
  options: [],
  defaultValue: { kind: 'none' },
  propertyIri: FULL + 'name',
  allowMultiple: false,
};

/** A container that states an IRI in every position the rule covers, its element's included. */
function container(kind: 'template' | 'element', allowMultiple: boolean): ContainerDraft {
  // A container states its classes in the metadata it is read with.
  const typed = (draft: ContainerDraft, types: string[]): ContainerDraft => ({
    ...draft,
    metadata: { ...readContainer(templateToJson(buildContainer(draft))).metadata!, instanceTypes: types },
  });
  const part = typed({ ...newContainer('element', 'Part'), children: [fieldNode(terms)] }, [FULL + 'Part']);
  return typed(
    {
      ...newContainer(kind, 'Root'),
      children: [
        fieldNode(text),
        fieldNode({ ...terms, id: 3, name: 'Top' }),
        {
          kind: 'element',
          id: part.id,
          definition: part,
          placement: { propertyIri: FULL + 'part', deploymentName: 'Part', allowMultiple },
        },
      ],
    },
    [FULL + 'Root', FULL + 'Other'],
  );
}

describe('a prefixed name the reader refuses', () => {
  const cases = (['template', 'element'] as const).flatMap((kind) =>
    [false, true].map((allowMultiple) => [kind, allowMultiple] as const),
  );

  it.each(cases)('is kept in a JSON %s, repeated element=%s', (kind, allowMultiple) => {
    const source = prefixed(JSON.stringify(templateToJson(buildContainer(container(kind, allowMultiple)))));
    const opened = readContainer(source);
    expect(JSON.parse(JSON.stringify(templateToJson(buildContainer(opened))))).toEqual(JSON.parse(source));
    const parsed: object = JSON.parse(source);
    expect(readContainer(parsed).metadata?.instanceTypes).toEqual([PREFIX + 'Root', PREFIX + 'Other']);
    expect(JSON.stringify(parsed)).toBe(source);
  });

  it.each(cases)('is kept in a YAML %s, repeated element=%s', (kind, allowMultiple) => {
    const source = prefixed(templateToYaml(buildContainer(container(kind, allowMultiple))));
    const opened = buildContainer(readContainer(source));
    expect(templateToYaml(opened)).toBe(source);
    expect(JSON.stringify(templateToJson(opened))).not.toContain('prefixed-name');
  });

  it('is kept in a standalone field', () => {
    const source = prefixed(JSON.stringify(fieldToJson(terms)));
    const field = readField(source);
    expect(field.defaultValue).toEqual({ kind: 'iri', iri: PREFIX + 'default', label: 'Default' });
    expect(JSON.parse(JSON.stringify(fieldToJson(field)))).toEqual(JSON.parse(source));
  });

  it('is reported where it is stated, and stops a save until it is repaired', () => {
    const source = JSON.stringify(templateToJson(buildContainer(container('template', false))));
    expect(validateDocument(readContainer(source), {})).toMatchObject({ valid: true, canSave: true });
    const report = validateDocument(readContainer(prefixed(source)), {});
    expect(report.canSave).toBe(false);
    const shown = report.issues.map(({ label, setting, message }) => [
      label,
      setting,
      message.includes('written in full'),
    ]);
    for (const where of [
      'Name propertyIri',
      'Part propertyIri',
      'Top controlledTerms',
      'Top defaultValue',
      'Root artifact',
    ])
      expect(shown).toContainEqual([...where.split(' '), true]);
  });

  it('is replaced by what the author puts in its place', () => {
    const opened = readContainer(
      prefixed(JSON.stringify(templateToJson(buildContainer(container('template', false))))),
    );
    const [name] = opened.children;
    if (name.kind !== 'field') throw new Error('the first child is a field');
    name.placement.propertyIri = 'https://schema.org/name';
    const written = JSON.stringify(templateToJson(buildContainer(opened)));
    expect(written).toContain('"Name":{"enum":["https://schema.org/name"]}');
    expect(written).not.toContain(PREFIX + 'name');
  });
});

describe('what a prefixed name is', () => {
  /** The property IRI a YAML child is read with. */
  const readWith = (propertyIri: unknown): unknown => {
    const child = { propertyIri };
    replacePrefixedNames(child);
    return child.propertyIri;
  };

  it.each(['https://schema.org/name', 'urn:a:b', 'doi:10.1000/182', 'mailto:a@b.org', 'name', '', null, '@nest', 5])(
    'leaves %j to the reader',
    (value) => expect(readWith(value)).toBe(value),
  );

  it('stands an IRI of its own in for each name', () => {
    const names = ['schema:name', 'rdfs:label', 'ex:a b'.replace(' ', '%20'), 'SCHEMA:name'];
    expect(new Set(names.map(readWith)).size).toBe(names.length);
    for (const name of names) expect(readWith(name)).toMatch(/^urn:cedar:ced:prefixed-name:/);
  });
});
