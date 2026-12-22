import { expect, Locator, Page, test } from '@playwright/test';
import { expectAccessible } from './accessibility-gate';
import { openDesigner, openSettings, templateName } from './support';

/**
 * The Categories tab against a host that keeps one artifact's categories. The tab belongs to the
 * document, so a template, an element and a standalone field have it, and a field or element inside
 * one does not.
 */
interface Options {
  /** Categories the artifact starts with, by name. */
  readonly has?: string[];
  readonly editable?: boolean;
  readonly saved?: boolean;
}

const NAMES = ['Cardiology', 'Cardiology / Imaging', 'Oncology', 'Oncology / Trials', 'A closed collection'];

async function supply(page: Page, selector: string, { has = [], editable = true, saved = true }: Options = {}) {
  await page.evaluate(
    ({ selector, names, has, editable, saved }) => {
      const state = { has: new Set(has), calls: [] as string[][], failNext: '', saved };
      (window as any).__categories = state;
      const closed = (name: string) => name === 'A closed collection';
      const answer = () => ({
        attached: names
          .filter((name) => state.has.has(name))
          .map((name) => ({ id: name, label: name, removable: editable && !closed(name) })),
        available: editable
          ? names.filter((name) => !state.has.has(name) && !closed(name)).map((name) => ({ id: name, label: name }))
          : [],
        editable,
      });
      const change = (what: 'add' | 'delete') => async (_artifact: string, category: string) => {
        state.calls.push([what, category]);
        if (state.failNext) {
          const message = state.failNext;
          state.failNext = '';
          throw new Error(message);
        }
        state.has[what](category);
        return answer();
      };
      const source = {
        load: async () => (state.saved ? answer() : null),
        add: change('add'),
        remove: change('delete'),
      };
      (document.querySelector(selector) as any).categorySource = source;
    },
    { selector, names: NAMES, has, editable, saved },
  );
}

const calls = (page: Page): Promise<string[][]> => page.evaluate(() => (window as any).__categories.calls);

/** Give the open template an identifier, as a stored one has. */
async function store(page: Page, selector = 'cedar-embeddable-designer') {
  await page.evaluate((selector) => {
    const host = document.querySelector(selector) as any;
    host.artifact = {
      ...structuredClone(host.currentTemplate),
      '@id': 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111',
    };
  }, selector);
}

/** Whether the pointer reaches the middle of an option without scrolling, so a card that clips the list fails. */
const reached = (option: Locator) =>
  option.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const root = element.getRootNode() as ShadowRoot;
    return root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
  });

async function openTemplateTab(designer: Locator, name = 'Categories'): Promise<Locator> {
  const settings = designer.locator('app-container-settings').first();
  await settings.locator('.settings-toggle').click();
  await settings.getByRole('tab', { name, exact: true }).click();
  return settings.getByRole('tabpanel', { name, exact: true });
}

test('adds a category from the keyboard and removes it, without editing the template', async ({ page }) => {
  const designer = await openDesigner(page);
  // With no field below it, the open list covers no text, whose contrast the scan could not then settle.
  await page.evaluate(() => {
    const host = document.querySelector('cedar-embeddable-designer') as any;
    host.newArtifact('template');
  });
  await templateName(page).fill('Study');
  await supply(page, 'cedar-embeddable-designer', { has: ['A closed collection', 'Cardiology'] });
  await store(page);
  const panel = await openTemplateTab(designer);
  const items = panel.getByRole('listitem');
  await expect(items).toHaveText(['Cardiology', 'A closed collection']);
  // The category this person may not use has no Remove button.
  await expect(panel.getByRole('button')).toHaveCount(1);
  await expectAccessible(page, 'Categories tab, two categories');

  const before = await page.evaluate(() => {
    const host = document.querySelector('cedar-embeddable-designer') as any;
    return { dirty: host.isDirty, artifact: JSON.stringify(host.currentTemplate) };
  });
  const search = panel.getByRole('combobox', { name: 'Add a category', exact: true });
  await search.fill('trial');
  const options = panel.getByRole('option');
  await expect(options).toHaveText(['Oncology / Trials']);
  await expect(options.first(), 'a result reads as text, not as an action').toHaveCSS('font-weight', '400');
  await search.fill('onc');
  await expect(options).toHaveText(['Oncology', 'Oncology / Trials']);
  await expectAccessible(page, 'Categories tab, search results');
  await search.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await search.press('Enter');
  await expect(items).toHaveText(['Cardiology', 'Oncology / Trials', 'A closed collection']);
  await expect(designer.locator('.live-region')).toHaveText('Category “Oncology / Trials” added.');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();

  const remove = panel.getByRole('button', { name: 'Remove category Oncology / Trials', exact: true });
  await remove.focus();
  await remove.press('Enter');
  await expect(items).toHaveText(['Cardiology', 'A closed collection']);
  // The button is gone, so focus moves to the search, not to the next category's button.
  await expect(search).toBeFocused();
  expect(await calls(page)).toEqual([
    ['add', 'Oncology / Trials'],
    ['delete', 'Oncology / Trials'],
  ]);
  const after = await page.evaluate(() => {
    const host = document.querySelector('cedar-embeddable-designer') as any;
    return { dirty: host.isDirty, artifact: JSON.stringify(host.currentTemplate) };
  });
  expect(after).toEqual(before);
});

