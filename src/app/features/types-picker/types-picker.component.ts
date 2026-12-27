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
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';

@Component({
  selector: 'app-types-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [DialogHeaderComponent, IconComponent, ManualIriComponent, TranslatePipe],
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
      <dialog
        #dialog
        [attr.aria-label]="'typesPicker.add' | translate"
        tabindex="-1"
        (cancel)="onCancel($event)"
        (close)="onNativeClose($event)"
        (keydown)="keydown($event)"
        class="dialog"
      >
        <app-dialog-header [heading]="'typesPicker.add' | translate" (closed)="close()" />
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        }
        <cedar-embeddable-term-picker
          [termTypes]="['class']"
          [constraintSet]="emptySelection"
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
    effect(() => {
      if (this.locked()) {
        const dialog = this.dialog()?.nativeElement;
        if (dialog?.open) dialog.close();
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
