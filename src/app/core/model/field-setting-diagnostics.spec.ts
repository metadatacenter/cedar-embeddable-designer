/**
 * Which diagnostic a refused field setting raises.
 *
 * The shared value policy decides whether a field's numeric, text, media and occurrence settings
 * hold together. The designer then names the one setting to fix. Its checks run in a fixed order.
 * A value out of range for its type is reported before a decimal-places rule it also breaks, and a
 * default outside the bounds is reported as such rather than as a generic invalid default. Each
 * case is one such choice, read as the message key the failure carries rather than as English text.
 */
import { describe, expect, it } from 'vitest';
import { Template } from 'cedar-model-typescript-library';
import { LocalizedError } from '../../i18n/messages';
import { Field, FieldDefaultValue, NumericSettings } from '../models/types';
import {
  DesignerTemplate,
  buildTemplate,
  choiceDefaultConflict,
  defaultValueFailure,
  fieldArtifactMetadata,
  fieldToJson,
  newFieldIdentity,
  readTemplate,
  templateToJson,
  toDesignerTemplate,
} from './cedar-template';

function field(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Field',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    ...overrides,
  };
}

function templateOf(...fields: Field[]): DesignerTemplate {
  return {
    name: 'Study',
    description: '',
    identifier: 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    version: '0.0.1',
    fields,
  };
}

/** The key of a failure, with its parameters, or null when the value is accepted. */
function failureOf(error: unknown): { key: string; params: unknown } | null {
  if (error === null) return null;
  if (!(error instanceof LocalizedError)) throw new Error(`expected a localized failure, got ${String(error)}`);
  return { key: error.text.key, params: error.text.params };
}

function buildFailure(state: DesignerTemplate): { key: string; params: unknown; cause: unknown } | null {
  try {
    buildTemplate(state);
    return null;
  } catch (error) {
    if (!(error instanceof LocalizedError)) throw error;
    return { key: error.text.key, params: error.text.params, cause: failureOf(error.cause ?? null) };
  }
}

function numeric(settings: Partial<NumericSettings>, value: number | string | null = null) {
  const numericField = field({
    type: 'number',
    numeric: { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null, ...settings },
  });
  const defaultValue: FieldDefaultValue = value === null ? { kind: 'none' } : { kind: 'number', value };
  return failureOf(defaultValueFailure(numericField, defaultValue));
}

const minimum = { key: 'errors.numeric.minimumValue' };
const defaultLabel = { key: 'errors.numeric.defaultValue' };

