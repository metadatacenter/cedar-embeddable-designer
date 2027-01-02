/**
 * Compact YAML, refused.
 *
 * The compact form omits `status`, `version`, `modelVersion` and every child's property IRI. The
 * model libraries read it in compact mode, where the artifact becomes a draft at version 0.0.1.
 * An author who opened a published template that way would edit something other than what is stored,
 * so the designer takes the full form alone.
 *
 * The refusal is phrased for whoever opened the file. The model library's own message says that a
 * compact reader "has to be asked for", which an author cannot do.
 */
import { describe, expect, it } from 'vitest';
import { CedarWriters } from 'cedar-model-typescript-library';
import { buildTemplate, newFieldIdentity, readField, readTemplate } from './cedar-template';
import { templateToYaml } from './cedar-model/template-yaml.testing';
import { Field } from '../models/types';

const field = (overrides: Partial<Field> = {}): Field => ({
  id: 1,
  type: 'text',
  name: 'F',
  status: 'required',
  options: [],
  defaultValue: { kind: 'literal', value: 'x' },
  allowMultiple: false,
  ...newFieldIdentity(),
  ...overrides,
});

const template = () =>
  buildTemplate({
    name: 'Study',
    description: 'A study',
    identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    version: '0.0.1',
    fields: [field()],
  });

const compactTemplate = () => CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(template(), true);

const compactField = () => {
  const built = template().getField('F')!;
  return CedarWriters.yaml().getStrict().getFieldWriterForField(built).getAsYamlString(built, true);
};

describe('the compact form', () => {
  /** What makes it incomplete, stated against the two documents rather than asserted. */
  it('leaves out the values the full form states', () => {
    const compact = compactTemplate();
    const full = templateToYaml(template());

    for (const key of ['status', 'version', 'modelVersion']) {
      expect(full, `the full form states ${key}`).toContain(`${key}:`);
      expect(compact, `the compact form omits ${key}`).not.toContain(`${key}:`);
    }
  });

  it('is refused as a template, in words for whoever opened it', () => {
    expect(() => readTemplate(compactTemplate())).toThrow(/compact YAML/);
    expect(() => readTemplate(compactTemplate())).toThrow(/Open the full YAML or the JSON instead/);
  });

  it('is refused as a field, for the same reason', () => {
    expect(() => readField(compactField())).toThrow(/compact YAML/);
    expect(() => readField(compactField())).toThrow(/Open the full YAML or the JSON instead/);
  });

  /** The refusal has to be specific, or it is just a reader that rejects YAML. */
  it('does not refuse the full form', () => {
    expect(() => readTemplate(templateToYaml(template()))).not.toThrow();
  });
});
