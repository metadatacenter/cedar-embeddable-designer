import type { ElementNode } from '../model/container-draft';
import {
  elementDisplayDescription,
  elementDisplayName,
  fieldDisplayDescription,
  fieldDisplayName,
} from '../model/field-display-name';
import { CedJsonObject } from '../../ced-public-api';
import { fieldToJson, newContainer, readContainer } from '../model/cedar-template';
import { findContainer } from '../model/container-draft';
import { childKeyError } from '../model/child-key-policy';
import { buildContainer, PREVIEW_ELEMENT_KEY } from '../model/cedar-template';
import { TestBed } from '@angular/core/testing';
import nestedTemplate from '../model/fixtures/corpus/template-028.json';
import { TemplateService } from './template.service';
import { TerminologyService } from './terminology.service';
import { Field } from '../models/types';
import { templateToJson } from '../model/cedar-template';
import { templateToYaml } from '../model/cedar-model/template-yaml.testing';

/**
 * Contract tests for `TemplateService`: memoized artifact identity across consumers,
 * derived dirty tracking across every edit path, and document/view commands.
 */
describe('TemplateService', () => {
  let service: TemplateService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('explicit validation refreshes expired semantic evidence even for an unchanged document', async () => {
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const iri = 'https://ror.org/03yrm5c26';
    let status = 'unavailable';
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            iri,
            status,
            code: status === 'passed' ? 'authorityVerified' : 'semanticUnavailable',
            message: 'Checked.',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    service.templateName.set('Authority defaults');
    service.fields.set([
      {
        id: 8,
        type: 'ror',
        name: 'Organization',
        propertyIri: 'urn:test:organization',
        status: 'optional',
        options: [],
        allowMultiple: false,
        defaultValue: { kind: 'iri', iri, label: null },
      },
    ]);
    service.fieldEditorConfig.set({ bridgeBaseUrl: 'https://bridge.example.org/' });
    service.validate();
    await vi.waitFor(() => expect(service.validationReport().semanticChecks?.[0].status).toBe('unavailable'));
    expect(service.validationReport()).toMatchObject({ valid: false, canSave: true });
    now += 30_000;
    status = 'passed';
    expect(service.validate()).toMatchObject({ pendingValidation: true, canSave: false });
    service.validate();
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(service.validationReport()).toMatchObject({ valid: true, canSave: true }));
  });

  it.each(['passed', 'failed', 'unavailable'] as const)(
    'rechecks imported authority defaults and exposes %s save policy',
    async (status) => {
      const iri = 'https://orcid.org/0000-0002-1825-0097';
      service.templateName.set('Authority defaults');
      service.fields.set([
        {
          id: 8,
          type: 'orcid',
          name: 'Researcher',
          propertyIri: 'urn:test:researcher',
          status: 'optional',
          options: [],
          allowMultiple: false,
          defaultValue: { kind: 'iri', iri, label: 'A researcher' },
        },
      ]);
      const stored = templateToJson(service.template());
      const code =
        status === 'passed' ? 'authorityVerified' : status === 'failed' ? 'authorityMembership' : 'semanticUnavailable';
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ iri, status, code, message: 'Verification result.' }))),
      );
      service.fieldEditorConfig.set({ bridgeBaseUrl: 'https://bridge.example.org/' });
      service.loadTemplate(stored);
      expect(service.validationReport()).toMatchObject({ pendingValidation: true, canSave: false });
      await vi.waitFor(() => expect(service.validationReport().semanticChecks?.[0].status).toBe(status));
      expect(service.validationReport()).toMatchObject({ valid: status === 'passed', canSave: status !== 'failed' });
      // Authority defaults store their identifier; display labels are not part of that schema slot.
      expect(service.fields()[0].defaultValue).toEqual({ kind: 'iri', iri, label: null });
    },
  );

  it('names new fields through their display name and rejects clearing that name', () => {
    service.addField('text', 0);
    const id = service.selectedField()!;
    expect(service.updateFieldDisplayName(id, 'Disease')).toBeNull();
    expect(service.fields().find((field) => field.id === id)?.name).toBe('Disease');
    expect(service.childKey(id)).toBe('Disease');
    expect(service.validationReport().issues.filter((issue) => issue.nodeId === id)).toEqual([]);
    service.updateFieldDisplayName(id, '');
    expect(service.validationReport().issues.some((issue) => issue.nodeId === id && issue.setting === 'name')).toBe(
      true,
    );
    service.updateFieldDisplayName(id, 'Condition');
    expect(service.childKey(id)).toBe('Condition');
    expect(service.fields().find((field) => field.id === id)?.preferredLabel).toBeUndefined();
    // Once the name has been left, the display name, the name and the key are each the author's.
    service.touchName(id);
    service.updateFieldDisplayName(id, 'Diagnosis');
    const field = () => service.fields().find((candidate) => candidate.id === id)!;
    expect([fieldDisplayName(field()), field().name, service.childKey(id)]).toEqual([
      'Diagnosis',
      'Condition',
      'Condition',
    ]);
    service.updateOwnFieldName(id, 'Disorder');
    expect([fieldDisplayName(field()), field().name, service.childKey(id)]).toEqual([
      'Diagnosis',
      'Disorder',
      'Condition',
    ]);
  });

  it('renames a new field with its display name until the name is left, and never after', () => {
    service.addField('text', 0);
    const id = service.selectedField()!;
    const field = () => service.fields().find((candidate) => candidate.id === id)!;
    // Leaving the name before it has one does not end the naming.
    service.touchName(id);
    service.updateOwnFieldName(id, 'Age');
    expect([fieldDisplayName(field()), service.childKey(id)]).toEqual(['Age', 'Age']);
    service.updateFieldDisplayName(id, 'Age at visit');
    expect([field().name, service.childKey(id)]).toEqual(['Age at visit', 'Age at visit']);
    service.touchName(id);
    service.updateFieldDisplayName(id, 'Patient age');
    expect([field().name, service.childKey(id)]).toEqual(['Age at visit', 'Age at visit']);
    service.updateOwnFieldName(id, 'Age in years');
    expect([fieldDisplayName(field()), service.childKey(id)]).toEqual(['Patient age', 'Age at visit']);
    const template = service.templateJson() as {
      _ui: { propertyLabels: Record<string, string> };
      properties: Record<string, { 'schema:name': string }>;
    };
    expect(template._ui.propertyLabels['Age at visit']).toBe('Patient age');
    expect(template.properties['Age at visit']['schema:name']).toBe('Age in years');
  });

  it("keeps a named field's name and key when its display name changes", () => {
    const [title, category] = service.fields();
    expect(service.updateFieldDisplayName(title.id, 'Shown title')).toBeNull();
    expect(service.fields()[0]).toMatchObject({ name: 'Title', deploymentName: 'Title' });
    expect(fieldDisplayName(service.fields()[0])).toBe('Shown title');
    service.updateOwnFieldName(title.id, 'Own title');
    expect(service.fields()[0]).toMatchObject({ name: 'Own title', deploymentName: 'Title' });
    expect(fieldDisplayName(service.fields()[0])).toBe('Shown title');
    // A field its parent shows as itself is shown by its new name, which its key does not follow.
    service.updateOwnFieldName(category.id, 'Kind');
    expect(service.fields()[1]).toMatchObject({ name: 'Kind', deploymentName: 'Category' });
    expect(fieldDisplayName(service.fields()[1])).toBe('Kind');
  });

  it('keeps a display name and an own name apart once the parent shows the field differently', () => {
    const id = service.fields()[0].id;
    expect(service.updateFieldSettings(id, { displayLabel: 'Shown title' })).toBeNull();
    service.updateFieldDisplayName(id, 'Shown again');
    expect(service.fields()[0]).toMatchObject({ name: 'Title', displayLabel: 'Shown again' });
    service.updateOwnFieldName(id, 'Own title');
    expect(service.fields()[0]).toMatchObject({ name: 'Own title', displayLabel: 'Shown again' });
    expect(service.updateFieldSettings(id, { displayDescription: 'Shown help' })).toBeNull();
    service.updateHelpText(id, 'Own help');
    service.updateFieldDisplayDescription(id, 'Shown help again');
    expect(service.fields()[0]).toMatchObject({ helpText: 'Own help', displayDescription: 'Shown help again' });
  });

  it('keeps a usable key for a reserved or unusable name and reports the one the name gives', () => {
    for (const name of ['@id', '@context', '@anything', 'bad\u0000key']) {
      service.addField('text', 0);
      const id = service.selectedField()!;
      service.updateFieldName(id, name);
      expect(service.childKey(id)).toMatch(/^field(?:_\d+)?$/);
      expect(service.validation.changes(id).deploymentName).toBe(name);
      expect(service.validationReport().issues).toContainEqual(
        expect.objectContaining({ nodeId: id, setting: 'key', shown: true }),
      );
    }
    expect(() => buildContainer(service.session.document())).not.toThrow();
    service.addElement(service.session.document().id);
    const element = service.session.document().children.find((n) => n.kind === 'element')!;
    service.updateContainerDefinition(element.id, { name: '@id' });
    expect(service.childKey(element.id)).toMatch(/^element(?:_\d+)?$/);
    expect(service.validation.changes(element.id).deploymentName).toBe('@id');
  });

  it('validates element field settings in their real parent', () => {
    service.addElement(service.session.document().id);
    const element = service.session.document().children.find((n) => n.kind === 'element')!;
    service.updateContainerDefinition(element.id, { name: 'Section' });
    service.addField('attributeValue', 0, element.id);
    const field = findContainer(service.session.document(), element.id)!.children[0];
    service.addField('text', 1, element.id);
    const sibling = findContainer(service.session.document(), element.id)!.children[1];
    expect(service.updateFieldSettings(sibling.id, { deploymentName: 'Notes' })).toBeNull();
    for (const deploymentName of ['isBasedOn', 'annotations', 'name'])
      expect(service.updateFieldSettings(field.id, { deploymentName })).toBeNull();
    expect(service.updateFieldSettings(field.id, { displayLabel: 'Details' })).toBeNull();
    expect(service.updateFieldSettings(field.id, { deploymentName: 'Notes' })).not.toBeNull();
    expect(service.updateFieldSettings(field.id, { deploymentName: '@id' })).not.toBeNull();
  });

  it('inserts a mixed reusable batch in order, forking drafts and resolving placement names', () => {
    const field = fieldToJson(service.fields()[0]) as CedJsonObject;
    const element = templateToJson(buildContainer(newContainer('element', 'Section'))) as CedJsonObject;
    const root = service.session.document();
    service.importChildren(
      [
        { type: 'field', artifact: field },
        { type: 'element', artifact: element },
      ],
      root.id,
      1,
    );
    const inserted = service.session.document().children.slice(1, 3);
    // Both sources are drafts, so each arrives as a copy with an identifier of its own that names
    // the version it came from.
    expect(inserted[0]).toMatchObject({
      kind: 'field',
      definition: { name: 'Title', artifact: { derivedFrom: field['@id'], version: '0.0.1' } },
      placement: { displayLabel: 'Title' },
    });
    expect(inserted[0].definition).not.toMatchObject({ atId: field['@id'] });
    expect(inserted[1]).toMatchObject({
      kind: 'element',
      definition: { name: 'Section', metadata: { artifact: { derivedFrom: element['@id'] } } },
      placement: { deploymentName: 'Section', displayLabel: 'Section' },
    });
    expect(inserted[1].definition).not.toMatchObject({ identifier: element['@id'] });
    // The field's name is a sibling's key already: that key is reported at once, and the field waits
    // under a usable one until the author chooses.
    expect(service.validation.changes(inserted[0].id).deploymentName).toBe('Title');
    expect(service.validationReport().issues).toContainEqual(
      expect.objectContaining({ nodeId: inserted[0].id, setting: 'key', shown: true }),
    );
    expect(((service.templateJson() as CedJsonObject)['_ui'] as CedJsonObject)['order']).toEqual([
      'Title',
      'Title_2',
      'Section',
      'Category',
      'Publication Date',
    ]);
  });

  it('leaves the document as it was when a batch fails partway through insertion', () => {
    const field = fieldToJson(service.fields()[0]) as CedJsonObject;
    const root = service.session.document();
    const before = service.templateJson();
    // Every source is read before anything changes, so a failure here comes from placing a child.
    const internals = service as unknown as { insertNode(...args: unknown[]): void };
    const insert = internals.insertNode.bind(service);
    let insertions = 0;
    const placing = vi.spyOn(internals, 'insertNode').mockImplementation((...args: unknown[]) => {
      if (++insertions === 2) throw new Error('The second child could not be placed');
      insert(...args);
    });
    try {
      expect(() =>
        service.importChildren(
          [
            { type: 'field', artifact: field },
            { type: 'field', artifact: field },
          ],
          root.id,
          0,
        ),
      ).toThrow('The second child could not be placed');
    } finally {
      placing.mockRestore();
    }

    expect(insertions).toBe(2);
    expect(service.session.document()).toBe(root);
    expect(service.templateJson()).toEqual(before);
    expect(service.isDirty()).toBe(false);
  });

  // An imported child's key is its name. A name the key policy refuses is reported at once, and the
  // child waits under a key the policy accepts until the author chooses one.
  it.each(['Prototype', 'Constructor', 'Schema:Name', 'Notes\u0007', '__proto__', '@type', '@Type', 'schema:name'])(
    'imports a reusable field named %s under its name, or reports that name as a key',
    (name) => {
      const field = { ...(fieldToJson(service.fields()[0]) as CedJsonObject), 'schema:name': name };
      service.importChildren([{ type: 'field', artifact: field }], service.session.document().id, 0);
      const imported = service.session.document().children[0];
      expect(imported.definition.name).toBe(name);
      expect(childKeyError(service.childKey(imported.id))).toBeNull();
      const refused = !!childKeyError(name);
      expect(service.childKey(imported.id) === name).toBe(!refused);
      expect(
        service.validationReport().issues.some((issue) => issue.nodeId === imported.id && issue.setting === 'key'),
      ).toBe(refused);
    },
  );

  it('does not insert any children when one selected artifact is invalid', () => {
    const before = service.templateJson();
    const field = fieldToJson(service.fields()[0]) as CedJsonObject;
    expect(() =>
      service.importChildren(
        [
          { type: 'field', artifact: field },
          { type: 'element', artifact: {} },
        ],
        service.session.document().id,
        0,
      ),
    ).toThrow();
    expect(service.templateJson()).toEqual(before);
  });

  it('targets inline edits and field-type validation independently of the selected container', () => {
    const rootId = service.session.document().id;
    const rootFieldId = service.fields()[0].id;
    service.addElement(rootId);
    const element = service.session.document().children.find((node) => node.kind === 'element')!;
    service.addField('text', 0, element.id);
    const nestedId = findContainer(service.session.document(), element.id)!.children[0].id;
    service.openContainer(rootId);
    service.updateFieldName(nestedId, 'Nested text');
    expect(service.updateFieldSettings(nestedId, { displayLabel: 'Nested label' })).toBeNull();
    service.addField('pageBreak', 0, element.id);
    expect(service.loadError()).toContain('Page breaks');
    service.openContainer(element.id);
    service.updateFieldName(rootFieldId, 'Root text');
    const root = service.session.document();
    expect(root.children[0]).toMatchObject({ definition: { name: 'Root text', type: 'text' } });
    expect(root.children.find((node) => node.id === element.id)).toMatchObject({
      definition: {
        children: [{ definition: { name: 'Nested text', type: 'text' }, placement: { displayLabel: 'Nested label' } }],
      },
    });
    service.toggleElement(element.id);
    service.openContainer(element.id);
    expect(service.collapsedElements().has(element.id)).toBe(false);
  });

  it('copies every field setting from a library without linking deployed copies', () => {
    const definition: Field = {
      ...service.fields()[0],
      options: ['one'],
      defaultValue: { kind: 'literal', value: 'one' },
      textConstraints: { minLength: 1, maxLength: 12, regex: null },
      annotations: [{ name: 'https://example.org/note', kind: 'literal', value: 'original' }],
    };
    const custom = { id: 73, libraryId: 9, definition };
    service.customFields.set([custom]);
    service.addCustomFieldToTemplate(custom, 0);
    const copy = service.fields()[0];
    // A library copy takes its name and description as its display name and description, mints a
    // fresh identity, and takes its name as its key; Title is a sibling's already, so that key waits
    // as a reported edit.
    expect(copy.atId).not.toBe(definition.atId);
    expect(copy.propertyIri).not.toBe(definition.propertyIri);
    expect({
      ...copy,
      id: definition.id,
      atId: definition.atId,
      propertyIri: definition.propertyIri,
      customFieldId: undefined,
      libraryId: undefined,
    }).toEqual({
      ...definition,
      deploymentName: undefined,
      displayLabel: definition.name,
      displayDescription: definition.helpText ?? '',
      customFieldId: undefined,
      libraryId: undefined,
    });
    expect(service.validation.changes(copy.id).deploymentName).toBe('Title');
    copy.annotations![0].value = 'copy only';
    expect(definition.annotations![0].value).toBe('original');
    service.customFields.set([{ ...custom, definition: { ...definition, name: 'Library revision' } }]);
    expect(service.fields()[0].name).toBe(definition.name);
  });

  it('persists full field definitions and libraries across service recreation', () => {
    service.libraries.set([{ id: 9, name: 'Study', description: 'Reusable', icon: 'library' }]);
    service.customFields.set([{ id: 73, libraryId: 9, definition: structuredClone(service.fields()[0]) }]);
    TestBed.tick();
    const fields = service.customFields();
    TestBed.resetTestingModule();
    service = TestBed.inject(TemplateService);
    expect(service.customFields()).toEqual(fields);
    expect(service.libraries()[0].name).toBe('Study');
  });

  const published = () => {
    const source = JSON.parse(JSON.stringify(service.templateJson()));
    source.properties.Title['bibo:status'] = 'bibo:published';
    source.properties.Title['pav:version'] = '1.2.0';
    source.properties.Title['pav:createdOn'] = '2026-01-01T00:00:00Z';
    service.loadTemplate(source);
    return service.fields()[0].id;
  };
  const titleProperty = () =>
    (service.templateJson() as { properties: Record<string, Record<string, unknown>> }).properties;

  it("blocks a published field's definition and preserves it", () => {
    const id = published();
    const before = service.templateJson();
    expect(service.definitionLocked(id)).toBe(true);
    expect(service.placementLocked(id)).toBe(false);
    service.updateFieldName(id, 'Changed');
    service.updateOwnFieldName(id, 'Changed');
    service.updateDefaultValue(id, { kind: 'literal', value: 'Changed' });
    service.updateHelpText(id, 'Changed');
    service.updateContent(id, 'Changed');
    service.addOption(id);
    expect(service.updateFieldSettings(id, { preferredLabel: 'Changed' })).toContain('published');
    expect(service.templateJson()).toEqual(before);
    expect(service.isDirty()).toBe(false);
  });

  it('lets the parent configure and remove a published field', () => {
    const id = published();
    const name = service.fields()[0].name;
    service.updateFieldDisplayName(id, 'Shown title');
    service.updateFieldDisplayDescription(id, 'Shown help');
    service.updateFieldStatus(id, 'recommended');
    service.toggleAllowMultiple(id);
    const field = service.fields()[0];
    expect(field).toMatchObject({ name, displayLabel: 'Shown title', displayDescription: 'Shown help' });
    expect(field).toMatchObject({ status: 'recommended', allowMultiple: true });
    const template = service.templateJson() as { _ui: { propertyLabels: Record<string, string> } };
    expect(template._ui.propertyLabels['Title']).toBe('Shown title');
    expect(titleProperty()['Title']['items']).toBeDefined();
    service.deleteField(id);
    expect(service.fields().some((candidate) => candidate.id === id)).toBe(false);
  });

  /** A template holding Section, a published element with one field, beside the starter fields. */
  const publishedSection = () => {
    const id = service.addElement(service.session.document().id);
    service.updateContainerDefinition(id, { name: 'Section' });
    service.addField('text', 0, id);
    const inner = findContainer(service.session.document(), id)!.children[0].id;
    service.updateFieldName(inner, 'Inner');
    const source = JSON.parse(JSON.stringify(service.templateJson()));
    source.properties.Section['bibo:status'] = 'bibo:published';
    service.loadTemplate(source);
    const section = service.session.document().children.find((node) => node.kind === 'element')!;
    if (section.kind !== 'element') throw new Error('Section is an element');
    return section;
  };

  it('locks a published element and everything in it, and leaves its placement to its parent', () => {
    const section = publishedSection();
    const inner = section.definition.children[0];
    expect([service.definitionLocked(section.id), service.placementLocked(section.id)]).toEqual([true, false]);
    expect([service.definitionLocked(inner.id), service.placementLocked(inner.id)]).toEqual([true, true]);
    const before = JSON.stringify(section.definition);
    service.updateContainerDefinition(section.id, { name: 'Renamed', description: 'Changed' });
    service.addField('text', 0, section.id);
    expect(service.addElement(section.id)).toBe(-1);
    service.updateFieldName(inner.id, 'Changed');
    service.deleteField(inner.id);
    service.moveChild(inner.id, service.session.document().id);
    service.moveChild(service.fields()[0].id, section.id);
    expect(service.updateFieldSettings(inner.id, { displayLabel: 'Changed' })).toContain('published');
    const current = () => service.session.document().children.find((node) => node.id === section.id)!;
    expect(JSON.stringify(current().definition)).toBe(before);
    // Its parent still places it: display name and description, key, multiplicity, and removal.
    expect(service.updateElementDisplayName(current() as ElementNode, 'Shown section')).toBeNull();
    expect(service.updateElementDisplayDescription(current() as ElementNode, 'Shown help')).toBeNull();
    expect(service.updateElementPlacement(section.id, { deploymentName: 'Placed', allowMultiple: true })).toBeNull();
    expect(current().placement).toMatchObject({
      displayLabel: 'Shown section',
      displayDescription: 'Shown help',
      deploymentName: 'Placed',
      allowMultiple: true,
    });
    expect(current().definition.name).toBe('Section');
    service.deleteChild(section.id);
    expect(service.session.document().children.some((node) => node.id === section.id)).toBe(false);
  });

  it('renames a draft element with its display name, and keeps them apart once they differ', () => {
    const id = service.addElement(service.session.document().id);
    service.updateContainerDefinition(id, { name: 'Section' });
    const node = () => service.session.document().children.find((child) => child.id === id) as ElementNode;
    service.updateElementDisplayName(node(), 'Samples');
    expect(node().definition.name).toBe('Samples');
    service.updateOwnElementDescription(node(), 'About samples');
    expect(node().definition.description).toBe('About samples');
    expect(elementDisplayDescription(node())).toBe('About samples');
    expect(service.childKey(id)).toBe('Samples');
    // Once the name has been left, the display name, the name and the key are each the author's.
    service.touchName(id);
    service.updateElementDisplayName(node(), 'Shown samples');
    expect([elementDisplayName(node()), node().definition.name, service.childKey(id)]).toEqual([
      'Shown samples',
      'Samples',
      'Samples',
    ]);
    service.updateOwnElementName(node(), 'Own samples');
    expect([elementDisplayName(node()), node().definition.name, service.childKey(id)]).toEqual([
      'Shown samples',
      'Own samples',
      'Samples',
    ]);
  });

  it('shows an element its parent shows as itself by its new name, and keeps its key', () => {
    const id = service.addElement(service.session.document().id);
    const node = () => service.session.document().children.find((child) => child.id === id) as ElementNode;
    service.updateOwnElementName(node(), 'Section');
    expect([elementDisplayName(node()), service.childKey(id)]).toEqual(['Section', 'Section']);
    service.touchName(id);
    service.updateOwnElementName(node(), 'Own section');
    expect([elementDisplayName(node()), node().definition.name, service.childKey(id)]).toEqual([
      'Own section',
      'Own section',
      'Section',
    ]);
  });

  it("copies an imported child's name and description into its display name and description", () => {
    const element = newContainer('element', 'Specimen');
    element.description = 'A collected specimen';
    const artifact = templateToJson(buildContainer(element)) as CedJsonObject;
    service.importChildren([{ type: 'element', artifact }], service.session.document().id, 0);
    const imported = service.session.document().children[0] as ElementNode;
    expect(imported.placement).toMatchObject({
      deploymentName: 'Specimen',
      displayLabel: 'Specimen',
      displayDescription: 'A collected specimen',
    });
  });

  it("keeps an imported child's display name, name and key apart from the start", () => {
    const root = service.session.document().id;
    const artifact = templateToJson(buildContainer(newContainer('element', 'Specimen'))) as CedJsonObject;
    const [elementId, fieldId] = service.importChildren(
      [
        { type: 'element', artifact },
        {
          type: 'field',
          artifact: { ...(fieldToJson(service.fields()[0]) as CedJsonObject), 'schema:name': 'Heading' },
        },
      ],
      root,
      0,
    );
    const element = () => service.session.document().children.find((child) => child.id === elementId) as ElementNode;
    service.updateElementDisplayName(element(), 'Shown specimen');
    expect([element().definition.name, service.childKey(elementId)]).toEqual(['Specimen', 'Specimen']);
    service.updateOwnElementName(element(), 'Sample');
    expect([elementDisplayName(element()), service.childKey(elementId)]).toEqual(['Shown specimen', 'Specimen']);
    const field = () => service.fields().find((candidate) => candidate.id === fieldId)!;
    service.updateFieldDisplayName(fieldId, 'Shown heading');
    expect([field().name, service.childKey(fieldId)]).toEqual(['Heading', 'Heading']);
    service.updateOwnFieldName(fieldId, 'Header');
    expect([fieldDisplayName(field()), service.childKey(fieldId)]).toEqual(['Shown heading', 'Heading']);
    // A field from a library takes its display name and key from its name once, too.
    service.addCustomFieldToTemplate(
      { id: 73, libraryId: 9, definition: { ...service.fields()[0], name: 'Notes' } },
      0,
    );
    const copy = service.selectedField()!;
    service.updateFieldDisplayName(copy, 'Shown notes');
    expect([service.fields().find((candidate) => candidate.id === copy)!.name, service.childKey(copy)]).toEqual([
      'Notes',
      'Notes',
    ]);
    // Its descriptions are apart from the start as well.
    service.updateElementDisplayDescription(element(), 'Shown about');
    expect([element().definition.description, elementDisplayDescription(element())]).toEqual(['', 'Shown about']);
  });

  it("refuses a named field's cleared display name, and reports it at its name once left", () => {
    const id = service.fields()[0].id;
    const field = () => service.fields().find((candidate) => candidate.id === id)!;
    const issues = () => service.visibleIssues().filter((issue) => issue.nodeId === id);
    expect(service.updateFieldDisplayName(id, '')).toBe('Display name is required.');
    // The document keeps the name it showed, and its inputs keep the blank the author left.
    expect([field().name, fieldDisplayName(field()), service.fieldShownName(field())]).toEqual(['Title', 'Title', '']);
    expect(service.validationReport().canSave).toBe(false);
    expect([service.nameError(id, field().name, 'field'), issues()]).toEqual([null, []]);
    service.touchName(id);
    expect(service.nameError(id, field().name, 'field')).toBe('Display name is required.');
    expect(issues()).toEqual([expect.objectContaining({ setting: 'name', tab: 'Configuration' })]);
    // A description written meanwhile does not drop it.
    expect(service.updateFieldDisplayDescription(id, 'Shown help')).toBeNull();
    expect(service.fieldShownName(field())).toBe('');
    expect(service.updateFieldDisplayName(id, 'Heading')).toBeNull();
    expect([field().name, service.fieldShownName(field()), service.nameError(id, field().name, 'field')]).toEqual([
      'Title',
      'Heading',
      null,
    ]);
    expect(issues()).toEqual([]);
  });

  it("refuses a named element's cleared display name", () => {
    const id = service.addElement(service.session.document().id);
    const node = () => service.session.document().children.find((child) => child.id === id) as ElementNode;
    service.updateElementDisplayName(node(), 'Section');
    service.touchName(id);
    expect(service.updateElementDisplayName(node(), ' ')).toBe('Display name is required.');
    expect([node().definition.name, elementDisplayName(node()), service.elementShownName(node())]).toEqual([
      'Section',
      'Section',
      ' ',
    ]);
    expect(service.nameError(id, node().definition.name, 'element')).toBe('Display name is required.');
    expect(service.updateElementDisplayName(node(), 'Samples')).toBeNull();
    expect([node().definition.name, service.elementShownName(node())]).toEqual(['Section', 'Samples']);
  });

  it("links a new child's descriptions until the description is left, and never after", () => {
    service.addField('text', 0);
    const fieldId = service.selectedField()!;
    const field = () => service.fields().find((candidate) => candidate.id === fieldId)!;
    // Leaving the description before it has one does not end the link.
    service.touchDescription(fieldId);
    service.updateFieldDisplayDescription(fieldId, 'About');
    expect(field().helpText).toBe('About');
    service.touchDescription(fieldId);
    service.updateFieldDisplayDescription(fieldId, 'Shown about');
    expect([field().helpText, fieldDisplayDescription(field())]).toEqual(['About', 'Shown about']);
    service.updateHelpText(fieldId, 'Own about');
    expect(fieldDisplayDescription(field())).toBe('Shown about');

    const id = service.addElement(service.session.document().id);
    const node = () => service.session.document().children.find((child) => child.id === id) as ElementNode;
    service.updateOwnElementDescription(node(), 'Samples taken');
    expect(elementDisplayDescription(node())).toBe('Samples taken');
    service.touchDescription(id);
    service.updateElementDisplayDescription(node(), 'Shown samples');
    expect([node().definition.description, elementDisplayDescription(node())]).toEqual([
      'Samples taken',
      'Shown samples',
    ]);
  });

  it('describes a named child from Presentation and shows it so while its parent shows it as itself', () => {
    const id = service.fields()[0].id;
    const field = () => service.fields().find((candidate) => candidate.id === id)!;
    service.updateHelpText(id, 'Own help');
    expect(fieldDisplayDescription(field())).toBe('Own help');
    service.updateFieldDisplayDescription(id, 'Shown help');
    expect(field().helpText).toBe('Own help');
  });

  describe('the template it builds', () => {
    it('is the same artifact on every read', () => {
      expect(JSON.stringify(service.templateJson())).toBe(JSON.stringify(service.templateJson()));
    });

    it('keeps its identifier when the template changes', () => {
      const before = (service.templateJson() as Record<string, unknown>)['@id'];
      service.templateName.set('Renamed');
      const after = (service.templateJson() as Record<string, unknown>)['@id'];

      expect(after).toBe(before);
    });

    it('keeps a field identifier when the template changes', () => {
      const idOf = () => service.fields()[0].atId;
      const before = idOf();
      service.updateFieldName(service.fields()[0].id, 'Renamed');

      expect(idOf()).toBe(before);
    });

    it('gives a new template a new identifier', () => {
      const before = (service.templateJson() as Record<string, unknown>)['@id'];
      service.resetTemplate();

      expect((service.templateJson() as Record<string, unknown>)['@id']).not.toBe(before);
    });

    it('gives a newly added field an identity of its own', () => {
      service.addField('text', 0);
      const identifiers = service.fields().map((field) => field.atId);

      expect(identifiers.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
      expect(new Set(identifiers).size).toBe(identifiers.length);
    });

    it('writes the document the session holds, as one artifact per state', () => {
      const written = service.templateJson();

      // What the element publishes and what the panels display are the same artifact, not two builds
      // that could each mint an identifier of their own.
      expect(service.templateJson()).toBe(written);
      expect(written['@id']).toBe(service.document().identifier);
      expect(templateToJson(buildContainer(readContainer(written)))).toEqual(written);
    });
  });

  describe('unsaved changes', () => {
    it('starts clean', () => {
      expect(service.isDirty()).toBe(false);
    });

    it.each([
      ['a field is added', (s: TemplateService) => s.addField('text', 0)],
      ['a field is renamed', (s: TemplateService) => s.updateFieldName(s.fields()[0].id, 'Other')],
      ['a field is deleted', (s: TemplateService) => s.deleteField(s.fields()[0].id)],
      ['a field is reordered', (s: TemplateService) => s.moveChild(s.fields()[0].id, s.session.document().id, 1)],
      ['a status changes', (s: TemplateService) => s.updateFieldStatus(s.fields()[0].id, 'recommended')],
      ['an option is added', (s: TemplateService) => s.addOption(s.fields()[1].id)],
      ['help text changes', (s: TemplateService) => s.updateHelpText(s.fields()[0].id, 'Help')],
      ['the template is renamed', (s: TemplateService) => s.templateName.set('Renamed')],
    ])('is reported after %s', (_case, mutate) => {
      mutate(service);
      expect(service.isDirty()).toBe(true);
    });

    it('is cleared by marking the template saved', () => {
      service.templateName.set('Renamed');
      service.markSaved();

      expect(service.isDirty()).toBe(false);
    });

    it('is cleared by loading a template', () => {
      service.templateName.set('Renamed');
      service.loadTemplate(templateToJson(service.template()));

      expect(service.isDirty()).toBe(false);
    });
  });

  describe('loading', () => {
    it('keeps root provenance during edits and clears it for a new document', () => {
      const source = {
        ...service.templateJson(),
        'bibo:status': 'bibo:published',
        'pav:createdOn': '2026-09-01T00:00:00Z',
      };
      service.loadTemplate(source);
      service.templateName.set('Renamed');
      expect(service.templateJson()).toMatchObject({
        'bibo:status': 'bibo:published',
        'pav:createdOn': source['pav:createdOn'],
      });
      service.resetTemplate();
      expect(service.templateJson()['bibo:status']).toBe('bibo:draft');
      expect(service.templateJson()['pav:createdOn']).toBeNull();
    });
    it('opens nested content without losing descendants, and keeps navigation out of dirty state', () => {
      service.loadTemplate(nestedTemplate);
      const before = service.templateJson();
      const nested = service.children().find((child) => child.kind === 'element')!;
      expect(nested).toBeDefined();
      service.openContainer(nested.id);
      expect(service.templateJson()).toEqual(before);
      expect(service.isDirty()).toBe(false);
      service.templateName.set('Edited nested element');
      expect(service.isDirty()).toBe(true);
      expect(service.templateJson()).not.toEqual(before);
      service.loadTemplate(before);
      expect(service.templateJson()).toEqual(before);
    });
    it('rejects a non-container without replacing the open document', () => {
      const before = service.templateJson();
      expect(() => service.loadTemplate({ '@type': 'unknown' })).toThrow();
      expect(service.templateJson()).toEqual(before);
      expect(service.loadError()).toBeTruthy();
    });
    it('round-trips its own template', () => {
      service.templateName.set('Study');
      service.updateFieldStatus(service.fields()[0].id, 'recommended');
      const written = templateToJson(service.template());

      service.resetTemplate();
      service.loadTemplate(written);

      expect(templateToJson(service.template())).toEqual(written);
    });

    it('reads the YAML it wrote', () => {
      service.templateName.set('Study');
      const written = templateToJson(service.template());
      const yaml = templateToYaml(service.template());

      service.resetTemplate();
      service.loadTemplate(yaml);

      expect((service.templateJson() as Record<string, unknown>)['schema:name']).toBe('Study');
      expect(service.fields().map((f) => f.name)).toEqual((written['_ui'] as Record<string, string[]>)['order']);
    });

    it('states at once a name the template arrived without, so a refused Save has a reason on screen', () => {
      service.addField('text', 0);
      const written = service.templateJson();
      const key = (written['_ui'] as { order: string[] }).order[0];
      (written['properties'] as Record<string, Record<string, unknown>>)[key]['schema:name'] = '';

      service.loadTemplate(written);

      const field = service.fields()[0];
      expect(service.visibleIssues().some((issue) => issue.nodeId === field.id && issue.setting === 'name')).toBe(true);
      expect(service.validationReport().canSave).toBe(false);
    });

    it('keeps the name of a field added after loading quiet until the author touches it', () => {
      service.loadTemplate(templateToJson(service.template()));
      service.addField('text', 0);
      const id = service.selectedField()!;
      service.updateFieldDisplayName(id, '');

      expect(service.visibleIssues().some((issue) => issue.nodeId === id && issue.setting === 'name')).toBe(false);
    });

    it('reports a file it cannot read instead of silently keeping the old template', () => {
      service.templateName.set('Keep me');

      expect(() => service.loadTemplate('this is not a template')).toThrow();
      expect(service.templateName()).toBe('Keep me');
    });
  });
});