describe('numeric settings', () => {
  it('accepts consistent settings', () => {
    expect(numeric({ type: 'xsd:byte', min: -128, max: 127 })).toBeNull();
    expect(numeric({ min: 5, max: 5 })).toBeNull();
    expect(numeric({ min: 0, max: 10 }, 10)).toBeNull();
    expect(numeric({ decimalPlaces: 0 })).toBeNull();
    expect(numeric({ type: 'xsd:int', decimalPlaces: 0 })).toBeNull();
    expect(numeric({ min: 1.25, decimalPlaces: 2 })).toBeNull();
    expect(numeric({ type: 'xsd:float', min: 0 })).toBeNull();
    expect(numeric({ type: 'xsd:float', max: '3.4028234663852886e38' })).toBeNull();
    expect(numeric({ type: 'xsd:float', min: '1.401298464324817e-45' })).toBeNull();
  });

  it('names a datatype the model does not offer', () => {
    expect(numeric({ type: 'xsd:bogus' })).toEqual({ key: 'errors.numeric.datatype', params: undefined });
  });

  it('names an infinite bound, or one that is not a number, as not a valid number', () => {
    expect(numeric({ min: 'Infinity' })).toEqual({ key: 'errors.numeric.infinite', params: { label: minimum } });
    expect(numeric({ min: 'abc' })).toEqual({ key: 'errors.numeric.infinite', params: { label: minimum } });
  });

  it("states an integer type's own range, and the safe-integer range for an unsafe integer", () => {
    const int = { key: 'errors.numeric.range', params: { min: '-2147483648', max: '2147483647' } };
    expect(numeric({ type: 'xsd:int', min: 2147483648 })).toEqual(int);
    expect(numeric({ type: 'xsd:int', min: -2147483649 })).toEqual(int);
    expect(numeric({ type: 'xsd:int' }, 2147483648)).toEqual(int);
    expect(numeric({ type: 'xsd:byte', max: 128 })).toEqual({
      key: 'errors.numeric.range',
      params: { min: '-128', max: '127' },
    });
    expect(numeric({ type: 'xsd:long', min: '9223372036854775808' })).toEqual({
      key: 'errors.numeric.range',
      params: { min: '-9223372036854775808', max: '9223372036854775807' },
    });
    const safe = {
      key: 'errors.numeric.range',
      params: { min: String(Number.MIN_SAFE_INTEGER), max: String(Number.MAX_SAFE_INTEGER) },
    };
    expect(numeric({ type: 'xsd:long', min: 2 ** 53 + 2 })).toEqual(safe);
    expect(numeric({ type: 'xsd:int' }, 2 ** 53 + 2)).toEqual(safe);
  });

  it('accepts the bounds of an integer range and reports the decimal places it also sets', () => {
    expect(numeric({ type: 'xsd:int', min: -2147483648, max: 2147483647, decimalPlaces: 1 })).toEqual({
      key: 'errors.numeric.decimalPlacesInteger',
      params: { type: 'int' },
    });
  });

  it('names a fractional bound or default on an integer type', () => {
    expect(numeric({ type: 'xsd:int', min: 1.5 })).toEqual({
      key: 'errors.numeric.integerOnly',
      params: { label: minimum, type: 'int' },
    });
    expect(numeric({ type: 'xsd:int', min: 0, max: 10 }, 2.5)).toEqual({
      key: 'errors.numeric.integerOnly',
      params: { label: defaultLabel, type: 'int' },
    });
  });

  it('names a float bound beyond the float range, at either end', () => {
    expect(numeric({ type: 'xsd:float', min: '3.5e38' })?.key).toBe('errors.numeric.floatRange');
    expect(numeric({ type: 'xsd:float', min: '-3.5e38' })?.key).toBe('errors.numeric.floatRange');
    expect(numeric({ type: 'xsd:float', min: '1e-46' })?.key).toBe('errors.numeric.floatTooSmall');
  });

  it('reports a float bound at the edge of its range as inside it', () => {
    expect(numeric({ type: 'xsd:float', min: '3.4028234663852886e38', max: 0 })?.key).toBe(
      'errors.numeric.minAboveMax',
    );
    expect(numeric({ type: 'xsd:float', min: '1.401298464324817e-45', max: 0 })?.key).toBe(
      'errors.numeric.minAboveMax',
    );
    expect(numeric({ type: 'xsd:float', min: 0, max: -1 })?.key).toBe('errors.numeric.minAboveMax');
  });

  it('allows equal bounds and reports the next setting at fault', () => {
    expect(numeric({ min: 6, max: 5 })?.key).toBe('errors.numeric.minAboveMax');
    expect(numeric({ min: 5, max: 5, decimalPlaces: -1 })?.key).toBe('errors.numeric.decimalPlacesNegative');
  });

  it('refuses negative or fractional decimal places', () => {
    expect(numeric({ decimalPlaces: -1 })?.key).toBe('errors.numeric.decimalPlacesNegative');
    expect(numeric({ decimalPlaces: 1.5 })?.key).toBe('errors.numeric.decimalPlacesNegative');
  });

  it('counts decimal places against the declared number, zero included', () => {
    expect(numeric({ min: 1.255, decimalPlaces: 2 })).toEqual({
      key: 'errors.numeric.tooManyPlaces.other',
      params: { label: minimum, count: '2' },
    });
    expect(numeric({ decimalPlaces: 2 }, 1.255)).toEqual({
      key: 'errors.numeric.tooManyPlaces.other',
      params: { label: defaultLabel, count: '2' },
    });
    expect(numeric({ min: 1.5, decimalPlaces: 0 })).toEqual({
      key: 'errors.numeric.tooManyPlaces.other',
      params: { label: minimum, count: '0' },
    });
    expect(numeric({ min: 1.25, max: 10, decimalPlaces: 2 }, 11)?.key).toBe('errors.numeric.defaultOutsideRange');
  });

  it('names a default outside the bounds on either side', () => {
    expect(numeric({ min: 0, max: 10 }, 11)?.key).toBe('errors.numeric.defaultOutsideRange');
    expect(numeric({ min: 0, max: 10 }, -1)?.key).toBe('errors.numeric.defaultOutsideRange');
    expect(numeric({ type: 'xsd:int', min: 0, max: 10, decimalPlaces: 0 }, 11)?.key).toBe(
      'errors.numeric.defaultOutsideRange',
    );
    expect(numeric({ type: 'xsd:int', min: 0, max: 10 }, 11)?.key).toBe('errors.numeric.defaultOutsideRange');
  });
});

