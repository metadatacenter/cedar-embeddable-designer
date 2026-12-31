import { isBlank } from './cedar-model/text-policy';
import { failureRule, ValidationRule } from './validation-rule';
import { annotationError } from './annotations';
import { childKeyError, childKeys, keyedChild } from './child-key-policy';
import type { CedValidationIssue, CedValidationReport } from '../../ced-public-api';
import { ChildNode, ContainerDraft, fieldView } from './container-draft';
import { elementDisplayName, fieldDisplayName } from './field-display-name';
import { fieldValidationIssues } from './field-validation';
import {
  descriptorOf,
  buildContainer,
  buildTemplate,
  allowsOptions,
  templateToJson,
  fieldToJson,
} from './cedar-template';
import { SchemaArtifactValidator } from './cedar-model/value-policy';
import { hostFindings } from './host-findings';
import { termsChosen } from './unfinished-settings';
import { Translate, describeError, english, translationLocale } from '../../i18n/messages';
import { SETTINGS_TABS } from '../../shared/settings-tabs';

export type DraftIssues = Readonly<Record<string, { message: string; tab: string; setting?: string }>>;

/** Identifies a controlled-terms field with no source of terms, which CEDAR cannot store. */
export const MISSING_TERMS_SOURCE = 'controlledTerms.missingSource';

/**
 * Whether a finding comes from the validator reading a controlled-terms field as a literal one, which it
 * does when the field states no source. It then asks for the parts of a literal and refuses the term's IRI.
 */
function readAsLiteral({ code, path }: { code: string; path: string }): boolean {
  return code === 'schema.required'
    ? path.endsWith('/required') || path.endsWith('/properties/@value')
    : code === 'schema.additionalProperties' && path.endsWith('/properties/@id');
}

/** An issue names a child as its card heading does, so a key or plain name never stands in for a display name. */
function issueLabel(node: ChildNode): string {
  return node.kind === 'field' ? fieldDisplayName(fieldView(node)) : elementDisplayName(node);
}

/**
 * Why a key two children share is refused. A new child takes its key from its name, so when the two
 * also share a name the name is what the author sees and can change.
 */
export function repeatedKeyMessage(parent: ContainerDraft, node: ChildNode, key: string, t: Translate): string {
  const named = (child: ChildNode) => issueLabel(child).trim() === key;
  return named(node) && parent.children.some((child) => child.id !== node.id && named(child))
    ? t('validation.key.duplicateName', { name: key })
    : t('validation.key.duplicate');
}

/** Names are required independently of the generated property key used by a draft. */
export function artifactNameError(
  name: string,
  kind: 'field' | 'element' | 'template',
  t: Translate = english,
): string | null {
  return isBlank(name) ? t(`validation.nameRequired.${kind}`) : null;
}

/**
 * What is wrong with one option: it is blank, or it repeats an earlier one. An answer stores the
 * option's text, so two options of the same text could not be told apart, and CEDAR stores neither.
 */
export function optionIssue(options: readonly string[], index: number, t: Translate): string | null {
  const option = options[index];
  if (option === undefined) return null;
  if (isBlank(option)) return t('validation.optionName', { number: index + 1 });
  return options.indexOf(option) < index ? t('validation.optionRepeated', { option }) : null;
}

/**
 * Validate one document snapshot, including unsaved settings drafts, without UI state.
 *
 * Messages and labels are rendered through `t`, which is English unless the caller
 * supplies the designer's language. Draft messages arrive already rendered.
 */
export function validateDocument(
  document: ContainerDraft,
  drafts: DraftIssues,
  t: Translate = english,
  fieldDocument = false,
): CedValidationReport {
  const report = inspectDocument(document, drafts, t, fieldDocument);
  return { ...report, issues: report.issues.map(({ rule: _rule, ...issue }) => issue) };
}

/**
 * Validate a document snapshot both without and with pending draft issues in one pass,
 * avoiding duplicate probes, serialization, and schema-structure validation.
 */
