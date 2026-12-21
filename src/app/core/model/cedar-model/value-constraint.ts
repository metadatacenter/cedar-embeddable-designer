import {
  CedarBuilders,
  JsonNode,
  JsonSourcePolicy,
  JsonValueConstraintReader,
  TemporalDefaultPolicy,
  ValueConstraint,
  ValueConstraintCodedEntry,
  ValueConstraintCodedIntersection,
  ValueConstraintCodedReference,
  ValueConstraintDatatype,
  ValueConstraintFamily,
  ValueConstraintRules,
} from 'cedar-model-typescript-library';
import type { ValueConstraintRegistry } from 'cedar-model-typescript-library';
import { controlledTermConstraintsOf } from './terminology';
import type { ControlledTermSet, DurationSettings, Field, NumericSettings, TemporalSettings } from '../../models/types';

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
  /** Whether a controlled-term constraint references another value constraint, intersects operands or excludes terms. */
  composed: boolean;
}

function parseValueConstraint(source: object | string): ValueConstraint {
  return typeof source === 'string'
    ? JsonValueConstraintReader.getStrict().readFromString(source).valueConstraint
    : JsonValueConstraintReader.getStrict().readFromObject(source as JsonNode).valueConstraint;
}

function collectEntryReferences(
  entries: ReadonlyArray<ValueConstraintCodedEntry>,
  seen: Map<string, { id: string; version: string }>,
): void {
  for (const entry of entries) {
    if (entry instanceof ValueConstraintCodedReference) {
      seen.set(entry.key(), { id: entry.id, version: entry.version });
    } else if (entry instanceof ValueConstraintCodedIntersection) {
      collectEntryReferences(entry.of, seen);
    }
  }
}

function rulesReferences(rules: ValueConstraintRules): Array<{ id: string; version: string }> {
  if (!rules.datatype.isIri() || !rules.isComposed) return [];
  const seen = new Map<string, { id: string; version: string }>();
  collectEntryReferences(rules.values, seen);
  collectEntryReferences(rules.exclude, seen);
  return [...seen.values()];
}

/** Direct `(id, version)` references named inside a standalone coded value constraint. */
export function referencedValueConstraintsOf(source: object | string): Array<{ id: string; version: string }> {
  return rulesReferences(parseValueConstraint(source).rules);
}

export function isValueConstraintResolutionError(error: unknown): boolean {
  return error instanceof Error && error.name === 'ValueConstraintResolutionError';
}

function projectIriRules(vc: ValueConstraint, referenced: readonly (object | string)[] | undefined): ControlledTermSet {
  const rules = vc.rules;
  // Drafts cannot bind; identity reads pass no registry and leave referenced rules unprojected.
  if (!vc.isPublished() || (rulesReferences(rules).length > 0 && referenced === undefined)) {
    return { constraints: [], actions: [], ...(rules.includeInactive ? { includeInactive: true } : {}) };
  }
  const byKey = new Map<string, ValueConstraint>();
  for (const item of referenced ?? []) {
    const def = parseValueConstraint(item);
    const id = def.at_id.getValue();
    const version = def.pav_version.getValue();
    if (id && version) byKey.set(`${id}@${version}`, def);
  }
  const registry: ValueConstraintRegistry = { get: (id, version) => byKey.get(`${id}@${version}`) };
  const projected = CedarBuilders.controlledTermFieldBuilder()
    .withSchemaName('x')
    .withBoundValueConstraint(vc, registry)
    .build();
  return controlledTermConstraintsOf(projected)!;
}

export function readValueConstraint(
  source: object | string,
  referenced?: readonly (object | string)[],
): ValueConstraintDraft {
  const vc = parseValueConstraint(source);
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
    controlledTermSet: dt.isIri() ? projectIriRules(vc, referenced) : { constraints: [], actions: [] },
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
