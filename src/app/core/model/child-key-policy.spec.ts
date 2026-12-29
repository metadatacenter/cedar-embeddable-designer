import { LocalizedError } from '../../i18n/messages';
import { KeyedChild, childKeyError, childKeys, deploymentKeys, freshChildKey, keyedChild } from './child-key-policy';
import { ContainerDraft, fieldNode, newNodeId } from './container-draft';
import { Field } from '../models/types';

describe('serialized child keys', () => {
  it('rejects metadata and unsafe object keys', () => {
    for (const key of ['', '  ', '@id', '@context', 'schema:name', '__proto__', 'constructor', 'prototype', 'bad\nkey'])
      expect(childKeyError(key)).not.toBeNull();
  });
  it('allows ordinary schema keywords and YAML scalar spellings', () => {
    for (const key of ['type', 'properties', 'required', 'name', 'true', 'null', 'yes', '2026-09-21'])
      expect(childKeyError(key)).toBeNull();
  });
  it('protects the YAML envelope only for attribute-value group keys', () => {
    for (const key of ['type', 'name', 'children', 'id', 'annotations']) {
      expect(childKeyError(key, true)).not.toBeNull();
      expect(childKeyError(key)).toBeNull();
    }
  });
  it('protects nested and standalone element metadata', () => {
    for (const key of ['type', 'id', 'children', 'name', 'description', 'createdOn', 'annotations'])
      expect(childKeyError(key, true, undefined, 'element')).not.toBeNull();
    for (const key of ['isBasedOn', 'derivedFrom']) {
      expect(childKeyError(key, true, undefined, 'element')).toBeNull();
      expect(childKeyError(key, true, undefined, 'template')).not.toBeNull();
    }
  });
});

const child = (name: string, overrides: Partial<KeyedChild> = {}): KeyedChild => ({
  name,
  kind: 'field',
  attributeValue: false,
  ...overrides,
});

/**
 * Every key the designer derives comes from one of two forms, and both apply the policy for the
 * parent the child sits in. Fresh keys are what the designer chooses for a new, renamed or imported
 * child; kept keys are what a child holds before it has a key of its own.
 */
describe('derived child keys', () => {
  it('chooses a fresh key in lower case, past taken and refused keys, falling back to the kind', () => {
    const none = () => false;
    expect(freshChildKey('Sample.ID', child(''), 'template', none)).toBe('sample_id');
    expect(childKeyError('Sample.ID', false, (key) => key)).toBe('validation.key.period');
    expect(deploymentKeys([child('Name', { deploymentName: 'old.key' })], 'template')).toEqual(['old.key']);
    expect(freshChildKey('Sample ID', child(''), 'template', none)).toBe('sample_id');
    expect(freshChildKey('Sample', child(''), 'template', (key) => key === 'sample')).toBe('sample_2');
    expect(freshChildKey('@id', child(''), 'template', none)).toBe('field');
    expect(freshChildKey('@id', child('', { kind: 'element' }), 'template', none)).toBe('element');
    expect(freshChildKey('', child('', { kind: 'element' }), 'template', none)).toBe('element');
    expect(freshChildKey('schema:name', child(''), 'template', none)).toBe('schema:name_2');
    expect(freshChildKey('name', child('', { attributeValue: true }), 'template', none)).toBe('name_2');
    expect(freshChildKey('annotations', child('', { attributeValue: true }), 'element', none)).toBe('annotations_2');
    expect(freshChildKey('annotations', child('', { attributeValue: true }), 'template', none)).toBe('annotations_2');
    expect(freshChildKey('isBasedOn', child('', { attributeValue: true }), 'element', none)).toBe('isbasedon');
  });

  it('keeps a usable name as written, and derives a key for a name the policy refuses', () => {
    expect(childKeys([child('Sample ID'), child('Sample ID'), child('')], 'template')).toEqual([
      'Sample ID',
      'Sample ID_2',
      'field',
    ]);
    expect(childKeys([child('@id'), child('@id', { kind: 'element' })], 'template')).toEqual(['field', 'element']);
    expect(childKeys([child('name', { attributeValue: true }), child('name')], 'template')).toEqual(['name_2', 'name']);
  });

  it("keeps a key of the child's own, and derives no key a sibling already holds", () => {
    expect(childKeys([child('Taken'), child('Other', { deploymentName: 'Taken' })], 'template')).toEqual([
      'Taken_2',
      'Taken',
    ]);
  });

  it('refuses a parent whose own keys are blank or repeated only in the strict form', () => {
    const blank = [child('A', { deploymentName: ' ' })];
    const repeated = [child('A', { deploymentName: 'a' }), child('B', { deploymentName: 'a' })];
    expect(() => deploymentKeys(blank, 'template')).toThrow();
    expect(() => deploymentKeys(repeated, 'template')).toThrow();
    expect(childKeys(blank, 'template')).toEqual([' ']);
    expect(childKeys(repeated, 'template')).toEqual(['a', 'a']);
  });
});

