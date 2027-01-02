import { WrappingNameDirective } from '../../shared/wrapping-name.directive';
import { isBlank } from '../../core/model/cedar-model/text-policy';
import { valueLanguage } from '../../core/model/value-language';
import { AfterPress } from '../../shared/after-press';
import { ArtifactNameDirective } from '../../shared/artifact-name.directive';
import { FieldSummaryComponent } from '../field-summary/field-summary.component';
import { HeaderToggleDirective } from '../../shared/header-toggle.directive';
import { FieldSettingsComponent } from '../field-settings/field-settings.component';
import {
  afterNextRender,
  ApplicationRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  inject,
  Injector,
  Input,
  signal,
  viewChild,
  DOCUMENT,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../i18n/i18n';
import { CountKeyPipe } from '../../i18n/count-key.pipe';
import { countKey } from '../../i18n/messages';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { TemplateService, FIELD_TYPES } from '../../core/services/template.service';
import { Field } from '../../core/models/types';
import {
  choiceDefaultConflict,
  accepts,
  allowsDefault,
  allowsOptions,
  allowsStatus,
  contentKindOf,
  isChosenProperty,
} from '../../core/model/cedar-template';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { ControlledTermConfigComponent } from '../controlled-term-config/controlled-term-config.component';

/** Whether a field still holds only what it was added with, so deleting it loses nothing. */
function untouchedField(field: Field): boolean {
  return (
    isBlank(field.name) &&
    isBlank(field.displayLabel ?? '') &&
    isBlank(field.displayDescription ?? '') &&
    isBlank(field.helpText ?? '') &&
    isBlank(field.content ?? '') &&
    isBlank(field.deploymentName ?? '') &&
    !isChosenProperty(field.propertyIri) &&
    isBlank(field.schemaIdentifier ?? '') &&
    isBlank(field.language ?? '') &&
    field.status !== 'required' &&
    field.status !== 'recommended' &&
    !field.hidden &&
    !field.allowMultiple &&
    field.minItems == null &&
    field.maxItems == null &&
    field.width == null &&
    field.height == null &&
    !field.alternateLabels?.length &&
    !field.annotations?.length &&
    !field.valueConstraintBinding &&
    !field.textConstraints &&
    !field.numeric &&
    !field.duration &&
    !field.temporal &&
    !(
      field.controlledTermConstraints?.constraints?.length || field.controlledTermConstraints?.composed?.values?.length
    ) &&
    field.options.every(isBlank) &&
    field.defaultValue.kind === 'none'
  );
}

@Component({
  selector: 'app-field-card',
  standalone: true,
  imports: [
    WrappingNameDirective,
    ArtifactNameDirective,
    FieldSummaryComponent,
    HeaderToggleDirective,
    FieldSettingsComponent,
    FormsModule,
    IconComponent,
    ControlledTermConfigComponent,
    DragDropModule,
    CountKeyPipe,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './field-card.component.html',
  styleUrls: ['../../shared/_field-error.scss', './field-card.component.scss'],
})
export class FieldCardComponent {
  private readonly settings = viewChild(FieldSettingsComponent);
  toggleSettings(): void {
    const settings = this.settings();
    settings?.toggleExpanded();
  }

  get occurrenceRange(): string {
    if (this.standalone || !this.field.allowMultiple || allowsOptions(this.field.type)) return '';
    return `(${this.field.minItems ?? 0} .. ${this.field.maxItems ?? '∞'})`;
  }

  @Input() field!: Field;
  @Input() standalone = false;

  readonly service = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);
  private readonly application = inject(ApplicationRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly FIELD_TYPES_LIST = FIELD_TYPES;

  /** The language the field declares for its values, which its options and rich text are written in. */
  readonly valueLanguage = valueLanguage;

  /** The name the header shows: the parent's display name, or the field's own where it has no parent. */
  get shownName(): string {
    return this.service.fieldDocumentMode() ? this.field.name : this.service.fieldShownName(this.field);
  }

  /**
   * Whether the field is published and its parent can still configure it, which is then all that
   * can change. A field designed on its own has no parent, and a read-only document configures nothing.
   */
  get configurationOnly(): boolean {
    return !!this.field.publishedDefinition && !this.standalone && this.service.validation.canPlace(this.field.id);
  }

  /** A field designed on its own has no placement, so its header edits its definition. */
  get headerLocked(): boolean {
    return this.service.fieldDocumentMode()
      ? this.service.definitionLocked(this.field.id) || !!this.field.publishedDefinition
      : this.service.placementLocked(this.field.id);
  }

  /** Asks before deleting, as an element with children does. A field nothing was entered in goes at once. */
  readonly confirmingDelete = signal(false);
  private readonly deleteDialogRef = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly cdr = inject(ChangeDetectorRef);

  requestDelete(dialog?: HTMLDialogElement): void {
    if (untouchedField(this.field)) {
      this.deleteField();
      return;
    }
    if (dialog) {
      dialog.showModal();
      return;
    }
    const existing = this.deleteDialogRef()?.nativeElement;
    if (existing) {
      if (!existing.open) existing.showModal();
      return;
    }
    this.confirmingDelete.set(true);
    this.cdr.detectChanges();
    const el = this.deleteDialogRef()?.nativeElement;
    if (el && !el.open) el.showModal();
  }

  onDeleteDialogClose(event: Event): void {
    const dialog = event.target as HTMLDialogElement | null;
    if (dialog && !dialog.open) this.confirmingDelete.set(false);
  }

  /** Why an option box is wrong, once its author has left it: it is blank, or it repeats another. */
  optionError(index: number): string | null {
    return this.service.optionError(this.field.id, index);
  }

  addOption(): void {
    this.service.selectedField.set(this.field.id);
    this.changeOptions(() => this.service.addOption(this.field.id));
  }

  deleteOption(index: number): void {
    this.service.deleteOption(this.field.id, index);
    afterNextRender(
      () => {
        const inputs = this.host.nativeElement.querySelectorAll<HTMLElement>('.choice-option-input');
        const next = inputs[Math.min(index, inputs.length - 1)];
        (next ?? this.host.nativeElement.querySelector<HTMLElement>('.choice-add-action'))?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Enter goes on to the next option: the blank one that follows, or a new one. A blank box stays. */
  onOptionKeydown(event: KeyboardEvent, index: number): void {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    // A key can come before the card is drawn again, so the options are read from the document.
    const options = this.service.optionsOf(this.field.id);
    if (isBlank(options[index])) return;
    const next = options[index + 1];
    this.changeOptions(() =>
      next !== undefined && isBlank(next) ? index + 1 : this.service.addOption(this.field.id, index + 1),
    );
  }

  /** Several pasted lines become one option each. A single line is pasted as text. */
  onOptionPaste(event: ClipboardEvent, index: number): void {
    const input = event.target;
    const lines = (event.clipboardData?.getData('text/plain') ?? '')
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2 || !(input instanceof HTMLInputElement)) return;
    event.preventDefault();
    const before = input.value.slice(0, input.selectionStart ?? input.value.length);
    const after = input.value.slice(input.selectionEnd ?? input.value.length);
    lines[0] = before + lines[0];
    lines[lines.length - 1] += after;
    this.changeOptions(() => {
      if (!this.service.splitOption(this.field.id, index, lines)) return null;
      this.service.announce(this.i18n.t(countKey('announce.optionsAdded', lines.length), { count: lines.length }));
      return index + lines.length - 1;
    });
  }

  /**
   * Change the options, then give the keyboard to the one that `change` returns.
   *
   * The card is drawn at once rather than at the next frame, because a quick next key would still go to the
   * old box. It is drawn before the change too: a box is reused for the option that takes its place, and it is
   * rewritten only where that option differs from the one last drawn, not from the text typed since.
   */
  private changeOptions(change: () => number | null): void {
    this.application.tick();
    const index = change();
    if (index === null) return;
    this.application.tick();
    this.host.nativeElement.querySelectorAll<HTMLElement>('.choice-option-input')[index]?.focus();
  }

  /** Deletes the field, then gives focus to the next card, else the previous one, else Add field. */
  deleteField(): void {
    const next = this.service.focusAfterRemoving(this.field.id);
    if (this.service.deleteField(this.field.id) && next) this.service.focusRequest.set(next);
  }

  protected readonly press = new AfterPress(inject(DOCUMENT));
  enterBox(): void {
    this.service.selectedField.set(this.field.id);
    this.press.entered();
  }
  leaveOption(event: Event, index: number): void {
    this.service.leaveOption(this.field.id, index);
    this.press.left(event, () => this.service.boxesLeft());
  }
  leaveContent(event: Event): void {
    this.service.leaveContent(this.field.id);
    this.press.left(event, () => this.service.boxesLeft());
  }

  /** Why the static field's one value is refused, said under its box. */
  get contentError(): string | null {
    const refused = this.service
      .visibleIssues()
      .find((issue) => issue.nodeId === this.field.id && issue.setting === 'content');
    return refused?.message ?? null;
  }

  updateDisplayName(value: string): void {
    this.service.updateFieldDisplayName(this.field.id, value);
  }

  defaultConflict(field: Field): string | null {
    return choiceDefaultConflict(field, this.i18n.t);
  }
  /*
   * What a type will actually accept, asked of the same table that builds it.
   * A control offered for a setting the artifact cannot carry is a control that
   * lies — for example, a page break has no required value.
   */
  allowsDefault = allowsDefault;

  allowsStatus(type: string): boolean {
    return allowsStatus(type);
  }

  allowsOptions(type: string): boolean {
    return allowsOptions(type);
  }

  /** Whether the type's values are drawn from a vocabulary, so the card offers the panel. */
  allowsControlledTerms(type: string): boolean {
    return accepts(type, 'controlledTermConstraints');
  }

  /** Whether the type's one static value is markup, which takes more than a single line. */
  hasMarkupContent(type: string): boolean {
    return contentKindOf(type) === 'markup';
  }

  /**
   * Whether the card draws CEF's specimen of the field. A static field with a value shows that value's
   * editor instead. A page break draws nothing of its own, so CEF states its type, which the header
   * already names.
   */
  showsSpecimen(type: string): boolean {
    return !this.contentLabel(type) && type !== 'pageBreak';
  }

  /** The translation key of the label for a static field's one value, or nothing for a type without one. */
  contentLabel(type: string): string | null {
    switch (contentKindOf(type)) {
      case 'markup':
        return 'fieldCard.content.markup';
      case 'url':
        return 'fieldCard.content.url';
      case 'videoId':
        return 'fieldCard.content.videoId';
      default:
        return null;
    }
  }

  getFieldIcon(field: Field): string {
    return field.type;
  }

  /** The translation key of the field's type name, or the raw type where the palette has none. */
  getFieldTypeName(field: Field): string {
    if (field.temporal?.type === 'xsd:dateTime') return 'fieldTypes.dateTime.label';
    return FIELD_TYPES[field.type]?.labelKey || field.type;
  }
}
