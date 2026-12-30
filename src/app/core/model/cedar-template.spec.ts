/**
 * Contract tests for the CEDAR model adapter's template and field serialization.
 *
 * Covers field descriptors, deployment settings, identifier stability, and
 * format independence: a template written as JSON and as YAML must read back as
 * the same model.
 */
import {
  JsonSourcePolicy,
  AbstractDynamicChildDeploymentInfo,
  BiboStatus,
  BranchOperator,
  CedarBuilders,
  CedarWriters,
  ControlledTermBranchBuilder,
  ControlledTermField,
  ControlledTermOntologyBuilder,
  Iri,
  TemporalField,
  Template,
  ValueConstraintDatatype,
} from 'cedar-model-typescript-library';
import { BranchConstraint, ControlledTermSet, Field } from '../models/types';
import { FIELD_TYPES } from '../models/types';
import {
  DesignerTemplate,
  allowsMultiple,
  allowsOptions,
  allowsStatus,
  buildContainer,
  buildTemplate,
  contentKindOf,
  descriptorOf,
  fieldToJson,
  newContainer,
  readContainer,
  readField,
  newFieldIdentity,
  readTemplate,
  readValueConstraint,
  templateToJson,
  templateToYaml,
  toDesignerTemplate,
  undescribedFieldToJson,
} from './cedar-template';

/** A field with the identity the designer mints when the author adds one. */
function field(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Title',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    ...newFieldIdentity(),
    ...overrides,
  };
}

function templateOf(...fields: Field[]): DesignerTemplate {
  return {
    name: 'Study',
    description: 'A study',
    identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    version: '0.0.1',
    fields,
  };
}

/**
 * How one child is deployed in its template.
 *
 * The container types its children as `AbstractChildDeploymentInfo`, the base every
 * child shares, which carries none of the settings a field deployment has. Every child
 * these tests build is a field, so the narrowing is safe here.
 */
function fieldDeployment(template: Template, key: string): AbstractDynamicChildDeploymentInfo | null {
  const info = template.getChildrenInfo().get(key);
  return info === null ? null : (info as AbstractDynamicChildDeploymentInfo);
}

/** The JSON a host would receive, as a plain record for indexing. */
function json(state: DesignerTemplate): Record<string, unknown> {
  return templateToJson(buildTemplate(state)) as Record<string, unknown>;
}

/**
 * One child of the built template, by the key it was deployed under.
 *
 * A field that takes several values is written as an array whose `items` hold the
 * field, so the unwrapping happens here rather than in every assertion. A
 * checkbox is one of those by its type alone.
 */
function child(state: DesignerTemplate, key: string): Record<string, unknown> {
  const properties = json(state)['properties'] as Record<string, Record<string, unknown>>;
  const property = properties[key];
  return (property['items'] as Record<string, unknown>) ?? property;
}

describe('building a CEDAR template', () => {
  it('carries the template metadata the designer holds', () => {
    const result = json(templateOf(field()));

    expect(result['@type']).toBe('https://schema.metadatacenter.org/core/Template');
    expect(result['@id']).toBe('https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111');
    expect(result['schema:name']).toBe('Study');
    expect(result['schema:description']).toBe('A study');
    expect(result['pav:version']).toBe('0.0.1');
    expect(result['bibo:status']).toBe('bibo:draft');
    expect(result['schema:schemaVersion']).toBe('1.6.0');
  });

  it('orders the children as the designer orders the fields', () => {
    const state = templateOf(field({ id: 1, name: 'First' }), field({ id: 2, name: 'Second' }));
    const ui = json(state)['_ui'] as Record<string, unknown>;

    expect(ui['order']).toEqual(['First', 'Second']);
  });

  it('gives two fields of the same name distinct keys', () => {
    const state = templateOf(field({ id: 1, name: 'Name' }), field({ id: 2, name: 'Name' }));
    const ui = json(state)['_ui'] as Record<string, string[]>;

    expect(ui['order']).toHaveLength(2);
    expect(new Set(ui['order']).size).toBe(2);
  });
});

describe('field types', () => {
  /**
   * Every type the palette offers builds, and builds as the CEDAR type it claims.
   *
   * Driven from `FIELD_TYPES` rather than from a list written here, so a type
   * added to the palette without a descriptor behind it fails rather than going
   * unnoticed — which is how `image` sat in the palette while building one threw.
   */
  const paletteTypes = Object.keys(FIELD_TYPES);

  /** Exercise each palette type with its normal authoring parameters. */
  const fieldOfType = (paletteType: string): Field =>
    field({
      type: paletteType,
      name: 'F',
      ...(paletteType === 'controlledTerms'
        ? {
            controlledTermConstraints: {
              constraints: [
                {
                  sourceType: 'ontology' as const,
                  sourceId: 'DOID',
                  ontologyId: 'DOID',
                  ontologyName: 'Human Disease Ontology',
                },
              ],
              actions: [],
            },
          }
        : {}),
    });

  it('has a descriptor of its own for every type in the palette', () => {
    // `descriptorOf` falls back to text for a type it does not know, so a palette
    // entry with nothing behind it would build a text field and look fine.
    const fallback = descriptorOf('no-such-type');
    const unbacked = paletteTypes.filter((type) => type !== 'text' && descriptorOf(type) === fallback);

    expect(unbacked).toEqual([]);
  });

  it.each(paletteTypes)('builds a %s field', (paletteType) => {
    expect(() => buildTemplate(templateOf(fieldOfType(paletteType)))).not.toThrow();
  });

  it.each(paletteTypes)('writes %s as the CEDAR type its descriptor names', (paletteType) => {
    const built = child(templateOf(fieldOfType(paletteType)), 'F');
    const ui = built['_ui'] as Record<string, unknown>;

    expect(ui['inputType']).toBe(descriptorOf(paletteType).cedarType.getUiInputType().getValue());
  });

  it.each(paletteTypes)('reads a %s field back as the type it was', (paletteType) => {
    const state = templateOf(fieldOfType(paletteType));

    expect(toDesignerTemplate(buildTemplate(state)).fields[0].type).toBe(paletteType);
  });

  /**
   * Every type survives being written and read back, in both serializations.
   *
   * The round trips below this cover one small template thoroughly. These cover
   * every type shallowly, which is the other axis: a type can build correctly and
   * still lose something on the way out and back, and it is the way out and back
   * that an author meets — open a saved template, change one field, save it again.
   *
   * Driven from the palette rather than a list here, so a type added without a
   * round trip behind it fails rather than going unnoticed.
   */
  it.each(paletteTypes)('writes and reads %s back unchanged as JSON', (paletteType) => {
    const state = templateOf(fieldOfType(paletteType));
    const written = templateToJson(buildTemplate(state));

    expect(templateToJson(buildTemplate(toDesignerTemplate(readTemplate(written))))).toEqual(written);
  });

  it.each(paletteTypes)('writes and reads %s back unchanged as YAML', (paletteType) => {
    const state = templateOf(fieldOfType(paletteType));
    const written = templateToJson(buildTemplate(state));
    const yaml = templateToYaml(buildTemplate(state));
    const viaYaml = readTemplate(yaml);

    expect(templateToJson(viaYaml)).toEqual(written);
  });

  /**
   * The designer's state a type settles on, and that it stays there.
   *
   * Not equality with what the designer was handed: a type whose author does not
   * choose the cardinality carries whatever its deployment mandates, so a
   * checkbox list comes back saying it takes several values however it was
   * created. What must hold is that the second pass changes nothing — a template
   * that keeps shifting under repeated opening and saving is the failure this
   * guards, and it is how a time field became a date.
   */
  it.each(paletteTypes)('settles %s after one write and stays there', (paletteType) => {
    const first = toDesignerTemplate(buildTemplate(templateOf(fieldOfType(paletteType)))).fields[0];
    const second = toDesignerTemplate(buildTemplate(templateOf(first))).fields[0];

    expect(first.type).toBe(paletteType);
    expect(first.name).toBe('F');
    expect(second).toEqual(first);
  });

  it('distinguishes a date from a time', () => {
    const dateField = buildTemplate(templateOf(field({ type: 'date', name: 'D' }))).getField('D') as TemporalField;
    const timeField = buildTemplate(templateOf(field({ type: 'time', name: 'T' }))).getField('T') as TemporalField;

    // Date and time must keep distinct temporal types rather than collapsing to xsd:dateTime.
    expect(dateField.valueConstraints.temporalType.getValue()).toBe('xsd:date');
    expect(timeField.valueConstraints.temporalType.getValue()).toBe('xsd:time');
  });
});

