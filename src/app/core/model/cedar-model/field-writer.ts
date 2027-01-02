import { ModelCopies, ModelDrafts } from 'cedar-model-typescript-library';
import { builderName, isBlank } from './text-policy';
import { ArtifactMetadata, Field, FieldDefaultValue } from '../../models/types';
import { NUMERIC_TYPES, accepts, allowsOptions, descriptorOf, temporalGranularities } from './capabilities';
import {
  LocalizedError,
  Message,
  Translate,
  countKey,
  describeError,
  english,
  errorParam,
  message,
} from '../../../i18n/messages';
import type { FieldBuilder } from './types';
import {
  NumericPolicy,
  FieldValuePolicy,
  TextPolicy,
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  BiboStatus,
  JsonTemplateFieldReader,
  SchemaJsonWriters,
  CheckboxFieldBuilder,
  ControlledTermDefaultValueBuilder,
  ControlledTermField,
  ControlledTermFieldBuilder,
  Iri,
  IdentifierPolicy,
  JsonNode,
  JsonSourcePolicy,
  Language,
  MultipleChoiceListFieldBuilder,
  NumberType,
  NumericFieldBuilder,
  RadioFieldBuilder,
  SchemaVersion,
  SingleChoiceListFieldBuilder,
  StaticImageFieldBuilder,
  StaticYoutubeFieldBuilder,
  TemplateField,
  BooleanFieldBuilder,
  DurationFieldBuilder,
  TemporalField,
  TemporalFieldBuilder,
  TemporalGranularity,
  TemporalType,
  TextAreaBuilder,
  TextField,
  TextFieldBuilder,
  TimeFormat,
  ValidationPolicy,
  ValueConstraintReference,
  PrefixedNames,
} from 'cedar-model-typescript-library';
import { defaultFormatError } from '../field-default';
import { applyArtifactMetadata, artifactMetadataOf, derivedDescription, derivedTitle } from './metadata';
import { buildControlledTermSet, readComposedRules } from './terminology';
import { annotationError } from '../annotations';
import { takeRefusedLanguage, withHeldLanguage } from './refused-rules';
import { validStandaloneIri } from './iri-syntax';

/** Whether a default value is a legacy prefixed name (such as `ex:default`) kept for authoring repair. */
function isPrefixedIriDefault(value: FieldDefaultValue): boolean {
  return (
    value.kind === 'iri' &&
    !/^https?:/i.test(value.iri) &&
    IdentifierPolicy.isValid(value.iri) &&
    !validStandaloneIri(value.iri)
  );
}

const INTEGER_RANGES: Record<string, readonly [string, string]> = {
  'xsd:byte': ['-128', '127'],
  'xsd:short': ['-32768', '32767'],
  'xsd:int': ['-2147483648', '2147483647'],
  'xsd:long': ['-9223372036854775808', '9223372036854775807'],
};

