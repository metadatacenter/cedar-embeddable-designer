import { JsonSourcePolicy } from '../../core/model/cedar-template';
import {
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  ElementRef,
  Input,
  effect,
  inject,
  signal,
  viewChild,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  OnChanges,
  computed,
  DestroyRef,
} from '@angular/core';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { TerminologyEdit } from '../../core/services/terminology-edit-commands';
import { TemplateService } from '../../core/services/template.service';
import { Field, ControlledTermSet } from '../../core/models/types';
import { TerminologyService } from '../../core/services/terminology.service';
import { focusPickerDialog, hasPendingSelection, termPickerAvailable } from '../../core/model/term-picker';
import { fieldDisplayName } from '../../core/model/field-display-name';
import { termsChosen } from '../../core/model/unfinished-settings';
import { trapTab } from '../../shared/focus-trap';
import { countKey, Message } from '../../i18n/messages';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';
import { DiscardQuestionComponent } from '../../shared/components/discard-question/discard-question.component';
import {
  cachedFailure,
  cachedIdentity,
  failureOf,
  identityOf,
  rememberFailure,
  rememberIdentity,
} from '../value-constraint-binding/value-constraint-identity';

@Component({
  selector: 'app-controlled-term-config',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './controlled-term-config.component.html',
  styleUrl: './controlled-term-config.component.scss',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [DialogHeaderComponent, DiscardQuestionComponent, TranslatePipe],
})
export class ControlledTermConfigComponent implements OnChanges {
  readonly displayName = fieldDisplayName;
  readonly service = inject(TemplateService);
  private readonly terminology = inject(TerminologyService);
  private readonly i18n = inject(CedLanguageService);
  /** The designer's language, which the term picker and the summary render in. */
  readonly language = this.i18n.language;
  readonly terminologyBaseUrl = this.terminology.baseUrl;
  readonly pickerAvailable = signal(termPickerAvailable());
  readonly pickerOpen = signal(false);
  private readonly fieldSignal = signal<Field | undefined>(undefined);
  readonly composedRules = computed(() => this.fieldSignal()?.controlledTermConstraints?.composed ?? null);
  /** Bumped as nested referenced value-constraint identities finish loading, so `describeComposed` re-reads cache. */
  private readonly referenceIdentitiesRevision = signal(0);
  readonly hasConstraints = computed(() =>
    Boolean(this.fieldSignal()?.controlledTermConstraints?.constraints?.length || this.composedRules()?.values?.length),
  );
  /** Whether the constraints can be edited here: the picker is loaded and nothing holds the field's definition. */
  canEdit(): boolean {
    return (
      this.pickerAvailable() &&
      Boolean(this.terminologyBaseUrl()) &&
      !this.service.definitionLocked(this.field.id) &&
      !this.field.valueConstraintBinding
    );
  }
  readonly checking = computed(() => {
    const id = this.fieldSignal()?.id;
    return id !== undefined && this.service.validation.isChecking(id, 'controlledTerms');
  });
  readonly error = computed(() => {
    const id = this.fieldSignal()?.id;
    return id === undefined ? null : this.service.settingError(id, 'controlledTerms');
  });
  /** What the open dialog says. A field with no source yet is what its author opened the dialog to settle. */
  readonly dialogError = computed(() => {
    const field = this.fieldSignal();
    return !field || termsChosen(field) ? this.error() : this.service.validation.error(field.id, 'controlledTerms');
  });
  readonly invalidDefault = signal(false);
  private pending: TerminologyEdit | null = null;
  /** The set the pending Apply would commit, which "Clear default and apply" announces. */
  private pendingSet: ControlledTermSet | null = null;
  @Input()
  set field(value: Field) {
    this.fieldSignal.set(value);
  }
  get field(): Field {
    return this.fieldSignal()!;
  }
  pickerConstraints: ControlledTermSet = { constraints: [], actions: [] };

  get pickerTermTypes(): readonly ('ontology' | 'class' | 'branch')[] {
    return ['ontology', 'class', 'branch'];
  }

  private orderedConstraints(set: ControlledTermSet): ControlledTermSet {
    // Match the CEF summary's grouping; retain order within each kind.
    const order = ['ontology-branch', 'ontology', 'ontology-term'];
    return {
      ...set,
      constraints: [...set.constraints].sort((a, b) => order.indexOf(a.sourceType) - order.indexOf(b.sourceType)),
    };
  }

  /**
   * The dialog, and the button that opened it.
   *
   * The keyboard starts at the picker's search box. The dialog carries `tabindex="-1"` so
   * it can be focused first without joining the tab order. Focus goes
   * back to the button on close, because leaving it on a dialog that no longer exists
   * drops the author at the top of the document.
   */
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  private readonly editButton = viewChild<ElementRef<HTMLElement>>('editButton');