describe('what a type will accept', () => {
  it('lets a plain field be required, multiple, and neither by default', () => {
    expect(allowsStatus('text')).toBe(true);
    expect(allowsMultiple('text')).toBe(true);
    expect(allowsOptions('text')).toBe(false);
  });

  it.each(['image', 'richText', 'youtube', 'sectionBreak', 'pageBreak'])(
    'does not let %s be required or multiple, because it shows rather than collects',
    (staticType) => {
      expect(allowsStatus(staticType)).toBe(false);
      expect(allowsMultiple(staticType)).toBe(false);
    },
  );

  it.each([
    ['multipleChoice', 'single by its type'],
    ['checkboxes', 'multiple by its type'],
    ['multipleChoiceList', 'multiple by its type'],
    ['attributeValue', 'multiple by its type'],
  ])('does not offer cardinality on %s, which is %s', (paletteType) => {
    expect(allowsMultiple(paletteType)).toBe(false);
  });

  it('does not let an attribute-value field be required, because it has no value constraints', () => {
    expect(allowsStatus('attributeValue')).toBe(false);
    // Not static, so the reason is the type's own and not the one static fields have.
    expect(descriptorOf('attributeValue').deployment).not.toBe('static');
  });

  it('has nowhere to write a requirement on an attribute-value field', () => {
    /*
     * CEDAR's meta-schema gives an attribute-value field no `_valueConstraints`
     * property, and both model libraries decline the requirement in JSON and YAML.
     * If the model ever grows a place for it, this fails and `allowsStatus` can be revisited.
     */
    const built = json(templateOf(field({ type: 'attributeValue', name: 'Attribute', status: 'required' })));
    const properties = built['properties'] as Record<string, Record<string, unknown>>;
    const child = (properties['Attribute']['items'] ?? properties['Attribute']) as Record<string, unknown>;

    expect(child['_valueConstraints']).toBeUndefined();
    expect(built['required']).not.toContain('Attribute');
  });

  it.each(['multipleChoice', 'checkboxes', 'singleChoiceList', 'multipleChoiceList'])(
    '%s takes a list of options',
    (paletteType) => {
      expect(allowsOptions(paletteType)).toBe(true);
    },
  );

  it.each([
    ['richText', 'markup'],
    ['image', 'url'],
    ['youtube', 'videoId'],
  ])('%s carries its content as %s', (paletteType, kind) => {
    expect(contentKindOf(paletteType)).toBe(kind);
  });

  it.each(['text', 'sectionBreak', 'pageBreak'])('%s carries no content of its own', (paletteType) => {
    expect(contentKindOf(paletteType)).toBeUndefined();
  });
});

describe('static fields', () => {
  it('carries the markup of a rich text block', () => {
    const built = child(templateOf(field({ type: 'richText', name: 'Note', content: '<p>Read this</p>' })), 'Note');

    // Under `_ui`, beside the input type, which is where the writer puts it.
    expect((built['_ui'] as Record<string, unknown>)['_content']).toBe('<p>Read this</p>');
  });

  it('carries the address of an image', () => {
    const built = child(
      templateOf(field({ type: 'image', name: 'Logo', content: 'https://example.org/l.png' })),
      'Logo',
    );

    expect((built['_ui'] as Record<string, unknown>)['_content']).toBe('https://example.org/l.png');
  });

  it('reads its content back into the designer', () => {
    const state = templateOf(field({ type: 'richText', name: 'Note', content: '<p>Read this</p>' }));

    expect(toDesignerTemplate(buildTemplate(state)).fields[0].content).toBe('<p>Read this</p>');
  });

  it('takes no required value, because its deployment has none to take', () => {
    const built = buildTemplate(templateOf(field({ type: 'pageBreak', name: 'Break', status: 'required' })));

    /*
     * A static field's deployment builder does not extend the dynamic one, so
     * `withRequiredValue` is a method it does not have rather than a setting it
     * ignores. Building any static type threw here until that was branched on.
     *
     * `getChild`, because `getField` narrows on the artifact type and a static
     * field's is `StaticTemplateField`.
     */
    expect(built.getChild('Break')).not.toBeNull();
    expect(fieldDeployment(built, 'Break')?.requiredValue).toBeUndefined();
  });
});

describe('what the designer collects reaches the template', () => {
  it('marks a required field required', () => {
    const built = buildTemplate(templateOf(field({ name: 'F', status: 'required' })));

    expect(fieldDeployment(built, 'F')?.requiredValue).toBe(true);
  });

  it('marks a recommended field recommended', () => {
    const built = buildTemplate(templateOf(field({ name: 'F', status: 'recommended' })));

    expect(fieldDeployment(built, 'F')?.recommendedValue).toBe(true);
    expect(fieldDeployment(built, 'F')?.requiredValue).toBe(false);
  });

  it('marks neither for an optional field', () => {
    const info = fieldDeployment(buildTemplate(templateOf(field({ name: 'F', status: 'optional' }))), 'F');

    expect(info?.requiredValue).toBe(false);
    expect(info?.recommendedValue).toBe(false);
  });

  it('carries the allow-multiple flag', () => {
    const built = buildTemplate(templateOf(field({ name: 'F', allowMultiple: true })));
    const properties = templateToJson(built)['properties'] as Record<string, Record<string, unknown>>;

    expect(properties['F']['type']).toBe('array');
  });

  it('carries a default value', () => {
    const built = child(
      templateOf(field({ name: 'F', defaultValue: { kind: 'literal', value: 'Untitled study' } })),
      'F',
    );
    const constraints = built['_valueConstraints'] as Record<string, unknown>;

    expect(constraints['defaultValue']).toBe('Untitled study');
  });

  it('uses the help text as the field description', () => {
    const built = child(templateOf(field({ name: 'F', helpText: 'The study title' })), 'F');

    expect(built['schema:description']).toBe('The study title');
  });

  it('leaves the description empty rather than inventing one', () => {
    const built = child(templateOf(field({ name: 'F', helpText: '' })), 'F');

    // An undescribed field must not receive placeholder copy like "Help Text".
    expect(built['schema:description']).not.toBe('Help Text');
    expect(built['schema:description'] ?? '').toBe('');
  });

  it('carries the options of a radio field', () => {
    const built = child(templateOf(field({ type: 'multipleChoice', name: 'F', options: ['A', 'B'] })), 'F');
    const constraints = built['_valueConstraints'] as Record<string, Array<Record<string, unknown>>>;

    expect(constraints['literals'].map((literal) => literal['label'])).toEqual(['A', 'B']);
  });
});