export function validateDocumentWithDrafts(
  document: ContainerDraft,
  drafts: DraftIssues,
  t: Translate = english,
  fieldDocument = false,
): { modelReport: CedValidationReport; report: CedValidationReport } {
  const stripRules = (issues: readonly (CedValidationIssue & { rule: ValidationRule })[]): CedValidationIssue[] =>
    issues.map(({ rule: _rule, ...issue }) => issue);
  const hasDrafts = Object.keys(drafts).length > 0;
  if (!hasDrafts) {
    const modelReport = validateDocument(document, {}, t, fieldDocument);
    return { modelReport, report: modelReport };
  }
  const { modelIssues, combinedIssues, pendingValidation } = inspectDocumentDual(document, drafts, t, fieldDocument);
  const modelReport: CedValidationReport = {
    valid: !pendingValidation && modelIssues.length === 0,
    canSave: !pendingValidation && modelIssues.length === 0,
    issues: stripRules(modelIssues),
    ...(pendingValidation ? { pendingValidation: true } : {}),
  };
  const report: CedValidationReport = {
    valid: !pendingValidation && combinedIssues.length === 0,
    canSave: !pendingValidation && combinedIssues.length === 0,
    issues: stripRules(combinedIssues),
    ...(pendingValidation ? { pendingValidation: true } : {}),
  };
  return { modelReport, report };
}

type ProbeError = { message: string; rule: ValidationRule } | null;
const containerHeaderCache = new WeakMap<ContainerDraft, WeakMap<Translate, Map<string, ProbeError>>>();
const elementPlacementCache = new WeakMap<ChildNode, WeakMap<Translate, Map<string, ProbeError>>>();
const fieldOccurrencesCache = new WeakMap<object, WeakMap<Translate, Map<string, ProbeError>>>();

function cachedProbe<K extends object>(
  cache: WeakMap<K, WeakMap<Translate, Map<string, ProbeError>>>,
  key: K,
  t: Translate,
  langKey: string,
  compute: () => ProbeError,
): ProbeError {
  let byTranslator = cache.get(key);
  if (!byTranslator) {
    byTranslator = new WeakMap();
    cache.set(key, byTranslator);
  }
  let byLang = byTranslator.get(t);
  if (!byLang) {
    byLang = new Map();
    byTranslator.set(t, byLang);
  }
  if (byLang.has(langKey)) return byLang.get(langKey)!;
  const result = compute();
  byLang.set(langKey, result);
  return result;
}

export function inspectDocument(
  document: ContainerDraft,
  drafts: DraftIssues,
  t: Translate = english,
  fieldDocument = false,
) {
  const { combinedIssues: issues, pendingValidation } = inspectDocumentDual(document, drafts, t, fieldDocument, false);
  return {
    valid: !pendingValidation && issues.length === 0,
    canSave: !pendingValidation && issues.length === 0,
    issues,
    ...(pendingValidation ? { pendingValidation: true } : {}),
  };
}

