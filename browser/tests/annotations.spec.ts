import { applyPreset } from './support';
import { addElementFixture } from './support';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openDesigner, openSettings, currentTemplate, child, tabKey } from './support';
import type { CedarEmbeddableDesignerElement } from '../../src/app/ced-public-api';

async function expectValueTypeFits(editor: Locator) {
  const heading = editor.getByRole('columnheader', { name: 'Value type', exact: true });
  await expect(heading).toHaveCSS('white-space', 'nowrap');
  const geometry = await heading.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect();
    const cell = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      lines: range.getClientRects().length,
      textRight: text.right,
      contentRight: cell.right - parseFloat(style.paddingRight),
    };
  });
  expect(geometry.lines).toBe(1);
  expect(geometry.textRight).toBeLessThanOrEqual(geometry.contentRight);
}
async function addRows(editor: Locator) {
  await expectValueTypeFits(editor);
  const valueType = editor.getByRole('combobox', { name: 'New annotation value type', exact: true });
  await expect(valueType).toHaveCSS('appearance', 'none');
  // An authoring select reserves its compact inset and the small icon box for the chevron.
  const reserve = await valueType.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.paddingInlineEnd = 'calc(var(--cedar-space-2) + var(--cedar-icon-size-small))';
    node.parentElement!.append(probe);
    const value = getComputedStyle(probe).paddingInlineEnd;
    probe.remove();
    return value;
  });
  expect(reserve).not.toBe('0px');
  await expect(valueType).toHaveCSS('padding-right', reserve);
  // The entry row sits in a settings tab, so its boxes take the height of every other box there.
  await expect(valueType).toHaveCSS('height', '36px');
  await expect(editor.locator('.add-row label').first()).toHaveCSS('gap', '2px');
  const controls = await editor
    .locator('.add-row input, .add-row select, .add-row textarea, .add-row button')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { height: rect.height, bottom: rect.bottom };
      }),
    );
  for (const control of controls) expect(control.height).toBeCloseTo(controls[0].height, 1);
  // On wide hosts all four controls share the same baseline; narrow hosts stack the value and button.
  if (controls[0].bottom === controls[2].bottom) {
    for (const control of controls) expect(control.bottom).toBeCloseTo(controls[0].bottom, 1);
  }
  // Both controls must reject typed and pasted line breaks on every authoring surface.
  for (const [label, value] of [
    ['New annotation property IRI', 'urn:note'],
    ['New annotation value', 'Reviewed'],
  ]) {
    const input = editor.getByRole('textbox', { name: label, exact: true });
    await input.fill(value);
    await input.press('End');
    await input.press('Enter');
    await expect(input).toHaveValue(value);
    await input.fill(value + '\r\n');
    await expect(input).toHaveValue(value);
  }
  await editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true }).fill('urn:note');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('Reviewed');
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expect(editor.locator('textarea')).toHaveCount(0);
  await expect(editor.locator('tbody td').first()).toHaveCSS('padding', '2px 8px');
  await expect(editor.getByRole('button', { name: 'Remove annotation 1', exact: true }).locator('svg')).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true })).toHaveValue('');
  await editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true }).fill('urn:origin');
  await editor.getByRole('combobox', { name: 'New annotation value type', exact: true }).selectOption('iri');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('urn:source');
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expectValueTypeFits(editor);
  const headerContentHeight = await editor.locator('thead th').evaluateAll((cells) =>
    Math.max(
      ...cells.slice(0, 3).map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getClientRects().length * parseFloat(getComputedStyle(cell).lineHeight);
      }),
    ),
  );
  // Wrapped headings may grow; padding must not impose an additional empty row.
  expect((await editor.locator('thead tr').boundingBox())!.height).toBeLessThanOrEqual(headerContentHeight + 5);
  for (const row of await editor.locator('tbody tr').all()) {
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(32);
  }
}
async function reloadArtifact(page: Page, artifact: object) {
  const previousCard = await page.locator('cedar-embeddable-designer app-field-card').first().elementHandle();
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).artifact =
      artifact as never;
  }, artifact);
  if (previousCard) await expect.poll(() => previousCard.evaluate((card) => card.isConnected)).toBe(false);
}
const annotations = { 'urn:note': { '@value': 'Reviewed' }, 'urn:origin': { '@id': 'urn:source' } };

