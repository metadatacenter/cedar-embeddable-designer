/**
 * The report a document snapshot produces, read issue by issue.
 *
 * Each probe reports against the one control an author would change: a container's name, a
 * child's key, an element's placement, a field's options, settings and occurrences. A rejected
 * draft for a control replaces the model's verdict on that same control, and nothing else.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { english } from '../../i18n/messages';
import { Field } from '../models/types';
import { SchemaArtifactValidator } from './cedar-model/value-policy';
import { RegexChecks } from './cedar-template';
import { ChildNode, ContainerDraft, fieldNode } from './container-draft';
import { inspectDocument, validateDocument, validateDocumentWithDrafts } from './document-validation';
import { fieldValidationIssues } from './field-validation';

function field(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Title',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    propertyIri: 'urn:test:value',
    allowMultiple: false,
    ...overrides,
  };
}

function documentOf(children: ChildNode[], overrides: Partial<ContainerDraft> = {}): ContainerDraft {
  return {
    id: 100,
    kind: 'template',
    name: 'Study',
    description: '',
    identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    version: '0.0.1',
    children,
    ...overrides,
  };
}

function elementOf(id: number, children: ChildNode[], placement: Partial<ChildNode['placement']> = {}): ChildNode {
  return {
    kind: 'element',
    id,
    definition: {
      id,
      kind: 'element',
      name: 'Part',
      // A preferred label is a field's display name, never an element's.
      preferredLabel: 'Preferred part',
      description: '',
      identifier: 'urn:part',
      version: '0.0.1',
      children,
    },
    placement: { propertyIri: 'urn:test:part', deploymentName: 'Part', allowMultiple: false, ...placement },
  };
}

/** Each issue as the fields that say where it lands and which rule it reports. */
function issuesOf(document: ContainerDraft, fieldDocument = false) {
  return inspectDocument(document, {}, english, fieldDocument).issues.map((issue) => ({
    nodeId: issue.nodeId,
    path: issue.path,
    label: issue.label,
    setting: issue.setting,
    tab: issue.tab,
    code: issue.code,
    rule: issue.rule.code,
    message: issue.message,
  }));
}

describe('container issues', () => {
  it('reports a missing template or element name under the label of an unnamed container', () => {
    expect(issuesOf(documentOf([], { name: '' }))).toEqual([
      {
        nodeId: 100,
        path: [100],
        label: 'Unnamed template',
        setting: 'name',
        tab: 'Display',
        code: 'name.invalid',
        rule: 'name.invalid',
        message: english('validation.nameRequired.template'),
      },
    ]);
    expect(issuesOf(documentOf([], { kind: 'element', name: '' }))[0]).toMatchObject({
      label: 'Unnamed element',
      message: english('validation.nameRequired.element'),
    });
  });

  it("reports a container's own invalid setting once, on the container and without its children", () => {
    const report = inspectDocument(documentOf([fieldNode(field())], { version: 'not a version' }), {});
    expect(report.issues).toEqual([
      expect.objectContaining({ nodeId: 100, path: [100], setting: 'artifact', code: 'artifact.invalid', shown: true }),
    ]);
    expect(report.issues[0].rule.parameters).toMatchObject({ version: 'not a version', children: [] });
  });
});