function validateNumericSettings(field: Field): void {
  const { type, min, max, decimalPlaces } = field.numeric!;
  const bound = (value: number | string) => {
    try {
      return NumericPolicy.value(value);
    } catch {
      return value;
    }
  };
  const configuration = FieldValuePolicy.validateConfiguration({
    _ui: { inputType: 'numeric' },
    _valueConstraints: {
      numberType: type,
      ...(min !== null ? { minValue: bound(min) } : {}),
      ...(max !== null ? { maxValue: bound(max) } : {}),
      ...(decimalPlaces !== null ? { decimalPlace: decimalPlaces } : {}),
    },
  });
  if (!NUMERIC_TYPES.some((candidate) => candidate === type))
    throw new LocalizedError(message('errors.numeric.datatype'));
  const typeLabel = type.replace('xsd:', '');
  const range = INTEGER_RANGES[type];
  if (
    range &&
    [min, max, ...(field.defaultValue.kind === 'number' ? [field.defaultValue.value] : [])].some(
      (value) => typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value),
    )
  )
    throw new LocalizedError(
      message('errors.numeric.range', { min: String(Number.MIN_SAFE_INTEGER), max: String(Number.MAX_SAFE_INTEGER) }),
    );
  const values: [Message, number | string | null][] = [
    [message('errors.numeric.minimumValue'), min],
    [message('errors.numeric.maximumValue'), max],
  ];
  const defaultFindings =
    field.defaultValue?.kind === 'number'
      ? FieldValuePolicy.validate(
          {
            _ui: { inputType: 'numeric' },
            _valueConstraints: {
              numberType: type,
              minValue: min,
              maxValue: max,
              decimalPlace: decimalPlaces,
            },
          },
          field.defaultValue.value,
          '',
          'template',
        )
      : [];
  if (!configuration.length && !defaultFindings.length) return;
  // These checks also choose precise localized diagnostics. A conforming default
  // is accepted by the shared policy and needs no second host-side verdict.
  if (field.defaultValue?.kind === 'number' && defaultFindings.length)
    values.push([message('errors.numeric.defaultValue'), field.defaultValue.value]);
  for (const [label, value] of values) {
    if (value === null) continue;
    try {
      NumericPolicy.value(value);
    } catch {
      throw new LocalizedError(message('errors.numeric.infinite', { label }));
    }
    if (range) {
      if (!NumericPolicy.isInteger(value))
        throw new LocalizedError(message('errors.numeric.integerOnly', { label, type: typeLabel }));
      if (NumericPolicy.compare(value, range[0]) < 0 || NumericPolicy.compare(value, range[1]) > 0) {
        throw new LocalizedError(message('errors.numeric.range', { min: String(range[0]), max: String(range[1]) }));
      }
    }
    if (type === 'xsd:float') {
      const magnitude = String(value).replace(/^-/, '');
      if (NumericPolicy.compare(magnitude, '3.4028234663852886e38') > 0)
        throw new LocalizedError(message('errors.numeric.floatRange'));
      if (NumericPolicy.compare(magnitude, 0) !== 0 && NumericPolicy.compare(magnitude, '1.401298464324817e-45') < 0)
        throw new LocalizedError(message('errors.numeric.floatTooSmall'));
    }
  }
  if (min !== null && max !== null && NumericPolicy.compare(min, max) > 0)
    throw new LocalizedError(message('errors.numeric.minAboveMax'));
  if (decimalPlaces !== null && (!Number.isSafeInteger(decimalPlaces) || decimalPlaces < 0))
    throw new LocalizedError(message('errors.numeric.decimalPlacesNegative'));
  if (range && decimalPlaces !== null && decimalPlaces !== 0)
    throw new LocalizedError(message('errors.numeric.decimalPlacesInteger', { type: typeLabel }));
  if (decimalPlaces !== null) {
    for (const [label, value] of values) {
      if (value === null) continue;
      // Count decimal digits without multiplication or rounding, including exponent notation.
      const places = NumericPolicy.fractionalDigits(value);
      if (places > decimalPlaces)
        throw new LocalizedError(
          message(countKey('errors.numeric.tooManyPlaces', decimalPlaces), {
            label,
            count: String(decimalPlaces),
          }),
        );
    }
  }
  if (defaultFindings.some((finding) => finding.code === 'minValue' || finding.code === 'maxValue'))
    throw new LocalizedError(message('errors.numeric.defaultOutsideRange'));
  if (defaultFindings.length) throw new LocalizedError(message('defaultValue.invalid'));
  if (configuration.length) throw new LocalizedError(message('errors.numeric.inconsistent'));
}