for (const width of [1280, 375]) {
  test(`keyboard focus reveals the whole annotation removal control at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 667 });
    const designer = await openDesigner(page);
    const card = designer.locator('app-field-card').first();
    await openSettings(card, 'Annotations');
    const editor = card.locator('app-annotations-editor');
    await editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true }).fill('urn:note');
    await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('Reviewed');
    await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
    const region = editor.getByRole('region', { name: 'Annotations', exact: true });
    await region.scrollIntoViewIfNeeded();
    await region.focus();
    expect(await region.evaluate((el) => el.scrollLeft)).toBe(0);
    await page.keyboard.press(tabKey(page));
    const remove = editor.getByRole('button', { name: 'Remove annotation 1', exact: true });
    await expect(remove).toBeFocused();
    const geometry = await remove.evaluate((el) => {
      const button = el.getBoundingClientRect();
      const region = el.closest('.table-scroll')!.getBoundingClientRect();
      const css = getComputedStyle(el);
      const ring = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
      return { left: button.left - ring, right: button.right + ring, start: region.left, end: region.right };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(geometry.start);
    expect(geometry.right).toBeLessThanOrEqual(geometry.end);
    await page.keyboard.press('Enter');
    await expect(remove).toHaveCount(0);
  });

  test(`authors template, field and nested element annotations and reopens them at ${width}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    const root = designer.locator('app-container-editor').first();
    const rootSettings = root.locator(
      ':scope > .template-header-card > .template-header-card__content > app-container-settings',
    );
    await rootSettings.getByRole('button', { name: 'Expand template settings' }).click();
    await rootSettings.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await addRows(rootSettings.locator('app-annotations-editor'));
    expect((await currentTemplate(page))._annotations).toEqual(annotations);
    await rootSettings.screenshot({ path: testInfo.outputPath('annotations.png') });
    await rootSettings.getByRole('button', { name: 'Collapse template settings' }).click();
    const card = designer.locator('app-field-card').first();
    await openSettings(card, 'Annotations');
    await addRows(card.locator('app-annotations-editor'));
    expect(child(await currentTemplate(page), 'Title')._annotations).toEqual(annotations);
    await applyPreset(page, 'modular');
    await addElementFixture(page, root);
    const elementSettings = designer.locator('app-element-card').first();
    await elementSettings.getByRole('button', { name: 'Expand element settings' }).click();
    await elementSettings.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await addRows(elementSettings.locator('app-annotations-editor'));
    const saved = await currentTemplate(page);
    expect(child(saved, 'Element')._annotations).toEqual(annotations);
    await reloadArtifact(page, saved);
    await openSettings(designer.locator('app-field-card').first(), 'Annotations');
    await expect(
      designer.locator('app-field-card').first().locator('tbody tr').first().locator('td').nth(2),
    ).toHaveText('Reviewed');
    expect(await currentTemplate(page)).toEqual(saved);
    // The same element metadata editor is available when an element is opened as its own document.
    await reloadArtifact(page, child(saved, 'Element'));
    const standalone = designer.locator('app-container-settings');
    await standalone.getByRole('button', { name: 'Expand element settings' }).click();
    await standalone.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await expect(standalone.locator('tbody tr').nth(1).locator('td').nth(2)).toHaveText('urn:source');
    const remove = standalone.getByRole('button', { name: 'Remove annotation 2', exact: true });
    // At 375 the table scrolls sideways. After a scroll WebKit briefly draws its scrollbar, about 15 pixels
    // high, over the bottom of the box, where it takes a click. A table that fits leaves no such space.
    const { scrolls, below } = await remove.evaluate((button) => {
      const region = button.closest('.table-scroll')!;
      return {
        scrolls: region.scrollWidth > region.clientWidth,
        below: region.getBoundingClientRect().bottom - button.getBoundingClientRect().bottom,
      };
    });
    expect(scrolls).toBe(width === 375);
    if (scrolls) expect(below).toBeGreaterThanOrEqual(16);
    else expect(below).toBeLessThan(8);
    await remove.click();
    expect((await currentTemplate(page))._annotations).toEqual({ 'urn:note': { '@value': 'Reviewed' } });
  });
}

