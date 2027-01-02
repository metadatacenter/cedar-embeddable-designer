import { Field } from '../models/types';
import { Translate, describeError, translationLocale } from '../../i18n/messages';
import { SETTINGS_TABS } from '../../shared/settings-tabs';
import { accepts, RegexChecks, choiceDefaultConflict, defaultValueFailure, fieldToJson } from './cedar-template';
import { failureRule, ValidationRule } from './validation-rule';

interface SettingGroup {
  setting: string;
  tab: string;
  keys: (keyof Field)[];
}
const groups: SettingGroup[] = [
  { setting: 'textConstraints', tab: SETTINGS_TABS.constraints, keys: ['textConstraints'] },
  { setting: 'duration', tab: SETTINGS_TABS.constraints, keys: ['duration'] },
  { setting: 'numeric', tab: SETTINGS_TABS.constraints, keys: ['numeric'] },
  { setting: 'temporal', tab: SETTINGS_TABS.constraints, keys: ['temporal'] },
  { setting: 'media', tab: SETTINGS_TABS.content, keys: ['width', 'height'] },
  { setting: 'controlledTerms', tab: SETTINGS_TABS.constraints, keys: ['controlledTermConstraints'] },
  { setting: 'annotations', tab: SETTINGS_TABS.annotations, keys: ['annotations'] },
  { setting: 'language', tab: SETTINGS_TABS.display, keys: ['language'] },
];

type FieldIssue = { setting: string; tab: string; message: string; rule: ValidationRule };
const probeCache = new WeakMap<object, WeakMap<Translate, Map<string, readonly FieldIssue[]>>>();

function computeNonRegexIssues(field: Field, t: Translate): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  const base: Field = {
    ...field,
    publishedDefinition: undefined,
    defaultValue: { kind: 'none' },
    importedChoiceDefault: undefined,
  };
  for (const group of groups) for (const key of group.keys) delete base[key];
  const defaults = { ...field, publishedDefinition: undefined, annotations: undefined, language: undefined };
  // The bounded shared regex check below owns pattern findings and their exact
  // repair control. Incidental model construction must not report it a second time.
  if (defaults.textConstraints) defaults.textConstraints = { ...defaults.textConstraints, regex: null };
  for (const group of groups) {
    if (!group.keys.some((key) => field[key] !== undefined)) continue;
    const probe = { ...base };
    for (const key of group.keys) Object.assign(probe, { [key]: field[key] });
    if (probe.textConstraints) probe.textConstraints = { ...probe.textConstraints, regex: null };
    try {
      fieldToJson(probe);
    } catch (error) {
      const rule = failureRule(error, Object.fromEntries(group.keys.map((key) => [key, field[key]])));
      issues.push({
        setting: rule.code === 'errors.text.invalidPattern' ? 'regex' : group.setting,
        tab: group.tab,
        message: describeError(error, t),
        rule,
      });
      // Validate defaults against every usable constraint, even when another
      // setting is broken. Report that setting separately rather than twice.
      for (const key of group.keys) delete defaults[key];
    }
  }
  try {
    fieldToJson(base);
  } catch (error) {
    issues.push({
      setting: 'settings',
      tab: SETTINGS_TABS.constraints,
      message: describeError(error, t),
      rule: failureRule(error, base),
    });
  }
  const choice = choiceDefaultConflict(field, t);
  const failure = defaultValueFailure(defaults, field.defaultValue, { allowPrefixed: true });
  if (choice || failure !== null)
    issues.push({
      setting: 'defaultValue',
      tab: SETTINGS_TABS.constraints,
      message: choice ?? describeError(failure, t),
      rule: choice
        ? {
            code: 'default.choiceConflict',
            parameters: { value: field.defaultValue, imported: field.importedChoiceDefault, options: field.options },
          }
        : failureRule(failure, {
            value: field.defaultValue,
            type: field.type,
            duration: defaults.duration,
            numeric: defaults.numeric,
            temporal: defaults.temporal,
            text: defaults.textConstraints,
            terms: defaults.controlledTermConstraints,
          }),
    });
  return issues;
}

/** Independent probes prevent one imported defect from concealing another setting. */
export function fieldValidationIssues(field: Field, t: Translate, cacheKey: object = field): FieldIssue[] {
  const langKey = translationLocale(t);
  let byTranslator = probeCache.get(cacheKey);
  if (!byTranslator) {
    byTranslator = new WeakMap();
    probeCache.set(cacheKey, byTranslator);
  }
  let byLang = byTranslator.get(t);
  if (!byLang) {
    byLang = new Map();
    byTranslator.set(t, byLang);
  }
  let cached = byLang.get(langKey);
  if (!cached) {
    cached = computeNonRegexIssues(field, t);
    byLang.set(langKey, cached);
  }
  const issues: FieldIssue[] = [...cached];
  const pattern = field.textConstraints?.regex;
  if (accepts(field.type, 'textPattern') && pattern) {
    const value = field.defaultValue.kind === 'literal' ? field.defaultValue.value : null;
    const verdict = RegexChecks.inspect(pattern, value);
    if (verdict !== 'valid' && verdict !== 'match') {
      const code =
        verdict === 'pending'
          ? 'regex.pending'
          : verdict === 'invalid'
            ? 'errors.text.invalidPattern'
            : verdict === 'mismatch'
              ? 'errors.text.defaultPattern'
              : 'errors.text.patternEvaluation';
      issues.push({
        setting: verdict === 'mismatch' ? 'defaultValue' : 'regex',
        tab: SETTINGS_TABS.constraints,
        message: verdict === 'pending' ? '' : t(code as 'errors.text.invalidPattern'),
        rule: { code, parameters: { pattern, value, verdict } },
      });
    }
  }
  return issues;
}