function buildTemporal(builder: FieldBuilder, field: Field): void {
  const paletteType = field.type;
  const temporal = builder as TemporalFieldBuilder;
  temporal.withConstraintRules(!field.legacyTemporal);
  if (field.temporal) {
    if (!temporalGranularities(field.temporal.type).includes(field.temporal.granularity))
      throw new LocalizedError(message('errors.temporal.precisionIncompatible'));
    temporal.withTemporalType(TemporalType.forValue(field.temporal.type));
    temporal.withTemporalGranularity(TemporalGranularity.forValue(field.temporal.granularity));
    if (field.legacyTemporal || TemporalGranularity.hasTime(TemporalGranularity.forValue(field.temporal.granularity)))
      temporal.withTimezoneEnabled(field.temporal.timezoneEnabled);
    temporal.withInputTimeFormat(TimeFormat.forValue(field.temporal.inputTimeFormat));
    return;
  }
  if (paletteType === 'time') {
    temporal.withTemporalType(TemporalType.TIME);
    temporal.withTemporalGranularity(TemporalGranularity.MINUTE);
  } else {
    temporal.withTemporalType(TemporalType.DATE);
    temporal.withTemporalGranularity(TemporalGranularity.DAY);
  }
}

function buildOptions(builder: FieldBuilder, field: Field): void {
  const selected =
    field.defaultValue.kind === 'literals'
      ? field.defaultValue.values
      : field.defaultValue.kind === 'literal'
        ? [field.defaultValue.value]
        : [];
  const scalar = field.importedChoiceDefault ?? selected.find((value) => !field.options.includes(value));
  if (scalar !== undefined)
    (
      builder as
        RadioFieldBuilder | CheckboxFieldBuilder | SingleChoiceListFieldBuilder | MultipleChoiceListFieldBuilder
    ).withDefaultValue(scalar);
  for (const option of field.options) {
    /*
     * An option the author has not named yet is not an option. Its label is
     * empty because the card seeds a blank and lets the placeholder show the
     * hint, so writing it would put `{"label": ""}` in the artifact.
     */
    if (isBlank(option)) {
      continue;
    }
    descriptorOf(field.type).options!(builder, option, selected.includes(option));
  }
}

/**
 * The one value a static field carries.
 *
 * Three different setters for what is, to an author, the same box: the markup of
 * a rich text block, the address of an image, the id of a video.
 */
function buildStaticContent(builder: FieldBuilder, kind: 'markup' | 'url' | 'videoId', content: string): void {
  if (!content) {
    return;
  }
  const staticBuilder = builder as unknown as {
    withContent?(content: string): unknown;
    withVideoId?(videoId: string): unknown;
  };
  if (kind === 'videoId') {
    staticBuilder.withVideoId?.(content);
  } else {
    staticBuilder.withContent?.(content);
  }
}

/** A resolved import already carries its rules. Its reference accompanies them on write.
 * A reference-only builder would discard the snapshot required for a JSON save. */
function preserveBinding(built: TemplateField, field: Field): TemplateField {
  const binding = field.valueConstraintBinding;
  if (!binding) return built;
  if (
    binding.fieldType !== field.type ||
    !['text', 'number', 'controlledTerms', 'date', 'time', 'boolean', 'duration'].includes(field.type)
  ) {
    throw new LocalizedError(message('errors.open.boundType', { name: field.name, id: binding.id }));
  }
  const composed =
    field.type === 'controlledTerms' && field.controlledTermConstraints?.composed
      ? readComposedRules(field.controlledTermConstraints.composed, binding)
      : null;
  return ModelCopies.withChanges(built, {
    ...(composed
      ? { valueConstraints: ModelCopies.withChanges((built as ControlledTermField).valueConstraints, composed) }
      : {}),
    schema_schemaVersion: SchemaVersion.EXTENDED,
    valueConstraintResolved: true,
    valueConstraintRef: ValueConstraintReference.of(binding.id, binding.version),
  });
}

