import { ModelCopies, ModelDrafts } from 'cedar-model-typescript-library';
import { ExactDecimal, NumericPolicy } from 'cedar-model-typescript-library';
import type { DesignerTemplate } from './types';
import { builderName } from './text-policy';
import {
  AbstractDynamicChildDeploymentInfoBuilder,
  AbstractFieldChildDeploymentInfoBuilder,
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  BiboStatus,
  CedarBuilders,
  YamlTemplateElementReader,
  YamlTemplateReader,
  CedarWriters,
  ChildDeploymentInfo,
  ChildDeploymentInfoAlwaysMultipleBuilder,
  ChildDeploymentInfoBuilder,
  ChildDeploymentInfoElementBuilder,
  ChildDeploymentInfoStaticBuilder,
  JsonNode,
  JsonPath,
  Language,
  PavVersion,
  PropertyIri,
  SchemaVersion,
  Template,
  TemplateElement,
  TemplateField,
  YamlSourcePolicy,
} from 'cedar-model-typescript-library';
import { ChildNode, ContainerDraft, ElementNode, fieldNode, fieldView, flatView, newNodeId } from '../container-draft';
import {
  applyArtifactMetadata,
  artifactMetadataOf,
  derivedDescription,
  derivedTitle,
  newElementIdentifier,
  newTemplateIdentifier,
} from './metadata';
import { deploymentKeys, keyedChild } from '../child-key-policy';
import { buildFieldNaming } from './field-writer';
import { replacePrefixedNames, restorePrefixedNames } from './prefixed-names';
import { holdYamlRules, restoreYamlRules } from './refused-rules';
import { LocalizedError, message } from '../../../i18n/messages';
import { annotationError } from '../annotations';
import { ArtifactMetadata, Field } from '../../models/types';

const fieldBuildCache = new WeakMap<object, TemplateField>();
const containerBuildCache = new WeakMap<ContainerDraft, Template | TemplateElement>();

function cachedFieldBuild(field: Field, cacheKey?: object): TemplateField {
  if (!cacheKey) return buildFieldNaming(field);
  let built = fieldBuildCache.get(cacheKey);
  if (!built) {
    built = buildFieldNaming(field);
    fieldBuildCache.set(cacheKey, built);
  }
  return built;
}

/** The designer's state, as a CEDAR template. */
export function buildTemplate(state: DesignerTemplate): Template {
  return buildContainerArtifact(state, 'template') as Template;
}

