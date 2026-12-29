import type { Field } from '../models/types';
import type { ContainerMetadata, DesignerTemplate } from './cedar-model/types';
import { LocalizedError, message, type Message } from '../../i18n/messages';
import { childKeyError } from './child-key-policy';

/** Session identity, independent of reusable CEDAR artifact identifiers. */
let nextId = 10000;
export function newNodeId(): number {
  return ++nextId;
}
/** Restored session identities must never collide with subsequently added children. */
export function reserveNodeIds(maximum: number): void {
  if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum > Number.MAX_SAFE_INTEGER - 1000000) throw new Error();
  nextId = Math.max(nextId, maximum);
}

const placementKeys = [
  'deploymentName',
  'status',
  'allowMultiple',
  'displayLabel',
  'displayDescription',
  'hidden',
  'continuePreviousLine',
  'minItems',
  'maxItems',
  'propertyIri',
  'legacyGroupMapping',
  'valueRecommendationEnabled',
] as const;
type PlacementKey = (typeof placementKeys)[number];
/** Whether a field property belongs to its placement in a parent rather than to its definition. */
export function isPlacementKey(key: string): key is PlacementKey {
  return (placementKeys as readonly string[]).includes(key);
}
export type Placement = Pick<Field, PlacementKey>;
/**
 * An element's placement is what a parent can actually record about an element it holds: its
 * deployment name, its property IRI, its labels and its cardinality. The line placement, the value
 * recommendation, the hidden flag and the requirement are a field's — an element's `_ui` admits an
 * order, property labels and property descriptions, and an element has no `_valueConstraints` — so
 * the model library's element deployment builder has none of those setters to call.
 */
export type ElementPlacement = Omit<
  Placement,
  'continuePreviousLine' | 'valueRecommendationEnabled' | 'hidden' | 'status'
>;
export type FieldDefinition = Omit<Field, PlacementKey | 'id'>;
export interface FieldNode {
  kind: 'field';
  id: number;
  placement: Placement;
  definition: FieldDefinition;
}
export interface ElementNode {
  kind: 'element';
  id: number;
  placement: ElementPlacement;
  definition: ContainerDraft;
}
export type ChildNode = FieldNode | ElementNode;
export interface ContainerDraft {
  schemaIdentifier?: string | null;
  id: number;
  kind: 'template' | 'element';
  name: string;
  description: string;
  identifier: string;
  version: string;
  metadata?: ContainerMetadata;
  preferredLabel?: string | null;
  alternateLabels?: string[] | null;
  children: ChildNode[];
}

function sameShallowRecord(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false;
  }
  return true;
}

export function fieldNode(field: Field): FieldNode {
  const { id, ...definition } = field;
  const placement = {} as Placement;
  for (const key of placementKeys) {
    Object.assign(placement, { [key]: field[key] });
    delete (definition as Partial<Field>)[key];
  }
  return { kind: 'field', id, placement, definition };
}

/**
 * Update a field node from a partial change set while preserving `node.definition`
 * identity on placement-only edits so definition-keyed build and probe caches hit.
 */
export function updateFieldNode(node: FieldNode, changes: Partial<Field>): FieldNode {
  const entries = Object.entries(changes) as Array<[keyof Field, Field[keyof Field]]>;
  if (entries.length === 0) return node;
  let placementChanged = false;
  let definitionChanged = false;
  for (const [key, value] of entries) {
    if (key === 'id') continue;
    if (isPlacementKey(key)) {
      if (!Object.is(node.placement[key], value)) placementChanged = true;
    } else if (
      !Object.hasOwn(node.definition, key) ||
      !Object.is((node.definition as Record<string, unknown>)[key], value)
    ) {
      definitionChanged = true;
    }
  }
  if (!placementChanged && !definitionChanged) return node;
  const placement = placementChanged ? { ...node.placement } : node.placement;
  const definition = definitionChanged ? { ...node.definition } : node.definition;
  for (const [key, value] of entries) {
    if (key === 'id') continue;
    if (isPlacementKey(key)) {
      (placement as Record<string, unknown>)[key] = value;
    } else {
      (definition as Record<string, unknown>)[key] = value;
    }
  }
  return { kind: 'field', id: node.id, placement, definition };
}
// A field view retains identity while its immutable node is unchanged. Async
// terminology replies use that identity to reject edits for a replaced field.
const fieldViews = new WeakMap<FieldNode, Field>();
export function fieldView(node: FieldNode): Field {
  let field = fieldViews.get(node);
  if (!field) {
    field = { ...node.definition, ...node.placement, id: node.id };
    fieldViews.set(node, field);
  }
  return field;
}

