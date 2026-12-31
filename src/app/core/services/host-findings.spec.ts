import { TestBed } from '@angular/core/testing';
import { TemplateService } from './template.service';
import { buildContainer, templateToJson } from '../model/cedar-template';
import { SchemaArtifactValidator } from '../model/cedar-model/value-policy';
import { hostFindings } from '../model/host-findings';
import { containerFromFlat, fieldNode, ChildNode, ContainerDraft } from '../model/container-draft';
import { Field } from '../models/types';
import type { CedHostFinding } from '../../ced-public-api';

const finding = (location: string, severity: 'error' | 'warning' = 'error'): CedHostFinding => ({
  location,
  severity,
  message: 'Server finding',
});
const field = (id: number, name: string) =>
  fieldNode({
    id,
    name,
    type: 'text',
    status: 'optional',
    propertyIri: 'urn:test:value',
    allowMultiple: false,
    options: [],
    defaultValue: { kind: 'none' },
  });
const fixture = (): ContainerDraft => ({
  ...containerFromFlat({ name: 'Study', description: '', identifier: 'urn:study', version: '0.0.1', fields: [] }),
  children: [
    field(1, 'Title'),
    {
      kind: 'element',
      id: 2,
      placement: { propertyIri: 'urn:test:part', deploymentName: 'A/B~C', allowMultiple: true },
      definition: {
        id: 2,
        kind: 'element',
        name: 'Nested',
        description: '',
        identifier: 'urn:nested',
        version: '0.0.1',
        children: [field(3, 'Title')],
      },
    },
  ],
});

it('resolves escaped placement paths and repeated definitions without matching labels or shared IDs', () => {
  const document = fixture();
  const [root, nested] = hostFindings(document, [
    finding('/properties/Title/_valueConstraints/regex'),
    finding('/properties/A~1B~0C/items/properties/Title/_valueConstraints/regex'),
  ]);
  expect(root).toMatchObject({ nodeId: 1, setting: 'regex', source: 'host', unmapped: false });
  expect(nested).toMatchObject({
    nodeId: 3,
    path: [document.id, 2, 3],
    setting: 'regex',
    tab: 'Constraints',
    unmapped: false,
  });
});

it('maps standalone definitions, root descriptions and element definition names', () => {
  const document = fixture();
  expect(hostFindings(document, [finding('/schema:description')])[0]).toMatchObject({
    nodeId: document.id,
    setting: 'description',
  });
  expect(hostFindings(document, [finding('/_valueConstraints/minLength')], true)[0]).toMatchObject({
    nodeId: 1,
    setting: 'minLength',
  });
  expect(hostFindings(document, [finding('/properties/A~1B~0C/items/schema:name')])[0]).toMatchObject({
    nodeId: 2,
    setting: 'ownName',
    tab: 'Display',
  });
});

it('keeps malformed and unsupported paths visible without inventing a target', () => {
  for (const location of [
    '/properties/Missing/schema:name',
    '/properties/A~2B/schema:name',
    'Title',
    '/unknown',
    '/properties/Title/_valueConstraints/minValue',
  ])
    expect(hostFindings(fixture(), [finding(location)])[0]).toMatchObject({
      location,
      message: 'Server finding',
      unmapped: true,
    });
});

describe('host finding ownership', () => {
  let service: TemplateService;
  beforeEach(() => {
    service = TestBed.inject(TemplateService);
    service.session.replace(fixture());
  });
  it('copies supplied findings, replaces reports and makes warnings advisory', () => {
    const findings = [finding('/schema:description')];
    const artifact = service.templateJson();
    service.setHostFindings(findings);
    findings[0].message = 'Mutated';
    expect(service.validationReport().canSave).toBe(false);
    expect(service.settingError(service.document().id, 'description')).toBe('Server finding');
    service.setHostFindings([finding('/schema:description', 'warning')]);
    expect(service.validationReport()).toMatchObject({ valid: true, canSave: true });
    expect(service.displayedIssues()).toEqual([]);
    expect(service.templateJson()).toEqual(artifact);
    service.setHostFindings([]);
    expect(service.validationReport().issues).toEqual([]);
  });
  it('retires findings after accepted edits, including exact reverts and document replacement', () => {
    const original = service.document();
    service.setHostFindings([finding('/schema:description')]);
    service.updateContainerDefinition(original.id, { description: 'Edited' });
    expect(service.validationReport().issues).toEqual([]);
    service.updateContainerDefinition(original.id, { description: original.description });
    expect(service.revealValidationFinding('/schema:description')).toBe(false);
    service.setHostFindings([finding('/schema:description')]);
    service.session.replace(structuredClone(service.document()));
    expect(service.validationReport().issues).toEqual([]);
  });
  it('does not clear incomplete setting input or local errors when a host report is cleared', () => {
    service.validation.setInputError(1, 'textConstraints', 'Incomplete regex', 'Constraints');
    service.setHostFindings([finding('/properties/Title/_valueConstraints/regex')]);
    service.setHostFindings([]);
    expect(service.validationReport().issues).toContainEqual(
      expect.objectContaining({ source: 'draft', message: 'Incomplete regex' }),
    );
    expect(service.validationReport().canSave).toBe(false);
  });
  it('retains inspection findings in read-only mode and rejects malformed input without replacing the report', () => {
    service.setHostFindings([finding('/schema:description')]);
    service.validation.setReadOnly(true);
    expect(service.validationReport().issues).toHaveLength(1);
    expect(service.displayedIssues()).toEqual([]);
    expect(() => service.setHostFindings([{ message: 'Invalid' } as CedHostFinding])).toThrow(TypeError);
    expect(service.validationReport().issues).toHaveLength(1);
  });
});