describe('text settings', () => {
  const text = (minLength: number | null, maxLength: number | null, value?: string) =>
    failureOf(
      defaultValueFailure(
        field({ textConstraints: { minLength, maxLength, regex: null } }),
        value === undefined ? { kind: 'none' } : { kind: 'literal', value },
      ),
    );

  it('refuses lengths that are negative, fractional or crossed', () => {
    for (const [minLength, maxLength] of [
      [-1, null],
      [1.5, null],
      [3, 2],
    ] as const)
      expect(text(minLength, maxLength)?.key).toBe('errors.text.lengths');
  });

  it('names a default shorter or longer than the lengths allow, with the length it breaks', () => {
    expect(text(2, 4, 'a')).toEqual({ key: 'errors.text.defaultTooShort.other', params: { count: '2' } });
    expect(text(2, null, 'a')).toEqual({ key: 'errors.text.defaultTooShort.other', params: { count: '2' } });
    expect(text(2, 4, 'abcde')).toEqual({ key: 'errors.text.defaultTooLong.other', params: { count: '4' } });
    expect(text(null, 2, 'abc')).toEqual({ key: 'errors.text.defaultTooLong.other', params: { count: '2' } });
    expect(text(2, 4, 'abc')).toBeNull();
  });
});

describe('media dimensions', () => {
  const image = (width: number | null, height: number | null) =>
    failureOf(
      defaultValueFailure(field({ type: 'image', content: 'https://example.org/a.png', width, height }), {
        kind: 'none',
      }),
    );

  it('refuses a dimension that is not a positive integer', () => {
    for (const [width, height] of [
      [0, 10],
      [10, 0],
      [-1, 10],
      [1.5, 10],
    ] as const)
      expect(image(width, height)?.key).toBe('errors.media.dimensions');
    expect(image(1, 1)).toBeNull();
    expect(image(null, null)).toBeNull();
  });
});

describe('occurrence ranges', () => {
  const occurrences = (minItems: number | null, maxItems: number | null, allowMultiple: boolean, type = 'text') =>
    templateOf(field({ type, allowMultiple, minItems, maxItems }));

  it('refuses a range that is negative, fractional, crossed or beyond a 32-bit integer', () => {
    for (const [minItems, maxItems] of [
      [-1, null],
      [null, -1],
      [1.5, null],
      [3, 2],
    ] as const)
      expect(buildFailure(occurrences(minItems, maxItems, true))?.key).toBe('errors.occurrences.range');
    expect(buildFailure(occurrences(null, 2147483648, true))?.key).toBe('errors.occurrences.tooLarge');
    expect(buildFailure(occurrences(-1, null, false, 'checkboxes'))?.key).toBe('errors.occurrences.range');
  });

  /** The written property of the template's one field: an array for a repeated field. */
  const property = (state: DesignerTemplate): Record<string, unknown> => {
    const properties: unknown = templateToJson(buildTemplate(state))['properties'];
    const written = properties && typeof properties === 'object' ? Object.entries(properties) : [];
    const entry = written.find(([name]) => name === 'Field')?.[1];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('no written field');
    return { ...entry };
  };

  it('writes the largest 32-bit range and leaves out the range of a single field', () => {
    expect(property(occurrences(null, 2147483647, true))).toMatchObject({ type: 'array', maxItems: 2147483647 });
    const single = property(occurrences(2, 5, false));
    expect(single['type']).toBe('object');
    expect(single).not.toHaveProperty('minItems');
    expect(single).not.toHaveProperty('maxItems');
  });

  it('refuses a required attribute and allows an optional one', () => {
    expect(buildFailure(occurrences(1, null, true, 'attributeValue'))?.key).toBe(
      'errors.occurrences.attributeValueMinimum',
    );
    expect(buildFailure(occurrences(0, null, true, 'attributeValue'))).toBeNull();
  });
});