function buildContainerArtifact(
  state: DesignerTemplate,
  kind: 'template' | 'element',
  children?: ChildNode[],
  useCache = true,
): Template | TemplateElement {
  const builder = (kind === 'template' ? CedarBuilders.templateBuilder() : CedarBuilders.templateElementBuilder())
    .withAtId(state.identifier || (kind === 'element' ? newElementIdentifier() : newTemplateIdentifier()))
    .withTitle(derivedTitle(state.name, kind))
    .withDescription(derivedDescription(state.name, kind))
    .withSchemaName(builderName(state.name))
    .withSchemaDescription(state.description || null)
    .withSchemaVersion(SchemaVersion.CURRENT)
    .withVersion(state.version || '0.0.1')
    .withStatus(BiboStatus.DRAFT);

  const members = children ?? state.fields.map(fieldNode);
  const views = members.map((node) => (node.kind === 'field' ? fieldView(node) : elementView(node)));
  const keys = deploymentKeys(members.map(keyedChild));
  members.forEach((node, index) => {
    const field = views[index];
    const built =
      node.kind === 'field'
        ? cachedFieldBuild(field, children ? node.definition : undefined)
        : (buildContainer(node.definition, useCache ? undefined : { cache: false }) as TemplateElement);
    // YAML restores effective labels/descriptions for new child entries. State
    // those defaults explicitly, while preserving absent imported overrides.
    const deployment = built
      .createDeploymentBuilder(keys[index])
      .withLabel(field.displayLabel ?? (field.artifact ? null : field.name))
      .withDescription(field.displayDescription ?? (field.artifact ? null : built.schema_description));

    /*
     * A static field's deployment builder does not extend the dynamic one, so it has no property
     * IRI — not a setting it ignores, a method it does not have. Building an image field threw
     * here until this branch existed.
     */
    // Only a group already mapped in an imported parent can retain that mapping.
    const mapsProperty = field.type !== 'attributeValue' || field.legacyGroupMapping;
    if (mapsProperty && deployment instanceof AbstractDynamicChildDeploymentInfoBuilder && field.propertyIri) {
      deployment.withIri(field.propertyIri);
    }

    /*
     * Everything a field's own `_ui` and `_valueConstraints` hold: an element's deployment builder
     * has none of these setters, because an element's `_ui` admits an order, property labels and
     * property descriptions and an element has no `_valueConstraints` at all, so the validation
     * library refuses a template that states any of them there. A static field keeps only the
     * hidden flag, through its own builder.
     */
    if (deployment instanceof AbstractFieldChildDeploymentInfoBuilder) {
      deployment
        .withHidden(field.hidden ?? false)
        .withRequiredValue(field.status === 'required')
        .withRecommendedValue(field.status === 'recommended')
        .withContinuePreviousLine(field.continuePreviousLine ?? false)
        .withValueRecommendationEnabled(field.valueRecommendationEnabled ?? false);
    } else if (deployment instanceof ChildDeploymentInfoStaticBuilder) {
      deployment.withHidden(field.hidden ?? false);
    }

    /*
     * Only where the type leaves the choice open. A checkbox, an attribute-value
     * field and a multiple-choice list are multiple by their type and a radio is
     * single by its, so their deployment builders have no flag to set — the
     * library models that by giving them a different builder rather than by
     * ignoring the call. An element states its multiplicity the same way a field
     * whose type leaves it open does, through a builder of its own.
     */
    const statesMultiplicity =
      deployment instanceof ChildDeploymentInfoBuilder || deployment instanceof ChildDeploymentInfoElementBuilder;
    if (statesMultiplicity) {
      deployment.withMultiInstance(field.allowMultiple);
    }
    if (deployment instanceof ChildDeploymentInfoAlwaysMultipleBuilder || (statesMultiplicity && field.allowMultiple)) {
      const min = field.minItems ?? null;
      const max = field.maxItems ?? null;
      // CEDAR's readers hold a count in 32 bits.
      if ([min, max].some((value) => value !== null && Number.isInteger(value) && value > 2147483647))
        throw new LocalizedError(message('errors.occurrences.tooLarge', { limit: '2 147 483 647' }));
      if (
        [min, max].some((value) => value !== null && (!Number.isInteger(value) || value < 0)) ||
        (min !== null && max !== null && min > max)
      ) {
        throw new LocalizedError(message('errors.occurrences.range'));
      }
      // Whoever fills in an instance names its attributes, so no template can require some.
      if (field.type === 'attributeValue' && min !== null && min > 0) {
        throw new LocalizedError(message('errors.occurrences.attributeValueMinimum'));
      }
      deployment.withMinItems(min).withMaxItems(max);
    }
    builder.addChild(built, deployment.build());
  });

  let template = builder.build();
  if (state.metadata) {
    const metadata = state.metadata;
    template = applyArtifactMetadata(template, metadata.artifact);
    let annotations = template.annotations;
    if (metadata.annotations) {
      const error = annotationError(metadata.annotations);
      if (error) throw new LocalizedError(error);
      annotations = ModelDrafts.create(() => new Annotations());
      for (const annotation of metadata.annotations) {
        annotations.add(
          annotation.kind === 'iri'
            ? new AnnotationAtId(annotation.name, annotation.value)
            : new AnnotationAtValue(annotation.name, annotation.value),
        );
      }
    }
    template = ModelCopies.withChanges(template, {
      title: derivedTitle(state.name, kind),
      // Preserve an absent imported version until the author actually changes it.
      ...(state.version !== (metadata.artifact.version ?? '')
        ? { pav_version: PavVersion.forValue(state.version) }
        : {}),
      language: Language.forValue(metadata.language),
      instanceTypeSpecifications: metadata.instanceTypes ?? (metadata.instanceType ? [metadata.instanceType] : []),
      header: metadata.header,
      footer: metadata.footer,
      annotations,
    });
  }
  template = ModelCopies.withChanges(template, { schema_identifier: state.schemaIdentifier || null });
  return template;
}