describe('preview paths', () => {
  let service: TemplateService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
  });

  it('names a field inside an element by the keys the written template holds it under', () => {
    service.loadTemplate(nestedTemplate);
    const element = service.children().find((child) => child.kind === 'element')!;
    const child = element.definition.children[0];

    const path = service.previewPath(child.id)!;

    type Holder = { properties?: Record<string, unknown>; items?: { properties?: Record<string, unknown> } };
    const holder = (service.templateJson()['properties'] as Record<string, Holder>)[path[0]];
    expect((holder.items ?? holder).properties?.[path[1]]).toBeDefined();
    expect(service.previewPath(element.id)).toEqual([path[0]]);
    expect(service.previewPath(service.session.document().id)).toBeNull();
  });

  it('starts an element designed on its own with the key the preview holds it under, whatever its name', () => {
    service.resetTemplate('element');
    service.templateName.set('Address');
    service.addField('text', 0);
    const id = service.selectedField()!;

    expect(service.previewPath(id)).toEqual([PREVIEW_ELEMENT_KEY, service.childKey(id)]);
    service.templateName.set('Postal address');
    expect(service.previewPath(id)).toEqual([PREVIEW_ELEMENT_KEY, service.childKey(id)]);
  });

  it('shows an element designed on its own without the version and status of the template around it', () => {
    service.resetTemplate('element');
    service.templateName.set('Address');
    service.addField('text', 0);

    expect(service.previewState().artifact).not.toHaveProperty(['pav:version']);
    expect(service.previewState().artifact).not.toHaveProperty(['bibo:status']);
    service.resetTemplate('template');
    service.templateName.set('Visit');
    expect(service.previewState().artifact).toHaveProperty(['pav:version'], '0.0.1');
    expect(service.previewState().artifact).toHaveProperty(['bibo:status'], 'bibo:draft');
  });
});

