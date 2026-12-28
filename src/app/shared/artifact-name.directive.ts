import { DestroyRef, Directive, ElementRef, afterRenderEffect, inject, input } from '@angular/core';
import { TemplateService } from '../core/services/template.service';
import { AfterPress } from './after-press';

/** Validation-summary targets share focus handling; only name controls own deferred name validation. */
@Directive({
  selector: 'input[appArtifactName], textarea[appArtifactName]',
  host: { '(focus)': 'onFocus()', '(blur)': 'onBlur($event)' },
})
export class ArtifactNameDirective {
  readonly appArtifactName = input.required<number>();
  readonly artifactSetting = input('name');
  private readonly service = inject(TemplateService);
  private readonly element = inject<ElementRef<HTMLInputElement>>(ElementRef);
  private readonly press = new AfterPress(this.element.nativeElement.ownerDocument);
  onFocus(): void {
    if (this.artifactSetting() === 'name') this.press.entered();
  }
  onBlur(event: Event): void {
    if (this.artifactSetting() !== 'name') return;
    const id = this.appArtifactName();
    this.press.left(event, () => this.service.touchName(id));
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => this.press.destroy());
    let focused: unknown;
    afterRenderEffect(() => {
      if (this.artifactSetting() === 'name' && this.service.nameFocusRequest() === this.appArtifactName()) {
        this.focusWithoutScrolling();
        this.service.nameFocusRequest.set(null);
      }
      const issue = this.service.validationTarget();
      if (
        issue &&
        issue !== focused &&
        issue.setting === this.artifactSetting() &&
        issue.nodeId === this.appArtifactName()
      ) {
        focused = issue;
        if (this.service.access.readOnly()) {
          const card = this.element.nativeElement.closest<HTMLElement>('app-field-card, .template-header-card');
          card?.setAttribute('tabindex', '-1');
          card?.focus();
          if (this.service.fieldDocumentMode()) card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } else {
          this.focusWithoutScrolling();
          if (this.service.fieldDocumentMode())
            this.element.nativeElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    });
  }

  /**
   * Focus that leaves the scroll position to the designer.
   *
   * WebKit ignores `preventScroll` for a text input focused before it is laid out: once the input
   * gets its box, WebKit scrolls it into view. A newly added card's name is focused in the render
   * that creates it, and that late jump stops the smooth scroll that centres the card, leaving it at
   * the bottom edge with only its name showing. Reading the input's box first lays it out, so the
   * focus finds it laid out and moves nothing.
   */
  private focusWithoutScrolling(): void {
    const element = this.element.nativeElement;
    element.getBoundingClientRect();
    element.focus({ preventScroll: true });
  }
}
