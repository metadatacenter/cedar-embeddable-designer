/**
 * Every child the designer authors has a property IRI, so every value an instance holds becomes RDF.
 *
 * A JSON-LD processor drops a key its context does not map, without an error. A child that lost its
 * property IRI, or whose mapping instances may leave out, would therefore validate, save and display
 * correctly while its values were missing from the RDF. These tests hold every authoring command to
 * the complete context, and follow one template through to a populated instance.
 *
 * Each check reads the JSON the designer would save, through `property-iri-context`, which shares no
 * code with the writers under test.
 */
import { TestBed } from '@angular/core/testing';
import {
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  CedarWriters,
  IdentifierPolicy,
  InstanceDataAttributeValueField,
  InstanceDataContainer,
  InstanceInflater,
  InstanceValidator,
  JsonNode,
  JsonTemplateInstanceReader,
  ModelDrafts,
  PropertyIri,
  Template,
  TemplateElement,
  TemplateInstanceBuilder,
} from 'cedar-model-typescript-library';
import type { CedJsonObject } from '../../ced-public-api';
import { Command, checkHistory, commands, historySeeds } from '../../../testing/seeded-history';
import { Json, childContexts, contextProblems, statedProperties } from '../../../testing/property-iri-context';
import {
  buildContainer,
  containerArtifactMetadata,
  descriptorOf,
  fieldToJson,
  newContainer,
  newFieldIdentity,
  templateToJson,
  templateToYaml,
} from '../model/cedar-template';
import { SchemaArtifactValidator } from '../model/cedar-model/value-policy';
import { ContainerDraft, ElementNode, containers, fieldNode, newNodeId } from '../model/container-draft';
import { FIELD_TYPES, Field } from '../models/types';
import { LocalizedError } from '../../i18n/messages';
import { TemplateService } from './template.service';

const TYPES = Object.keys(FIELD_TYPES);
const isStatic = (type: string) => descriptorOf(type).deployment === 'static';
const statesProperty = (type: string) => !isStatic(type) && type !== 'attributeValue';
const NOTE = 'https://example.org/note';
const SOURCE = 'https://example.org/source';

let service: TemplateService;
beforeEach(() => {
  localStorage.clear();
  TestBed.configureTestingModule({});
  service = TestBed.inject(TemplateService);
});

const root = () => service.session.document();
const saved = () => service.templateJson();
const complete = (after: string) => {
  expect(service.loadError(), after).toBeNull();
  expect(contextProblems(saved()), after).toEqual([]);
};
const at = (path: string) => childContexts(saved()).find((child) => child.path === path);

/** What a field of the type needs before it can be saved. */
function essentials(type: string): Partial<Field> {
  if (descriptorOf(type).options) return { options: ['Alpha', 'Beta'] };
  if (type === 'controlledTerms')
    return {
      controlledTermConstraints: {
        constraints: [
          { sourceType: 'ontology', sourceId: 'DOID', ontologyId: 'DOID', ontologyName: 'Human Disease Ontology' },
        ],
        actions: [],
      },
    };
  if (type === 'image') return { content: 'https://example.org/picture.png' };
  if (type === 'youtube') return { content: 'dQw4w9WgXcQ' };
  if (type === 'richText') return { content: '<p>Read this</p>' };
  return {};
}

/** Add a field as the palette does, then name and configure it as an author would. */
function author(type: string, name: string, targetId = root().id): number {
  service.addField(type, Number.MAX_SAFE_INTEGER, targetId);
  const id = service.selectedField()!;
  service.updateFieldName(id, name);
  service.touchName(id);
  const changes = essentials(type);
  if (Object.keys(changes).length) expect(service.updateFieldSettings(id, changes), `${type} settings`).toBeNull();
  return id;
}

function authorElement(name: string, targetId = root().id): number {
  const id = service.addElement(targetId);
  service.updateContainerDefinition(id, { name });
  return id;
}

function reusableField(type: string, name: string): Field {
  return {
    id: newNodeId(),
    ...newFieldIdentity(),
    type,
    name,
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    ...essentials(type),
  };
}