describe('child issues', () => {
  it('reports a repeated key of its own on each child that holds it', () => {
    const issues = issuesOf(
      documentOf([
        fieldNode(field({ id: 1, deploymentName: 'a' })),
        fieldNode(field({ id: 2, name: 'Other', deploymentName: 'a' })),
      ]),
    );
    const duplicate = english('validation.key.duplicate');
    expect(issues).toEqual([
      expect.objectContaining({ nodeId: 1, path: [100, 1], setting: 'key', tab: 'Configuration', message: duplicate }),
      expect.objectContaining({ nodeId: 2, path: [100, 2], setting: 'key', tab: 'Configuration', message: duplicate }),
    ]);
  });

  it('applies one key policy to every kind of field', () => {
    const attribute = (deploymentName: string) =>
      field({ type: 'attributeValue', deploymentName, allowMultiple: true });
    for (const key of ['name', 'type', 'children', 'isBasedOn']) {
      expect(issuesOf(documentOf([fieldNode(attribute(key))]))).toEqual([]);
      expect(issuesOf(documentOf([fieldNode(field({ deploymentName: key }))]))).toEqual([]);
    }
    expect(issuesOf(documentOf([fieldNode(attribute('schema:name'))]))).toEqual([
      expect.objectContaining({ setting: 'key', message: english('validation.key.cedarMetadata') }),
    ]);
  });

  it("reports an element's placement on the element", () => {
    const element = elementOf(7, [fieldNode(field({ id: 8 }))], { allowMultiple: true, minItems: 3, maxItems: 2 });
    expect(issuesOf(documentOf([element]))).toEqual([
      expect.objectContaining({
        nodeId: 7,
        path: [100, 7],
        label: 'Part',
        setting: 'placement',
        tab: 'Configuration',
        code: 'placement.invalid',
        rule: 'errors.occurrences.range',
      }),
    ]);
  });

  it('reports a missing field name under the label of an unnamed field', () => {
    expect(issuesOf(documentOf([fieldNode(field({ name: '' }))]))).toEqual([
      expect.objectContaining({
        nodeId: 1,
        label: 'Unnamed field',
        setting: 'name',
        tab: 'Display',
        message: english('validation.nameRequired.field'),
      }),
    ]);
  });

  it('reports a blank option by its position, counted from one, and only on a choice field', () => {
    expect(issuesOf(documentOf([fieldNode(field({ options: [' '] }))]))).toEqual([]);
    const [option] = inspectDocument(
      documentOf([fieldNode(field({ type: 'multipleChoice', options: ['A', ' '] }))]),
      {},
    ).issues;
    expect(option.source).toBe('model');
    expect(issuesOf(documentOf([fieldNode(field({ type: 'multipleChoice', options: ['A', ' '] }))]))).toEqual([
      expect.objectContaining({
        setting: 'option-1',
        tab: 'Constraints',
        code: 'option-1.invalid',
        message: english('validation.optionName', { number: 2 }),
      }),
    ]);
  });

  it('judges no occurrences on a static field', () => {
    expect(
      issuesOf(documentOf([fieldNode(field({ type: 'pageBreak', allowMultiple: true, minItems: 3, maxItems: 2 }))])),
    ).toEqual([]);
  });

  it('judges occurrences only where the field repeats, by its own flag or by its type', () => {
    const issues = issuesOf(
      documentOf([
        fieldNode(field({ id: 1, type: 'checkboxes', options: ['A'], minItems: 3, maxItems: 2 })),
        fieldNode(field({ id: 2, name: 'Single', minItems: 3, maxItems: 2 })),
      ]),
    );
    expect(issues).toEqual([
      expect.objectContaining({
        nodeId: 1,
        setting: 'occurrences',
        tab: 'Configuration',
        code: 'occurrences.invalid',
        rule: 'errors.occurrences.range',
      }),
    ]);
  });
});

describe('drafts beside the model', () => {
  const lengths = { textConstraints: { minLength: 3, maxLength: 2, regex: null } };

  it('replaces the model verdict on the same control of the same child', () => {
    const report = inspectDocument(documentOf([fieldNode(field(lengths))]), {
      '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' },
    });
    expect(report.issues.map((issue) => [issue.nodeId, issue.setting, issue.source, issue.message])).toEqual([
      [1, 'textConstraints', 'draft', 'Draft verdict'],
    ]);
  });

  it("keeps the model verdict on another child's control of the same name", () => {
    const report = inspectDocument(
      documentOf([fieldNode(field({ id: 1, ...lengths })), fieldNode(field({ id: 2, name: 'Other' }))]),
      { '2:textConstraints': { message: 'Draft verdict', tab: 'Constraints' } },
    );
    expect(report.issues.map((issue) => [issue.nodeId, issue.setting, issue.source])).toEqual([
      [1, 'textConstraints', 'model'],
      [2, 'textConstraints', 'draft'],
    ]);
    const later = inspectDocument(
      documentOf([fieldNode(field({ id: 1 })), fieldNode(field({ id: 2, name: 'Other', ...lengths }))]),
      { '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' } },
    );
    expect(later.issues.map((issue) => [issue.nodeId, issue.setting, issue.source])).toEqual([
      [1, 'textConstraints', 'draft'],
      [2, 'textConstraints', 'model'],
    ]);
  });
});

