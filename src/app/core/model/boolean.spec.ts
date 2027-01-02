import { Field } from '../models/types';
import {
  fieldToJson,
  readField,
  undescribedFieldToJson,
  buildContainer,
  newContainer,
  readContainer,
} from './cedar-template';
import { templateToYaml } from './cedar-model/template-yaml.testing';
import { fieldNode } from './container-draft';
import { editorPreview } from './cee-preview';
import { PLACEMENTS } from './field-placements.testing';

const field: Field = {
  id: 1,
  type: 'boolean',
  name: 'Frozen',
  helpText: 'Was the specimen frozen?',
  preferredLabel: 'Frozen before extraction',
  status: 'required',
  propertyIri: 'urn:test:value',
  allowMultiple: true,
  options: [],
  defaultValue: { kind: 'boolean', value: false },
};
const ref = {
  id: 'https://repo.metadatacenter.org/value-constraints/50000000-0000-4000-8000-000000000042',
  version: '1.2.2',
};
const bound = { ...field, valueConstraintBinding: { ...ref, fieldType: 'boolean' } };

it.each(PLACEMENTS)('keeps Boolean defaults, labels and pins at $name', (placement) => {
  for (const candidate of [field, bound]) {
    expect(placement.write(candidate)['schema:schemaVersion']).toBe(candidate === bound ? '1.7.0' : '1.6.0');
    for (const form of placement.forms) {
      // External reference-only YAML needs the published definition before import.
      if (form === 'yaml' && candidate === bound) continue;
      const restored = placement.roundTrip(candidate, form);
      expect(restored).toMatchObject({
        type: 'boolean',
        defaultValue: field.defaultValue,
        preferredLabel: field.preferredLabel,
        helpText: field.helpText,
      });
      expect(restored.valueConstraintBinding).toEqual(candidate.valueConstraintBinding);
      if (placement.parent) expect(restored).toMatchObject({ status: 'required', allowMultiple: true });
    }
  }
});

it('exports a Boolean pin without duplicating its rules or losing the local default', () => {
  const root = newContainer('template', 'Study');
  root.children.push(fieldNode(bound));
  const yaml = templateToYaml(buildContainer(root));
  expect(yaml).toContain('type: boolean-field');
  expect(yaml).toContain('default: false');
  expect(yaml).toContain(ref.id);
  expect(yaml).toContain(ref.version);
  expect(yaml).not.toContain('datatype:');
  expect(() => readContainer(yaml)).toThrow(/constraint/i);
});

it('keeps the typed schema and native No through a bound question edit and CEE preview', () => {
  const opened = readField(JSON.stringify(fieldToJson(bound)));
  const edited = { ...opened, preferredLabel: 'Revised question', helpText: 'New description' };
  expect(editorPreview(undescribedFieldToJson(edited))).toMatchObject({
    _ui: { inputType: 'boolean' },
    _valueConstraints: { booleanType: 'xsd:boolean', defaultValue: false },
    _valueConstraintRef: ref,
    properties: { '@value': { type: ['boolean', 'null'] } },
    required: ['@value', '@type'],
  });
  expect(readField(JSON.stringify(fieldToJson(edited)))).toMatchObject({
    name: field.name,
    preferredLabel: edited.preferredLabel,
    helpText: edited.helpText,
    valueConstraintBinding: bound.valueConstraintBinding,
  });
});

it.each([null, 0, 1, 'false', 'true', 'No', ''])('rejects a malformed Boolean default %j', (defaultValue) => {
  for (const candidate of [field, bound]) {
    const json = fieldToJson(candidate);
    expect(() =>
      readField(
        JSON.stringify({
          ...json,
          _valueConstraints: { booleanType: 'xsd:boolean', requiredValue: false, defaultValue },
        }),
      ),
    ).toThrow();
  }
});

it('keeps text, numeric zero and checkbox defaults distinct', () => {
  const controls: Field[] = [
    { ...field, type: 'text', defaultValue: { kind: 'literal', value: 'false' } },
    { ...field, type: 'number', defaultValue: { kind: 'number', value: 0 } },
    { ...field, type: 'checkboxes', options: ['Yes', 'No'], defaultValue: { kind: 'none' } },
  ];
  for (const control of controls) {
    const json = fieldToJson(control);
    expect(json['_valueConstraints']).not.toHaveProperty('booleanType');
    expect(readField(JSON.stringify(json)).defaultValue).toEqual(control.defaultValue);
  }
});

it('edits requiredness and all default states independently on a bound field', () => {
  const placement = PLACEMENTS.find((p) => p.parent === 'template')!;
  for (const status of ['required', 'optional'] as const) {
    for (const value of [true, false, null]) {
      const edited: Field = {
        ...bound,
        status,
        defaultValue: value === null ? { kind: 'none' } : { kind: 'boolean', value },
      };
      expect(placement.roundTrip(edited, 'json')).toMatchObject({
        status,
        defaultValue: edited.defaultValue,
        valueConstraintBinding: bound.valueConstraintBinding,
      });
      const rules = fieldToJson(edited)['_valueConstraints'];
      if (value === null) expect(rules).not.toHaveProperty('defaultValue');
      else expect(rules).toHaveProperty('defaultValue', value);
    }
  }
});
