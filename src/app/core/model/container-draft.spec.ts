import { describe, expect, it } from 'vitest';
import {
  ContainerDraft,
  ElementNode,
  FieldNode,
  fieldNode,
  fieldView,
  flatView,
  newNodeId,
  replaceFields,
  reserveNodeIds,
  updateContainer,
  updateFieldNode,
} from './container-draft';
import { Field } from '../models/types';

describe('flat views of a container', () => {
  it('list only its fields, without the elements beside them', () => {
    const base: Pick<Field, 'status' | 'options' | 'defaultValue' | 'allowMultiple'> = {
      status: 'optional',
      options: [],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    };
    const part: ContainerDraft = {
      id: 3,
      kind: 'element',
      name: 'Part',
      description: '',
      identifier: '',
      version: '0.0.1',
      children: [],
    };
    const root: ContainerDraft = {
      id: 1,
      kind: 'template',
      name: 'Study',
      description: '',
      identifier: '',
      version: '0.0.1',
      children: [
        fieldNode({ ...base, id: 2, type: 'text', name: 'Title' }),
        { kind: 'element', id: 3, definition: part, placement: { allowMultiple: false } },
      ],
    };
    expect(flatView(root).fields.map((field) => field.name)).toEqual(['Title']);
  });
});

describe('structural sharing on container and field updates', () => {
  const baseField = (id: number, name: string): Field => ({
    id,
    type: 'text',
    name,
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
  });

  it('preserves untouched sibling elements in updateContainer and returns root on no-op', () => {
    const firstPart: ElementNode = {
      kind: 'element',
      id: 10,
      placement: { allowMultiple: false },
      definition: {
        id: 10,
        kind: 'element',
        name: 'First',
        description: '',
        identifier: 'urn:first',
        version: '0.0.1',
        children: [fieldNode(baseField(11, 'A'))],
      },
    };
    const secondPart: ElementNode = {
      kind: 'element',
      id: 20,
      placement: { allowMultiple: false },
      definition: {
        id: 20,
        kind: 'element',
        name: 'Second',
        description: '',
        identifier: 'urn:second',
        version: '0.0.1',
        children: [fieldNode(baseField(21, 'B'))],
      },
    };
    const root: ContainerDraft = {
      id: 1,
      kind: 'template',
      name: 'Root',
      description: '',
      identifier: 'urn:root',
      version: '0.0.1',
      children: [firstPart, secondPart],
    };

    const edited = updateContainer(root, 10, (container) => ({ ...container, name: 'First edited' }));
    expect(edited).not.toBe(root);
    expect(edited.children[0]).not.toBe(firstPart);
    expect(edited.children[1]).toBe(secondPart);
    expect(updateContainer(root, 999, (container) => ({ ...container, name: 'Missing' }))).toBe(root);
  });

  it('reuses field definition identity across placement-only edits', () => {
    const original = fieldNode(baseField(30, 'Title'));
    const container: ContainerDraft = {
      id: 1,
      kind: 'template',
      name: 'Root',
      description: '',
      identifier: 'urn:root',
      version: '0.0.1',
      children: [original],
    };

    const viaReplace = replaceFields(container, [{ ...fieldView(original), status: 'required', allowMultiple: true }]);
    const replacedNode = viaReplace.children[0] as FieldNode;
    expect(replacedNode.definition).toBe(original.definition);
    expect(replacedNode.placement.status).toBe('required');
    expect(replacedNode.placement.allowMultiple).toBe(true);

    const viaUpdate = updateFieldNode(original, { displayLabel: 'Shown title', minItems: 1 });
    expect(viaUpdate.definition).toBe(original.definition);
    expect(viaUpdate.placement.displayLabel).toBe('Shown title');
    expect(updateFieldNode(original, { status: 'optional' })).toBe(original);
  });
});

/**
 * Restoring a session reserves the identities it already holds. These tests move the shared
 * counter, so they come last, and each reads the counter it starts from.
 */
describe('reserving session identities', () => {
  it('never moves the counter backwards', () => {
    const current = newNodeId();
    reserveNodeIds(0);
    expect(newNodeId()).toBe(current + 1);
  });

  it('continues above a restored identity', () => {
    const current = newNodeId();
    reserveNodeIds(current + 50);
    expect(newNodeId()).toBe(current + 51);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER - 999999])('refuses %s', (maximum) => {
    expect(() => reserveNodeIds(maximum)).toThrow();
  });

  it('accepts the largest identity that leaves room for new children', () => {
    const largest = Number.MAX_SAFE_INTEGER - 1000000;
    expect(() => reserveNodeIds(largest)).not.toThrow();
    expect(newNodeId()).toBe(largest + 1);
  });
});
