import { expect, test } from '@playwright/test';
import { expectSharedFocusRing, openDesigner, openSettings } from './support';

// Verify authoring controls draw the shared focus indicator rather than suppressing it.

test('the field picker searches libraries in a field that draws the shared focus ring', async ({ page }) => {
  // The library dropdown appears once the author keeps a library of their own fields.
  await page.addInitScript(() =>
    localStorage.setItem(
      'ced-field-library-v1',
      JSON.stringify({ libraries: [{ id: 1, name: 'Lab fields', description: '', icon: '' }], fields: [] }),
    ),
  );
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: /^Add field$/ }).click();
  await expect(designer.getByRole('heading', { name: 'Choose field' })).toBeVisible();
  await designer.locator('.btn-library-dropdown').click();
  // The magnifier sits inside the search box, so the box draws the ring around both.
  await expectSharedFocusRing(designer.getByPlaceholder('Search libraries...'), '.dropdown-search-field');
});

test("a field card's option labels and content draw the shared focus ring, and its name a focus line", async ({
  page,
}) => {
  const designer = await openDesigner(page);
  const addField = async (type: string) => {
    await designer
      .getByRole('button', { name: /^Add field$/ })
      .first()
      .click();
    await designer.getByRole('button', { name: type, exact: true }).click();
    const id = await designer
      .locator('[aria-label="Enter field name"]:focus')
      .evaluate((input) => input.closest('[id^=field-card-]')!.id);
    return designer.locator('#' + id);
  };
  const choice = await addField('Multiple Choice');
  // The name is the card's title. As a template's or element's name does, it shows focus as a line
  // beneath it in the focus colour, which frames nothing in the header and adds no height.
  const name = choice.getByLabel('Enter field name', { exact: true });
  await name.fill('Colour');
  await name.focus();
  const focus = await name.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--cedar-control-focus, var(--cedar-color-primary))';
    element.after(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(element);
    return { outline: style.outlineStyle, line: style.boxShadow, expected };
  });
  expect(focus.outline).toBe('none');
  expect(focus.line).toBe(`${focus.expected} 0px -2px 0px 0px inset`);
  // Option labels and content are edited in the card's settings.
  await expectSharedFocusRing((await openSettings(choice)).locator('.choice-option-input').first());
  const text = await addField('Rich Text');
  await expectSharedFocusRing((await openSettings(text)).locator('.field-content-control'));
});