describe('defaults refused when a whole template is written', () => {
  it('names the field and keeps the format failure as the cause', () => {
    const failure = buildFailure(
      templateOf(field({ type: 'email', name: 'Contact', defaultValue: { kind: 'literal', value: 'nobody' } })),
    );
    expect(failure).toMatchObject({
      key: 'errors.namedField',
      params: { name: 'Contact' },
      cause: { key: 'defaultValue.invalidEmail' },
    });
  });

  it('names a field without a name as an unnamed field', () => {
    const failure = buildFailure(
      templateOf(field({ type: 'email', name: ' ', defaultValue: { kind: 'literal', value: 'nobody' } })),
    );
    expect(failure).toMatchObject({ params: { name: { key: 'common.anUnnamedField' } } });
  });
});

describe('what a field states about itself when it is written', () => {
  it('states the value recommendation and the hidden flag as off when the field leaves them unset', () => {
    const template = buildTemplate(
      templateOf(field({ name: 'Plain' }), field({ id: 2, type: 'pageBreak', name: 'Break' })),
    );
    const [plain, pageBreak] = toDesignerTemplate(readTemplate(JSON.stringify(templateToJson(template)))).fields;
    expect(plain.valueRecommendationEnabled).toBe(false);
    expect(plain.hidden).toBe(false);
    expect(pageBreak.hidden).toBe(false);
  });

  it('writes a published field exactly as it was published', () => {
    const published = field({ name: 'Published', ...newFieldIdentity() });
    const definition = JSON.stringify(fieldToJson(published));
    const renamed = field({ name: 'Renamed', helpText: 'Changed', publishedDefinition: definition });
    expect(JSON.stringify(fieldToJson(renamed))).toBe(definition);
  });

  it('derives provenance for a field that carries none of its own', () => {
    const metadata = fieldArtifactMetadata(field({ name: 'Fresh' }));
    expect(metadata.title).toBe('Fresh field schema');
  });

  it('reads a written choice default back as the same default', () => {
    const template: Template = buildTemplate(
      templateOf(field({ type: 'multipleChoice', options: ['A', 'B'], defaultValue: { kind: 'literal', value: 'B' } })),
    );
    expect(toDesignerTemplate(readTemplate(JSON.stringify(templateToJson(template)))).fields[0].defaultValue).toEqual({
      kind: 'literal',
      value: 'B',
    });
  });
});

describe('imported choice defaults', () => {
  const key = (name: string, params?: Record<string, unknown>) => `${name}${params ? JSON.stringify(params) : ''}`;

  it('lists every default missing from the options, the imported one included', () => {
    const choice = field({
      type: 'checkboxes',
      options: ['A'],
      defaultValue: { kind: 'literals', values: ['X'] },
      importedChoiceDefault: 'Y',
    });
    expect(choiceDefaultConflict(choice, key)).toBe(
      'errors.default.missingOptions{"values":"common.quoted{\\"value\\":\\"X\\"}, common.quoted{\\"value\\":\\"Y\\"}"}',
    );
  });

  it('reports an imported default that disagrees with the selected options', () => {
    const choice = field({
      type: 'checkboxes',
      options: ['A', 'B'],
      defaultValue: { kind: 'literals', values: ['A'] },
      importedChoiceDefault: 'B',
    });
    expect(choiceDefaultConflict(choice, key)).toBe('errors.default.importedConflict{"value":"B"}');
  });
});