  private setError(message: string | null): void {
    this.service.setSettingsError(this.field.id, 'controlledTerms', message);
  }

  constructor() {
    const destroyRef = inject(DestroyRef);
    void customElements.whenDefined('cedar-embeddable-term-picker').then(() => {
      if (!destroyRef.destroyed) this.pickerAvailable.set(true);
    });
    // Runs when the dialog appears, which is after the click that opened it: the
    // view child resolves only once the overlay has rendered.
    effect(() => focusPickerDialog(this.dialog()?.nativeElement));
    effect(() => {
      const id = this.fieldSignal()?.id;
      if (id !== undefined && this.service.definitionLocked(id)) {
        this.pending?.cancel();
        this.pending = null;
        this.discarding.set(false);
        this.pickerOpen.set(false);
      }
    });
    // Resolve names of nested referenced value constraints in composed rules once per (id, version).
    effect((onCleanup) => {
      const composed = this.composedRules();
      const source = this.service.valueConstraintSource();
      if (!composed || !source) return;
      const missing: Array<{ id: string; version: string }> = [];
      const seen = new Set<string>();
      const walk = (entries: readonly Record<string, unknown>[] | undefined) => {
        if (!entries) return;
        for (const entry of entries) {
          if (entry['type'] === 'intersection' && Array.isArray(entry['of'])) {
            walk(entry['of'] as Record<string, unknown>[]);
          } else if (entry['type'] === 'reference') {
            const id = typeof entry['id'] === 'string' ? entry['id'].trim() : '';
            const version = typeof entry['version'] === 'string' ? entry['version'].trim() : '';
            const k = `${id}\n${version}`;
            if (id && version && !seen.has(k) && !cachedIdentity(id, version) && !cachedFailure(source, id, version)) {
              seen.add(k);
              missing.push({ id, version });
            }
          }
        }
      };
      walk(composed.values);
      walk(composed.exclude);
      if (!missing.length) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      for (const ref of missing) {
        source.load(ref.id, { version: ref.version, signal: controller.signal }).then(
          (artifact) => {
            if (controller.signal.aborted) return;
            rememberIdentity(ref.id, ref.version, identityOf(artifact, ref.version));
            this.referenceIdentitiesRevision.update((v) => v + 1);
            this.changeDetector.markForCheck();
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            rememberFailure(source, ref.id, ref.version, failureOf(error));
          },
        );
      }
    });
    destroyRef.onDestroy(() => this.pending?.cancel());
  }