function buildField(field: Field): TemplateField {
  if (field.publishedDefinition) {
    try {
      const definition = JsonSourcePolicy.parse(field.publishedDefinition);
      const language = takeRefusedLanguage((definition['items'] ?? definition) as JsonNode);
      PrefixedNames.replace(definition);
      const read = JsonTemplateFieldReader.getStrict().readFromObject(definition).field;
      return PrefixedNames.restore(withHeldLanguage(read, language));
    } catch {
      // A published field loaded with a deferred invalid default or blank name cannot be
      // re-read strictly; fall through so validation and projection can rebuild it cleanly.
    }
  }
  const descriptor = descriptorOf(field.type);
  const formatError = isPrefixedIriDefault(field.defaultValue)
    ? null
    : defaultFormatError(field, field.defaultValue, (key) => key);
  if (formatError) throw new LocalizedError(message(formatError));
  const builder = descriptor.build();
  let pattern: string | null = null;

  builder
    .withTitle(derivedTitle(field.name, 'field'))
    .withDescription(derivedDescription(field.name, 'field'))
    .withPreferredLabel(field.preferredLabel || null)
    .withAlternateLabels(field.alternateLabels?.length ? field.alternateLabels : null)
    .withSchemaIdentifier(field.schemaIdentifier || null)
    .withSchemaName(builderName(field.name))
    // Let the installed model supply its canonical default for an absent description.
    .withSchemaDescription(field.helpText || null)
    .withSchemaVersion(SchemaVersion.CURRENT)
    .withStatus(BiboStatus.DRAFT);

  if (field.atId) {
    builder.withAtId(field.atId);
  }

  if (accepts(field.type, 'durationRules') && field.duration) {
    const { minValue, maxValue, coarsestGranularity, finestGranularity } = field.duration;
    (builder as DurationFieldBuilder)
      .withMinValue(minValue)
      .withMaxValue(maxValue)
      .withCoarsestGranularity(coarsestGranularity)
      .withFinestGranularity(finestGranularity);
  }
  if (accepts(field.type, 'temporalPrecision')) {
    buildTemporal(builder, field);
  }
  if (accepts(field.type, 'textLength') && field.textConstraints) {
    const { minLength, maxLength, regex } = field.textConstraints;
    if (
      [minLength, maxLength].some((n) => n !== null && (!Number.isInteger(n) || n < 0)) ||
      (minLength !== null && maxLength !== null && minLength > maxLength)
    ) {
      throw new LocalizedError(message('errors.text.lengths'));
    }
    if (field.defaultValue.kind === 'literal') {
      const value = field.defaultValue.value;
      const findings = FieldValuePolicy.validate(
        { _ui: { inputType: 'textfield' }, _valueConstraints: { minLength, maxLength } },
        value,
        '',
        'template',
      );
      if (findings.some((finding) => finding.code === 'minLength') && minLength !== null)
        throw new LocalizedError(
          message(countKey('errors.text.defaultTooShort', minLength), { count: String(minLength) }),
        );
      if (findings.some((finding) => finding.code === 'maxLength') && maxLength !== null)
        throw new LocalizedError(
          message(countKey('errors.text.defaultTooLong', maxLength), { count: String(maxLength) }),
        );
    }
    (builder as TextFieldBuilder | TextAreaBuilder).withMinLength(minLength).withMaxLength(maxLength);
    if (accepts(field.type, 'textPattern')) pattern = regex;
  }
  if (accepts(field.type, 'numericBounds') && field.numeric) {
    validateNumericSettings(field);
    const numeric = builder as NumericFieldBuilder;
    numeric
      .withNumberType(NumberType.forValue(field.numeric.type))
      .withMinValue(field.numeric.min)
      .withMaxValue(field.numeric.max)
      .withDecimalPlaces(field.numeric.decimalPlaces)
      .withUnitOfMeasure(field.numeric.unit);
  }
  if (descriptor.options) {
    buildOptions(builder, field);
  }
  if (accepts(field.type, 'controlledTermConstraints')) {
    buildControlledTermSet(builder, field.controlledTermConstraints);
  }
  if (descriptor.content) {
    buildStaticContent(builder, descriptor.content, field.content ?? '');
  }
  if (accepts(field.type, 'mediaDimensions')) {
    for (const dimension of [field.width, field.height]) {
      if (dimension != null && (!Number.isInteger(dimension) || dimension <= 0))
        throw new LocalizedError(message('errors.media.dimensions'));
    }
    (builder as StaticImageFieldBuilder | StaticYoutubeFieldBuilder)
      .withWidth(field.width ?? null)
      .withHeight(field.height ?? null);
  }
  const value = field.defaultValue;
  if (value.kind !== 'none') {
    if (value.kind !== descriptor.defaultKind)
      throw new LocalizedError(message('errors.default.wrongKind', { type: field.type, kind: value.kind }));
    if (descriptor.options) {
      const values = value.kind === 'literals' ? value.values : value.kind === 'literal' ? [value.value] : [];
      if (values.filter((option) => !field.options.includes(option)).length > 1)
        throw new LocalizedError(message('errors.default.oneScalarChoice'));
    } else {
      switch (value.kind) {
        case 'literal':
        case 'duration':
        case 'temporal':
          (builder as FieldBuilder & { withDefaultValue(value: string): unknown }).withDefaultValue(value.value);
          break;
        case 'boolean':
          (builder as BooleanFieldBuilder).withDefaultValue(value.value);
          break;
        case 'number':
          (builder as NumericFieldBuilder).withDefaultValue(value.value);
          break;
        case 'iri':
          // A term default carries a label beside its IRI, and only a type whose
          // values are drawn from a vocabulary has one to carry.
          if (accepts(field.type, 'controlledTermConstraints')) {
            (builder as ControlledTermFieldBuilder).withDefaultValue(
              new ControlledTermDefaultValueBuilder()
                .withTermUri(new Iri(value.iri))
                .withRdfsLabel(value.label ?? '')
                .build(),
            );
          } else {
            (builder as FieldBuilder & { withDefaultValue(value: Iri): unknown }).withDefaultValue(new Iri(value.iri));
          }
          break;
      }
    }
  }

  let built = builder.build();
  if (pattern !== null) built = withPattern(built as TextField, pattern);
  if (
    field.legacyTemporal === 'absentZone' &&
    !field.temporal?.timezoneEnabled &&
    accepts(field.type, 'temporalPrecision')
  )
    built = ModelCopies.withChanges(built as TemporalField, { timezoneEnabled: null });
  if (field.artifact) built = applyArtifactMetadata(built, field.artifact);
  // The model library reads a title as its name gives it, so a renamed field's stored title would
  // come back changed. Write the one its name gives now.
  built = ModelCopies.withChanges(built, {
    title: derivedTitle(field.name, 'field'),
    language: Language.forValue(field.language || null),
  });
  if (field.annotations?.length) {
    const error = annotationError(field.annotations);
    if (error) throw new LocalizedError(error);
    const annotations = ModelDrafts.create(() => new Annotations());
    for (const annotation of field.annotations) {
      annotations.add(
        annotation.kind === 'iri'
          ? new AnnotationAtId(annotation.name, annotation.value)
          : new AnnotationAtValue(annotation.name, annotation.value),
      );
    }
    built = ModelCopies.withChanges(built, { annotations });
  }
  return preserveBinding(built, field);
}

