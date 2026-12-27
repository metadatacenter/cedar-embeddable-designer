/**
 * Runs what leaving a box causes once the press that left it has finished.
 *
 * Pointer focus moves on press, before the click. Rendering an error then can move the pressed
 * control out from under the pointer and lose its click. Leaving by keyboard or from code acts at once.
 */
export class AfterPress {
  private cancelPending?: () => void;
  private stopTrackingPointer?: () => void;
  private pointerPressed = false;

  constructor(private readonly document: Document) {}

  /** Follow the pointer while a box has the focus. */
  entered(): void {
    this.stopTrackingPointer?.();
    const press = () => (this.pointerPressed = true);
    const release = () => (this.pointerPressed = false);
    this.document.addEventListener('pointerdown', press, true);
    this.document.addEventListener('pointerup', release, true);
    this.document.addEventListener('pointercancel', release, true);
    this.stopTrackingPointer = () => {
      this.document.removeEventListener('pointerdown', press, true);
      this.document.removeEventListener('pointerup', release, true);
      this.document.removeEventListener('pointercancel', release, true);
      this.pointerPressed = false;
    };
  }

  left(event: Event, act: () => void): void {
    this.cancelPending?.();
    // Non-focusable header space has no relatedTarget in WebKit. Track the
    // press while the box is focused so that click receives the same protection.
    const pointerPressed = this.pointerPressed;
    this.stopTrackingPointer?.();
    const relatedTarget = event instanceof FocusEvent ? event.relatedTarget : null;
    if (!pointerPressed && (!(relatedTarget instanceof Element) || !relatedTarget.matches(':active'))) {
      act();
      return;
    }
    const removeListeners = () => {
      this.document.removeEventListener('pointerup', finish, true);
      this.document.removeEventListener('pointercancel', finish, true);
      this.document.removeEventListener('click', finish, true);
    };
    const finish = () => {
      removeListeners();
      const timer = setTimeout(() => {
        this.cancelPending = undefined;
        act();
      });
      this.cancelPending = () => clearTimeout(timer);
    };
    this.document.addEventListener('pointerup', finish, true);
    this.document.addEventListener('pointercancel', finish, true);
    // Touch can focus the control after pointerup, before its synthesized click.
    this.document.addEventListener('click', finish, true);
    this.cancelPending = removeListeners;
  }

  destroy(): void {
    this.cancelPending?.();
    this.stopTrackingPointer?.();
  }
}
