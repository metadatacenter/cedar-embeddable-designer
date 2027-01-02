/**
 * What the designer writes for a container beyond its children: its provenance, its imported
 * metadata, its preview and the view of an element its placement controls read.
 */
import { describe, expect, it } from 'vitest';
import { IdentifierPolicy, Template, TemplateElement } from 'cedar-model-typescript-library';
import { LocalizedError } from '../../i18n/messages';
import { Field } from '../models/types';
import { SchemaArtifactValidator } from './cedar-model/value-policy';
import {
  ContainerMetadata,
  PREVIEW_ELEMENT_KEY,
  PREVIEW_ELEMENT_PROPERTY_IRI,
  buildContainer,
  containerArtifactMetadata,
  containerPreview,
  elementView,
  newContainer,
  templateToJson,
  validateFieldSpecification,
} from './cedar-template';
import { ContainerDraft, fieldNode } from './container-draft';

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

function withMetadata(draft: ContainerDraft, metadata: Partial<ContainerMetadata>): ContainerDraft {
  return {
    ...draft,
    metadata: {
      artifact: containerArtifactMetadata(draft),
      language: null,
      annotations: undefined,
      instanceType: null,
      header: null,
      footer: null,
      ...metadata,
    },
  };
}

describe('a reusable field specification', () => {
  it('is refused with the rule its placement breaks, and accepted when it holds together', () => {
    expect(() => validateFieldSpecification(field())).not.toThrow();
    expect(() => validateFieldSpecification(field({ allowMultiple: true, minItems: 3, maxItems: 2 }))).toThrow(
      expect.objectContaining({ text: expect.objectContaining({ key: 'errors.occurrences.range' }) }),
    );
  });
});

describe('the view of an element its placement controls read', () => {
  it('carries the placement, the definition name and nothing an element cannot record', () => {
    const definition: ContainerDraft = { ...newContainer('element', 'Part'), description: 'About the part' };
    const view = elementView({
      kind: 'element',
      id: definition.id,
      definition,
      placement: { deploymentName: 'part', allowMultiple: true, minItems: 1 },
    });
    expect(view).toEqual({
      id: definition.id,
      type: 'element',
      name: 'Part',
      helpText: 'About the part',
      options: [],
      defaultValue: { kind: 'none' },
      status: 'optional',
      deploymentName: 'part',
      allowMultiple: true,
      minItems: 1,
    });
  });
});

describe('container provenance and metadata', () => {
  it('derives provenance for a container that carries none of its own', () => {
    expect(containerArtifactMetadata(newContainer('element', 'Part')).title).toBe('Part element schema');
  });

  it('writes a single imported instance type as the list of instance types', () => {
    const draft = withMetadata(newContainer('template', 'Study'), { instanceType: 'https://example.org/Study' });
    expect(buildContainer(draft).instanceTypeSpecifications).toEqual(['https://example.org/Study']);
  });

  it.each([
    [' ', 'annotations.nameRequired'],
    ['note', 'annotations.nameIri'],
  ])('refuses imported annotations that break the annotation rules, as the name %j does', (name, key) => {
    for (const kind of ['template', 'element'] as const) {
      const draft = withMetadata(newContainer(kind, 'Study'), {
        annotations: [{ name, kind: 'literal', value: 'x' }],
      });
      expect(() => buildContainer(draft)).toThrow(LocalizedError);
      expect(() => buildContainer(draft)).toThrow(expect.objectContaining({ text: expect.objectContaining({ key }) }));
    }
  });

  it("writes an element's labels on the element and not on a template", () => {
    const element = { ...newContainer('element', 'Part'), preferredLabel: 'Shown', alternateLabels: ['Other'] };
    const built = buildContainer(element);
    expect(built).toBeInstanceOf(TemplateElement);
    if (!(built instanceof TemplateElement)) return;
    expect(built.skos_prefLabel).toBe('Shown');
    expect(built.skos_altLabel).toEqual(['Other']);
  });
});