describe('controlled-term constraints', () => {
  it('carries an ontology constraint', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'ontology',
                ontologyId: 'DOID',
                ontologyName: 'Human Disease Ontology',
                sourceId: 'DOID',
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    expect(built.valueConstraints.ontologies).toHaveLength(1);
    expect(built.valueConstraints.ontologies[0].acronym).toBe('DOID');
    // A lookup reads the acronym, so a new constraint states no service address and none is derived.
    expect(built.valueConstraints.ontologies[0].uri?.getValue() ?? null).toBeNull();
  });

  it('carries a branch constraint', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'ontology-branch',
                sourceId: 'DOID',
                ontologyName: 'Human Disease Ontology',
                branchRootId: 'http://purl.obolibrary.org/obo/DOID_4',
                branchRootName: 'disease',
                searchDepth: 3,
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    expect(built.valueConstraints.branches).toHaveLength(1);
    expect(built.valueConstraints.branches[0].uri.getValue()).toBe('http://purl.obolibrary.org/obo/DOID_4');
    expect(built.valueConstraints.branches[0].maxDepth).toBe(3);
  });

  it('writes a branch that states no depth as reaching every level', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'ontology-branch',
                sourceId: 'DOID',
                branchRootId: 'http://purl.obolibrary.org/obo/DOID_4',
                branchRootName: 'disease',
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    // 0 is every level, as the terminology server reads an absent depth; 1 would be direct subtypes.
    expect(built.valueConstraints.branches[0].maxDepth).toBe(0);
  });

  it('carries a single-term constraint', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'ontology-term',
                sourceId: 'http://purl.obolibrary.org/obo/DOID_162',
                sourceName: 'cancer',
                ontologyId: 'DOID',
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    expect(built.valueConstraints.classes).toHaveLength(1);
    expect(built.valueConstraints.classes[0].prefLabel).toBe('cancer');
  });

  it('carries a value-set constraint', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'value-set',
                sourceId: 'https://cadsr.nci.nih.gov/metadata/CADSR-VS/Delivery',
                sourceName: 'Delivery Procedures',
                ontologyId: 'CADSR-VS',
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    expect(built.valueConstraints.valueSets).toHaveLength(1);
    expect(built.valueConstraints.valueSets[0].name).toBe('Delivery Procedures');
  });

  it('keeps an empty controlled-term field IRI-valued through JSON and YAML', () => {
    const state = templateOf(field({ type: 'controlledTerms', name: 'F' }));
    const built = child(state, 'F');
    expect(built['properties']).toHaveProperty('@id');
    for (const source of [json(state), templateToYaml(buildTemplate(state))]) {
      expect(toDesignerTemplate(readTemplate(source)).fields[0].type).toBe('controlledTerms');
    }
  });

  it('writes the vocabulary as constraints once an author has chosen one', () => {
    const built = buildTemplate(
      templateOf(
        field({
          type: 'controlledTerms',
          name: 'F',
          controlledTermConstraints: {
            constraints: [
              {
                sourceType: 'ontology',
                sourceId: 'DOID',
                ontologyId: 'DOID',
                ontologyName: 'Human Disease Ontology',
              },
            ],
            actions: [],
          },
        }),
      ),
    ).getField('F') as ControlledTermField;

    expect(built.valueConstraints.ontologies).toHaveLength(1);
  });
});

describe('branch operators and inactive terms', () => {
  const branch = (operator?: BranchOperator): BranchConstraint => ({
    sourceType: 'ontology-branch',
    sourceId: 'DOID',
    source: 'DOID',
    branchRootId: 'http://purl.obolibrary.org/obo/DOID_4',
    branchRootName: 'disease',
    searchDepth: 2,
    ...(operator === undefined ? {} : { operator }),
  });
  const terms = (set: ControlledTermSet) =>
    templateOf(field({ type: 'controlledTerms', name: 'F', controlledTermConstraints: set }));
  const stored = (state: DesignerTemplate) =>
    (json(state)['properties'] as Record<string, Record<string, Record<string, unknown>>>)['F']['_valueConstraints'];
  /** The set as the designer has it again after a save in each format. */
  const reopened = (state: DesignerTemplate) =>
    [templateToJson(buildTemplate(state)), templateToYaml(buildTemplate(state))].map(
      (source) => toDesignerTemplate(readTemplate(source)).fields[0].controlledTermConstraints,
    );

  it.each(['is-a', 'descendant-of', 'descendant-leaf'] as const)(
    'writes and reads back the %s operator',
    (operator) => {
      const state = terms({ constraints: [branch(operator)], actions: [] });

      expect((stored(state)['branches'] as Record<string, unknown>[])[0]['operator']).toBe(operator);
      for (const set of reopened(state)) {
        expect(set?.constraints).toEqual([branch(operator)]);
      }
    },
  );

  it.each([
    [
      'its name and acronym',
      { ontologyName: 'Human Disease Ontology' },
      'Human Disease Ontology (DOID)',
      'Human Disease Ontology',
    ],
    ['its acronym where no name is known', {}, 'DOID', undefined],
    ['its acronym where that is the name', { ontologyName: 'DOID' }, 'DOID', undefined],
    [
      'what the stored branch said',
      { ontologyName: 'Human Disease Ontology', source: 'undefined (DOID)' },
      'undefined (DOID)',
      undefined,
    ],
  ])("writes a new branch's ontology as %s, and reads its name back", (_what, named, source, name) => {
    const added = { ...branch(), source: undefined, ...named };
    const state = terms({ constraints: [added], actions: [] });

    expect((stored(state)['branches'] as Record<string, unknown>[])[0]).toMatchObject({ source, acronym: 'DOID' });
    for (const set of reopened(state)) {
      const [read] = set!.constraints;
      expect(read).toMatchObject({ source, sourceId: 'DOID' });
      expect('ontologyName' in read ? read.ontologyName : undefined).toBe(name);
    }
  });

  it('writes a branch that states no operator without one, and reads it back without one', () => {
    const state = terms({ constraints: [branch()], actions: [] });

    expect((stored(state)['branches'] as Record<string, unknown>[])[0]).not.toHaveProperty('operator');
    for (const set of reopened(state)) {
      expect(set?.constraints).toEqual([branch()]);
      expect(set?.constraints[0]).not.toHaveProperty('operator');
    }
  });

  it('writes and reads back a set that admits inactive terms', () => {
    const state = terms({ constraints: [branch('descendant-of')], actions: [], includeInactive: true });

    expect(stored(state)['includeInactive']).toBe(true);
    for (const set of reopened(state)) {
      expect(set).toEqual({ constraints: [branch('descendant-of')], actions: [], includeInactive: true });
    }
  });

  it.each([undefined, false])('writes nothing for includeInactive %s, and reads it back absent', (includeInactive) => {
    const state = terms({
      constraints: [branch()],
      actions: [],
      ...(includeInactive === undefined ? {} : { includeInactive }),
    });

    expect(stored(state)).not.toHaveProperty('includeInactive');
    for (const set of reopened(state)) {
      expect(set).not.toHaveProperty('includeInactive');
    }
  });

  it('projects both from a published value constraint, and omits them where it states neither', () => {
    const published = (operator: BranchOperator | null, includeInactive: boolean) => {
      const builder = CedarBuilders.valueConstraintBuilder()
        .withAtId('https://repo.metadatacenter.org/value-constraints/70000000-0000-4000-8000-000000000001')
        .withSchemaName('Diseases')
        .withSchemaDescription('A disease branch.')
        .withStatus(BiboStatus.PUBLISHED)
        .withVersion('1.0.0')
        .withDatatype(ValueConstraintDatatype.IRI)
        .addBranch(
          new ControlledTermBranchBuilder()
            .withSource('DOID')
            .withAcronym('DOID')
            .withName('disease')
            .withUri(new Iri('http://purl.obolibrary.org/obo/DOID_4'))
            .withMaxDepth(2)
            .withOperator(operator)
            .build(),
        );
      if (includeInactive) builder.withIncludeInactive(true);
      const definition = builder.build();
      return readValueConstraint(CedarWriters.json().getStrict().getValueConstraintWriter().getAsJsonNode(definition))
        .controlledTermSet;
    };

    const stating = published('descendant-leaf', true);
    expect(stating.includeInactive).toBe(true);
    expect(stating.constraints[0]).toMatchObject({ sourceType: 'ontology-branch', operator: 'descendant-leaf' });

    const silent = published(null, false);
    expect(silent).not.toHaveProperty('includeInactive');
    expect(silent.constraints[0]).not.toHaveProperty('operator');
  });

  it("projects an ontology operand's service address only where the published value constraint states one", () => {
    const published = (uri: string | null) => {
      const ontology = new ControlledTermOntologyBuilder()
        .withAcronym('DOID')
        .withName('Human Disease Ontology')
        .withSourceSystem('bioportal')
        .withIri(new Iri('http://purl.obolibrary.org/obo/doid.owl'));
      if (uri !== null) ontology.withUri(new Iri(uri));
      const definition = CedarBuilders.valueConstraintBuilder()
        .withAtId('https://repo.metadatacenter.org/value-constraints/70000000-0000-4000-8000-000000000002')
        .withSchemaName('Diseases')
        .withSchemaDescription('Every disease.')
        .withStatus(BiboStatus.PUBLISHED)
        .withVersion('1.0.0')
        .withDatatype(ValueConstraintDatatype.IRI)
        .addOntology(ontology.build())
        .build();
      return readValueConstraint(CedarWriters.json().getStrict().getValueConstraintWriter().getAsJsonNode(definition))
        .controlledTermSet.constraints[0];
    };

    const authored = published(null);
    expect(authored).toMatchObject({
      sourceType: 'ontology',
      ontologyId: 'DOID',
      sourceSystem: 'bioportal',
      iri: 'http://purl.obolibrary.org/obo/doid.owl',
    });
    expect(authored).not.toHaveProperty('uri');
    expect(published('https://data.bioontology.org/ontologies/DOID')).toMatchObject({
      uri: 'https://data.bioontology.org/ontologies/DOID',
    });
  });
});

