/**
 * What the designer reads from an artifact, and what it refuses to open.
 *
 * Reading goes through the model library's strict readers. The designer adds three things of its
 * own: it decides from the document which reader applies, it refuses documents it cannot edit
 * faithfully, and it keeps a supplied default that the readers would reject so that the author
 * can repair it rather than lose it.
 */
import { describe, expect, it } from 'vitest';
import { CedarWriters } from 'cedar-model-typescript-library';
import { LocalizedError } from '../../i18n/messages';
import { Field } from '../models/types';
import {
  DesignerTemplate,
  buildContainer,
  buildTemplate,
  fieldToJson,
  newContainer,
  readContainer,
  readField,
  readTemplate,
  templateToJson,
  toDesignerTemplate,
} from './cedar-template';
import { templateToYaml } from './cedar-model/template-yaml.testing';
import { ChildNode, ContainerDraft, fieldNode } from './container-draft';

function field(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Field',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    propertyIri: 'urn:test:value',
    allowMultiple: false,
    ...overrides,
  };
}

function templateOf(...fields: Field[]): DesignerTemplate {
  return {
    name: 'Study',
    description: '',
    identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    version: '0.0.1',
    fields,
  };
}

/** A written template as a plain JSON object a test can change before reading it back. */
type JsonObject = { [key: string]: unknown };

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function writtenJson(state: DesignerTemplate | ContainerDraft): JsonObject {
  const model = 'fields' in state ? buildTemplate(state) : buildContainer(state);
  const parsed: unknown = JSON.parse(JSON.stringify(templateToJson(model)));
  if (!isObject(parsed)) throw new Error('a written template is an object');
  return parsed;
}

/** The object at a path of keys, which each test names from the document it wrote. */
function at(document: JsonObject, ...path: string[]): JsonObject {
  let node: unknown = document;
  for (const key of path) node = isObject(node) ? node[key] : undefined;
  if (!isObject(node)) throw new Error(`no object at ${path.join('/')}`);
  return node;
}

function withDefault(document: JsonObject, value: unknown, ...path: string[]): string {
  at(document, ...path, '_valueConstraints')['defaultValue'] = value;
  return JSON.stringify(document);
}

function refusal(read: () => unknown): { key: string; params: unknown } {
  try {
    read();
  } catch (error) {
    if (error instanceof LocalizedError) return { key: error.text.key, params: error.text.params };
    throw error;
  }
  throw new Error('the document was read');
}

describe('choosing the reader', () => {
  it('reads JSON that starts after leading white space as JSON', () => {
    const json = JSON.stringify(writtenJson(templateOf(field())));
    expect(readTemplate(`\n  ${json}`).schema_name).toBe('Study');
    expect(readField(`\n  ${JSON.stringify(fieldToJson(field({ name: 'Sample' })))}`).name).toBe('Sample');
  });

  it('refuses compact YAML even when a value mentions the model version marker', () => {
    const compact = CedarWriters.yaml()
      .getStrict()
      .getTemplateWriter()
      .getAsYamlString(buildTemplate({ ...templateOf(field()), description: 'modelVersion: 1.6.0' }), true);
    expect(refusal(() => readTemplate(compact)).key).toBe('errors.yaml.compactTemplate');
    expect(refusal(() => readContainer(compact)).key).toBe('errors.yaml.compactReopen');
  });

  it('refuses a document that is neither a template nor an element', () => {
    const standalone = fieldToJson(field({ name: 'Sample' }));
    expect(refusal(() => readContainer(JSON.stringify(standalone))).key).toBe('errors.open.notContainer');
    const built = buildTemplate(templateOf(field({ name: 'Sample' }))).getField('Sample');
    if (!built) throw new Error('the template holds its field');
    const yaml = CedarWriters.yaml().getStrict().getFieldWriterForField(built).getAsYamlString(built, false);
    expect(refusal(() => readContainer(yaml)).key).toBe('errors.open.notContainer');
  });
});