describe('default editing', () => {
  let service: TemplateService;
  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
  });

  it('rejects an invalid numeric default before the template signal can throw', () => {
    service.fields.set([{ ...service.fields()[0], type: 'number' }]);
    service.updateDefaultValue(1, { kind: 'number', value: 0 });
    service.updateDefaultValue(1, { kind: 'number', value: Number.NaN });
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'number', value: 0 });
    expect(() => service.templateJson()).not.toThrow();
  });

  it('validates text defaults and prevents incompatible constraint changes', async () => {
    expect(
      service.updateFieldSettings(1, { textConstraints: { minLength: 2, maxLength: 4, regex: '^[A-Z]+$' } }),
    ).toBeNull();
    await service.validation.settled();
    service.updateDefaultValue(1, { kind: 'literal', value: 'ABC' });
    await service.validation.settled();
    service.updateDefaultValue(1, { kind: 'literal', value: 'abc' });
    await service.validation.settled();
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'literal', value: 'ABC' });
    expect(
      service.updateFieldSettings(1, { textConstraints: { minLength: 2, maxLength: 2, regex: null } }),
    ).not.toBeNull();
    expect(service.fields()[0].textConstraints?.maxLength).toBe(4);
  });

  it('validates numeric defaults and prevents incompatible bounds', () => {
    const numeric = { type: 'xsd:byte', min: 0, max: 100, decimalPlaces: null, unit: null };
    service.fields.set([{ ...service.fields()[0], type: 'number', numeric }]);
    service.updateDefaultValue(1, { kind: 'number', value: 50 });
    for (const value of [-1, 101, 22222, 2.5]) service.updateDefaultValue(1, { kind: 'number', value });
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'number', value: 50 });
    expect(service.updateFieldSettings(1, { numeric: { ...numeric, max: 40 } })).not.toBeNull();
    expect(service.fields()[0].numeric?.max).toBe(100);
  });

  it('rejects invalid temporal defaults but trims reduced precision', () => {
    const temporal = { type: 'xsd:date', granularity: 'day', timezoneEnabled: false, inputTimeFormat: null } as const;
    service.fields.set([{ ...service.fields()[0], type: 'date', temporal }]);
    service.updateDefaultValue(1, { kind: 'temporal', value: '2024-02-29' });
    service.updateDefaultValue(1, { kind: 'temporal', value: '2025-02-29' });
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'temporal', value: '2024-02-29' });
    expect(service.updateFieldSettings(1, { temporal: { ...temporal, granularity: 'year' } })).toBeNull();
    expect(service.fields()[0].temporal?.granularity).toBe('year');
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'temporal', value: '2024' });
  });

  it('renames selected defaults and removes them when their options are deleted', () => {
    service.fields.set([{ ...service.fields()[0], type: 'checkboxes', options: [''] }]);
    service.updateOption(1, 0, 'A');
    service.addOption(1);
    service.updateOption(1, 1, 'B');
    service.updateDefaultValue(1, { kind: 'literals', values: ['A', 'B'] });
    service.updateOption(1, 0, 'Renamed');
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'literals', values: ['Renamed', 'B'] });
    service.deleteOption(1, 0);
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'literals', values: ['B'] });
    service.deleteOption(1, 0);
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
    expect(() => service.templateJson()).not.toThrow();
  });
  it('rejects invalid element cardinality without modifying the document', () => {
    service.updateContainerDefinition(service.addElement(), { name: 'Element' });
    const node = service.children().find((child) => child.kind === 'element')!;
    const before = service.templateJson();
    expect(
      service.updateElementPlacement(node.id, { ...node.placement, allowMultiple: true, minItems: 5, maxItems: 2 }),
    ).toMatch(/minimum/);
    expect(service.templateJson()).toEqual(before);
  });
  it('rejects property-name collisions between fields and elements', () => {
    service.updateContainerDefinition(service.addElement(), { name: 'Element' });
    const before = service.templateJson();
    const field = service.fields()[0];
    expect(service.updateFieldSettings(field.id, { deploymentName: 'Element' })).toMatch(/key/);
    expect(service.templateJson()).toEqual(before);
  });
});