describe('identity', () => {
  it('writes the same template the same way twice', () => {
    const state = templateOf(field({ name: 'A' }), field({ id: 2, type: 'number', name: 'B' }));

    // Repeated serialization of unchanged state must keep identical identifiers and output.
    expect(JSON.stringify(json(state))).toBe(JSON.stringify(json(state)));
  });

  it('keeps a field identifier across rebuilds', () => {
    const one = field({ name: 'A' });
    const state = templateOf(one);

    expect(child(state, 'A')['@id']).toBe(one.atId);
    expect(child(state, 'A')['@id']).toBe(child(state, 'A')['@id']);
  });

  it('mints a distinct identity for each new field', () => {
    const first = newFieldIdentity();
    const second = newFieldIdentity();

    expect(first.atId).not.toBe(second.atId);
    expect(first.propertyIri).not.toBe(second.propertyIri);
  });
});

describe('round trips', () => {
  it('preserves a new field with no help text through YAML without reporting data loss', () => {
    const built = buildTemplate(templateOf(field({ name: 'No help', helpText: '' })));
    expect(templateToJson(readTemplate(templateToYaml(built)))).toEqual(templateToJson(built));
  });

  const state = templateOf(
    field({ id: 1, name: 'Title', status: 'required', helpText: 'The title' }),
    field({ id: 2, type: 'multipleChoice', name: 'Category', options: ['A', 'B'], status: 'recommended' }),
    field({ id: 3, type: 'date', name: 'Published', allowMultiple: true }),
  );

  it('reads back the JSON it wrote', () => {
    const written = templateToJson(buildTemplate(state));
    const reread = templateToJson(readTemplate(written));

    expect(reread).toEqual(written);
  });

  it('round-trips repeated inline dates in YAML without legacy markers and refuses legacy UI-profile dates', () => {
    const inline = buildTemplate(templateOf(field({ type: 'date', name: 'Published', allowMultiple: true })));
    const yaml = templateToYaml(inline);
    expect(yaml).not.toContain('temporalRules');
    expect(templateToJson(readTemplate(yaml))).toEqual(templateToJson(inline));

    const legacy = buildTemplate(
      templateOf(field({ type: 'date', name: 'Published', allowMultiple: true, legacyTemporal: 'ui' })),
    );
    expect(() => templateToYaml(legacy)).toThrow(/Export JSON/);
  });

  it('reads back the YAML it wrote', () => {
    const built = buildTemplate(state);
    const yaml = templateToYaml(built);
    const reread = readTemplate(yaml);

    expect(templateToJson(reread)).toEqual(templateToJson(built));
  });

  /**
   * CEE's format-independence test, for templates rather than instances.
   *
   * The two serializations are different files with different vocabularies. If
   * anything here still understood a template through the shape of its JSON, the
   * YAML side would differ.
   */
  it('reads the same model from either serialization', () => {
    const built = buildTemplate(state);
    const fromJson = readTemplate(templateToJson(built));
    const yaml = templateToYaml(built);
    const fromYaml = readTemplate(yaml);

    expect(templateToJson(fromYaml)).toEqual(templateToJson(fromJson));
  });

  it('returns to the state the designer came from', () => {
    const restored = toDesignerTemplate(buildTemplate(state));

    expect(restored.name).toBe(state.name);
    expect(restored.description).toBe(state.description);
    expect(restored.identifier).toBe(state.identifier);
    expect(restored.version).toBe(state.version);
    expect(restored.fields.map((f) => [f.name, f.type, f.status, f.allowMultiple])).toEqual(
      state.fields.map((f) => [f.name, f.type, f.status, f.allowMultiple]),
    );
    expect(restored.fields.map((f) => f.options)).toEqual(state.fields.map((f) => f.options));
  });

  it('survives a full pass through JSON back into the designer', () => {
    const restored = toDesignerTemplate(readTemplate(templateToJson(buildTemplate(state))));

    expect(templateToJson(buildTemplate(restored))).toEqual(templateToJson(buildTemplate(state)));
  });
});

describe('reading a template the designer did not write', () => {
  it('reads a template whose fields carry no identity of ours', () => {
    const source = templateToJson(buildTemplate(templateOf(field({ name: 'Given' }))));
    const parsed: Template = readTemplate(source);

    expect(toDesignerTemplate(parsed).fields.map((f) => f.name)).toEqual(['Given']);
  });

  it('reports a source it cannot read rather than returning an empty template', () => {
    expect(() => readTemplate('not a template')).toThrow();
  });
});

