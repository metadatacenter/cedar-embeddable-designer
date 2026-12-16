import { RegexChecks } from '../model/cedar-template';
import { isBlank, trimInputPadding } from '../model/cedar-model/text-policy';
import { sameRule } from '../model/validation-rule';
import { computed, signal } from '@angular/core';
import { CedSupersededShape, CedValidationReport } from '../../ced-public-api';
import { Translate, translationLocale } from '../../i18n/messages';
import { Field, FieldDefaultValue } from '../models/types';
import {
  ChildNode,
  ContainerDraft,
  fieldView,
  isPlacementKey,
  parentOf,
  updateContainer,
  updateFieldNode,
} from '../model/container-draft';
import { childLocks } from '../model/child-locks';
import {
  artifactNameError,
  DraftIssues,
  inspectDocument,
  validateDocumentWithDrafts,
} from '../model/document-validation';
import { childKeyError, childKeys, keyedChild } from '../model/child-key-policy';
import { descriptorOf } from '../model/cedar-template';
import { reducePrecision } from '../model/precision-change';
import { EditorSession } from './editor-session';
import { SETTINGS_TABS } from '../../shared/settings-tabs';
import type { SettingsInputDraft } from '../../shared/settings-input';

interface Edit {
  id: number;
  setting: string;
  tab: string;
  changes: Partial<Field>;
}
export interface ValidationRecovery {
  edits: Record<string, Edit>;
  inputs: Record<
    string,
    { message: string; tab: string; value?: string | FieldDefaultValue; settings?: SettingsInputDraft }
  >;
  touched: number[];
  quiet: number[];
}
export interface ValidationCheck {
  readonly signal: AbortSignal;
  active(): boolean;
  unchanged(): boolean;
  cancel(): void;
}
interface PendingCheck {
  controller: AbortController;
  id: number;
  node: ChildNode | ContainerDraft;
  message: string;
  tab: string;
}
const nodeOf = (document: ContainerDraft, id: number) =>
  document.id === id ? document : parentOf(document, id)?.children.find((child) => child.id === id);

/** The stable setting identity used by controls, pending edits and the public report. */
export function fieldSetting(changes: Partial<Field>): { setting: string; tab: string } {
  if ('deploymentName' in changes) return { setting: 'key', tab: SETTINGS_TABS.configuration };
  if ('schemaIdentifier' in changes) return { setting: 'identifier', tab: SETTINGS_TABS.fieldMetadata };
  if ('propertyIri' in changes) return { setting: 'propertyIri', tab: SETTINGS_TABS.configuration };
  if ('displayLabel' in changes) return { setting: 'displayName', tab: SETTINGS_TABS.configuration };
  if ('displayDescription' in changes) return { setting: 'display', tab: SETTINGS_TABS.configuration };
  if ('controlledTermConstraints' in changes) return { setting: 'controlledTerms', tab: SETTINGS_TABS.constraints };
  if ('annotations' in changes) return { setting: 'annotations', tab: 'Annotations' };
  if ('duration' in changes) return { setting: 'duration', tab: 'Constraints' };
  if ('numeric' in changes) return { setting: 'numeric', tab: 'Constraints' };
  if ('textConstraints' in changes) return { setting: 'textConstraints', tab: 'Constraints' };
  if ('temporal' in changes) return { setting: 'temporal', tab: 'Constraints' };
  if ('minItems' in changes || 'maxItems' in changes)
    return { setting: 'occurrences', tab: SETTINGS_TABS.configuration };
  if ('hidden' in changes || 'continuePreviousLine' in changes)
    return { setting: 'layout', tab: SETTINGS_TABS.configuration };
  if ('width' in changes || 'height' in changes) return { setting: 'media', tab: 'Content' };
  if ('defaultValue' in changes) return { setting: 'defaultValue', tab: 'Constraints' };
  if ('language' in changes) return { setting: 'language', tab: 'Display' };
  if ('alternateLabels' in changes) return { setting: 'alternateLabels', tab: 'Display' };
  return { setting: 'display', tab: 'Display' };
}

