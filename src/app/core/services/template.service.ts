import { DefaultSemanticChecks } from './default-semantic-checks';
import { isBlank, trimInputPadding } from '../model/cedar-model/text-policy';
import { JsonSourcePolicy } from '../model/cedar-template';
import {
  elementDisplayDescription,
  elementDisplayName,
  fieldDisplayDescription,
  fieldDisplayName,
} from '../model/field-display-name';
import { fieldSetting, ValidationCoordinator } from './validation-coordinator';
import {
  CedChildSource,
  CedHostFinding,
  CedJsonObject,
  CedValidationIssue,
  CedValueConstraintSource,
} from '../../ced-public-api';
import { hostFindings } from '../model/host-findings';
import { retainSessionIds } from '../model/retain-session-ids';
import { EditorSession } from './editor-session';
import { TerminologyService } from './terminology.service';
import { TerminologyEditCommands } from './terminology-edit-commands';
import {
  containerFromFlat,
  newNodeId,
  ContainerDraft,
  ChildNode,
  ElementNode,
  fieldNode,
  containers,
  moveChild,
  parentOf,
  updateContainer,
  allowedInContainer,
  findContainer,
} from '../model/container-draft';
import { FieldLibraryService } from './field-library.service';
import { forkedChild, importedChild, replacedChild } from '../model/child-identity';
import { versionState } from '../model/version-state';
import { childKeys, deploymentKeys, keyedChild } from '../model/child-key-policy';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { SETTINGS_TABS } from '../../shared/settings-tabs';
import { countKey, LocalizedError, message } from '../../i18n/messages';
import { Injectable, Injector, signal, computed, inject, effect, DestroyRef } from '@angular/core';
import { Field, FieldDefaultValue, CustomField, ControlledTermSet, UserPreferences } from '../models/types';
import { PreferencesService } from './preferences.service';
import {
  allowsOptions,
  defaultValueError,
  isDraftCompatibleWithFieldType,
  isValueConstraintResolutionError,
  materializeValueConstraintToFieldPatch,
  newElementIdentifier,
  newFieldIdentity,
  newTemplateIdentifier,
  readContainer,
  readField,
  readValueConstraint,
  referencedValueConstraintsOf,
  buildContainer,
  containerPreview,
  PREVIEW_ELEMENT_KEY,
  newContainer,
  templateToJson,
  supersededShapes,
} from '../model/cedar-template';

export { FIELD_TYPES } from '../models/types';

type BindFailure = {
  ok: false;
  reason: 'locked' | 'invalid' | 'incompatible-type' | 'incompatible-default';
  message: string;
  /** Resolved referenced value constraints retained when waiting to clear an incompatible default. */
  referencedArtifacts?: readonly CedJsonObject[];
};
/** What binding a field to a published value constraint did, or why it did nothing. */
export type BindOutcome = { ok: true } | BindFailure;

/** A control that should take focus once it renders: a child's card, or a container's Add field. */
export type FocusRequest =
  { readonly kind: 'card'; readonly id: number } | { readonly kind: 'add-field'; readonly containerId: number };

/**
 * What a child brought into a parent from elsewhere takes from itself: its display name and
 * display description are its own name and description. Its key is its name too, which
 * `takeKeyFromName` gives it once the child is in place.
 */
function copiedPlacement(name: string, description: string) {
  return { displayLabel: name, displayDescription: description };
}

/** Every container and child whose name the author can see, throughout the document. */
function namedIds(container: ContainerDraft): number[] {
  return [
    container.id,
    ...container.children.flatMap((node) =>
      node.kind === 'element' ? [node.id, ...namedIds(node.definition)] : [node.id],
    ),
  ];
}

/**
 * The three fields a new template opens with, minted fresh with stable identities.
 *
 * Each is keyed by its name, as a new child is once it has been named, so renaming one leaves its key
 * where it is.
 */
function starterFields(): Field[] {
  return [
    {
      id: 1,
      ...newFieldIdentity(),
      type: 'text',
      name: 'Title',
      deploymentName: 'Title',
      status: 'required',
      options: [],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    },
    {
      id: 2,
      ...newFieldIdentity(),
      type: 'multipleChoice',
      name: 'Category',
      deploymentName: 'Category',
      status: 'optional',
      options: ['Option A', 'Option B'],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    },
    {
      id: 3,
      ...newFieldIdentity(),
      type: 'date',
      name: 'Publication Date',
      deploymentName: 'Publication Date',
      status: 'optional',
      options: [],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    },
  ];
}

/** Keep selected options tied to their labels as the author edits the option list. */
function choiceDefault(field: Field, options: string[], renamed?: { from: string; to: string }): FieldDefaultValue {
  const value = field.defaultValue;
  if (value.kind !== 'literal' && value.kind !== 'literals') return value;
  const selected = (value.kind === 'literal' ? [value.value] : value.values)
    .map((label) => (renamed && label === renamed.from ? renamed.to : label))
    .filter((label) => !isBlank(label) && (options.includes(label) || !field.options.includes(label)));
  if (!selected.length) return { kind: 'none' };
  return value.kind === 'literal'
    ? { kind: 'literal', value: selected[0] }
    : { kind: 'literals', values: [...new Set(selected)] };
}

const inserted = (options: readonly string[], index: number, values: readonly string[]): string[] => [
  ...options.slice(0, index),
  ...values,
  ...options.slice(index),
];

/**
 * A preview's wrapper without the version and status it was built with. The editor heads the form with
 * both as the template's, and the wrapper is no template the author has.
 */
function unversioned<T extends object>(wrapper: T): T {
  const shown = { ...wrapper } as Record<string, unknown>;
  delete shown['pav:version'];
  delete shown['bibo:status'];
  return shown as T;
}

@Injectable({
  providedIn: 'root',
})
export class TemplateService {
  /**
   * The children whose key still follows their name: a new child, until its name first loses focus.
   * After that the key is the author's, and a rename leaves it where it is.
   */
  private readonly automaticKeys = new Set<number>();

  /**
   * The children whose display name and own name are one value: a new child, until its name first
   * loses focus. After that a display-name edit leaves the name alone, as it does on a child brought
   * in from elsewhere, which takes its display name from its name once.
   */
  private readonly linkedNames = new Set<number>();
  /**
   * The children whose display description and own description are one value: a new child, until
   * its description first loses focus.
   */
  private readonly linkedDescriptions = new Set<number>();

  /**
   * The key a child takes from its name: the name as written, which is CEDAR's convention, or none
   * while the child has no name, so an unnamed child is not reported for a blank key. A name that
   * clashes with a sibling's key, or is reserved, is kept and reported, so the author sees it.
   */
  private generatedKey(name: string): string | undefined {
    return isBlank(name) ? undefined : trimInputPadding(name);
  }
  /** Set while a key is taken from a name, which is not the author choosing one. */
  private takingKey = false;

  /**
   * Gives a child the key its name gives. A key the parent accepts lands; one that clashes or is
   * reserved stays as a pending edit, reported at once, while the child keeps a usable key.
   */
  private takeKeyFromName(id: number, name: string): void {
    // A field designed on its own has no parent to key it in.
    if (this.fieldDocumentMode()) return;
    const node = parentOf(this.session.document(), id)?.children.find((child) => child.id === id);
    if (!node) return;
    const deploymentName = this.generatedKey(name);
    this.takingKey = true;
    try {
      if (node.kind === 'element') this.updateElementPlacement(id, { deploymentName }, 'key');
      else this.updateFieldSettings(id, { deploymentName });
    } finally {
      this.takingKey = false;
    }
    if (this.validation.error(id, 'key')) this.automaticKeys.add(id);
  }

  /** Lets the name a parent shows a child by settle a key the child's own name could not have. */
  private rekeyFromDisplayName(id: number, name: string): void {
    if (this.automaticKeys.has(id)) this.takeKeyFromName(id, name);
  }

  readonly preferencesService = inject(PreferencesService);
  /** The language validation messages and errors are rendered in. */
  private readonly i18n = inject(CedLanguageService);
  /** For work that outlives the view that asked for it, such as focus on a row another list will draw. */
  readonly injector = inject(Injector);

  /** A standalone field has no container-owned placement settings. */
  get fieldDocumentMode() {
    return this.access.fieldDocument;
  }

  readonly fieldEditorConfig = signal<{ bridgeBaseUrl?: string; terminologyBaseUrl?: string }>({});

