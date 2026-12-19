import type { CedJsonObject, CedValueConstraintSource } from '../../ced-public-api';
import { bindableFamilyForFieldType, DurationPolicy, readValueConstraint } from '../../core/model/cedar-template';
import type { Field } from '../../core/models/types';

/** What the identity block shows of one published version of a value constraint. */
export interface ValueConstraintIdentity {
  name: string;
  description: string;
  version: string;
  status: string | null;
}

/** Why a bound value constraint's identity could not be read. */
export type IdentityFailure = 'private' | 'unavailable';

const key = (id: string, version: string) => `${id}\n${version}`;

/*
 * A published version of a value constraint never changes, so its identity is held for the life of
 * the page under its identifier and version. A failed read depends on the host's access, so it is
 * held per source: a host that signs in and sets a new source reads the constraint again.
 */
const identities = new Map<string, ValueConstraintIdentity>();
const failures = new WeakMap<CedValueConstraintSource, Map<string, IdentityFailure>>();

export function cachedIdentity(id: string, version: string): ValueConstraintIdentity | undefined {
  return identities.get(key(id, version));
}

export function cachedFailure(
  source: CedValueConstraintSource | null,
  id: string,
  version: string,
): IdentityFailure | undefined {
  return source ? failures.get(source)?.get(key(id, version)) : undefined;
}

export function rememberIdentity(id: string, version: string, identity: ValueConstraintIdentity): void {
  identities.set(key(id, version), identity);
}

export function rememberFailure(
  source: CedValueConstraintSource,
  id: string,
  version: string,
  failure: IdentityFailure,
): void {
  let bySource = failures.get(source);
  if (!bySource) {
    bySource = new Map();
    failures.set(source, bySource);
  }
  bySource.set(key(id, version), failure);
}

/** Forget every identity read so far. Tests start from an empty cache. */
export function clearIdentityCache(): void {
  identities.clear();
}

/**
 * The identity a loaded value constraint document states, as the model reads it. A document the
 * reader refuses has no name to show, so the block names it as a shared value constraint.
 */
export function identityOf(artifact: CedJsonObject, fallbackVersion: string): ValueConstraintIdentity {
  try {
    const read = readValueConstraint(artifact);
    return {
      name: read.name.trim(),
      description: read.description.trim(),
      version: read.version ?? fallbackVersion,
      status: read.status,
    };
  } catch {
    return { name: '', description: '', version: fallbackVersion, status: null };
  }
}

/** Whether a host's load failure reports that the user may not read the value constraint. */
export function failureOf(error: unknown): IdentityFailure {
  const status =
    error && typeof error === 'object' && 'status' in error ? (error as { status: unknown }).status : undefined;
  return status === 401 || status === 403 ? 'private' : 'unavailable';
}

/** One rule a bound value constraint imposes, as the summary under its identity shows it. */
export interface RuleSummaryItem {
  /** Translation key of the rule's label. */
  label: string;
  /** The rule's value, already rendered in the active language. */
  value: string;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

const filled = (value: string | number | null | undefined): value is string | number =>
  value !== null && value !== undefined && String(value).trim() !== '';

function durationText(value: string, t: Translate): string {
  const decomposed = DurationPolicy.toComponents(value);
  if (!decomposed) return value;
  const parts = Object.entries(decomposed.parts)
    .filter(([, amount]) => filled(amount) && Number(amount) !== 0)
    .map(([unit, amount]) => `${amount} ${t('fieldSettings.duration.' + unit)}`);
  if (!parts.length) return value;
  return (decomposed.negative ? '−' : '') + parts.join(', ');
}

/**
 * The rules a bound scalar field takes from its value constraint, omitting every rule the
 * constraint leaves unset. A coded field shows its terms in the controlled-term panel instead,
 * so it yields none.
 */
export function boundRuleSummary(field: Field, t: Translate): RuleSummaryItem[] {
  const items: RuleSummaryItem[] = [];
  const add = (label: string, value: string | number | null | undefined) => {
    if (filled(value)) items.push({ label, value: String(value) });
  };
  switch (bindableFamilyForFieldType(field.type)) {
    case 'text': {
      const rules = field.textConstraints;
      add('fieldSettings.text.minLength', rules?.minLength);
      add('fieldSettings.text.maxLength', rules?.maxLength);
      add('fieldSettings.text.regex', rules?.regex);
      break;
    }
    case 'numeric': {
      const rules = field.numeric;
      add('valueConstraintBinding.rules.type', rules?.type);
      add('fieldSettings.numeric.min', rules?.min);
      add('fieldSettings.numeric.max', rules?.max);
      add('fieldSettings.numeric.decimalPlaces', rules?.decimalPlaces);
      add('fieldSettings.numeric.unit', rules?.unit);
      break;
    }
    case 'temporal': {
      const rules = field.temporal;
      if (!rules) break;
      const typeLabel = { 'xsd:date': 'date', 'xsd:time': 'time', 'xsd:dateTime': 'dateTime' }[rules.type];
      add('valueConstraintBinding.rules.type', typeLabel ? t('fieldTypes.' + typeLabel + '.label') : rules.type);
      add('fieldSettings.temporal.precision', t('fieldSettings.temporal.granularity.' + rules.granularity));
      if (rules.timezoneEnabled)
        add('valueConstraintBinding.rules.timezone', t('valueConstraintBinding.rules.included'));
      break;
    }
    case 'duration': {
      const rules = field.duration;
      for (const endpoint of ['coarsestGranularity', 'finestGranularity'] as const) {
        const unit = rules?.[endpoint];
        if (unit) add('fieldSettings.duration.' + endpoint, t('fieldSettings.temporal.granularity.' + unit));
      }
      for (const bound of ['minValue', 'maxValue'] as const) {
        const value = rules?.[bound];
        if (value) add('fieldSettings.duration.' + bound, durationText(value, t));
      }
      break;
    }
    case 'boolean':
      add('valueConstraintBinding.rules.type', t('fieldTypes.boolean.label'));
      break;
  }
  return items;
}
