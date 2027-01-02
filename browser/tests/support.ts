import elementFixture from '../../src/app/core/model/fixtures/corpus/template-028.json' with { type: 'json' };
import { Locator, Page, expect } from '@playwright/test';

/**
 * Reaching into the designer, and waiting for it honestly.
 *
 * Every helper here works through the shadow root, because that is where the
 * designer lives once it is embedded — a test that could find its controls in the
 * light DOM would be testing something the encapsulation is supposed to prevent.
 *
 * Playwright pierces open shadow roots for CSS selectors, so the locators below
 * read as if the boundary were not there. Where a test needs the boundary itself
 * — what leaked, what did not — it asks the page directly.
 */

export const DESIGNER = 'cedar-embeddable-designer';
export const FAST_POLL = { intervals: [15, 25, 50, 100] };

/** Load a host page and wait until the element has registered and been configured. */
export async function openDesigner(page: Page, query = ''): Promise<Locator> {
  // Existing workflow fixtures deliberately exercise Basic; the component defaults to Modular.
  const params = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  if (!params.has('preset')) params.set('preset', 'basic');
  await page.goto(`/host.html?${params.toString()}`);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ready?: boolean }).__ready === true), {
      timeout: 30_000,
      ...FAST_POLL,
    })
    .toBeTruthy();
  const designer = page.locator(DESIGNER);
  // The first field card is the earliest sign the designer inside has rendered.
  await expect(designer.locator('[id^=field-card-]').first()).toBeVisible();
  return designer;
}

/** Load a sibling custom-element bundle over the local static server instead of inline IPC injection. */
export async function addSiblingBundle(page: Page, kind: 'cef' | 'picker'): Promise<void> {
  await page.addScriptTag({ url: `/__sibling/${kind}.js` });
}

/** Press a card's Delete field and answer the question it asks. */
export async function deleteField(card: Locator): Promise<void> {
  await card.getByRole('button', { name: 'Delete field', exact: true }).first().click();
  await confirmDeletion(card);
}

/** Answer Delete in the open question, by the button's own handler so an animation cannot move it. */
export async function confirmDeletion(scope: Locator): Promise<void> {
  const question = scope.locator('dialog.delete-dialog[open]');
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(question).toHaveCount(0);
}

/**
 * The control that really has focus, by role and accessible name: `button "Delete field"`.
 *
 * `document.activeElement` stops at the designer's shadow host, so each shadow root is asked in
 * turn. The name comes from Playwright's accessibility snapshot, which computes it as a screen
 * reader does. States and values are dropped, so a sequence does not change with what a field
 * holds. Focus on the page itself, outside every control, reads `(page)`.
 */
export async function focusedControl(page: Page): Promise<string> {
  // A fresh mark each time, kept on the window, so a mark left by an earlier call is never read.
  const mark = await page.evaluate(() => {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    if (!element || element === document.body || element.hasAttribute('data-test-tab-boundary')) return null;
    if (
      element instanceof HTMLElement &&
      element.tabIndex < 0 &&
      /auto|scroll/.test(getComputedStyle(element).overflowY) &&
      element.scrollHeight > element.clientHeight
    )
      return 'scroll-area';
    const holder = window as unknown as { __focusMark?: number; __focusMarked?: Element };
    holder.__focusMark = (holder.__focusMark ?? 0) + 1;
    holder.__focusMarked = element;
    element.setAttribute('data-test-focused', String(holder.__focusMark));
    return holder.__focusMark;
  });
  if (mark === null) return '(page)';
  if (mark === 'scroll-area') return '(scroll area)';
  // The focused control can leave the page before it is read: a menu item that opens a dialog is
  // removed on the next render. A snapshot would wait for it for ever, so a short one stands in, and
  // a control that went reads `(gone)` for a poll to ask about again.
  let snapshot: string;
  try {
    snapshot = await page.locator(`[data-test-focused="${mark}"]`).ariaSnapshot({ timeout: 1000 });
  } catch {
    return '(gone)';
  }
  await page.evaluate(() =>
    (window as unknown as { __focusMarked?: Element }).__focusMarked?.removeAttribute('data-test-focused'),
  );
  const line = snapshot.split('\n')[0].replace(/^- /, '');
  const [, role, name] = line.match(/^(\w+)(?: "((?:[^"\\]|\\.)*)")?/) ?? [];
  if (!role) return line;
  return name === undefined ? role : `${role} "${name}"`;
}

