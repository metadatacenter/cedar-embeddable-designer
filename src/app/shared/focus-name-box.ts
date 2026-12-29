import { afterNextRender, ElementRef, Injector } from '@angular/core';

/** Move focus to an element's name box once the document it was just given is on the page. */
export function focusNameBox(host: ElementRef<HTMLElement>, injector: Injector, box: string): void {
  afterNextRender(() => host.nativeElement.shadowRoot?.querySelector<HTMLElement>(box)?.focus(), { injector });
}
