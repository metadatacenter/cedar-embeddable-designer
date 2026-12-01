import { describe, expect, it } from 'vitest';
import { recoveryDocument } from './recovery-document';

/** A recovered document as storage holds it: plain data, before any live session sees it. */
type Data = Record<string, unknown>;

function fieldChild(id: number, overrides: Data = {}, definition: Data = {}): Data {
  return {
    kind: 'field',
    id,
    placement: {},
    definition: { type: 'text', name: `Field ${id}`, options: [], ...definition },
    ...overrides,
  };
}

function container(id: number, children: Data[], overrides: Data = {}): Data {
  return {
    id,
    kind: 'template',
    name: 'Study',
    description: '',
    identifier: 'urn:study',
    version: '0.0.1',
    children,
    ...overrides,
  };
}

function elementChild(id: number, children: Data[], definition: Data = {}): Data {
  return {
    kind: 'element',
    id,
    placement: {},
    definition: container(id, children, { kind: 'element', ...definition }),
  };
}

describe('recovered documents', () => {
  it('accepts a well-formed document and reports its largest session identity', () => {
    const document = container(5, [fieldChild(9), elementChild(30, [fieldChild(12)]), fieldChild(7)]);
    expect(recoveryDocument(document)).toEqual({ document, maximumId: 30 });
  });

  it('accepts the smallest identity and the largest it leaves room above', () => {
    expect(recoveryDocument(container(0, [])).maximumId).toBe(0);
    const largest = Number.MAX_SAFE_INTEGER - 1000000;
    expect(recoveryDocument(container(largest, [])).maximumId).toBe(largest);
  });

  it.each([
    ['a missing document', null],
    ['an array', []],
    ['a text identity', container(1, [], { id: '1' })],
    ['a fractional identity', container(1.5, [])],
    ['a negative identity', container(-1, [])],
    ['an identity without room above it', container(Number.MAX_SAFE_INTEGER - 999999, [])],
    ['a repeated identity', container(1, [fieldChild(2), fieldChild(2)])],
    ['a child repeating the root identity', container(1, [fieldChild(1)])],
    ['an unknown container kind', container(1, [], { kind: 'field' })],
    ['a name that is not text', container(1, [], { name: 1 })],
    ['a description that is not text', container(1, [], { description: null })],
    ['an identifier that is not text', container(1, [], { identifier: undefined })],
    ['a version that is not text', container(1, [], { version: 1 })],
    ['children that are not a list', container(1, [], { children: {} })],
    ['a child that is not an object', { ...container(1, []), children: [[]] }],
    ['a child without a placement', container(1, [fieldChild(2, { placement: null })])],
    ['a child without a definition', container(1, [fieldChild(2, { definition: 'x' })])],
    ['an element whose definition has another identity', container(1, [elementChild(2, [], { id: 3 })])],
    ['an element whose definition is malformed', container(1, [elementChild(2, [], { children: null })])],
    ['an unknown child kind', container(1, [fieldChild(2, { kind: 'other' })])],
    ['an unknown field type', container(1, [fieldChild(2, {}, { type: 'hologram' })])],
    ['an inherited property as a field type', container(1, [fieldChild(2, {}, { type: 'toString' })])],
    ['a field name that is not text', container(1, [fieldChild(2, {}, { name: null })])],
    ['options that are not a list', container(1, [fieldChild(2, {}, { options: 'A' })])],
    ['a malformed field inside an element', container(1, [elementChild(2, [fieldChild(3, {}, { options: null })])])],
  ])('refuses %s', (_name, document) => {
    expect(() => recoveryDocument(document)).toThrow();
  });
});
