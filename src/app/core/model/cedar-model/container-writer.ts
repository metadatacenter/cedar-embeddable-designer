import { ModelCopies, ModelDrafts } from 'cedar-model-typescript-library';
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
  SchemaJsonWriters,
  ChildDeploymentInfoAlwaysMultipleBuilder,
  ChildDeploymentInfoBuilder,
  ChildDeploymentInfoElementBuilder,
  ChildDeploymentInfoStaticBuilder,
  JsonNode,
  Language,
  PavVersion,
  PropertyIri,
  SchemaVersion,
  Template,
  TemplateElement,
  TemplateField,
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
        .withContinuePreviousLine(field.continuePreviousLine ?? false);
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

const templateJsonCache = new WeakMap<Template | TemplateElement, JsonNode>();

export function templateToJson(template: Template | TemplateElement): JsonNode {
  return template instanceof TemplateElement
    ? SchemaJsonWriters.getStrict().getTemplateElementWriter().getAsJsonNode(template)
    : SchemaJsonWriters.getStrict().getTemplateWriter().getAsJsonNode(template);
}

/**
 * Cached read-only JSON projection for an immutable model instance. Callers must not mutate
 * the returned tree; public boundaries clone before exposing it.
 */
export function cachedTemplateJson(template: Template | TemplateElement): JsonNode {
  let json = templateJsonCache.get(template);
  if (!json) {
    json = templateToJson(template);
    templateJsonCache.set(template, json);
  }
  return json;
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