function inspectDocumentDual(
  document: ContainerDraft,
  drafts: DraftIssues,
  t: Translate = english,
  fieldDocument = false,
  collectModel = true,
) {
  const langKey = translationLocale(t);
  const modelIssues: (CedValidationIssue & { rule: ValidationRule })[] = [];
  const combinedIssues: (CedValidationIssue & { rule: ValidationRule })[] = [];
  let modelInvalid = false;
  let pendingValidation = false;
  const missingSources = new Set<number>();
  const visit = (container: ContainerDraft, ancestors: number[]) => {
    const path = [...ancestors, container.id];
    const add = (
      id: number,
      label: string,
      nodePath: number[],
      setting: string,
      message: string,
      tab: string,
      source: 'model' | 'draft',
      // The model names an artifact by its plain name when it prefixes a message.
      name = label,
      rule: ValidationRule = { code: `${setting}.invalid` },
    ) => {
      if (rule.code === 'regex.pending') {
        pendingValidation = true;
        return;
      }
      // The document can still be built without a source of terms, so its other findings are still looked for.
      const missingSource = rule.code === MISSING_TERMS_SOURCE;
      if (source === 'model' && !missingSource) modelInvalid = true;
      const prefix = t('errors.namedField', { name: isBlank(name) ? t('common.anUnnamedField') : name, message: '' });
      const issue: CedValidationIssue & { rule: ValidationRule } = {
        nodeId: id,
        label,
        path: nodePath,
        setting,
        message: message.startsWith(prefix) && message.length > prefix.length ? message.slice(prefix.length) : message,
        tab,
        code: missingSource ? MISSING_TERMS_SOURCE : `${setting}.invalid`,
        rule,
        severity: 'error',
        source,
        shown: true,
        ...(missingSource ? { unmapped: false } : {}),
      };
      if (collectModel && source === 'model') modelIssues.push(issue);
      // A control has one current verdict. Its rejected draft supersedes the
      // accepted model's error for that same setting, not errors in other settings.
      if (
        source === 'model' &&
        combinedIssues.some(
          (existing) => existing.nodeId === id && existing.setting === setting && existing.source === 'draft',
        )
      )
        return;
      combinedIssues.push(issue);
    };
    const pending = (id: number, label: string, nodePath: number[], name = label) => {
      for (const [key, value] of Object.entries(drafts)) {
        if (key.startsWith(`${id}:`))
          add(
            id,
            label,
            nodePath,
            value.setting ?? key.slice(key.indexOf(':') + 1),
            value.message,
            value.tab,
            'draft',
            name,
          );
      }
    };
    const nameError = artifactNameError(container.name, container.kind, t);
    if (nameError)
      add(
        container.id,
        t(`validation.unnamed.${container.kind}`),
        path,
        'name',
        nameError,
        SETTINGS_TABS.display,
        'model',
      );
    pending(container.id, container.name, path);
    const annotations = annotationError(container.metadata?.annotations ?? []);
    if (annotations)
      add(
        container.id,
        container.name,
        path,
        'annotations',
        t(annotations.key, annotations.params),
        SETTINGS_TABS.annotations,
        'model',
      );
    const headerFailure = cachedProbe(containerHeaderCache, container, t, langKey, () => {
      try {
        buildContainer(
          {
            ...container,
            children: [],
            metadata: container.metadata ? { ...container.metadata, annotations: undefined } : undefined,
          },
          { cache: false },
        );
        return null;
      } catch (error) {
        return { message: describeError(error, t), rule: failureRule(error, { ...container, children: [] }) };
      }
    });
    if (headerFailure) {
      add(
        container.id,
        container.name,
        path,
        'artifact',
        headerFailure.message,
        SETTINGS_TABS.display,
        'model',
        container.name,
        headerFailure.rule,
      );
    }

    // A blank or repeated key of a child's own is reported below, so the keys are read leniently.
    const keys = childKeys(container.children.map(keyedChild), container.kind);
    const keyCounts = new Map<string, number>();
    for (const key of keys) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    for (const [index, node] of container.children.entries()) {
      const key = keys[index];
      const keyError =
        childKeyError(key, node.kind === 'field' && fieldView(node).type === 'attributeValue', t, container.kind) ??
        ((keyCounts.get(key) ?? 0) > 1 ? repeatedKeyMessage(container, node, key, t) : null);
      if (keyError)
        add(
          node.id,
          issueLabel(node),
          [...path, node.id],
          'key',
          keyError,
          SETTINGS_TABS.configuration,
          'model',
          node.definition.name,
        );
      if (node.kind === 'element') {
        visit(node.definition, path);
        const placementFailure = cachedProbe(elementPlacementCache, node, t, `${container.kind}:${langKey}`, () => {
          try {
            buildContainer({
              id: -1,
              kind: container.kind,
              name: 'Validation',
              description: '',
              identifier: 'urn:ced:validation',
              version: '0.0.1',
              children: [
                {
                  ...node,
                  definition: {
                    ...node.definition,
                    name: 'Validation',
                    version: '0.0.1',
                    metadata: undefined,
                    children: [],
                  },
                },
              ],
            });
            return null;
          } catch (error) {
            return { message: describeError(error, t), rule: failureRule(error, node.placement) };
          }
        });
        if (placementFailure) {
          add(
            node.id,
            issueLabel(node),
            [...path, node.id],
            'placement',
            placementFailure.message,
            SETTINGS_TABS.configuration,
            'model',
            node.definition.name,
            placementFailure.rule,
          );
        }
        continue;
      }
      const field = fieldView(node);
      const nodePath = [...path, node.id];
      const nameError = artifactNameError(field.name, 'field', t);
      if (nameError) add(node.id, t('validation.unnamed.field'), nodePath, 'name', nameError, 'Display', 'model');
      pending(node.id, issueLabel(node), nodePath, field.name);
      if (allowsOptions(field.type)) {
        field.options.forEach((_, index) => {
          const message = optionIssue(field.options, index, t);
          if (message)
            add(node.id, issueLabel(node), nodePath, `option-${index}`, message, 'Constraints', 'model', field.name);
        });
      }
      for (const issue of fieldValidationIssues(field, t, node.definition))
        add(
          node.id,
          issueLabel(node),
          nodePath,
          issue.setting,
          issue.message,
          issue.tab,
          'model',
          field.name,
          issue.rule,
        );
      if (field.type === 'controlledTerms' && !termsChosen(field)) {
        missingSources.add(node.id);
        add(
          node.id,
          issueLabel(node),
          nodePath,
          'controlledTerms',
          t('validation.unfinished.terms'),
          SETTINGS_TABS.constraints,
          'model',
          field.name,
          { code: MISSING_TERMS_SOURCE },
        );
      }
      const deployment = descriptorOf(field.type).deployment;
      const checkOccurrences =
        deployment !== 'static' &&
        (field.allowMultiple || deployment === 'alwaysMultiple' || field.minItems != null || field.maxItems != null);
      if (checkOccurrences) {
        const occurrenceFailure = cachedProbe(fieldOccurrencesCache, field, t, langKey, () => {
          try {
            buildTemplate({
              name: 'Validation',
              description: '',
              identifier: 'urn:ced:validation',
              version: '0.0.1',
              // Occurrences are independent of definition errors. A broken
              // definition must not conceal a second, repairable placement error.
              fields: [
                {
                  id: field.id,
                  name: field.name,
                  // An attribute-value field keeps its type, the only one that refuses a minimum above 0.
                  type: field.type === 'attributeValue' ? 'attributeValue' : 'text',
                  status: field.status,
                  options: [],
                  defaultValue: { kind: 'none' },
                  allowMultiple: field.allowMultiple || descriptorOf(field.type).deployment === 'alwaysMultiple',
                  minItems: field.minItems,
                  maxItems: field.maxItems,
                },
              ],
            });
            return null;
          } catch (error) {
            return {
              message: describeError(error, t),
              rule: failureRule(error, { min: field.minItems, max: field.maxItems }),
            };
          }
        });
        if (occurrenceFailure) {
          add(
            node.id,
            issueLabel(node),
            nodePath,
            'occurrences',
            occurrenceFailure.message,
            SETTINGS_TABS.configuration,
            'model',
            field.name,
            occurrenceFailure.rule,
          );
        }
      }
    }
  };
  visit(document, []);
  if (!modelInvalid) {
    try {
      const node = document.children[0];
      if (fieldDocument && (document.children.length > 1 || (node !== undefined && node.kind !== 'field')))
        throw new Error(t('errors.oneFieldDefinition'));
      // A field document holds no field while its type is still being chosen, and has nothing to judge
      // until it does. The field designer refuses to save without one.
      const artifact = !fieldDocument
        ? templateToJson(buildContainer(document))
        : node?.kind === 'field'
          ? fieldToJson(fieldView(node))
          : null;
      // Construction and round-tripping can normalize an invalid source. Judge the actual emitted
      // document as well, once the settings probes have supplied their more precise diagnostics.
      if (artifact !== null && !pendingValidation) {
        const findings = SchemaArtifactValidator.structure(artifact, fieldDocument ? 'field' : document.kind).findings;
        const mapped = hostFindings(
          document,
          findings.map((finding) => ({
            location: finding.path,
            message: finding.message,
            severity: 'error' as const,
          })),
          fieldDocument,
        );
        mapped.forEach((issue, index) => {
          // The missing source is already reported, in the author's terms.
          if (missingSources.has(issue.nodeId) && issue.setting === 'artifact' && readAsLiteral(findings[index]))
            return;
          const structural: CedValidationIssue & { rule: ValidationRule } = {
            ...issue,
            source: 'model',
            code: findings[index].code,
            rule: { code: findings[index].code, parameters: { path: findings[index].path } },
          };
          if (collectModel) modelIssues.push(structural);
          combinedIssues.push(structural);
        });
      }
    } catch (error) {
      const root = document;
      const structural: CedValidationIssue & { rule: ValidationRule } = {
        nodeId: root.id,
        path: [root.id],
        label: root.name,
        setting: 'artifact',
        tab: 'Display',
        code: 'artifact.invalid',
        rule: failureRule(error, document),
        message: describeError(error, t),
        severity: 'error',
        source: 'model',
        shown: true,
      };
      if (collectModel) modelIssues.push(structural);
      combinedIssues.push(structural);
    }
  }
  return { modelIssues, combinedIssues, pendingValidation };
}
