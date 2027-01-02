import { ModelCopies } from 'cedar-model-typescript-library';
import {
  ExactDecimal,
  NumericPolicy,
  JsonSourcePolicy,
  AbstractDynamicChildDeploymentInfo,
  AbstractFieldChildDeploymentInfo,
  AnnotationAtId,
  AnnotationAtValue,
  BiboStatus,
  CedarArtifactType,
  CedarBuilders,
  CedarFieldType,
  JsonTemplateElementReader,
  JsonTemplateFieldReader,
  JsonTemplateReader,
  YamlTemplateElementReader,
  YamlTemplateFieldReader,
  YamlTemplateReader,
  SchemaJsonWriters,
  ChildDeploymentInfo,
  ControlledTermDefaultValue,
  ControlledTermField,
  ExtDoiField,
  ExtNihGrantIdField,
  ExtOrcidField,
  ExtPfasField,
  ExtPubmedField,
  ExtRorField,
  ExtRridField,
  Iri,
  JsonNode,
  JsonPath,
  LinkField,
  NumericField,
  StaticImageField,
  StaticYoutubeField,
  Template,
  TemplateElement,
  TemplateField,
  DurationField,
  TemporalField,
  TemporalType,
  TextArea,
  TextField,
  YamlSourcePolicy,
  PrefixedNames,
} from 'cedar-model-typescript-library';
import { LocalizedError, message } from '../../../i18n/messages';
import { FIELD_DESCRIPTORS, allowsOptions, descriptorOf } from './capabilities';
import { Field, FieldDefaultValue } from '../../models/types';
import type { DesignerTemplate } from './types';
import { artifactMetadataOf } from './metadata';
import { controlledTermConstraintsOf } from './terminology';
import { childKeys } from '../child-key-policy';
import { templateToJson } from './container-writer';
import { ContainerDraft, containerFromFlat, fieldNode, newNodeId } from '../container-draft';
import { validAbsoluteIri } from './iri-syntax';
import {
  holdYamlRules,
  refusedLanguage,
  restoreYamlRules,
  takeRefusedLanguage,
  takeRefusedRules,
  withHeldLanguage,
  withHeldRules,
} from './refused-rules';

/**
 * Whether a YAML document is the compact form, which is the form to refuse.
 *
 * Compact YAML omits everything that has a default — `status`, `version` and
 * `modelVersion` among them — so it is an incomplete serialisation and a write-only
 * one. Reading it does not recover a template; it invents the parts that were left
 * out, and a template whose model version was guessed is worse than a file that would
 * not open.
 *
 * The absence of `modelVersion` is the marker, which is what the model library keys
 * on too. Its own message says a compact reader "has to be asked for", and that is
 * exactly the invitation to decline: the library can be asked, and CED should not ask.
 */
function isCompactYaml(document: string): boolean {
  return !/^modelVersion\s*:/m.test(document);
}

/**
 * A template from JSON or YAML, in either case as the same model.
 *
 * Throws on a source that is not a template. Compact YAML is refused rather than read,
 * in words meant for whoever opened the file rather than for whoever wrote the reader.
 */
export function readTemplate(source: string | object): Template {
  const trimmed = typeof source === 'string' ? source : null;
  if (trimmed === null || trimmed.trimStart().startsWith('{')) {
    const json = (trimmed === null ? source : JsonSourcePolicy.parse(trimmed)) as JsonNode;
    let template = JsonTemplateReader.getStrict().readFromObject(
      withoutCheckedDefaults(withStandInNames(json)),
    ).template;
    template = restoreDeclaredDefaults(template, json);
    template = restoreStatedNames(template, json);
    return PrefixedNames.restore(template);
  }

  if (isCompactYaml(trimmed)) {
    throw new LocalizedError(message('errors.yaml.compactTemplate'));
  }

  const document = YamlSourcePolicy.parse(trimmed);
  const held = holdYamlRules(document);
  PrefixedNames.replace(document);
  const template = PrefixedNames.restore(
    restoreYamlRules(YamlTemplateReader.getStrict().readFromObject(document).template, held),
  );
  if (template.getChildrenInfo().children.length === 0 && !template.schema_name) {
    throw new LocalizedError(message('errors.open.notTemplate'));
  }
  return template;
}

