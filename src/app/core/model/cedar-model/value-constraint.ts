import {
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  BioportalTermType,
  CedarWriters,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermOntologyBuilder,
  ControlledTermValueSetBuilder,
  ControlledTermVersion,
  Iri,
  JsonNode,
  JsonSourcePolicy,
  JsonValueConstraintReader,
  ModelDrafts,
  SchemaExtensions,
  SchemaVersion,
  TextPolicy,
  ValueConstraint,
  ValueConstraintBuilder,
  ValueConstraintDatatype,
  ValueConstraintFamily,
  ValueConstraintRules,
  YamlValueConstraintReader,
} from 'cedar-model-typescript-library';
import type { CedArtifactVerdict, CedJsonObject } from '../../../ced-public-api';
import type {
  ControlledTermConfig,
  ControlledTermSet,
  DurationSettings,
  Field,
  NumericSettings,
  TemporalSettings,
} from '../../models/types';
import { annotationError } from '../annotations';
import { translateIn } from '../../../i18n/messages';

export type ValueConstraintFamilyId = ValueConstraintFamily;

export interface ValueConstraintAnnotation {
  name: string;
  kind: 'literal' | 'iri';
  value: string;
}

export interface ValueConstraintDraft {
  id: string | null;
  name: string;
  description: string;
  version: string | null;
  status: 'bibo:draft' | 'bibo:published' | null;
  previousVersion: string | null;
  derivedFrom: string | null;
  createdOn: string | null;
  createdBy: string | null;
  lastUpdatedOn: string | null;
  modifiedBy: string | null;
  schemaIdentifier: string;
  language: string;
  annotations: ValueConstraintAnnotation[];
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
  prefixes: Record<string, string>;
}

const BIOPORTAL_ONTOLOGY_BASE = 'https://data.bioontology.org/ontologies/';
const VALUE_CONSTRAINT_TYPE_IRI = 'https://schema.metadatacenter.org/core/ValueConstraint';

function ontologyUri(acronym: string): string {
  return /^https?:\/\//.test(acronym) ? acronym : `${BIOPORTAL_ONTOLOGY_BASE}${acronym}`;
}

export function defaultDatatypeForFamily(family: ValueConstraintFamilyId): string {
  switch (family) {
    case 'iri':
      return 'iri';
    case 'text':
      return 'xsd:string';
    case 'numeric':
      return 'xsd:decimal';
    case 'temporal':
      return 'xsd:date';
    case 'duration':
      return 'xsd:duration';
    case 'boolean':
      return 'xsd:boolean';
  }
}

export function defaultGranularityForTemporal(datatype: string): TemporalSettings['granularity'] {
  if (datatype === 'xsd:time') return 'second';
  if (datatype === 'xsd:dateTime') return 'minute';
  return 'day';
}

export function newValueConstraintDraft(family: ValueConstraintFamilyId = 'iri'): ValueConstraintDraft {
  const datatype = defaultDatatypeForFamily(family);
  return {
    id: null,
    name: '',
    description: '',
    version: null,
    status: 'bibo:draft',
    previousVersion: null,
    derivedFrom: null,
    createdOn: null,
    createdBy: null,
    lastUpdatedOn: null,
    modifiedBy: null,
    schemaIdentifier: '',
    language: '',
    annotations: [],
    family,
    datatype,
    minLength: null,
    maxLength: null,
    regex: '',
    minValue: '',
    maxValue: '',
    decimalPlaces: null,
    unit: '',
    granularity: defaultGranularityForTemporal(datatype),
    timezoneEnabled: datatype === 'xsd:date' ? null : false,
    coarsestGranularity: null,
    finestGranularity: null,
    durationMin: null,
    durationMax: null,
    controlledTermSet: { constraints: [], actions: [] },
    prefixes: {},
  };
}