describe('documents the designer cannot edit', () => {
  it('refuses a template holding elements where only fields can be edited, naming each element', () => {
    const part = (name: string, id: number): ChildNode => {
      const definition: ContainerDraft = { ...newContainer('element', name), children: [fieldNode(field({ id }))] };
      return {
        kind: 'element',
        id: definition.id,
        definition,
        placement: { propertyIri: 'urn:test:part', deploymentName: name, allowMultiple: false },
      };
    };
    const root: ContainerDraft = {
      ...newContainer('template', 'Root'),
      children: [part('Part', 7), fieldNode(field({ id: 8, name: 'Top' })), part('Other', 9)],
    };
    expect(refusal(() => toDesignerTemplate(readTemplate(JSON.stringify(writtenJson(root)))))).toEqual({
      key: 'errors.open.containsElements',
      params: { names: 'Part, Other' },
    });
  });

  it('refuses a standalone field without a name', () => {
    const nameless = JSON.parse(JSON.stringify(fieldToJson(field({ name: 'Sample' }))));
    nameless['schema:name'] = '';
    expect(refusal(() => readField(JSON.stringify(nameless))).key).toBe('errors.open.fieldNeedsName');
  });

  it('refuses a standalone field that leaves its name out or states null, in the same words', () => {
    const named: JsonObject = JSON.parse(JSON.stringify(fieldToJson(field({ name: 'Sample' }))));
    const { ['schema:name']: _name, ...unstated } = named;
    expect(refusal(() => readField(JSON.stringify(unstated))).key).toBe('errors.open.fieldNeedsName');
    expect(refusal(() => readField(JSON.stringify({ ...named, 'schema:name': null }))).key).toBe(
      'errors.open.fieldNeedsName',
    );
  });
});

/**
 * The model library's strict readers refuse an artifact without a name, as Java's reader does. The designer's
 * own document has an empty name wherever the author has not typed one yet, and a host may hand that document
 * back to it, so the designer reads past the missing names and keeps them missing.
 */
describe('a document its author has not finished naming', () => {
  const element = (id: number, child: Field): ChildNode => {
    const definition: ContainerDraft = { ...newContainer('element'), id, children: [fieldNode(child)] };
    return {
      kind: 'element',
      id,
      definition,
      placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: false },
    };
  };
  const unnamed = (): ContainerDraft => ({
    ...newContainer('template'),
    children: [fieldNode(field({ id: 2, name: '' })), element(3, field({ id: 4, name: '' }))],
  });

  it('reopens with the names still empty', () => {
    const reopened = readContainer(writtenJson(unnamed()));
    expect(reopened.name).toBe('');
    const [child, part] = reopened.children;
    expect(child.kind === 'field' && child.definition.name).toBe('');
    expect(part.kind === 'element' && part.definition.name).toBe('');
    expect(
      part.kind === 'element' &&
        part.definition.children[0].kind === 'field' &&
        part.definition.children[0].definition.name,
    ).toBe('');
  });

  it('reads an empty name as empty and a missing one as none, with the title each restates', () => {
    const written = writtenJson(unnamed());
    const template = readTemplate(JSON.stringify(written));
    expect(template.schema_name).toBe('');
    expect(template.title).toBe(' template schema');

    const { ['schema:name']: _name, ['title']: _title, ['schema:description']: _description, ...unstated } = written;
    const read = readTemplate(JSON.stringify(unstated));
    expect(read.schema_name).toBeNull();
    expect(read.title).toBeNull();
    expect(read.schema_description).toBe('');
  });

  it('reopens an element its author has not named', () => {
    const definition: ContainerDraft = {
      ...newContainer('element'),
      children: [fieldNode(field({ id: 2, name: '' }))],
    };
    const reopened = readContainer(writtenJson(definition));
    expect(reopened.kind).toBe('element');
    expect(reopened.name).toBe('');
  });
});