/** A library element holding a field and an element of its own. */
function libraryElement(name: string): CedJsonObject {
  const inner = newContainer('element', 'Library inner');
  inner.children = [fieldNode(reusableField('text', 'Library leaf'))];
  const outer = newContainer('element', name);
  outer.children = [
    fieldNode(reusableField('orcid', 'Library person')),
    {
      kind: 'element',
      id: inner.id,
      definition: inner,
      placement: { allowMultiple: true, propertyIri: newFieldIdentity().propertyIri },
    },
  ];
  return templateToJson(buildContainer(outer)) as CedJsonObject;
}

describe('the completeness check', () => {
  const template = () => {
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    author('text', 'Title');
    author('sectionBreak', 'Break');
    author('attributeValue', 'Extras');
    author('text', 'Leaf', authorElement('Part'));
    return structuredClone(saved()) as Json;
  };
  const schemaContext = (artifact: Json, element?: string) => {
    const properties = artifact['properties'] as Json;
    const owner = element ? ((properties[element] as Json)['properties'] as Json) : properties;
    return owner['@context'] as { properties: Json; required: string[] };
  };

  it('finds each kind of child, and nothing wrong with what the designer writes', () => {
    const artifact = template();
    expect(contextProblems(artifact)).toEqual([]);
    expect(childContexts(artifact).map(({ path, kind }) => [path, kind])).toEqual([
      ['Title', 'field'],
      ['Break', 'static'],
      ['Extras', 'attributeValue'],
      ['Part', 'element'],
      ['Part/Leaf', 'field'],
    ]);
  });

  it.each([
    ['a missing mapping', (json: Json) => delete schemaContext(json).properties['Title'], 'Title'],
    ['a nested missing mapping', (json: Json) => delete schemaContext(json, 'Part').properties['Leaf'], 'Part/Leaf'],
    ['a relative IRI', (json: Json) => (schemaContext(json).properties['Title'] = { enum: ['title'] }), 'Title'],
    ['an optional mapping', (json: Json) => schemaContext(json).required.splice(0), 'Title'],
    ['an optional nested mapping', (json: Json) => schemaContext(json, 'Part').required.splice(0), 'Part/Leaf'],
    ['a required static field', (json: Json) => schemaContext(json).required.push('Break'), 'Break'],
    ['a static slot', (json: Json) => (json['required'] as string[]).push('Break'), 'Break'],
    [
      'an optional attribute mapping',
      (json: Json) => (schemaContext(json).properties['Extras'] = { enum: ['urn:extras'] }),
      'Extras',
    ],
    ['an empty attribute mapping', (json: Json) => (schemaContext(json).properties['Extras'] = {}), 'Extras'],
    ['a required attribute group', (json: Json) => schemaContext(json).required.push('Extras'), 'Extras'],
    ['a stray mapping', (json: Json) => (schemaContext(json).properties['Gone'] = { enum: ['urn:gone'] }), 'Gone'],
  ] as const)('reports %s', (_name, damage, path) => {
    const artifact = template();
    damage(artifact);
    expect(contextProblems(artifact)).toContainEqual(expect.stringMatching(new RegExp(`^${path}: `)));
  });
});

