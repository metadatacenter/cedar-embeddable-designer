/** Saving and publishing a child as reusable, and detaching one: what is asked, said and left in focus. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { applyPreset, clickCentred, currentTemplate, focusedControl, openDesigner, openSettings } from './support';
import { expectAccessible } from './accessibility-gate';

/** A named template and a host that stores a child, giving each stored one an identifier of its own. */
async function withStore(page: Page): Promise<{ designer: Locator; version: Locator; card: Locator }> {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await designer.getByLabel('Template name', { exact: true }).fill('Tide Log');
  await page.evaluate(() => {
    const host = document.querySelector('cedar-embeddable-designer') as any;
    const calls: { publish: boolean; name: string }[] = [];
    (window as any).__stored = calls;
    host.childSource = {
      search: async () => ({ results: [] }),
      load: async () => {
        throw new Error('Nothing is stored');
      },
      save: async (artifact: any, { publish }: { publish: boolean }) => {
        calls.push({ publish, name: artifact['schema:name'] });
        return {
          ...structuredClone(artifact),
          '@id': `https://repo.metadatacenter.org/template-fields/stored-${calls.length}`,
          'bibo:status': publish ? 'bibo:published' : 'bibo:draft',
          'pav:version': '0.0.1',
        };
      },
    };
  });
  const card = designer.locator('app-field-card').first();
  return { designer, card, version: await openSettings(card, 'Version') };
}
// Safari leaves the focus where it was when a button is clicked, so the keyboard presses what must keep it.
const pressKey = async (page: Page, button: Locator) => {
  await button.focus();
  await page.keyboard.press('Enter');
};
const stored = (page: Page) => page.evaluate(() => (window as any).__stored as { publish: boolean; name: string }[]);
const said = (designer: Locator) => designer.locator('app-live-region').getByRole('status');

test('publishing asks first, says what it does, and leaves the author on the Version tab', async ({ page }) => {
  const { designer, card, version } = await withStore(page);
  const before = await currentTemplate(page);
  const publish = version.getByRole('button', { name: 'Publish as reusable', exact: true });
  const question = version.getByRole('dialog', { name: 'Publish as reusable?' });
  await pressKey(page, publish);
  await expect(question).toContainText(
    'Title will be published as version 0.0.1. A published version cannot be changed. This template will link to it.',
  );
  await expect(question.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(publish).toBeFocused();
  expect(await stored(page)).toEqual([]);
  expect(await currentTemplate(page)).toEqual(before);

  await pressKey(page, publish);
  await pressKey(page, question.getByRole('button', { name: 'Publish', exact: true }));
  await expect.poll(() => stored(page)).toEqual([{ publish: true, name: 'Title' }]);
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title['bibo:status'])
    .toBe('bibo:published');
  await expect(said(designer)).toContainText('Title published as version 0.0.1.');
  // The button that was pressed is gone, so the one that took its place has the focus.
  await expect.poll(() => focusedControl(page)).toBe('button "Detach to edit"');
  await expect(card.getByRole('tab', { name: 'Version', exact: true })).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Enter');
  await expect(said(designer)).toContainText('Title is detached and can be edited.');
  await expect.poll(() => focusedControl(page)).toBe('button "Save as reusable draft"');
  await expect(version.getByText('Whether it is compatible could not be checked.')).toHaveCount(0);
});

test('a draft is saved once, and again only after a change', async ({ page }) => {
  const { designer, card, version } = await withStore(page);
  const save = version.getByRole('button', { name: 'Save as reusable draft', exact: true });
  await pressKey(page, save);
  await expect(version.getByText('Saved as a reusable draft.', { exact: true })).toBeVisible();
  await expect(said(designer)).toContainText('Title saved as a reusable draft.');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await stored(page)).toHaveLength(1);

  const presentation = await openSettings(card, 'Presentation');
  await presentation.getByLabel('Field name', { exact: true }).fill('Heading');
  await clickCentred(card.getByRole('tab', { name: 'Version', exact: true }));
  await expect(version.getByText(/^It has changed since it was saved as a reusable draft\./)).toBeVisible();
  await pressKey(page, save);
  await expect.poll(async () => (await stored(page)).map((call) => call.name)).toEqual(['Title', 'Heading']);
});

test('Define Presets passes every accessibility rule', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: 'User Menu' }).click();
  await designer.getByRole('button', { name: 'Define Presets' }).click();
  await expect(designer.getByRole('dialog', { name: 'Define Presets' })).toBeVisible();
  await expect(designer.locator('dialog th').filter({ hasText: /^\s*$/ })).toHaveCount(0);
  await expectAccessible(page);
});