  readonly session = new EditorSession(
    containerFromFlat({
      name: '',
      description: '',
      identifier: '',
      version: '0.0.1',
      fields: starterFields(),
    }),
  );
  readonly access = this.session.access;
  readonly templateName = this.session.property('name');
  readonly loadError = signal<string | null>(null);
  readonly validation = new ValidationCoordinator(this.session, this.i18n.t, (id, changes) => {
    if ('deploymentName' in changes && !this.takingKey) this.automaticKeys.delete(id);
  });
  readonly terminologyEdits = new TerminologyEditCommands(this, inject(TerminologyService), this.i18n);
  readonly nameFocusRequest = signal<number | null>(null);
  /** Whether a child's author is still typing the name its key comes from, so that key may yet change. */
  namingUnderway(id: number): boolean {
    return this.automaticKeys.has(id) && !this.validation.nameTouched(id);
  }
  touchName(id: number): void {
    this.validation.touchName(id);
    const node = parentOf(this.session.document(), id)?.children.find((child) => child.id === id);
    // A key another child already has is not settled. It goes on following the name, so that giving
    // the child another name, which is what the refusal asks for, also gives it another key.
    if (node && !isBlank(node.definition.name) && !this.validation.error(id, 'key')) {
      this.automaticKeys.delete(id);
      this.linkedNames.delete(id);
    }
  }
  /** Leaving a description the author has written ends its link to the other one. */
  touchDescription(id: number): void {
    const node = parentOf(this.session.document(), id)?.children.find((child) => child.id === id);
    if (!node) return;
    const description = node.kind === 'field' ? (node.definition.helpText ?? '') : node.definition.description;
    if (!isBlank(description)) this.linkedDescriptions.delete(id);
  }
  /** Definition editability, including host access and publication ownership. */
  definitionLocked(id: number): boolean {
    return !this.access.canEditDefinition(id);
  }
  /** Parent-owned placement editability; roots have no placement. */
  placementLocked(id: number): boolean {
    return !this.access.canEditPlacement(id);
  }
  nameError(id: number, name: string, kind: 'field' | 'element' | 'template'): string | null {
    return this.access.readOnly()
      ? null
      : (this.validation.nameError(id, name, kind) ??
          this.validation.displayNameError(id) ??
          this.displayedIssues().find(
            (issue) => issue.source === 'host' && issue.nodeId === id && issue.setting === 'name',
          )?.message ??
          null);
  }
  touchOption(id: number, index: number): void {
    this.validation.touchOption(id, index);
  }
  optionError(id: number, index: number): string | null {
    if (this.access.readOnly()) return null;
    return this.validation.optionError(id, this.fieldOf(id)?.options ?? [], index);
  }
  /** Note that an option's box is being left. `boxesLeft` then shows what is wrong with it. */
  leaveOption(id: number, index: number): void {
    this.validation.leaveBox(id, `option-${index}`);
  }
  leaveContent(id: number): void {
    this.validation.leaveBox(id, 'content');
  }
  boxesLeft(): void {
    this.validation.boxesLeft();
  }
  touchContent(id: number): void {
    this.validation.touchBox(id, 'content');
  }
  /**
   * Inline authoring markers are hidden during inspection. The separate read-only
   * summary and public report still expose every validation finding.
   */
  readonly displayedIssues = computed(() =>
    this.validation.readOnly() ? [] : this.validationReport().issues.filter((issue) => issue.severity === 'error'),
  );
  readonly visibleIssues = computed(() => this.displayedIssues().filter((issue) => issue.shown));
  private readonly visibleIssuesByNode = computed(() => {
    const map = new Map<number, CedValidationIssue[]>();
    for (const issue of this.visibleIssues()) {
      for (const id of issue.path) {
        const list = map.get(id);
        if (list) list.push(issue);
        else map.set(id, [issue]);
      }
    }
    return map;
  });
  private readonly tabErrorsByNode = computed(() => {
    const map = new Map<number, Set<string>>();
    for (const issue of this.visibleIssues()) {
      if (issue.setting === 'name') continue;
      let tabs = map.get(issue.nodeId);
      if (!tabs) {
        tabs = new Set();
        map.set(issue.nodeId, tabs);
      }
      tabs.add(issue.tab);
    }
    return map;
  });
  visibleIssuesFor(id: number): CedValidationIssue[] {
    return this.visibleIssuesByNode().get(id) ?? [];
  }
  tabHasErrors(id: number, tab: string): boolean {
    return this.tabErrorsByNode().get(id)?.has(tab) ?? false;
  }
  readonly validationTarget = signal<CedValidationIssue | null>(null);
  setSettingsError(id: number, setting: string, message: string | null, tab = 'Constraints'): void {
    this.validation.setInputError(id, setting, message, tab);
  }
  private readonly hostReport = signal<{ document: ContainerDraft; findings: CedHostFinding[] } | null>(null);
  setHostFindings(findings: CedHostFinding[]): void {
    // Copy host-owned data. No input assignment edits the artifact or pending settings.
    if (
      !Array.isArray(findings) ||
      findings.some(
        (f) =>
          !f ||
          typeof f.location !== 'string' ||
          typeof f.message !== 'string' ||
          !['error', 'warning'].includes(f.severity),
      )
    )
      throw new TypeError('Validation findings require a location, message and error/warning severity');
    const previous = this.hostReport()?.findings ?? [];
    this.hostReport.set(
      findings.length ? { document: this.document(), findings: JsonSourcePolicy.clone(findings) } : null,
    );
    // A host that reports the same set again, or keeps reporting none, says nothing new.
    if (JSON.stringify(findings) === JSON.stringify(previous)) return;
    if (findings.length) this.announce(this.hostFindingsMessage(findings));
    else this.announce(this.i18n.t('announce.hostFindings.cleared'));
  }
  private hostFindingsMessage(findings: CedHostFinding[]): string {
    const counted = (key: string, count: number) => ({ key: countKey(key, count), params: { count } });
    const errors = findings.filter((finding) => finding.severity === 'error').length;
    const warnings = findings.length - errors;
    if (errors && warnings)
      return this.i18n.t('announce.hostFindings.both', {
        errors: counted('announce.hostFindings.errors', errors),
        warnings: counted('announce.hostFindings.warnings', warnings),
      });
    return this.i18n.t('announce.hostFindings.one', {
      issues: errors
        ? counted('announce.hostFindings.errors', errors)
        : counted('announce.hostFindings.warnings', warnings),
    });
  }

  /**
   * What the designer last said to assistive technology, which its one polite live region shows.
   *
   * The region is in the page from the first render, because a screen reader announces a change
   * to a live region it already knows and often misses one that arrives with its text. The text
   * is cleared first and set a moment later, so a message that repeats the last one is read again.
   */
  readonly announcement = signal('');
  private pendingAnnouncement: ReturnType<typeof setTimeout> | undefined;
  private pendingMessage: string | null = null;
  private trailingAnnouncement: { prefix: string; text: string } | null = null;
  announce(text: string): void {
    this.trailingAnnouncement = null;
    this.pendingMessage = text;
    this.show(text);
  }
  /**
   * Say `text` after a message `announce` has not shown yet, rather than in its place. A second
   * call replaces the first one's text and keeps the message.
   */
  announceAfter(text: string): void {
    const prefix = this.pendingMessage ?? '';
    this.trailingAnnouncement = { prefix, text };
    this.show([prefix, text].filter(Boolean).join(' '));
  }
  /** Update only the supplemental message we still own, preserving its action prefix. */
  updateAnnouncementAfter(text: string | null): void {
    const previous = this.trailingAnnouncement;
    if (!previous || previous.text === text) return;
    this.trailingAnnouncement = text === null ? null : { prefix: previous.prefix, text };
    const message = [previous.prefix, text].filter(Boolean).join(' ');
    // A queued action must still arrive. A displayed count can change directly, without
    // re-queuing a historical action or leaving an obsolete count in the live region.
    if (this.pendingAnnouncement !== undefined) this.show(message);
    else this.announcement.set(message);
  }
  private show(text: string): void {
    clearTimeout(this.pendingAnnouncement);
    this.announcement.set('');
    this.pendingAnnouncement = setTimeout(() => {
      this.pendingAnnouncement = undefined;
      this.pendingMessage = null;
      this.announcement.set(text);
    }, 100);
  }

  /**
   * A control to focus once the view has rendered, after an action removed the one that had focus.
   *
   * The service holds the request and the component that renders the control performs it, as with
   * `nameFocusRequest`, because only the component can find the control inside the shadow root.
   */
  readonly focusRequest = signal<FocusRequest | null>(null);

