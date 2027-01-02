/** What the designer says and does while a form is being built: options, unfinished fields and names. */
import { expect, test, type Page } from '@playwright/test';
import { applyPreset, child, clickCentred, currentTemplate, openDesigner, openSettings } from './support';

const canSave = (page: Page) =>
  page.evaluate(() => (document.querySelector('cedar-embeddable-designer') as any).validationReport.canSave as boolean);

async function add(page: Page, type: string, name: string) {
  const designer = page.locator('cedar-embeddable-designer');
  const before = await designer.locator('app-field-card').count();
  await designer.getByRole('button', { name: 'Add field', exact: true }).last().click();
  await designer.getByRole('button', { name: type, exact: true }).click();
  await expect(designer.locator('app-field-card')).toHaveCount(before + 1);
  const card = designer.locator('app-field-card').last();
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill(name);
  return card;
}

const options = (page: Page, name: string) =>
  currentTemplate(page).then((template) =>
    ((child(template, name) as any)._valueConstraints.literals ?? []).map((option: any) => option.label),
  );

test.beforeEach(async ({ page }) => {
  await openDesigner(page);
  await applyPreset(page, 'modular');
  await page.locator('cedar-embeddable-designer').getByLabel('Template name', { exact: true }).fill('Tide Log');
});

test('Enter in an option makes the next one, and each box is judged once it is left', async ({ page }) => {
  const card = await add(page, 'Multiple Choice', 'Sea State');
  await openSettings(card, 'Constraint');
  const option = (number: number) => card.getByRole('textbox', { name: `Option ${number}`, exact: true });
  await option(1).fill('Calm');
  await option(1).press('Enter');
  await expect(option(2)).toBeFocused();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await page.keyboard.type('Rough');
  // Enter part-way down puts the new option there.
  await option(1).press('Enter');
  await expect(option(2)).toBeFocused();
  await expect(option(3)).toHaveValue('Rough');
  await page.keyboard.type('Slight');
  await expect.poll(() => options(page, 'Sea State')).toEqual(['Calm', 'Slight', 'Rough']);
  await clickCentred(card.getByRole('button', { name: 'Add option', exact: true }));
  await expect(option(4)).toBeFocused();
  await page.keyboard.type('Calm');
  await expect(card.getByRole('alert')).toHaveCount(0);
  await option(1).click();
  await expect(card.getByText('“Calm” is listed twice.').first()).toBeVisible();
  await expect(option(4)).toHaveAttribute('aria-invalid', 'true');
  expect(await canSave(page)).toBe(false);
  await option(4).fill('Storm');
  await expect(card.getByText('“Calm” is listed twice.')).toHaveCount(0);
  await expect.poll(() => canSave(page)).toBe(true);
});

test('a letter typed right after Enter goes into the new option', async ({ page }) => {
  const card = await add(page, 'Multiple Choice', 'Sea State');
  await openSettings(card, 'Constraint');
  const option = (number: number) => card.getByRole('textbox', { name: `Option ${number}`, exact: true });
  await option(1).fill('Calm');
  // Both keys come before the next frame is drawn, as from a quick typist or a scanner.
  const typedInto = await option(1).evaluate((box) => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
    const active = (box.getRootNode() as ShadowRoot).activeElement;
    document.execCommand('insertText', false, 'S');
    return active?.getAttribute('aria-label');
  });
  expect(typedInto).toBe('Option 2');
  await page.keyboard.type('light');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rough');
  await expect.poll(() => options(page, 'Sea State')).toEqual(['Calm', 'Slight', 'Rough']);
  // The box below the new option had text typed into it that was not drawn yet, and it is not kept there.
  await option(3).evaluate((box) => {
    const root = box.getRootNode() as ShadowRoot;
    (box as HTMLInputElement).focus();
    document.execCommand('insertText', false, 'er');
    const first = root.querySelector<HTMLInputElement>('[aria-label="Option 2"]')!;
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }),
    );
  });
  await expect(option(3)).toBeFocused();
  await expect(option(3)).toHaveValue('');
  await page.keyboard.type('Choppy');
  await expect.poll(() => options(page, 'Sea State')).toEqual(['Calm', 'Slight', 'Choppy', 'Rougher']);
});

test('a list pasted into an option becomes one option for each line', async ({ page }) => {
  const card = await add(page, 'List', 'Beach');
  await openSettings(card, 'Constraint');
  const first = card.getByRole('textbox', { name: 'Option 1', exact: true });
  await first.focus();
  await first.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'North\r\nSouth\n\n  East  \n');
    const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true });
    // Firefox drops the text from a paste event built with it.
    Object.defineProperty(paste, 'clipboardData', { value: clipboardData });
    element.dispatchEvent(paste);
  });
  await expect.poll(() => options(page, 'Beach')).toEqual(['North', 'South', 'East']);
  await expect(card.getByRole('textbox', { name: 'Option 3', exact: true })).toBeFocused();
  await expect(page.locator('app-live-region').getByRole('status')).toContainText('3 options added.');
});

