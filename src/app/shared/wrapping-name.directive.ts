import { afterEveryRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/** Show the complete name without changing its single-line value or Enter behavior. */
@Directive({ selector: 'textarea[appWrappingName]', host: { 'aria-multiline': 'false' } })
export class WrappingNameDirective {
  constructor() {
    const element = inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;
    const nativeSizing = CSS.supports('field-sizing', 'content');
    let previous = '';
    const resize = () => {
      // Native sizing needs no measurement. Reading every title's width after a
      // render forces layout even when the browser already sizes the textarea.
      if (nativeSizing) return;
      const width = element.getBoundingClientRect().width;
      if (!width) return;
      const key = `${width}:${element.value}`;
      if (key === previous) return;
      previous = key;
      // Native content sizing handles this where supported. Older engines use the
      // textarea's row count; typography, padding and borders stay in token CSS.
      element.rows = 1;
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const line = parseFloat(style.lineHeight);
      if (line > 0) element.rows = Math.max(1, Math.ceil((element.scrollHeight - padding) / line));
    };
    const input = () => {
      // A name is one line. A break between two pasted lines becomes a space, so their words stay
      // apart, and one at either end of the text adds nothing.
      if (!/[\r\n]/.test(element.value)) return resize();
      const oneLine = (text: string) => text.replace(/^\s*[\r\n]\s*|\s*[\r\n]\s*$/g, '').replace(/\s*[\r\n]\s*/g, ' ');
      const value = oneLine(element.value);
      // The caret stays before the text that followed it.
      const following = element.value
        .slice(element.selectionStart)
        .replace(/\s*[\r\n]\s*/g, ' ')
        .replace(/\s+$/, '');
      const caret = following && value.endsWith(following) ? value.length - following.length : value.length;
      if (value !== element.value) {
        element.value = value;
        element.setSelectionRange(caret, caret);
      }
      resize();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
    };
    // Capture runs before Angular's value accessor reads the edited value.
    element.addEventListener('input', input, true);
    element.addEventListener('keydown', keydown);
    const observer = nativeSizing || typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
    observer?.observe(element);
    if (!nativeSizing) {
      afterEveryRender({
        earlyRead: () => {
          const width = element.getBoundingClientRect().width;
          if (!width) return null;
          const key = `${width}:${element.value}`;
          if (key === previous) return null;
          return key;
        },
        write: (key) => {
          if (!key) return false;
          previous = key;
          element.rows = 1;
          return true;
        },
        mixedReadWrite: (reset) => {
          if (!reset) return;
          const style = getComputedStyle(element);
          const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
          const line = parseFloat(style.lineHeight);
          if (line > 0) element.rows = Math.max(1, Math.ceil((element.scrollHeight - padding) / line));
        },
      });
    }
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      element.removeEventListener('input', input, true);
      element.removeEventListener('keydown', keydown);
    });
  }
}