  /** Where focus belongs once `id` is gone: its next sibling, else its previous one, else Add field. */
  focusAfterRemoving(id: number): FocusRequest | null {
    const parent = parentOf(this.session.document(), id);
    if (!parent) return null;
    const index = parent.children.findIndex((child) => child.id === id);
    const sibling = parent.children[index + 1] ?? parent.children[index - 1];
    return sibling ? { kind: 'card', id: sibling.id } : { kind: 'add-field', containerId: parent.id };
  }
  private readonly defaultSemantics = new DefaultSemanticChecks();
  validate() {
    this.defaultSemantics.refreshExpired();
    return this.validationReport();
  }
  readonly validationReport = computed(() => {
    const local = this.validation.report();
    const host = this.hostReport();
    const issues =
      host?.document === this.document()
        ? hostFindings(this.document(), host.findings, this.access.fieldDocument())
        : [];
    const semantic = this.defaultSemantics.inspect(this.session.document(), this.fieldEditorConfig(), this.i18n.t);
    const errors = [...issues, ...semantic.issues].some((issue) => issue.severity === 'error');
    const pendingValidation = !!local.pendingValidation || semantic.pendingValidation;
    const valid =
      local.valid &&
      !errors &&
      !pendingValidation &&
      semantic.semanticChecks.every((check) => check.status === 'passed');
    return {
      ...local,
      valid,
      canSave: local.canSave && !errors && !pendingValidation,
      ...(pendingValidation ? { pendingValidation: true } : {}),
      semanticChecks: semantic.semanticChecks,
      issues: [...local.issues, ...issues, ...semantic.issues],
    };
  });
  revealValidationFinding(location: string): boolean {
    const issue = this.validationReport().issues.find(
      (issue) => issue.source === 'host' && issue.location === location && !issue.unmapped,
    );
    if (!issue) return false;
    this.revealIssue(issue);
    return true;
  }
  settingError(id: number, setting: string): string | null {
    if (this.validation.readOnly()) return null;
    return (
      this.validation.error(id, setting) ??
      this.displayedIssues().find(
        (issue) => issue.source !== 'draft' && issue.nodeId === id && issue.setting === setting,
      )?.message ??
      null
    );
  }
  editingField(field: Field): Field {
    return { ...field, ...this.validation.changes(field.id) };
  }
  revealIssue(issue: CedValidationIssue): void {
    if (!this.access.readOnly()) {
      if (issue.setting === 'name') this.touchName(issue.nodeId);
      this.validation.touchBox(issue.nodeId, issue.setting);
    }
    const rootId = this.session.document().id;
    this.openContainer(issue.nodeId === rootId ? rootId : this.parentContainerId(issue.nodeId));
    this.selectedField.set(issue.nodeId);
    this.scrollRequest.set(issue.nodeId);
    this.validationTarget.set({ ...issue });
  }
  readonly fields = this.session.fieldBinding();

  /**
   * The designer's state as it was when the template was last saved, opened or
   * reset.
   *
   * Derived by comparing against the live state rather than toggled by each mutation,
   * so no edit path can forget to mark the document dirty. Compares the designer's own
   * state rather than the written artifact, because an edited document can serialize
   * byte-identically and still represent unsaved changes.
   */
  private readonly savedState = signal<string>('');
  private savedDocument: ContainerDraft | null = null;

  readonly isDirty = computed(() => {
    if (this.validation.hasPendingEdits()) return true;
    const current = this.session.document();
    const baseline = this.savedState();
    if (this.savedDocument === current) return false;
    return this.stateKey() !== baseline;
  });

  /**
   * The field a newly added card should be scrolled to, or null.
   *
   * The service holds the request and the component performs it. Looking the card
   * up from here meant `document.getElementById`, which finds nothing once the
   * designer renders inside a shadow root — the element is in the tree, just not
   * in the document's.
   */
  readonly scrollRequest = signal<number | null>(null);

  /**
   * The child the Overview selected, whose card should be brought into view, or null. Unlike a
   * scroll request it moves the canvas only when the card is not already wholly in view, and then
   * by the least distance that shows it, so selecting a card on screen leaves the canvas still.
   */
  readonly revealRequest = signal<number | null>(null);

  /**
   * The identifier a template carries before its author gives it one.
   *
   * Minted once per template rather than at each build, for the same reason a
   * field's is: `buildTemplate` would otherwise invent a new one on every
   * keystroke, and the artifact a host is holding would change identity under it.
   * Re-minted by `resetTemplate`, which is where a new template begins.
   */
  private readonly mintedIdentifier = signal<string>(newTemplateIdentifier());
  /** Monotonic counter bumped whenever an artifact is loaded, reset, or restored. */
  readonly loadRevision = signal(0);

  /** Memoized document and built CEDAR artifact shared across the element, preview and exports. */
  readonly document = computed(() => {
    const doc = this.session.document();
    return doc.identifier ? doc : { ...doc, identifier: this.mintedIdentifier() };
  });
  readonly template = computed(() => buildContainer(this.document()));
  readonly templateJson = computed(() => templateToJson(this.template()));
  readonly previewState = computed(() => {
    try {
      const doc = this.document();
      return {
        artifact: doc.kind === 'template' ? this.templateJson() : unversioned(templateToJson(containerPreview(doc))),
        error: null,
      };
    } catch (error) {
      return { artifact: null, error: this.i18n.describe(error) };
    }
  });
  readonly previewJson = computed(() => this.previewState().artifact);

  readonly fieldLibrary = inject(FieldLibraryService);
  readonly libraries = this.fieldLibrary.libraries;
  readonly customFields = this.fieldLibrary.fields;
  readonly sidebarCollapsed = signal<boolean>(false);

  readonly showPicker = signal<number | null>(null);
  readonly showPreview = signal<boolean>(false);
  readonly selectedField = signal<number | null>(null);
  readonly fieldTypeDropdownLibrary = signal<number | null>(null);

