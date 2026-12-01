import {
  elementDisplayDescription,
  elementDisplayName,
  fieldDisplayDescription,
  fieldDisplayName,
} from './field-display-name';
import { ContainerDraft, ElementNode } from './container-draft';
import { Field } from '../models/types';

describe('field display names', () => {
  const field = { name: 'lab_id', deploymentName: 'lab_key', preferredLabel: 'Lab ID' } as Field;
  it('uses the preferred label instead of a generated name or key label', () => {
    for (const displayLabel of [undefined, '', 'lab_id', 'lab_key']) {
      expect(fieldDisplayName({ ...field, displayLabel })).toBe('Lab ID');
    }
  });
  it('retains an authored template label', () => {
    expect(fieldDisplayName({ ...field, displayLabel: 'Laboratory identifier' })).toBe('Laboratory identifier');
  });
  it('falls back to the artifact name when there is no display label', () => {
    expect(fieldDisplayName({ ...field, preferredLabel: undefined })).toBe('lab_id');
  });
});

describe('field display descriptions', () => {
  const field: Field = {
    id: 1,
    type: 'text',
    name: 'lab_id',
    deploymentName: 'lab_key',
    helpText: 'Own description',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
  };

  it("shows the field's own description where the parent repeats it, its key, or says nothing", () => {
    for (const displayDescription of [undefined, 'Own description', 'lab_key'])
      expect(fieldDisplayDescription({ ...field, displayDescription })).toBe('Own description');
  });

  it("shows the parent's authored description, an empty one included", () => {
    expect(fieldDisplayDescription({ ...field, displayDescription: 'Shown here' })).toBe('Shown here');
    expect(fieldDisplayDescription({ ...field, displayDescription: '' })).toBe('');
  });

  it('treats an empty parent description of a field without one as no override', () => {
    expect(fieldDisplayDescription({ ...field, helpText: undefined, displayDescription: '' })).toBe('');
    expect(fieldDisplayDescription({ ...field, helpText: undefined })).toBe('');
  });
});

describe('element display names and descriptions', () => {
  const definition: ContainerDraft = {
    id: 1,
    kind: 'element',
    name: 'Sample',
    description: 'Own description',
    identifier: '',
    version: '0.0.1',
    children: [],
  };
  const element = (placement: Partial<ElementNode['placement']>): ElementNode => ({
    kind: 'element',
    id: 1,
    definition,
    placement: { deploymentName: 'sample_key', allowMultiple: false, ...placement },
  });

  it("shows the element's own name where the parent repeats it, its key, or says nothing", () => {
    for (const displayLabel of [undefined, '', 'Sample', 'sample_key'])
      expect(elementDisplayName(element({ displayLabel }))).toBe('Sample');
    expect(elementDisplayName(element({ displayLabel: 'Specimen' }))).toBe('Specimen');
  });

  it("shows the element's own description where the parent repeats it, its key, or says nothing", () => {
    for (const displayDescription of [undefined, 'Own description', 'sample_key'])
      expect(elementDisplayDescription(element({ displayDescription }))).toBe('Own description');
    expect(elementDisplayDescription(element({ displayDescription: 'Shown here' }))).toBe('Shown here');
    expect(elementDisplayDescription(element({ displayDescription: '' }))).toBe('');
  });
});