it('uses model blankness and preserves Unicode key spelling', () => {
  for (const key of ['\u001c', '\u001d', '\u001e', '\u001f']) expect(childKeyError(key)).not.toBeNull();
  for (const key of ['\u00a0', '\u2007', '\u202f', '\ufeff', 'é', 'e\u0301']) {
    expect(childKeyError(key)).toBeNull();
    expect(deploymentKeys([child('Name', { deploymentName: key })], 'template')).toEqual([key]);
  }
});

/** Renders a message as its key, so a test reads which rule refused the key. */
const ruleOf = (key: string): string => key;

describe('the rule that refuses a key', () => {
  it('names the rule each unusable key breaks', () => {
    expect(childKeyError('', false, ruleOf)).toBe('validation.key.required');
    for (const key of ['__proto__', 'prototype', 'constructor'])
      expect(childKeyError(key, false, ruleOf)).toBe('validation.key.objectInternals');
    expect(childKeyError('@id', false, ruleOf)).toBe('validation.key.cedarMetadata');
    for (const key of ['a\u0000b', 'a\u001fb', 'a\u007fb'])
      expect(childKeyError(key, false, ruleOf)).toBe('validation.key.controlCharacters');
    expect(childKeyError('name', true, ruleOf)).toBe('validation.key.yamlMetadata');
    expect(childKeyError('a\u0080b', false, ruleOf)).toBeNull();
  });

  it('refuses blank and repeated own keys with their own rules', () => {
    const rule = (children: KeyedChild[]): string | null => {
      try {
        deploymentKeys(children, 'template');
        return null;
      } catch (error) {
        return error instanceof LocalizedError ? error.text.key : String(error);
      }
    };
    expect(rule([child('A', { deploymentName: ' ' })])).toBe('validation.key.required');
    expect(rule([child('A', { deploymentName: 'a' }), child('B', { deploymentName: 'a' })])).toBe(
      'validation.key.duplicate',
    );
  });
});

describe('fresh keys from awkward names', () => {
  it('collapses a run of white space into one underscore', () => {
    expect(freshChildKey('Sample \t\n ID', child(''), 'template', () => false)).toBe('sample_id');
  });

  it('counts suffixes upward past every taken key', () => {
    const taken = new Set(['sample', 'sample_2']);
    expect(freshChildKey('Sample', child(''), 'template', (key) => taken.has(key))).toBe('sample_3');
  });

  it('falls back to the kind for a name holding a delete character', () => {
    expect(freshChildKey('a\u007fb', child(''), 'template', () => false)).toBe('field');
  });
});

describe('a child as the key policy sees it', () => {
  it('marks only an attribute-value field as one', () => {
    const base: Pick<Field, 'status' | 'options' | 'defaultValue' | 'allowMultiple'> = {
      status: 'optional',
      options: [],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    };
    const attribute = fieldNode({ ...base, id: 1, type: 'attributeValue', name: 'Extra' });
    const text = fieldNode({ ...base, id: 2, type: 'text', name: 'Plain', deploymentName: 'plain' });
    const definition: ContainerDraft = {
      id: newNodeId(),
      kind: 'element',
      name: 'Part',
      description: '',
      identifier: '',
      version: '0.0.1',
      children: [],
    };
    expect(keyedChild(attribute)).toEqual({
      name: 'Extra',
      deploymentName: undefined,
      kind: 'field',
      attributeValue: true,
    });
    expect(keyedChild(text)).toEqual({ name: 'Plain', deploymentName: 'plain', kind: 'field', attributeValue: false });
    expect(keyedChild({ kind: 'element', id: definition.id, definition, placement: { allowMultiple: false } })).toEqual(
      { name: 'Part', deploymentName: undefined, kind: 'element', attributeValue: false },
    );
  });
});