describe('what a template reads as', () => {
  it('numbers fields in order and gives each only the settings its type has', () => {
    const decimal = { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null };
    const fields = toDesignerTemplate(
      readTemplate(
        JSON.stringify(
          writtenJson(
            templateOf(
              field({ name: 'A' }),
              field({ id: 2, name: 'B', type: 'number', numeric: decimal }),
              field({ id: 3, name: 'C', type: 'pageBreak' }),
            ),
          ),
        ),
      ),
    ).fields;
    expect(fields.map((read) => read.id)).toEqual([1, 2, 3]);
    expect(fields[0].textConstraints).toEqual({ minLength: null, maxLength: null, regex: null });
    expect(fields[1].textConstraints).toBeUndefined();
    for (const read of fields) {
      expect(read).not.toHaveProperty('width');
      expect(read.valueRecommendationEnabled).toBe(false);
      expect(read.continuePreviousLine).toBe(false);
    }
  });

  it('keys a standalone field by its name where the name is a usable key, and by its kind otherwise', () => {
    expect(readField(JSON.stringify(fieldToJson(field({ name: 'name' })))).deploymentName).toBe('name');
    expect(readField(JSON.stringify(fieldToJson(field({ name: '@id' })))).deploymentName).toBe('field');
  });

  it("keeps an element's own label and description where it sits", () => {
    const part: ContainerDraft = { ...newContainer('element', 'Part'), children: [fieldNode(field({ id: 7 }))] };
    const root: ContainerDraft = {
      ...newContainer('template', 'Root'),
      children: [
        {
          kind: 'element',
          id: part.id,
          definition: part,
          placement: {
            propertyIri: 'urn:test:part',
            deploymentName: 'Part',
            allowMultiple: false,
            displayLabel: 'Shown label',
            displayDescription: 'Shown description',
          },
        },
      ],
    };
    expect(readContainer(JSON.stringify(writtenJson(root))).children[0].placement).toMatchObject({
      displayLabel: 'Shown label',
      displayDescription: 'Shown description',
    });
  });

  it('reads a scalar choice default as the selected option and as the imported default', () => {
    const document = writtenJson(templateOf(field({ type: 'multipleChoice', options: ['A', 'B'] })));
    const read = toDesignerTemplate(readTemplate(withDefault(document, 'B', 'properties', 'Field'))).fields[0];
    expect(read.defaultValue).toEqual({ kind: 'literal', value: 'B' });
    expect(read.importedChoiceDefault).toBe('B');
  });

  it('reads an empty scalar choice default as no default', () => {
    const document = writtenJson(templateOf(field({ type: 'multipleChoice', options: ['A', 'B'] })));
    const read = toDesignerTemplate(readTemplate(withDefault(document, '', 'properties', 'Field'))).fields[0];
    expect(read.defaultValue).toEqual({ kind: 'none' });
  });

  it('reads an empty default as no default', () => {
    const text = writtenJson(templateOf(field()));
    expect(
      toDesignerTemplate(readTemplate(withDefault(text, '', 'properties', 'Field'))).fields[0].defaultValue,
    ).toEqual({ kind: 'none' });
    const link = writtenJson(templateOf(field({ type: 'link' })));
    expect(
      toDesignerTemplate(readTemplate(withDefault(link, '', 'properties', 'Field'))).fields[0].defaultValue,
    ).toEqual({ kind: 'none' });
  });
});

