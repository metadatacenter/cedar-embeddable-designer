import {
  Iri,
  JsonNode,
  JsonSourcePolicy,
  JsonValueConstraintReader,
  TemporalDefaultPolicy,
  ValueConstraintDatatype,
  ValueConstraintFamily,
  ValueConstraintRules,
} from 'cedar-model-typescript-library';
import type {
  ControlledTermConfig,
  ControlledTermSet,
  DurationSettings,
  Field,
  NumericSettings,
  TemporalSettings,
} from '../../models/types';

export type ValueConstraintFamilyId = ValueConstraintFamily;

/** Read-only projection of a published standalone value constraint for field binding. */
export interface ValueConstraintDraft {
  id: string | null;
  name: string;
  description: string;
  version: string | null;
  status: 'bibo:draft' | 'bibo:published' | null;
  family: ValueConstraintFamilyId;
  datatype: string;
  minLength: number | null;
  maxLength: number | null;
  regex: string;
  minValue: string;
  maxValue: string;
  decimalPlaces: number | null;
  unit: string;
  granularity: TemporalSettings['granularity'];
  timezoneEnabled: boolean | null;
  coarsestGranularity: string | null;
  finestGranularity: string | null;
  durationMin: string | null;
  durationMax: string | null;
  controlledTermSet: ControlledTermSet;
  /**
   * Whether a controlled-term constraint references another value constraint, intersects operands or
   * excludes terms. The term set holds only its top-level ontologies, branches and classes.
   */
  composed: boolean;
}

function versionRefOf(entry: {
  version?: { id: string; effectiveDate: string | null; declaredVersion: string | null } | null;
}) {
  const version = entry.version;
  if (!version) return undefined;
  return {
    id: version.id,
    effectiveDate: version.effectiveDate ?? undefined,
    declaredVersion: version.declaredVersion ?? undefined,
  };
}

/** The service address a stored ontology entry states, kept as it is, and nothing where it states none. */
function serviceAddress(entry: { readonly uri: Iri | null }): { uri?: string } {
  const uri = entry.uri?.getValue();
  return uri ? { uri } : {};
}

function rulesToControlledTermSet(rules: ValueConstraintRules): ControlledTermSet {
  const common = (
    entry: (typeof rules.ontologies)[number] | (typeof rules.branches)[number] | (typeof rules.classes)[number],
  ) => ({
    iri: entry.iri?.getValue() ?? undefined,
    sourceSystem: entry.sourceSystem ?? undefined,
    version: versionRefOf(entry),
    links: entry.links ? { ...entry.links } : undefined,
  });

  const constraints: ControlledTermConfig[] = [
    ...rules.ontologies.map((entry): ControlledTermConfig => ({
      sourceType: 'ontology',
      ...common(entry),
      ontologyId: entry.acronym ?? '',
      ontologyName: entry.name ?? undefined,
      ...serviceAddress(entry),
      numTerms: entry.numTerms,
      ...(entry.exclusions.length ? { exclusions: [...entry.exclusions] } : {}),
    })),
    ...rules.branches.map((entry): ControlledTermConfig => ({
      sourceType: 'ontology-branch',
      ...common(entry),
      branchRootId: entry.uri.getValue() ?? '',
      branchRootName: entry.name ?? undefined,
      sourceId: entry.acronym ?? undefined,
      source: entry.source ?? undefined,
      searchDepth: entry.maxDepth ?? 0,
      ...(entry.operator === null ? {} : { operator: entry.operator }),
    })),
    ...rules.classes.map((entry): ControlledTermConfig => ({
      sourceType: 'ontology-term',
      ...common(entry),
      sourceId: entry.uri.getValue() ?? '',
      sourceName: entry.prefLabel ?? entry.label ?? undefined,
      label: entry.label ?? undefined,
      source: entry.source ?? undefined,
      ontologyId: entry.source ?? undefined,
      termType: (entry.type.getJsonValue() as 'OntologyClass' | 'Value') ?? 'OntologyClass',
    })),
  ];
  return { constraints, actions: [], ...(rules.includeInactive ? { includeInactive: true } : {}) };
}