describe('a property IRI for every child, through every authoring command', () => {
  it('starts complete, as a starter template, an empty one and an element', () => {
    expect(childContexts(saved()).length).toBeGreaterThan(0);
    complete('starter template');
    service.resetTemplate('template', false);
    complete('empty template');
    service.resetTemplate('element');
    author('text', 'Leaf');
    complete('element document');
    expect(contextProblems(service.previewJson())).toEqual([]);
    expect(childContexts(service.previewJson()).map((child) => child.path)).toEqual(['Element', 'Element/Leaf']);
  });

  for (const type of TYPES)
    for (const depth of type === 'pageBreak' ? [0] : [0, 1, 3])
      it(`holds for ${type} at depth ${depth}`, () => {
        service.resetTemplate('template', false);
        service.templateName.set('Study');
        let parent = root().id;
        const path: string[] = [];
        for (let level = 1; level <= depth; level++) {
          parent = authorElement(`Level ${level}`, parent);
          path.push(`Level ${level}`);
          complete(`element ${level}`);
        }
        service.addField(type, 0, parent);
        complete('added');
        service.deleteField(service.selectedField()!);
        complete('deleted');
        const id = author(type, 'Value', parent);
        complete('named and configured');
        const iri = at([...path, 'Value'].join('/'))!.iri;
        const mapped = statesProperty(type);
        expect(at([...path, 'Value'].join('/'))!.mapped).toBe(mapped);
        if (mapped) expect(iri).toMatch(new RegExp(`^${PropertyIri.namespace}`));

        const same = (key: string, after: string) => {
          complete(after);
          const child = at([...path, key].join('/'));
          expect(child, after).toBeDefined();
          if (mapped) expect(child!.iri, after).toBe(iri);
        };
        service.updateFieldDisplayName(id, 'Shown');
        complete('display name');
        service.updateOwnFieldName(id, 'Own name');
        complete('own name');
        expect(service.updateFieldSettings(id, { deploymentName: 'value_key' })).toBeNull();
        same('value_key', 'key');
        if (descriptorOf(type).deployment === 'plain') {
          service.toggleAllowMultiple(id);
          expect(service.updateFieldSettings(id, { minItems: 1, maxItems: 3 })).toBeNull();
          same('value_key', 'repeated');
          service.toggleAllowMultiple(id);
          same('value_key', 'single');
        }
        service.loadTemplate(templateToYaml(service.template()));
        same('value_key', 'YAML reopened');
        service.loadTemplate(saved());
        same('value_key', 'JSON reopened');
        expect(service.isDirty()).toBe(false);
      });

  it.each(TYPES.filter((type) => type !== 'pageBreak'))('holds for a %s field taken from a library', (type) => {
    service.resetTemplate('template', false);
    const part = authorElement('Part');
    const definition = reusableField(type, 'Reused');
    const custom = { id: 73, libraryId: 9, definition };
    const stored = fieldToJson(definition) as CedJsonObject;
    for (const target of [root().id, part]) {
      service.addCustomFieldToTemplate(custom, 0, target);
      service.addCustomFieldToTemplate(custom, 0, target);
      complete('custom field');
      service.importChildren(
        [
          { type: 'field', artifact: stored },
          { type: 'field', artifact: { ...stored, 'bibo:status': 'bibo:published' } },
        ],
        target,
        1,
      );
      complete('stored field');
    }
    const iris = childContexts(saved()).flatMap(({ iri }) => iri ?? []);
    expect(new Set(iris).size, 'each insertion is its own property').toBe(iris.length);
    service.loadTemplate(saved());
    complete('reopened');
  });

  it('holds at every depth for library elements, imported, replaced, detached and deleted', () => {
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    const part = authorElement('Part');
    const draft = libraryElement('Reused');
    const published = { ...libraryElement('Published'), 'bibo:status': 'bibo:published' };
    for (const target of [root().id, part]) {
      const [first, second] = service.importChildren(
        [
          { type: 'element', artifact: draft },
          { type: 'element', artifact: published },
        ],
        target,
        0,
      );
      complete('imported');
      service.replaceChildren([{ id: first, type: 'element', artifact: libraryElement('Newer') }]);
      complete('replaced');
      expect(service.detachChild(second)).toBe(true);
      complete('detached');
      author('text', 'Added', second);
      complete('extended');
    }
    expect(childContexts(saved()).some(({ path }) => path === 'Part/Published/Library inner/Library leaf')).toBe(true);
    service.loadTemplate(templateToYaml(service.template()));
    complete('YAML reopened');
    service.deleteChild((root().children.find((child) => child.kind === 'element') as ElementNode).id);
    complete('deleted');
  });

  it('ignores a generic fresh field identity when writing a new group placement directly', () => {
    const draft = newContainer('element', 'Part');
    draft.children = [fieldNode(reusableField('attributeValue', 'Extras'))];
    const artifact = templateToJson(buildContainer(draft));
    expect(childContexts(artifact)).toMatchObject([{ path: 'Extras', mapped: false, contextRequired: false }]);
    expect(contextProblems(artifact)).toEqual([]);
  });

  it('preserves a stored group mapping without assigning one to new placements', () => {
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    author('attributeValue', 'Extras');
    const legacy = structuredClone(saved()) as Json;
    const context = (legacy['properties'] as Json)['@context'] as Json;
    (context['properties'] as Json)['Extras'] = { enum: ['urn:legacy'] };
    service.loadTemplate(legacy);
    expect(service.isDirty()).toBe(false);
    expect(at('Extras')?.iri).toBe('urn:legacy');
    const other = author('attributeValue', 'Other');
    expect(service.updateFieldSettings(other, { propertyIri: 'urn:extra' })).toMatch(/individual attributes/);
    expect(at('Other')?.mapped).toBe(false);
    expect(at('Extras')?.iri).toBe('urn:legacy');
  });

  it('changes the placement mapping when a field becomes a group or stops being one', () => {
    service.resetTemplate('template', false);
    const id = author('text', 'Value');
    expect(service.updateFieldSettings(id, { type: 'attributeValue' })).toBeNull();
    expect(at('Value')?.mapped).toBe(false);
    expect(service.updateFieldSettings(id, { type: 'text' })).toBeNull();
    complete('changed back to a field');
    for (const type of ['attributeValue', 'text']) {
      service.replaceChildren([
        { id, type: 'field', artifact: fieldToJson(reusableField(type, 'Reused')) as CedJsonObject },
      ]);
      complete('replaced by ' + type);
    }
  });

  it('holds through moves, element keys and element multiplicity, and each child keeps its IRI', () => {
    service.resetTemplate('template', false);
    const title = author('text', 'Title');
    author('sectionBreak', 'Break');
    author('attributeValue', 'Extras');
    const part = authorElement('Part');
    const inner = authorElement('Inner', part);
    const leaf = author('date', 'Leaf', inner);
    const iriOf = (path: string) => at(path)?.iri;
    const before = {
      title: iriOf('Title'),
      part: iriOf('Part'),
      inner: iriOf('Part/Inner'),
      leaf: iriOf('Part/Inner/Leaf'),
    };
    service.moveChild(service.document().children[0].id, service.document().id, 2);
    complete('reordered fields');
    service.moveChild(title, inner);
    complete('field moved in');
    expect(iriOf('Part/Inner/Title')).toBe(before.title);
    service.moveChild(inner, root().id, 0);
    complete('element moved out');
    expect([iriOf('Inner'), iriOf('Inner/Leaf'), iriOf('Inner/Title')]).toEqual([
      before.inner,
      before.leaf,
      before.title,
    ]);
    service.moveChild(leaf, part);
    service.moveChild(inner, part);
    complete('moved back');
    for (const id of [part, inner]) {
      expect(
        service.updateElementPlacement(id, { allowMultiple: true, minItems: 1, maxItems: 3 }, 'placement'),
      ).toBeNull();
      complete('repeated element');
      expect(service.updateElementPlacement(id, { deploymentName: `key-${id}` }, 'key')).toBeNull();
      complete('element key');
    }
    expect([iriOf(`key-${part}`), iriOf(`key-${part}/key-${inner}`), iriOf(`key-${part}/Leaf`)]).toEqual([
      before.part,
      before.inner,
      before.leaf,
    ]);
    service.updateElementPlacement(part, { allowMultiple: false }, 'placement');
    complete('single element');
  });
});

