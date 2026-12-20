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
import { termPickerAvailable } from '../../core/model/term-picker';
import { fieldToJson } from '../../core/model/cedar-template';
import { fieldDisplayName } from '../../core/model/field-display-name';
import { trapTab } from '../../shared/focus-trap';
import { countKey, Message } from '../../i18n/messages';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';

@Component({
  selector: 'app-controlled-term-config',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './controlled-term-config.component.html',
  styleUrl: './controlled-term-config.component.scss',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [DialogHeaderComponent, TranslatePipe],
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
  readonly checking = computed(() => {
    const id = this.fieldSignal()?.id;
    return id !== undefined && this.service.validation.isChecking(id, 'controlledTerms');
  });
  readonly error = computed(() => {
    const id = this.fieldSignal()?.id;
    return id === undefined ? null : this.service.settingError(id, 'controlledTerms');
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

  get pickerTermTypes(): readonly ('ontology' | 'class' | 'branch' | 'valueSet')[] {
    return this.pickerConstraints.constraints.some((c) => c.sourceType === 'value-set')
      ? ['ontology', 'class', 'branch', 'valueSet']
      : ['ontology', 'class', 'branch'];
  }

  private orderedConstraints(set: ControlledTermSet): ControlledTermSet {
    // Match the CEF summary's grouping; retain order within each kind.
    const order = ['ontology-branch', 'ontology', 'value-set', 'ontology-term'];
    return {
      ...set,
      constraints: [...set.constraints].sort((a, b) => order.indexOf(a.sourceType) - order.indexOf(b.sourceType)),
    };
  }

  /**
   * The dialog, and the button that opened it.
   *
   * The dialog carries `tabindex="-1"` so it can be focused without joining the tab
   * order, which gives the keyboard a place to start inside the overlay. Focus goes
   * back to the button on close, because leaving it on a dialog that no longer exists
   * drops the author at the top of the document.
   */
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
    void customElements.whenDefined('cedar-embeddable-field').then(() => {
      if (!destroyRef.destroyed) this.summaryAvailable.set(true);
    });
    // Runs when the dialog appears, which is after the click that opened it: the
    // view child resolves only once the overlay has rendered.
    effect(() => this.dialog()?.nativeElement.focus());
    effect(() => {
      const id = this.fieldSignal()?.id;
      if (id !== undefined && this.service.definitionLocked(id)) {
        this.pending?.cancel();
        this.pending = null;
        this.pickerOpen.set(false);
      }
    });
    destroyRef.onDestroy(() => this.pending?.cancel());
  }

  /**
   * Tab must not leave the overlay while it is covering the card behind it, and Escape closes it.
   * An Escape the picker has already used, to close something of its own, is left alone.
   */
  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      this.closePicker();
      return;
    }
    const dialog = this.dialog()?.nativeElement;
    if (dialog) trapTab(dialog, event);
  }

  readonly summaryAvailable = signal(customElements.get('cedar-embeddable-field') !== undefined);
  readonly summaryConfig = computed(() => ({
    ...this.service.fieldEditorConfig(),
    readOnlyMode: true,
    previewMode: true,
    defaultLanguage: this.language(),
    fallbackLanguage: 'en',
  }));
  readonly summaryConfigKey = computed(() => JSON.stringify(this.summaryConfig()));
  readonly summaryValue = { kind: 'none' };
  summaryArtifact: ReturnType<typeof fieldToJson> | null = null;

  ngOnChanges(): void {
    this.pickerConstraints = this.orderedConstraints(
      this.field.controlledTermConstraints ?? { constraints: [], actions: [] },
    );
    try {
      this.summaryArtifact = fieldToJson({ ...this.field, defaultValue: { kind: 'none' } });
    } catch {
      this.summaryArtifact = null;
    }
  }

  openPicker(): void {
    if (this.service.definitionLocked(this.field.id) || this.field.valueConstraintBinding) return;
    this.draftChanged();
    this.pickerOpen.set(true);
  }

  closePicker(): void {
    this.draftChanged();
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

  /** What the field's constraints now amount to, as the live region says it. */
  private constraintsMessage(set: ControlledTermSet): Message {
    const field = this.displayName(this.field);
    const count = set.constraints.length;
    return count
      ? { key: countKey('announce.constraints.count', count), params: { field, count } }
      : { key: 'announce.constraints.none', params: { field } };
  }
}