export function resetDraftRulesForFamily(
  draft: ValueConstraintDraft,
  family: ValueConstraintFamilyId,
): ValueConstraintDraft {
  const fresh = newValueConstraintDraft(family);
  return {
    ...draft,
    family: fresh.family,
    datatype: fresh.datatype,
    minLength: fresh.minLength,
    maxLength: fresh.maxLength,
    regex: fresh.regex,
    minValue: fresh.minValue,
    maxValue: fresh.maxValue,
    decimalPlaces: fresh.decimalPlaces,
    unit: fresh.unit,
    granularity: fresh.granularity,
    timezoneEnabled: fresh.timezoneEnabled,
    coarsestGranularity: fresh.coarsestGranularity,
    finestGranularity: fresh.finestGranularity,
    durationMin: fresh.durationMin,
    durationMax: fresh.durationMax,
    controlledTermSet: fresh.controlledTermSet,
  };
}

export function draftHasRules(draft: ValueConstraintDraft): boolean {
  switch (draft.family) {
    case 'iri':
      return draft.controlledTermSet.constraints.length > 0;
    case 'text':
      return draft.minLength !== null || draft.maxLength !== null || draft.regex.trim() !== '';
    case 'numeric':
      return (
        draft.datatype !== 'xsd:decimal' ||
        draft.minValue.trim() !== '' ||
        draft.maxValue.trim() !== '' ||
        draft.decimalPlaces !== null ||
        draft.unit.trim() !== ''
      );
    case 'temporal':
      return draft.datatype !== 'xsd:date' || draft.granularity !== 'day' || draft.timezoneEnabled === true;
    case 'duration':
      return (
        draft.coarsestGranularity !== null ||
        draft.finestGranularity !== null ||
        draft.durationMin !== null ||
        draft.durationMax !== null
      );
    case 'boolean':
      return false;
  }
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

function rulesToControlledTermSet(rules: ValueConstraintRules): ControlledTermSet {
  const common = (
    entry:
      | (typeof rules.ontologies)[number]
      | (typeof rules.branches)[number]
      | (typeof rules.classes)[number]
      | (typeof rules.valueSets)[number],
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
      uri: entry.uri.getValue() ?? undefined,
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
    ...rules.valueSets.map((entry): ControlledTermConfig => ({
      sourceType: 'value-set',
      ...common(entry),
      sourceId: entry.uri.getValue() ?? '',
      sourceName: entry.name ?? undefined,
      ontologyId: entry.vsCollection ?? undefined,
      numTerms: entry.numTerms,
      ...(entry.exclusions.length ? { exclusions: [...entry.exclusions] } : {}),
    })),
  ];
  return { constraints, actions: [] };
}

function addControlledTermToBuilder(builder: ValueConstraintBuilder, config: ControlledTermConfig): void {
  const version = config.version
    ? new ControlledTermVersion(
        config.version.id,
        config.version.effectiveDate ?? null,
        config.version.declaredVersion ?? null,
      )
    : null;

  switch (config.sourceType) {
    case 'ontology':
      if (config.ontologyId) {
        builder.addOntology(
          new ControlledTermOntologyBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.uri ?? ontologyUri(config.ontologyId)))
            .withNumTerms(config.numTerms ?? null)
            .withAcronym(config.ontologyId)
            .withName(config.ontologyName ?? '')
            .withExclusions(config.exclusions ?? [])
            .build(),
        );
      }
      break;
    case 'ontology-branch':
      if (config.branchRootId) {
        builder.addBranch(
          new ControlledTermBranchBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.branchRootId))
            .withSource(config.source ?? config.sourceId ?? '')
            .withAcronym(config.sourceId ?? '')
            .withName(config.branchRootName ?? '')
            .withMaxDepth(config.searchDepth ?? 0)
            .build(),
        );
      }
      break;
    case 'ontology-term':
      if (config.sourceId) {
        builder.addClass(
          new ControlledTermClassBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.sourceId))
            .withSource(config.source ?? config.ontologyId ?? '')
            .withType(BioportalTermType.forJsonValue(config.termType ?? 'OntologyClass'))
            .withLabel(config.label ?? config.sourceName ?? '')
            .withPrefLabel(config.sourceName ?? '')
            .build(),
        );
      }
      break;
    case 'value-set':
      if (config.sourceId) {
        builder.addValueSet(
          new ControlledTermValueSetBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.sourceId))
            .withNumTerms(config.numTerms ?? null)
            .withVsCollection(config.ontologyId ?? '')
            .withName(config.sourceName ?? '')
            .withExclusions(config.exclusions ?? [])
            .build(),
        );
      }
      break;
  }
}

