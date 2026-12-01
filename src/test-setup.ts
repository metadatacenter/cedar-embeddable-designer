import '../scripts/test-support/regex-worker';
/**
 * Quieten jsdom's CSS parser, which cannot read the stylesheet the element ships.
 *
 * The designer's styles are Tailwind 4: `@layer`, `oklch()` colours, and custom
 * properties declared with `@property`. jsdom's CSS parser predates all three and
 * reports "Could not parse CSS stylesheet" once per component that loads them —
 * eleven lines of noise per run, in the same stream a real failure appears in.
 *
 * Filtered by message rather than switched off wholesale: anything jsdom says for
 * another reason still reaches the console, so this hides a known limitation
 * rather than the next unknown problem.
 */
const original = console.error;

console.error = (...args: unknown[]): void => {
  const first = args[0];
  const message = first instanceof Error ? first.message : String(first);
  if (message.startsWith('Could not parse CSS stylesheet')) {
    return;
  }
  original(...args);
};

// jsdom does not perform layout. Keep a shared inert observer for element-contract tests;
// responsive suites override it with callbacks and restore this fallback afterwards.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// Match the existing child-picker test stub. Real modal focus/top-layer behavior is
// exercised by the browser suites; jsdom only needs the open state here.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement): void {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement): void {
  this.removeAttribute('open');
};
