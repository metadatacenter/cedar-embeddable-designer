import { test, expect, type Locator } from '@playwright/test';
import {
  openDesigner,
  openSettings,
  currentTemplate,
  applyPreset,
  addElementFixture,
  templateName,
  fieldName,
} from './support';

for (const width of [1440, 768, 375]) {
  test(`field settings start collapsed and tabs preserve live edits at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    await expect(designer.getByPlaceholder('Template name')).toHaveValue('');
    await expect(designer.getByRole('button', { name: 'Save field to library' })).toHaveCount(0);
    await expect(designer.getByRole('tab')).toHaveCount(0);
    const card = designer.locator('app-field-card').first();
    const before = await currentTemplate(page);
    const metadata = await openSettings(card, 'Presentation');
    await expect(card.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
    await metadata.getByLabel('Field name', { exact: true }).fill('Live label');
    await openSettings(card, 'Metadata');
    await card.getByRole('button', { name: 'Collapse field settings' }).click();
    await expect(card.getByRole('tab')).toHaveCount(0);
    await openSettings(card, 'Presentation');
    await expect(metadata.getByLabel('Field name', { exact: true })).toHaveValue('Live label');
    // A draft's own name is the name its parent shows it by, so the header follows the Presentation tab as it
    // is typed, and the key stays where it was.
    await expect(card.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveValue('Live label');
    const saved = await currentTemplate(page);
    expect((saved.properties as any).Title['schema:name']).toBe('Live label');
    expect((saved._ui as any).propertyLabels.Title).toBe('Live label');
    expect((saved.properties as any).Title['skos:prefLabel']).toBeUndefined();
    expect((await currentTemplate(page))['@id']).toEqual(before['@id']);
    const tab = card.getByRole('tab', { name: 'Presentation', exact: true });
    await tab.focus();
    await page.keyboard.press('End');
    await expect(card.getByRole('tab', { name: 'Version', exact: true })).toBeFocused();
    await expect(card.getByRole('tabpanel', { name: 'Version', exact: true })).toBeVisible();
    const measurements = await card.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const arrow = el.querySelector('.settings-toggle')!.getBoundingClientRect();
      const name = el.querySelector('.field-name')!.getBoundingClientRect();
      const type = el.querySelector('.field-type-label')!.getBoundingClientRect();
      const bin = el.querySelector('[aria-label="Delete field"]')!.getBoundingClientRect();
      const drag = el.querySelector('.field-drag-handle')!.getBoundingClientRect();
      // A header too narrow for three columns sets the type on a line of its own, above the name.
      const ownLine = getComputedStyle(el.querySelector('.field-header')!).gridTemplateAreas.includes('type type');
      return {
        center: Math.abs((arrow.left + arrow.right) / 2 - (rect.left + rect.right) / 2),
        typeOverArrow: Math.abs((type.left + type.right) / 2 - (arrow.left + arrow.right) / 2),
        typePlace: ownLine ? type.bottom <= name.top + 1 : Math.abs(type.top - name.top) <= 1,
        typeClear: ownLine || type.left >= name.right,
        dragUnderBin: Math.abs((drag.left + drag.right) / 2 - (bin.left + bin.right) / 2),
        dragBesideArrow: Math.abs((drag.top + drag.bottom) / 2 - (arrow.top + arrow.bottom) / 2),
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    // The type is centred over the settings chevron, as a template's or element's is: on the name's
    // first line where the header has room, and on a line of its own above the name where it has not.
    expect(measurements.typeOverArrow).toBeLessThanOrEqual(1);
    expect(measurements.typePlace).toBe(true);
    expect(measurements.typeClear).toBe(true);
    expect(measurements.dragUnderBin).toBeLessThanOrEqual(1);
    expect(measurements.dragBesideArrow).toBeLessThanOrEqual(1);
    expect(measurements.center).toBeLessThanOrEqual(1);
    expect(measurements.overflow).toBeLessThanOrEqual(1);
  });
}

test('header controls share a vertical center and version is right aligned', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  const card = designer.locator('app-field-card').first();
  const centers = await card.evaluate((el) =>
    ['.field-type-label', '[aria-label="Delete field"]'].map((s) => {
      const r = el.querySelector(s)!.getBoundingClientRect();
      return r.y + r.height / 2;
    }),
  );
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await expect(designer.getByRole('textbox', { name: 'Version', exact: true })).toHaveCSS('text-align', 'right');
});

test('compact cards keep controls close and enabled trash icons themed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  const spacing = await card.evaluate((el) => {
    const cardRect = el.getBoundingClientRect();
    const header = el.querySelector('fieldset')!.getBoundingClientRect();
    const preview = el.querySelector('input[disabled]')!.getBoundingClientRect();
    const toggle = el.querySelector('.settings-toggle')!.getBoundingClientRect();
    return {
      top: header.top - cardRect.top,
      afterHeader: preview.top - header.bottom,
      belowPreview: cardRect.bottom - preview.bottom,
      toggleHeight: toggle.height,
    };
  });
  expect(spacing.top).toBeLessThanOrEqual(8);
  expect(spacing.afterHeader).toBeLessThanOrEqual(6);
  // The drag handle shares the chevron's row, so the row is as tall as the handle rather than the chevron.
  expect(spacing.belowPreview).toBeLessThanOrEqual(24);
  expect(spacing.toggleHeight).toBe(14);
  await designer.evaluate((el) => (el as HTMLElement).style.setProperty('--cedar-color-primary', 'rgb(91, 32, 124)'));
  await expect(card.getByRole('button', { name: 'Delete field' }).locator('svg')).toHaveCSS(
    'color',
    'rgb(91, 32, 124)',
  );
});

test('template header shows stored publication status beside the version', async ({ page }) => {
  const designer = await openDesigner(page);
  const status = designer.getByLabel('Publication status', { exact: true });
  await expect(status).toHaveText('Draft');
  // A template stored without a status is a draft, as the model library and Java read it.
  for (const [stored, label] of [
    ['bibo:published', 'Published'],
    ['bibo:draft', 'Draft'],
    [null, 'Draft'],
  ]) {
    await page.evaluate((value) => {
      const host = document.querySelector('cedar-embeddable-designer') as any;
      const template = structuredClone(host.currentTemplate);
      template['bibo:status'] = value;
      host.template = template;
    }, stored);
    await expect(status).toHaveText(label);
  }
});

test('field headers omit version and publication status', async ({ page }) => {
  const designer = await openDesigner(page);
  for (const [version, status] of [
    [null, null],
    ['1.2.0', null],
    [null, 'bibo:published'],
    ['1.2.0', 'bibo:draft'],
  ]) {
    await page.evaluate(
      ({ version, status }) => {
        const host = document.querySelector('cedar-embeddable-designer') as any;
        const template = structuredClone(host.currentTemplate);
        template.properties.Title['pav:version'] = version;
        template.properties.Title['bibo:status'] = status;
        host.template = template;
      },
      { version, status },
    );
    const identity = designer.locator('app-field-card').first().getByLabel('Field version and publication status');
    await expect(identity).toHaveCount(0);
  }
});

test('an unnamed template, element or field shows a line to write its name on, without moving it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const designer = await openDesigner(page);
  const resolve = (token: string) =>
    designer.evaluate((host, token) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      host.shadowRoot!.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, token);
  const warning = await resolve('--cedar-status-warning-text');
  const error = await resolve('--cedar-status-error-text');
  const primary = await resolve('--cedar-color-primary');
  const weight = (name: Locator) => name.evaluate((el) => getComputedStyle(el, '::placeholder').fontWeight);
  const underline = (name: Locator) => name.evaluate((el) => getComputedStyle(el).borderBottomColor);
  const line = (name: Locator) => name.evaluate((el) => getComputedStyle(el).backgroundImage);
  const height = (name: Locator) => name.evaluate((el) => el.getBoundingClientRect().height);

  // A template and an element use the header input's own underline: in the warning colour as a name
  // still to be written, primary while focused, and in the error colour once the name is reported
  // missing. Each placeholder takes the regular weight.
  const template = templateName(page);
  await expect(template).toHaveValue('');
  await expect.poll(() => underline(template)).toBe(warning);
  expect(await weight(template)).toBe('400');
  await template.focus();
  await expect.poll(() => underline(template)).toBe(primary);
  const unnamed = await height(template);
  await template.fill('Study');
  await template.blur();
  await expect.poll(() => underline(template)).toBe('rgba(0, 0, 0, 0)');
  expect(await height(template)).toBe(unnamed);

  await applyPreset(page, 'modular');
  await addElementFixture(page, designer.locator('app-container-editor').first());
  const element = designer.getByPlaceholder('Enter element name');
  await expect.poll(() => underline(element)).toBe('rgba(0, 0, 0, 0)');
  await element.fill('');
  await expect.poll(() => underline(element)).toBe(primary);
  await element.blur();
  await expect(element).toHaveAttribute('aria-invalid', 'true');
  await expect.poll(() => underline(element)).toBe(error);
  expect(await weight(element)).toBe('400');

  // A field name has no border, so its line is drawn inside the box. While the name has focus the
  // line is drawn in primary, as a template's or element's is, and no ring frames the name; once the
  // author moves on and the name is reported missing, the line returns in the error colour.
  const field = fieldName(page);
  expect(await line(field)).toBe('none');
  const named = await height(field);
  await field.fill('');
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS('outline-style', 'none');
  expect(await line(field)).toBe('none');
  await expect
    .poll(() => field.evaluate((el) => getComputedStyle(el).boxShadow))
    .toBe(`${primary} 0px -2px 0px 0px inset`);
  expect(await height(field)).toBe(named);
  await fieldName(page, 1).focus();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect.poll(() => line(field)).toBe(`linear-gradient(${error}, ${error})`);
  expect(await weight(field)).toBe('400');
});

for (const width of [1440, 768, 375]) {
  test(`text constraint inputs align without overflow at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    const card = designer.locator('app-field-card').first();
    await openSettings(card, 'Constraints');
    const fields = card.locator('.constraint-fields');
    const inputs = fields.locator('input');
    // The boxes below are read directly, with no waiting, so the inputs must be laid out first.
    await expect(inputs).toHaveCount(3);
    await expect(inputs.last()).toBeVisible();
    const boxes = await inputs.evaluateAll((nodes) =>
      nodes.map((node) => {
        const r = node.getBoundingClientRect();
        return { x: r.x, y: r.y, right: r.right };
      }),
    );
    expect(boxes).toHaveLength(3);
    const bounds = await fields.boundingBox();
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(bounds!.x);
      expect(box.right).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    }
    if (bounds!.width > 400) {
      expect(Math.max(...boxes.map((b) => b.y)) - Math.min(...boxes.map((b) => b.y))).toBeLessThan(1);
    } else {
      expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
      expect(boxes[2].y).toBeGreaterThan(boxes[1].y);
    }
  });
}
