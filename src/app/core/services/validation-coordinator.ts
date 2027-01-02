import { RegexChecks } from '../model/cedar-template';
import { isBlank, trimInputPadding } from '../model/cedar-model/text-policy';
import { sameRule } from '../model/validation-rule';
import { computed, signal } from '@angular/core';
import { CedSupersededShape, CedValidationIssue, CedValidationReport } from '../../ced-public-api';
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
  MISSING_TERMS_SOURCE,
  optionIssue,
  repeatedKeyMessage,
  validateDocumentWithDrafts,
} from '../model/document-validation';
import { elementDisplayName, fieldDisplayName } from '../model/field-display-name';
import { unfinishedSettings } from '../model/unfinished-settings';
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
  /**
   * The boxes whose author has yet to leave them, by child and setting. What is wrong with one blocks
   * a save at once and is shown once its author moves on, as a blank name is.
   */
  private readonly quietBoxes = signal<ReadonlySet<string>>(new Set());
  /** The held-back boxes whose author is leaving them with a press that has yet to finish. */
  private leaving = new Set<string>();
  /** The unfinished settings that came with a stored artifact. They are pointed out and block nothing. */
  private readonly inherited = signal<ReadonlySet<string>>(new Set());

  private lastEvaluated: {
    document: ContainerDraft;
    edits: Record<string, Edit>;
    inputErrors: Record<string, unknown>;
    checks: Record<string, PendingCheck>;
    touchedNames: ReadonlySet<number>;
    quietBoxes: ReadonlySet<string>;
    inherited: ReadonlySet<string>;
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
          quietBoxes: this.quietBoxes(),
          inherited: this.inherited(),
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
    const unfinished = readOnly ? [] : this.unfinished(document, report.issues);
    const supersededContent = new Set(
      unfinished
        .filter((issue) => issue.setting === 'content' && issue.severity === 'error')
        .map((issue) => issue.nodeId),
    );
    const baseIssues = supersededContent.size
      ? report.issues.filter(
          (issue) => !(issue.source === 'model' && issue.setting === 'content' && supersededContent.has(issue.nodeId)),
        )
      : report.issues;
    const refused = unfinished.some((issue) => issue.severity === 'error');
    return {
      draftIssues,
      pendingIssues,
      modelReport,
      report: {
        ...report,
        valid: report.valid && !refused && !pendingValidation,
        canSave: !readOnly && report.canSave && !refused && !pendingValidation,
        ...(pendingValidation ? { pendingValidation: true } : {}),
        issues: [...baseIssues, ...unfinished].map((issue) => ({ ...issue, shown: this.shown(issue) })),
      },
    };
  }
  /**
   * Whether an issue is listed yet. A new child's name waits until its author has left the name box, and
   * so does what is still to be filled in. Any other box waits until its author leaves it.
   */
  private shown(issue: Pick<CedValidationIssue, 'nodeId' | 'setting' | 'severity' | 'source'>): boolean {
    if (this.quietBoxes().has(keyOf(issue.nodeId, issue.setting))) return false;
    const waits = issue.setting === 'name' || (issue.severity === 'warning' && issue.source === 'model');
    return !waits || this.nameTouched(issue.nodeId);
  }
  nameTouched(id: number): boolean {
    return this.touchedNames().has(id);
  }
  /** The designer's own findings, except on a setting the report already refuses for another reason. */
  private unfinished(document: ContainerDraft, issues: readonly CedValidationIssue[]): CedValidationIssue[] {
    const inherited = this.inherited();
    return unfinishedSettings(document, this.t, this.session.access.fieldDocument())
      .filter(
        ({ node, setting, severity }) =>
          !issues.some(
            (issue) =>
              issue.nodeId === node.id &&
              issue.setting === setting &&
              !(setting === 'content' && severity === 'error' && issue.source === 'model'),
          ),
      )
      .map(({ node, path, setting, tab, message, severity, mark }) => ({
        nodeId: node.id,
        path: [...path],
        label: node.kind === 'field' ? fieldDisplayName(fieldView(node)) : elementDisplayName(node),
        setting,
        tab,
        code: `${setting}.unfinished`,
        message,
        severity: inherited.has(mark) ? 'warning' : severity,
        source: 'model',
        shown: true,
      }));
  }
  /**
   * Take what is unfinished in these children, or in the whole document, as how it was stored. A
   * template saved before a rule existed can then still be saved after an unrelated edit.
   */
  inherit(ids?: readonly number[]): void {
    const found = unfinishedSettings(this.session.document(), this.t, this.session.access.fieldDocument()).filter(
      ({ path }) => !ids || path.some((id) => ids.includes(id)),
    );
    // A stored child was named elsewhere, so its author is not still at its name.
    this.touchedNames.update((touched) => new Set([...touched, ...found.map(({ node }) => node.id)]));
    this.inherited.update((marks) => new Set([...(ids ? marks : []), ...found.map(({ mark }) => mark)]));
  }
  private readonly evaluated = computed(() => {
    const document = this.session.document();
    const edits = this.edits();
    const inputErrors = this.inputErrors();
    const checks = this.checks();
    const touchedNames = this.touchedNames();
    const quietBoxes = this.quietBoxes();
    const inherited = this.inherited();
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
      cached.quietBoxes === quietBoxes &&
      cached.inherited === inherited &&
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
      quietBoxes,
      inherited,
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
    this.quietBoxes.set(new Set());
    this.inherited.set(new Set());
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

  /** Hold back what is wrong with a box while its author is in it. */
  startBox(id: number, setting: string): void {
    const key = keyOf(id, setting);
    if (!this.quietBoxes().has(key)) this.quietBoxes.update((boxes) => new Set([...boxes, key]));
  }
  touchBox(id: number, setting: string): void {
    const key = keyOf(id, setting);
    if (this.quietBoxes().has(key))
      this.quietBoxes.update((boxes) => new Set([...boxes].filter((candidate) => candidate !== key)));
  }
  /** Note that a box is being left. `boxesLeft` then shows what is wrong with it. */
  leaveBox(id: number, setting: string): void {
    this.leaving.add(keyOf(id, setting));
  }
  boxesLeft(): void {
    const { leaving } = this;
    this.leaving = new Set();
    if ([...leaving].some((key) => this.quietBoxes().has(key)))
      this.quietBoxes.update((boxes) => new Set([...boxes].filter((key) => !leaving.has(key))));
  }
  startOption(id: number, index = 0): void {
    this.startBox(id, `option-${index}`);
  }
  /** Hold back what a new field has yet to be given until its author has named it. */
  startField(field: Field): void {
    if (field.options[0] === '') this.startOption(field.id);
    if (field.type === 'controlledTerms') this.startBox(field.id, 'controlledTerms');
  }
  /** Keep each held-back option with its box when options are put in at `index`, or taken out for `count` below 0. */
  shiftOptions(id: number, index: number, count: number): void {
    const prefix = keyOf(id, 'option-');
    const shifted = (boxes: ReadonlySet<string>) =>
      new Set(
        [...boxes].flatMap((key) => {
          if (!key.startsWith(prefix)) return [key];
          const at = Number(key.slice(prefix.length));
          if (at < index) return [key];
          return count < 0 && at < index - count ? [] : [`${prefix}${at + count}`];
        }),
      );
    this.quietBoxes.update(shifted);
    this.leaving = shifted(this.leaving);
  }
  touchName(id: number): void {
    this.touchedNames.update((ids) => new Set([...ids, id]));
    // Once naming has finished, an unfinished option or a missing source of terms must explain the save gate.
    this.touchOption(id, 0);
    this.touchBox(id, 'controlledTerms');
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
    this.touchBox(id, `option-${index}`);
  }
  /** What is wrong with an option, once its author has left its box. */
  optionError(id: number, options: readonly string[], index: number): string | null {
    return this.quietBoxes().has(keyOf(id, `option-${index}`)) ? null : optionIssue(options, index, this.t);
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
    const invalid = childKeyError(key, this.t);
    if (invalid) return invalid;
    // The parent may already hold a blank or repeated key; that is reported elsewhere, so read leniently.
    const keys = childKeys(parent.children.map(keyedChild));
    return parent.children.some((child, index) => child.id !== id && keys[index] === key)
      ? repeatedKeyMessage(parent, node, key, this.t)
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
    // A blank name, a blank option and a missing source of terms are states an author passes through.
    // Each keeps the document from being saved without refusing the edit that leaves it so.
    const error = after.issues
      .filter(
        (issue) =>
          issue.setting !== 'name' && !issue.setting.startsWith('option-') && issue.rule.code !== MISSING_TERMS_SOURCE,
      )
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