/** Press Tab `count` times and name each control focus lands on. */
export async function tabSequence(page: Page, count: number, key = 'Tab'): Promise<string[]> {
  const stops: string[] = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press(tabKey(page, key));
    stops.push(await focusedControl(page));
  }
  return stops;
}

/** The CEDAR template the element currently holds, read as a host would read it. */
export async function currentTemplate(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(
    (tag) => (document.querySelector(tag) as unknown as { currentTemplate: Record<string, unknown> }).currentTemplate,
    DESIGNER,
  );
}

/**
 * Focus a control and expect the shared focus ring on it: a solid outline in the focus colour,
 * resolved where the control sits, not the browser's own ring. A control drawn inside a box with
 * an icon of its own leaves the ring to that box, which `drawnBy` selects among its ancestors.
 */
export async function expectSharedFocusRing(control: Locator, drawnBy?: string): Promise<void> {
  await control.focus();
  const ring = await control.evaluate((element, selector) => {
    const outlined = selector ? element.closest(selector) : element;
    if (!outlined) throw new Error(`no ${selector} holds the focused control`);
    const probe = document.createElement('span');
    probe.style.color = 'var(--cedar-control-focus, var(--cedar-color-primary))';
    outlined.after(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(outlined);
    return { style: style.outlineStyle, color: style.outlineColor, expected };
  }, drawnBy);
  expect(ring.style).toBe('solid');
  expect(ring.color).toBe(ring.expected);
}

/** Every `templateChange` the host has been sent, in order. */
export async function publishedTemplates(page: Page): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(() => (window as unknown as { __events: Array<Record<string, unknown>> }).__events);
}

/** The keys of the template's children, in the order the template declares them. */
export function fieldOrder(template: Record<string, unknown>): string[] {
  return (template['_ui'] as { order: string[] }).order;
}

/** One child of the template, unwrapping the array a multi-valued field is written as. */
export function child(template: Record<string, unknown>, key: string): Record<string, unknown> {
  const properties = template['properties'] as Record<string, Record<string, unknown>>;
  const property = properties[key];
  return (property['items'] as Record<string, unknown>) ?? property;
}

/**
 * Wait until the host has been sent a template that satisfies `predicate`.
 *
 * `templateChange` is published from a root effect, so it lands a tick after the
 * edit rather than within the click. Waiting on the event the host actually
 * receives is what makes these tests about the contract rather than about timing.
 */
export async function waitForPublished(
  page: Page,
  predicate: (template: Record<string, unknown>) => boolean,
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate((source) => {
          const test = new Function(`return (${source})`)() as (t: Record<string, unknown>) => boolean;
          const events = (window as unknown as { __events: Array<Record<string, unknown>> }).__events;
          return events.some(test);
        }, predicate.toString()),
      { timeout: 30_000, ...FAST_POLL },
    )
    .toBeTruthy();
}

/** The template's name box, which Angular fills as a property rather than an attribute. */
export function templateName(page: Page): Locator {
  return page.locator(DESIGNER).getByPlaceholder('Template name');
}

/** A field's name box, by position. */
export function fieldName(page: Page, index = 0): Locator {
  return page.locator(DESIGNER).getByPlaceholder('Enter field name').nth(index);
}

/** Open the preview panel, which renders the template with CEE. */
export async function openPreview(page: Page): Promise<Locator> {
  const designer = page.locator(DESIGNER);
  await designer
    .getByRole('button', { name: /Preview/ })
    .first()
    .click();
  return designer.locator('app-cee-preview');
}

/**
 * Click a control the designer's own sticky header or an adjacent card overlaps.
 *
 * Adding a field scrolls its card into view with `behavior: 'smooth'`, and
 * Playwright re-scrolls before every click attempt, so the two disagree about
 * where the control is until the animation ends — the actionability check reports
 * the header or a neighbouring card as the topmost element and retries until the
 * test times out. A person scrolls once and clicks.
 *
 * `dispatchEvent` rather than a synthesised mouse press, because what is under
 * test here is what the handler does, not whether the page's own scrolling
 * behaviour and the runner's agree. Where a test is about hit-testing — the
 * click-outside handlers — it uses a real click on something that is plainly
 * visible.
 */