test('a list with no options cannot be saved, and its closed card says why', async ({ page }) => {
  const card = await add(page, 'List', 'Beach');
  await openSettings(card, 'Constraint');
  await clickCentred(card.getByRole('button', { name: 'Delete option 1', exact: true }));
  await card.getByRole('button', { name: 'Collapse field settings', exact: true }).click();
  await expect(card.locator('.settings-reason')).toHaveText(['It has no options yet. Add at least one.']);
  expect(await canSave(page)).toBe(false);
  await openSettings(card, 'Constraint');
  // Open settings show the problem at the setting, so the card does not say it twice.
  await expect(card.locator('.settings-reason')).toHaveCount(0);
  await clickCentred(card.getByRole('button', { name: 'Add option', exact: true }));
  await page.keyboard.type('North');
  await page.keyboard.press('Tab');
  await expect.poll(() => canSave(page)).toBe(true);
});

test('two fields of one name say so on the card, in words about the name', async ({ page }) => {
  const card = await add(page, 'Text', 'Title');
  await expect(card.locator('.settings-reason')).toHaveCount(0);
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).press('Tab');
  await expect(card.locator('.settings-reason')).toHaveText([
    '“Title” is already the name of another field or element here. Give this one a different name.',
  ]);
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Subtitle');
  await expect(card.locator('.settings-reason')).toHaveCount(0);
  await expect.poll(() => canSave(page)).toBe(true);
  expect(child(await currentTemplate(page), 'Subtitle')).toBeTruthy();
});

test('an image address that is not one is refused, and one not entered yet is only pointed out', async ({ page }) => {
  const designer = page.locator('cedar-embeddable-designer');
  const card = await add(page, 'Image', 'Chart');
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).press('Tab');
  await expect(designer.locator('.validation-summary summary')).toHaveText('Validation issues (1)');
  expect(await canSave(page)).toBe(true);
  const panel = await openSettings(card, 'Content');
  const address = panel.getByRole('textbox').first();
  await address.fill('www.example.org/tide.png');
  await address.press('Tab');
  // Said once, under the box it is about.
  await expect(card.getByRole('alert')).toHaveText(['This is not a web address. It should start with https://.']);
  await expect(address).toHaveAttribute('aria-invalid', 'true');
  await expect(address).toHaveAccessibleDescription('This is not a web address. It should start with https://.');
  expect(await canSave(page)).toBe(false);
  await address.fill('https://example.org/tide.png');
  await expect.poll(() => canSave(page)).toBe(true);
  await expect(designer.locator('.validation-summary')).toHaveCount(0);
});

test('Date and time asks for minutes', async ({ page }) => {
  const card = await add(page, 'Temporal', 'Sampled At');
  const panel = await openSettings(card, 'Constraint');
  await expect(panel.getByLabel('Temporal type', { exact: true })).toHaveValue('xsd:date');
  await panel.getByLabel('Temporal type', { exact: true }).selectOption('xsd:dateTime');
  await expect
    .poll(async () => (child(await currentTemplate(page), 'Sampled At') as any)._valueConstraints.temporalGranularity)
    .toBe('minute');
  await panel.getByLabel('Temporal type', { exact: true }).selectOption('xsd:date');
  await expect
    .poll(async () => (child(await currentTemplate(page), 'Sampled At') as any)._valueConstraints.temporalGranularity)
    .toBe('day');
});

test('a host can put the author in the name box', async ({ page }) => {
  await page.evaluate(() => (document.querySelector('cedar-embeddable-designer') as any).focusName());
  await expect(page.locator('cedar-embeddable-designer').getByLabel('Template name', { exact: true })).toBeFocused();
});

test('one click deletes a new option that is still empty, though leaving its box shows an error', async ({ page }) => {
  const card = await add(page, 'List', 'Beach');
  await openSettings(card, 'Constraint');
  await card.getByRole('textbox', { name: 'Option 1', exact: true }).fill('North');
  await page.keyboard.press('Enter');
  const second = card.getByRole('textbox', { name: 'Option 2', exact: true });
  await expect(second).toBeFocused();
  const remove = card.getByRole('button', { name: 'Delete option 2', exact: true });
  await remove.scrollIntoViewIfNeeded();
  // Adding a field scrolls the canvas smoothly. Let it settle before measuring movement during the press.
  let previousY: number | undefined;
  await expect
    .poll(async () => {
      const y = (await remove.boundingBox())!.y;
      const atRest = previousY === y;
      previousY = y;
      return atRest;
    })
    .toBe(true);
  const before = (await remove.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  // Nothing moves under the pointer while the button is held.
  await page.waitForTimeout(150);
  expect((await remove.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await page.mouse.up();
  await expect(second).toHaveCount(0);
  await expect.poll(() => options(page, 'Beach')).toEqual(['North']);
});