test('the open results are drawn whole over the field below the settings', async ({ page }) => {
  const designer = await openDesigner(page);
  await supply(page, 'cedar-embeddable-designer');
  await store(page);
  const panel = await openTemplateTab(designer);
  await panel.getByRole('combobox').fill('o');
  const last = panel.getByRole('option').last();
  await expect(last).toBeVisible();
  const list = (await panel.getByRole('listbox').boundingBox())!;
  expect(list.y + list.height).toBeGreaterThan((await designer.locator('app-field-card').first().boundingBox())!.y);
  expect(await reached(last)).toBe(true);
});

test('a refused change shows its reason and Retry reads the categories again', async ({ page }) => {
  const designer = await openDesigner(page);
  await supply(page, 'cedar-embeddable-designer', { has: ['Cardiology'] });
  await store(page);
  const panel = await openTemplateTab(designer);
  await page.evaluate(() => ((window as any).__categories.failNext = 'You may no longer use this category.'));
  await panel.getByRole('combobox').fill('oncology');
  await panel.getByRole('option').first().click();
  await expect(panel.getByRole('alert')).toHaveText('You may no longer use this category.');
  await expect(panel.getByRole('combobox')).toBeDisabled();
  await expectAccessible(page, 'Categories tab, refused change');
  await panel.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toBeEnabled();
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology']);
});

test('a reader sees the categories without controls, and an unsaved template asks for a save', async ({ page }) => {
  const designer = await openDesigner(page);
  await supply(page, 'cedar-embeddable-designer', { has: ['Cardiology'], editable: false });
  await store(page);
  const panel = await openTemplateTab(designer);
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology']);
  await expect(panel.locator('button, input')).toHaveCount(0);
  await supply(page, 'cedar-embeddable-designer', { saved: false });
  await expect(panel).toHaveText('Save before adding categories.');
  await expectAccessible(page, 'Categories tab, unsaved');
});

test('only the document has the tab, and only where the host supplies categories', async ({ page }) => {
  const designer = await openDesigner(page);
  const settings = designer.locator('app-container-settings').first();
  await settings.locator('.settings-toggle').click();
  await expect(settings.getByRole('tab').last()).toHaveText('Version');
  await expect(settings.getByRole('tab', { name: 'Categories' })).toHaveCount(0);
  await supply(page, 'cedar-embeddable-designer');
  await expect(settings.getByRole('tab').last()).toHaveText('Categories');
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Version');
  await expect(card.getByRole('tab', { name: 'Categories' })).toHaveCount(0);
});

test('a standalone field has the tab, which fits a 375px host', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/field-host.html');
  await expect
    .poll(() => page.evaluate(() => typeof (document.getElementById('field') as any)?.newArtifact), { timeout: 30_000 })
    .toBe('function');
  await page.evaluate(() => (document.getElementById('field') as any).newArtifact('text'));
  await page.locator('#field').getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Study text');
  await supply(page, '#field', { has: ['Cardiology / Imaging'] });
  const field = page.locator('#field');
  const settings = field.locator('app-field-settings');
  if ((await settings.locator('.settings-toggle').getAttribute('aria-expanded')) === 'false')
    await settings.locator('.settings-toggle').click();
  await settings.getByRole('tab', { name: 'Categories', exact: true }).click();
  const panel = settings.getByRole('tabpanel', { name: 'Categories', exact: true });
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology / Imaging']);
  await panel.getByRole('combobox').fill('o');
  await expect(panel.getByRole('option').first()).toBeVisible();
  await expectAccessible(page, 'standalone field, Categories tab at 375px');
  const overflow = await field.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
