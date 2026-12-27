import type { BranchOperator, ConstraintLinks } from '../model/cedar-model/types';
import { english } from '../../i18n/messages';
/** A reusable field carries the same complete specification as a template field. */
export interface CustomField {
  id: number;
  libraryId: number;
  definition: Field;
}

export interface Library {
  id: number;
  name: string;
  description: string;
  icon: string;
}

/**
 * The vocabulary snapshot a constraint names.
 *
 * `id` is the snapshot's content hash and the only part resolution reads. The
 * other two are labels: when the snapshot entered circulation, and whatever
 * version string the source declared for itself.
 */
export interface ControlledTermVersionRef {
  id: string;
  effectiveDate?: string;
  declaredVersion?: string;
}

/**
 * A vocabulary constraint, discriminated on `sourceType` across the four constraint kinds.
 *
 * The field names match the wire contract exchanged with `<cedar-embeddable-term-picker>`
 * through its `constraintSet` input. Note that `sourceId` carries different meanings across
 * variants: the term IRI on a term, the value-set IRI on a value set, and the ontology acronym
 * on a branch.
 *
 * Required properties are those the writer cannot build the entry without; writers still check
 * for empty strings because the model library rejects them.
 */
interface ControlledTermCommon {
  links?: ConstraintLinks;
  /** The source's own IRI, as distinct from the acronym an author recognises. */
  iri?: string;
  sourceSystem?: string;
  /**
   * The snapshot the author pinned, where they pinned one. Absent means the latest the
   * terminology server serves, resolved when the template is read.
   */
  version?: ControlledTermVersionRef;
}

/** Every term in one ontology. */
export interface OntologyConstraint extends ControlledTermCommon {
  sourceType: 'ontology';
  /** The ontology's acronym, which is its identity here. */
  ontologyId: string;
  ontologyName?: string;
  /**
   * The ontology's service address, which only a stored constraint may state. A new constraint
   * leaves it out, and one that states it keeps it unchanged.
   */
  uri?: string;
  /** The acronym again, as the picker's own hits carry it. */
  sourceId?: string;
  numTerms?: number | null;
  exclusions?: string[];
}

/** Every term under one root, to a chosen depth. */
export interface BranchConstraint extends ControlledTermCommon {
  sourceType: 'ontology-branch';
  /** The branch root's IRI. The branch is this term and its descendants. */
  branchRootId: string;
  branchRootName?: string;
  /** The acronym of the ontology the branch is drawn from — not the branch's own IRI. */
  sourceId?: string;
  source?: string;
  ontologyName?: string;
  searchDepth?: number;
  /** How the branch selects terms beneath its root. Absent means `is-a`. */
  operator?: BranchOperator;
}

/** One term, named exactly. */
export interface ClassConstraint extends ControlledTermCommon {
  sourceType: 'ontology-term';
  /** The term's IRI. */
  sourceId: string;
  /** The term's label, and the preferred label the source gives it. */
  label?: string;
  sourceName?: string;
  /** The ontology the term is drawn from. */
  ontologyId?: string;
  ontologyName?: string;
  source?: string;
  termType?: 'OntologyClass' | 'Value';
}

/** A curated list of values, which CEDAR treats as its own kind of source. */
export interface ValueSetConstraint extends ControlledTermCommon {
  sourceType: 'value-set';
  /** The value set's IRI. */
  sourceId: string;
  sourceName?: string;
  /** The collection the value set belongs to. */
  ontologyId?: string;
  ontologyName?: string;
  numTerms?: number | null;
  exclusions?: string[];
}

export type ControlledTermConfig = OntologyConstraint | BranchConstraint | ClassConstraint | ValueSetConstraint;

export interface ControlledTermAction {
  action: string;
  termUri: string;
  sourceUri: string;
  source: string;
  type: 'OntologyClass' | 'Value';
  to?: number;
}

/**
 * Composed coded rules on a field bound to a value constraint, in the model's wire shape
 * (`values` and optional `exclude`, each reference carrying its `resolved` snapshot).
 */
export interface ComposedCodedRules {
  values: Record<string, unknown>[];
  exclude?: Record<string, unknown>[];
}

export interface ControlledTermSet {
  constraints: ControlledTermConfig[];
  actions: ControlledTermAction[];
  /** Whether the set admits terms their source marks obsolete or retired. Absent means `false`. */
  includeInactive?: boolean;
  /** Composed rules carried by a bound controlled-term field (mutually exclusive with `constraints`). */
  composed?: ComposedCodedRules;
}

