import { describe, expect, it } from 'vitest';
import { annotationError } from './annotations';

describe('annotation rows', () => {
  it('accepts named literal and IRI rows', () => {
    expect(
      annotationError([
        { name: 'note', kind: 'literal', value: 'Free text' },
        { name: 'source', kind: 'iri', value: 'https://example.org/source' },
      ]),
    ).toBeNull();
  });

  it.each([
    ['a blank name', [{ name: ' ', kind: 'literal', value: 'x' }], 'annotations.nameRequired'],
    [
      'a repeated name',
      [
        { name: 'note', kind: 'literal', value: 'x' },
        { name: 'note', kind: 'literal', value: 'y' },
      ],
      'annotations.nameUnique',
    ],
    ['a blank value', [{ name: 'note', kind: 'literal', value: ' ' }], 'annotations.valueRequired'],
    [
      'an IRI row holding a relative reference',
      [{ name: 'source', kind: 'iri', value: 'source' }],
      'annotations.valueIri',
    ],
  ] as const)('refuses %s', (_name, rows, key) => {
    expect(annotationError([...rows])?.key).toBe(key);
  });
});