/** Random authoring through the same commands the interface calls, checked after every one of them. */
describe('seeded authoring histories keep every property IRI', () => {
  /** The YAML export, or null where it refuses a template whose schema metadata YAML cannot carry. */
  const yaml = (): string | null => {
    try {
      return templateToYaml(service.template());
    } catch (error) {
      if (error instanceof LocalizedError && error.text.key === 'errors.yaml.lossy') return null;
      throw error;
    }
  };
  const replay = (history: Command[]) => {
    localStorage.clear();
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    const iris = new Map<number, string>();
    let serial = 0;
    const pick = <T>(items: readonly T[], token: number): T => items[token % items.length];
    const nodes = (container: ContainerDraft = root()): ContainerDraft['children'] =>
      container.children.flatMap((child) => (child.kind === 'element' ? [child, ...nodes(child.definition)] : [child]));
    for (const { op, a, b, c } of history) {
      const all = nodes();
      const target = pick(containers(root()), a).id;
      const node = all.length ? pick(all, b) : undefined;
      const type = pick(TYPES, b);
      if (op <= 1 && all.length < 25) {
        if (service.canAddField(type, target)) author(type, `Field ${++serial}`, target);
      } else if (op === 2 && all.length < 25) authorElement(`Element ${++serial}`, target);
      else if (op === 3 && all.length < 25)
        service.importChildren([{ type: 'element', artifact: libraryElement(`Library ${++serial}`) }], target, c % 4);
      else if (op === 4 && node) {
        // Moving an element into itself is refused, which another suite covers.
        const inside = node.kind === 'element' && containers(node.definition).some(({ id }) => id === target);
        const pageBreak = node.kind === 'field' && node.definition.type === 'pageBreak' && target !== root().id;
        if (!inside && !pageBreak) {
          const before = root();
          service.moveChild(node.id, target, c % 5);
          if (service.loadError()) {
            // The destination already has a child with that key, so the child stays where it was.
            expect(root(), 'a refused move changes nothing').toBe(before);
            service.loadError.set(null);
          }
        }
      } else if (op === 5 && node) {
        const name = `${pick(['Renamed', 'a:b', 'Δοκιμή 😃', 'a/b~c'], c)} ${++serial}`;
        if (node.kind === 'field') service.updateFieldName(node.id, name);
        else service.updateElementDisplayName(node, name);
      } else if (op === 6 && node) {
        const deploymentName = `key ${++serial}`;
        const refusal =
          node.kind === 'field'
            ? service.updateFieldSettings(node.id, { deploymentName })
            : service.updateElementPlacement(node.id, { deploymentName }, 'key');
        expect(refusal, 'key change').toBeNull();
      } else if (op === 7 && node) {
        if (node.kind === 'element')
          service.updateElementPlacement(node.id, { allowMultiple: !node.placement.allowMultiple }, 'placement');
        else if (descriptorOf(node.definition.type).deployment === 'plain') service.toggleAllowMultiple(node.id);
      } else if (op === 8 && node) service.deleteChild(node.id);
      else if (op === 9) service.loadTemplate(c % 2 ? saved() : (yaml() ?? saved()), true);

      expect(service.loadError(), 'command accepted').toBeNull();
      expect(contextProblems(saved()), 'context complete after every command').toEqual([]);
      for (const child of nodes()) {
        // A static field and an attribute-value group are written without one, so neither has one to keep.
        if (child.kind === 'field' && !statesProperty(child.definition.type)) continue;
        const { propertyIri } = child.placement;
        const known = iris.get(child.id);
        if (known !== undefined) expect(propertyIri, 'property IRI unchanged by an edit').toBe(known);
        else if (propertyIri) iris.set(child.id, propertyIri);
      }
    }
    expect(SchemaArtifactValidator.validate(saved(), 'template').findings, 'artifact can be stored').toEqual([]);
  };
  it.each(historySeeds(60))('seed %i', (seed) => {
    checkHistory(seed, commands(seed, 40, 10), replay);
  });
});