describe('supplied defaults the readers would refuse', () => {
  it('keeps an invalid link or term default for the author to repair', () => {
    const link = writtenJson(templateOf(field({ type: 'link' })));
    expect(
      toDesignerTemplate(readTemplate(withDefault(link, 'not an iri', 'properties', 'Field'))).fields[0].defaultValue,
    ).toEqual({ kind: 'iri', iri: 'not an iri', label: null });
    const term = writtenJson(templateOf(field({ type: 'controlledTerms' })));
    const labelled = { termUri: 'not an iri', 'rdfs:label': 'Label' };
    expect(
      toDesignerTemplate(readTemplate(withDefault(term, labelled, 'properties', 'Field'))).fields[0].defaultValue,
    ).toEqual({ kind: 'iri', iri: 'not an iri', label: 'Label' });
    expect(
      toDesignerTemplate(readTemplate(withDefault(term, { termUri: 'not an iri' }, 'properties', 'Field'))).fields[0]
        .defaultValue,
    ).toEqual({ kind: 'iri', iri: 'not an iri', label: '' });
  });

  it('keeps a numeric default outside its bounds, written as a number or as text', () => {
    const decimal = { type: 'xsd:decimal', min: 0, max: 10, decimalPlaces: null, unit: null };
    const document = writtenJson(templateOf(field({ type: 'number', numeric: decimal })));
    const read = (value: unknown) =>
      toDesignerTemplate(readTemplate(withDefault(document, value, 'properties', 'Field'))).fields[0].defaultValue;
    expect(read(11)).toEqual({ kind: 'number', value: 11 });
    expect(read('12.5')).toEqual({ kind: 'number', value: 12.5 });
  });

  it.each(['multipleChoice', 'checkboxes', 'singleChoiceList', 'multipleChoiceList'])(
    'keeps a %s default outside its options, from JSON and from YAML, wherever the field sits',
    (type) => {
      const choice = (id: number, name: string, allowMultiple = false) =>
        field({ id, name, type, allowMultiple, options: ['Red', 'Green'], importedChoiceDefault: 'Yellow' });
      const part: ContainerDraft = {
        ...newContainer('element', 'Part'),
        children: [fieldNode(choice(7, 'Inner')), fieldNode(field({ id: 8, name: 'Plain' }))],
      };
      const root: ContainerDraft = {
        ...newContainer('template', 'Root'),
        children: [
          fieldNode(choice(9, 'Outer')),
          {
            kind: 'element',
            id: part.id,
            definition: part,
            placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: true },
          },
        ],
      };
      const kept = (node: ChildNode) => (node.kind === 'element' ? undefined : node.definition.importedChoiceDefault);
      for (const [container, expected] of [
        [part, ['Yellow', undefined]],
        [root, ['Yellow', undefined]],
      ] as const) {
        const model = buildContainer(container);
        for (const source of [JSON.stringify(templateToJson(model)), templateToYaml(model)]) {
          const read = readContainer(source);
          expect(read.children.map(kept)).toEqual(expected);
          const inner = read.children[1];
          if (inner.kind === 'element') expect(kept(inner.definition.children[0])).toBe('Yellow');
          expect(templateToJson(buildContainer(read))).toEqual(templateToJson(model));
        }
      }
      const standalone = CedarWriters.yaml().getStrict();
      const child = buildContainer(root).getField('Outer');
      if (!child) throw new Error('the template holds the field');
      const yaml = standalone.getFieldWriterForField(child).getAsYamlString(child);
      expect(readField(yaml).importedChoiceDefault).toBe('Yellow');
    },
  );

  /** The settings of one field, written into JSON and into YAML under the names each form gives them. */
  const YAML_NAMES: Record<string, string> = {
    defaultValue: 'default',
    decimalPlace: 'decimalPlaces',
    numberType: 'datatype',
  };
  const literal = (value: string) => ({ kind: 'literal', value });
  it.each<[string, string, Record<string, unknown>, object]>([
    [
      'a default shorter than the minimum',
      'text',
      { defaultValue: 'abc', minLength: 5 },
      { defaultValue: literal('abc'), textConstraints: { minLength: 5, maxLength: null, regex: null } },
    ],
    [
      'a default longer than the maximum',
      'paragraph',
      { defaultValue: 'abc', maxLength: 1 },
      { defaultValue: literal('abc'), textConstraints: { minLength: null, maxLength: 1, regex: null } },
    ],
    [
      'a default the pattern does not match',
      'text',
      { defaultValue: 'abc', regex: '[0-9]+' },
      { defaultValue: literal('abc'), textConstraints: { minLength: null, maxLength: null, regex: '[0-9]+' } },
    ],
    [
      'a pattern that is not one',
      'text',
      { regex: '([' },
      { textConstraints: { minLength: null, maxLength: null, regex: '([' } },
    ],
    [
      'a minimum length above the maximum',
      'text',
      { minLength: 5, maxLength: 2 },
      { textConstraints: { minLength: 5, maxLength: 2, regex: null } },
    ],
    [
      'a negative length',
      'paragraph',
      { minLength: -1 },
      { textConstraints: { minLength: -1, maxLength: null, regex: null } },
    ],
    ['an e-mail default shorter than a minimum', 'email', { defaultValue: 'a@b.org', minLength: 50 }, {}],
    [
      'a numeric default with too many decimal places',
      'number',
      { defaultValue: 1.25, decimalPlace: 1 },
      { defaultValue: { kind: 'number', value: 1.25 }, numeric: { type: 'xsd:decimal', decimalPlaces: 1 } },
    ],
    ['a negative number of decimal places', 'number', { decimalPlace: -1 }, { numeric: { decimalPlaces: -1 } }],
    [
      'a bound with too many decimal places',
      'number',
      { minValue: 1.25, decimalPlace: 1 },
      { numeric: { min: 1.25, decimalPlaces: 1 } },
    ],
    [
      'a bound outside its datatype',
      'number',
      { numberType: 'xsd:byte', maxValue: 300 },
      { numeric: { type: 'xsd:byte', max: 300 } },
    ],
  ])('keeps %s, from JSON and from YAML, wherever the field sits', (_what, type, settings, expected) => {
    const part: ContainerDraft = { ...newContainer('element', 'Part'), children: [fieldNode(field({ id: 7, type }))] };
    const root: ContainerDraft = {
      ...newContainer('template', 'Root'),
      children: [
        fieldNode(field({ id: 8, type })),
        {
          kind: 'element',
          id: part.id,
          definition: part,
          placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: true },
        },
      ],
    };
    const conflictingJson = (document: JsonObject, ...paths: string[][]) => {
      for (const path of paths) Object.assign(at(document, ...path, '_valueConstraints'), settings);
      return JSON.stringify(document);
    };
    const conflictingYaml = (yaml: string) => {
      const stated = Object.entries(settings).filter(([key]) => key !== 'numberType');
      const lines = stated.map(([key, value]) => `${YAML_NAMES[key] ?? key}: ${JSON.stringify(value)}`);
      const typed = settings['numberType']
        ? yaml.replace(/datatype: .*/g, `datatype: ${settings['numberType']}`)
        : yaml;
      return typed.replace(/^([ -]*)type: ([a-z-]+-field)$/gm, (line, indent: string) =>
        [line, ...lines.map((text) => ' '.repeat(indent.length) + text)].join('\n'),
      );
    };

    const inner = ['properties', 'Part', 'items', 'properties', 'Field'];
    const sources = [
      conflictingJson(writtenJson(root), ['properties', 'Field'], inner),
      conflictingYaml(templateToYaml(buildContainer(root))),
    ];
    for (const source of sources) {
      const [own, element] = readContainer(source).children;
      if (own.kind === 'element' || element.kind !== 'element') throw new Error('the field comes first');
      const [nested] = element.definition.children;
      if (nested.kind === 'element') throw new Error('the element holds a field');
      expect(own.definition).toMatchObject(expected);
      expect(nested.definition).toMatchObject(expected);
    }

    const alone = buildContainer(root).getField('Field');
    if (!alone) throw new Error('the template holds the field');
    const writer = CedarWriters.json().getStrict().getFieldWriterForField(alone);
    const json: unknown = JSON.parse(writer.getAsJsonString(alone));
    if (!isObject(json)) throw new Error('a written field is an object');
    const yaml = CedarWriters.yaml().getStrict().getFieldWriterForField(alone).getAsYamlString(alone);
    for (const source of [conflictingJson(json, []), conflictingYaml(yaml)])
      expect(readField(source)).toMatchObject(expected);
  });

  it('writes a pattern that is not one, or that the default does not match, as YAML it can read back', () => {
    for (const regex of ['([', '[0-9]+']) {
      const textConstraints = { minLength: null, maxLength: null, regex };
      const defaultValue = { kind: 'literal', value: 'abc' } as const;
      const yaml = templateToYaml(buildTemplate(templateOf(field({ textConstraints, defaultValue }))));
      expect(toDesignerTemplate(readTemplate(yaml)).fields[0]).toMatchObject({ textConstraints, defaultValue });
    }
  });

  it.each([
    ['bounds that cross', { minValue: 5, maxValue: 2 }],
    ['decimal places on an integer', { numberType: 'xsd:int', decimalPlace: 2 }],
    ['a bound written as text', { minValue: '2' }],
  ])('still refuses %s, as it always has', (_what, settings) => {
    const document = writtenJson(templateOf(field({ type: 'number' })));
    Object.assign(at(document, 'properties', 'Field', '_valueConstraints'), settings);
    expect(() => readTemplate(JSON.stringify(document))).toThrow();
  });

  it('still refuses a pattern YAML states on a field that takes none', () => {
    const yaml = templateToYaml(buildTemplate(templateOf(field({ type: 'email' }))));
    expect(() => readTemplate(yaml.replace(/^([ -]*)type: email-field$/m, '$&\n    regex: "[0-9]+"'))).toThrow('regex');
  });

  it('still refuses a choice default that is no text', () => {
    const document = writtenJson(templateOf(field({ type: 'multipleChoice', options: ['A'] })));
    expect(() => readTemplate(withDefault(document, { termUri: 'A' }, 'properties', 'Field'))).toThrow('string');
  });

  it('leaves a choice default that is an option, or that has no options yet, to the reader', () => {
    const document = (options: string[], value: string) =>
      withDefault(writtenJson(templateOf(field({ type: 'multipleChoice', options }))), value, 'properties', 'Field');
    const read = (source: string) => toDesignerTemplate(readTemplate(source)).fields[0].importedChoiceDefault;
    expect(read(document(['A', 'B'], 'B'))).toBe('B');
    expect(read(document([], 'B'))).toBe('B');
  });

  it.each(['multipleChoice', 'singleChoiceList'])(
    'opens YAML whose %s default is not the selected option, and keeps both',
    (type) => {
      const yaml = templateToYaml(
        buildTemplate(templateOf(field({ type, options: ['A', 'B'], defaultValue: { kind: 'literal', value: 'B' } }))),
      );
      const conflicting = yaml.replace(/^( +)type: (radio|single-select-list)-field$/m, '$&\n$1default: "A"');
      expect(conflicting).not.toBe(yaml);
      const opened = toDesignerTemplate(readTemplate(conflicting)).fields[0];
      expect(opened.importedChoiceDefault).toBe('A');
      expect(opened.defaultValue).toEqual({ kind: 'literal', value: 'B' });
    },
  );

  it('keeps an invalid default inside an element and inside a repeated field', () => {
    const date = (id: number, name: string, allowMultiple: boolean) =>
      field({
        id,
        name,
        type: 'date',
        allowMultiple,
        temporal: { type: 'xsd:date', granularity: 'day', timezoneEnabled: false, inputTimeFormat: null },
      });
    const part: ContainerDraft = {
      ...newContainer('element', 'Part'),
      children: [fieldNode(date(7, 'Single', false)), fieldNode(date(9, 'Repeated', true))],
    };
    const root: ContainerDraft = {
      ...newContainer('template', 'Root'),
      children: [
        {
          kind: 'element',
          id: part.id,
          definition: part,
          placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: true },
        },
      ],
    };
    const document = writtenJson(root);
    withDefault(document, '2026-13-01', 'properties', 'Part', 'items', 'properties', 'Single');
    const source = withDefault(
      document,
      '2026-13-02',
      'properties',
      'Part',
      'items',
      'properties',
      'Repeated',
      'items',
    );
    const element = readContainer(source).children[0];
    if (element.kind !== 'element') throw new Error('the first child is the element');
    expect(element.definition.children.map((child) => child.kind === 'field' && child.definition.defaultValue)).toEqual(
      [
        { kind: 'temporal', value: '2026-13-01' },
        { kind: 'temporal', value: '2026-13-02' },
      ],
    );
  });
});