function paletteTypeOf(field: TemplateField): string {
  /*
   * Temporal first, because two palette types share one CEDAR type and only the
   * value constraints tell them apart. Reading the table would give whichever of
   * the two it lists, which is how a time field came back as a date.
   */
  if (field.cedarFieldType === CedarFieldType.TEMPORAL) {
    return (field as TemporalField).valueConstraints.temporalType === TemporalType.TIME ? 'time' : 'date';
  }
  const match = Object.entries(FIELD_DESCRIPTORS).find(
    ([, descriptor]) => descriptor.cedarType === field.cedarFieldType,
  );
  return match ? match[0] : 'text';
}

/** The static content a field carries, for reading one back into the designer's state. */
function contentOf(field: TemplateField): string | undefined {
  const staticField = field as unknown as { content?: unknown; videoId?: unknown; value?: unknown };
  const value = staticField.videoId ?? staticField.content ?? staticField.value;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionsOf(field: TemplateField): string[] {
  const literals = (field as unknown as { valueConstraints?: { literals?: Array<{ label: string }> } }).valueConstraints
    ?.literals;
  return literals ? literals.map((literal) => literal.label) : [];
}

function durationSettings(field: DurationField) {
  const { minValue, maxValue, coarsestGranularity, finestGranularity } = field.valueConstraints;
  return { minValue, maxValue, coarsestGranularity, finestGranularity };
}

function defaultOf(field: TemplateField): FieldDefaultValue {
  const descriptor = descriptorOf(paletteTypeOf(field));
  const constraints = (
    field as TemplateField & {
      valueConstraints?: { defaultValue?: unknown; literals?: { label: string; selectedByDefault: boolean }[] };
    }
  ).valueConstraints;
  const value = constraints?.defaultValue;
  if (descriptor.options) {
    const selected =
      constraints?.literals?.filter((option) => option.selectedByDefault).map((option) => option.label) ?? [];
    if (selected.length === 0 && typeof value === 'string' && value !== '') selected.push(value);
    if (selected.length === 0) return { kind: 'none' };
    return descriptor.defaultKind === 'literals'
      ? { kind: 'literals', values: selected }
      : { kind: 'literal', value: selected[0] };
  }
  if (value === null || value === undefined || value === '') return { kind: 'none' };
  if (field.cedarFieldType === CedarFieldType.CONTROLLED_TERM) {
    const term = (field as ControlledTermField).valueConstraints.defaultValue;
    if (term) return { kind: 'iri', iri: term.termUri.getValue() ?? '', label: term.rdfsLabel };
  }
  if (value instanceof Iri) return { kind: 'iri', iri: value.getValue() ?? '', label: null };
  if (typeof value === 'number' || ExactDecimal.isExact(value))
    return { kind: 'number', value: typeof value === 'number' ? value : String(value) };
  if (typeof value === 'boolean' && descriptor.defaultKind === 'boolean') return { kind: 'boolean', value };
  if (typeof value === 'string' && descriptor.defaultKind === 'duration') return { kind: 'duration', value };
  if (typeof value === 'string')
    return descriptor.defaultKind === 'temporal' ? { kind: 'temporal', value } : { kind: 'literal', value };
  return { kind: 'none' };
}

/**
 * The value-constraint binding a field carries, as the designer holds it.
 *
 * The identifier and version are copied exactly as the model read them. An unbound field
 * contributes no key, so its projection is unchanged.
 */
function bindingOf(field: TemplateField): Pick<Field, 'valueConstraintBinding'> {
  const reference = field.valueConstraintRef;
  if (reference === null) return {};
  const id = reference.id.getValue();
  const version = reference.version.getValue();
  // The model refuses a reference without both, so this guards the type, never a document.
  if (id === null || version === null || !field.valueConstraintResolved) {
    throw new LocalizedError(message('errors.open.missingBinding', { name: field.schema_name ?? '' }));
  }
  return { valueConstraintBinding: { id, version, fieldType: paletteTypeOf(field) } };
}

/** A parsed template, as the flat state the designer works in. */
export function toDesignerTemplate(template: Template): DesignerTemplate {
  const elements = template
    .getChildrenInfo()
    .children.filter((info) => template.getChild(info.name)?.cedarArtifactType === CedarArtifactType.TEMPLATE_ELEMENT);
  if (elements.length) {
    throw new LocalizedError(
      message('errors.open.containsElements', { names: elements.map((info) => info.name).join(', ') }),
    );
  }
  return projectContainerFields(template);
}

/** Internal field projection: the recursive reader assembles element nodes separately. */
function projectContainerFields(template: Template | TemplateElement): DesignerTemplate {
  const fields: Field[] = [];

  template.getChildrenInfo().children.forEach((info, index) => {
    /*
     * `getChild`, not `getField`. A static field's artifact type is
     * `StaticTemplateField` rather than `TemplateField`, and `getField` narrows
     * on that — so it answered null for every page break, section break, rich
     * text block, image and video, and reading a template silently dropped them.
     */
    const child = template.getChild(info.name);
    if (child === null || child.cedarArtifactType === CedarArtifactType.TEMPLATE_ELEMENT) {
      return;
    }
    const field = child as TemplateField;
    const dynamic = info as AbstractDynamicChildDeploymentInfo;

    fields.push({
      id: index + 1,
      artifact: artifactMetadataOf(field),
      publishedDefinition:
        field.bibo_status === BiboStatus.PUBLISHED
          ? JsonSourcePolicy.stringify(SchemaJsonWriters.getStrict().getFieldWriterForField(field).getAsJsonNode(field))
          : undefined,
      type: paletteTypeOf(field),
      name: field.schema_name ?? info.name,
      deploymentName: info.name,
      status: dynamic.requiredValue ? 'required' : dynamic.recommendedValue ? 'recommended' : 'optional',
      options: optionsOf(field),
      preferredLabel: field.skos_prefLabel ?? undefined,
      alternateLabels: field.skos_altLabel ? [...field.skos_altLabel] : undefined,
      schemaIdentifier: field.schema_identifier ?? undefined,
      language: field.language.getValue() ?? undefined,
      annotations: field.annotations?.getAnnotationNames().map((name) => {
        const annotation = field.annotations!.get(name)!;
        return annotation instanceof AnnotationAtId
          ? { name, kind: 'iri' as const, value: annotation.getAtId() }
          : { name, kind: 'literal' as const, value: (annotation as AnnotationAtValue).getAtValue() };
      }),
      defaultValue: defaultOf(field),
      importedChoiceDefault: allowsOptions(paletteTypeOf(field))
        ? ((field as unknown as { valueConstraints: { defaultValue: string | null } }).valueConstraints.defaultValue ??
          undefined)
        : undefined,
      duration: field.cedarFieldType === CedarFieldType.DURATION ? durationSettings(field as DurationField) : undefined,
      legacyTemporal:
        field.cedarFieldType === CedarFieldType.TEMPORAL &&
        !(field as TemporalField).valueConstraints.temporalGranularity.getValue()
          ? (field as TemporalField).timezoneEnabled === null
            ? 'absentZone'
            : 'ui'
          : undefined,
      temporal:
        field.cedarFieldType === CedarFieldType.TEMPORAL
          ? {
              type: (field as TemporalField).valueConstraints.temporalType.getValue() ?? 'xsd:date',
              granularity: (field as TemporalField).temporalGranularity.getValue() ?? 'day',
              // A field that states no time zone setting reads as one without a time zone, as it always has.
              timezoneEnabled: (field as TemporalField).timezoneEnabled ?? false,
              inputTimeFormat: (field as TemporalField).inputTimeFormat.getValue(),
            }
          : undefined,
      textConstraints:
        field.cedarFieldType === CedarFieldType.TEXT || field.cedarFieldType === CedarFieldType.TEXTAREA
          ? {
              minLength: (field as TextField | TextArea).valueConstraints.minLength,
              maxLength: (field as TextField | TextArea).valueConstraints.maxLength,
              regex: field.cedarFieldType === CedarFieldType.TEXT ? (field as TextField).valueConstraints.regex : null,
            }
          : undefined,
      numeric:
        field.cedarFieldType === CedarFieldType.NUMERIC
          ? {
              type: (field as NumericField).valueConstraints.numberType.getValue() ?? 'xsd:decimal',
              min: editableNumber((field as NumericField).valueConstraints.minValue),
              max: editableNumber((field as NumericField).valueConstraints.maxValue),
              decimalPlaces: (field as NumericField).valueConstraints.decimalPlaces,
              unit: (field as NumericField).valueConstraints.unitOfMeasure,
            }
          : undefined,
      allowMultiple: info instanceof ChildDeploymentInfo ? info.multiInstance : info.isMultiInAnyWay(),
      displayLabel: info.label ?? undefined,
      displayDescription: info.description ?? undefined,
      hidden: info.hidden,
      continuePreviousLine: info instanceof AbstractFieldChildDeploymentInfo ? info.continuePreviousLine : false,
      minItems: info.isMultiInAnyWay() ? dynamic.minItems : null,
      maxItems: info.isMultiInAnyWay() ? dynamic.maxItems : null,
      helpText: descriptionText(field.schema_description),
      content: contentOf(field),
      ...(paletteTypeOf(field) === 'image' || paletteTypeOf(field) === 'youtube'
        ? {
            width: (field as StaticImageField | StaticYoutubeField).width,
            height: (field as StaticImageField | StaticYoutubeField).height,
          }
        : {}),
      atId: field.at_id?.getValue() ?? undefined,
      propertyIri: dynamic.iri ?? undefined,
      ...(paletteTypeOf(field) === 'attributeValue' && dynamic.iri ? { legacyGroupMapping: true } : {}),
      controlledTermConstraints: controlledTermConstraintsOf(field),
      ...bindingOf(field),
    });
  });

  return {
    name: template.schema_name ?? '',
    description: descriptionText(template.schema_description),
    identifier: template.at_id?.getValue() ?? '',
    schemaIdentifier: template.schema_identifier,
    version: template.pav_version?.getValue() ?? '',
    metadata: {
      artifact: artifactMetadataOf(template),
      language: template.language.getValue(),
      instanceType: template.instanceTypeSpecification,
      instanceTypes: [...template.instanceTypeSpecifications],
      header: template.header,
      footer: template.footer,
      annotations: template.annotations?.getAnnotationNames().map((name) => {
        const annotation = template.annotations!.get(name)!;
        return annotation instanceof AnnotationAtId
          ? { name, kind: 'iri' as const, value: annotation.getAtId() }
          : { name, kind: 'literal' as const, value: (annotation as AnnotationAtValue).getAtValue() };
      }),
    },
    fields,
  };
}

/**
 * The key a field is filed under while it is read through a template.
 *
 * A field's name need not be a key the model accepts. An author may name a field "@id",
 * and the designer files such a field under a key derived from the name instead. Reading it files it the same way, so a field the designer can write is one it can
 * read back.
 */
function readingKey(field: TemplateField): string {
  return childKeys([{ name: field.schema_name ?? '', kind: 'field' }])[0];
}

/** Read a first-class field through the model, then reuse the template field mapping. */
export function readField(source: string): Field {
  const text = source;
  if (text.trimStart().startsWith('{')) {
    const sourceNode = JsonSourcePolicy.parse(text);
    let field = JsonTemplateFieldReader.getStrict().readFromObject(
      withoutCheckedDefaults(withStandInNames(sourceNode)),
    ).field;
    field = restoreStatedNames(field, sourceNode);
    if (!field.schema_name) throw new LocalizedError(message('errors.open.fieldNeedsName'));
    const key = readingKey(field);
    const container = CedarBuilders.templateBuilder()
      .withSchemaName('Field import')
      .build()
      .withChild(field, field.createDeploymentBuilder(key).build());
    const document = JsonSourcePolicy.parse(JsonSourcePolicy.stringify(templateToJson(container)));
    const properties = document['properties'] as JsonNode;
    const property = properties[key] as JsonNode;
    // Attribute-value standalone artifacts already carry the deployment array
    // envelope. Reuse its definition rather than nesting one array inside another.
    if (property['items']) property['items'] = sourceNode['type'] === 'array' ? sourceNode['items'] : sourceNode;
    else properties[key] = sourceNode;
    return toDesignerTemplate(readTemplate(JsonSourcePolicy.stringify(document))).fields[0];
  }
  // A field document carries the same marker as a template, and the same reason applies.
  if (isCompactYaml(text)) {
    throw new LocalizedError(message('errors.yaml.compactField'));
  }
  const reader = YamlTemplateFieldReader.getStrict();
  const document = YamlSourcePolicy.parse(text);
  const held = holdYamlRules(document);
  PrefixedNames.replace(document);
  const parsed = reader.readFromObject(document, ChildDeploymentInfo.empty(), new JsonPath());
  const deployment = new ChildDeploymentInfo(readingKey(parsed.field));
  const field = PrefixedNames.restore(
    restoreYamlRules(reader.readFromObject(parsed.fieldSourceObject, deployment, new JsonPath()).field, held),
  );
  if (!field.schema_name) throw new LocalizedError(message('errors.open.fieldNeedsName'));
  const container = CedarBuilders.templateBuilder().withSchemaName('Field import').build().withChild(field, deployment);
  return toDesignerTemplate(container).fields[0];
}

/** Preserve every child and its placement in model order, recursively. */
export function toContainerDraft(container: Template | TemplateElement): ContainerDraft {
  const flat = projectContainerFields(container);
  const draft = containerFromFlat(flat);
  draft.kind = container instanceof TemplateElement ? 'element' : 'template';
  if (container instanceof TemplateElement) {
    draft.preferredLabel = container.skos_prefLabel;
    draft.alternateLabels = container.skos_altLabel ? [...container.skos_altLabel] : null;
  }
  const fields = new Map(flat.fields.map((field) => [field.deploymentName, field]));
  draft.children = container.getChildrenInfo().children.map((info) => {
    const child = container.getChild(info.name);
    if (!child) throw new LocalizedError(message('errors.open.missingChild', { name: info.name }));
    if (!(child instanceof TemplateElement)) {
      const field = fields.get(info.name);
      if (!field) throw new LocalizedError(message('errors.open.unsupportedChild', { name: info.name }));
      return fieldNode({ ...field, id: newNodeId() });
    }
    const definition = toContainerDraft(child);
    const dynamic = info as AbstractDynamicChildDeploymentInfo;
    return {
      kind: 'element',
      id: definition.id,
      definition,
      placement: {
        deploymentName: info.name,
        displayLabel: info.label ?? undefined,
        displayDescription: info.description ?? undefined,
        allowMultiple: info instanceof ChildDeploymentInfo ? info.multiInstance : info.isMultiInAnyWay(),
        minItems: dynamic.minItems,
        maxItems: dynamic.maxItems,
        propertyIri: dynamic.iri ?? undefined,
      },
    };
  });
  return draft;
}

export function readContainer(source: string | object): ContainerDraft {
  const text = typeof source === 'string' ? source : null;
  if (text === null || text.trimStart().startsWith('{')) {
    const json = (text === null ? source : JsonSourcePolicy.parse(text)) as JsonNode;
    const type = json['@type'];
    if (
      type !== 'https://schema.metadatacenter.org/core/Template' &&
      type !== 'https://schema.metadatacenter.org/core/TemplateElement'
    )
      throw new LocalizedError(message('errors.open.notContainer'));
    let model: Template | TemplateElement;
    if (type === 'https://schema.metadatacenter.org/core/TemplateElement') {
      model = JsonTemplateElementReader.getStrict().readFromObject(
        withoutCheckedDefaults(withStandInNames(json)),
      ).element;
      model = restoreDeclaredDefaults(model, json);
      model = PrefixedNames.restore(restoreStatedNames(model, json));
    } else {
      // `readTemplate` puts back everything held back from the read.
      model = readTemplate(json);
    }
    return toContainerDraft(model);
  }
  if (isCompactYaml(text)) throw new LocalizedError(message('errors.yaml.compactReopen'));
  // The kind comes from the document's own type. Each reader refuses an artifact of the other kind,
  // as Java's does, so reading the document to learn what it is would refuse every element.
  const document = YamlSourcePolicy.parse(text);
  const kind = document?.['type'];
  if (kind !== 'template' && kind !== 'element') throw new LocalizedError(message('errors.open.notContainer'));
  const held = holdYamlRules(document);
  PrefixedNames.replace(document);
  const read =
    kind === 'element'
      ? YamlTemplateElementReader.getStrict().readFromObject(document, ChildDeploymentInfo.empty(), new JsonPath())
          .element
      : YamlTemplateReader.getStrict().readFromObject(document).template;
  const model = PrefixedNames.restore(restoreYamlRules<Template | TemplateElement>(read, held));
  if (!model.schema_name) throw new LocalizedError(message('errors.open.notContainer'));
  return toContainerDraft(model);
}

/**
 * Numeric, temporal, duration and choice readers validate defaults against their constraints
 * while reading, and every reader refuses a default IRI it cannot hold. Authoring must
 * retain a well-shaped but invalid supplied value so it can be repaired. Read the
 * schema without those values, then restore them on the model before projection;
 * never change the caller's object or its rules.
 * The language of a template, element or field that its reader refuses is held back with them, and a
 * prefixed name is read through a stand-in.
 *
 * Only an IRI this designer reports as invalid is held back. A valid one is left
 * to the reader, so it is read exactly as the library reads it.
 */
type DeferredDefault = number | string | { iri: string } | { term: string; label: string };

const IRI_INPUT_TYPES = new Set([
  'link',
  'ext-ror',
  'ext-orcid',
  'ext-pfas',
  'ext-pubmed',
  'ext-rrid',
  'ext-nih-grant-id',
  'ext-doi',
]);

function deferredDefault(source: JsonNode): DeferredDefault | undefined {
  const type = (source['_ui'] as JsonNode | undefined)?.['inputType'];
  const value = (source['_valueConstraints'] as JsonNode | undefined)?.['defaultValue'];
  // `takeRefusedRules` answers for a choice, and its reader refuses a default that is no text.
  if (type === 'radio' || type === 'checkbox' || type === 'list') return undefined;
  if (typeof value === 'string' && (type === 'temporal' || (type === 'duration' && value !== ''))) return value;
  if (type === 'numeric' && (typeof value === 'number' || typeof value === 'string' || ExactDecimal.isExact(value))) {
    try {
      return editableNumber(NumericPolicy.value(value)) ?? undefined;
    } catch {
      return undefined;
    }
  }
  if (typeof type === 'string' && IRI_INPUT_TYPES.has(type) && typeof value === 'string' && value !== '')
    return validAbsoluteIri(value) ? undefined : { iri: value };
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const term = (value as JsonNode)['termUri'];
    const label = (value as JsonNode)['rdfs:label'];
    if (typeof term === 'string' && term !== '' && !validAbsoluteIri(term))
      return { term, label: typeof label === 'string' ? label : '' };
  }
  return undefined;
}

