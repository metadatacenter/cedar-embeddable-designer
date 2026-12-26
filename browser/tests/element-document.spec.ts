import { applyPreset } from './support';
import { addElementFixture, child } from './support';
import { expect, test } from '@playwright/test';
import { openSettings, openDesigner, currentTemplate, nestFixtureFields } from './support';

test('creates, edits, exports and reopens a standalone element through the public API', async ({ page }) => {
  await openDesigner(page);
  await loadStandalone(page, 'Element');
  const name = page.getByPlaceholder('Enter element name');
  await name.fill('Study element');
  const element = await currentTemplate(page);
  expect(element['@type']).toBe('https://schema.metadatacenter.org/core/TemplateElement');
  expect(element['schema:name']).toBe('Study element');
  await page.evaluate((artifact) => {
    const designer = document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object };
    designer.artifact = artifact;
  }, element);
  await expect(name).toHaveValue('Study element');
  expect(await currentTemplate(page)).toEqual({ ...element, title: 'Study element element schema' });
});

const nestedEditors = (editor: import('@playwright/test').Locator) =>
  editor.locator(
    ':scope > .container-content > .fields-drop-list > .field-drop-item > .field-drag-container > app-container-editor',
  );
const directHeader = (editor: import('@playwright/test').Locator) => editor.locator(':scope > .template-header-card');
const directContent = (editor: import('@playwright/test').Locator) => editor.locator(':scope > .container-content');