export async function clickCentred(target: Locator): Promise<void> {
  await target.waitFor({ state: 'visible' });
  await target.dispatchEvent('click');
}

/**
 * Record whether the designer's list is scrolling, for `paletteAtRest`.
 *
 * Call it before opening the palette. A scroll that starts before the record does is not seen.
 */
export async function recordListScrolling(designer: Locator): Promise<void> {
  await designer.locator('.designer-scroll').evaluate((scroller) => {
    const record = { scrolling: false };
    (scroller as HTMLElement & { scrollRecord?: typeof record }).scrollRecord = record;
    scroller.addEventListener('scroll', () => (record.scrolling = true));
    scroller.addEventListener('scrollend', () => (record.scrolling = false));
  });
}

/**
 * Wait until the open palette has stopped moving.
 *
 * The palette fades in with a short upward slide, and its first render scrolls the list smoothly
 * to bring it into view. A pointer press while either moves the palette can land on Close and
 * release over a field type, so the browser sends the click to the palette rather than the
 * button. Playwright's stability check compares two animation frames, and one stalled scroll
 * frame satisfies it. The list's own `scrollend` marks the end of the scroll instead.
 *
 * Wait before moving focus into the palette. In Chromium a focus move interrupts the smooth scroll
 * without a `scrollend`, and in WebKit it cancels the scroll.
 */
export async function paletteAtRest(designer: Locator): Promise<void> {
  const palette = designer.locator('app-field-type-picker .picker-container');
  await expect
    .poll(
      () =>
        palette.evaluate((element) => {
          const scroller = element.closest('.designer-scroll') as
            (HTMLElement & { scrollRecord?: { scrolling: boolean } }) | null;
          if (!scroller?.scrollRecord) throw new Error('recordListScrolling was not called before the palette opened');
          const sliding = element.getAnimations().some((animation) => animation.playState !== 'finished');
          return !sliding && !scroller.scrollRecord.scrolling;
        }),
      FAST_POLL,
    )
    .toBe(true);
}

/** Apply a preset through the public host preferences property (modal UI is covered directly by preferences.spec.ts). */
export async function applyPreset(page: Page, preset: 'basic' | 'semantic' | 'modular'): Promise<void> {
  await page.evaluate(
    ([tag, name]) => {
      const designer = document.querySelector(tag) as unknown as {
        preferences: {
          fieldSelectionStyle: string;
          presets: Record<string, Record<string, unknown>>;
        };
      };
      const current = designer.preferences;
      const definition = current.presets[name];
      designer.preferences = {
        ...definition,
        fieldSelectionStyle: current.fieldSelectionStyle,
        presets: current.presets,
      };
    },
    [DESIGNER, preset] as const,
  );
}

