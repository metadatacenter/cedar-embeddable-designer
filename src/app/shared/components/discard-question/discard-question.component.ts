import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '../../../i18n/i18n';
import { deepestActiveElement, trapTab } from '../../focus-trap';

/**
 * Asks before a dialog closes on edits that have not been applied.
 *
 * Render it while the answer is awaited. It opens over whatever dialog it stands in, starts at the
 * button that keeps the edits, and gives focus back to where it was if they are kept.
 */
@Component({
  selector: 'app-discard-question',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      role="alertdialog"
      class="question"
      aria-labelledby="ced-discard-title"
      aria-describedby="ced-discard-message"
      (cancel)="$event.preventDefault(); keep()"
      (close)="keep()"
      (keydown)="keydown($event)"
    >
      <h2 id="ced-discard-title">{{ 'discardQuestion.title' | translate }}</h2>
      <p id="ced-discard-message">{{ message() }}</p>
      <div class="actions">
        <button type="button" class="discard" (click)="discard()">{{ 'discardQuestion.discard' | translate }}</button>
        <button #keepButton type="button" class="keep" (click)="keep()">
          {{ 'discardQuestion.keep' | translate }}
        </button>
      </div>
    </dialog>
  `,
  styleUrl: './discard-question.component.scss',
})
export class DiscardQuestionComponent {
  /** What would be lost. */
  readonly message = input.required<string>();
  readonly kept = output<void>();
  readonly discarded = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly keepButton = viewChild.required<ElementRef<HTMLButtonElement>>('keepButton');
  private readonly before = deepestActiveElement();
  private readonly injector = inject(Injector);
  private answered = false;

  constructor() {
    this.askAfterRender();
    inject(DestroyRef).onDestroy(() => (this.answered = true));
  }

  keep(): void {
    if (!this.answer()) return;
    this.kept.emit();
    // The browser can force this dialog and the one under it closed together. The one under it then
    // asks again before this question has gone, and leaving it in place would hold a closed dialog.
    this.askAfterRender();
    if (this.before instanceof HTMLElement) this.before.focus({ preventScroll: true });
  }

  discard(): void {
    if (this.answer()) this.discarded.emit();
  }

  /** Opens the question if the dialog it stands in is still waiting for an answer once it has rendered. */
  private askAfterRender(): void {
    afterNextRender(
      () => {
        this.answered = false;
        this.dialog().nativeElement.showModal();
        this.keepButton().nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  /** Answers once. Closing the dialog reports itself too. */
  private answer(): boolean {
    if (this.answered) return false;
    this.answered = true;
    this.dialog().nativeElement.close();
    return true;
  }

  /** Its keys are its own. The dialog it stands in would take Escape as a second request to close. */
  keydown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.keep();
    } else trapTab(this.dialog().nativeElement, event);
  }
}
