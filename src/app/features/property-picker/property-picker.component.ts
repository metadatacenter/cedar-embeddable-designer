import { validAbsoluteIri } from '../../core/model/cedar-model/iri-syntax';
import { ManualIriComponent } from '../manual-iri/manual-iri.component';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TerminologyService } from '../../core/services/terminology.service';
import { focusPickerDialog, hasPendingSelection, termPickerAvailable } from '../../core/model/term-picker';
import { trapTab } from '../../shared/focus-trap';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';

@Component({
  selector: 'app-property-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [DialogHeaderComponent, ManualIriComponent, TranslatePipe],
  template: `
    <div class="property">
      <span class="iri" [class.placeholder]="!iri()">{{ iri() || ('propertyPicker.placeholder' | translate) }}</span>
      <div class="property-actions">
        @if (available() && baseUrl()) {
          <button
            #trigger
            type="button"
            [disabled]="disabled()"
            (click)="open()"
            [attr.aria-label]="(iri() ? 'propertyPicker.replaceLabel' : 'propertyPicker.chooseLabel') | translate"
          >
            {{ (iri() ? 'propertyPicker.replace' : 'propertyPicker.choose') | translate }}
          </button>
        }
        <button #manualTrigger type="button" [disabled]="disabled()" (click)="manualOpened.set(!manualOpened())">
          {{ 'manualIri.open' | translate }}
        </button>
      </div>
    </div>
    @if (manualOpened()) {
      <app-manual-iri
        [disabled]="disabled()"
        action="manualIri.addProperty"
        example="https://example.org/property"
        (accepted)="acceptManual($event)"
        (cancelled)="closeManual()"
      />
    }
    @if (!available() || !baseUrl()) {
      <p role="status" class="unavailable">{{ 'manualIri.searchUnavailable' | translate }}</p>
    }
    @if (opened()) {
      <dialog
        #dialog
        [attr.aria-label]="'propertyPicker.chooseLabel' | translate"
        tabindex="-1"
        (cancel)="onCancel($event)"
        (close)="onNativeClose($event)"
        (keydown)="keydown($event)"
        class="dialog"
      >
        <app-dialog-header [heading]="'propertyPicker.chooseLabel' | translate" (closed)="close()" />
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        }
        <cedar-embeddable-term-picker
          [termTypes]="['property']"
          [maximumTerms]="1"
          [selectionMode]="'constraints'"
          [terminologyBaseUrl]="baseUrl()"
          [language]="language()"
          (constraintsSelected)="select($event)"
          (cancelled)="close()"
        ></cedar-embeddable-term-picker>
      </dialog>
    }
  `,
  styles: `
    @use '@org.metadatacenter/cedar-design-tokens/patterns';
    .property {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--cedar-space-3);
      font-size: var(--cedar-font-size);
    }
    .unavailable {
      margin: var(--cedar-space-1) 0 0;
      font-size: var(--cedar-font-size);
      overflow-wrap: anywhere;
    }
    .iri {
      flex: 1 1 24ch;
      min-width: 0;
      overflow-wrap: anywhere;
      padding: var(--cedar-space-1) var(--cedar-space-1);
      border: 1px solid var(--cedar-control-border-default);
      border-radius: var(--cedar-radius);
      color: var(--cedar-text-muted);
    }
    .property-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--cedar-space-3);
      min-width: 0;
      max-width: 100%;
    }
    button {
      flex: 0 0 auto;
      max-width: 100%;
      text-align: start;
      overflow-wrap: anywhere;
      padding: 0;
      border: 0;
      background: none;
      color: var(--cedar-color-primary);
      font: inherit;
      text-decoration: underline;
      text-underline-offset: 2px;
      cursor: pointer;
    }
    .placeholder {
      color: var(--cedar-text-muted);
    }
    button:disabled {
      opacity: var(--cedar-control-disabled-opacity);
      cursor: default;
    }
    dialog.dialog {
      @include patterns.dialog-surface($padding: 0);
      @include patterns.dialog-placement;
      box-sizing: border-box;
      width: min(1024px, calc(100vw - 2 * var(--cedar-space-4)));
      max-width: none;
      overflow: auto;
      @media (max-width: 600px) {
        width: min(1024px, calc(100vw - 2 * var(--cedar-space-2)));
      }
    }
    [role='alert'] {
      padding: var(--cedar-space-3);
      color: var(--cedar-status-error-text);
    }
  `,
})
export class PropertyPickerComponent {
  readonly iri = input<string>();
  readonly disabled = input(false);
  readonly propertySelected = output<string>();
  readonly baseUrl = inject(TerminologyService).baseUrl;
  private readonly i18n = inject(CedLanguageService);
  /** The designer's language, which the term picker renders in. */
  readonly language = this.i18n.language;
  readonly available = signal(termPickerAvailable());
  readonly opened = signal(false);
  readonly manualOpened = signal(false);
  private readonly manualTrigger = viewChild<ElementRef<HTMLButtonElement>>('manualTrigger');
  closeManual(): void {
    this.manualOpened.set(false);
    this.manualTrigger()?.nativeElement.focus();
  }
  acceptManual(iri: string): void {
    if (this.disabled()) return;
    this.propertySelected.emit(iri);
    this.closeManual();
  }
  readonly error = signal<string | null>(null);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  constructor() {
    const destroyRef = inject(DestroyRef);
    void customElements.whenDefined('cedar-embeddable-term-picker').then(() => {
      if (!destroyRef.destroyed) this.available.set(true);
    });
    effect(() => {
      const dialog = this.dialog()?.nativeElement;
      if (this.opened() && dialog) {
        if (!dialog.open) dialog.showModal();
        focusPickerDialog(dialog);
      }
    });
    effect(() => {
      if (this.disabled()) {
        const dialog = this.dialog()?.nativeElement;
        if (dialog?.open) dialog.close();
        this.opened.set(false);
        this.manualOpened.set(false);
      }
    });
  }
  open(): void {
    if (this.disabled()) return;
    this.manualOpened.set(false);
    this.error.set(null);
    // A fast reopen can precede the render that removes the previous draft.
    if (!this.opened() && this.dialog()) this.changeDetector.detectChanges();
    this.opened.set(true);
  }
  close(): void {
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close();
    this.opened.set(false);
    this.trigger()?.nativeElement.focus();
  }
  /** The browser's own request to close, such as a Back gesture. Unapplied edits keep the dialog open. */
  onCancel(event: Event): void {
    event.preventDefault();
    if (!hasPendingSelection(this.dialog()?.nativeElement)) this.close();
  }
  /**
   * A browser can close the dialog without letting `cancel` prevent it, when the author has not
   * interacted since the last request. The dialog reopens around unapplied edits, and otherwise
   * finishes closing.
   */
  onNativeClose(event: Event): void {
    const dialog = this.dialog()?.nativeElement;
    // A close event can arrive after a new picker has been opened.
    if (!this.opened() || !dialog || event.target !== dialog || dialog.open) return;
    if (hasPendingSelection(dialog)) {
      dialog.showModal();
      dialog.focus();
    } else this.close();
  }
  /**
   * Escape closes the dialog unless that would discard unapplied edits. An Escape an input method
   * is using keeps its default action and does not reach the page behind.
   */
  keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      if (event.isComposing) return;
      event.preventDefault();
      if (!hasPendingSelection(this.dialog()?.nativeElement)) this.close();
    } else if (this.dialog()) trapTab(this.dialog()!.nativeElement, event);
  }
  select(event: Event): void {
    if (this.disabled() || !this.opened()) return;
    const constraints = (event as CustomEvent).detail?.constraints;
    if (Array.isArray(constraints) && constraints.length === 0) {
      this.close();
      return;
    }
    const selected = Array.isArray(constraints) && constraints.length === 1 ? constraints[0] : null;
    if (
      selected?.sourceType !== 'ontology-property' ||
      typeof selected.sourceId !== 'string' ||
      !validAbsoluteIri(selected.sourceId)
    ) {
      this.error.set(this.i18n.t('propertyPicker.selectOne'));
      return;
    }
    this.propertySelected.emit(selected.sourceId);
    this.close();
  }
}