/**
 * Where each kind of host finding lands. A finding identifies a schema location. The designer
 * resolves it to the child placed there and to the setting that writes that location, and leaves
 * it unmapped rather than guess where the location names something the child cannot hold.
 */
describe('host finding locations', () => {
  const typed = (id: number, name: string, overrides: Partial<Field>): ChildNode =>
    fieldNode({
      id,
      name,
      type: 'text',
      status: 'optional',
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      options: [],
      defaultValue: { kind: 'none' },
      ...overrides,
    });
  const document = (): ContainerDraft => ({
    ...containerFromFlat({ name: 'Study', description: '', identifier: 'urn:study', version: '0.0.1', fields: [] }),
    id: 100,
    children: [
      typed(1, 'Title', {}),
      typed(2, 'Count', {
        type: 'number',
        numeric: { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null },
      }),
      typed(3, 'Choice', { type: 'multipleChoice', options: ['A', 'B'] }),
      typed(4, 'Term', { type: 'controlledTerms' }),
      typed(5, 'Repeated', { allowMultiple: true }),
      typed(6, 'Boxes', { type: 'checkboxes', options: ['A'] }),
      typed(7, 'Notes', { type: 'paragraph' }),
      typed(8, 'Break', { type: 'pageBreak' }),
      {
        kind: 'element',
        id: 9,
        placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: false },
        definition: {
          id: 9,
          kind: 'element',
          name: 'Part',
          description: '',
          identifier: 'urn:part',
          version: '0.0.1',
          children: [typed(10, 'Inner', {})],
        },
      },
    ],
  });
  const land = (location: string, fieldDocument = false) => {
    const [issue] = hostFindings(document(), [finding(location, 'warning')], fieldDocument);
    return { nodeId: issue.nodeId, setting: issue.setting, tab: issue.tab, unmapped: issue.unmapped };
  };
  const root = () => 100;

  it.each([
    ['/properties/Title/_valueConstraints/regex', 1, 'regex', 'Constraints'],
    ['/properties/Title/_valueConstraints/minLength', 1, 'minLength', 'Constraints'],
    ['/properties/Title/_valueConstraints/maxLength', 1, 'maxLength', 'Constraints'],
    ['/properties/Notes/_valueConstraints/maxLength', 7, 'maxLength', 'Constraints'],
    ['/properties/Count/_valueConstraints/minValue', 2, 'minValue', 'Constraints'],
    ['/properties/Count/_valueConstraints/maxValue', 2, 'maxValue', 'Constraints'],
    ['/properties/Count/_valueConstraints/decimalPlace', 2, 'decimalPlace', 'Constraints'],
    ['/properties/Count/_valueConstraints/unitOfMeasure', 2, 'unitOfMeasure', 'Constraints'],
    ['/properties/Count/_valueConstraints/numberType', 2, 'numberType', 'Constraints'],
    ['/properties/Title/_valueConstraints/defaultValue', 1, 'defaultValue', 'Constraints'],
    ['/properties/Term/_valueConstraints/ontologies', 4, 'controlledTerms', 'Constraints'],
    ['/properties/Term/_valueConstraints/branches/0', 4, 'controlledTerms', 'Constraints'],
    ['/properties/Term/_valueConstraints/classes', 4, 'controlledTerms', 'Constraints'],
    ['/properties/Term/_valueConstraints/valueSets', 4, 'controlledTerms', 'Constraints'],
    ['/properties/Term/_valueConstraints/actions', 4, 'controlledTerms', 'Constraints'],
    ['/properties/Choice/_valueConstraints/literals/1', 3, 'option-1', 'Constraints'],
    ['/properties/Title/_valueConstraints/requiredValue', 1, 'layout', 'Configuration'],
    ['/properties/Title/_valueConstraints/recommendedValue', 1, 'layout', 'Configuration'],
    ['/properties/Repeated/items/_valueConstraints/regex', 5, 'regex', 'Constraints'],
    ['/properties/Repeated/minItems', 5, 'minItems', 'Configuration'],
    ['/properties/Boxes/maxItems', 6, 'maxItems', 'Configuration'],
    ['/properties/Boxes/items/_valueConstraints/literals/0', 6, 'option-0', 'Constraints'],
    ['/properties/Title/schema:name', 1, 'ownName', 'Display'],
    ['/properties/Title/schema:description', 1, 'description', 'Display'],
    ['/properties/Part/schema:description', 9, 'ownDescription', 'Display'],
    ['/properties/Part/properties/Inner/_valueConstraints/regex', 10, 'regex', 'Constraints'],
    ['/properties/Title/_annotations/https:~1~1example.org~1note', 1, 'annotations', 'Annotations'],
    ['/properties/Title/_annotations/note', 1, 'annotations', 'Annotations'],
    ['/properties/Repeated/items/_annotations/note', 5, 'annotations', 'Annotations'],
    ['/properties/Break/_annotations/note', 8, 'annotations', 'Annotations'],
    ['/properties/Part/_annotations/note', 9, 'annotations', 'Annotations'],
    ['/properties/Part/properties/Inner/_annotations/note', 10, 'annotations', 'Annotations'],
    ['/_annotations/https:~1~1example.org~1note', 'root', 'annotations', 'Annotations'],
    ['/_annotations/note', 'root', 'annotations', 'Annotations'],
    ['/properties/Title/@context/_annotations', 1, 'annotations', 'Annotations'],
    ['/properties/Repeated/items/@context/_annotations', 5, 'annotations', 'Annotations'],
    ['/properties/Break/@context/_annotations', 8, 'annotations', 'Annotations'],
    ['/properties/Part/@context/_annotations', 9, 'annotations', 'Annotations'],
    ['/properties/Part/properties/Inner/@context/_annotations', 10, 'annotations', 'Annotations'],
    ['/@context/_annotations', 'root', 'annotations', 'Annotations'],
    ['/@context/@language', 'root', 'language', 'Display'],
    ['/schema:name', 'root', 'name', 'Display'],
  ] as const)('maps %s', (location, node, setting, tab) => {
    expect(land(location)).toEqual({ nodeId: node === 'root' ? root() : node, setting, tab, unmapped: false });
  });

  it.each([
    ['/properties/Count/_valueConstraints/regex', 2],
    ['/properties/Notes/_valueConstraints/regex', 7],
    ['/properties/Title/_valueConstraints/minValue', 1],
    ['/properties/Title/_valueConstraints/maxValue', 1],
    ['/properties/Title/_valueConstraints/decimalPlace', 1],
    ['/properties/Title/_valueConstraints/unitOfMeasure', 1],
    ['/properties/Title/_valueConstraints/numberType', 1],
    ['/properties/Count/_valueConstraints/minLength', 2],
    ['/properties/Count/_valueConstraints/maxLength', 2],
    ['/properties/Title/foo/regex', 1],
    ['/properties/Choice/_valueConstraints/other/1', 3],
    ['/properties/Choice/_valueConstraints/literals/x1', 3],
    ['/properties/Choice/_valueConstraints/literals/1x', 3],
    ['/properties/Title/_valueConstraints/ontologies', 1],
    ['/properties/Break/_valueConstraints/defaultValue', 8],
    ['/properties/Choice/_valueConstraints/literals/2', 3],
    ['/properties/Choice/_valueConstraints/literals/first', 3],
    ['/properties/Title/_valueConstraints/somethingElse', 1],
    ['/properties/Title/items/_valueConstraints/regex', 1],
    ['/properties/Repeated/_valueConstraints/regex', 5],
    ['/properties/Boxes/_valueConstraints/literals/0', 6],
    ['/properties/Part/_valueConstraints/regex', 9],
  ] as const)('leaves %s unmapped on the child it names', (location, node) => {
    expect(land(location)).toEqual({ nodeId: node, setting: 'artifact', tab: expect.any(String), unmapped: true });
  });

  it.each([
    '/properties',
    'properties/Title/schema:name',
    'x_annotations/note',
    '/_annotations~2/note',
    '/@context/_annotations/note',
    '/@context/pav:version',
    '/minItems',
    '/_valueConstraints/regex',
  ])('leaves %s unmapped on the template', (location) => {
    expect(land(location)).toMatchObject({ nodeId: root(), setting: 'artifact', unmapped: true });
  });

  it('takes what the schema validator finds wrong with annotations to the annotations of their owner', () => {
    const owners = [
      ['', root()],
      ['/properties/Title', 1],
      ['/properties/Repeated/items', 5],
      ['/properties/Part', 9],
      ['/properties/Part/properties/Inner', 10],
    ] as const;
    type Json = Record<string, unknown>;
    const at = (artifact: Json, location: string) =>
      location
        .split('/')
        .slice(1)
        .reduce((node, key) => node[key] as Json, artifact);
    const annotationFindings = (artifact: Json) =>
      SchemaArtifactValidator.validate(artifact, 'template')
        .findings.filter((issue) => issue.path.includes('_annotations'))
        .map(({ path, message }) => ({ location: path, message, severity: 'error' as const }));
    for (const [location, nodeId] of owners) {
      const nested = templateToJson(buildContainer(document())) as Json;
      const owner = at(nested, location);
      const own = owner['@context'] as Json;
      owner['_annotations'] = { 'https://example.org/note': { '@value': 'x' } };
      owner['@context'] = { ...own, _annotations: '@nest' };
      expect(annotationFindings(nested), location).toEqual([]);
      owner['@context'] = own;
      const unnested = annotationFindings(nested);
      owner['@context'] = { ...own, _annotations: '@nest' };
      owner['_annotations'] = { note: { '@value': 'x' } };
      const unnamed = annotationFindings(nested);
      expect(unnested.map((issue) => issue.location)).toEqual([`${location}/@context/_annotations`]);
      expect(unnamed.map((issue) => issue.location)).toEqual([`${location}/_annotations/note`]);
      owner['_annotations'] = { 'ex:note': { '@value': 'x' } };
      const compact = annotationFindings(nested);
      expect(compact.map((issue) => issue.location)).toEqual([`${location}/_annotations/ex:note`]);
      owner['_annotations'] = { 'https://example.org/a~b': { '@id': 'relative' } };
      const relative = annotationFindings(nested);
      expect(relative.map((issue) => issue.location)).toContain(
        `${location}/_annotations/https:~1~1example.org~1a~0b/@id`,
      );
      for (const issue of hostFindings(document(), [...unnested, ...unnamed, ...compact, ...relative]))
        expect(issue).toMatchObject({ nodeId, setting: 'annotations', tab: 'Annotations', unmapped: false });
    }
  });

  it('resolves a standalone field document from the field itself', () => {
    expect(land('/_valueConstraints/regex', true)).toEqual({
      nodeId: 1,
      setting: 'regex',
      tab: 'Constraints',
      unmapped: false,
    });
    expect(hostFindings(document(), [finding('/_valueConstraints/regex')], true)[0].path).toEqual([root(), 1]);
  });

  it('labels each finding by the display name of the child it lands on, and keeps what the host said', () => {
    const labelled = document();
    labelled.children = labelled.children.map((child) =>
      child.kind === 'element'
        ? { ...child, definition: { ...child.definition, preferredLabel: 'Preferred part' } }
        : child.id === 1
          ? typed(1, 'Title', { preferredLabel: 'Preferred title' })
          : child,
    );
    const [field, element, template] = hostFindings(labelled, [
      finding('/properties/Title/schema:name', 'warning'),
      finding('/properties/Part/schema:name'),
      finding('/schema:name'),
    ]);
    expect(field).toMatchObject({
      label: 'Preferred title',
      path: [root(), 1],
      severity: 'warning',
      message: 'Server finding',
      code: 'host.validation',
      source: 'host',
      shown: true,
      location: '/properties/Title/schema:name',
    });
    expect(element).toMatchObject({ label: 'Part', path: [root(), 9], severity: 'error' });
    expect(template).toMatchObject({ label: 'Study', path: [root()] });
  });

  it('maps @context property IRIs, repeated elements without /items, and standalone alwaysMultiple fields', () => {
    expect(land('/properties/@context/properties/Title/enum')).toEqual({
      nodeId: 1,
      setting: 'propertyIri',
      tab: 'Configuration',
      unmapped: false,
    });
    const repeatedElement = fixture();
    expect(
      hostFindings(repeatedElement, [finding('/properties/A~1B~0C/properties/Title/_valueConstraints/regex')])[0],
    ).toMatchObject({
      nodeId: 3,
      setting: 'regex',
      tab: 'Constraints',
      unmapped: false,
    });
    const standaloneBoxes: ContainerDraft = {
      ...document(),
      children: [typed(6, 'Boxes', { type: 'checkboxes', options: ['A'] })],
    };
    expect(hostFindings(standaloneBoxes, [finding('/items/_valueConstraints/literals/0')], true)[0]).toMatchObject({
      nodeId: 6,
      setting: 'option-0',
      tab: 'Constraints',
      unmapped: false,
    });
  });
});