describe('typed field defaults', () => {
  const cases: Array<[string, Field['defaultValue']]> = [
    ['text', { kind: 'literal', value: 'Title' }],
    ['paragraph', { kind: 'literal', value: 'Long text\nwith another line' }],
    ['email', { kind: 'literal', value: 'a@example.org' }],
    ['phone', { kind: 'literal', value: '+1 555 123 4567' }],
    ['number', { kind: 'number', value: 0 }],
    ['date', { kind: 'temporal', value: '2026-09-09' }],
    ['time', { kind: 'temporal', value: '14:30' }],
    ['link', { kind: 'iri', iri: 'https://example.org/', label: null }],
    ...['orcid', 'ror', 'pfas', 'rrid', 'pubmed', 'nihGrantId', 'doi'].map(
      (type) =>
        [type, { kind: 'iri', iri: 'https://example.org/record', label: null }] as [string, Field['defaultValue']],
    ),
    ['multipleChoice', { kind: 'literal', value: 'A' }],
    ['singleChoiceList', { kind: 'literal', value: 'B' }],
    ['checkboxes', { kind: 'literals', values: ['A', 'B'] }],
    ['multipleChoiceList', { kind: 'literals', values: ['A', 'B'] }],
    ['controlledTerms', { kind: 'iri', iri: 'http://purl.obolibrary.org/obo/DOID_162', label: 'cancer' }],
  ];
  it.each(cases)('round-trips %s defaults through JSON and YAML', (type, defaultValue) => {
    const f = field({
      type,
      options: ['A', 'B'],
      defaultValue,
      controlledTermConstraints:
        type === 'controlledTerms'
          ? {
              constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease Ontology' }],
              actions: [],
            }
          : undefined,
    });
    const model = buildTemplate(templateOf(f));
    for (const source of [templateToJson(model), templateToYaml(model)]) {
      expect(toDesignerTemplate(readTemplate(source)).fields[0].defaultValue).toEqual(defaultValue);
    }
  });

  it.each([
    ['xsd:date', 'year', '2026'],
    ['xsd:date', 'month', '2026-09'],
    ['xsd:date', 'day', '2026-09-09'],
    ['xsd:time', 'hour', '14'],
    ['xsd:time', 'minute', '14:30'],
    ['xsd:time', 'second', '14:30:10Z'],
    ['xsd:time', 'decimalSecond', '14:30:10.25+05:30'],
    ['xsd:dateTime', 'minute', '2026-09-09T14:30'],
    ['xsd:dateTime', 'second', '2026-09-09T14:30:10Z'],
    ['xsd:dateTime', 'decimalSecond', '2026-09-09T14:30:10.25-07:00'],
  ] as const)('preserves %s / %s settings and default on reopen', (type, granularity, value) => {
    const f = field({
      type: type === 'xsd:time' ? 'time' : 'date',
      temporal: {
        type,
        granularity,
        timezoneEnabled: type !== 'xsd:date',
        inputTimeFormat: type === 'xsd:date' ? null : '12h',
      },
      defaultValue: { kind: 'temporal', value },
    });
    const model = buildTemplate(templateOf(f));
    for (const source of [templateToJson(model), templateToYaml(model)]) {
      const opened = toDesignerTemplate(readTemplate(source));
      expect(opened.fields[0].temporal).toEqual(f.temporal);
      expect(opened.fields[0].defaultValue).toEqual(f.defaultValue);
      expect(templateToJson(buildTemplate(opened))).toEqual(templateToJson(model));
    }
  });
});

// An attribute-value field takes no minimum above 0, because its attributes need names.
for (const [type, minItems] of [
  ['text', 2],
  ['checkboxes', 2],
  ['multipleChoiceList', 2],
  ['attributeValue', 0],
] as const) {
  it(`preserves ${type} occurrence limits in JSON and YAML`, () => {
    const original = buildTemplate(
      templateOf(field({ type, allowMultiple: true, minItems, maxItems: 5, options: ['A', 'B'] })),
    );
    for (const source of [templateToJson(original), templateToYaml(original)]) {
      const state = toDesignerTemplate(readTemplate(source));
      expect(state.fields[0].minItems).toBe(minItems);
      expect(state.fields[0].maxItems).toBe(5);
      const rebuilt = buildTemplate(state);
      expect(fieldDeployment(rebuilt, 'Title')?.minItems).toBe(minItems);
      expect(fieldDeployment(rebuilt, 'Title')?.maxItems).toBe(5);
    }
  });
}
it('refuses inverted occurrence limits before writing', () => {
  expect(() => buildTemplate(templateOf(field({ allowMultiple: true, minItems: 5, maxItems: 2 })))).toThrow(
    /Minimum and maximum/,
  );
});
it('refuses an attribute-value minimum above zero before writing', () => {
  expect(() => buildTemplate(templateOf(field({ type: 'attributeValue', minItems: 1 })))).toThrow(
    /attribute-value field's minimum must be 0/,
  );
});

it('retains field deployment display settings in both formats', () => {
  const original = buildTemplate(
    templateOf(
      field({ displayLabel: 'Display', displayDescription: 'Help', hidden: true, continuePreviousLine: true }),
    ),
  );
  for (const source of [templateToJson(original), templateToYaml(original)]) {
    const state = toDesignerTemplate(readTemplate(source));
    expect(state.fields[0]).toMatchObject({
      displayLabel: 'Display',
      displayDescription: 'Help',
      hidden: true,
      continuePreviousLine: true,
    });
    expect(templateToJson(buildTemplate(state))).toEqual(templateToJson(original));
  }
});

it('preserves hidden images through JSON and YAML', () => {
  const original = buildTemplate(
    templateOf(field({ type: 'image', hidden: true, content: 'https://example.org/a.png' })),
  );
  for (const source of [templateToJson(original), templateToYaml(original)]) {
    expect(toDesignerTemplate(readTemplate(source)).fields[0].hidden).toBe(true);
  }
});

it('rejects text constraint changes that invalidate a saved default', () => {
  expect(() =>
    buildTemplate(
      templateOf(
        field({
          defaultValue: { kind: 'literal', value: 'ABC' },
          textConstraints: { minLength: 1, maxLength: 2, regex: null },
        }),
      ),
    ),
  ).toThrow(/Default value/);
  // Pattern validation is asynchronous; serialization must retain the authored pattern.
  expect(() =>
    buildTemplate(templateOf(field({ textConstraints: { minLength: 1, maxLength: 2, regex: '[' } }))),
  ).not.toThrow();
});

it('preserves authored numeric constraints and refuses a conflicting default', () => {
  const numeric = { type: 'xsd:int', min: 1, max: 12, decimalPlaces: 0, unit: 'mg' };
  const original = buildTemplate(
    templateOf(field({ type: 'number', numeric, defaultValue: { kind: 'number', value: 3 } })),
  );
  for (const source of [templateToJson(original), templateToYaml(original)]) {
    expect(toDesignerTemplate(readTemplate(source)).fields[0].numeric).toEqual(numeric);
  }
  expect(() =>
    buildTemplate(templateOf(field({ type: 'number', numeric, defaultValue: { kind: 'number', value: 2.5 } }))),
  ).toThrow();
  expect(() => buildTemplate(templateOf(field({ type: 'number', numeric: { ...numeric, min: 20 } })))).toThrow(
    /Minimum must not be greater than maximum/,
  );
});

it('rejects incompatible temporal precision even without a default', () => {
  expect(() =>
    buildTemplate(
      templateOf(
        field({
          type: 'time',
          temporal: { type: 'xsd:time', granularity: 'year', timezoneEnabled: false, inputTimeFormat: '24h' },
        }),
      ),
    ),
  ).toThrow(/incompatible/);
});

for (const type of ['image', 'youtube']) {
  it(`preserves ${type} dimensions through JSON and YAML`, () => {
    const original = buildTemplate(templateOf(field({ type, width: 640, height: 360 })));
    for (const source of [templateToJson(original), templateToYaml(original)]) {
      expect(toDesignerTemplate(readTemplate(source)).fields[0]).toMatchObject({ width: 640, height: 360 });
    }
    expect(() => buildTemplate(templateOf(field({ type, width: -1 })))).toThrow(/dimensions/);
  });
}

