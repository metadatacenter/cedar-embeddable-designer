import { describe, expect, it } from 'vitest';
import { ContainerDraft, fieldNode, flatView, newNodeId, reserveNodeIds } from './container-draft';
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