export function readValueConstraint(source: object | string): ValueConstraintDraft {
  const vc =
    typeof source === 'string'
      ? JsonValueConstraintReader.getStrict().readFromString(source).valueConstraint
      : JsonValueConstraintReader.getStrict().readFromObject(source as JsonNode).valueConstraint;
  const rules = vc.rules;
  const dt = rules.datatype;
  const family = dt.family;
  const statusVal = vc.bibo_status.getJsonValue();
  const status = statusVal === 'bibo:published' ? 'bibo:published' : statusVal === 'bibo:draft' ? 'bibo:draft' : null;
  const datatype = dt.getValue();
  const durRules = dt.isDuration() ? rules.durationRules() : null;
  const granularity =
    (rules.granularity as TemporalSettings['granularity'] | null) ??
    TemporalDefaultPolicy.defaultGranularityFor(datatype);

  return {
    id: vc.at_id.getValue(),
    name: vc.schema_name ?? '',
    description: vc.schema_description ?? '',
    version: vc.pav_version.getValue(),
    status,
    family,
    datatype,
    minLength: rules.minLength,
    maxLength: rules.maxLength,
    regex: rules.regex ?? '',
    minValue: rules.minValue !== null ? String(rules.minValue) : '',
    maxValue: rules.maxValue !== null ? String(rules.maxValue) : '',
    decimalPlaces: rules.decimalPlaces,
    unit: rules.unit ?? '',
    granularity,
    timezoneEnabled: dt.isTemporal() ? rules.timezoneEnabled : null,
    coarsestGranularity: durRules?.coarsestGranularity ?? null,
    finestGranularity: durRules?.finestGranularity ?? null,
    durationMin: durRules?.minValue ?? null,
    durationMax: durRules?.maxValue ?? null,
    controlledTermSet: dt.isIri() ? rulesToControlledTermSet(rules) : { constraints: [], actions: [] },
    composed: rules.isComposed,
  };
}

/** Which value-constraint family a bindable CED field type accepts, or null if not bindable. */
export function bindableFamilyForFieldType(fieldType: string): ValueConstraintFamilyId | null {
  switch (fieldType) {
    case 'text':
      return 'text';
    case 'number':
      return 'numeric';
    case 'controlledTerms':
      return 'iri';
    case 'date':
    case 'time':
      return 'temporal';
    case 'duration':
      return 'duration';
    case 'boolean':
      return 'boolean';
    default:
      return null;
  }
}

/**
 * The value-constraint datatypes a CED field type can bind to, in the model library's order, or none
 * when the field type is not bindable. A time field takes only `xsd:time`; a date field takes the
 * other temporal datatypes, `xsd:date` and `xsd:dateTime`.
 */
export function compatibleDatatypesForFieldType(fieldType: string): readonly string[] {
  const family = bindableFamilyForFieldType(fieldType);
  if (!family) return [];
  return ValueConstraintDatatype.values()
    .filter(
      (datatype) =>
        datatype.family === family &&
        (family !== 'temporal' || datatype.equals(ValueConstraintDatatype.TIME) === (fieldType === 'time')),
    )
    .map((datatype) => datatype.getValue());
}

/** Whether a parsed ValueConstraintDraft can be bound to a given CED field type. */
export function isDraftCompatibleWithFieldType(draft: ValueConstraintDraft, fieldType: string): boolean {
  return compatibleDatatypesForFieldType(fieldType).includes(draft.datatype);
}

/** Materialize a ValueConstraintDraft's rules into the matching Field settings slice. */
export function materializeValueConstraintToFieldPatch(draft: ValueConstraintDraft, field: Field): Partial<Field> {
  if (!draft.id || !draft.version) {
    throw new Error('A bound value constraint requires an id and version.');
  }
  const binding = {
    id: draft.id,
    version: draft.version,
    fieldType: field.type,
    name: draft.name || undefined,
  };
  switch (draft.family) {
    case 'text':
      return {
        valueConstraintBinding: binding,
        textConstraints: {
          minLength: draft.minLength,
          maxLength: draft.maxLength,
          regex: draft.regex.trim() ? draft.regex : null,
        },
      };
    case 'numeric': {
      const numeric: NumericSettings = {
        type: draft.datatype,
        min: draft.minValue.trim() ? draft.minValue.trim() : null,
        max: draft.maxValue.trim() ? draft.maxValue.trim() : null,
        decimalPlaces: draft.decimalPlaces,
        unit: draft.unit.trim() ? draft.unit.trim() : null,
      };
      return { valueConstraintBinding: binding, numeric };
    }
    case 'iri':
      return {
        valueConstraintBinding: binding,
        controlledTermConstraints: JsonSourcePolicy.clone(draft.controlledTermSet),
      };
    case 'temporal': {
      const temporal: TemporalSettings = {
        type: draft.datatype as TemporalSettings['type'],
        granularity: draft.granularity,
        timezoneEnabled: Boolean(draft.timezoneEnabled),
        inputTimeFormat: field.temporal?.inputTimeFormat ?? null,
      };
      return { valueConstraintBinding: binding, temporal, legacyTemporal: undefined };
    }
    case 'duration': {
      const duration: DurationSettings = {
        coarsestGranularity: draft.coarsestGranularity,
        finestGranularity: draft.finestGranularity,
        minValue: draft.durationMin,
        maxValue: draft.durationMax,
      };
      return { valueConstraintBinding: binding, duration };
    }
    case 'boolean':
      return { valueConstraintBinding: binding };
  }
}

export function datatypeFamilyOf(datatype: string | null | undefined): ValueConstraintFamilyId | null {
  if (!datatype) return null;
  try {
    return ValueConstraintDatatype.forValue(datatype).family;
  } catch {
    return null;
  }
}