  /**
   * Tab must not leave the overlay while it is covering the card behind it, and Escape asks to close
   * it. An Escape the picker has already used, to close something of its own, is left alone. One an
   * input method is using to dismiss its candidates keeps its default action and does not reach the
   * page behind.
   */
  onDialogKeydown(event: KeyboardEvent): void {
    const dialog = this.dialog()?.nativeElement;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      if (event.isComposing) return;
      event.preventDefault();
      this.requestClose();
      return;
    }
    if (dialog) trapTab(dialog, event);
  }

  ngOnChanges(): void {
    this.pickerConstraints = this.orderedConstraints(
      this.field.controlledTermConstraints ?? { constraints: [], actions: [] },
    );
  }

  openPicker(): void {
    if (this.service.definitionLocked(this.field.id) || this.field.valueConstraintBinding) return;
    this.draftChanged();
    // A fast reopen can precede the render that removes the previous draft.
    if (!this.pickerOpen() && this.dialog()) this.changeDetector.detectChanges();
    this.pickerOpen.set(true);
  }

  /** Whether the dialog is asking if unapplied edits may go. */
  readonly discarding = signal(false);

  /** The close button and Escape. Edits that have not been applied are asked about first. */
  requestClose(): void {
    if (hasPendingSelection(this.dialog()?.nativeElement)) this.discarding.set(true);
    else this.closePicker();
  }

  closePicker(): void {
    this.draftChanged();
    this.discarding.set(false);
    this.pickerOpen.set(false);
    this.editButton()?.nativeElement.focus();
  }

  draftChanged(): void {
    this.pending?.cancel();
    this.pending = null;
    this.invalidDefault.set(false);
    this.setError(null);
  }

  async applyPicked(event: Event): Promise<void> {
    if (this.checking()) return;
    const set = this.orderedConstraints(JsonSourcePolicy.clone((event as CustomEvent<ControlledTermSet>).detail));
    this.invalidDefault.set(false);
    const attempt = this.service.terminologyEdits.changeConstraints(this.field.id, set);
    this.pending = attempt;
    this.pendingSet = set;
    const outcome = await attempt.result;
    if (this.pending !== attempt) return;
    if (outcome === 'needs-clear') this.invalidDefault.set(true);
    if (outcome === 'applied') {
      this.closePicker();
      const message = this.constraintsMessage(set);
      this.service.announce(this.i18n.t(message.key, message.params));
    }
  }

  clearDefaultAndApply(): void {
    const set = this.pendingSet;
    if (!this.pending?.clearDefaultAndApply()) return;
    this.closePicker();
    if (set)
      this.service.announce(
        this.i18n.t('announce.constraints.defaultCleared', { constraints: this.constraintsMessage(set) }),
      );
  }

  readonly currentSources = computed(() => {
    const names = new Set<string>();
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      const atom = value as Record<string, unknown>;
      if (atom['sourceSystem'] === 'bioportal-current' && typeof atom['sourceAcronym'] === 'string')
        names.add(atom['sourceAcronym']);
      for (const key of ['values', 'exclude', 'of', 'resolved']) visit(atom[key]);
    };
    visit(this.composedRules());
    return [...names].sort();
  });

  describeComposed(entry: Record<string, unknown>): string {
    const type = entry['type'];
    const str = (key: string) => (typeof entry[key] === 'string' ? (entry[key] as string).trim() : '');
    if (type === 'intersection' && Array.isArray(entry['of'])) {
      return (entry['of'] as Record<string, unknown>[]).map((part) => this.describeComposed(part)).join(' ∩ ');
    }
    if (type === 'reference') {
      // Touch the signal so Angular refreshes this label when nested identities arrive.
      this.referenceIdentitiesRevision();
      const id = str('id');
      const version = str('version');
      const name =
        (id && version && cachedIdentity(id, version)?.name) || this.i18n.t('valueConstraintBinding.cardLabel');
      return this.i18n.t('controlledTerms.composed.reference', { name, version });
    }
    const acronym = str('sourceAcronym');
    const versionObj =
      entry['version'] && typeof entry['version'] === 'object'
        ? (entry['version'] as { declaredVersion?: string; id?: string })
        : null;
    const release =
      (typeof versionObj?.declaredVersion === 'string' && versionObj.declaredVersion.trim()) ||
      (typeof versionObj?.id === 'string' && versionObj.id.trim()) ||
      '';
    if (type === 'ontology') {
      const name = str('sourceName');
      const details = [acronym && name && name !== acronym ? acronym : '', release].filter(Boolean);
      const baseLabel = name || acronym;
      const label = details.length ? `${baseLabel} (${details.join(', ')})` : baseLabel;
      return this.i18n.t('controlledTerms.composed.ontology', { label });
    }
    if (type === 'branch') {
      const name = str('termBaseLabel') || str('termBaseIri');
      const rawOperator = str('operator');
      const operatorKey =
        rawOperator === 'is-a'
          ? 'controlledTerms.composed.operators.isA'
          : rawOperator === 'descendant-of'
            ? 'controlledTerms.composed.operators.descendantOf'
            : rawOperator === 'descendant-leaf'
              ? 'controlledTerms.composed.operators.descendantLeaf'
              : null;
      const operator = operatorKey ? this.i18n.t(operatorKey) : rawOperator;
      const depth =
        typeof entry['termMaxDepth'] === 'number' && entry['termMaxDepth'] > 0 ? entry['termMaxDepth'] : null;
      const parts = [
        acronym,
        release,
        operator,
        depth !== null ? this.i18n.t('controlledTerms.composed.depth', { depth }) : '',
      ].filter(Boolean);
      return this.i18n.t('controlledTerms.composed.branch', {
        label: parts.length ? `${name} (${parts.join(', ')})` : name,
      });
    }
    const name = str('termDisplayLabel') || str('termLabel') || str('termIri');
    const listed =
      str('termType') === 'value' &&
      !release &&
      !str('sourceIri') &&
      (str('sourceSystem') || 'bioportal').toLowerCase() === 'bioportal';
    const source = !listed ? acronym : str('termIri').includes('/cadsr/value-domains/') ? 'caDSR' : '';
    const details = [source, release].filter(Boolean);
    return this.i18n.t('controlledTerms.composed.term', {
      label: details.length ? `${name} (${details.join(', ')})` : name,
    });
  }

  /** What the field's constraints now amount to, as the live region says it. */
  private constraintsMessage(set: ControlledTermSet): Message {
    const field = this.displayName(this.field);
    const count = set.constraints.length;
    return count
      ? { key: countKey('announce.constraints.count', count), params: { field, count } }
      : { key: 'announce.constraints.none', params: { field } };
  }
}