for (const type of ['multipleChoice', 'singleChoiceList', 'checkboxes', 'multipleChoiceList']) {
  it(`preserves an out-of-options ${type} default without adding an option`, () => {
    const original = buildTemplate(
      templateOf(
        field({
          type,
          options: ['Red', 'Green', 'Blue'],
          defaultValue:
            type === 'checkboxes' || type === 'multipleChoiceList'
              ? { kind: 'literals', values: ['Yellow'] }
              : { kind: 'literal', value: 'Yellow' },
          importedChoiceDefault: 'Yellow',
        }),
      ),
    );
    for (const source of [templateToJson(original), templateToYaml(original)]) {
      const state = toDesignerTemplate(readTemplate(source));
      expect(state.fields[0].options).toEqual(['Red', 'Green', 'Blue']);
      expect(state.fields[0].importedChoiceDefault).toBe('Yellow');
      expect(templateToJson(buildTemplate(state))).toEqual(templateToJson(original));
    }
  });
}

it('preserves authored labels language identifiers and typed annotations', () => {
  const metadata = {
    preferredLabel: 'Colour',
    alternateLabels: ['Color', 'Hue'],
    schemaIdentifier: 'colour-field',
    language: 'en',
    propertyIri: 'https://example.org/colour',
    annotations: [
      { name: 'https://example.org/note', kind: 'literal' as const, value: 'Reviewed' },
      { name: 'https://example.org/properties/source', kind: 'iri' as const, value: 'https://example.org/source' },
    ],
  };
  const original = buildTemplate(templateOf(field(metadata)));
  for (const source of [templateToJson(original), templateToYaml(original)]) {
    const state = toDesignerTemplate(readTemplate(source));
    expect(state.fields[0]).toMatchObject(metadata);
    expect(templateToJson(buildTemplate(state))).toEqual(templateToJson(original));
  }
  expect(() =>
    buildTemplate(templateOf(field({ annotations: [metadata.annotations[0], metadata.annotations[0]] }))),
  ).toThrow(/unique/);
  expect(() =>
    buildTemplate(templateOf(field({ annotations: [{ ...metadata.annotations[0], name: 'note' }] }))),
  ).toThrow('Annotation property IRI must be an absolute IRI, such as https://example.org/property.');
});

it('retains published field status version and provenance through JSON and YAML', () => {
  const source = JSON.parse(JSON.stringify(templateToJson(buildTemplate(templateOf(field())))));
  const child = source.properties[Object.keys(source.properties).find((key) => source.properties[key]['schema:name'])!];
  child['bibo:status'] = 'bibo:published';
  child['pav:version'] = '1.2.0';
  child['pav:createdOn'] = '2026-01-01T00:00:00Z';
  child['pav:createdBy'] = 'https://example.org/users/author';
  const original = readTemplate(source);
  for (const serialized of [templateToJson(original), templateToYaml(original)]) {
    const state = toDesignerTemplate(readTemplate(serialized));
    expect(state.fields[0].publishedDefinition).toBeTruthy();
    expect(templateToJson(buildTemplate(state))).toEqual(templateToJson(original));
  }
});

it('writes a field without its description for a summary, published or not', () => {
  const authored = field({ helpText: 'Explain this field' });
  const source = JSON.parse(JSON.stringify(templateToJson(buildTemplate(templateOf(authored)))));
  const child = source.properties[Object.keys(source.properties).find((key) => source.properties[key]['schema:name'])!];
  child['bibo:status'] = 'bibo:published';
  const published = toDesignerTemplate(readTemplate(source)).fields[0];
  expect(published.publishedDefinition).toBeTruthy();
  for (const subject of [authored, published]) {
    expect(readField(JSON.stringify(undescribedFieldToJson(subject))).helpText).toBe('');
    // Clearing the summary's copy leaves the field itself described.
    expect(readField(JSON.stringify(fieldToJson(subject))).helpText).toBe('Explain this field');
  }
});

describe('complete controlled-term constraints', () => {
  it('preserves every mixed entry, identity, parameter, pin and action through JSON and YAML', () => {
    const initial = templateToJson(
      buildTemplate(
        templateOf(
          field({
            type: 'controlledTerms',
            name: 'Terms',
            defaultValue: { kind: 'iri', iri: 'urn:term', label: 'Term' },
          }),
        ),
      ),
    ) as unknown as { properties: { Terms: { _valueConstraints: unknown } } };
    const pin = { id: 'sha256:original', effectiveDate: '2026-01-01', declaredVersion: 'v1' };
    const common = {
      iri: 'https://canonical.example/source',
      sourceSystem: 'agroportal',
      version: pin,
      links: { landingPage: 'https://example.org/source', icon: 'https://example.org/icon.svg' },
    };
    const constraints = {
      requiredValue: false,
      ontologies: [0, 1].map((i) => ({
        ...common,
        uri: `https://data.bioontology.org/ontologies/O${i}`,
        acronym: `O${i}`,
        name: `Ontology ${i}`,
        numTerms: i,
      })),
      branches: [0, 1].map((i) => ({
        ...common,
        source: `Source label ${i}`,
        acronym: `B${i}`,
        uri: `urn:branch:${i}`,
        name: `Branch ${i}`,
        maxDepth: i,
      })),
      classes: [0, 1].map((i) => ({
        ...common,
        source: `C${i}`,
        uri: `urn:term:${i}`,
        label: `Label ${i}`,
        prefLabel: `Preferred ${i}`,
        type: i ? 'Value' : 'OntologyClass',
      })),
      valueSets: [0, 1].map((i) => ({
        ...common,
        uri: `urn:set:${i}`,
        vsCollection: `VS${i}`,
        name: `Set ${i}`,
        numTerms: i + 5,
      })),
      actions: [
        { action: 'delete', termUri: 'urn:term:0', sourceUri: 'urn:branch:0', source: 'B0', type: 'OntologyClass' },
        { action: 'move', termUri: 'urn:term:1', sourceUri: 'urn:set:1', source: 'VS1', type: 'Value', to: 0 },
      ],
    };
    initial.properties.Terms._valueConstraints = constraints;
    const customUriSource = JSON.parse(JSON.stringify(initial));
    customUriSource.properties.Terms._valueConstraints.ontologies[0].uri = 'https://custom.example/ontology/0';
    const customUriModel = readTemplate(JSON.stringify(customUriSource));
    expect(templateToJson(customUriModel)).toEqual(customUriSource);
    // YAML keeps an ontology address outside BioPortal as its sourceUri, so the template survives it.
    expect(templateToJson(readTemplate(templateToYaml(customUriModel)))).toEqual(customUriSource);
    const imported = readTemplate(JSON.stringify(initial));
    for (const source of [templateToJson(imported), templateToYaml(imported)]) {
      const opened = toDesignerTemplate(readTemplate(source));
      expect(opened.fields[0].controlledTermConstraints?.constraints).toHaveLength(8);
      const saved = templateToJson(buildTemplate(opened)) as unknown as typeof initial;
      expect(saved.properties.Terms._valueConstraints).toEqual(constraints);
      const again = toDesignerTemplate(readTemplate(templateToYaml(buildTemplate(opened))));
      expect(
        (templateToJson(buildTemplate(again)) as unknown as typeof initial).properties.Terms._valueConstraints,
      ).toEqual(constraints);
    }
  });
  it('retains unrelated actions after removing the last vocabulary entry', () => {
    const actions = [
      {
        action: 'delete',
        termUri: 'urn:term',
        sourceUri: 'urn:source',
        source: 'DOID',
        type: 'OntologyClass' as const,
      },
    ];
    const model = buildTemplate(
      templateOf(field({ type: 'controlledTerms', controlledTermConstraints: { constraints: [], actions } })),
    );
    for (const source of [templateToJson(model), templateToYaml(model)]) {
      const opened = toDesignerTemplate(readTemplate(source));
      expect(opened.fields[0].type).toBe('controlledTerms');
      expect(opened.fields[0].controlledTermConstraints).toEqual({ constraints: [], actions });
    }
  });
});