/*
 * The state around the document that the interface shows: where focus goes after a removal, which
 * elements are collapsed, which container is open, and what a load keeps of it.
 */
describe('the view around the document', () => {
  let service: TemplateService;
  beforeEach(() => {
    localStorage.clear();
    service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
  });
  const root = () => service.session.document();
  const childIds = (id = root().id) => findContainer(root(), id)!.children.map((child) => child.id);
  /** A template holding an element with one field, an empty element, and a field. */
  function arranged() {
    const filled = service.addElement(root().id);
    service.updateContainerDefinition(filled, { name: 'Filled' });
    service.addField('text', 0, filled);
    const inner = childIds(filled)[0];
    service.updateFieldName(inner, 'Inner');
    const empty = service.addElement(root().id);
    service.updateContainerDefinition(empty, { name: 'Empty' });
    service.addField('text', 9, root().id);
    service.updateFieldName(childIds().at(-1)!, 'Outer');
    service.openContainer(root().id);
    return { filled, inner, empty };
  }

  it('sends focus to the next child after a removal, else the previous one, else Add field', () => {
    for (let index = 0; index < 3; index++) service.addField('text', index, root().id);
    const [first, middle, last] = childIds();
    expect(service.focusAfterRemoving(middle)).toEqual({ kind: 'card', id: last });
    expect(service.focusAfterRemoving(last)).toEqual({ kind: 'card', id: middle });
    expect(service.focusAfterRemoving(first)).toEqual({ kind: 'card', id: middle });
    service.deleteField(middle);
    service.deleteField(last);
    expect(service.focusAfterRemoving(first)).toEqual({ kind: 'add-field', containerId: root().id });
    expect(service.focusAfterRemoving(-1)).toBeNull();
  });

  it('collapses every element that has children, and expands them all again', () => {
    const { filled } = arranged();
    service.collapseAllElements();
    expect([...service.collapsedElements()]).toEqual([filled]);
    service.expandAllElements();
    expect(service.collapsedElements().size).toBe(0);
  });

  it('toggles only an element with children, and forgets one whose last child is removed', () => {
    const { filled, inner, empty } = arranged();
    service.toggleElement(empty);
    service.toggleElement(-1);
    expect(service.collapsedElements().size).toBe(0);
    service.toggleElement(filled);
    expect([...service.collapsedElements()]).toEqual([filled]);
    service.toggleElement(filled);
    expect(service.collapsedElements().size).toBe(0);
    service.toggleElement(filled);
    service.deleteField(childIds().at(-1)!);
    expect([...service.collapsedElements()]).toEqual([filled]);
    service.deleteField(inner);
    expect(service.collapsedElements().size).toBe(0);
  });

  it('opens a container the document holds, and only such a container', () => {
    const { filled, inner } = arranged();
    expect(service.hasElements()).toBe(true);
    service.selectedField.set(inner);
    service.showPicker.set(0);
    service.openContainer(filled);
    expect(service.session.activeId()).toBe(filled);
    expect(service.scrollRequest()).toBe(filled);
    expect(service.selectedField()).toBeNull();
    expect(service.showPicker()).toBeNull();
    service.selectedField.set(inner);
    service.openContainer(inner);
    service.openContainer(-1);
    expect(service.session.activeId()).toBe(filled);
    expect(service.selectedField()).toBe(inner);
  });

  it('has no elements in a template of fields, and judges a field against the open container when the target is unknown', () => {
    service.addField('text', 0, root().id);
    expect(service.hasElements()).toBe(false);
    expect(service.canAddField('pageBreak', -1)).toBe(true);
    const element = service.addElement(root().id);
    service.openContainer(element);
    expect(service.canAddField('pageBreak', -1)).toBe(false);
  });

  it('closes the pickers when the designer becomes read-only, and only then', () => {
    service.addField('text', 0, root().id);
    const open = () => {
      service.showPicker.set(0);
      service.childPicker.set({ targetId: root().id, position: 0 });
      service.fieldTypeDropdownLibrary.set(1);
    };
    const shown = () => [service.showPicker(), service.childPicker(), service.fieldTypeDropdownLibrary()];
    open();
    TestBed.tick();
    expect(shown()).toEqual([0, { targetId: root().id, position: 0 }, 1]);
    service.validation.setReadOnly(true);
    TestBed.tick();
    expect(shown()).toEqual([null, null, null]);
  });

  it.each([null, undefined, ''])('ignores a load of %j', (source) => {
    const before = root();
    expect(() => service.loadTemplate(source)).not.toThrow();
    expect(root()).toBe(before);
  });

  it('keeps the open container, the selection and the collapsed elements when asked to, while they exist', () => {
    const { filled } = arranged();
    const written = service.templateJson();
    service.deleteChild(filled);
    const without = service.templateJson();
    service.loadTemplate(written);
    const element = root().children.find((child) => child.kind === 'element' && child.definition.name === 'Filled')!;
    const field = childIds(element.id)[0];
    service.openContainer(element.id);
    service.selectedField.set(field);
    service.toggleElement(element.id);
    service.nameFocusRequest.set(field);
    service.childPicker.set({ targetId: element.id, position: 0 });
    service.showPicker.set(0);
    service.validationTarget.set({ nodeId: field } as NonNullable<ReturnType<typeof service.validationTarget>>);
    expect(() => service.loadTemplate('not a template')).toThrow();
    expect(service.loadError()).toBeTruthy();

    service.loadTemplate(written, true);
    expect(service.loadError()).toBeNull();
    expect(service.session.activeId()).toBe(element.id);
    expect(service.selectedField()).toBe(field);
    expect([...service.collapsedElements()]).toEqual([element.id]);
    expect([
      service.nameFocusRequest(),
      service.childPicker(),
      service.showPicker(),
      service.validationTarget(),
    ]).toEqual([null, null, null, null]);

    service.loadTemplate(without, true);
    expect(service.templateJson()).toEqual(without);
    expect(service.session.activeId()).toBe(root().id);
    expect(service.selectedField()).toBeNull();
    expect(service.collapsedElements().size).toBe(0);
  });

  it('starts the view afresh on an ordinary load', () => {
    const { filled, inner } = arranged();
    const written = service.templateJson();
    service.openContainer(filled);
    service.selectedField.set(inner);
    service.toggleElement(filled);
    service.loadTemplate(written);
    expect(service.session.activeId()).toBe(root().id);
    expect(service.selectedField()).toBeNull();
    expect(service.collapsedElements().size).toBe(0);
  });

  it('does not throw in childKey or preserveView reload when siblings temporarily share a key', () => {
    service.resetTemplate('template', true);
    const [first, second] = service.fields();
    const valid = service.templateJson();
    service.updateFieldSettings(second.id, { deploymentName: first.deploymentName });
    expect(() => service.childKey(first.id)).not.toThrow();
    expect(() => service.childKey(second.id)).not.toThrow();
    expect(() => service.loadTemplate(valid, true)).not.toThrow();
  });

  it('clears held draft errors on a child when replaceChildren replaces it', () => {
    service.resetTemplate('template', true);
    const first = service.fields()[0];
    const replacement = {
      ...(fieldToJson(first) as CedJsonObject),
      '@id': 'https://repo.metadatacenter.org/template-fields/replaced',
      'bibo:status': 'bibo:published',
      'pav:version': '2.0.0',
    };
    service.setSettingsError(first.id, 'regex', 'Bad regex');
    expect(service.validationReport().issues.some((i) => i.nodeId === first.id && i.setting === 'regex')).toBe(true);
    service.replaceChildren([{ id: first.id, type: 'field', artifact: replacement }]);
    expect(service.validationReport().issues.some((i) => i.nodeId === first.id && i.setting === 'regex')).toBe(false);
  });

  it('mints fresh field identity when inserting a custom field twice, and clears selectedField on deleteChild', () => {
    service.resetTemplate('template', false);
    const custom = {
      id: 99,
      libraryId: 1,
      definition: {
        id: 1,
        type: 'text',
        name: 'Reusable',
        atId: 'https://repo.metadatacenter.org/template-fields/reusable-template',
        propertyIri: 'https://schema.metadatacenter.org/properties/reusable-prop',
        status: 'optional',
        options: [],
        defaultValue: { kind: 'none' as const },
        allowMultiple: false,
      },
    };
    service.addCustomFieldToTemplate(custom, 0);
    service.addCustomFieldToTemplate(custom, 1);
    const [a, b] = service.fields();
    expect(a.atId).not.toBe(b.atId);
    expect(a.propertyIri).not.toBe(b.propertyIri);

    const elId = service.addElement(service.session.document().id);
    service.addField('text', 0, elId);
    const childId = service.selectedField()!;
    expect(service.deleteChild(elId)).toBe(true);
    expect(service.selectedField()).toBeNull();
    expect(childId).toBeGreaterThan(0);
  });

  describe('binding a controlled-term field with a default to a published value constraint', () => {
    const term = 'http://purl.obolibrary.org/obo/CL_0000540';
    const cells: CedJsonObject = {
      '@id': 'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Cells',
      'schema:description': '',
      'pav:version': '1.0.0',
      'bibo:status': 'bibo:published',
      _valueConstraints: {
        datatype: 'iri',
        values: [{ type: 'class', sourceAcronym: 'CL', termIri: term, termType: 'class', termLabel: 'neuron' }],
      },
    };
    const pendingCheck = () => {
      let answer: (status: 'passed' | 'failed') => void = () => {};
      vi.stubGlobal(
        'fetch',
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              answer = (status) =>
                resolve(
                  new Response(
                    JSON.stringify({
                      iri: term,
                      status,
                      code: status === 'passed' ? 'controlledTermVerified' : 'controlledTermMembership',
                      message: status,
                    }),
                  ),
                );
            }),
        ),
      );
      return (status: 'passed' | 'failed') => answer(status);
    };
    const withDefault = () => {
      TestBed.inject(TerminologyService).configure({ terminologyBaseUrl: 'https://terminology.example/' });
      service.addField('controlledTerms', 0);
      const id = service.fields()[0].id;
      service.updateDefaultValue(id, { kind: 'iri', iri: term, label: 'neuron' });
      return id;
    };

    it('binds nothing when the default changes while the check is pending', async () => {
      const answer = pendingCheck();
      const id = withDefault();
      const result = service.bindValueConstraintChecked(id, cells, new AbortController().signal);
      service.updateDefaultValue(id, { kind: 'none' });
      answer('passed');
      await expect(result).resolves.toEqual({ ok: false, reason: 'stale' });
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    });

    it('binds nothing when the check is cancelled', async () => {
      const answer = pendingCheck();
      const id = withDefault();
      const controller = new AbortController();
      const result = service.bindValueConstraintChecked(id, cells, controller.signal);
      controller.abort();
      answer('passed');
      await expect(result).resolves.toEqual({ ok: false, reason: 'stale' });
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    });

    it('reports a refused default as incompatible and binds a permitted one', async () => {
      let answer = pendingCheck();
      const id = withDefault();
      let result = service.bindValueConstraintChecked(id, cells, new AbortController().signal);
      answer('failed');
      await expect(result).resolves.toMatchObject({ ok: false, reason: 'incompatible-default' });
      answer = pendingCheck();
      result = service.bindValueConstraintChecked(id, cells, new AbortController().signal);
      answer('passed');
      await expect(result).resolves.toEqual({ ok: true });
      expect(service.fields()[0].defaultValue).toMatchObject({ kind: 'iri', iri: term });
    });
  });
});