/** The fields whose default is a bare IRI. */
type IriDefaultField =
  | LinkField
  | ExtRorField
  | ExtOrcidField
  | ExtPfasField
  | ExtPubmedField
  | ExtRridField
  | ExtNihGrantIdField
  | ExtDoiField;

const IRI_DEFAULT_FIELD_TYPES = new Set([
  CedarFieldType.LINK,
  CedarFieldType.EXT_ROR,
  CedarFieldType.EXT_ORCID,
  CedarFieldType.EXT_PFAS,
  CedarFieldType.EXT_PUBMED,
  CedarFieldType.EXT_RRID,
  CedarFieldType.EXT_NIH_GRANT_ID,
  CedarFieldType.EXT_DOI,
]);

function isIriDefaultField(field: TemplateField): field is IriDefaultField {
  return IRI_DEFAULT_FIELD_TYPES.has(field.cedarFieldType);
}

function isControlledTermField(field: TemplateField): field is ControlledTermField {
  return field.cedarFieldType === CedarFieldType.CONTROLLED_TERM;
}

function withoutCheckedDefaults(source: JsonNode): JsonNode {
  const copy = JsonSourcePolicy.clone(source);
  const visit = (node: JsonNode) => {
    takeRefusedLanguage(node);
    takeRefusedRules(node);
    const inputType = (node['_ui'] as JsonNode | undefined)?.['inputType'];
    const constraints = node['_valueConstraints'] as JsonNode | undefined;
    if (
      constraints &&
      typeof constraints === 'object' &&
      constraints['defaultValue'] === '' &&
      (inputType === 'textfield' ||
        inputType === 'textarea' ||
        inputType === 'email' ||
        inputType === 'phone-number' ||
        (typeof inputType === 'string' && IRI_INPUT_TYPES.has(inputType)))
    )
      delete constraints['defaultValue'];
    if (deferredDefault(node) !== undefined) delete (node['_valueConstraints'] as JsonNode)['defaultValue'];
    const properties = node['properties'] as JsonNode | undefined;
    for (const value of Object.values(properties ?? {}))
      if (value && typeof value === 'object' && !Array.isArray(value)) visit(value as JsonNode);
    if (node['items'] && typeof node['items'] === 'object') visit(node['items'] as JsonNode);
  };
  visit(copy);
  PrefixedNames.replace(copy);
  return copy;
}