/** Values shared with CEF; absence is explicit and zero is a real default. */
export type FieldDefaultValue =
  | { kind: 'none' }
  | { kind: 'literal'; value: string }
  | { kind: 'number'; value: number | string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'duration'; value: string }
  | { kind: 'temporal'; value: string }
  | { kind: 'iri'; iri: string; label: string | null }
  | { kind: 'literals'; values: string[] };

export interface DurationSettings {
  coarsestGranularity: string | null;
  finestGranularity: string | null;
  minValue: string | null;
  maxValue: string | null;
}

export interface TemporalSettings {
  type: 'xsd:date' | 'xsd:time' | 'xsd:dateTime';
  granularity: 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second' | 'decimalSecond';
  timezoneEnabled: boolean;
  inputTimeFormat: '12h' | '24h' | null;
}

export interface NumericSettings {
  type: string;
  min: number | string | null;
  max: number | string | null;
  decimalPlaces: number | null;
  unit: string | null;
}

/**
 * An imported field's binding to one published revision of a standalone value constraint.
 *
 * The designer holds the binding as plain data, so a draft can be copied and restored, and
 * rebuilds the model's `ValueConstraintReference` from the identifier and version exactly as
 * read. `fieldType` records the palette type the binding was read on. The writer refuses to
 * write the binding onto any other type rather than drop it or move it.
 */
export interface ValueConstraintBinding {
  id: string;
  version: string;
  fieldType: string;
  name?: string;
}

export interface ArtifactMetadata {
  title: string | null;
  description: string | null;
  schemaVersion: string | null;
  version: string | null;
  publicationStatus: 'bibo:draft' | 'bibo:published' | null;
  createdOn: string | null;
  createdBy: string | null;
  modifiedOn: string | null;
  modifiedBy: string | null;
  derivedFrom: string | null;
  previousVersion: string | null;
  extensions?: { prefixes: Record<string, string>; properties: Record<string, unknown> };
}

export interface Field {
  id: number;
  /**
   * The field's CEDAR `@id`, minted when the author adds the field and kept for as long as
   * it exists. Optional because a field read from a template that did not carry one has none.
   */
  atId?: string;
  /** Model-written definition retained intact while published fields are read-only. */
  publishedDefinition?: string;
  artifact?: ArtifactMetadata;
  /** Retained for legacy artifacts; value recommendation is retired. */
  valueRecommendationEnabled?: boolean;
  deploymentName?: string;
  propertyIri?: string;
  /** Only an existing attribute group read with a property mapping can retain one. */
  legacyGroupMapping?: boolean;
  preferredLabel?: string;
  alternateLabels?: string[];
  schemaIdentifier?: string;
  language?: string;
  annotations?: { name: string; kind: 'literal' | 'iri'; value: string }[];
  type: string;
  name: string;
  status: string; // 'required' | 'optional' | 'recommended'
  options: string[];
  defaultValue: FieldDefaultValue;
  /** Preserve the scalar form of an imported choice default until explicitly changed. */
  importedChoiceDefault?: string;
  duration?: DurationSettings;
  legacyTemporal?: 'ui' | 'absentZone';
  temporal?: TemporalSettings;
  numeric?: NumericSettings;
  textConstraints?: { minLength: number | null; maxLength: number | null; regex: string | null };
  displayLabel?: string;
  displayDescription?: string;
  hidden?: boolean;
  continuePreviousLine?: boolean;
  minItems?: number | null;
  maxItems?: number | null;
  allowMultiple: boolean;
  helpText?: string;
  /**
   * The one value a static field shows: the markup of a rich text block, the
   * address of an image, the id of a video. Absent on every other type.
   */
  content?: string;
  width?: number | null;
  height?: number | null;
  customFieldId?: number;
  libraryId?: number;
  controlledTermConstraints?: ControlledTermSet;
  /** Preserved exactly from an imported field; the designer does not author bindings. */
  valueConstraintBinding?: ValueConstraintBinding;
}

export interface UserPreferences {
  showRequired: boolean;
  showAllowMultiple: boolean;
  showElements: boolean;
  fieldSelectionStyle: 'modal' | 'sidebar';
  visibleFieldTypes: Record<string, boolean>;
}

export interface PresetDefinition {
  showRequired: boolean;
  showAllowMultiple: boolean;
  showElements: boolean;
  hiddenFieldTypes: string[];
}