/**
 * A built text field with its pattern.
 *
 * The library's builder refuses a pattern that is invalid, or that the default does not match, as soon as
 * it is given one. The designer holds such a pattern while the author is still writing it, and opens a
 * stored field that has one so that it can be repaired. The pattern is therefore put on the built field and
 * judged through the current `RegexChecks`, which refuses it here once the answer is known.
 */
function withPattern(field: TextField, regex: string): TextField {
  const { defaultValue } = field.valueConstraints;
  const judged = {
    _ui: { inputType: 'textfield' },
    _valueConstraints: { regex, ...(defaultValue === null ? {} : { defaultValue }) },
  };
  const failure = [...FieldValuePolicy.validateConfiguration(judged), ...FieldValuePolicy.validateDefault(judged)].find(
    (finding) => ValidationPolicy.blocksSave(finding, 'template'),
  );
  if (failure) throw new Error(`${failure.message} (${failure.path})`);
  return ModelCopies.withChanges(field, {
    valueConstraints: ModelCopies.withChanges(field.valueConstraints, { regex }),
  });
}

/**
 * Validate before changing state; model builders may reject intermediate defaults.
 *
 * The message is rendered through `t`, which is English unless the caller supplies the
 * designer's language.
 */
export function defaultValueError(field: Field, value: FieldDefaultValue, t: Translate = english): string | null {
  const failure = defaultValueFailure(field, value);
  return failure === null ? null : describeError(failure, t);
}