for (const width of [1280, 375]) {
  test(`inline elements start expanded, preserve edits when collapsed, and target their own children at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    const root = designer.locator('app-container-editor').first();
    await root.getByPlaceholder('Template name').fill('Debug template');
    await applyPreset(page, 'modular');
    await addElementFixture(page, root);
    const parent = nestedEditors(root).first();
    await directHeader(parent).getByPlaceholder('Enter element name').fill('Samples');
    await expect(directHeader(parent).getByRole('button', { name: 'Collapse Samples', exact: true })).toHaveCount(0);
    await addElementFixture(page, directContent(parent));
    await expect(directHeader(parent).getByRole('button', { name: 'Collapse Samples', exact: true })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const nested = nestedEditors(parent).first();
    await directHeader(nested).getByPlaceholder('Enter element name').fill('Sample');
    const placement = directHeader(nested).locator('app-element-card');
    await placement.getByRole('button', { name: 'Expand element settings', exact: true }).click();
    await expect(placement.getByRole('tablist')).toBeVisible();
    await expect(placement.getByRole('tabpanel', { name: 'Configuration', exact: true })).toBeVisible();
    await placement.getByRole('tab', { name: 'Configuration', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(placement.getByRole('tab', { name: 'Presentation', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(placement.getByRole('tab', { name: 'Annotations', exact: true })).toBeFocused();
    await placement.getByRole('button', { name: 'Collapse element settings', exact: true }).click();
    await expect(placement.getByRole('tablist')).toBeHidden();
    await expect(directContent(nested)).toBeVisible();
    await placement.getByRole('button', { name: 'Expand element settings', exact: true }).click();
    await expect(placement.getByRole('tab', { name: 'Element details', exact: true })).toHaveCount(0);
    await expect(placement.getByRole('tabpanel', { name: 'Annotations', exact: true })).toBeVisible();
    await placement.getByRole('tab', { name: 'Configuration', exact: true }).click();
    const checkbox = placement.getByLabel('Allow multiple', { exact: true });
    await expect(checkbox).toBeVisible();
    await expect(placement.getByLabel('Minimum', { exact: true })).toBeDisabled();
    const singlePosition = await checkbox.boundingBox();
    await checkbox.check();
    const multiplePosition = await checkbox.boundingBox();
    expect(singlePosition).not.toBeNull();
    expect(multiplePosition).not.toBeNull();
    expect(multiplePosition!.x).toBeCloseTo(singlePosition!.x, 0);
    const colors = await checkbox.evaluate((node) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--cedar-color-primary)';
      node.parentElement!.appendChild(probe);
      const primary = getComputedStyle(probe).color;
      probe.remove();
      return { accent: getComputedStyle(node).accentColor, primary };
    });
    expect(colors.accent).toBe(colors.primary);
    await placement.getByLabel('Minimum', { exact: true }).fill('2');
    await placement.getByLabel('Maximum', { exact: true }).fill('4');
    await nestFixtureFields(page, ['Element', 'Element']);
    await placement.getByRole('button', { name: 'Expand element settings', exact: true }).click();
    await placement.getByRole('tab', { name: 'Configuration', exact: true }).click();
    const moved = nested.locator('app-field-card').first();
    await expect(moved.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveValue('Title');
    await placement.getByLabel('Minimum', { exact: true }).fill('8');
    await expect(placement.getByRole('alert')).toBeVisible();
    // Select the root, then edit the nested field without navigating into it.
    await directHeader(root).getByPlaceholder('Template name').click();
    await moved.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Nested title');
    await expect(placement.getByLabel('Minimum', { exact: true })).toHaveValue('8');
    await placement.getByLabel('Minimum', { exact: true }).fill('2');
    await expect(placement.getByRole('alert')).toHaveCount(0);
    const display = await openSettings(moved, 'Presentation');
    await display.getByLabel('Field name', { exact: true }).fill('Nested display');
    await directHeader(parent).getByRole('button', { name: 'Collapse Samples', exact: true }).click();
    await expect(directContent(parent)).toBeHidden();
    const collapsed = await currentTemplate(page);
    await directHeader(parent).getByRole('button', { name: 'Expand Samples', exact: true }).click();
    // The header shows the display name, which a rename from Presentation leaves alone once they differ.
    await expect(moved.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveValue('Nested title');
    expect(await currentTemplate(page)).toEqual(collapsed);
    // Root fields still respond while a different element is selected.
    await directHeader(nested).getByPlaceholder('Enter element name').click();
    const rootCategory = root
      .locator(':scope > .container-content > .fields-drop-list > .field-drop-item app-field-card')
      .first();
    await rootCategory.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Root category');
    const saved = await currentTemplate(page);
    const properties = saved.properties as Record<string, any>;
    expect(properties.Element.properties.Element.minItems).toBe(2);
    expect(properties.Element.properties.Element.maxItems).toBe(4);
    // The nested element arrived named, so its header named only its place in its parent.
    expect(properties.Element.properties.Element.items['schema:name']).toBe('Element');
    expect(properties.Element._ui.propertyLabels.Element).toBe('Sample');
    // The moved field's header named its place too, and its Presentation tab renamed the field itself.
    const nestedTitle = properties.Element.properties.Element.items.properties.Title;
    expect((nestedTitle.items ?? nestedTitle)['schema:name']).toBe('Nested display');
    // The root field is named, so its header wrote the name the template shows it by.
    expect(Object.values((saved._ui as { propertyLabels: Record<string, string> }).propertyLabels)).toContain(
      'Root category',
    );
    expect(await root.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`ced-inline-elements-${width}.png`), fullPage: true });
    await page.evaluate((artifact) => {
      (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = artifact;
    }, saved);
    // Display labels preserve the existing artifact names and schema titles on reopening.
    expect(await currentTemplate(page)).toEqual(saved);
    await expect(nestedEditors(root).first().locator(':scope > .container-content')).toBeVisible();
  });
}

for (const kind of ['Template', 'Element']) {
  test(`${kind} Identifier edits schema:identifier without changing @id`, async ({ page }) => {
    const designer = await openDesigner(page);
    await loadStandalone(page, kind);
    const original = await currentTemplate(page);
    const root = designer.locator('app-container-editor').first();
    // The header carries the name and version; the identifier sits with the metadata, as a field's does.
    await expect(
      directHeader(root).locator('.template-header-card__body :is(.template-input--name, .template-input--fact)'),
    ).toHaveCount(2);
    const settings = root.locator(
      ':scope > .template-header-card > .template-header-card__content > app-container-settings',
    );
    await settings.getByRole('button', { name: `Expand ${kind.toLowerCase()} settings`, exact: true }).click();
    await settings.getByRole('tab', { name: 'Metadata', exact: true }).click();
    const identifier = settings.getByLabel('Identifier', { exact: true });
    await expect(identifier).toHaveValue('');
    await identifier.fill('Study protocol ABC-123');
    const edited = await currentTemplate(page);
    expect(edited['@id']).toEqual(original['@id']);
    expect(edited['schema:identifier']).toBe('Study protocol ABC-123');
    await page.evaluate((artifact) => {
      (document.querySelector('cedar-embeddable-designer') as any).artifact = artifact;
    }, edited);
    await expect(identifier).toHaveValue('Study protocol ABC-123');
    await identifier.fill('');
    const cleared = await currentTemplate(page);
    expect(cleared['@id']).toEqual(original['@id']);
    expect(cleared['schema:identifier'] ?? null).toBeNull();
  });
}

test('nested element Identifier edits the element in its Metadata tab', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const element = designer.locator('app-container-editor').nth(1);
  await expect(
    directHeader(element).locator('.template-header-card__body :is(.template-input--name, .template-input--fact)'),
  ).toHaveCount(2);
  const card = directHeader(element).locator('app-element-card');
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  await card.getByRole('tab', { name: 'Metadata', exact: true }).click();
  await card.getByLabel('Identifier', { exact: true }).fill('Element protocol 42');
  const artifact = await currentTemplate(page);
  expect((artifact.properties as Record<string, any>).Element['schema:identifier']).toBe('Element protocol 42');
  expect(artifact['schema:identifier'] ?? null).toBeNull();
});

test('element metadata and versions show provenance without changing the artifact and hide empty optional values', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const artifact = await currentTemplate(page);
  const element = (artifact.properties as Record<string, any>).Element;
  element['pav:createdOn'] = '2026-08-18T16:07:23-07:00';
  element['pav:lastUpdatedOn'] = '2026-09-11T07:27:46-07:00';
  element['pav:derivedFrom'] = 'https://example.org/elements/source';
  element['pav:previousVersion'] = 'https://example.org/elements/previous';
  const load = async () => {
    await page.evaluate((value) => {
      (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = value;
    }, artifact);
    const settings = designer.locator('app-element-card').first();
    await settings.getByRole('button', { name: 'Expand element settings', exact: true }).click();
    await settings.getByRole('tab', { name: 'Metadata', exact: true }).click();
    return settings.getByRole('tabpanel', { name: 'Metadata', exact: true });
  };
  const versionTab = () => {
    const settings = designer.locator('app-element-card').first();
    return settings
      .getByRole('tab', { name: 'Version', exact: true })
      .click()
      .then(() => settings.getByRole('tabpanel', { name: 'Version', exact: true }));
  };
  const panel = await load();
  const before = await currentTemplate(page);
  await expect(panel).toContainText(element['@id']);
  await expect(panel).toContainText('2026-08-18T16:07:23-07:00');
  await expect(panel).toContainText('2026-09-11T07:27:46-07:00');
  // Where the element came from and what it follows are on the Version tab.
  await expect(panel).not.toContainText('https://example.org/elements/source');
  await expect(panel).not.toContainText('https://example.org/elements/previous');
  const provenance = await versionTab();
  const value = (label: string) =>
    provenance
      .locator('dt')
      .filter({ hasText: new RegExp('^' + label + '$') })
      .locator('+ dd');
  await expect(value('Derived from')).toHaveText('https://example.org/elements/source');
  await expect(value('Previous version')).toHaveText('https://example.org/elements/previous');
  expect(await currentTemplate(page)).toEqual(before);
  element['bibo:status'] = 'bibo:published';
  await load();
  // The publication status is on the Version tab, beside the version.
  const card = designer.locator('app-element-card').first();
  await card.getByRole('tab', { name: 'Version', exact: true }).click();
  const version = card.getByRole('tabpanel', { name: 'Version', exact: true });
  await expect(version.locator('dd').filter({ hasText: /^Published$/ })).toBeVisible();
  await expect(card.getByRole('tabpanel', { name: 'Metadata', exact: true, includeHidden: true })).not.toContainText(
    'Published',
  );
  for (const key of ['pav:version', 'bibo:status', 'pav:derivedFrom', 'pav:previousVersion']) delete element[key];
  const empty = await load();
  await expect(
    designer.locator('app-container-editor').nth(1).getByRole('textbox', { name: 'Version', exact: true }),
  ).toHaveValue('');
  // A version nobody set is an empty box, with no word standing in for it.
  await expect(
    designer.locator('app-container-editor').nth(1).getByRole('textbox', { name: 'Version', exact: true }),
  ).not.toHaveAttribute('placeholder');
  await expect(empty.locator('dd').filter({ hasText: /^Draft$/ })).toHaveCount(0);
  for (const label of ['Version', 'Publication status', 'Derived from', 'Previous version']) {
    await expect(empty.locator('dt').filter({ hasText: new RegExp('^' + label + '$') })).toHaveCount(0);
  }
  const unversioned = await versionTab();
  for (const label of ['Derived from', 'Previous version']) {
    await expect(unversioned.locator('dt').filter({ hasText: new RegExp('^' + label + '$') })).toHaveCount(0);
  }
});

// Standalone documents are supplied by the embedding host, without a File menu.
async function loadStandalone(page: import('@playwright/test').Page, kind: string) {
  if (kind === 'Template') return;
  await applyPreset(page, 'modular');
  await addElementFixture(page);
  const template = await currentTemplate(page);
  const element = (template.properties as Record<string, any>).Element;
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = artifact;
  }, element);
}

test('a standalone element claims a configuration only while it can still configure a child', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  await nestFixtureFields(page, ['Element']);
  const element = ((await currentTemplate(page)).properties as Record<string, any>).Element;
  element.properties[element._ui.order[0]]['bibo:status'] = 'bibo:published';
  const open = (artifact: object, readOnly: boolean) =>
    page.evaluate(
      ({ artifact, readOnly }) => {
        const host = document.querySelector('cedar-embeddable-designer') as HTMLElement & {
          artifact: object;
          readOnly: boolean;
        };
        host.artifact = artifact;
        host.readOnly = readOnly;
      },
      { artifact, readOnly },
    );
  const claims = designer.getByText(/is published, so only its configuration can change/);
  // A draft element configures its published child, which is then all that can change.
  await open(element, false);
  await expect(claims).toHaveText(['This field is published, so only its configuration can change.']);
  // Read only, it configures nothing.
  await open(element, true);
  await expect(claims).toHaveCount(0);
  // Published, it is opened read only, and nothing places the element itself.
  element['bibo:status'] = 'bibo:published';
  await open(element, true);
  await expect(directHeader(designer.locator('app-container-editor').first())).toBeVisible();
  await expect(claims).toHaveCount(0);
});

for (const width of [1280, 375]) {
  test(`standalone element uses the compact shared authoring header at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    await loadStandalone(page, 'Element');
    const header = directHeader(designer.locator('app-container-editor').first());
    const name = header.getByPlaceholder('Enter element name', { exact: true });
    await name.fill('Study element');
    await expect(name).toHaveCSS('font-size', '14px');
    await expect(header).toHaveCSS('border-top-width', '1px');
    await expect(header.locator('.template-input--description')).toHaveCSS('resize', 'none');
    const box = (await header.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(width === 1280 ? 140 : 200);
    if (width === 1280) {
      await expect(header.locator('.template-header-card__icon')).toBeVisible();
      const groups = header.locator(
        '.template-header-row > .template-field-group :is(.template-input--name, .template-input--fact)',
      );
      const tops = await groups.evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().top));
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const width of [1280, 375]) {
  test(`nested element header has half the child inset and a bottom-corner drag handle at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    await applyPreset(page, 'modular');
    await addElementFixture(page);
    await nestFixtureFields(page, ['Element']);
    const element = designer.locator('app-container-editor').nth(1);
    const header = directHeader(element);
    const geometry = await element.evaluate((node) => {
      const outer = node.parentElement!;
      const edge = outer.getBoundingClientRect().left + parseFloat(getComputedStyle(outer).borderLeftWidth);
      const header = node.querySelector(':scope > .template-header-card')!.getBoundingClientRect();
      const child = node.querySelector('.nested-content .field-drag-container')!.getBoundingClientRect();
      const toggle = node.querySelector('.element-toggle')!.getBoundingClientRect();
      const handle = node.querySelector('.element-drag-handle')!.getBoundingClientRect();
      const bin = node.querySelector('.element-delete')!.getBoundingClientRect();
      const type = node
        .querySelector(':scope > .template-header-card > .template-header-card__content > .container-type-label')!
        .getBoundingClientRect();
      const chevron = node.querySelector(':scope > .template-header-card .settings-toggle')!.getBoundingClientRect();
      const version = node.querySelector('.version-group .template-field-label')!.getBoundingClientRect();
      return {
        headerInset: header.left - edge,
        childInset: child.left - edge,
        binAlignment: Math.abs(bin.top - version.top),
        binOverHandle: Math.abs(bin.left + bin.width / 2 - (handle.left + handle.width / 2)),
        handleBottom: header.bottom - handle.bottom,
        handleRight: header.right - handle.right,
        toggleBesideHandle: handle.left - toggle.right,
        toggleLevel: Math.abs(toggle.top - handle.top),
        typeOverChevron: Math.abs(type.left + type.width / 2 - (chevron.left + chevron.width / 2)),
      };
    });
    expect(geometry.headerInset).toBeGreaterThan(0);
    expect(geometry.headerInset * 2).toBeCloseTo(geometry.childInset, 1);
    expect(geometry.binAlignment).toBeLessThan(1);
    expect(geometry.binOverHandle).toBeLessThan(0.5);
    expect(geometry.handleBottom).toBeLessThanOrEqual(6);
    expect(geometry.handleRight).toBeLessThanOrEqual(6);
    // The children toggle gives the corner to the handle and sits just before it.
    expect(geometry.toggleBesideHandle).toBeGreaterThanOrEqual(0);
    expect(geometry.toggleBesideHandle).toBeLessThanOrEqual(8);
    expect(geometry.toggleLevel).toBeLessThan(0.5);
    expect(geometry.typeOverChevron).toBeLessThan(0.5);
    await expect(header.locator('.container-type-label')).toHaveText('Element');
    await expect(
      directHeader(designer.locator('app-container-editor').first()).locator('.container-type-label'),
    ).toHaveText('Template');
    await header.getByRole('button', { name: 'Collapse Element', exact: true }).click();
    await expect(directContent(element)).toBeHidden();
    await header.getByRole('button', { name: 'Expand Element', exact: true }).click();
    await expect(directContent(element)).toBeVisible();
  });
}

for (const collapsed of [false, true]) {
  test(`element move handle preserves children when collapsed=${collapsed}`, async ({ page }) => {
    const designer = await openDesigner(page);
    await page.setViewportSize({ width: 1280, height: 1400 });
    await applyPreset(page, 'modular');
    await addElementFixture(page, designer);
    await nestFixtureFields(page, ['Element'], 2);
    const root = designer.locator('app-container-editor').first();
    const element = nestedEditors(root).first();
    if (collapsed) await directHeader(element).locator('.element-toggle').click();
    const before = await currentTemplate(page);
    const handle = directHeader(element).getByTitle('Drag element to reorder', { exact: true });
    await handle.scrollIntoViewIfNeeded();
    const from = (await handle.boundingBox())!;
    const bin = (await directHeader(element).locator('.element-delete').boundingBox())!;
    expect(from.x + from.width / 2).toBe(bin.x + bin.width / 2);
    const first = root.locator(':scope > .container-content > .fields-drop-list > .field-drop-item').first();
    const to = (await first.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y - 10, { steps: 3 });
    await page.mouse.move(from.x + from.width / 2, to.y + 5, { steps: 20 });
    await page.mouse.up();
    await expect
      .poll(async () => (await currentTemplate(page))._ui)
      .toMatchObject({
        order: ['Element', ...(before._ui as { order: string[] }).order.filter((name) => name !== 'Element')],
      });
    expect(child(await currentTemplate(page), 'Element')).toEqual(child(before, 'Element'));
  });
}

for (const width of [1280, 375]) {
  test(`template children collapse independently of settings at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    const root = designer.locator('app-container-editor').first();
    const toggle = directHeader(root).locator('.element-toggle');
    const before = await currentTemplate(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(directContent(root)).toBeHidden();
    await expect(directHeader(root)).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await currentTemplate(page)).toEqual(before);
    await toggle.click();
    await expect(directContent(root)).toBeVisible();
    const cards = root.locator('app-field-card');
    for (let remaining = await cards.count(); remaining > 0; remaining--) {
      await cards.first().getByRole('button', { name: 'Delete field', exact: true }).click();
      await expect(cards).toHaveCount(remaining - 1);
    }
    await expect(toggle).toHaveCount(0);
    await expect(directContent(root)).toBeVisible();
  });
}