describe('a language the reader refuses', () => {
  const repeated = (allowMultiple: boolean) => ({
    propertyIri: 'urn:test:part',
    deploymentName: 'Part',
    allowMultiple,
  });

  /** A template holding an element that holds a field and a repeated field, with a language stated on each. */
  function stating(languages: Record<string, string>, allowMultiple = true): JsonObject {
    const part: ContainerDraft = {
      ...newContainer('element', 'Part'),
      children: [
        fieldNode(field({ id: 7, name: 'Single' })),
        fieldNode(field({ id: 9, name: 'Repeated', allowMultiple: true })),
      ],
    };
    const document = writtenJson({
      ...newContainer('template', 'Root'),
      children: [{ kind: 'element', id: part.id, definition: part, placement: repeated(allowMultiple) }],
    });
    const element = at(document, 'properties', 'Part', ...(allowMultiple ? ['items'] : []));
    const artifacts: Record<string, JsonObject> = {
      template: document,
      element,
      single: at(element, 'properties', 'Single'),
      repeated: at(element, 'properties', 'Repeated', 'items'),
    };
    for (const [name, language] of Object.entries(languages)) at(artifacts[name], '@context')['@language'] = language;
    return document;
  }

  function languagesOf(root: ContainerDraft) {
    const element = root.children[0];
    if (element.kind !== 'element') throw new Error('the first child is the element');
    const fields = element.definition.children.map((child) => child.kind === 'field' && child.definition.language);
    return [root.metadata?.language, element.definition.metadata?.language, ...fields];
  }

  it.each([true, false])('is kept at every level for the author to repair, repeated element=%s', (allowMultiple) => {
    const languages = { template: 'a b', element: 'not a tag', single: 'c d', repeated: '<fr>' };
    const source = stating(languages, allowMultiple);
    const before = JSON.stringify(source);
    expect(languagesOf(readContainer(source))).toEqual(Object.values(languages));
    expect(languagesOf(readContainer(before))).toEqual(Object.values(languages));
    expect(JSON.stringify(source)).toBe(before);
  });

  it('is kept on an element document and on a standalone field', () => {
    const element = writtenJson(newContainer('element', 'Part'));
    at(element, '@context')['@language'] = 'a b';
    expect(readContainer(element).metadata?.language).toBe('a b');
    const text: unknown = JSON.parse(JSON.stringify(fieldToJson(field())));
    if (!isObject(text)) throw new Error('a written field is an object');
    at(text, '@context')['@language'] = 'a b';
    expect(readField(JSON.stringify(text)).language).toBe('a b');
  });

  it('is kept beside a default the reader refuses', () => {
    const document = writtenJson(templateOf(field({ type: 'link' })));
    at(document, 'properties', 'Field', '@context')['@language'] = 'a b';
    const [read] = toDesignerTemplate(readTemplate(withDefault(document, 'not an iri', 'properties', 'Field'))).fields;
    expect(read.language).toBe('a b');
    expect(read.defaultValue).toEqual({ kind: 'iri', iri: 'not an iri', label: null });
  });

  it('leaves the rest of a published field as it was stored', () => {
    const document = writtenJson(templateOf(field({ helpText: 'Explain this field' })));
    const child = at(document, 'properties', 'Field');
    child['bibo:status'] = 'bibo:published';
    child['pav:version'] = '1.2.0';
    child['pav:createdOn'] = '2026-01-01T00:00:00Z';
    at(child, '@context')['@language'] = 'a b';
    const original = readTemplate(document);
    expect(templateToJson(buildTemplate(toDesignerTemplate(original)))).toEqual(templateToJson(original));
  });

  it('is the only one held back, so any other text is read as the reader reads it', () => {
    const languages = { template: 'en', element: 'english', single: 'de-CH', repeated: 'x_y' };
    expect(languagesOf(readContainer(stating(languages)))).toEqual(Object.values(languages));
  });
});
