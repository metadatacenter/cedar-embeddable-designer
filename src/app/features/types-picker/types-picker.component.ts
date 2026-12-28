import { validAbsoluteIri } from '../../core/model/cedar-model/iri-syntax';
import { ManualIriComponent } from '../manual-iri/manual-iri.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  computed,
  signal,
  viewChild,
} from '@angular/core';
import { ContainerDraft } from '../../core/model/container-draft';
import { containerArtifactMetadata } from '../../core/model/cedar-template';
import { ControlledTermSet } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { focusPickerDialog, hasPendingSelection, termPickerAvailable } from '../../core/model/term-picker';
import { trapTab } from '../../shared/focus-trap';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';
import { DiscardQuestionComponent } from '../../shared/components/discard-question/discard-question.component';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';

@Component({
  selector: 'app-types-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [DialogHeaderComponent, DiscardQuestionComponent, IconComponent, ManualIriComponent, TranslatePipe],
  template: `
    <div class="property">
      <div class="type-list">
        @for (iri of types(); track iri) {
          <div class="type-row">
            <span class="iri">{{ iri }}</span>
            <button
              type="button"
              class="remove"
              [attr.aria-label]="'typesPicker.remove' | translate: { iri: iri }"
              [disabled]="locked()"
              (click)="remove(iri)"
            >
              <app-icon key="trash" size="small" />
            </button>
          </div>
        } @empty {
          <span class="placeholder">{{ 'typesPicker.none' | translate }}</span>
        }
      </div>
      <!-- The buttons move together, beneath the list, when they do not fit beside it. -->
      <div class="type-actions">
        @if (available() && baseUrl()) {
          <button
            #trigger
            type="button"
            [disabled]="locked()"
            (click)="open()"
            [attr.aria-label]="'typesPicker.add' | translate"
          >
            {{ 'typesPicker.add' | translate }}
          </button>
        }
        <button #manualTrigger type="button" [disabled]="locked()" (click)="manualOpened.set(!manualOpened())">
          {{ 'manualIri.open' | translate }}
        </button>
      </div>
    </div>
    @if (manualOpened()) {
      <app-manual-iri
        [disabled]="locked()"
        [existing]="types()"
        action="manualIri.addType"
        (accepted)="acceptManual($event)"
        (cancelled)="closeManual()"
      />
    }
    @if (!available() || !baseUrl()) {
      <p role="status" class="unavailable">{{ 'manualIri.searchUnavailable' | translate }}</p>
    }
    @if (opened()) {
      <div class="dialog-frame">
        <dialog
          #dialog
          [attr.aria-label]="'typesPicker.add' | translate"
          tabindex="-1"
          (cancel)="onCancel($event)"
          (close)="onNativeClose($event)"
          (keydown)="keydown($event)"
          class="dialog"
        >
          <app-dialog-header [heading]="'typesPicker.add' | translate" (closed)="requestClose()" />
          @if (error()) {
            <p role="alert">{{ error() }}</p>
          }
          <cedar-embeddable-term-picker
            [termTypes]="['class']"
            [constraintSet]="emptySelection"
            [selectionMode]="'constraints'"
            [subject]="'types'"
            [terminologyBaseUrl]="baseUrl()"
            [language]="language()"
            (constraintsSelected)="select($event)"
            (discardRequested)="requestClose()"
            (cancelled)="close()"
          ></cedar-embeddable-term-picker>
          @if (discarding()) {
            <app-discard-question
              [message]="'typesPicker.discard' | translate"
              (kept)="discarding.set(false)"
              (discarded)="close()"
            />
          }
        </dialog>
      </div>
    }
  `,
  styles: `
    @use '@org.metadatacenter/cedar-design-tokens/patterns';
    /*
      The list keeps at least its longest word beside the buttons. Where that leaves too little room,
      the buttons wrap beneath it rather than squeezing it to a letter a line or running past the card.
    */
    .property {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--cedar-space-3);
      font-size: var(--cedar-font-size);
    }
    .type-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--cedar-space-3);
    }
    .unavailable {
      margin: var(--cedar-space-1) 0 0;
      font-size: var(--cedar-font-size);
      overflow-wrap: anywhere;
    }
    .iri {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
      padding: var(--cedar-space-1) var(--cedar-space-1);
      border: 1px solid var(--cedar-control-border-default);
      border-radius: var(--cedar-radius);
      color: var(--cedar-text-muted);
    }
    button {
      flex: 0 0 auto;
      padding: 0;
      border: 0;
      background: none;
      color: var(--cedar-color-primary);
      font: inherit;
      text-decoration: underline;
      text-underline-offset: 2px;
      cursor: pointer;
    }
    .type-list {
      flex: 1;
    }
    .type-row {
      display: flex;
      align-items: center;
      gap: var(--cedar-space-2);
    }
    .type-row + .type-row {
      margin-top: var(--cedar-space-1);
    }
    .remove {
      @include patterns.icon-button;
      color: var(--cedar-color-primary);
      text-decoration: none;
    }
    /* Whole words, so the list's narrowest is its longest word, which the buttons then wrap beneath. */
    .placeholder {
      color: var(--cedar-text-muted);
      overflow-wrap: normal;
    }
    // The title's size follows the nearest container. Without one here that is the field's card, which
    // narrows when the preview opens.
    .dialog-frame {
      position: fixed;
      inset: 0;
      container-type: inline-size;
    }
    dialog.dialog {
      @include patterns.dialog-surface($padding: 0);
      @include patterns.dialog-placement;
      box-sizing: border-box;
      width: min(1024px, calc(100vw - 2 * var(--cedar-space-4)));
      max-width: none;
      overflow: auto;
      // The picker gives way in a short window, so its results scroll and its buttons stay in view.
      &[open] {
        display: flex;
        flex-direction: column;
      }
      > cedar-embeddable-term-picker {
        flex: 0 1 auto;
        min-height: 0;
      }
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
export class TypesPickerComponent {
  readonly container = input.required<ContainerDraft>();
  readonly service = inject(TemplateService);
  readonly locked = computed(() => this.service.definitionLocked(this.container().id));
  readonly types = computed(() => [
    ...new Set(
      this.container().metadata?.instanceTypes ??
        (this.container().metadata?.instanceType ? [this.container().metadata!.instanceType!] : []),
    ),
  ]);
  readonly emptySelection: ControlledTermSet = { constraints: [], actions: [] };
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
    this.saveTypes([...new Set([...this.types(), iri])]);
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
    let previousOwnerId: number | null = null;
    effect(() => {
      const ownerId = this.container().id;
      if (previousOwnerId !== null && previousOwnerId !== ownerId) {
        const dialog = this.dialog()?.nativeElement;
        if (dialog?.open) dialog.close();
        this.discarding.set(false);
        this.opened.set(false);
        this.manualOpened.set(false);
        this.error.set(null);
      }
      previousOwnerId = ownerId;
    });
    effect(() => {
      if (this.locked()) {
        const dialog = this.dialog()?.nativeElement;
        if (dialog?.open) dialog.close();
        this.discarding.set(false);
        this.opened.set(false);
        this.manualOpened.set(false);
      }
    });
  }
  open(): void {
    if (this.locked()) return;
    this.manualOpened.set(false);
    this.error.set(null);
    // A fast reopen can precede the render that removes the previous draft.
    if (!this.opened() && this.dialog()) this.changeDetector.detectChanges();
    this.opened.set(true);
  }
  close(): void {
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close();
    this.discarding.set(false);
    this.opened.set(false);
    this.trigger()?.nativeElement.focus();
  }
  /** Whether the dialog is asking if unapplied edits may go. */
  readonly discarding = signal(false);
  /** The close button and Escape. Edits that have not been applied are asked about first. */
  requestClose(): void {
    if (hasPendingSelection(this.dialog()?.nativeElement)) this.discarding.set(true);
    else this.close();
  }
  /** The browser's own request to close, such as a Back gesture. */
  onCancel(event: Event): void {
    // The question's own dialog reports its cancel separately, and that one is not about this dialog.
    if (event.target !== this.dialog()?.nativeElement) return;
    event.preventDefault();
    this.requestClose();
  }
  /**
   * A browser can close the dialog without letting `cancel` prevent it, when the author has not
   * interacted since the last request. The dialog reopens around unapplied edits and asks about
   * them, and otherwise finishes closing.
   */
  onNativeClose(event: Event): void {
    const dialog = this.dialog()?.nativeElement;
    // A close event can arrive after a new picker has been opened.
    if (!this.opened() || !dialog || event.target !== dialog || dialog.open) return;
    if (hasPendingSelection(dialog)) {
      dialog.showModal();
      dialog.focus();
      this.discarding.set(true);
    } else this.close();
  }
  /**
   * Escape asks to close the dialog. An Escape an input method is using keeps its default action and
   * does not reach the page behind.
   */
  keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      if (event.isComposing) return;
      event.preventDefault();
      this.requestClose();
    } else if (this.dialog()) trapTab(this.dialog()!.nativeElement, event);
  }
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /**
   * The removed type's button had focus. Once the list renders without it, the next type's button
   * takes focus, else the previous one's, else the control that adds a type.
   */
  remove(iri: string): void {
    const index = this.types().indexOf(iri);
    this.saveTypes(this.types().filter((type) => type !== iri));
    afterNextRender(
      () => {
        const buttons = this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.remove');
        (
          buttons[index] ??
          buttons[index - 1] ??
          this.trigger()?.nativeElement ??
          this.manualTrigger()?.nativeElement
        )?.focus();
      },
      { injector: this.injector },
    );
  }
  select(event: Event): void {
    if (this.locked() || !this.opened()) return;
    const set = (event as CustomEvent<ControlledTermSet>).detail;
    if (
      !Array.isArray(set?.constraints) ||
      set.constraints.some(
        (c) =>
          c.sourceType !== 'ontology-term' ||
          (c.termType && c.termType !== 'OntologyClass') ||
          typeof c.sourceId !== 'string' ||
          !validAbsoluteIri(c.sourceId),
      )
    ) {
      this.error.set(this.i18n.t('typesPicker.classesOnly'));
      return;
    }
    if (set.constraints.length) {
      this.saveTypes([...new Set([...this.types(), ...set.constraints.map((c) => c.sourceId!)])]);
    }
    this.close();
  }
  private saveTypes(types: string[]): void {
    if (this.locked()) return;
    const container = this.container();
    const metadata = container.metadata ?? {
      artifact: containerArtifactMetadata(container),
      language: null,
      annotations: undefined,
      instanceType: null,
      header: null,
      footer: null,
    };
    this.service.updateContainerDefinition(container.id, {
      metadata: {
        ...metadata,
        instanceType: types[0] ?? null,
        instanceTypes: types,
      },
    });
  }
}
