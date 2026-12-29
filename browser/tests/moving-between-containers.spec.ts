/** Moving a field or element into an element, out of it and between two, by pointer and by keyboard. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addElementFixture,
  applyPreset,
  child,
  currentTemplate,
  fieldOrder,
  nestFixtureFields,
  openDesigner,
} from './support';
import { NEEDS_CEF } from './bundle-tags';

/** A template of Category, Publication Date and an element holding Title, or of all three and an empty element. */
async function study(page: Page, nested = 1, query = ''): Promise<Locator> {
  await page.setViewportSize({ width: 1440, height: 1400 });
  const designer = await openDesigner(page, query);
  await applyPreset(page, 'modular');
  await addElementFixture(page);
  if (nested) await nestFixtureFields(page, ['Element'], nested);
  await expect(designer.locator('app-container-editor app-container-editor app-field-card')).toHaveCount(nested);
  return designer;
}

const middle = async (target: Locator, share = 0.5) => {
  const box = (await target.boundingBox())!;
  return { x: box.x + Math.min(box.width / 2, 90), y: box.y + box.height * share };
};

/** Pick something up by its handle and carry it over a point, without letting go. */
async function carry(
  page: Page,
  handle: Locator,
  to: () => Promise<{ x: number; y: number }>,
  settle = true,
): Promise<void> {
  const from = await middle(handle);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 4, from.y + 12, { steps: 4 });
  await expect(page.locator('.cdk-drag-preview')).toBeVisible();
  let point = await to();
  await page.mouse.move(point.x, point.y, { steps: 12 });
  // Lists settle as the pointer arrives, so the point is measured again where it then is. A neighbour
  // that has just changed places is somewhere else, and following it would change them back.
  if (!settle) return;
  point = await to();
  await page.mouse.move(point.x, point.y, { steps: 3 });
}

const inElement = async (page: Page) => fieldOrder(child(await currentTemplate(page), 'Element'));
const inTemplate = async (page: Page) => fieldOrder(await currentTemplate(page));
const outline = (designer: Locator) => designer.locator('.overview-panel');
const row = (designer: Locator, name: string) =>
  outline(designer)
    .locator('.outline-row')
    .filter({ has: designer.page().getByRole('button', { name: `Reorder ${name}`, exact: true }) });
const rowHandle = (designer: Locator, name: string) =>
  outline(designer).getByRole('button', { name: `Reorder ${name}`, exact: true });
const cardOf = (designer: Locator, name: string) => designer.getByRole('group', { name, exact: true });
const cardHandle = (designer: Locator, name: string) => cardOf(designer, name).locator('.field-drag-handle');