describe('complete field specification transfer', () => {
  for (const type of Object.keys(FIELD_TYPES)) {
    it(`preserves ${type} draft identity, metadata and deployment through JSON`, () => {
      const original = json(
        templateOf(
          field({
            type,
            name: 'Original',
            deploymentName: 'property-key',
            helpText: 'Help',
            preferredLabel: 'Preferred',
            alternateLabels: ['Alternative'],
            schemaIdentifier: 'Identifier',
            language: 'fr',
            annotations: [{ name: 'https://example.org/note', kind: 'literal', value: 'Keep me' }],
            hidden: true,
            displayLabel: 'Display',
            displayDescription: 'Display help',
            valueRecommendationEnabled: true,
          }),
        ),
      );
      const property = (original['properties'] as Record<string, Record<string, unknown>>)['property-key'];
      const definition = (property['items'] ?? property) as Record<string, unknown>;
      Object.assign(definition, {
        title: 'Custom schema title',
        description: 'Custom schema description',
        'pav:version': '2.3.4',
        'bibo:status': 'bibo:draft',
        'pav:createdOn': '2026-01-01T00:00:00Z',
        'pav:lastUpdatedOn': '2026-02-01T00:00:00Z',
        'pav:createdBy': 'https://example.org/users/one',
        'oslc:modifiedBy': 'https://example.org/users/two',
        'pav:derivedFrom': 'https://example.org/fields/source',
        'pav:previousVersion': 'https://example.org/fields/previous',
      });
      const imported = toDesignerTemplate(readTemplate(JSON.stringify(original)));
      const expected = structuredClone(original);
      const expectedProperty = (expected['properties'] as Record<string, Record<string, unknown>>)['property-key'];
      const expectedDefinition = (expectedProperty['items'] ?? expectedProperty) as Record<string, unknown>;
      // The schema name determines the title, not the deployment key or display label.
      expectedDefinition['title'] = 'Original field schema';
      expect(json(imported)).toEqual(expected);
      expect(imported.fields[0].artifact?.version).toBe('2.3.4');
      expect(() => templateToYaml(buildTemplate(imported))).toThrow(/Export JSON/);
    });
    it(`imports the complete standalone ${type} definition`, () => {
      const original = fieldToJson(field({ type, name: 'Standalone', preferredLabel: 'Preferred' }));
      expect(fieldToJson(readField(JSON.stringify(original)))).toEqual(original);
      if (type === 'attributeValue') {
        // Historical standalone documents omitted the array envelope.
        expect(fieldToJson(readField(JSON.stringify(original['items'])))).toEqual(original);
      }
    });
  }
});

const numericField = (numeric: Partial<NonNullable<Field['numeric']>>, value?: number | string) =>
  templateOf(
    field({
      type: 'number',
      numeric: { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null, ...numeric },
      ...(value === undefined ? {} : { defaultValue: { kind: 'number' as const, value } }),
    }),
  );