export function isValueConstraintJson(artifact: unknown): boolean {
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) return false;
  const type = (artifact as Record<string, unknown>)['@type'];
  if (type === VALUE_CONSTRAINT_TYPE_IRI) return true;
  if (Array.isArray(type) && type.includes(VALUE_CONSTRAINT_TYPE_IRI)) return true;
  return false;
}

export function readValueConstraint(source: object | string): ValueConstraintDraft {
  const vc = parseValueConstraintModel(source);
  const rules = vc.rules;
  const dt = rules.datatype;
  const family = dt.family;
  const annotations: ValueConstraintAnnotation[] = [];
  if (vc.annotations) {
    for (const name of vc.annotations.getAnnotationNames()) {
      const entry = vc.annotations.get(name);
      if (entry instanceof AnnotationAtId) {
        annotations.push({ name, kind: 'iri', value: entry.getAtId() ?? '' });
      } else if (entry instanceof AnnotationAtValue) {
        annotations.push({ name, kind: 'literal', value: entry.getAtValue() ?? '' });
      }
    }
  }
  const statusVal = vc.bibo_status.getJsonValue();
  const status = statusVal === 'bibo:published' ? 'bibo:published' : statusVal === 'bibo:draft' ? 'bibo:draft' : null;
  const datatype = dt.getValue();
  const durRules = dt.isDuration() ? rules.durationRules() : null;
  const granularity =
    (rules.granularity as TemporalSettings['granularity'] | null) ?? defaultGranularityForTemporal(datatype);

  return {
    id: vc.at_id.getValue(),
    name: vc.schema_name ?? '',
    description: vc.schema_description ?? '',
    version: vc.pav_version.getValue(),
    status,
    previousVersion: vc.pav_previousVersion.getValue(),
    derivedFrom: vc.pav_derivedFrom.getValue(),
    createdOn: vc.pav_createdOn.getValue(),
    createdBy: vc.pav_createdBy.getValue(),
    lastUpdatedOn: vc.pav_lastUpdatedOn.getValue(),
    modifiedBy: vc.oslc_modifiedBy.getValue(),
    schemaIdentifier: vc.schema_identifier ?? '',
    language: vc.language.getValue() ?? '',
    annotations,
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
    prefixes: { ...vc.extensions.prefixes },
  };
}

function parseValueConstraintModel(source: object | string): ValueConstraint {
  if (typeof source === 'string') {
    const trimmed = source.trimStart();
    if (trimmed.startsWith('{')) {
      return JsonValueConstraintReader.getStrict().readFromString(source).valueConstraint;
    }
    return YamlValueConstraintReader.getStrict().readFromString(source).valueConstraint;
  }
  return JsonValueConstraintReader.getStrict().readFromObject(source as JsonNode).valueConstraint;
}

