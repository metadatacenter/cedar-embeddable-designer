import { ChangeDetectorRef, computed, inject, signal, type Signal } from '@angular/core';

/** The results of a resource search are one Tab stop. Moving focus does not change the selection. */
export class ResultGrid<T> {
  private readonly changeDetector = inject(ChangeDetectorRef);
  readonly focused = signal<string | null>(null);
  readonly tabStop = computed(() => {
    const rows = this.rows();
    const focused = this.focused();
    return focused !== null && rows.some((row) => this.key(row) === focused)
      ? focused
      : rows.length
        ? this.key(rows[0])
        : null;
  });

  constructor(
    private readonly rows: Signal<readonly T[]>,
    private readonly key: (row: T) => string,
    private readonly select: (row: T) => void,
  ) {}

  /**
   * Up, Down, Home and End move focus between result rows and stop at the ends. Enter and Space choose
   * the focused row. Each picker decides what choosing a row means.
   */
  onKeydown(event: KeyboardEvent, row: T, index: number): void {
    const element = event.currentTarget;
    if (!(element instanceof HTMLElement) || event.target !== element) return;
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.select(row);
      return;
    }
    const last = this.rows().length - 1;
    const target =
      event.key === 'ArrowUp'
        ? index - 1
        : event.key === 'ArrowDown'
          ? index + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    // Past either end there is no row, so focus stays where it is.
    element.parentElement?.querySelectorAll<HTMLElement>(':scope > tr.result-row')[target]?.focus();
    // The Tab stop follows focus at once, so a Tab pressed before the next render leaves from here.
    this.changeDetector.detectChanges();
  }
}