describe('a stored template whose children have no property IRIs', () => {
  /** A hand-built template: three levels, mapping none of its children. */
  const unmapped = (): Json => {
    service.resetTemplate('template', false);
    service.templateName.set('External');
    author('text', 'Title');
    const part = authorElement('Part');
    author('number', 'Count', part);
    author('text', 'Leaf', authorElement('Inner', part));
    const artifact = structuredClone(saved()) as Json;
    const strip = (container: Json) => {
      const properties = container['properties'] as Json;
      const context = properties['@context'] as { properties: Json; required?: string[] };
      for (const key of (container['_ui'] as { order: string[] }).order) {
        delete context.properties[key];
        context.required = context.required?.filter((name) => name !== key);
        const child = properties[key] as Json;
        if ((child['_ui'] as Json)['order']) strip(child);
      }
    };
    strip(artifact);
    return artifact;
  };
  const mappings = () => childContexts(saved()).map(({ path, iri }) => [path, iri]);
  const none = [
    ['Title', undefined],
    ['Part', undefined],
    ['Part/Count', undefined],
    ['Part/Inner', undefined],
    ['Part/Inner/Leaf', undefined],
  ];

  it('refuses to export expanded YAML that lacks property IRIs and keeps the loaded document unchanged', () => {
    service.loadTemplate(unmapped());
    expect(() => templateToYaml(service.template())).toThrow(/Missing propertyIri.*Title/);
    expect(mappings()).toEqual(none);
    expect(service.isDirty()).toBe(false);
  });

  it('opens from JSON unchanged, with nothing to save and no IRI minted', async () => {
    service.loadTemplate(unmapped());
    const opened = structuredClone(saved());
    expect(mappings()).toEqual(none);
    expect(service.isDirty()).toBe(false);
    TestBed.tick();
    await service.validation.settled();
    service.validationReport();
    service.previewJson();
    for (const { id } of containers(root())) service.openContainer(id);
    expect(service.isDirty()).toBe(false);
    expect(saved()).toEqual(opened);
    expect(mappings()).toEqual(none);
  });

  it('gives an IRI to a child added later and leaves the stored ones as they were', () => {
    service.loadTemplate(unmapped());
    const part = root().children.find((child) => child.kind === 'element')!.id;
    author('text', 'Added', part);
    expect(service.isDirty()).toBe(true);
    const now = new Map(mappings() as [string, string | undefined][]);
    expect(now.get('Part/Added')).toMatch(new RegExp(`^${PropertyIri.namespace}`));
    now.delete('Part/Added');
    expect([...now.values()].every((iri) => iri === undefined)).toBe(true);
    expect(now.size).toBe(none.length);
  });
});