export interface PresetDefinitions {
  basic: PresetDefinition;
  semantic: PresetDefinition;
  modular: PresetDefinition;
}

/**
 * How a field type is named and described.
 *
 * The designer renders the two keys in its active language. `label` and `preview` are
 * the English renderings of the same keys, for code that needs a type's English name
 * without a designer around it, such as the browser suite. A type with no description
 * has empty `previewKey` and `preview`.
 */
export interface FieldTypeText {
  readonly labelKey: string;
  readonly previewKey: string;
  readonly label: string;
  readonly preview: string;
}

function fieldType(labelKey: string, previewKey = ''): FieldTypeText {
  return { labelKey, previewKey, label: english(labelKey), preview: previewKey ? english(previewKey) : '' };
}

export const FIELD_TYPES: Record<string, FieldTypeText> = {
  text: fieldType('fieldTypes.text.label', 'fieldTypes.text.preview'),
  paragraph: fieldType('fieldTypes.paragraph.label', 'fieldTypes.paragraph.preview'),
  multipleChoice: fieldType('fieldTypes.multipleChoice.label', 'fieldTypes.multipleChoice.preview'),
  checkboxes: fieldType('fieldTypes.checkboxes.label', 'fieldTypes.checkboxes.preview'),
  singleChoiceList: fieldType('fieldTypes.singleChoiceList.label', 'fieldTypes.singleChoiceList.preview'),
  multipleChoiceList: fieldType('fieldTypes.multipleChoiceList.label', 'fieldTypes.multipleChoiceList.preview'),
  date: fieldType('fieldTypes.date.label', 'fieldTypes.date.preview'),
  boolean: fieldType('fieldTypes.boolean.label', 'fieldTypes.boolean.preview'),
  duration: fieldType('fieldTypes.duration.label', 'fieldTypes.duration.preview'),
  time: fieldType('fieldTypes.time.label', 'fieldTypes.time.preview'),
  email: fieldType('fieldTypes.email.label', 'fieldTypes.email.preview'),
  link: fieldType('fieldTypes.link.label', 'fieldTypes.link.preview'),
  phone: fieldType('fieldTypes.phone.label', 'fieldTypes.phone.preview'),
  number: fieldType('fieldTypes.number.label', 'fieldTypes.number.preview'),
  controlledTerms: fieldType('fieldTypes.controlledTerms.label', 'fieldTypes.controlledTerms.preview'),
  attributeValue: fieldType('fieldTypes.attributeValue.label'),

  // External authorities: an identifier resolved against a register.
  orcid: fieldType('fieldTypes.orcid.label', 'fieldTypes.orcid.preview'),
  ror: fieldType('fieldTypes.ror.label', 'fieldTypes.ror.preview'),
  pfas: fieldType('fieldTypes.pfas.label', 'fieldTypes.pfas.preview'),
  rrid: fieldType('fieldTypes.rrid.label', 'fieldTypes.rrid.preview'),
  pubmed: fieldType('fieldTypes.pubmed.label', 'fieldTypes.pubmed.preview'),
  nihGrantId: fieldType('fieldTypes.nihGrantId.label', 'fieldTypes.nihGrantId.preview'),
  doi: fieldType('fieldTypes.doi.label', 'fieldTypes.doi.preview'),

  // Static types, which show something rather than collect it.
  image: fieldType('fieldTypes.image.label', 'fieldTypes.image.preview'),
  richText: fieldType('fieldTypes.richText.label', 'fieldTypes.richText.preview'),
  youtube: fieldType('fieldTypes.youtube.label', 'fieldTypes.youtube.preview'),
  sectionBreak: fieldType('fieldTypes.sectionBreak.label', 'fieldTypes.sectionBreak.preview'),
  pageBreak: fieldType('fieldTypes.pageBreak.label', 'fieldTypes.pageBreak.preview'),
};

/** One authoring choice for the temporal model; date/time remain internal subtype keys. */
export const PALETTE_FIELD_TYPES: typeof FIELD_TYPES = Object.fromEntries(
  Object.entries(FIELD_TYPES)
    .filter(([key]) => key !== 'time')
    .map(([key, value]) => [
      key,
      key === 'date'
        ? { ...fieldType('fieldTypes.temporal.label'), previewKey: value.previewKey, preview: value.preview }
        : value,
    ]),
);