describe('the preview of an element', () => {
  it('wraps the element in a template identified beside it', () => {
    const element: ContainerDraft = { ...newContainer('element', 'Part'), children: [fieldNode(field())] };
    const preview = containerPreview(element);
    expect(preview).toBeInstanceOf(Template);
    expect(preview.at_id?.getValue()).toBe(`${element.identifier}/preview`);
  });

  it('is a valid template that maps the element to an absolute property IRI and requires the mapping', () => {
    const element: ContainerDraft = { ...newContainer('element', 'Part'), children: [fieldNode(field())] };
    const written = templateToJson(containerPreview(element));
    expect(SchemaArtifactValidator.validate(written, 'template')).toMatchObject({ canSave: true, findings: [] });
    expect(IdentifierPolicy.isValid(PREVIEW_ELEMENT_PROPERTY_IRI)).toBe(true);
    const context = (written['properties'] as Record<string, Record<string, unknown>>)['@context'];
    expect((context['properties'] as Record<string, unknown>)[PREVIEW_ELEMENT_KEY]).toEqual({
      enum: [PREVIEW_ELEMENT_PROPERTY_IRI],
    });
    expect(context['required']).toContain(PREVIEW_ELEMENT_KEY);
  });

  it('keeps one property IRI for the element through a rename and an edit', () => {
    const element: ContainerDraft = { ...newContainer('element', 'Part'), children: [fieldNode(field())] };
    for (const draft of [element, { ...element, name: 'Renamed' }, { ...element, children: [] }])
      expect(containerPreview(draft).getChildrenInfo().get(PREVIEW_ELEMENT_KEY)).toMatchObject({
        iri: PREVIEW_ELEMENT_PROPERTY_IRI,
      });
  });
});

describe('container writer memoization', () => {
  it('reuses built models for unchanged drafts while returning fresh JSON and reflecting updated fields', () => {
    const first: ContainerDraft = {
      ...newContainer('template', 'Study'),
      children: [fieldNode(field({ name: 'Alpha' }))],
    };
    const builtFirst = buildContainer(first);
    expect(buildContainer(first)).toBe(builtFirst);
    const jsonFirst = templateToJson(builtFirst);
    const jsonSecond = templateToJson(builtFirst);
    expect(jsonSecond).not.toBe(jsonFirst);
    expect(jsonSecond).toEqual(jsonFirst);

    const renamed: ContainerDraft = {
      ...first,
      children: [fieldNode(field({ name: 'Beta', displayLabel: 'Beta display' }))],
    };
    const builtRenamed = buildContainer(renamed);
    expect(builtRenamed).not.toBe(builtFirst);
    const jsonRenamed = templateToJson(builtRenamed) as {
      _ui: { propertyLabels?: Record<string, string>; order: string[] };
    };
    expect(jsonRenamed._ui.order).toEqual(['Beta']);
    expect(jsonRenamed._ui.propertyLabels?.['Beta']).toBe('Beta display');
  });
  it('protects cached models while exports remain independent editable documents', () => {
    const labels = ['Alias'];
    const draft: ContainerDraft = {
      ...newContainer('element', 'Part'),
      alternateLabels: labels,
      children: [fieldNode(field({ name: 'Answer', alternateLabels: ['Alternative'] }))],
    };
    const model = buildContainer(draft);
    const before = templateToJson(model);
    expect(() => Object.assign(model, { schema_name: 'Corrupt cache' })).toThrow(TypeError);
    const child = model.getField('Answer')!;
    expect(() => (child.skos_altLabel as string[]).push('Corrupt child')).toThrow(TypeError);
    const exported = templateToJson(model);
    (exported['skos:altLabel'] as string[]).push('Export only');
    expect(draft.alternateLabels).toEqual(['Alias']);
    expect(buildContainer(draft)).toBe(model);
    expect(templateToJson(model)).toEqual(before);
    labels.push('Caller only');
    expect(templateToJson(model)).toEqual(before);
  });

  it('caches empty-identifier drafts and skips caching synthetic validation probes', () => {
    const emptyIdDraft: ContainerDraft = {
      ...newContainer('template', 'Untitled'),
      identifier: '',
      children: [fieldNode(field({ name: 'Alpha' }))],
    };
    const builtEmpty = buildContainer(emptyIdDraft);
    expect(buildContainer(emptyIdDraft)).toBe(builtEmpty);

    const syntheticProbe: ContainerDraft = {
      ...newContainer('template', 'Validation'),
      id: -1,
      children: [],
    };
    expect(buildContainer(syntheticProbe)).not.toBe(buildContainer(syntheticProbe));
    expect(buildContainer(emptyIdDraft, { cache: false })).not.toBe(builtEmpty);
  });
});