export function containerFromFlat(template: DesignerTemplate): ContainerDraft {
  const { fields, ...metadata } = template;
  return { ...metadata, id: newNodeId(), kind: 'template', children: fields.map(fieldNode) };
}
export function flatView(container: ContainerDraft): DesignerTemplate {
  return {
    name: container.name,
    description: container.description,
    identifier: container.identifier,
    schemaIdentifier: container.schemaIdentifier,
    version: container.version,
    metadata: container.metadata,
    fields: container.children.filter((node): node is FieldNode => node.kind === 'field').map(fieldView),
  };
}
export function findContainer(root: ContainerDraft, id: number): ContainerDraft | undefined {
  if (root.id === id) return root;
  for (const node of root.children) {
    if (node.kind === 'element') {
      const found = findContainer(node.definition, id);
      if (found) return found;
    }
  }
  return undefined;
}
export function updateContainer(
  root: ContainerDraft,
  id: number,
  update: (container: ContainerDraft) => ContainerDraft,
): ContainerDraft {
  if (root.id === id) return update(root);
  let changed = false;
  const children = root.children.map((node) => {
    if (node.kind !== 'element') return node;
    const nextDefinition = updateContainer(node.definition, id, update);
    if (nextDefinition === node.definition) return node;
    changed = true;
    return { ...node, definition: nextDefinition };
  });
  return changed ? { ...root, children } : root;
}

/** Replace the active container's field views while keeping element placements. */
export function replaceFields(container: ContainerDraft, fields: Field[]): ContainerDraft {
  const existing = new Map(
    container.children.filter((node): node is FieldNode => node.kind === 'field').map((node) => [node.id, node]),
  );
  const remaining = fields.map((field) => {
    const previous = existing.get(field.id);
    if (!previous) return fieldNode(field);
    if (fieldView(previous) === field) return previous;
    const next = fieldNode(field);
    const definition = sameShallowRecord(
      previous.definition as Record<string, unknown>,
      next.definition as Record<string, unknown>,
    )
      ? previous.definition
      : next.definition;
    const placement = sameShallowRecord(
      previous.placement as Record<string, unknown>,
      next.placement as Record<string, unknown>,
    )
      ? previous.placement
      : next.placement;
    if (definition === previous.definition && placement === previous.placement) return previous;
    return { kind: 'field', id: next.id, placement, definition } satisfies FieldNode;
  });
  const children: ChildNode[] = [];
  for (const node of container.children) {
    if (node.kind === 'element') children.push(node);
    else if (fields.some((field) => field.id === node.id) && remaining.length) children.push(remaining.shift()!);
  }
  children.push(...remaining);
  return { ...container, children };
}

export function containers(
  root: ContainerDraft,
  path = root.name,
): Array<{ id: number; name: string; container: ContainerDraft }> {
  return [
    { id: root.id, name: path, container: root },
    ...root.children.flatMap((node) =>
      node.kind === 'element'
        ? containers(node.definition, `${path} / ${node.placement.deploymentName ?? node.definition.name}`)
        : [],
    ),
  ];
}
export function parentOf(root: ContainerDraft, childId: number): ContainerDraft | undefined {
  if (root.children.some((node) => node.id === childId)) return root;
  for (const node of root.children) {
    if (node.kind === 'element') {
      const parent = parentOf(node.definition, childId);
      if (parent) return parent;
    }
  }
  return undefined;
}
export function childName(node: ChildNode): string {
  return node.definition.name;
}

/** Page breaks divide a template form into pages; the production palette excludes them from elements. */
export function allowedInContainer(type: string, kind: ContainerDraft['kind']): boolean {
  return kind === 'template' || type !== 'pageBreak';
}
/** Why a container cannot take a child, and whether changing a key or a name would let it. */
export interface MoveRefusal {
  readonly message: Message;
  readonly repairable: boolean;
}

/** What stands in the way of moving a child into a container, or null when nothing does. */
export function moveRefusal(root: ContainerDraft, childId: number, targetId: number): MoveRefusal | null {
  const parent = parentOf(root, childId);
  const target = findContainer(root, targetId);
  const node = parent?.children.find((child) => child.id === childId);
  const never = (text: Message): MoveRefusal => ({ message: text, repairable: false });
  if (!parent || !target || !node) return never(message('errors.move.missing'));
  if (node.kind === 'element' && findContainer(node.definition, targetId))
    return never(message('errors.move.intoItself'));
  if (node.kind === 'field' && !allowedInContainer(node.definition.type, target.kind))
    return never(message('errors.pageBreakPlacement'));
  const key = node.placement.deploymentName;
  if (key === undefined) return null;
  if (target.children.some((child) => child.id !== childId && child.placement.deploymentName === key))
    return { message: message('errors.move.nameTaken', { key }), repairable: true };
  // A template reserves more attribute-value keys than an element does, so a key that is valid where
  // the child sits may not be valid where it is going.
  const attributeValue = node.kind === 'field' && node.definition.type === 'attributeValue';
  return !childKeyError(key, attributeValue, undefined, parent.kind) &&
    childKeyError(key, attributeValue, undefined, target.kind)
    ? { message: message('errors.move.nameReserved', { key }), repairable: true }
    : null;
}

export function moveChild(root: ContainerDraft, childId: number, targetId: number, index: number): ContainerDraft {
  const refusal = moveRefusal(root, childId, targetId);
  if (refusal) throw new LocalizedError(refusal.message);
  const parent = parentOf(root, childId)!;
  const node = parent.children.find((child) => child.id === childId)!;
  const removed = updateContainer(root, parent.id, (container) => ({
    ...container,
    children: container.children.filter((child) => child.id !== childId),
  }));
  return updateContainer(removed, targetId, (container) => {
    const children = [...container.children];
    children.splice(Math.max(0, Math.min(index, children.length)), 0, node);
    return { ...container, children };
  });
}
