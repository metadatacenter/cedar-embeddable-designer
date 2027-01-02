import {
  ExactDecimal,
  FieldValuePolicy,
  IdentifierPolicy,
  JsonNode,
  Language,
  ModelCopies,
  NumericPolicy,
  Template,
  TemplateElement,
  TemplateField,
  ValidationField,
} from 'cedar-model-typescript-library';

/**
 * The rules and defaults of a field that a strict reader refuses and an author can repair.
 *
 * Every strict reader refuses a field whose rules contradict each other or whose default breaks them, as
 * Java's do: a choice default that is none of the options or that is not the selected one, a length or
 * pattern the default does not meet, more decimal places than the field allows. The designer opens such a field so that the author
 * can repair it. It takes the conflicting values out before the read and puts them on the model afterwards.
 * A JSON template, element or field whose language the reader refuses is opened the same way.
 */

/** Values held back from one field, by the names the model's value constraints give them. */
type HeldRules = Record<string, unknown>;

/** The values held back from one YAML artifact, and from the children it states, by their keys. */
export interface HeldArtifact {
  rules: HeldRules;
  children: Map<string, HeldArtifact>;
}

/** The input types that take text, as JSON and as YAML name them. */
const TEXT_TYPE = /^(textfield|textarea|email|phone-number|(text|text-area|email|phone-number)-field)$/;
const CHOICE_TYPE = /^(radio|checkbox|list|(radio|checkbox|(single|multi)-select-list)-field)$/;
const NUMERIC_TYPE = /^numeric(-field)?$/;
/** The YAML types whose answer is one option. The library's rules find the same conflict in JSON. */
const ONE_CHOICE_TYPE = /^(radio|single-select-list)-field$/;

/** Whether a YAML field that takes one option selects another than the one its default names. */
function selectsAnother(type: string, options: unknown, value: string): boolean {
  const selected = (option: { label?: unknown; selected?: unknown } | null) =>
    option?.selected === true && option.label !== value;
  return ONE_CHOICE_TYPE.test(type) && Array.isArray(options) && options.some(selected);
}

/** Whether the library's own rules find anything wrong with these settings of a field. */
function conflicts(inputType: string, rules: Record<string, unknown>): boolean {
  const stated = Object.fromEntries(Object.entries(rules).filter(([, value]) => value != null));
  const field = { _ui: { inputType }, _valueConstraints: stated } as ValidationField;
  return FieldValuePolicy.validateConfiguration(field).length + FieldValuePolicy.validateDefault(field).length > 0;
}

/** Whether a number is written with more decimal places than a field allows. A value that is no number is the reader's to refuse. */
function exceedsPlaces(value: unknown, places: number): boolean {
  try {
    return value != null && NumericPolicy.fractionalDigits(value as number) > places;
  } catch {
    return false;
  }
}

/** Whether both bounds are stated and the minimum is above the maximum, which every reader has always refused. */
function crossed(minimum: unknown, maximum: unknown): boolean {
  try {
    return minimum != null && maximum != null && NumericPolicy.compare(minimum as number, maximum as number) > 0;
  } catch {
    return false;
  }
}

/** Whether a value is a 32-bit integer, the only form of a length or a number of decimal places the readers accept. */
function isInt(value: unknown): value is number {
  return typeof value === 'number' && (value | 0) === value;
}

/** Whether a value is a number as the readers accept a bound, where a very precise one is kept exactly. */
function isNumber(value: unknown): boolean {
  return typeof value === 'number' || ExactDecimal.isExact(value);
}