export function templateToJson(template: Template | TemplateElement): JsonNode {
  return template instanceof TemplateElement
    ? CedarWriters.json().getStrict().getTemplateElementWriter().getAsJsonNode(template)
    : CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(template);
}

/**
 * Bound YAML fields emit only their `constraint: { id, version }` reference and local
 * settings (`default`, `required`, presentation), omitting constraint-owned rules. For
 * this export check only, restore each matching bound field's constraint-owned rules
 * from `source` while keeping the YAML-parsed default, requiredness, and all other
 * local attributes for the exact comparison below.
 */
function verifyBoundPins(source: TemplateElement, parsed: TemplateElement): TemplateElement;
function verifyBoundPins(
  source: Template | TemplateElement,
  parsed: Template | TemplateElement,
): Template | TemplateElement;
function verifyBoundPins(
  source: Template | TemplateElement,
  parsed: Template | TemplateElement,
): Template | TemplateElement {
  let result = parsed;
  for (const info of parsed.getChildrenInfo().children) {
    const before = source.getChild(info.name);
    const after = parsed.getChild(info.name);
    if (!before || !after) continue;
    if (before instanceof TemplateElement && after instanceof TemplateElement) {
      const nested = verifyBoundPins(before, after);
      if (nested !== after) result = result.withChild(nested, info);
    } else if (
      !(before instanceof TemplateElement) &&
      !(after instanceof TemplateElement) &&
      before.cedarFieldType === after.cedarFieldType &&
      before.valueConstraintResolved &&
      after.valueConstraintRef &&
      before.valueConstraintRef?.equals(after.valueConstraintRef)
    ) {
      const afterConstraints = after.valueConstraints as unknown as Record<string, unknown>;
      const mergedConstraints =
        'defaultValue' in afterConstraints
          ? ModelCopies.withChanges(before.valueConstraints, {
              defaultValue: afterConstraints['defaultValue'],
            } as Partial<typeof before.valueConstraints>)
          : before.valueConstraints;
      result = result.withChild(
        ModelCopies.withChanges(after, { valueConstraints: mergedConstraints, valueConstraintResolved: true }),
        info,
      );
    }
  }
  return result;
}

// Only the export comparison expands the implicit JSON default. Preserve list provenance,
// explicit systems, release pins and all other properties in the comparison.
function explicitVocabularySystems(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const rules: Record<string, unknown> = { ...value };
  for (const group of ['ontologies', 'branches', 'classes']) {
    const entries = rules[group];
    if (!Array.isArray(entries)) continue;
    rules[group] = entries.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || 'sourceSystem' in entry) return entry;
      if (group === 'classes' && (!('type' in entry) || entry.type !== 'OntologyClass')) return entry;
      return { ...entry, sourceSystem: 'bioportal' };
    });
  }
  return rules;
}

/**
 * The template as YAML, or a refusal.
 *
 * The written YAML is read back and compared with the JSON, and a difference throws
 * rather than returning the string. An export that quietly drops a field's version or
 * its provenance is worse than one that fails: the file looks complete.
 *
 * The model library also writes a compact form, and this does not offer it. Compact
 * YAML omits everything with a default, so it is an incomplete serialisation and a
 * write-only one: the ecosystem produces it and does not consume it, and CED refuses
 * it on input for that reason. The check below could not have covered it either, since
 * verifying an export means reading it back.
 *
 * So a compact writer is not waiting on a compact reader — no reader is coming. If CED
 * ever offers a compact export it will be a deliberate feature for something that only
 * needs to read the values, and it will still not be a form the designer can reopen.
 */
export function templateToYaml(template: Template | TemplateElement): string {
  const yaml =
    template instanceof Template
      ? CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(template, false)
      : CedarWriters.yaml().getStrict().getTemplateElementWriter().getAsYamlString(template, false);
  {
    const document = YamlSourcePolicy.parse(yaml);
    const held = holdYamlRules(document);
    replacePrefixedNames(document);
    const read =
      template instanceof Template
        ? YamlTemplateReader.getStrict().readFromObject(document).template
        : YamlTemplateElementReader.getStrict().readFromObject(document, ChildDeploymentInfo.empty(), new JsonPath())
            .element;
    const restored = restorePrefixedNames(restoreYamlRules<Template | TemplateElement>(read, held));
    const canonical = (value: unknown): string => {
      if (typeof value === 'number' || ExactDecimal.isExact(value)) return NumericPolicy.canonical(value);
      if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
      if (value !== null && typeof value === 'object')
        return (
          '{' +
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(
              ([key, item]) =>
                JSON.stringify(key) +
                ':' +
                canonical(key === '_valueConstraints' ? explicitVocabularySystems(item) : item),
            )
            .join(',') +
          '}'
        );
      return JSON.stringify(value);
    };
    if (canonical(templateToJson(template)) !== canonical(templateToJson(verifyBoundPins(template, restored)))) {
      throw new LocalizedError(message('errors.yaml.lossy'));
    }
  }
  return yaml;
}