/** One well-formed answer to a field of each type, as a CEDAR instance holds it. */
const ANSWERS: Record<string, unknown> = {
  text: { '@value': 'Text' },
  paragraph: { '@value': 'Paragraph' },
  multipleChoice: { '@value': 'Alpha' },
  checkboxes: [{ '@value': 'Alpha' }, { '@value': 'Beta' }],
  singleChoiceList: { '@value': 'Beta' },
  multipleChoiceList: [{ '@value': 'Alpha' }],
  date: { '@value': '2026-01-02', '@type': 'xsd:date' },
  boolean: { '@value': true, '@type': 'xsd:boolean' },
  duration: { '@value': 'P1D', '@type': 'xsd:duration' },
  time: { '@value': '10:11:00', '@type': 'xsd:time' },
  email: { '@value': 'someone@example.org' },
  link: { '@id': 'https://example.org/link' },
  phone: { '@value': '+1 650 555 0100' },
  number: { '@value': '5', '@type': 'xsd:decimal' },
  controlledTerms: { '@id': 'http://purl.obolibrary.org/obo/DOID_162', 'rdfs:label': 'cancer' },
  orcid: { '@id': 'https://orcid.org/0000-0002-1825-0097', 'rdfs:label': 'Researcher' },
  ror: { '@id': 'https://ror.org/00f54p054', 'rdfs:label': 'University' },
  pfas: { '@id': 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID8031865', 'rdfs:label': 'PFOA' },
  rrid: { '@id': 'https://identifiers.org/RRID:AB_2315112', 'rdfs:label': 'Antibody' },
  pubmed: { '@id': 'https://pubmed.ncbi.nlm.nih.gov/31462531', 'rdfs:label': 'Article' },
  nihGrantId: { '@id': 'https://reporter.nih.gov/project-details/10000001', 'rdfs:label': 'Grant' },
  doi: { '@id': 'https://doi.org/10.1234/example', 'rdfs:label': 'Dataset' },
};

describe('an instance of a template that covers every field type', () => {
  const answered = TYPES.filter(statesProperty);

  /** Every type at the root, in an element, and in a repeated element inside that one. */
  function authorFullCoverage(): void {
    service.resetTemplate('template', false);
    service.templateName.set('Full coverage');
    const part = authorElement('Part');
    const inner = authorElement('Inner', part);
    expect(
      service.updateElementPlacement(inner, { allowMultiple: true, minItems: 2, maxItems: 4 }, 'placement'),
    ).toBeNull();
    const annotations: NonNullable<Field['annotations']> = [
      { name: NOTE, kind: 'literal', value: 'Reviewed' },
      { name: SOURCE, kind: 'iri', value: 'https://example.org/origin' },
    ];
    for (const target of [root().id, part, inner])
      for (const type of TYPES) {
        if (!service.canAddField(type, target)) continue;
        const id = author(type, type, target);
        if (type === 'text') expect(service.updateFieldSettings(id, { annotations })).toBeNull();
      }
    for (const { id, container } of containers(root()))
      service.updateContainerDefinition(id, {
        metadata: {
          artifact: containerArtifactMetadata(container),
          language: null,
          header: null,
          footer: null,
          instanceType: null,
          annotations,
        },
      });
  }

  /** Answer every field of a container, and name two attributes and their properties, as a save does. */
  function populate(data: InstanceDataContainer, template: Template | TemplateElement, id: string | null): void {
    if (id) data.id = id;
    for (const [type, answer] of Object.entries(ANSWERS))
      data.setValue(
        type,
        Array.isArray(answer)
          ? answer.map((entry) => JsonTemplateInstanceReader.readValueNode(entry as JsonNode))
          : JsonTemplateInstanceReader.readValueNode(answer as JsonNode),
      );
    const extras = ModelDrafts.create(() => new InstanceDataAttributeValueField('attributeValue'));
    for (const name of ['Batch', 'Operator']) {
      extras.addValue(name, JsonTemplateInstanceReader.readValueNode({ '@value': `${name} value` }));
      // An attribute's value sits beside the group, so its container's context maps it.
      data.setIri(name, `${PropertyIri.namespace}${crypto.randomUUID()}`);
    }
    data.setValue('attributeValue', extras);
    for (const key of ['Part', 'Inner']) {
      const child = template.getChild(key);
      if (!(child instanceof TemplateElement)) continue;
      const value = data.values[key];
      const occurrences = (Array.isArray(value) ? value : [value]) as InstanceDataContainer[];
      expect(occurrences.length, key).toBe(key === 'Inner' ? 2 : 1);
      for (const occurrence of occurrences)
        populate(
          occurrence,
          child,
          `https://repo.metadatacenter.org/template-element-instances/${crypto.randomUUID()}`,
        );
    }
  }

  function populated(): Json {
    const template = service.template() as Template;
    const sparse = new TemplateInstanceBuilder()
      .withAtId(`https://repo.metadatacenter.org/template-instances/${crypto.randomUUID()}`)
      .withSchemaIsBasedOn(template.at_id)
      .withSchemaName('Full coverage metadata')
      .withSchemaDescription('')
      .withCreatedOn('2026-01-01T00:00:00Z')
      .withCreatedBy('https://metadatacenter.org/users/author')
      .withLastUpdatedOn('2026-01-01T00:00:00Z')
      .withModifiedBy('https://metadatacenter.org/users/author')
      .build();
    // The inflater returns a finished instance, and an editor fills in a draft of it.
    const instance = ModelDrafts.copyOf(InstanceInflater.inflate(sparse, template));
    populate(instance.dataContainer, template, null);
    const annotations = ModelDrafts.create(() => new Annotations());
    annotations.add(new AnnotationAtValue(NOTE, 'Collected by hand'));
    annotations.add(new AnnotationAtId(SOURCE, 'https://example.org/dataset'));
    ModelDrafts.assign(instance, { annotations });
    return CedarWriters.json().getStrict().getTemplateInstanceWriter().getAsJsonNode(instance) as Json;
  }

  /** The instance judged as the document it is, against the template document as stored. */
  function judge(document: Json) {
    const read = JsonTemplateInstanceReader.getStrict().readFromObject(document as JsonNode);
    return {
      read: read.parsingResult.wasSuccessful(),
      ...InstanceValidator.validateReport(read.instance, service.template() as Template, saved() as JsonNode, {
        verbatim: true,
      }),
    };
  }

  it('is authored as a template that can be stored, with a complete context', () => {
    authorFullCoverage();
    complete('authored');
    expect(SchemaArtifactValidator.validate(saved(), 'template')).toMatchObject({ canSave: true, findings: [] });
    expect(service.validationReport()).toMatchObject({ canSave: true, issues: [] });
    const template = saved() as Json;
    const part = (template['properties'] as Json)['Part'] as Json;
    const inner = ((part['properties'] as Json)['Inner'] as Json)['items'] as Json;
    const text = (template['properties'] as Json)['text'] as Json;
    for (const node of [template, part, inner, text]) {
      expect(node['_annotations']).toEqual({
        [NOTE]: { '@value': 'Reviewed' },
        [SOURCE]: { '@id': 'https://example.org/origin' },
      });
      expect(node['@context']).toMatchObject({ _annotations: '@nest' });
    }
  });

  it('is valid, and every value, element, attribute and annotation in it has an absolute predicate', () => {
    authorFullCoverage();
    const document = populated();
    const verdict = judge(document);
    // What remains is the lookup of terms and authority records, which no offline check performs.
    expect(verdict.findings.filter(({ category }) => category !== 'verification')).toEqual([]);
    expect(verdict).toMatchObject({ read: true, structurallyValid: true, canSave: true });

    const stated = statedProperties(document);
    expect(stated.filter(({ iri }) => !IdentifierPolicy.isValid(iri ?? ''))).toEqual([]);
    const count = (kind: string) => stated.filter((property) => property.kind === kind).length;
    // The root, one Part, and two occurrences of Inner in it.
    expect(count('value')).toBe(answered.length * 4);
    expect(count('attribute')).toBe(2 * 4);
    expect(count('element')).toBe(2);
    expect(count('annotation')).toBe(2);
    expect(document['@context']).toMatchObject({ _annotations: '@nest' });

    // Each predicate is the one the template gives that child, not only some absolute IRI.
    const declared = new Map(childContexts(saved()).map(({ path, iri }) => [path, iri]));
    for (const { path, kind, iri } of stated)
      if (kind === 'value' || kind === 'element')
        expect(iri, path).toBe(declared.get(path.replace(/\/\d+(?=\/)/g, '')));

    // The RDF comparison runs this spec under jsdom and gives both exporters this same document.
    const output = process.env['CEDAR_RDF_DESIGNER_OUTPUT'];
    if (output) {
      const fs = process.getBuiltinModule('node:fs');
      fs.writeFileSync(output, JSON.stringify({ source: document, template: saved() }), { flag: 'wx' });
    }
  });

  it('holds no slot for a static field, and maps neither one nor an attribute-value group', () => {
    authorFullCoverage();
    const document = populated();
    const part = document['Part'] as Json;
    const nodes = [document, part, ...(part['Inner'] as Json[])];
    expect(nodes).toHaveLength(4);
    for (const node of nodes) {
      for (const type of TYPES.filter(isStatic)) {
        expect(node).not.toHaveProperty(type);
        expect(node['@context']).not.toHaveProperty(type);
      }
      expect(node['attributeValue']).toEqual(['Batch', 'Operator']);
      expect(node['@context']).not.toHaveProperty('attributeValue');
      expect(String(node['@id'])).toMatch(/^https:/);
    }
  });

  it.each([
    ['a value without a predicate', (json: Json) => delete (json['@context'] as Json)['text'], 'text'],
    [
      'a nested value without a predicate',
      (json: Json) => delete ((json['Part'] as Json)['@context'] as Json)['orcid'],
      'Part/orcid',
    ],
    ['annotations that are not nested', (json: Json) => delete (json['@context'] as Json)['_annotations'], NOTE],
  ] as const)('is refused with %s, and the check reports it', (_name, damage, path) => {
    authorFullCoverage();
    const document = populated();
    expect(judge(document).canSave).toBe(true);
    damage(document);
    expect(judge(document).canSave).toBe(false);
    expect(statedProperties(document).filter(({ iri }) => iri === undefined)).toContainEqual(
      expect.objectContaining({ path: expect.stringContaining(path) }),
    );
  });
});