/** Take out of one JSON or YAML field the values its strict reader would refuse, and return them. */
export function takeRefusedRules(field: JsonNode): HeldRules {
  const constraints = field['_valueConstraints'] as JsonNode | undefined;
  const json = !!constraints && typeof constraints === 'object';
  // JSON keeps a field's rules in a block of their own, and YAML on the field itself.
  const rules = json ? constraints : field;
  const type = String(json ? (field['_ui'] as JsonNode | undefined)?.['inputType'] : field['type']);
  const defaultKey = json ? 'defaultValue' : 'default';
  const held: HeldRules = {};
  const take = (key: string, name = key) => {
    if (rules[key] == null) return;
    held[name] = rules[key];
    delete rules[key];
  };

  if (CHOICE_TYPE.test(type)) {
    const options: unknown = rules[json ? 'literals' : 'values'];
    const value: unknown = rules[defaultKey];
    if (
      typeof value === 'string' &&
      (conflicts(type, { literals: options, defaultValue: value }) || selectsAnother(type, options, value))
    )
      take(defaultKey, 'defaultValue');
  }
  // JSON holds every field that takes text to every rule its block states, whether or not the type has the rule.
  if (
    json &&
    TEXT_TYPE.test(type) &&
    conflicts('textfield', { literals: rules['literals'], defaultValue: rules[defaultKey] })
  )
    take('literals');
  if (TEXT_TYPE.test(type) || (json && CHOICE_TYPE.test(type))) {
    const { minLength, maxLength } = rules as Record<string, unknown>;
    // The answer to a pattern can take time, so a pattern is always held back rather than tried here. YAML
    // gives a pattern to a text field alone, and its reader refuses one stated anywhere else.
    if ((json || type === 'text-field') && typeof rules['regex'] === 'string') take('regex');
    if (
      [minLength, maxLength].every((length) => length == null || isInt(length)) &&
      conflicts('textfield', { minLength, maxLength, defaultValue: rules[defaultKey] })
    ) {
      take('minLength');
      take('maxLength');
    }
  }
  if (NUMERIC_TYPE.test(type)) {
    const placesKey = json ? 'decimalPlace' : 'decimalPlaces';
    const places: unknown = rules[placesKey];
    const numberType: unknown = rules[json ? 'numberType' : 'datatype'] ?? 'xsd:decimal';
    const { minValue, maxValue } = rules as Record<string, unknown>;
    if (
      isInt(places) &&
      !FieldValuePolicy.integerWithDecimalPlaces(numberType, places) &&
      (places < 0 || [minValue, maxValue, rules[defaultKey]].some((value) => exceedsPlaces(value, places)))
    )
      take(placesKey, 'decimalPlaces');
    if (!crossed(minValue, maxValue)) {
      if (isNumber(minValue) && conflicts('numeric', { numberType, minValue })) take('minValue');
      if (isNumber(maxValue) && conflicts('numeric', { numberType, maxValue })) take('maxValue');
    }
  }
  return held;
}

/** The field with the values held back from it, where its type has a place for them. */
export function withHeldRules(field: TemplateField, held: HeldRules): TemplateField {
  const constraints: object = field.valueConstraints;
  const changes = Object.fromEntries(
    Object.entries(held)
      .filter(([name]) => name in constraints)
      .map(([name, value]) => [name, /^(min|max)Value$/.test(name) ? NumericPolicy.value(value as number) : value]),
  );
  if (!Object.keys(changes).length) return field;
  return ModelCopies.withChanges(field, { valueConstraints: ModelCopies.withChanges(constraints, changes) } as object);
}

/** The language a JSON template, element or field states in its context, where its reader refuses it. */
export function refusedLanguage(artifact: JsonNode): string | undefined {
  const language: unknown = (artifact['@context'] as JsonNode | null | undefined)?.['@language'];
  return typeof language === 'string' && IdentifierPolicy.isRefusedSchemaLanguage(language) ? language : undefined;
}

/** Take out of one JSON template, element or field the language its reader would refuse, and return it. */
export function takeRefusedLanguage(artifact: JsonNode): string | undefined {
  const language = refusedLanguage(artifact);
  if (language !== undefined) delete (artifact['@context'] as JsonNode)['@language'];
  return language;
}

/** The artifact with the language held back from it, where one was. */
export function withHeldLanguage<T extends Template | TemplateElement | TemplateField>(
  artifact: T,
  language: string | undefined,
): T {
  if (language === undefined) return artifact;
  return ModelCopies.withChanges<Template | TemplateElement | TemplateField>(artifact, {
    language: Language.forValue(language),
  }) as T;
}

/** Take out of a parsed YAML document the values its reader would refuse, and return them. */
export function holdYamlRules(document: JsonNode): HeldArtifact {
  const held: HeldArtifact = { rules: {}, children: new Map() };
  // A document that is no mapping is the reader's to refuse.
  if (!document || typeof document !== 'object') return held;
  held.rules = takeRefusedRules(document);
  const children: unknown = document['children'];
  for (const child of Array.isArray(children) ? (children as unknown[]) : []) {
    if (!child || typeof child !== 'object') continue;
    const below = holdYamlRules(child as JsonNode);
    if (Object.keys(below.rules).length || below.children.size)
      held.children.set(String((child as JsonNode)['key']), below);
  }
  return held;
}

/** Put the values held back from a YAML document on the model read without them. */
export function restoreYamlRules<T extends Template | TemplateElement | TemplateField>(model: T, held: HeldArtifact): T;
export function restoreYamlRules(
  model: Template | TemplateElement | TemplateField,
  held: HeldArtifact,
): Template | TemplateElement | TemplateField {
  if (!(model instanceof Template || model instanceof TemplateElement)) return withHeldRules(model, held.rules);
  for (const info of model.getChildrenInfo().children) {
    const below = held.children.get(info.name);
    const child: TemplateElement | TemplateField | null = below ? model.getChild(info.name) : null;
    if (below && child) model = model.withChild(restoreYamlRules(child, below), info);
  }
  return model;
}