describe('the report with drafts and the report without them', () => {
  const badBounds = { minLength: 5, maxLength: 1, regex: null };

  it('are one report when there are no drafts', () => {
    const { modelReport, report } = validateDocumentWithDrafts(documentOf([fieldNode(field())]), {});
    expect(report).toBe(modelReport);
    expect(report).toEqual({ valid: true, canSave: true, issues: [] });
  });

  it('differ by the draft, which stands in for the accepted value of its own control', () => {
    const { modelReport, report } = validateDocumentWithDrafts(
      documentOf([fieldNode(field({ textConstraints: badBounds }))]),
      { '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' } },
    );
    const summary = (issues: typeof report.issues) => issues.map((issue) => [issue.setting, issue.source]);
    expect(summary(modelReport.issues)).toEqual([['textConstraints', 'model']]);
    expect(summary(report.issues)).toEqual([['textConstraints', 'draft']]);
    expect([modelReport.valid, modelReport.canSave, report.valid, report.canSave]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('leave a valid document valid when only the draft is wrong', () => {
    const { modelReport, report } = validateDocumentWithDrafts(documentOf([fieldNode(field())]), {
      '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' },
    });
    expect(modelReport).toEqual({ valid: true, canSave: true, issues: [] });
    expect(report).toMatchObject({ valid: false, canSave: false });
  });
});

describe('a pattern that is still being checked', () => {
  const document = documentOf([
    fieldNode(field({ textConstraints: { minLength: null, maxLength: null, regex: '^pending$' } })),
  ]);
  const pending = { valid: false, canSave: false, pendingValidation: true };

  it('leaves the document unsaveable and says so, without reporting an issue', () => {
    expect(validateDocument(document, {})).toEqual({ ...pending, issues: [] });
  });

  it('says so in both reports beside a draft', () => {
    const { modelReport, report } = validateDocumentWithDrafts(document, {
      '1:name': { message: 'Draft verdict', tab: 'Display' },
    });
    expect(modelReport).toEqual({ ...pending, issues: [] });
    expect(report).toMatchObject({ ...pending, issues: [{ setting: 'name', source: 'draft' }] });
  });
});

describe('a defect found only in the document as it is written', () => {
  afterEach(() => vi.restoreAllMocks());

  it('points to each missing term source once, including in a repeating element', () => {
    const first = fieldNode(field({ type: 'controlledTerms' }));
    const other = fieldNode(field({ id: 2, type: 'controlledTerms', allowMultiple: true }));
    const document = documentOf([first, elementOf(3, [other], { allowMultiple: true })]);
    const report = validateDocument(document, {});
    expect(report.canSave).toBe(false);
    expect(report.issues).toHaveLength(2);
    for (const nodeId of [1, 2])
      expect(report.issues).toContainEqual(
        expect.objectContaining({ nodeId, setting: 'controlledTerms', tab: 'Constraints', severity: 'error' }),
      );
  });

  it('keeps unrelated errors on the same controlled field', () => {
    const findings = [
      { path: '/required', code: 'schema.required', message: 'Missing required.' },
      { path: '/properties/@value', code: 'schema.required', message: 'Missing literal.' },
      { path: '/properties/@id', code: 'schema.additionalProperties', message: 'Unexpected IRI.' },
      { path: '/properties/@type', code: 'schema.required', message: 'Missing type.' },
    ];
    vi.spyOn(SchemaArtifactValidator, 'structure').mockReturnValue({ findings } as unknown as ReturnType<
      typeof SchemaArtifactValidator.structure
    >);
    const document = documentOf([fieldNode(field({ type: 'controlledTerms' }))]);
    expect(validateDocument(document, {}, english, true).issues).toMatchObject([
      { code: 'controlledTerms.missingSource', setting: 'controlledTerms', unmapped: false },
      { code: 'schema.required', message: 'Missing type.' },
    ]);
  });

  it('is reported in every report, against the field it is in', () => {
    const finding = { path: '/properties/Title', code: 'schema.required', message: 'A key is missing.' };
    vi.spyOn(SchemaArtifactValidator, 'structure').mockReturnValue({ findings: [finding] } as unknown as ReturnType<
      typeof SchemaArtifactValidator.structure
    >);
    const document = documentOf([fieldNode(field())]);
    const expected = expect.objectContaining({ nodeId: 1, code: finding.code, source: 'model', severity: 'error' });
    expect(validateDocument(document, {})).toMatchObject({ valid: false, canSave: false, issues: [expected] });
    const { modelReport, report } = validateDocumentWithDrafts(document, {
      '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' },
    });
    expect(modelReport.issues).toEqual([expected]);
    expect(report.issues).toEqual([expect.objectContaining({ source: 'draft' }), expected]);
    expect(inspectDocument(document, {}).issues.map((issue) => issue.rule)).toEqual([
      { code: finding.code, parameters: { path: finding.path } },
    ]);
  });
});

