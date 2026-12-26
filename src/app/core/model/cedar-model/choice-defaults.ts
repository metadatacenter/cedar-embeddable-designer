import {
  CheckboxField,
  CedarFieldType,
  JsonNode,
  ModelCopies,
  MultipleChoiceListField,
  RadioField,
  SingleChoiceListField,
  Template,
  TemplateElement,
  TemplateField,
} from 'cedar-model-typescript-library';

/**
 * A choice default that is none of its field's options.
 *
 * Every reader refuses one, as Java's do. The designer keeps the stored value so that the author can
 * repair it, which means holding it back from the reader and putting it on the model afterwards.
 */

type ChoiceField = RadioField | CheckboxField | SingleChoiceListField | MultipleChoiceListField;

const CHOICE_FIELD_TYPES = new Set([
  CedarFieldType.RADIO,
  CedarFieldType.CHECKBOX,
  CedarFieldType.SINGLE_SELECT_LIST,
  CedarFieldType.MULTIPLE_SELECT_LIST,
]);

const YAML_CHOICE_TYPES = new Set([
  'radio-field',
  'checkbox-field',
  'single-select-list-field',
  'multi-select-list-field',
]);

export function isChoiceField(field: TemplateField): field is ChoiceField {
  return CHOICE_FIELD_TYPES.has(field.cedarFieldType);
}

/** The default a reader would refuse, or nothing where it is an option, is empty, or has no options to be one of. */
export function defaultOutsideOptions(options: unknown, value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '' || !Array.isArray(options) || options.length === 0) return undefined;
  return options.some((option: { label?: unknown } | null) => option?.label === value) ? undefined : value;
}

export function withChoiceDefault(field: ChoiceField, value: string): ChoiceField {
  return ModelCopies.withChanges(field, {
    valueConstraints: ModelCopies.withChanges(field.valueConstraints, { defaultValue: value }),
  } as Partial<ChoiceField>);
}

/** The defaults held back from one YAML artifact, and from the children it states, by their keys. */
export interface HeldChoiceDefaults {
  value?: string;
  children: Map<string, HeldChoiceDefaults>;
}

/** Take out of a parsed YAML document the choice defaults its reader would refuse, and return them. */
export function holdYamlChoiceDefaults(document: JsonNode): HeldChoiceDefaults {
  const held: HeldChoiceDefaults = { children: new Map() };
  // A document that is no mapping is the reader's to refuse.
  if (!document || typeof document !== 'object') return held;
  if (YAML_CHOICE_TYPES.has(String(document['type']))) {
    held.value = defaultOutsideOptions(document['values'], document['default']);
    if (held.value !== undefined) delete document['default'];
  }
  const children: unknown = document['children'];
  for (const child of Array.isArray(children) ? (children as unknown[]) : []) {
    if (!child || typeof child !== 'object') continue;
    const below = holdYamlChoiceDefaults(child as JsonNode);
    if (below.value !== undefined || below.children.size) held.children.set(String((child as JsonNode)['key']), below);
  }
  return held;
}

/** Put the defaults held back from a YAML document on the model read without them. */
export function restoreYamlChoiceDefaults<T extends Template | TemplateElement | TemplateField>(
  model: T,
  held: HeldChoiceDefaults,
): T;
export function restoreYamlChoiceDefaults(
  model: Template | TemplateElement | TemplateField,
  held: HeldChoiceDefaults,
): Template | TemplateElement | TemplateField {
  if (!(model instanceof Template || model instanceof TemplateElement))
    return held.value !== undefined && isChoiceField(model) ? withChoiceDefault(model, held.value) : model;
  for (const info of model.getChildrenInfo().children) {
    const below = held.children.get(info.name);
    const child: TemplateElement | TemplateField | null = below ? model.getChild(info.name) : null;
    if (below && child) model = model.withChild(restoreYamlChoiceDefaults(child, below), info);
  }
  return model;
}