export function buildValueConstraint(draft: ValueConstraintDraft): ValueConstraint {
  const builder = ValueConstraintBuilder.create()
    .withAtId(draft.id)
    .withSchemaName(draft.name.trim())
    .withSchemaDescription(draft.description)
    .withSchemaVersion(SchemaVersion.EXTENDED)
    .withCreatedOn(draft.createdOn)
    .withCreatedBy(draft.createdBy)
    .withLastUpdatedOn(draft.lastUpdatedOn)
    .withModifiedBy(draft.modifiedBy)
    .withDerivedFrom(draft.derivedFrom)
    .withPreviousVersion(draft.previousVersion)
    .withSchemaIdentifier(draft.schemaIdentifier.trim() || null)
    .withLanguage(draft.language.trim() || null)
    .withDatatype(draft.datatype);

  if (draft.version) builder.withVersion(draft.version);
  if (draft.status) builder.withStatus(draft.status);

  if (Object.keys(draft.prefixes).length > 0) {
    const ext = ModelDrafts.create(() => new SchemaExtensions());
    for (const [k, v] of Object.entries(draft.prefixes)) {
      ext.prefixes[k] = v;
    }
    builder.withExtensions(ext);
  }

  if (draft.annotations.length > 0) {
    const err = annotationError(draft.annotations);
    if (err) throw new Error(err.key);
    const annotations = ModelDrafts.create(() => new Annotations());
    for (const entry of draft.annotations) {
      annotations.add(
        entry.kind === 'iri'
          ? new AnnotationAtId(entry.name, entry.value)
          : new AnnotationAtValue(entry.name, entry.value),
      );
    }
    builder.withAnnotations(annotations);
  }

  switch (draft.family) {
    case 'text':
      builder.withMinLength(draft.minLength);
      builder.withMaxLength(draft.maxLength);
      builder.withRegex(draft.regex.trim() ? draft.regex : null);
      break;
    case 'numeric':
      builder.withMinValue(draft.minValue.trim() ? draft.minValue.trim() : null);
      builder.withMaxValue(draft.maxValue.trim() ? draft.maxValue.trim() : null);
      builder.withDecimalPlaces(draft.decimalPlaces);
      builder.withUnit(draft.unit.trim() ? draft.unit.trim() : null);
      break;
    case 'temporal':
      builder.withGranularity(draft.granularity);
      builder.withTimezoneEnabled(
        draft.datatype === 'xsd:date' || draft.granularity === 'day' ? null : Boolean(draft.timezoneEnabled),
      );
      break;
    case 'duration':
      builder.withCoarsestGranularity(draft.coarsestGranularity);
      builder.withFinestGranularity(draft.finestGranularity);
      builder.withMinValue(draft.durationMin);
      builder.withMaxValue(draft.durationMax);
      break;
    case 'iri':
      for (const config of draft.controlledTermSet.constraints) {
        addControlledTermToBuilder(builder, config);
      }
      break;
    case 'boolean':
      break;
  }

  return builder.build();
}

export function valueConstraintToJson(draft: ValueConstraintDraft): CedJsonObject {
  const model = buildValueConstraint(draft);
  return JsonSourcePolicy.clone(
    CedarWriters.json().getStrict().getValueConstraintWriter().getAsJsonNode(model),
  ) as CedJsonObject;
}

export function valueConstraintToYaml(draft: ValueConstraintDraft): string {
  const model = buildValueConstraint(draft);
  return CedarWriters.yaml().getStrict().getValueConstraintWriter().getAsYamlString(model, false);
}

export function validateValueConstraintArtifact(artifact: CedJsonObject): CedArtifactVerdict {
  try {
    const vc = JsonValueConstraintReader.getStrict().readFromObject(artifact as JsonNode).valueConstraint;
    if (!vc.schema_name || TextPolicy.isBlank(vc.schema_name)) {
      return {
        findings: [
          {
            code: 'missingName',
            category: 'completeness',
            path: '/schema:name',
            message: translateIn('en', 'valueConstraint.errors.nameRequired'),
          },
        ],
        structurallyValid: true,
        canSave: false,
        valid: false,
        isValid: false,
      };
    }
    ValueConstraintRules.assertValid(vc.rules);
    return {
      findings: [],
      structurallyValid: true,
      canSave: true,
      valid: true,
      isValid: true,
    };
  } catch (error: unknown) {
    return {
      findings: [
        {
          code: 'invalidValueConstraint',
          category: 'structural',
          path: '',
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      structurallyValid: false,
      canSave: false,
      valid: false,
      isValid: false,
    };
  }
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

/** Whether a parsed ValueConstraintDraft can be bound to a given CED field type. */
export function isDraftCompatibleWithFieldType(draft: ValueConstraintDraft, fieldType: string): boolean {
  const expected = bindableFamilyForFieldType(fieldType);
  if (!expected || draft.family !== expected) return false;
  if (fieldType === 'time' && draft.datatype !== 'xsd:time') return false;
  return true;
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