describe('a field document', () => {
  it('accepts its one valid field', () => {
    expect(validateDocument(documentOf([fieldNode(field())]), {}, english, true)).toMatchObject({
      valid: true,
      canSave: true,
      issues: [],
    });
  });

  it('has nothing to judge until it holds a field', () => {
    expect(validateDocument(documentOf([]), {}, english, true)).toEqual({ valid: true, canSave: true, issues: [] });
  });

  it('refuses an element, which is not a field', () => {
    const report = validateDocument(documentOf([elementOf(1, [])]), {}, english, true);
    expect(report.issues.map((issue) => [issue.setting, issue.message])).toEqual([
      ['artifact', english('errors.oneFieldDefinition')],
    ]);
  });

  it('refuses more than one field even while a draft is also reported', () => {
    const report = validateDocument(
      documentOf([fieldNode(field({ id: 1 })), fieldNode(field({ id: 2, name: 'Other' }))]),
      { '1:textConstraints': { message: 'Draft verdict', tab: 'Constraints' } },
      english,
      true,
    );
    expect(report.issues.map((issue) => [issue.setting, issue.source])).toEqual([
      ['textConstraints', 'draft'],
      ['artifact', 'model'],
    ]);
  });

  it('refuses more than one field on the document itself', () => {
    const report = validateDocument(
      documentOf([fieldNode(field({ id: 1 })), fieldNode(field({ id: 2, name: 'Other' }))]),
      {},
      english,
      true,
    );
    expect(report).toMatchObject({ valid: false, canSave: false });
    expect(report.issues).toEqual([
      {
        nodeId: 100,
        path: [100],
        label: 'Study',
        setting: 'artifact',
        tab: 'Display',
        code: 'artifact.invalid',
        message: english('errors.oneFieldDefinition'),
        severity: 'error',
        source: 'model',
        shown: true,
      },
    ]);
  });
});