function restoreDeclaredDefaults<T extends Template | TemplateElement | TemplateField>(model: T, source: JsonNode): T;
function restoreDeclaredDefaults(
  model: Template | TemplateElement | TemplateField,
  source: JsonNode,
): Template | TemplateElement | TemplateField {
  const definition = (source['items'] ?? source) as JsonNode;
  model = withHeldLanguage(model, refusedLanguage(definition));
  if (model instanceof Template || model instanceof TemplateElement) {
    const properties = definition['properties'] as JsonNode | undefined;
    for (const child of model.getChildrenInfo().children) {
      const artifact: TemplateElement | TemplateField | null = model.getChild(child.name);
      const original = properties?.[child.name];
      if (artifact && original) {
        const restored: TemplateElement | TemplateField = restoreDeclaredDefaults(
          artifact as TemplateElement | TemplateField,
          original as JsonNode,
        );
        if (restored !== artifact) model = model.withChild(restored, child);
      }
    }
  } else {
    const constraints = definition['_valueConstraints'] as JsonNode | undefined;
    model = withHeldRules(
      model,
      takeRefusedRules({ ...definition, ...(constraints && { _valueConstraints: { ...constraints } }) }),
    );
    const value = deferredDefault(definition);
    if (model.cedarFieldType === CedarFieldType.NUMERIC && (typeof value === 'number' || typeof value === 'string')) {
      const field = model as NumericField;
      return ModelCopies.withChanges(field, {
        valueConstraints: ModelCopies.withChanges(field.valueConstraints, { defaultValue: NumericPolicy.value(value) }),
      });
    }
    if (model.cedarFieldType === CedarFieldType.DURATION && typeof value === 'string') {
      const field = model as DurationField;
      return ModelCopies.withChanges(field, {
        valueConstraints: ModelCopies.withChanges(field.valueConstraints, { defaultValue: value }),
      });
    }
    if (model.cedarFieldType === CedarFieldType.TEMPORAL && typeof value === 'string') {
      const field = model as TemporalField;
      return ModelCopies.withChanges(field, {
        valueConstraints: ModelCopies.withChanges(field.valueConstraints, { defaultValue: value }),
      });
    }
    if (value && typeof value === 'object' && 'iri' in value && isIriDefaultField(model))
      return ModelCopies.withChanges(model, {
        valueConstraints: ModelCopies.withChanges(model.valueConstraints, { defaultValue: new Iri(value.iri) }),
      });
    if (value && typeof value === 'object' && 'term' in value && isControlledTermField(model))
      return ModelCopies.withChanges(model, {
        valueConstraints: ModelCopies.withChanges(model.valueConstraints, {
          defaultValue: new ControlledTermDefaultValue(new Iri(value.term), value.label),
        }),
      });
  }
  return model;
}