test.describe('in the Overview', () => {
  test('a field dropped on an element goes into it, and nothing moves before that', async ({ page }) => {
    const designer = await study(page);
    const before = await currentTemplate(page);
    await carry(page, rowHandle(designer, 'Publication Date'), () => middle(row(designer, 'Element')));
    // The element's row is open, so the place is the first of its own rows.
    await expect(outline(designer).locator('.drop-before, .drop-into')).toHaveCount(1);
    expect(await currentTemplate(page)).toEqual(before);
    await page.mouse.up();
    await expect.poll(() => inElement(page)).toEqual(['Publication Date', 'Title']);
    expect(await inTemplate(page)).toEqual(['Category', 'Element']);
    await expect(outline(designer).locator('.drop-before, .drop-into, .drop-last')).toHaveCount(0);
    await expect(designer.locator('app-live-region').getByRole('status')).toContainText(
      'Publication Date moved into Element, at position 1 of 2.',
    );
  });

  test('a field goes into a closed element, which opens to show it', async ({ page }) => {
    const designer = await study(page);
    await outline(designer).getByRole('button', { name: 'Collapse Element', exact: true }).click();
    await carry(page, rowHandle(designer, 'Category'), () => middle(row(designer, 'Element')));
    await expect(outline(designer).locator('.drop-into')).toHaveCount(1);
    await page.mouse.up();
    await expect.poll(() => inElement(page)).toEqual(['Title', 'Category']);
    await expect(row(designer, 'Category')).toBeVisible();
    await expect(cardOf(designer, 'Category')).toBeVisible();
  });

  test('a field leaves its element for a place among the other fields', async ({ page }) => {
    const designer = await study(page);
    await carry(page, rowHandle(designer, 'Title'), () => middle(row(designer, 'Category'), 0.2));
    await page.mouse.up();
    await expect.poll(() => inTemplate(page)).toEqual(['Title', 'Category', 'Publication Date', 'Element']);
    expect(await inElement(page)).toEqual([]);
  });

  test('a field leaves its element for the end of the template', async ({ page }) => {
    const designer = await study(page);
    const list = outline(designer).locator('.overview-panel__list');
    await carry(page, rowHandle(designer, 'Title'), async () => {
      const box = (await list.boundingBox())!;
      return { x: box.x + 60, y: box.y + box.height + 40 };
    });
    await expect(list.locator('.drop-last')).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('end.png') });
    await page.mouse.up();
    await expect.poll(() => inTemplate(page)).toEqual(['Category', 'Publication Date', 'Element', 'Title']);
  });

  test('a field whose key the element already has stays where it is, and says why', async ({ page }) => {
    const designer = await study(page);
    const template = structuredClone(await currentTemplate(page)) as any;
    const inner = template.properties.Element;
    inner.properties.Category = structuredClone(template.properties.Category);
    inner.properties.Category['@id'] = 'https://repo.metadatacenter.org/template-fields/another-category';
    inner._ui.order.push('Category');
    await designer.evaluate((element: any, value) => (element.artifact = value), template);
    await expect(row(designer, 'Category')).toHaveCount(2);
    await carry(page, rowHandle(designer, 'Category').first(), () => middle(row(designer, 'Element')));
    await page.mouse.up();
    await expect(
      designer.getByText('The destination already has a field or element with the key “Category”.'),
    ).toBeVisible();
    expect(await inTemplate(page)).toEqual(['Category', 'Publication Date', 'Element']);
  });

  test('a published element takes nothing in', async ({ page }) => {
    const designer = await study(page);
    const template = structuredClone(await currentTemplate(page)) as any;
    Object.assign(template.properties.Element, { 'bibo:status': 'bibo:published', 'pav:version': '1.0.0' });
    await designer.evaluate((element: any, value) => (element.artifact = value), template);
    await carry(page, rowHandle(designer, 'Category'), () => middle(row(designer, 'Element')));
    await expect(outline(designer).locator('.drop-into')).toHaveCount(0);
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect(await inElement(page)).toEqual(['Title']);
    expect((await inTemplate(page)).sort()).toEqual(['Category', 'Element', 'Publication Date']);
  });

  test('Right moves into the element above, Left moves out, and the handle keeps the focus', async ({ page }) => {
    const designer = await study(page);
    // Put the element first, so there is one above each field.
    await rowHandle(designer, 'Element').focus();
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => inTemplate(page)).toEqual(['Category', 'Element', 'Publication Date']);
    await expect(rowHandle(designer, 'Element')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => inTemplate(page)).toEqual(['Element', 'Category', 'Publication Date']);
    await rowHandle(designer, 'Category').focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => inElement(page)).toEqual(['Title', 'Category']);
    await expect(rowHandle(designer, 'Category')).toBeFocused();
    // There is no element above Title, so Right leaves it where it is.
    await rowHandle(designer, 'Title').focus();
    await page.keyboard.press('ArrowRight');
    expect(await inElement(page)).toEqual(['Title', 'Category']);
    await rowHandle(designer, 'Category').focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => inTemplate(page)).toEqual(['Element', 'Category', 'Publication Date']);
    await expect(rowHandle(designer, 'Category')).toBeFocused();
    // A field of the template itself has nowhere further out to go.
    await page.keyboard.press('ArrowLeft');
    expect(await inTemplate(page)).toEqual(['Element', 'Category', 'Publication Date']);
  });

  test('a second key pressed before the row is drawn again goes by its new place', async ({ page }) => {
    const designer = await study(page);
    await designer.evaluate((element) => {
      const handle = element.shadowRoot!.querySelector<HTMLElement>('[aria-label="Reorder Element"]')!;
      const field = element.shadowRoot!.querySelector<HTMLElement>('[aria-label="Reorder Publication Date"]')!;
      const press = (target: HTMLElement, key: string) =>
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      press(handle, 'ArrowUp');
      press(field, 'ArrowRight');
      press(field, 'ArrowLeft');
    });
    await expect.poll(() => inTemplate(page)).toEqual(['Category', 'Element', 'Publication Date']);
    expect(await inElement(page)).toEqual(['Title']);
  });

  test('two quick moves leave the focus on the second row', async ({ page }) => {
    const designer = await study(page);
    // Both keys come before the page is drawn again.
    await designer.evaluate((element) => {
      const press = (name: string, key: string) => {
        const handle = element.shadowRoot!.querySelector<HTMLElement>(`[aria-label="Reorder ${name}"]`)!;
        handle.focus();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      };
      press('Element', 'ArrowUp');
      press('Publication Date', 'ArrowRight');
    });
    await expect.poll(() => inTemplate(page)).toEqual(['Category', 'Element']);
    await expect(rowHandle(designer, 'Publication Date')).toBeFocused();
  });
});

