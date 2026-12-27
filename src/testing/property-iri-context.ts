/**
 * Whether an artifact's `@context` gives every child, and every value, the property it states.
 *
 * Both checks read the JSON the designer writes. They use no production reader, writer or key policy,
 * so a defect in one of those cannot hide itself here. Only the rule for an absolute IRI is shared.
 */
import { validAbsoluteIri } from '../app/core/model/cedar-model/iri-syntax';

export type Json = Record<string, unknown>;

export interface ChildContext {
  /** The child's keys from the root, joined by `/`. */
  readonly path: string;
  readonly kind: 'field' | 'attributeValue' | 'static' | 'element';
  /** The IRI the enclosing container maps the child's key to. */
  readonly iri: string | undefined;
  readonly mapped: boolean;
  /** Whether an instance's `@context` must hold the mapping. */
  readonly contextRequired: boolean;
  /** Whether an instance must hold the child itself. */
  readonly slotRequired: boolean;
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Every child of a template or element at every depth, with what its container's schema says of it. */
export function childContexts(artifact: unknown, parent = ''): ChildContext[] {
  const container = artifact as Json;
  const properties = container['properties'] as Json;
  const context = properties['@context'] as Json;
  const mapped = context['properties'] as Json;
  return Object.entries(properties).flatMap(([key, property]) => {
    if (!isObject(property)) return [];
    const definition = isObject(property['items']) ? property['items'] : property;
    const type = /\/core\/(TemplateField|StaticTemplateField|TemplateElement)$/.exec(String(definition['@type']))?.[1];
    if (!type) return [];
    const path = parent + key;
    const inputType = (definition['_ui'] as Json)['inputType'];
    const child: ChildContext = {
      path,
      kind:
        type === 'TemplateElement'
          ? 'element'
          : type === 'StaticTemplateField'
            ? 'static'
            : inputType === 'attribute-value'
              ? 'attributeValue'
              : 'field',
      mapped: Object.hasOwn(mapped, key),
      iri: list((mapped[key] as Json | undefined)?.['enum'])[0] as string | undefined,
      contextRequired: list(context['required']).includes(key),
      slotRequired: list(container['required']).includes(key),
    };
    return child.kind === 'element' ? [child, ...childContexts(definition, `${path}/`)] : [child];
  });
}

/** The mappings that name no child, which a rename or a deletion would leave behind. */
function strayMappings(artifact: unknown, parent = ''): string[] {
  const properties = (artifact as Json)['properties'] as Json;
  const mapped = (properties['@context'] as Json)['properties'] as Json;
  // A standard term's schema states its type. A child's holds the property IRI alone.
  const strays = Object.keys(mapped).filter((key) => !('type' in (mapped[key] as Json)) && !(key in properties));
  return [
    ...strays.map((key) => `${parent}${key}: a property IRI for a child that is not there`),
    ...Object.entries(properties).flatMap(([key, property]) => {
      const definition = isObject(property) && isObject(property['items']) ? property['items'] : property;
      return isObject(definition) && /TemplateElement$/.test(String(definition['@type']))
        ? strayMappings(definition, `${parent}${key}/`)
        : [];
    }),
  ];
}

/** What is wrong with the property IRIs of a template or element, and nothing when they are complete. */
export function contextProblems(artifact: unknown): string[] {
  const children = childContexts(artifact).flatMap(({ path, kind, iri, mapped, contextRequired, slotRequired }) => {
    const problems: string[] = [];
    if (kind === 'static') {
      if (mapped) problems.push(`${path}: a static field is mapped to ${iri}`);
      if (contextRequired) problems.push(`${path}: a static field is required in the instance context`);
      if (slotRequired) problems.push(`${path}: a static field is required in the instance`);
    } else if (kind === 'attributeValue') {
      if (mapped) problems.push(`${path}: an attribute-value group is mapped to ${iri}`);
      if (contextRequired) problems.push(`${path}: an attribute-value group is required in the instance context`);
    } else {
      if (!validAbsoluteIri(iri ?? '')) problems.push(`${path}: no absolute property IRI, but ${iri}`);
      if (!contextRequired) problems.push(`${path}: its mapping is not required in the instance context`);
    }
    return problems;
  });
  return [...children, ...strayMappings(artifact)];
}

export interface StatedProperty {
  readonly path: string;
  readonly kind: 'value' | 'element' | 'attribute' | 'annotation';
  readonly iri: string | undefined;
}

/** The terms an instance holds about itself rather than as an answer. */
const OWN_TERM = /^(@|schema:|pav:|oslc:|bibo:|rdfs:|skos:|_annotations$)/;

/**
 * Every property a template instance states at every depth, with the predicate its own container's
 * `@context` gives it. An attribute-value group states none itself: it lists the attributes that do.
 */
export function statedProperties(instance: unknown, parent = ''): StatedProperty[] {
  const node = instance as Json;
  const context = (node['@context'] ?? {}) as Json;
  const term = (key: string) => (typeof context[key] === 'string' ? (context[key] as string) : undefined);
  const groups = Object.entries(node).filter(
    ([key, value]) =>
      !OWN_TERM.test(key) &&
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((entry) => typeof entry === 'string'),
  );
  const attributes = new Set(groups.flatMap(([, names]) => names as string[]));
  const groupKeys = new Set(groups.map(([key]) => key));
  const annotations = Object.keys((node['_annotations'] ?? {}) as Json).map((key) => ({
    path: `${parent}_annotations/${key}`,
    kind: 'annotation' as const,
    // Nested into the node, an annotation's own key is its predicate. Without the term it has none.
    iri: context['_annotations'] === '@nest' ? key : undefined,
  }));
  const stated = Object.entries(node).flatMap(([key, value]): StatedProperty[] => {
    if (OWN_TERM.test(key) || groupKeys.has(key)) return [];
    const path = parent + key;
    const iri = term(key);
    const occurrences = list(value).length ? list(value) : [value];
    const elements = occurrences.filter((entry) => isObject(entry) && '@context' in entry);
    if (elements.length)
      return [
        { path, kind: 'element', iri },
        ...elements.flatMap((entry, index) =>
          statedProperties(entry, Array.isArray(value) ? `${path}/${index}/` : `${path}/`),
        ),
      ];
    return [{ path, kind: attributes.has(key) ? 'attribute' : 'value', iri }];
  });
  return [...annotations, ...stated];
}