test('annotation rows are read-only and can be removed and replaced', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Annotations');
  const editor = card.locator('app-annotations-editor');
  await addRows(editor);
  await expect(editor.locator('tbody input, tbody select, tbody textarea, tbody [contenteditable]')).toHaveCount(0);
  await expect(editor.locator('tbody tr').first()).toContainText('urn:note');
  await expect(editor.locator('tbody tr').first()).toContainText('Reviewed');
  await editor.getByRole('button', { name: 'Remove annotation 1', exact: true }).click();
  await editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true }).fill('urn:note');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('Updated');
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  expect(child(await currentTemplate(page), 'Title')._annotations).toEqual({
    'urn:origin': { '@id': 'urn:source' },
    'urn:note': { '@value': 'Updated' },
  });
});

test('the add row validates only on Add and keeps rejected drafts outside the table', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Annotations');
  const editor = card.locator('app-annotations-editor');
  await editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true }).fill('urn:origin');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expect(editor.getByRole('alert')).toHaveText('An annotation value is required.');
  await expect(editor.getByRole('alert')).toHaveCSS('font-size', '12px');
  await expect(editor.getByRole('button', { name: /Remove annotation/ })).toHaveCount(0);
  await editor.getByRole('combobox', { name: 'New annotation value type', exact: true }).selectOption('iri');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('partial');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: /Remove annotation/ })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expect(editor.getByRole('alert')).toHaveText('Annotation value must be a valid IRI.');
  await expect(editor.getByRole('textbox', { name: 'New annotation value', exact: true })).toHaveValue('partial');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('urn:source');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Remove annotation 1', exact: true })).toBeVisible();
});

test('the add row refuses a property that is not an absolute IRI and keeps it for correction', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Annotations');
  const editor = card.locator('app-annotations-editor');
  const property = editor.getByRole('textbox', { name: 'New annotation property IRI', exact: true });
  await expect(property).toHaveAttribute('placeholder', 'https://example.org/property');
  await property.fill('note');
  await editor.getByRole('textbox', { name: 'New annotation value', exact: true }).fill('Reviewed');
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await expect(editor.getByRole('alert')).toHaveText(
    'Annotation property IRI must be an absolute IRI, such as https://example.org/property.',
  );
  await expect(property).toHaveValue('note');
  await expect(editor.getByRole('button', { name: /Remove annotation/ })).toHaveCount(0);
  expect(child(await currentTemplate(page), 'Title')._annotations).toBeUndefined();
  await property.fill('urn:note');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Add annotation', exact: true }).click();
  expect(child(await currentTemplate(page), 'Title')._annotations).toEqual({ 'urn:note': { '@value': 'Reviewed' } });
});

test('existing multiline annotation literals survive opening and saving', async ({ page }) => {
  const designer = await openDesigner(page);
  const artifact = await currentTemplate(page);
  const field = child(artifact, 'Title');
  field._annotations = { 'urn:note': { '@value': 'First line\nSecond line' } };
  Object.assign(field['@context'] as object, { _annotations: '@nest' });
  await reloadArtifact(page, artifact);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Annotations');
  const value = card.locator('app-annotations-editor .annotation-value');
  await expect(value).toHaveText('First line\nSecond line');
  expect(child(await currentTemplate(page), 'Title')._annotations).toEqual(field._annotations);
});

/**
 * The Actions column is named for a screen reader without visually hidden text in its header. That
 * text was positioned against a box outside the table's scroller, so on a 320px host it reached past
 * the table and the whole canvas scrolled sideways by 7px.
 */
test('names the Actions column and leaves the canvas still sideways on a 320px host', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Annotations');
  const editor = card.locator('app-annotations-editor');
  await expect(editor.getByRole('columnheader', { name: 'Actions', exact: true })).toBeVisible();
  // The table scrolls inside its own region, and nothing around it does.
  const region = editor.getByRole('region', { name: 'Annotations', exact: true });
  expect(await region.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  for (const scroller of [designer.locator('.designer-scroll'), page.locator('html')])
    expect(await scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
});