/** Validate a reusable specification, including its deployment settings. */
export function validateFieldSpecification(field: Field): void {
  buildTemplate({ name: 'Field validation', description: '', identifier: '', version: '0.0.1', fields: [field] });
}

/** A compatibility view for the existing placement controls; elements never reach buildField. */
export function elementView(node: ElementNode): Field {
  return {
    id: node.id,
    type: 'element',
    name: node.definition.name,
    helpText: node.definition.description,
    options: [],
    defaultValue: { kind: 'none' },
    // An element records no requirement, so the view says what the model would answer.
    status: 'optional',
    ...node.placement,
  };
}

export function newContainer(kind: 'template' | 'element', name = ''): ContainerDraft {
  return {
    id: newNodeId(),
    kind,
    name,
    description: '',
    identifier: `https://repo.metadatacenter.org/${kind === 'template' ? 'templates' : 'template-elements'}/${crypto.randomUUID()}`,
    version: '0.0.1',
    children: [],
  };
}

/** Read lifecycle defaults without rebuilding an element's descendants. */
export function containerArtifactMetadata(draft: ContainerDraft): ArtifactMetadata {
  return (
    draft.metadata?.artifact ??
    artifactMetadataOf(buildContainerArtifact({ ...flatView(draft), fields: [] }, draft.kind, []))
  );
}

export function buildContainer(draft: ContainerDraft, options?: { cache?: boolean }): Template | TemplateElement {
  const useCache = options?.cache !== false && draft.id >= 0;
  if (useCache) {
    const cached = containerBuildCache.get(draft);
    if (cached) return cached;
  }
  let result = buildContainerArtifact(flatView(draft), draft.kind, draft.children, useCache);
  if (result instanceof TemplateElement) {
    result = result.withChanges({
      skos_prefLabel: draft.preferredLabel ?? null,
      skos_altLabel: draft.alternateLabels ?? null,
    });
  }
  if (useCache) {
    containerBuildCache.set(draft, result);
  }
  return result;
}

/**
 * The key an element designed on its own sits under in the template that previews it.
 *
 * Fixed rather than the element's name. CEE moves a reader's answers to the next form
 * by key, so a key that followed the name would leave every answer behind whenever the
 * author renamed the element. CEE labels the element by its own name, so the key is not
 * shown.
 */
export const PREVIEW_ELEMENT_KEY = 'Element';

/**
 * The property IRI the previewed element has in that template.
 *
 * Without one the key maps to no property, and a JSON-LD processor drops the element and everything
 * under it from the preview's RDF. Fixed for the reason the key is: a preview is rebuilt on every edit,
 * and one minted each time would change what the reader's answers state.
 */
export const PREVIEW_ELEMENT_PROPERTY_IRI = `${PropertyIri.namespace}preview-element`;

/** CEE always takes a template, including when the authored document is an element. */
export function containerPreview(draft: ContainerDraft): Template {
  const model = buildContainer(draft);
  if (model instanceof Template) return model;
  return CedarBuilders.templateBuilder()
    .withAtId(draft.identifier + '/preview')
    .withTitle(derivedTitle(draft.name, 'template'))
    .withDescription(derivedDescription(draft.name, 'template'))
    .withSchemaName(builderName(draft.name))
    .withSchemaVersion(SchemaVersion.CURRENT)
    .withStatus(BiboStatus.DRAFT)
    .addChild(model, model.createDeploymentBuilder(PREVIEW_ELEMENT_KEY).withIri(PREVIEW_ELEMENT_PROPERTY_IRI).build())
    .build();
}