test.describe('on the page', () => {
  test('a card dropped among the cards of an open element goes into it', async ({ page }) => {
    const designer = await study(page);
    await carry(page, cardHandle(designer, 'Publication Date'), () => middle(cardOf(designer, 'Title'), 0.25));
    await expect(designer.locator('app-container-editor app-container-editor .drop-before')).toHaveCount(1);
    await page.mouse.up();
    await expect.poll(() => inElement(page)).toEqual(['Publication Date', 'Title']);
    expect(await inTemplate(page)).toEqual(['Category', 'Element']);
  });

  test('a card goes into an empty element', async ({ page }) => {
    const designer = await study(page, 0);
    const empty = designer.locator('app-container-editor app-container-editor .add-field-section');
    await carry(page, cardHandle(designer, 'Publication Date'), () => middle(empty));
    await page.mouse.up();
    await expect.poll(() => inElement(page)).toEqual(['Publication Date']);
  });

  test('a card leaves its element for a place among the other cards', async ({ page }) => {
    const designer = await study(page);
    await carry(page, cardHandle(designer, 'Title'), () => middle(cardOf(designer, 'Category'), 0.2));
    await page.mouse.up();
    await expect.poll(() => inTemplate(page)).toEqual(['Title', 'Category', 'Publication Date', 'Element']);
  });

  test('a card still changes places with the one beside it', async ({ page }) => {
    const designer = await study(page);
    await carry(page, cardHandle(designer, 'Category'), () => middle(cardOf(designer, 'Publication Date'), 0.7), false);
    await expect(designer.locator('.drop-before, .drop-into, .drop-last')).toHaveCount(0);
    await page.mouse.up();
    await expect.poll(() => inTemplate(page)).toEqual(['Publication Date', 'Category', 'Element']);
  });

  test(`a card keeps its answer box while it is dragged ${NEEDS_CEF}`, async ({ page }) => {
    await page.route('**/cef-under-test.js', (route) => route.fulfill({ path: process.env['CEF_BUNDLE']! }));
    const designer = await study(page);
    await page.addScriptTag({ path: process.env['CEF_BUNDLE']! });
    const card = cardOf(designer, 'Category');
    await expect(card.locator('cedar-embeddable-field')).toContainText('Option A');
    const height = (await card.boundingBox())!.height;
    await carry(page, cardHandle(designer, 'Category'), () => middle(cardOf(designer, 'Publication Date'), 0.3), false);
    const lifted = page.locator('.cdk-drag-preview');
    await expect(lifted).toContainText('Option A');
    expect(Math.abs((await lifted.boundingBox())!.height - height)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath('dragged-card.png') });
    await page.mouse.up();
  });
});