describe('field setting probes', () => {
  it('probes a setting group when any one of its keys is set', () => {
    const image = field({ type: 'image', content: 'https://example.org/a.png', width: 0 });
    expect(fieldValidationIssues(image, english)).toEqual([
      expect.objectContaining({ setting: 'media', tab: 'Content', rule: { code: 'errors.media.dimensions' } }),
    ]);
  });

  it('reports a choice default missing from the options as a choice conflict', () => {
    const choice = field({ type: 'checkboxes', options: ['A'], defaultValue: { kind: 'literals', values: ['X'] } });
    expect(fieldValidationIssues(choice, english)).toEqual([
      expect.objectContaining({
        setting: 'defaultValue',
        rule: {
          code: 'default.choiceConflict',
          parameters: { value: { kind: 'literals', values: ['X'] }, imported: undefined, options: ['A'] },
        },
      }),
    ]);
  });

  it('holds a pattern it has not judged yet as pending, with no message', () => {
    const pending = fieldValidationIssues(
      field({ textConstraints: { minLength: null, maxLength: null, regex: '^a$' } }),
      english,
    );
    expect(pending).toEqual([
      expect.objectContaining({
        setting: 'regex',
        message: '',
        rule: expect.objectContaining({ code: 'regex.pending' }),
      }),
    ]);
  });

  it('reports an invalid pattern on the pattern and a mismatching default on the default', async () => {
    const pattern = (regex: string, value?: string) =>
      RegexChecks.validate(() =>
        fieldValidationIssues(
          field({
            textConstraints: { minLength: null, maxLength: null, regex },
            defaultValue: value === undefined ? { kind: 'none' } : { kind: 'literal', value },
          }),
          english,
        ),
      );
    expect(await pattern('[')).toEqual([
      expect.objectContaining({
        setting: 'regex',
        rule: expect.objectContaining({ code: 'errors.text.invalidPattern' }),
      }),
    ]);
    expect(await pattern('^a$', 'b')).toEqual([
      expect.objectContaining({
        setting: 'defaultValue',
        message: english('errors.text.defaultPattern'),
        rule: expect.objectContaining({ code: 'errors.text.defaultPattern' }),
      }),
    ]);
    expect(await pattern('^a$', 'a')).toEqual([]);
    expect(await pattern('^a$')).toEqual([]);
  });

  describe('a controlled-terms field with no source of terms', () => {
    const issues = (document: ContainerDraft, drafts = {}) =>
      validateDocument(document, drafts, english).issues.map(({ nodeId, setting, code }) => [nodeId, setting, code]);
    const terms = (overrides: Partial<Field> = {}) =>
      fieldNode(field({ id: 7, name: 'Disease', type: 'controlledTerms', ...overrides }));
    const MISSING = [7, 'controlledTerms', 'controlledTerms.missingSource'];

    it('is one issue at any depth, once or repeated, in a document or on its own', () => {
      for (const allowMultiple of [false, true]) {
        const node = terms({ allowMultiple });
        expect(issues(documentOf([node]))).toEqual([MISSING]);
        expect(issues(documentOf([elementOf(20, [elementOf(21, [node])], { allowMultiple })]))).toEqual([MISSING]);
      }
      const alone = validateDocument(documentOf([terms()]), {}, english, true).issues;
      expect(alone.map(({ code }) => code)).toEqual(['controlledTerms.missingSource']);
    });

    it('leaves every other finding on the field, its neighbours and the document', () => {
      const document = documentOf([terms(), fieldNode(field({ id: 8, name: 'Site' }))]);
      for (const node of document.children) node.placement.propertyIri = undefined;
      expect(issues(document)).toEqual([MISSING, [7, 'propertyIri', 'valueShape'], [8, 'propertyIri', 'valueShape']]);
      expect(issues(documentOf([terms({ name: '' })]))).toEqual([[7, 'name', 'name.invalid'], MISSING]);
      expect(issues(documentOf([terms()], { name: '' }))).toEqual([[100, 'name', 'name.invalid'], MISSING]);
    });

    it('gives way to what an attempt to choose one is refused for', () => {
      const refused = { '7:controlledTerms': { message: 'Not permitted.', tab: 'Constraints' } };
      const report = validateDocument(documentOf([terms()]), refused, english);
      expect(report.issues.map(({ message }) => message)).toEqual(['Not permitted.']);
      expect(report.canSave).toBe(false);
    });

    it('is no issue once the field names a source or is bound to a published value constraint', () => {
      const composed = {
        values: [
          {
            type: 'branch',
            sourceAcronym: 'DOID',
            sourceName: 'Human Disease Ontology',
            termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
            termBaseLabel: 'disease',
            termMaxDepth: 1,
            operator: 'descendant-of',
          },
        ],
      };
      const chosen: Partial<Field>[] = [
        {
          controlledTermConstraints: {
            constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Human Disease Ontology' }],
            actions: [],
          },
        },
        {
          controlledTermConstraints: { constraints: [], actions: [], composed },
          valueConstraintBinding: {
            id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
            version: '1.0.0',
            fieldType: 'controlledTerms',
          },
        },
      ];
      for (const overrides of chosen) expect(issues(documentOf([terms(overrides)]))).toEqual([]);
      // A literal field is never asked for one.
      expect(issues(documentOf([fieldNode(field({ id: 7 }))]))).toEqual([]);
    });
  });

  it('validates a 100-field template incrementally without quadratic blowup', () => {
    const children = Array.from({ length: 100 }, (_, i) =>
      fieldNode(
        field({
          id: i + 1,
          name: `Field ${i + 1}`,
          type: i % 3 === 0 ? 'text' : i % 3 === 1 ? 'number' : 'multipleChoice',
          options: i % 3 === 2 ? ['A', 'B'] : [],
        }),
      ),
    );
    const doc = documentOf(children);
    expect(validateDocument(doc, {}, english).valid).toBe(true);

    const edited = {
      ...doc,
      children: doc.children.map((node, i) => (i === 49 ? fieldNode(field({ id: 50, name: '' })) : node)),
    };
    const start = performance.now();
    const report = validateDocument(edited, {}, english);
    const elapsed = performance.now() - start;
    expect(report.valid).toBe(false);
    expect(report.issues.map((issue) => issue.nodeId)).toEqual([50]);
    expect(elapsed).toBeLessThan(1000);
  });
});