for (const [type, min, max] of [
  ['xsd:byte', -128, 127],
  ['xsd:short', -32768, 32767],
  ['xsd:int', -2147483648, 2147483647],
  ['xsd:long', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
] as const) {
  it(`validates both bounds, defaults and precision for ${type}`, () => {
    expect(() => buildTemplate(numericField({ type, min, max, decimalPlaces: 0 }, max))).not.toThrow();
    for (const changes of [{ min: min - 1 }, { max: max + 1 }, { min: 1.5 }, { max: 1.5 }, { decimalPlaces: 2 }])
      expect(() => buildTemplate(numericField({ type, ...changes }))).toThrow();
    expect(() => buildTemplate(numericField({ type }, max + 1))).toThrow(`Value must be between ${min} and ${max}.`);
  });
}

it('rejects invalid datatypes, nonfinite bounds, ordering and decimal-place settings', () => {
  for (const changes of [
    { type: 'xsd:unknown' },
    { min: NaN },
    { max: Infinity },
    { min: -Infinity },
    { min: 3, max: 2 },
    { decimalPlaces: -1 },
    { decimalPlaces: 0.5 },
    { decimalPlaces: Infinity },
  ])
    expect(() => buildTemplate(numericField(changes))).toThrow();
  expect(() => buildTemplate(numericField({ min: 2, max: 2 }, 2))).not.toThrow();
});

it('checks float range including overflow and underflow, while double allows smaller magnitudes', () => {
  for (const value of [3.5e38, -3.5e38, 1e-46, -1e-46]) {
    const message =
      Math.abs(value) > 1
        ? 'Value must be between -3.4028234663852886e38 and 3.4028234663852886e38.'
        : 'Value is too close to zero. Use 0 or a number at least 1.401298464324817e-45 away from zero.';
    expect(() => buildTemplate(numericField({ type: 'xsd:float', min: value }))).toThrow(message);
    expect(() => buildTemplate(numericField({ type: 'xsd:float', max: value }))).toThrow(message);
  }
  for (const value of [0, 1.401298464324817e-45, 3.4028234663852886e38])
    expect(() => buildTemplate(numericField({ type: 'xsd:float', min: value, max: value }))).not.toThrow();
  expect(() =>
    buildTemplate(numericField({ type: 'xsd:double', min: Number.MIN_VALUE, max: Number.MAX_VALUE })),
  ).not.toThrow();
});

it('checks decimal precision for bounds and defaults without rounding exponent notation', () => {
  for (const changes of [{ min: 1.234 }, { max: 1.234 }])
    expect(() => buildTemplate(numericField({ decimalPlaces: 2, ...changes }))).toThrow(/decimal places/);
  expect(() => buildTemplate(numericField({ decimalPlaces: 6, min: 1e-7 }))).toThrow(/decimal places/);
  expect(() => buildTemplate(numericField({ decimalPlaces: 7, min: 1e-7, max: 1e21 }, 1e-7))).not.toThrow();
  expect(() => buildTemplate(numericField({ decimalPlaces: 2 }, 0.123))).toThrow(/decimal places/);
  expect(() => buildTemplate(numericField({ min: 1, max: 3 }, 4))).toThrow(/default.*outside/);
});

/**
 * The refusals the detailed numeric checks leave to the shared policy.
 *
 * A double has no integer range and no float limits for the detailed checks to apply, so a bound or
 * a default beyond its range reaches the model's own verdict, and the writer refuses with that
 * verdict's general message. A default of the wrong kind for its field is refused before any of it.
 */
it('refuses a double bound or default beyond the double range, and a default of the wrong kind', () => {
  for (const bound of [{ min: '1e400' }, { max: '-1e400' }])
    expect(() => buildTemplate(numericField({ type: 'xsd:double', ...bound }))).toThrow(
      'Title: The numeric settings are inconsistent.',
    );
  for (const value of ['1e400', '-1e400', '1e-400'])
    expect(() => buildTemplate(numericField({ type: 'xsd:double' }, value))).toThrow(
      'Title: Enter a valid default value.',
    );
  expect(() => buildTemplate(numericField({ type: 'xsd:double', min: '1e300' }, '1e308'))).not.toThrow();
  expect(() =>
    buildTemplate(
      templateOf(
        field({
          type: 'number',
          numeric: { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null },
          defaultValue: { kind: 'literal', value: '5' },
        }),
      ),
    ),
  ).toThrow('Title: A number field cannot hold a literal default.');
});

describe('paragraph length constraints', () => {
  it.each([
    [null, null],
    [0, 0],
    [2, null],
    [null, 40],
    [2, 40],
  ])('preserves minimum %s and maximum %s through JSON and YAML', (minLength, maxLength) => {
    const textConstraints = { minLength, maxLength, regex: null };
    const original = buildTemplate(
      templateOf(field({ type: 'paragraph', textConstraints, allowMultiple: true, minItems: 1, maxItems: 3 })),
    );
    for (const source of [templateToJson(original), templateToYaml(original)]) {
      const state = toDesignerTemplate(readTemplate(source));
      expect(state.fields[0]).toMatchObject({ textConstraints, allowMultiple: true, minItems: 1, maxItems: 3 });
      expect(templateToJson(buildTemplate(state))).toEqual(templateToJson(original));
    }
  });
  it.each([
    [-1, 5],
    [1.5, 5],
    [6, 5],
    [0, -1],
    [0, 2.5],
  ])('rejects invalid paragraph bounds %s to %s', (minLength, maxLength) => {
    expect(() =>
      buildTemplate(templateOf(field({ type: 'paragraph', textConstraints: { minLength, maxLength, regex: null } }))),
    ).toThrow(/Text lengths/);
  });
  it.each(['A', 'ABCDE'])('rejects the out-of-bounds default %s', (value) => {
    expect(() =>
      buildTemplate(
        templateOf(
          field({
            type: 'paragraph',
            textConstraints: { minLength: 2, maxLength: 4, regex: null },
            defaultValue: { kind: 'literal', value },
          }),
        ),
      ),
    ).toThrow(/Default value/);
  });
  it('preserves multiline defaults and does not apply text-only regex', () => {
    const state = templateOf(
      field({
        type: 'paragraph',
        textConstraints: { minLength: 2, maxLength: 4, regex: '[' },
        defaultValue: { kind: 'literal', value: 'A\nB' },
      }),
    );
    for (const source of [templateToJson(buildTemplate(state)), templateToYaml(buildTemplate(state))]) {
      expect(toDesignerTemplate(readTemplate(source)).fields[0]).toMatchObject({
        textConstraints: { minLength: 2, maxLength: 4, regex: null },
        defaultValue: { kind: 'literal', value: 'A\nB' },
      });
    }
  });
});

it.each(['type', 'properties', 'required', 'name', 'true', 'null', 'yes'])(
  'preserves child key %s through JSON and YAML schemas',
  (key) => {
    const model = buildTemplate(templateOf(field({ deploymentName: key })));
    for (const source of [templateToJson(model), templateToYaml(model)]) {
      const rendered = templateToJson(readTemplate(source));
      expect(rendered['properties']).toHaveProperty(key);
    }
  },
);

it('loads the legacy empty-description marker as an empty editable description', () => {
  const source = templateOf(field({ helpText: 'VALIDATION.noDescriptionField' }));
  source.description = 'VALIDATION.noDescriptionField';
  const loaded = toDesignerTemplate(readTemplate(json(source)));
  expect(loaded.description).toBe('');
  expect(loaded.fields[0].helpText).toBe('');
  expect(json(loaded)['schema:description'] ?? '').toBe('');
});

it('preserves genuine description text when loading older artifacts', () => {
  const source = templateOf(field({ helpText: 'A helpful description' }));
  source.description = 'Explanation mentioning VALIDATION.noDescriptionField';
  const loaded = toDesignerTemplate(readTemplate(json(source)));
  expect(loaded.description).toBe(source.description);
  expect(loaded.fields[0].helpText).toBe('A helpful description');
});

/**
 * A field's name is a label, and need not be a key the model accepts. The designer files a field
 * named "@id", or an attribute-value field named "name", under a key derived from the name, so a
 * standalone field with such a name is one the designer writes. Reading it back must not refuse it.
 */
describe('a standalone field whose name is not a usable key', () => {
  const names = (type: string) => [
    '@id',
    'schema:name',
    '__proto__',
    ...(type === 'attributeValue' ? ['name', 'annotations'] : []),
  ];
  const cases = ['text', 'attributeValue'].flatMap((type) => names(type).map((name) => [type, name] as const));

  it.each(cases)('a %s field named %j reads back from JSON', (type, name) => {
    const original = field({ type, name, allowMultiple: type === 'attributeValue' });
    expect(readField(JSON.stringify(fieldToJson(original))).name).toBe(name);
  });

  it.each(cases)('a %s field named %j reads back from YAML', (type, name) => {
    const original = field({ type, name, deploymentName: 'value', allowMultiple: type === 'attributeValue' });
    const built = buildTemplate(templateOf(original)).getField('value')!;
    const yaml = CedarWriters.yaml().getStrict().getFieldWriterForField(built).getAsYamlString(built, false);
    expect(readField(yaml).name).toBe(name);
  });
});

it('preserves exact numeric defaults and bounds through designer JSON and YAML imports', () => {
  for (const [type, min, max, value] of [
    ['xsd:decimal', '1.00000000000000001', '1.00000000000000003', '1.00000000000000002'],
    ['xsd:long', '-9223372036854775808', '9223372036854775807', '9223372036854775807'],
  ]) {
    const original = buildTemplate(numericField({ type, min, max }, value));
    const json = JsonSourcePolicy.stringify(templateToJson(original));
    for (const source of [json, templateToYaml(original)]) {
      const read = toDesignerTemplate(readTemplate(source));
      expect(read.fields[0].numeric?.min).toBe(min);
      expect(read.fields[0].numeric?.max).toBe(max);
      expect(read.fields[0].defaultValue).toEqual({ kind: 'number', value });
      expect(JsonSourcePolicy.stringify(templateToJson(buildTemplate(read)))).toBe(json);
    }
  }
});

// The model's builders refuse a name made only of whitespace. The designer reports a blank name as
// missing, and builds the field with the empty name meanwhile.
it('builds a field whose name is only whitespace with the empty name', () => {
  for (const name of [' ', ' \t\n ']) {
    expect(fieldToJson(field({ name }))['schema:name']).toBe('');
  }
});

it('preserves element header/footer and /template-elements/ prefix for @id-less elements', () => {
  const baseElement = buildContainer({
    ...newContainer('element'),
    name: 'Group',
    identifier: '',
    children: [],
  });
  const elementJson = templateToJson(baseElement) as Record<string, unknown>;
  expect(elementJson['@id']).toContain('/template-elements/');

  const withHeaderFooter = {
    ...elementJson,
    _ui: { ...(elementJson['_ui'] as Record<string, unknown>), header: 'Element header', footer: 'Element footer' },
  };
  const parsed = readContainer(withHeaderFooter);
  expect(parsed.metadata?.header).toBe('Element header');
  expect(parsed.metadata?.footer).toBe('Element footer');
  const written = templateToJson(buildContainer(parsed)) as Record<string, unknown>;
  expect((written['_ui'] as Record<string, unknown>)['header']).toBe('Element header');
  expect((written['_ui'] as Record<string, unknown>)['footer']).toBe('Element footer');
});

it('does not corrupt blank template names when read through readContainer', () => {
  const raw = templateToJson(buildTemplate(templateOf(field({ name: 'F1' })))) as Record<string, unknown>;
  raw['schema:name'] = '';
  const draft = readContainer(raw);
  expect(draft.name).toBe('');
});