/** Reveal one field's settings without changing the document. */
export async function openSettings(card: Locator, tab = 'Constraint'): Promise<Locator> {
  // Public artifact inputs update the model before Angular paints the replacement card.
  // Click only after that render, otherwise the click targets the outgoing field.
  await card.evaluate(
    async () =>
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  const settings = card.locator('app-field-settings');
  const toggle = settings.locator('.settings-toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await clickCentred(toggle);
  // The tabs are drawn on the pass after the toggle is pressed. Counted sooner, a Content tab is
  // not there yet, and the wait below is then for a Constraints tab the field does not have.
  await expect(settings.getByRole('tab').first()).toBeVisible();
  if (
    tab === 'Constraint' &&
    (await settings.getByRole('tab', { name: 'Content', exact: true, includeHidden: true }).count())
  )
    tab = 'Content';
  await clickCentred(settings.getByRole('tab', { name: tab, exact: true }));
  const panel = settings.getByRole('tabpanel', { name: tab, exact: true });
  // The panel is drawn on the pass after the tab is pressed. A caller that measures its controls
  // at once would otherwise read boxes that are not laid out.
  await expect(panel).toBeVisible();
  return panel;
}

/** Build a nested test fixture through the public artifact input. */
export async function nestFixtureFields(page: Page, path: string[], count = 1): Promise<void> {
  await page.evaluate(
    ({ path, count }) => {
      const designer = document.querySelector('cedar-embeddable-designer') as HTMLElement & {
        currentTemplate: any;
        artifact: object;
      };
      const artifact = structuredClone(designer.currentTemplate);
      let target = artifact;
      for (const key of path) {
        const property = target.properties[key];
        target = property.items ?? property;
      }
      for (const key of artifact._ui.order.slice(0, count)) {
        target.properties[key] = artifact.properties[key];
        delete artifact.properties[key];
        artifact._ui.order = artifact._ui.order.filter((name: string) => name !== key);
        target._ui.order.push(key);
        for (const map of ['propertyLabels', 'propertyDescriptions']) {
          if (artifact._ui[map]?.[key] !== undefined) {
            (target._ui[map] ??= {})[key] = artifact._ui[map][key];
            delete artifact._ui[map][key];
          }
        }
        if (artifact['@context'][key] !== undefined) {
          target['@context'][key] = artifact['@context'][key];
          delete artifact['@context'][key];
        }
        // A child property binding lives in the schema for the instance context.
        const rootContext = artifact.properties['@context'];
        const targetContext = target.properties['@context'];
        if (rootContext.properties[key] !== undefined) {
          targetContext.properties[key] = rootContext.properties[key];
          delete rootContext.properties[key];
        }
        if (rootContext.required?.includes(key)) {
          rootContext.required = rootContext.required.filter((name: string) => name !== key);
          (targetContext.required ??= []).push(key);
        }
        if (artifact.required?.includes(key)) {
          artifact.required = artifact.required.filter((name: string) => name !== key);
          (target.required ??= []).push(key);
        }
      }
      designer.artifact = artifact;
    },
    { path, count },
  );
}

/**
 * Supply an empty reusable element through the host contract for editing fixtures.
 * `inspect` runs while the picker is open with the element selected, before it closes.
 */
export async function addElementFixture(
  page: Page,
  scope = page.locator(DESIGNER),
  inspect?: () => Promise<void>,
): Promise<void> {
  await page.evaluate((source) => {
    const element = structuredClone(source) as any;
    for (const key of element._ui.order) delete element.properties[key];
    element._ui = { order: [], propertyLabels: {}, propertyDescriptions: {} };
    element.required = ['@context', '@id'];
    element.properties['@context'] = { type: 'object', properties: {}, additionalProperties: false };
    element['schema:name'] = 'Element';
    element['schema:description'] = '';
    element['@id'] = `https://repo.metadatacenter.org/template-elements/${crypto.randomUUID()}`;
    element['bibo:status'] = 'bibo:draft';
    element['pav:version'] = '0.0.1';
    delete element['pav:derivedFrom'];
    const host = document.querySelector('cedar-embeddable-designer') as any;
    host.childSource = {
      async search() {
        return { results: [{ id: element['@id'], name: 'Element', type: 'element' }] };
      },
      async load() {
        return element;
      },
    };
  }, elementFixture.properties['Read & Understood Catalog']);
  await scope.getByRole('button', { name: 'Import fields and elements', exact: true }).first().click();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('row', { name: 'Select Element', exact: true }).click();
  await inspect?.();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The imported card takes focus on the next render; waiting keeps that from landing after the test's next step.
  await expect.poll(() => focusedControl(page), FAST_POLL).toBe('group "Element"');
}

/** Safari on macOS uses Option-Tab to include every control with its default keyboard settings. */
export function tabKey(page: Page, key = 'Tab'): string {
  return process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit'
    ? `Alt+${key}`
    : key;
}

/** Field names exclude the requiredness glyph even when the glyph shares their wrapping box. */
export const outlineNames = (names: Locator): Promise<string[]> =>
  names.evaluateAll((nodes) =>
    nodes.map((node) => {
      const copy = node.cloneNode(true) as Element;
      copy.querySelectorAll('.required-mark').forEach((mark) => mark.remove());
      return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
    }),
  );

export async function expectOutlineNames(names: Locator, expected: string | string[]): Promise<void> {
  await expect.poll(() => outlineNames(names), FAST_POLL).toEqual(Array.isArray(expected) ? expected : [expected]);
}