/** The diagnostic stays structured until the presentation boundary renders it. */
export function defaultValueFailure(
  field: Field,
  value: FieldDefaultValue,
  options?: { allowPrefixed?: boolean },
): unknown | null {
  try {
    const formatError =
      options?.allowPrefixed && isPrefixedIriDefault(value) ? null : defaultFormatError(field, value, (key) => key);
    if (formatError) return new LocalizedError(message(formatError));
    if (allowsOptions(field.type)) {
      const values = value.kind === 'literal' ? [value.value] : value.kind === 'literals' ? value.values : [];
      if (values.some((option) => !field.options.includes(option)))
        return new LocalizedError(message('errors.default.notAnOption'));
    }
    buildField({ ...field, defaultValue: value, importedChoiceDefault: undefined });
    return null;
  } catch (error) {
    return error;
  }
}

/**
 * A field, or a failure that says which field.
 *
 * Every validation message `buildField` throws is written for an author looking at
 * one card, where the field is the one in front of them. Saving a whole template
 * raises the same message with nothing to attach it to: "The existing default does
 * not satisfy these text constraints. Edit or clear it first." names no field, and a
 * template holding nineteen of them gives an author nowhere to start. One real
 * artifact in the corpus fails exactly this way.
 *
 * Only the whole-template path wraps. `defaultValueError` deliberately does not, since
 * it reports inline on the card being edited and the name would be noise there.
 */
export function buildFieldNaming(field: Field): TemplateField {
  try {
    return buildField(field);
  } catch (error) {
    const name = TextPolicy.isBlank(field.name) ? message('common.anUnnamedField') : field.name;
    throw new LocalizedError(message('errors.namedField', { name, message: errorParam(error) }), { cause: error });
  }
}

/** A standalone field artifact, written by the same path used for template children. */
export function fieldToJson(field: Field): JsonNode {
  const built = buildField(field);
  return SchemaJsonWriters.getStrict().getFieldWriterForField(built).getAsJsonNode(built);
}

/**
 * The same artifact with an empty description, for a surface that shows a field's control but not
 * its help text. The description is cleared on the built field, so a published definition loses it
 * too. The designer's own state is untouched, because every build is a fresh copy.
 */
export function undescribedFieldToJson(field: Field): JsonNode {
  const built = buildField(field).withChanges({ schema_description: '' });
  return SchemaJsonWriters.getStrict().getFieldWriterForField(built).getAsJsonNode(built);
}

export function fieldArtifactMetadata(field: Field): ArtifactMetadata {
  return field.artifact ?? artifactMetadataOf(buildField(field));
}

/** Imported conflicts stay visible even when default editing is hidden in preferences. */
export function choiceDefaultConflict(field: Field, t: Translate = english): string | null {
  if (!allowsOptions(field.type)) return null;
  const values =
    field.defaultValue.kind === 'literal'
      ? [field.defaultValue.value]
      : field.defaultValue.kind === 'literals'
        ? field.defaultValue.values
        : [];
  const all = [
    ...new Set([...values, ...(field.importedChoiceDefault === undefined ? [] : [field.importedChoiceDefault])]),
  ];
  const missing = all.filter((value) => !field.options.includes(value));
  if (missing.length)
    return t('errors.default.missingOptions', {
      values: missing.map((value) => t('common.quoted', { value })).join(', '),
    });
  if (field.importedChoiceDefault !== undefined && values.length && !values.includes(field.importedChoiceDefault))
    return t('errors.default.importedConflict', { value: field.importedChoiceDefault });
  return null;
}