/**
 * The name a document is read with wherever it states none.
 *
 * The strict readers refuse a template, an element or a field whose name is empty, absent or null,
 * as Java's reader does, and one that leaves out its title or its description. The designer's own
 * document has an empty name wherever the author has not typed one yet, and a host may hand that
 * document back to it. It is read with this name in place of each missing one, an empty title and
 * description in place of missing ones, and the name the document stated is then put back on the
 * model, so an unnamed artifact opens as it did before the readers refused one.
 */
const STAND_IN_NAME = 'unnamed';

const ARTIFACT_TYPES = new Set([
  'https://schema.metadatacenter.org/core/Template',
  'https://schema.metadatacenter.org/core/TemplateElement',
  'https://schema.metadatacenter.org/core/TemplateField',
  'https://schema.metadatacenter.org/core/StaticTemplateField',
]);

/** Whether a node of a document is a template, an element or a field, which a reader reads as one. */
function isArtifactNode(node: JsonNode): boolean {
  const type = node['@type'];
  const stated = Array.isArray(type) && type.length === 1 ? type[0] : type;
  return typeof stated === 'string' && ARTIFACT_TYPES.has(stated);
}

/** Whether a document states no name for an artifact: it leaves the name out, or states null or nothing. */
function statesNoName(node: JsonNode): boolean {
  const name = node['schema:name'];
  return name === undefined || name === null || name === '';
}