  get preferences() {
    return this.preferencesService.preferences;
  }
  get presetDefinitions() {
    return this.preferencesService.presetDefinitions;
  }
  get showPreferencesModal() {
    return this.preferencesService.showPreferencesModal;
  }
  get showPresetDefinitionsModal() {
    return this.preferencesService.showPresetDefinitionsModal;
  }
  get showUserMenu() {
    return this.preferencesService.showUserMenu;
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.validation.dispose();
      this.defaultSemantics.dispose();
      clearTimeout(this.pendingAnnouncement);
    });
    effect(() => {
      if (this.validation.readOnly()) {
        this.showPicker.set(null);
        this.childPicker.set(null);
        this.fieldTypeDropdownLibrary.set(null);
      }
    });
    this.markSaved();
  }

  /** Everything a save would write, and nothing that changes on its own. */
  private stateKey(): string {
    return JsonSourcePolicy.stringify(this.session.document());
  }

  /** Take the current state as the baseline, after a save, an open or a reset. */
  markSaved(): void {
    const current = this.session.document();
    this.savedDocument = current;
    this.savedState.set(this.stateKey());
  }

  /** Field edits are addressed by node identity, never by the last selected container. */
  parentContainerId(id: number): number {
    return parentOf(this.session.document(), id)?.id ?? this.session.active().id;
  }
  private fieldsFor(id: number) {
    return this.session.fieldBinding(this.parentContainerId(id));
  }
  updateContainerDefinition(
    id: number,
    changes: Partial<
      Pick<
        ContainerDraft,
        'name' | 'description' | 'schemaIdentifier' | 'version' | 'metadata' | 'preferredLabel' | 'alternateLabels'
      >
    >,
  ): void {
    if (this.definitionLocked(id)) return;
    this.session.document.update((root) => updateContainer(root, id, (container) => ({ ...container, ...changes })));
    if (changes.name !== undefined && this.automaticKeys.has(id)) this.takeKeyFromName(id, changes.name);
  }
  readonly collapsedElements = signal<ReadonlySet<number>>(new Set());
  expandAllElements(): void {
    this.collapsedElements.set(new Set());
  }
  collapseAllElements(): void {
    this.collapsedElements.set(
      new Set(
        this.containerChoices()
          .filter((choice) => choice.id !== this.session.document().id && this.hasChildren(choice.id))
          .map((choice) => choice.id),
      ),
    );
  }
  toggleElement(id: number): void {
    if (!this.hasChildren(id)) return;
    this.collapsedElements.update((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Open an element, and every element around it, so that its children are on show. */
  showChildren(id: number): void {
    const root = this.session.document();
    this.collapsedElements.update((previous) => {
      const next = new Set(previous);
      for (let at = findContainer(root, id); at; at = parentOf(root, at.id)) next.delete(at.id);
      return next;
    });
  }

  private hasChildren(id: number): boolean {
    return !!findContainer(this.session.document(), id)?.children.length;
  }

  private pruneCollapsed(): void {
    this.collapsedElements.update((ids) => new Set([...ids].filter((id) => this.hasChildren(id))));
  }

  addField(type: string, position: number, targetId = this.session.active().id) {
    if (this.definitionLocked(targetId)) return;
    if (!this.canAddField(type, targetId)) {
      this.loadError.set(this.i18n.t('errors.pageBreakPlacement'));
      return;
    }
    const newField: Field = {
      id: newNodeId(),
      ...newFieldIdentity(type),
      type,
      name: '',
      status: 'optional',
      // A choice needs an option before anyone can answer it, so a new one starts with a box to fill in.
      options: allowsOptions(type) ? [''] : [],
      defaultValue: { kind: 'none' },
      allowMultiple: false,
    };

    this.automaticKeys.add(newField.id);
    this.linkedNames.add(newField.id);
    this.linkedDescriptions.add(newField.id);
    this.insertNode(fieldNode(newField), position, targetId);
    if (newField.options[0] === '') this.validation.startOption(newField.id);
    this.nameFocusRequest.set(newField.id);

    this.showPicker.set(null);
    this.selectedField.set(newField.id);

    this.scrollRequest.set(newField.id);
  }

  addCustomFieldToTemplate(customField: CustomField, position: number, targetId = this.session.active().id) {
    if (this.definitionLocked(targetId)) return;
    if (!this.canAddField(customField.definition.type, targetId)) {
      this.loadError.set(this.i18n.t('errors.pageBreakPlacement'));
      return;
    }
    const definition = JsonSourcePolicy.clone(customField.definition);
    const newField: Field = {
      ...definition,
      ...newFieldIdentity(definition.type),
      legacyGroupMapping: undefined,
      ...copiedPlacement(definition.name, definition.helpText ?? ''),
      deploymentName: undefined,
      id: newNodeId(),
      customFieldId: customField.id,
      libraryId: customField.libraryId,
    };

    this.insertNode(fieldNode(newField), position, targetId);
    this.takeKeyFromName(newField.id, newField.name);

    this.showPicker.set(null);
    this.selectedField.set(newField.id);

    this.scrollRequest.set(newField.id);
  }

  /** Removes the field and returns whether it did; a field inside a published element stays. */
  deleteField(id: number): boolean {
    if (!this.validation.canPlace(id)) return false;
    this.fieldsFor(id).update((prev) => prev.filter((f) => f.id !== id));
    this.automaticKeys.delete(id);
    this.linkedNames.delete(id);
    this.linkedDescriptions.delete(id);
    this.pruneCollapsed();
    if (this.selectedField() === id) {
      this.selectedField.set(null);
    }
    return true;
  }

  private fieldOf(id: number): Field | undefined {
    return this.fieldsFor(id)().find((item) => item.id === id);
  }

  /*
   * A child's display name and description, which its parent shows, and its own name and
   * description, which it holds itself. A new child's display name is its name until the name first
   * loses focus, and its display description is its description until the description first loses
   * focus, so a display edit writes both until then. After that a display edit changes only what the
   * parent shows. An edit from Presentation still moves both while the parent shows the child as
   * itself: CEE and the Java library read a display label repeating the child's key as no label, and
   * a new child's key is its name. A published child keeps its own, and a parent that already shows a
   * child differently keeps doing so.
   */
  private fieldNamesLinked(field: Field): boolean {
    return !this.definitionLocked(field.id) && this.linkedNames.has(field.id);
  }
  private fieldShownAsItself(field: Field): boolean {
    return !this.definitionLocked(field.id) && fieldDisplayName(field) === field.name;
  }
  private fieldDescriptionsLinked(field: Field): boolean {
    return !this.definitionLocked(field.id) && this.linkedDescriptions.has(field.id);
  }
  private fieldDescribedAsItself(field: Field): boolean {
    return !this.definitionLocked(field.id) && fieldDisplayDescription(field) === (field.helpText ?? '');
  }

  /** The display name a field's inputs show: one the author cleared, until they write another. */
  fieldShownName(field: Field): string {
    return this.validation.clearedDisplayName(field.id) ?? fieldDisplayName(field);
  }

  /**
   * Renames a field and the name its parent shows it by together. A label repeating the old name,
   * and a preferred label that only repeated it, move with it: CEE would otherwise go on showing
   * the old name.
   */
  private renameField(field: Field, name: string): void {
    this.updateFieldName(field.id, name, {
      ...(field.displayLabel === undefined ? {} : { displayLabel: isBlank(name) ? undefined : name }),
      ...(field.preferredLabel !== undefined && field.preferredLabel === field.name ? { preferredLabel: name } : {}),
    });
  }

  /** Edits the name a field shows in its parent, from its header or its Configuration tab. */
  updateFieldDisplayName(id: number, value: string): string | null {
    const field = this.fieldOf(id);
    if (!field) return null;
    // A field designed on its own has no parent, so its header names the field itself.
    if (this.fieldDocumentMode()) {
      this.renameField(field, value);
      return null;
    }
    if (!this.fieldNamesLinked(field)) {
      const refused = this.updateFieldSettings(id, { displayLabel: value });
      this.rekeyFromDisplayName(id, value);
      return refused;
    }
    this.renameField(field, value);
    return null;
  }

  /** Edits a field's own name, from its Presentation tab. */
  updateOwnFieldName(id: number, value: string): void {
    const field = this.fieldOf(id);
    if (!field) return;
    if (this.fieldShownAsItself(field)) this.renameField(field, value);
    else this.updateFieldName(id, value);
  }

  /** Edits the description a field shows in its parent, from its Configuration tab. */
  updateFieldDisplayDescription(id: number, value: string): string | null {
    const field = this.fieldOf(id);
    if (!field) return null;
    if (!this.fieldDescriptionsLinked(field)) return this.updateFieldSettings(id, { displayDescription: value });
    this.describeField(field, value);
    return null;
  }

  private describeField(field: Field, helpText: string): void {
    if (!this.validation.canEdit(field.id)) return;
    const displayDescription = field.displayDescription === undefined ? undefined : helpText;
    this.fieldsFor(field.id).update((prev) =>
      prev.map((f) => (f.id === field.id ? { ...f, helpText, displayDescription } : f)),
    );
  }

  private elementNamesLinked(node: ElementNode): boolean {
    return !this.definitionLocked(node.id) && this.linkedNames.has(node.id);
  }
  private elementShownAsItself(node: ElementNode): boolean {
    return !this.definitionLocked(node.id) && elementDisplayName(node) === node.definition.name;
  }
  private elementDescriptionsLinked(node: ElementNode): boolean {
    return !this.definitionLocked(node.id) && this.linkedDescriptions.has(node.id);
  }
  private elementDescribedAsItself(node: ElementNode): boolean {
    return !this.definitionLocked(node.id) && elementDisplayDescription(node) === node.definition.description;
  }

  /** The display name an element's inputs show: one the author cleared, until they write another. */
  elementShownName(node: ElementNode): string {
    return this.validation.clearedDisplayName(node.id) ?? elementDisplayName(node);
  }

  /** Edits the name an element shows in its parent, from its header or its Configuration tab. */
  updateElementDisplayName(node: ElementNode, value: string): string | null {
    if (!this.elementNamesLinked(node)) {
      const refused = this.updateElementPlacement(node.id, { displayLabel: value }, 'displayName');
      this.rekeyFromDisplayName(node.id, value);
      return refused;
    }
    return this.renameElement(node, value);
  }

  /** Renames an element and the name its parent shows it by together. */
  private renameElement(node: ElementNode, name: string): string | null {
    // A label repeating the old name moves with it, or it would outlive the rename as an override.
    // Cleared with the name, it goes: a blank display name is no label.
    if (node.placement.displayLabel !== undefined) {
      const displayLabel = isBlank(name) ? undefined : name;
      const failure = this.updateElementPlacement(node.id, { displayLabel }, 'displayName');
      if (failure) return failure;
    }
    this.updateContainerDefinition(node.definition.id, { name });
    return null;
  }

  /** Edits an element's own name, from its Presentation tab. */
  updateOwnElementName(node: ElementNode, value: string): void {
    if (this.elementShownAsItself(node)) this.renameElement(node, value);
    else this.updateContainerDefinition(node.definition.id, { name: value });
  }

  /** Edits the description an element shows in its parent, from its header or its Configuration tab. */
  updateElementDisplayDescription(node: ElementNode, value: string): string | null {
    if (!this.elementDescriptionsLinked(node))
      return this.updateElementPlacement(node.id, { displayDescription: value }, 'display');
    return this.describeElement(node, value);
  }

  /** Describes an element and sets the description its parent shows it by together. */
  private describeElement(node: ElementNode, description: string): string | null {
    if (node.placement.displayDescription !== undefined) {
      const failure = this.updateElementPlacement(node.id, { displayDescription: description }, 'display');
      if (failure) return failure;
    }
    this.updateContainerDefinition(node.definition.id, { description });
    return null;
  }

  /** Edits an element's own description, from its Presentation tab. */
  updateOwnElementDescription(node: ElementNode, value: string): void {
    if (this.elementDescribedAsItself(node)) this.describeElement(node, value);
    else this.updateContainerDefinition(node.definition.id, { description: value });
  }

  updateFieldName(id: number, name: string, follow: Pick<Partial<Field>, 'displayLabel' | 'preferredLabel'> = {}) {
    if (!this.validation.canEdit(id)) return;
    this.fieldsFor(id).update((prev) => prev.map((f) => (f.id === id ? { ...f, name, ...follow } : f)));
    if (this.automaticKeys.has(id)) this.takeKeyFromName(id, name);
  }

  updateFieldStatus(id: number, status: string) {
    if (!this.validation.canPlace(id)) return;
    this.fieldsFor(id).update((prev) => prev.map((f) => (f.id === id ? { ...f, status } : f)));
  }

  updateOption(fieldId: number, optionIndex: number, value: string) {
    // Text typed on the way to another word can repeat an option, so it is judged once the box is left.
    if (isBlank(value)) this.touchOption(fieldId, optionIndex);
    else this.validation.startOption(fieldId, optionIndex);
    if (!this.validation.canEdit(fieldId)) return;
    this.fieldsFor(fieldId).update((prev) =>
      prev.map((f) => {
        if (f.id === fieldId) {
          const newOptions = [...f.options];
          newOptions[optionIndex] = value;
          return {
            ...f,
            options: newOptions,
            defaultValue: choiceDefault(f, newOptions, { from: f.options[optionIndex], to: value }),
            importedChoiceDefault:
              f.importedChoiceDefault === f.options[optionIndex] ? value || undefined : f.importedChoiceDefault,
          };
        }
        return f;
      }),
    );
  }

  /** A field's options as they are now, which a card shows on its next render. */
  optionsOf(fieldId: number): readonly string[] {
    return this.fieldOf(fieldId)?.options ?? [];
  }

  /**
   * Adds a blank option at `position`, or at the end, and returns where it went.
   *
   * Empty, so the input's placeholder shows the author a hint rather than a value. Seeding the label
   * meant clicking an option put the caret in the middle of the words "Option 2" and the author had to
   * clear them, and an option nobody renamed went into the artifact called that.
   */
  addOption(fieldId: number, position?: number): number | null {
    const options = this.fieldOf(fieldId)?.options;
    if (!options || !this.validation.canEdit(fieldId)) return null;
    const index = Math.min(position ?? options.length, options.length);
    this.validation.shiftOptions(fieldId, index, 1);
    this.validation.startOption(fieldId, index);
    this.fieldsFor(fieldId).update((prev) =>
      prev.map((f) => (f.id === fieldId ? { ...f, options: inserted(f.options, index, ['']) } : f)),
    );
    return index;
  }

  /** Puts several options in the place of one, and returns whether it did. The first is that option renamed. */
  splitOption(fieldId: number, optionIndex: number, values: readonly string[]): boolean {
    const field = this.fieldOf(fieldId);
    if (!field || !values.length || field.options[optionIndex] === undefined || !this.validation.canEdit(fieldId))
      return false;
    this.updateOption(fieldId, optionIndex, values[0]);
    this.touchOption(fieldId, optionIndex);
    this.validation.shiftOptions(fieldId, optionIndex + 1, values.length - 1);
    this.fieldsFor(fieldId).update((prev) =>
      prev.map((f) =>
        f.id === fieldId ? { ...f, options: inserted(f.options, optionIndex + 1, values.slice(1)) } : f,
      ),
    );
    return true;
  }

  deleteOption(fieldId: number, optionIndex: number) {
    this.validation.shiftOptions(fieldId, optionIndex, -1);
    if (!this.validation.canEdit(fieldId)) return;
    this.fieldsFor(fieldId).update((prev) =>
      prev.map((f) => {
        if (f.id === fieldId) {
          const newOptions = f.options.filter((_, index) => index !== optionIndex);
          return {
            ...f,
            options: newOptions,
            defaultValue: choiceDefault(f, newOptions),
            importedChoiceDefault:
              f.importedChoiceDefault === f.options[optionIndex] ? undefined : f.importedChoiceDefault,
          };
        }
        return f;
      }),
    );
  }

  /**
   * The property keys from the template to this field or element, which is how the CEE
   * preview addresses it. Null for the template itself, or while two siblings share a key.
   *
   * An element designed on its own is previewed inside a template that holds it under
   * `PREVIEW_ELEMENT_KEY`, so its path starts there.
   */
  previewPath(id: number): string[] | null {
    const document = this.session.document();
    const search = (container: ContainerDraft, prefix: string[]): string[] | null => {
      let keys: string[];
      try {
        keys = deploymentKeys(container.children.map(keyedChild), container.kind);
      } catch {
        return null;
      }
      for (const [index, node] of container.children.entries()) {
        const path = [...prefix, keys[index]];
        if (node.id === id) return path;
        if (node.kind === 'element') {
          const found = search(node.definition, path);
          if (found) return found;
        }
      }
      return null;
    };
    return search(document, document.kind === 'element' ? [PREVIEW_ELEMENT_KEY] : []);
  }

  childKey(id: number): string {
    const parent = parentOf(this.session.document(), id);
    const siblings = parent?.children ?? [];
    const keys = childKeys(siblings.map(keyedChild), parent?.kind ?? 'template');
    return keys[siblings.findIndex((node) => node.id === id)] ?? '';
  }

  updateFieldSettings(id: number, changes: Partial<Field>): string | null {
    // The access check fails closed for an unknown identifier. Check existence
    // first so that a missing child is not reported as published. A read-only
    // document keeps its own answer.
    if (!this.access.readOnly() && !parentOf(this.session.document(), id)) return this.i18n.t('errors.elementMissing');
    if (!this.access.canChange(id, Object.keys(changes))) return this.i18n.t('errors.publishedReadOnly');
    const current = this.fieldsFor(id)().find((field) => field.id === id);
    if (current?.valueConstraintBinding) {
      const next = changes.temporal;
      const previous = current.temporal;
      if (
        'valueConstraintBinding' in changes ||
        'legacyTemporal' in changes ||
        'textConstraints' in changes ||
        'numeric' in changes ||
        'controlledTermConstraints' in changes ||
        'duration' in changes ||
        (changes.type !== undefined && changes.type !== current.type) ||
        ('temporal' in changes &&
          (!next ||
            next.type !== previous?.type ||
            (!current.legacyTemporal &&
              (next.granularity !== previous.granularity || next.timezoneEnabled !== previous.timezoneEnabled))))
      )
        return this.i18n.t('errors.publishedReadOnly');
    }
    if (current && !this.canAddField(changes.type ?? current.type, this.parentContainerId(id)))
      return this.i18n.t('errors.pageBreakPlacement');
    if (
      current?.type === 'attributeValue' &&
      !current.legacyGroupMapping &&
      changes.propertyIri &&
      (!changes.type || changes.type === 'attributeValue')
    )
      return this.i18n.t('errors.attributeGroupProperty');
    const { setting, tab } = fieldSetting(changes);
    if (current && changes.type && changes.type !== current.type) {
      if (changes.type === 'attributeValue')
        changes = { ...changes, propertyIri: undefined, legacyGroupMapping: undefined };
      else if (current.type === 'attributeValue' && !current.propertyIri)
        changes = { ...changes, propertyIri: changes.propertyIri ?? newFieldIdentity().propertyIri };
    }
    return this.validation.submit(id, changes, setting, tab);
  }

  updateDefaultValue(id: number, value: FieldDefaultValue): string | null {
    return this.updateFieldSettings(id, { defaultValue: value, importedChoiceDefault: undefined });
  }

  toggleAllowMultiple(id: number) {
    if (!this.validation.canPlace(id)) return;
    const multiple = !this.fieldsFor(id)().find((field) => field.id === id)?.allowMultiple;
    this.fieldsFor(id).update((prev) => prev.map((f) => (f.id === id ? { ...f, allowMultiple: multiple } : f)));
  }

  /** The one value a static field shows. */
  updateContent(id: number, content: string) {
    if (!this.validation.canEdit(id)) return;
    // Part of an address is not one yet, so what is typed is judged once the box is left.
    if (isBlank(content)) this.touchContent(id);
    else this.validation.startBox(id, 'content');
    this.fieldsFor(id).update((prev) => prev.map((f) => (f.id === id ? { ...f, content } : f)));
  }

  /** Edits a field's own description, from its Presentation tab. */
  updateHelpText(id: number, helpText: string) {
    const field = this.fieldOf(id);
    if (!field || !this.validation.canEdit(id)) return;
    if (this.fieldDescribedAsItself(field)) this.describeField(field, helpText);
    else this.fieldsFor(id).update((prev) => prev.map((f) => (f.id === id ? { ...f, helpText } : f)));
  }

  updateControlledTermConstraints(id: number, constraints: ControlledTermSet) {
    if (!this.validation.canEdit(id) || this.fieldOf(id)?.valueConstraintBinding) return;
    const owned = JsonSourcePolicy.clone(constraints);
    this.fieldsFor(id).update((prev) =>
      prev.map((f) => (f.id === id ? { ...f, controlledTermConstraints: owned } : f)),
    );
  }

  updatePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    this.preferencesService.updatePreference(key, value);
  }

  updateFieldTypeVisibility(fieldType: string, visible: boolean) {
    this.preferencesService.updateFieldTypeVisibility(fieldType, visible);
  }

  toggleAllFieldTypes(visible: boolean) {
    this.preferencesService.toggleAllFieldTypes(visible);
  }

  applyPreset(preset: 'basic' | 'semantic' | 'modular') {
    this.preferencesService.applyPreset(preset);
  }

  getActivePreset(): 'basic' | 'semantic' | 'modular' | null {
    return this.preferencesService.getActivePreset();
  }

  resetTemplate(kind: 'template' | 'element' = 'template', withStarterFields = true) {
    this.loadError.set(null);
    this.loadRevision.update((rev) => rev + 1);
    const document = newContainer(kind);
    // Keep a stable export identity without treating a new root element as already stored.
    this.mintedIdentifier.set(document.identifier);
    document.identifier = '';
    if (kind === 'template') {
      document.children = withStarterFields ? containerFromFlat({ ...document, fields: starterFields() }).children : [];
    }
    this.validation.reset();
    this.validation.recordSuperseded([]);
    this.automaticKeys.clear();
    this.linkedNames.clear();
    this.linkedDescriptions.clear();
    this.hostReport.set(null);
    this.nameFocusRequest.set(null);
    this.childPicker.set(null);
    this.selectedField.set(null);
    this.validationTarget.set(null);
    this.showPicker.set(null);
    this.session.replace(document);
    this.collapsedElements.set(new Set());
    this.hasDetachedBindings.set(false);
    this.markSaved();
  }

  /**
   * Load a template or element a host or file supplied, in JSON or YAML.
   *
   * Reading goes through the model library so both serializations produce the same
   * draft state, and unreadable input throws rather than silently keeping the
   * previous document.
   */
  loadTemplate(source: unknown, preserveView = false): void {
    if (source === null || source === undefined || source === '') {
      return;
    }

    let state: ContainerDraft;
    try {
      state = readContainer(source as string | object);
    } catch (error) {
      this.loadError.set(this.i18n.describe(error));
      throw error;
    }
    const previous = this.session.document();
    const retainView = preserveView && previous.kind === state.kind;
    if (retainView) state = retainSessionIds(previous, state);
    this.loadError.set(null);
    this.mintedIdentifier.set(state.kind === 'element' ? newElementIdentifier() : newTemplateIdentifier());
    this.loadRevision.update((rev) => rev + 1);

    // A name the template arrived with is the author's, not a blank the designer has just
    // put in front of them, so a missing one is stated at once. Held back like a new
    // field's, it refused Save with nothing on screen to say why.
    this.validation.reset(namedIds(state));
    this.automaticKeys.clear();
    this.linkedNames.clear();
    this.linkedDescriptions.clear();
    this.hostReport.set(null);
    this.nameFocusRequest.set(null);
    this.childPicker.set(null);
    this.validationTarget.set(null);
    this.showPicker.set(null);
    if (retainView) {
      this.session.document.set(state);
      if (!findContainer(state, this.session.activeId())) this.session.activeId.set(state.id);
      const selected = this.selectedField();
      if (selected !== null && !parentOf(state, selected)) this.selectedField.set(null);
      this.collapsedElements.update((ids) => new Set([...ids].filter((id) => !!findContainer(state, id))));
    } else {
      this.selectedField.set(null);
      this.session.replace(state);
      this.collapsedElements.set(new Set());
    }
    this.validation.inherit();
    this.markSaved();
    this.recordLoaded(source, () => this.templateJson());
  }
  /**
   * Record which stored shapes the projection of a just-loaded source replaced. A projection that cannot
   * be written replaces nothing a host could merge, and its document reports why it cannot be saved.
   */
  recordLoaded(source: unknown, projection: () => unknown): void {
    this.hasDetachedBindings.set(false);
    let shapes: ReturnType<typeof supersededShapes>;
    try {
      shapes = supersededShapes(source, projection());
    } catch {
      shapes = [];
    }
    this.validation.recordSuperseded(shapes);
  }
  readonly children = computed(() => this.session.active().children);
  readonly containerChoices = computed(() => containers(this.session.document()));
  readonly hasElements = computed(() => this.containerChoices().length > 1);
  canAddField(type: string, targetId = this.session.active().id): boolean {
    return allowedInContainer(
      type,
      findContainer(this.session.document(), targetId)?.kind ?? this.session.active().kind,
    );
  }
  openContainer(id: number): void {
    if (!this.containerChoices().some((choice) => choice.id === id)) return;
    this.session.activeId.set(id);
    this.collapsedElements.update((previous) => {
      const next = new Set(previous);
      let current = findContainer(this.session.document(), id);
      while (current) {
        next.delete(current.id);
        current = parentOf(this.session.document(), current.id);
      }
      return next;
    });
    this.scrollRequest.set(id);
    this.showPicker.set(null);
    this.selectedField.set(null);
  }
  private insertNode(node: ChildNode, position: number, targetId = this.session.active().id): void {
    const target = findContainer(this.session.document(), targetId);
    if (!target) throw new LocalizedError(message('errors.importDestinationMissing'));
    // Beginning child authoring must explain why Save is blocked even when the
    // author never focused the containing template or element's name.
    for (
      let ancestor: ContainerDraft | undefined = target;
      ancestor;
      ancestor = parentOf(this.document(), ancestor.id)
    ) {
      if (isBlank(ancestor.name)) this.touchName(ancestor.id);
    }
    this.loadError.set(null);
    this.session.document.update((root) =>
      updateContainer(root, targetId, (container) => {
        const children = [...container.children];
        children.splice(Math.max(0, Math.min(position, children.length)), 0, node);
        return { ...container, children };
      }),
    );
  }

  private takeKeysFromNames(nodes: readonly ChildNode[]): void {
    if (this.fieldDocumentMode()) {
      this.session.document.update((doc) => doc);
      return;
    }
    const entries: Array<{ id: number; changes: Partial<Field>; setting: string; tab: string }> = [];
    for (const node of nodes) {
      const deploymentName = this.generatedKey(node.definition.name);
      if (node.kind === 'element') {
        entries.push({
          id: node.id,
          changes: { deploymentName },
          setting: 'key',
          tab: SETTINGS_TABS.configuration,
        });
      } else {
        const { setting, tab } = fieldSetting({ deploymentName });
        entries.push({ id: node.id, changes: { deploymentName }, setting, tab });
      }
    }
    this.takingKey = true;
    try {
      this.validation.submitMany(entries);
    } finally {
      this.takingKey = false;
    }
    for (const { id } of entries)
      if (this.validation.error(id, 'key')) {
        this.automaticKeys.add(id);
        this.validation.touchName(id);
      }
  }

  readonly childSource = signal<CedChildSource | null>(null);
  readonly valueConstraintSource = signal<CedValueConstraintSource | null>(null);
  readonly hasDetachedBindings = signal(false);

  /**
   * Bind a field to the published value constraint `artifact`, replacing its inline rules. A default
   * the bound rules refuse blocks the binding unless `clearDefault` clears it. A controlled-term default
   * is checked against the terminology server only by `bindValueConstraintChecked`.
   */
  bindValueConstraint(
    fieldId: number,
    artifact: CedJsonObject,
    options?: { clearDefault?: boolean; referencedArtifacts?: readonly CedJsonObject[] },
  ): BindOutcome {
    const plan = this.planBinding(fieldId, artifact, options?.clearDefault === true, options?.referencedArtifacts);
    return plan.ok ? this.commitBinding(fieldId, plan.candidate) : plan;
  }

  /**
   * Bind as `bindValueConstraint` does, loading any transitive referenced value constraints from the
   * host source and first asking whether a controlled-term field's default term is permitted. `stale`
   * means the request was cancelled or the field changed while the answer was pending.
   */
  async bindValueConstraintChecked(
    fieldId: number,
    artifact: CedJsonObject,
    signal: AbortSignal,
  ): Promise<BindOutcome | { ok: false; reason: 'stale' }> {
    const preflight = this.validateBindingTarget(fieldId, artifact);
    if (!preflight.ok) return preflight;
    let referencedArtifacts: CedJsonObject[] = [];
    const initialRefs = referencedValueConstraintsOf(artifact);
    if (initialRefs.length > 0) {
      const refs = await this.loadReferencedValueConstraints(
        initialRefs,
        preflight.parsed.id!,
        preflight.parsed.version!,
        signal,
      );
      if (!refs.ok) return refs;
      referencedArtifacts = refs.artifacts;
    }
    const plan = this.planBinding(fieldId, artifact, false, referencedArtifacts);
    if (!plan.ok) return plan;
    const { candidate } = plan;
    if (candidate.type !== 'controlledTerms' || candidate.defaultValue.kind !== 'iri') {
      return this.commitBinding(fieldId, candidate);
    }
    const verdict = await this.terminologyEdits.boundDefaultVerdict(candidate, signal);
    const current = this.planBinding(fieldId, artifact, false, referencedArtifacts);
    const unchanged = (field: Field) =>
      JsonSourcePolicy.stringify([field.defaultValue, field.controlledTermConstraints ?? null]);
    if (signal.aborted || !current.ok || unchanged(current.candidate) !== unchanged(candidate)) {
      return { ok: false, reason: 'stale' };
    }
    if (verdict === 'refused') {
      return {
        ok: false,
        reason: 'incompatible-default',
        message: this.i18n.t('defaultValue.termNotPermitted'),
        ...(referencedArtifacts.length ? { referencedArtifacts } : {}),
      };
    }
    return this.commitBinding(fieldId, current.candidate);
  }

  private validateBindingTarget(
    fieldId: number,
    artifact: CedJsonObject,
    referencedArtifacts?: readonly CedJsonObject[],
  ): BindFailure | { ok: true; field: Field; parsed: ReturnType<typeof readValueConstraint> } {
    if (this.definitionLocked(fieldId)) {
      return { ok: false, reason: 'locked', message: this.i18n.t('errors.publishedReadOnly') };
    }
    const field = this.fieldOf(fieldId);
    if (!field) {
      return { ok: false, reason: 'invalid', message: this.i18n.t('errors.elementMissing') };
    }
    let parsed;
    try {
      parsed = readValueConstraint(artifact, referencedArtifacts);
    } catch (error) {
      return {
        ok: false,
        reason: 'invalid',
        message: this.i18n.t(
          isValueConstraintResolutionError(error)
            ? 'valueConstraintBinding.errors.referenceInvalid'
            : 'valueConstraintBinding.errors.invalidArtifact',
        ),
      };
    }
    if (parsed.status !== 'bibo:published' || !parsed.id || !parsed.version) {
      return {
        ok: false,
        reason: 'invalid',
        message: this.i18n.t('valueConstraintBinding.errors.publishedRequired'),
      };
    }
    if (!isDraftCompatibleWithFieldType(parsed, field.type)) {
      return {
        ok: false,
        reason: 'incompatible-type',
        message: this.i18n.t('valueConstraintBinding.errors.incompatibleType'),
      };
    }
    return { ok: true, field, parsed };
  }

  private async loadReferencedValueConstraints(
    initial: ReadonlyArray<{ id: string; version: string }>,
    rootId: string,
    rootVersion: string,
    signal: AbortSignal,
  ): Promise<{ ok: true; artifacts: CedJsonObject[] } | { ok: false; reason: 'stale' } | BindFailure> {
    const source = this.valueConstraintSource();
    if (!source) {
      return {
        ok: false,
        reason: 'invalid',
        message: this.i18n.t('valueConstraintBinding.errors.referenceUnavailable'),
      };
    }
    const seen = new Set<string>([`${rootId}@${rootVersion}`]);
    const queue: Array<{ id: string; version: string; depth: number }> = [];
    const enqueue = (refs: ReadonlyArray<{ id: string; version: string }>, depth: number) => {
      for (const ref of refs) {
        const key = `${ref.id}@${ref.version}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ ...ref, depth });
      }
    };
    enqueue(initial, 1);
    const loaded: CedJsonObject[] = [];
    while (queue.length) {
      if (signal.aborted) return { ok: false, reason: 'stale' };
      const next = queue.shift()!;
      if (loaded.length >= 256 || next.depth > 32) {
        return {
          ok: false,
          reason: 'invalid',
          message: this.i18n.t('valueConstraintBinding.errors.referenceInvalid'),
        };
      }
      let doc: CedJsonObject;
      try {
        doc = await source.load(next.id, { version: next.version, signal });
      } catch {
        if (signal.aborted) return { ok: false, reason: 'stale' };
        return {
          ok: false,
          reason: 'invalid',
          message: this.i18n.t('valueConstraintBinding.errors.referenceUnavailable'),
        };
      }
      if (signal.aborted) return { ok: false, reason: 'stale' };
      loaded.push(doc);
      try {
        enqueue(referencedValueConstraintsOf(doc), next.depth + 1);
      } catch {
        return {
          ok: false,
          reason: 'invalid',
          message: this.i18n.t('valueConstraintBinding.errors.referenceInvalid'),
        };
      }
    }
    return { ok: true, artifacts: loaded };
  }

  /** The field a binding would produce, or the reason there is none. */
  private planBinding(
    fieldId: number,
    artifact: CedJsonObject,
    clearDefault: boolean,
    referencedArtifacts?: readonly CedJsonObject[],
  ): BindFailure | { ok: true; candidate: Field } {
    const validated = this.validateBindingTarget(fieldId, artifact, referencedArtifacts ?? []);
    if (!validated.ok) return validated;
    const { field, parsed } = validated;
    const patch = materializeValueConstraintToFieldPatch(parsed, field);
    const candidate: Field = {
      ...field,
      ...patch,
      ...(clearDefault ? { defaultValue: { kind: 'none' } as FieldDefaultValue } : {}),
    };
    if (!clearDefault && candidate.defaultValue.kind !== 'none') {
      const defErr = defaultValueError(candidate, candidate.defaultValue, (k, p) => this.i18n.t(k, p));
      if (defErr) {
        return {
          ok: false,
          reason: 'incompatible-default',
          message: defErr,
          ...(referencedArtifacts?.length ? { referencedArtifacts } : {}),
        };
      }
    }
    return { ok: true, candidate };
  }

  private commitBinding(fieldId: number, candidate: Field): { ok: true } {
    this.fieldsFor(fieldId).update((prev) => prev.map((f) => (f.id === fieldId ? candidate : f)));
    this.hostReport.set(null);
    return { ok: true };
  }

  detachValueConstraint(fieldId: number): boolean {
    if (this.definitionLocked(fieldId)) return false;
    const field = this.fieldOf(fieldId);
    if (!field?.valueConstraintBinding) return false;
    this.fieldsFor(fieldId).update((prev) =>
      prev.map((f) =>
        f.id !== fieldId
          ? f
          : f.controlledTermConstraints?.composed
            ? {
                ...f,
                valueConstraintBinding: undefined,
                controlledTermConstraints: { constraints: [], actions: [] },
                defaultValue: { kind: 'none' },
              }
            : { ...f, valueConstraintBinding: undefined },
      ),
    );
    this.hasDetachedBindings.set(true);
    this.hostReport.set(null);
    return true;
  }
  readonly childPicker = signal<{ targetId: number; position: number; type?: 'field' | 'element' } | null>(null);
  openChildPicker(
    targetId = this.session.active().id,
    position = this.session.active().children.length,
    type?: 'field' | 'element',
  ): void {
    this.showPicker.set(null);
    if (this.definitionLocked(targetId)) return;
    this.childPicker.set({ targetId, position, type });
  }

  /**
   * The child a repository artifact becomes in `target`, placed under its own name. A published
   * artifact is linked and keeps its identifier; a draft becomes a fork with one of its own.
   */
  private childFromArtifact(type: 'field' | 'element', artifact: CedJsonObject, target: ContainerDraft): ChildNode {
    if (type === 'field') {
      const field = readField(JsonSourcePolicy.stringify(artifact));
      if (!allowedInContainer(field.type, target.kind)) throw new LocalizedError(message('errors.pageBreakPlacement'));
      return importedChild(
        fieldNode({
          ...field,
          ...copiedPlacement(field.name, field.helpText ?? ''),
          deploymentName: undefined,
          id: newNodeId(),
          propertyIri: newFieldIdentity(field.type).propertyIri,
        }),
      );
    }
    const definition = readContainer(artifact);
    if (definition.kind !== 'element') throw new LocalizedError(message('errors.chooseFieldOrElement'));
    return importedChild({
      kind: 'element',
      id: definition.id,
      definition,
      placement: {
        ...copiedPlacement(definition.name, definition.description),
        allowMultiple: false,
        propertyIri: newFieldIdentity().propertyIri,
      },
    });
  }

  /**
   * Parse the complete batch before changing the document, then return the inserted children's ids
   * in order. Published sources keep their identity; drafts arrive as forks of the version loaded.
   */
  importChildren(
    sources: { type: 'field' | 'element'; artifact: CedJsonObject }[],
    targetId: number,
    position: number,
  ): number[] {
    const root = this.session.document();
    const target = findContainer(root, targetId);
    if (!target) throw new LocalizedError(message('errors.destinationMissing'));
    if (this.definitionLocked(targetId)) throw new LocalizedError(message('errors.publishedReadOnly'));
    const nodes = sources.map(({ type, artifact }) => this.childFromArtifact(type, artifact, target));
    if (!nodes.length) return [];
    try {
      this.validation.withoutEagerEvaluation(() => {
        nodes.forEach((node, index) => this.insertNode(node, position + index, targetId));
      });
      this.takeKeysFromNames(nodes);
      this.validation.inherit(nodes.map((node) => node.id));
    } catch (error) {
      this.session.document.set(root);
      throw error;
    }
    return nodes.map((node) => node.id);
  }

  /**
   * Put stored versions in place of children, keeping each child's placement, in one change to the
   * document. Every artifact is read before anything changes, so one that cannot be read, or a
   * child that can no longer be replaced, leaves the document as it was.
   */
  replaceChildren(replacements: readonly { id: number; type: 'field' | 'element'; artifact: CedJsonObject }[]): void {
    const nodes = this.replacementNodes(replacements);
    this.validation.clearNodes(new Set(nodes.keys()));
    this.replaceNodes(nodes);
    this.validation.inherit([...nodes.keys()]);
  }

  /** Serialize the exact proposed replacement without changing the editing session. */
  replacementPreview(
    replacements: readonly { id: number; type: 'field' | 'element'; artifact: CedJsonObject }[],
  ): CedJsonObject {
    return JsonSourcePolicy.clone(
      templateToJson(
        buildContainer(this.withReplacements(this.document(), this.replacementNodes(replacements, false))),
      ),
    ) as CedJsonObject;
  }

  private replacementNodes(
    replacements: readonly { id: number; type: 'field' | 'element'; artifact: CedJsonObject }[],
    checkAccess = true,
  ): Map<number, ChildNode> {
    const root = this.session.document();
    const nodes = new Map<number, ChildNode>();
    for (const { id, type, artifact } of replacements) {
      const parent = parentOf(root, id);
      const existing = parent?.children.find((child) => child.id === id);
      if (!parent || !existing || (checkAccess && this.placementLocked(id)))
        throw new LocalizedError(message('errors.publishedReadOnly'));
      const replaced = replacedChild(existing, this.childFromArtifact(type, artifact, parent));
      if (!replaced) throw new LocalizedError(message('errors.chooseFieldOrElement'));
      nodes.set(id, replaced);
    }
    return nodes;
  }

  /** Make a linked child an editable fork of the version it links to. Returns whether it did. */
  detachChild(id: number): boolean {
    const existing = parentOf(this.session.document(), id)?.children.find((child) => child.id === id);
    if (!existing || this.placementLocked(id) || versionState(this.session.document(), id)?.kind !== 'linked')
      return false;
    this.replaceNodes(new Map([[id, forkedChild(existing)]]));
    this.validation.inherit([id]);
    return true;
  }

  private replaceNodes(nodes: ReadonlyMap<number, ChildNode>): void {
    if (!nodes.size) return;
    this.loadError.set(null);
    this.session.document.update((root) => this.withReplacements(root, nodes));
    this.pruneCollapsed();
  }

  private withReplacements(root: ContainerDraft, nodes: ReadonlyMap<number, ChildNode>): ContainerDraft {
    const replace = (container: ContainerDraft): ContainerDraft => {
      let changed = false;
      const children = container.children.map((node) => {
        const replaced = nodes.get(node.id);
        if (replaced) {
          if (replaced !== node) changed = true;
          return replaced;
        }
        if (node.kind !== 'element') return node;
        const nextDefinition = replace(node.definition);
        if (nextDefinition === node.definition) return node;
        changed = true;
        return { ...node, definition: nextDefinition };
      });
      return changed ? { ...container, children } : container;
    };
    return replace(root);
  }

  /** Adds an inline element and returns its id, or -1 where the target cannot take one. */
  addElement(targetId = this.session.active().id, position = Number.MAX_SAFE_INTEGER): number {
    if (this.definitionLocked(targetId)) return -1;
    const definition = newContainer('element');
    this.automaticKeys.add(definition.id);
    this.linkedNames.add(definition.id);
    this.linkedDescriptions.add(definition.id);
    this.insertNode(
      {
        kind: 'element',
        id: definition.id,
        definition,
        placement: { allowMultiple: false, propertyIri: newFieldIdentity().propertyIri },
      },
      position,
      targetId,
    );
    this.openContainer(targetId);
    this.scrollRequest.set(definition.id);
    this.nameFocusRequest.set(definition.id);
    return definition.id;
  }
  /** Removes the child and returns whether it did. */
  deleteChild(id: number): boolean {
    const parent = parentOf(this.session.document(), id);
    if (!parent || !this.validation.canPlace(id)) return false;
    const removed = parent.children.find((node) => node.id === id);
    const removedIds = new Set<number>(
      removed ? (removed.kind === 'element' ? namedIds(removed.definition) : [removed.id]) : [id],
    );
    this.session.document.update((root) =>
      updateContainer(root, parent.id, (container) => ({
        ...container,
        children: container.children.filter((node) => node.id !== id),
      })),
    );
    for (const gone of removedIds) {
      this.automaticKeys.delete(gone);
      this.linkedNames.delete(gone);
      this.linkedDescriptions.delete(gone);
    }
    if (this.selectedField() !== null && removedIds.has(this.selectedField()!)) this.selectedField.set(null);
    this.pruneCollapsed();
    if (!this.containerChoices().some((choice) => choice.id === this.session.activeId())) this.openContainer(parent.id);
    return true;
  }
  moveChild(id: number, targetId: number, index = Number.MAX_SAFE_INTEGER): void {
    // A child inside a published element stays where it is, and nothing moves into one.
    if (!this.validation.canPlace(id) || this.definitionLocked(targetId)) return;
    try {
      this.session.document.update((root) => moveChild(root, id, targetId, index));
      this.pruneCollapsed();
      this.loadError.set(null);
    } catch (error) {
      this.loadError.set(this.i18n.describe(error));
    }
  }
  updateElementPlacement(
    id: number,
    placement: Partial<ElementNode['placement']>,
    setting = 'placement',
    tab: string = SETTINGS_TABS.configuration,
  ): string | null {
    return this.validation.submit(id, placement, setting, tab);
  }
}
