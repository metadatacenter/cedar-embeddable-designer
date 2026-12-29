import { describe, expect, it } from 'vitest';
import { annotationError } from './annotations';

const NOTE = 'https://example.org/note';
const SOURCE = 'https://example.org/source';

describe('annotation rows', () => {
  it('accepts literal and IRI rows named by absolute IRIs', () => {
    expect(
      annotationError([
        { name: NOTE, kind: 'literal', value: 'Free text' },
        { name: SOURCE, kind: 'iri', value: 'https://example.org/value' },
        { name: 'urn:note', kind: 'literal', value: 'Free text' },
      ]),
    ).toBeNull();
  });

  it.each([
    ['a blank name', [{ name: ' ', kind: 'literal', value: 'x' }], 'annotations.nameRequired'],
    [
      'a repeated name',
      [
        { name: NOTE, kind: 'literal', value: 'x' },
        { name: NOTE, kind: 'literal', value: 'y' },
      ],
      'annotations.nameUnique',
    ],
    ['a blank value', [{ name: NOTE, kind: 'literal', value: ' ' }], 'annotations.valueRequired'],
    [
      'an IRI row holding a relative reference',
      [{ name: SOURCE, kind: 'iri', value: 'source' }],
      'annotations.valueIri',
    ],
    [
      'a later row whose name is not an IRI',
      [
        { name: NOTE, kind: 'literal', value: 'x' },
        { name: 'source', kind: 'iri', value: 'https://example.org/value' },
      ],
      'annotations.nameIri',
    ],
  ] as const)('refuses %s', (_name, rows, key) => {
    expect(annotationError([...rows])?.key).toBe(key);
  });

  for (const kind of ['literal', 'iri'] as const)
    it.each([
      'note',
      'rdfs:comment',
      'ex:note',
      '_:b0',
      'relative/path',
      '#note',
      '//example.org/note',
      'https://',
      'urn:',
      'https://exa mple.org/note',
    ])(`refuses the ${kind} row name %j, which is not an absolute IRI`, (name) => {
      expect(annotationError([{ name, kind, value: 'https://example.org/value' }])?.key).toBe('annotations.nameIri');
    });
});