function withStandInNames(source: JsonNode): JsonNode {
  const copy = JsonSourcePolicy.clone(source);
  const visit = (node: JsonNode) => {
    if (isArtifactNode(node)) {
      if (statesNoName(node)) node['schema:name'] = STAND_IN_NAME;
      for (const key of ['title', 'schema:description'])
        if (node[key] === undefined || node[key] === null) node[key] = '';
    }
    const properties = node['properties'] as JsonNode | undefined;
    for (const value of Object.values(properties ?? {}))
      if (value && typeof value === 'object' && !Array.isArray(value)) visit(value as JsonNode);
    if (node['items'] && typeof node['items'] === 'object') visit(node['items'] as JsonNode);
  };
  visit(copy);
  return copy;
}

/** Put back on the model the empty name, or the absence of one, that `withStandInNames` read past. */
function restoreStatedNames<T extends Template | TemplateElement | TemplateField>(model: T, source: JsonNode): T;
function restoreStatedNames(
  model: Template | TemplateElement | TemplateField,
  source: JsonNode,
): Template | TemplateElement | TemplateField {
  const definition = (source['items'] ?? source) as JsonNode;
  if (statesNoName(definition)) {
    const stated = definition['schema:name'] === '' ? '' : null;
    // The title restates the name, so it restates the one the document gave.
    model = ModelCopies.withChanges(model, {
      title: stated === null || model.title === null ? null : stated + model.title.slice(STAND_IN_NAME.length),
      schema_name: stated,
    });
  }
  if (model instanceof Template || model instanceof TemplateElement) {
    const properties = definition['properties'] as JsonNode | undefined;
    for (const child of model.getChildrenInfo().children) {
      const artifact: TemplateElement | TemplateField | null = model.getChild(child.name);
      const original = properties?.[child.name];
      if (artifact && original && typeof original === 'object' && !Array.isArray(original)) {
        const restored: TemplateElement | TemplateField = restoreStatedNames(
          artifact as TemplateElement | TemplateField,
          original as JsonNode,
        );
        if (restored !== artifact) model = model.withChild(restored, child);
      }
    }
  }
  return model;
}

/** Older Workbench versions persisted this untranslated empty-description fallback. */
function descriptionText(value: string | null | undefined): string {
  return value === 'VALIDATION.noDescriptionField' ? '' : (value ?? '');
}

function editableNumber(value: number | ExactDecimal | null): number | string | null {
  return ExactDecimal.isExact(value) ? String(value) : value;
}