test('edits a nested element key and rejects keys used by sibling fields', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const settings = designer.locator('app-element-card').first();
  const expand = settings.getByRole('button', { name: 'Expand element settings', exact: true });
  await expand.click();
  await expect(settings.getByRole('tabpanel', { name: 'Configuration', exact: true })).toBeVisible();
  const key = settings.getByLabel('Key', { exact: true });
  await key.fill('Title');
  await expect(settings.getByRole('alert')).toContainText('already uses that key');
  await key.fill('details');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  expect((await currentTemplate(page)).properties).toHaveProperty('details');
  expect(((await currentTemplate(page)).properties as any).details['schema:name']).toBe('Element');
});

test('confirms deletion of an element subtree, but deletes empty elements immediately', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  const root = designer.locator('app-container-editor').first();
  await addElementFixture(page, root);
  const parent = nestedEditors(root).first();
  await addElementFixture(page, directContent(parent));
  const bin = directHeader(parent).getByRole('button', { name: 'Delete element Element', exact: true });
  const before = await currentTemplate(page);
  // A keyboard opener must regain focus when its dialog closes on every engine.
  await bin.focus();
  await bin.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Delete element?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(bin).toBeFocused();
  expect(await currentTemplate(page)).toEqual(before);
  await bin.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await currentTemplate(page)).toEqual(before);
  await bin.click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(nestedEditors(root)).toHaveCount(0);
  expect((await currentTemplate(page)).properties).toHaveProperty('Title');
  await addElementFixture(page, root);
  await directHeader(nestedEditors(root).first())
    .getByRole('button', { name: 'Delete element Element', exact: true })
    .click();
  await expect(nestedEditors(root)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test("a named element's header edits the name its parent shows, and its Presentation tab its own", async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const header = designer.getByRole('textbox', { name: 'Element display name', exact: true }).first();
  const displayName = async () => {
    const settings = designer.locator('app-element-card').first();
    // A reloaded template re-renders the card, so wait for its toggle before reading its state.
    await expect(settings.getByRole('button', { name: /^(Expand|Collapse) element settings$/ })).toBeVisible();
    const expand = settings.getByRole('button', { name: 'Expand element settings', exact: true });
    if (await expand.count()) await expand.click();
    await settings.getByRole('tab', { name: 'Presentation', exact: true }).click();
    return settings
      .getByRole('tabpanel', { name: 'Presentation', exact: true })
      .getByLabel('Element name', { exact: true });
  };
  const element = async () => {
    const template = await currentTemplate(page);
    const key = (template._ui as { order: string[] }).order.find((k) =>
      String((child(template, k) as { '@type'?: string })['@type']).endsWith('TemplateElement'),
    )!;
    return { template, key, element: child(template, key) as Record<string, unknown> };
  };

  let name = await displayName();
  await expect(name).toHaveValue('Element');
  // Without an authored override the parent shows the element by its own name, so a rename shows in the header.
  await name.fill('Specimen');
  await expect(header).toHaveValue('Specimen');
  await expect.poll(async () => (await element()).element['schema:name']).toBe('Specimen');
  // The element arrived named, so its header edits only the name its parent shows.
  await header.fill('Sample');
  await expect(name).toHaveValue('Specimen');
  await expect
    .poll(async () => {
      const current = await element();
      return [(current.template._ui as any).propertyLabels[current.key], current.element['schema:name']];
    })
    .toEqual(['Sample', 'Specimen']);

  // An override the template already carries is the parent's display name: the header shows and edits
  // it, and the Presentation tab keeps the element's own name.
  const { template, key } = await element();
  (template._ui as { propertyLabels: Record<string, string> }).propertyLabels[key] = 'Collected specimen';
  await page.evaluate((value) => {
    (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = value;
  }, template);
  name = await displayName();
  await expect(name).toHaveValue('Specimen');
  await expect(header).toHaveValue('Collected specimen');
  await header.fill('Stored specimen');
  await expect(name).toHaveValue('Specimen');
  await expect
    .poll(async () => {
      const current = await element();
      return [(current.template._ui as any).propertyLabels[current.key], current.element['schema:name']];
    })
    .toEqual(['Stored specimen', 'Specimen']);
});

test('a published element keeps its content while its parent names, configures and removes it', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  await nestFixtureFields(page, ['Element']);
  const source = await currentTemplate(page);
  (source.properties as Record<string, any>).Element['bibo:status'] = 'bibo:published';
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = artifact;
  }, source);
  const editor = designer.locator('app-container-editor').nth(1);
  const header = directHeader(editor);
  await expect(header.getByRole('status')).toHaveText(
    'This element is published, so only its configuration can change.',
  );
  // The notice takes a line of its own, and the type and the actions stand below it.
  const placed = await header.evaluate((card) => {
    const box = (selector: string) => card.querySelector(selector)!.getBoundingClientRect();
    const centre = (rect: DOMRect) => (rect.top + rect.bottom) / 2;
    return {
      notice: box('.published-warning').bottom,
      type: box('.container-type-label').top,
      bin: box('.element-delete').top,
      offLine: Math.abs(centre(box('.container-type-label')) - centre(box('.template-field-label'))),
    };
  });
  expect(placed.type, 'the type is below the notice').toBeGreaterThanOrEqual(placed.notice);
  expect(placed.bin, 'the bin is below the notice').toBeGreaterThanOrEqual(placed.notice);
  expect(placed.offLine, 'the type shares the line of Name').toBeLessThanOrEqual(1);
  // The header names and describes it as its parent shows it, which the parent still decides.
  const name = header.getByRole('textbox', { name: 'Element display name', exact: true });
  await expect(name).toBeEnabled();
  await expect(header.getByRole('textbox', { name: 'Version', exact: true })).not.toBeEditable();
  await name.fill('Shown element');
  // What it holds is its own: its children and the places a child could be added are locked.
  const inner = directContent(editor).locator('app-field-card').first();
  await expect(inner.getByRole('textbox', { name: 'Enter field name', exact: true })).toBeDisabled();
  await expect(inner.getByTitle('Delete field', { exact: true })).toBeDisabled();
  await expect(directContent(editor).locator('app-insertion-actions')).toHaveCount(0);
  const card = header.locator('app-element-card');
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  const configuration = card.getByRole('tabpanel', { name: 'Configuration', exact: true });
  await expect(configuration.getByLabel('Display name', { exact: true })).toHaveValue('Shown element');
  await configuration.getByLabel('Allow multiple', { exact: true }).check();
  await card.getByRole('tab', { name: 'Presentation', exact: true }).click();
  await expect(
    card.getByRole('tabpanel', { name: 'Presentation', exact: true }).getByLabel('Element name', { exact: true }),
  ).toBeDisabled();
  const saved = await currentTemplate(page);
  expect((saved._ui as any).propertyLabels.Element).toBe('Shown element');
  expect((saved.properties as any).Element).toMatchObject({ type: 'array', items: { 'schema:name': 'Element' } });
  await header.getByRole('button', { name: 'Delete element Element', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect
    .poll(async () => Object.keys((await currentTemplate(page)).properties as object))
    .not.toContain('Element');
});