const keyOf = (id: number, setting: string) => `${id}:${setting}`;
/** The settings that place a child in its parent, which a published child still lets its parent change. */
const PLACEMENT_SETTINGS = new Set([
  'key',
  'displayName',
  'display',
  'occurrences',
  'layout',
  'placement',
  'propertyIri',
]);
/** Whether a locked part of the child would refuse these changes. */
const refused = (document: ContainerDraft, id: number, keys: readonly string[]) => {
  const locks = childLocks(document, id);
  return (
    (locks.definition && keys.some((key) => !isPlacementKey(key))) ||
    (locks.placement && keys.some((key) => isPlacementKey(key)))
  );
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Owns pending edits, error visibility and the report for one editor session.
 * Reconciliation runs synchronously at the document boundary, never in a view's
 * change-detection hook. Controls keep input buffers, not independent verdicts.
 */
export class ValidationCoordinator {
  readonly readOnly;
  private readonly regexRevision = signal(0);
  private regex = this.newRegexChecks();
  private newRegexChecks(): RegexChecks {
    return new RegexChecks(() => {
      this.regexRevision.update((value) => value + 1);
      this.session.document.update((document) => document);
    });
  }
  async settled(): Promise<void> {
    this.report();
    while (this.regex.pending) {
      await this.regex.settled();
      this.report();
    }
  }
  dispose(): void {
    this.regex.dispose();
    this.replaceChecks({});
  }

  private editabilityRevision = 0;
  private deferringEvaluation = 0;
  private readonly intents = new Map<number, symbol>();
  private readonly edits = signal<Record<string, Edit>>({});
  private readonly inputErrors = signal<
    Record<string, { message: string; tab: string; value?: string | FieldDefaultValue; settings?: SettingsInputDraft }>
  >({});
  private readonly checks = signal<Record<string, PendingCheck>>({});
  private readonly touchedNames = signal<ReadonlySet<number>>(new Set());
  private readonly quietOptions = signal<ReadonlySet<number>>(new Set());

  private lastEvaluated: {
    document: ContainerDraft;
    edits: Record<string, Edit>;
    inputErrors: Record<string, unknown>;
    checks: Record<string, PendingCheck>;
    touchedNames: ReadonlySet<number>;
    quietOptions: ReadonlySet<number>;
    readOnly: boolean;
    fieldDocument: boolean;
    regexRevision: number;
    langKey: string;
    result: ReturnType<ValidationCoordinator['evaluate']>;
  } | null = null;

  constructor(
    private readonly session: EditorSession,
    private readonly t: Translate,
    private readonly accepted: (id: number, changes: Partial<Field>) => void = () => {},
  ) {
    this.readOnly = session.access.readOnly;
    session.reconcile = (document) => {
      if (this.deferringEvaluation > 0) {
        this.lastEvaluated = null;
        return this.reconcile(document);
      }
      return this.regex.run(() => {
        const next = this.reconcile(document);
        const readOnly = this.session.access.isReadOnly(next);
        this.lastEvaluated = {
          document: next,
          edits: this.edits(),
          inputErrors: this.inputErrors(),
          checks: this.checks(),
          touchedNames: this.touchedNames(),
          quietOptions: this.quietOptions(),
          readOnly,
          fieldDocument: this.session.access.fieldDocument(),
          regexRevision: this.regexRevision(),
          langKey: translationLocale(this.t),
          result: this.evaluate(next, readOnly),
        };
        return next;
      });
    };
  }

  /** Run compound document updates without eagerly evaluating intermediate snapshots. */
  withoutEagerEvaluation<T>(fn: () => T): T {
    this.deferringEvaluation++;
    try {
      return fn();
    } finally {
      this.deferringEvaluation--;
    }
  }

  private evaluate(document: ContainerDraft, readOnly = this.session.access.isReadOnly(document)) {
    const draftIssues: Record<string, DraftIssues[string]> = { ...this.inputErrors() };
    let pendingValidation = false;
    const edits = Object.entries(this.edits());
    for (const [key, edit] of edits) {
      const result = this.candidate(document, edit.id, edit.changes);
      pendingValidation ||= !!result.pendingValidation;
      if (result.error !== null) draftIssues[key] = { message: result.error, tab: edit.tab, setting: result.setting };
    }
    // Reconciliation tries a field's held edits together first. Checking the same joint
    // candidate here keeps its pattern checks alive until they answer.
    for (const id of new Set(edits.map(([, edit]) => edit.id))) {
      const own = edits.filter(([, edit]) => edit.id === id);
      if (own.length > 1)
        pendingValidation ||= !!this.candidate(document, id, Object.assign({}, ...own.map(([, edit]) => edit.changes)))
          .pendingValidation;
    }
    const pendingIssues: DraftIssues = {
      ...Object.fromEntries(
        Object.entries(this.checks()).map(([key, check]) => [key, { message: check.message, tab: check.tab }]),
      ),
      ...draftIssues,
    };
    const { modelReport, report } = validateDocumentWithDrafts(
      document,
      pendingIssues,
      this.t,
      this.session.access.fieldDocument(),
    );
    pendingValidation ||= !!report.pendingValidation;
    return {
      draftIssues,
      pendingIssues,
      modelReport,
      report: {
        ...report,
        valid: report.valid && !pendingValidation,
        canSave: !readOnly && report.canSave && !pendingValidation,
        ...(pendingValidation ? { pendingValidation: true } : {}),
        issues: report.issues.map((issue) => ({
          ...issue,
          shown:
            issue.setting === 'name'
              ? this.touchedNames().has(issue.nodeId)
              : issue.setting !== 'option-0' || this.optionVisible(issue.nodeId, 0),
        })),
      },
    };
  }
  private readonly evaluated = computed(() => {
    const document = this.session.document();
    const edits = this.edits();
    const inputErrors = this.inputErrors();
    const checks = this.checks();
    const touchedNames = this.touchedNames();
    const quietOptions = this.quietOptions();
    const readOnly = this.readOnly();
    const fieldDocument = this.session.access.fieldDocument();
    const regexRevision = this.regexRevision();
    const langKey = translationLocale(this.t);
    const cached = this.lastEvaluated;
    if (
      cached &&
      cached.document === document &&
      cached.edits === edits &&
      cached.inputErrors === inputErrors &&
      cached.checks === checks &&
      cached.touchedNames === touchedNames &&
      cached.quietOptions === quietOptions &&
      cached.readOnly === readOnly &&
      cached.fieldDocument === fieldDocument &&
      cached.regexRevision === regexRevision &&
      cached.langKey === langKey
    ) {
      return cached.result;
    }
    const result = this.regex.run(() => this.evaluate(document, readOnly));
    this.lastEvaluated = {
      document,
      edits,
      inputErrors,
      checks,
      touchedNames,
      quietOptions,
      readOnly,
      fieldDocument,
      regexRevision,
      langKey,
      result,
    };
    return result;
  });
  private readonly draftIssues = computed(() => this.evaluated().draftIssues);
  readonly pendingIssues = computed(() => this.evaluated().pendingIssues);
  readonly modelReport = computed(() => this.evaluated().modelReport);
  private readonly superseded = signal<readonly CedSupersededShape[]>([]);
  /**
   * The stored shapes this session's projection replaced when its artifact was loaded, which a host that
   * retains stored branches must stop retaining. `reset` leaves them alone: a restored draft still edits
   * the artifact that was loaded.
   */
  recordSuperseded(shapes: readonly CedSupersededShape[]): void {
    this.superseded.set(shapes);
  }
  supersededShapes(): readonly CedSupersededShape[] {
    return this.superseded();
  }
  readonly report = computed((): CedValidationReport => {
    const report = this.evaluated().report;
    const superseded = this.superseded();
    return superseded.length ? { ...report, superseded: [...superseded] } : report;
  });
  readonly hasPendingEdits = computed(
    () =>
      Object.keys(this.edits()).length > 0 ||
      Object.keys(this.inputErrors()).length > 0 ||
      Object.keys(this.checks()).length > 0,
  );

  setReadOnly(value: boolean): void {
    if (!this.session.access.setHostReadOnly(value)) return;
    this.editabilityRevision++;
    this.replaceChecks({});
  }
  /** Whether the child's own definition, or the root's, can change. */
  canEdit(id: number): boolean {
    return this.session.access.canEditDefinition(id);
  }
  /** Whether the child's placement in its parent can change. */
  canPlace(id: number): boolean {
    return this.session.access.canEditPlacement(id);
  }

  reset(touched: number[] = []): void {
    this.lastEvaluated = null;
    this.regex.dispose();
    this.regex = this.newRegexChecks();
    this.regexRevision.update((value) => value + 1);
    this.editabilityRevision++;
    this.intents.clear();
    this.edits.set({});
    this.inputErrors.set({});
    this.replaceChecks({});
    this.touchedNames.set(new Set(touched));
    this.quietOptions.set(new Set());
  }

  /** Discard any held edits, input errors, and checks owned by replaced child nodes. */
  clearNodes(ids: ReadonlySet<number>): void {
    const keep = (key: string) => !ids.has(Number(key.slice(0, key.indexOf(':'))));
    const edits = Object.fromEntries(Object.entries(this.edits()).filter(([key]) => keep(key)));
    const inputs = Object.fromEntries(Object.entries(this.inputErrors()).filter(([key]) => keep(key)));
    const checks = Object.fromEntries(Object.entries(this.checks()).filter(([, check]) => !ids.has(check.id)));
    if (!same(this.edits(), edits)) this.edits.set(edits);
    if (!same(this.inputErrors(), inputs)) this.inputErrors.set(inputs);
    if (Object.keys(this.checks()).length !== Object.keys(checks).length) this.replaceChecks(checks);
    for (const id of ids) this.intents.delete(id);
  }

  captureRecovery(): ValidationRecovery {
    // Requests cannot survive a reload. Retain their save gate until the author retries the control.
    const inputs = { ...this.inputErrors() };
    for (const [key, check] of Object.entries(this.checks()))
      inputs[key] ??= { message: check.message, tab: check.tab };
    const present = (id: number) => !!nodeOf(this.session.document(), id);
    return structuredClone({
      edits: this.edits(),
      inputs,
      touched: [...this.touchedNames()].filter(present),
      quiet: [...this.quietOptions()].filter(present),
    });
  }
  restoreRecovery(value: ValidationRecovery): void {
    const copy = structuredClone(value);
    if (!copy?.edits || !copy.inputs || !Array.isArray(copy.touched) || !Array.isArray(copy.quiet)) throw new Error();
    for (const [key, entry] of Object.entries({ ...copy.inputs, ...copy.edits })) {
      const match = key.match(/^(\d+):(.+)$/);
      if (!match || !nodeOf(this.session.document(), Number(match[1])) || typeof entry.tab !== 'string')
        throw new Error();
    }
    for (const [key, edit] of Object.entries(copy.edits))
      if (key !== keyOf(edit.id, edit.setting) || !edit.changes || typeof edit.changes !== 'object') throw new Error();
    for (const input of Object.values(copy.inputs)) if (typeof input.message !== 'string') throw new Error();
    if (
      [...copy.touched, ...copy.quiet].some((id) => !Number.isSafeInteger(id) || !nodeOf(this.session.document(), id))
    )
      throw new Error();
    this.reset(copy.touched);
    this.edits.set(copy.edits);
    this.inputErrors.set(copy.inputs);
    this.quietOptions.set(new Set(copy.quiet));
  }
  startOption(id: number): void {
    this.quietOptions.update((ids) => new Set([...ids, id]));
  }
  touchName(id: number): void {
    this.touchedNames.update((ids) => new Set([...ids, id]));
    // Once naming has finished, an unfinished option must explain the save gate.
    this.touchOption(id, 0);
  }
  nameError(id: number, name: string, kind: ContainerDraft['kind'] | 'field'): string | null {
    return this.touchedNames().has(id) ? artifactNameError(name, kind, this.t) : null;
  }
  /** A display name the author cleared, reported as a blank name is: once they have left it. */
  displayNameError(id: number): string | null {
    const issue = this.draftIssues()[keyOf(id, 'displayName')];
    return issue?.setting === 'name' && this.touchedNames().has(id) ? issue.message : null;
  }
  /** A display name the author cleared, which its inputs keep showing until they write another. */
  clearedDisplayName(id: number): string | undefined {
    const label = this.edits()[keyOf(id, 'displayName')]?.changes.displayLabel;
    return label !== undefined && isBlank(label) ? label : undefined;
  }
  touchOption(id: number, index: number): void {
    if (index === 0 && this.quietOptions().has(id))
      this.quietOptions.update((ids) => new Set([...ids].filter((candidate) => candidate !== id)));
  }
  optionVisible(id: number, index: number): boolean {
    return index !== 0 || !this.quietOptions().has(id);
  }

  /** Syntax and asynchronous failures have no typed value to retry. */
  setInputError(
    id: number,
    setting: string,
    message: string | null,
    tab: string,
    value?: string | FieldDefaultValue,
    settings?: SettingsInputDraft,
  ): void {
    if (
      message &&
      (PLACEMENT_SETTINGS.has(setting) && !this.session.access.fieldDocument() ? !this.canPlace(id) : !this.canEdit(id))
    )
      return;
    const key = keyOf(id, setting);
    this.inputErrors.update((previous) => {
      const next = { ...previous };
      if (message)
        next[key] = {
          message,
          tab,
          ...(value === undefined ? {} : { value: structuredClone(value) }),
          ...(settings ? { settings: structuredClone(settings) } : {}),
        };
      else delete next[key];
      return same(previous, next) ? previous : next;
    });
    if (message) {
      this.intents.set(id, Symbol());
      this.discardEdit(key);
      this.replaceChecks(Object.fromEntries(Object.entries(this.checks()).filter(([, check]) => check.id !== id)));
    }
  }
  private discardEdit(key: string): void {
    if (!this.edits()[key]) return;
    const next = { ...this.edits() };
    delete next[key];
    this.edits.set(next);
  }
  inputValue(id: number, setting: string): string | FieldDefaultValue | undefined {
    return structuredClone(this.inputErrors()[keyOf(id, setting)]?.value);
  }
  inputError(id: number, setting: string): string | null {
    return this.inputErrors()[keyOf(id, setting)]?.message ?? null;
  }
  settingsInput(id: number, setting: string): SettingsInputDraft | undefined {
    return structuredClone(this.inputErrors()[keyOf(id, setting)]?.settings);
  }
  beginCheck(id: number, setting: string, message: string, tab = 'Constraints'): ValidationCheck {
    const node = nodeOf(this.session.document(), id);
    if (!node || !this.canEdit(id))
      return { signal: AbortSignal.abort(), active: () => false, unchanged: () => false, cancel: () => {} };
    this.intents.set(id, Symbol());
    const key = keyOf(id, setting);
    const check = { id, node, message, tab, controller: new AbortController() };
    this.replaceChecks({
      ...Object.fromEntries(Object.entries(this.checks()).filter(([, pending]) => pending.id !== id)),
      [key]: check,
    });
    const unchanged = this.captureIntent(id);
    return {
      signal: check.controller.signal,
      active: () => this.checks()[key] === check && unchanged(),
      unchanged,
      cancel: () => {
        if (this.checks()[key] !== check) return;
        const next = { ...this.checks() };
        delete next[key];
        this.replaceChecks(next);
      },
    };
  }
  /** A recovery belongs to the latest attempt, including attempts rejected before commit. */
  captureIntent(id: number): () => boolean {
    const node = nodeOf(this.session.document(), id);
    const intent = this.intents.get(id);
    const revision = this.editabilityRevision;
    return () =>
      revision === this.editabilityRevision &&
      intent === this.intents.get(id) &&
      this.canEdit(id) &&
      nodeOf(this.session.document(), id) === node;
  }
  private replaceChecks(next: Record<string, PendingCheck>): void {
    const previous = this.checks();
    this.checks.set(next);
    for (const [key, check] of Object.entries(previous)) if (next[key] !== check) check.controller.abort();
  }
  /** Whether any asynchronous check is running, while the report shows its interim state. */
  readonly checking = computed(() => Object.keys(this.checks()).length > 0);
  isChecking(id: number, setting: string): boolean {
    return !!this.checks()[keyOf(id, setting)];
  }
  error(id: number, setting: string): string | null {
    return this.draftIssues()[keyOf(id, setting)]?.message ?? null;
  }
  changes(id: number): Partial<Field> {
    return structuredClone(
      Object.assign(
        {},
        ...Object.values(this.edits())
          .filter((edit) => edit.id === id)
          .map((edit) => edit.changes),
        ...Object.entries(this.inputErrors())
          .filter(([key]) => key.startsWith(`${id}:`))
          .map(([, input]) => input.settings?.changes ?? {}),
      ),
    );
  }
  submit(id: number, changes: Partial<Field>, setting: string, tab: string): string | null {
    if (this.readOnly()) return this.t('fieldElement.readOnly');
    if (!parentOf(this.session.document(), id)) return this.t('errors.elementMissing');
    if (!this.session.access.canChange(id, Object.keys(changes))) return this.t('errors.publishedReadOnly');
    this.intents.set(id, Symbol());
    // A new editing intent supersedes checks of the previous field, even if
    // this edit is held as a draft instead of changing the accepted document.
    this.replaceChecks(Object.fromEntries(Object.entries(this.checks()).filter(([, check]) => check.id !== id)));
    const key = keyOf(id, setting);
    this.setInputError(id, setting, null, tab);
    this.edits.update((previous) => ({
      ...previous,
      [key]: { id, changes: structuredClone(changes), setting, tab },
    }));
    this.session.document.update((document) => document);
    return this.error(id, setting);
  }

  /** Submit multiple independent edits and reconcile the document once. */
  submitMany(entries: ReadonlyArray<{ id: number; changes: Partial<Field>; setting: string; tab: string }>): void {
    if (this.readOnly()) return;
    const document = this.session.document();
    const accepted: Array<{ id: number; changes: Partial<Field>; setting: string; tab: string; key: string }> = [];
    const touchedIds = new Set<number>();
    for (const entry of entries) {
      if (!parentOf(document, entry.id)) continue;
      if (!this.session.access.canChange(entry.id, Object.keys(entry.changes))) continue;
      const key = keyOf(entry.id, entry.setting);
      accepted.push({ ...entry, key });
      touchedIds.add(entry.id);
    }
    if (accepted.length > 0) {
      for (const id of touchedIds) this.intents.set(id, Symbol());
      this.replaceChecks(
        Object.fromEntries(Object.entries(this.checks()).filter(([, check]) => !touchedIds.has(check.id))),
      );
      this.inputErrors.update((previous) => {
        const next = { ...previous };
        let changed = false;
        for (const entry of accepted) {
          if (entry.key in next) {
            delete next[entry.key];
            changed = true;
          }
        }
        return changed ? next : previous;
      });
      this.edits.update((previous) => {
        const next = { ...previous };
        for (const entry of accepted) {
          next[entry.key] = {
            id: entry.id,
            changes: structuredClone(entry.changes),
            setting: entry.setting,
            tab: entry.tab,
          };
        }
        return next;
      });
    }
    this.session.document.update((doc) => doc);
  }

  keyError(document: ContainerDraft, id: number, value: string): string | null {
    const parent = parentOf(document, id);
    if (!parent) return this.t('errors.elementMissing');
    const node = parent.children.find((child) => child.id === id)!;
    const key = trimInputPadding(value);
    const invalid = childKeyError(
      key,
      node.kind === 'field' && node.definition.type === 'attributeValue',
      this.t,
      parent.kind,
    );
    if (invalid) return invalid;
    // The parent may already hold a blank or repeated key; that is reported elsewhere, so read leniently.
    const keys = childKeys(parent.children.map(keyedChild), parent.kind);
    return parent.children.some((child, index) => child.id !== id && keys[index] === key)
      ? this.t('validation.key.duplicate')
      : null;
  }

  private candidate(
    document: ContainerDraft,
    id: number,
    changes: Partial<Field>,
  ): { node?: ChildNode; error: string | null; setting?: string; pendingValidation?: boolean } {
    const parent = parentOf(document, id);
    const node = parent?.children.find((child) => child.id === id);
    if (!node || !parent) return { error: this.t('errors.elementMissing') };
    if (refused(document, id, Object.keys(changes))) return { error: this.t('errors.publishedReadOnly') };
    if (changes.deploymentName !== undefined) {
      const error = this.keyError(document, id, changes.deploymentName);
      if (error) return { error };
      changes = { ...changes, deploymentName: trimInputPadding(changes.deploymentName) };
    }
    // A cleared display name waits for another. It is reported as a blank name is, at the header's name.
    if (changes.displayLabel !== undefined && isBlank(changes.displayLabel))
      return { error: this.t('validation.displayNameRequired'), setting: 'name' };
    if (node.kind === 'field') {
      const current = fieldView(node);
      changes = reducePrecision(current, changes);
      const value = changes.defaultValue ?? current.defaultValue;
      if (changes.temporal?.timezoneEnabled === false && value.kind === 'temporal')
        changes = { ...changes, defaultValue: { ...value, value: value.value.replace(/(?:Z|[+-]\d{2}:\d{2})$/, '') } };
    }
    const next: ChildNode =
      node.kind === 'field'
        ? updateFieldNode(node, changes)
        : { ...node, placement: { ...node.placement, ...changes } };
    // Validate this node, not its siblings or descendants. Existing defects may
    // remain while the author repairs a different setting on an imported node.
    const ownIssues = (child: ChildNode) =>
      inspectDocument(
        {
          id: -1,
          kind: parent.kind,
          name: 'Validation',
          description: '',
          identifier: 'urn:ced:validation',
          version: '0.0.1',
          children: [
            child.kind === 'element' ? { ...child, definition: { ...child.definition, children: [] } } : child,
          ],
        },
        {},
        this.t,
      );
    const before = ownIssues(node).issues;
    const after = ownIssues(next);
    const error = after.issues
      .filter((issue) => issue.setting !== 'name' && !issue.setting.startsWith('option-'))
      .find((issue) => !before.some((old) => old.setting === issue.setting && sameRule(old.rule, issue.rule)));
    // Grouped edits still own their errors; a malformed pattern identifies its exact repair control.
    return {
      node: next,
      error: error?.message ?? null,
      setting: error?.setting === 'regex' ? 'regex' : undefined,
      pendingValidation: after.pendingValidation,
    };
  }

  private reconcile(document: ContainerDraft): ContainerDraft {
    const edits = { ...this.edits() };
    const inputs = { ...this.inputErrors() };
    const checks = { ...this.checks() };
    const available = (id: number, setting: string, changes?: Partial<Field>) => {
      const node = parentOf(document, id)?.children.find((child) => child.id === id);
      if (!node) return id === document.id;
      const locks = childLocks(document, id);
      if (
        changes
          ? refused(document, id, Object.keys(changes))
          : PLACEMENT_SETTINGS.has(setting)
            ? locks.placement
            : locks.definition
      )
        return false;
      return !(
        (node.kind === 'field' &&
          setting === 'occurrences' &&
          !changes?.allowMultiple &&
          !node.placement.allowMultiple &&
          descriptorOf(node.definition.type).deployment !== 'alwaysMultiple') ||
        (node.kind === 'element' &&
          setting === 'placement' &&
          !changes?.allowMultiple &&
          !node.placement.allowMultiple &&
          (changes === undefined || changes.minItems !== undefined || changes.maxItems !== undefined))
      );
    };
    for (const [key, edit] of Object.entries(edits))
      if (!available(edit.id, edit.setting, edit.changes)) delete edits[key];
    for (const key of Object.keys(inputs)) {
      const [id, setting] = key.split(':');
      if (!available(Number(id), setting)) delete inputs[key];
    }
    const pending = (id: number, changes: Partial<Field>): boolean =>
      !!this.candidate(document, id, changes).pendingValidation;
    const commit = (id: number, changes: Partial<Field>): boolean => {
      if (!this.session.access.canChange(id, Object.keys(changes), document)) return false;
      const result = this.candidate(document, id, changes);
      if (result.pendingValidation || result.error !== null || !result.node) return false;
      const parent = parentOf(document, id)!;
      this.accepted(id, changes);
      document = updateContainer(document, parent.id, (container) => ({
        ...container,
        children: container.children.map((child) => (child.id === id ? result.node! : child)),
      }));
      return true;
    };
    // Joint validation permits mutually dependent corrections (a bound and its
    // default). Independent valid edits still land if another draft is invalid.
    // While a field's pattern check is pending, none of its edits land alone: a
    // default would otherwise be judged against the pattern the check replaces.
    let progress = true;
    while (progress) {
      progress = false;
      for (const id of new Set(Object.values(edits).map((edit) => edit.id))) {
        const entries = Object.entries(edits).filter(([, edit]) => edit.id === id);
        const joint = Object.assign({}, ...entries.map(([, edit]) => edit.changes));
        if (commit(id, joint)) {
          for (const [key] of entries) delete edits[key];
          progress = true;
        } else if (pending(id, joint) || entries.some(([, edit]) => pending(id, edit.changes))) {
          continue;
        } else {
          for (const [key, edit] of entries)
            if (commit(id, edit.changes)) {
              delete edits[key];
              progress = true;
            }
        }
      }
    }
    if (!same(this.edits(), edits)) this.edits.set(edits);
    if (!same(this.inputErrors(), inputs)) this.inputErrors.set(inputs);
    for (const [key, check] of Object.entries(checks))
      if (nodeOf(document, check.id) !== check.node) delete checks[key];
    if (Object.keys(this.checks()).length !== Object.keys(checks).length) this.replaceChecks(checks);
    return document;
  }
}
