import { expect, test, type Locator, type Page } from '@playwright/test';
import { applyPreset, openDesigner, openPreview, openSettings } from './support';

/**
 * Unapplied edits in the term picker, across the `<cedar-embeddable-term-picker>` boundary.
 *
 * The picker marks itself `cetp-pending` while it holds them. The stub never does, so these tests
 * set the attribute and verify the designer's half: a dismissal from elsewhere in the dialog asks
 * before the edits go, and a clean picker closes without a question.
 */

const dialogs: Record<string, { label: string; open: (page: Page) => Promise<Locator> }> = {
  constraints: {
    label: 'Controlled-term constraints',
    open: async (page) => {
      const designer = await openDesigner(page, '?picker=stub');
      await applyPreset(page, 'semantic');
      await designer.getByRole('button', { name: /^Add field$/ }).click();
      await designer.getByRole('button', { name: 'Controlled Terms', exact: true }).click();
      const field = designer
        .locator('app-field-card')
        .filter({ has: page.locator('.field-type-label', { hasText: 'Controlled Terms' }) });
      await field.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Disease');
      await openSettings(field);
      return field.getByRole('button', { name: 'Select controlled-term constraints' });
    },
  },
  types: {
    label: 'Add types',
    open: async (page) => {
      const designer = await openDesigner(page, '?picker=stub');
      const settings = designer.locator('app-container-settings').first();
      await settings.getByRole('button', { name: 'Expand template settings' }).click();
      await settings.getByRole('tab', { name: 'Metadata', exact: true }).click();
      return settings.getByRole('button', { name: 'Add types', exact: true });
    },
  },
  property: {
    label: 'Choose property IRI',
    open: async (page) => {
      const designer = await openDesigner(page, '?picker=stub');
      const metadata = await openSettings(designer.locator('app-field-card').first(), 'Configuration');
      return metadata.getByRole('button', { name: 'Replace property IRI', exact: true });
    },
  },
};

for (const [name, { label, open }] of Object.entries(dialogs)) {
  test(`The ${name} dialog keeps a tall picker inside a short window`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 600 });
    await (await open(page)).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    const picker = dialog.locator('cedar-embeddable-term-picker');
    await picker.evaluate((element) => {
      element.style.display = 'block';
      element.style.overflow = 'hidden';
      const tall = document.createElement('div');
      tall.style.height = '2000px';
      element.append(tall);
    });
    // The picker's own buttons stand at its foot, so the dialog must show the foot without scrolling.
    const foot = async () => {
      const [outer, inner] = [(await dialog.boundingBox())!, (await picker.boundingBox())!];
      return inner.y + inner.height - (outer.y + outer.height);
    };
    await expect.poll(foot).toBeLessThanOrEqual(0);
    expect(await dialog.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  });

  test(`The ${name} dialog's title keeps its size when the preview narrows the page`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const opener = await open(page);
    const title = page.getByRole('dialog', { name: label, exact: true }).getByRole('heading', { level: 2 }).first();
    await opener.click();
    await expect(title).toHaveCSS('font-size', '26px');
    await page.keyboard.press('Escape');
    await openPreview(page);
    await opener.click();
    await expect(title).toHaveCSS('font-size', '26px');
  });

  test(`The ${name} picker can reopen in the same task with a fresh draft`, async ({ page }) => {
    const trigger = await open(page);
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    await trigger.click();
    await expect(dialog).toBeFocused();
    const picker = dialog.locator('cedar-embeddable-term-picker');
    await picker.evaluate((element) => element.setAttribute('data-previous-draft', ''));
    // A fast Enter can arrive before the framework renders the close.
    await dialog.evaluate(
      (element, button) => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        (button as HTMLElement).click();
      },
      await trigger.elementHandle(),
    );
    await expect(dialog).toBeFocused();
    await expect(picker).toHaveCount(1);
    await expect(dialog.locator('[data-previous-draft]')).toHaveCount(0);
  });

  test(`the ${name} dialog asks before pending edits go, and closes a clean picker`, async ({ page, browserName }) => {
    const trigger = await open(page);
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    const picker = dialog.locator('cedar-embeddable-term-picker');
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    const setPending = (pending: boolean) =>
      picker.evaluate((element, on) => element.toggleAttribute('cetp-pending', on), pending);

    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeFocused();
    await setPending(true);
    const question = page.getByRole('alertdialog', { name: 'Discard your changes?', exact: true });
    const keep = question.getByRole('button', { name: 'Keep editing', exact: true });
    await close.focus();
    await page.keyboard.press('Escape');
    await expect(question).toBeVisible();
    await expect(keep).toBeFocused();
    // Tab stays with the two answers.
    for (const _ of [1, 2, 3]) {
      await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      expect(await question.evaluate((element) => element.matches(':focus-within'))).toBe(true);
    }
    // A second Escape answers the question. It does not close the dialog under it.
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(close).toBeFocused();

    await setPending(false);
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(dialog).toBeFocused();
    await setPending(true);
    await close.click();
    await keep.click();
    await expect(dialog).toBeVisible();
    await close.click();
    await question.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

for (const name of ['types', 'property'])
  test(`a native dismissal of the ${name} dialog asks before pending edits go`, async ({ page }) => {
    const { label, open } = dialogs[name];
    const trigger = await open(page);
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    await expect(dialog).toBeFocused();
    const picker = dialog.locator('cedar-embeddable-term-picker');
    await picker.evaluate((element) => element.toggleAttribute('cetp-pending', true));

    const cancel = () =>
      dialog.evaluate((element) => !element.dispatchEvent(new Event('cancel', { cancelable: true })));
    const keep = page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing', exact: true });
    expect(await cancel()).toBe(true);
    await expect(dialog).toBeVisible();
    await keep.click();

    // A browser that refuses a second prevention closes the dialog itself. Its close event follows
    // in a later task, and the same picker must come back in a modal dialog.
    await picker.evaluate((element) => element.setAttribute('data-same-picker', ''));
    await dialog.evaluate((element) => (element as HTMLDialogElement).close());
    await expect.poll(() => dialog.evaluate((element) => element.matches(':modal'))).toBe(true);
    await expect(picker).toHaveAttribute('data-same-picker', '');
    await keep.click();

    await picker.evaluate((element) => element.toggleAttribute('cetp-pending', false));
    expect(await cancel()).toBe(true);
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
