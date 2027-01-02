import { test, expect } from '@playwright/test';
import {
  openSettings,
  openDesigner,
  currentTemplate,
  applyPreset,
  addElementFixture,
  recordListScrolling,
  paletteAtRest,
} from './support';

test('authors occurrence limits and rejects an inverted range', async ({ page }) => {
  await openDesigner(page);
  const card = page.locator('app-field-card').first();
  const settings = card.locator('app-field-settings');
  const configuration = await openSettings(card, 'Configuration');
  await expect(configuration.getByLabel('Minimum', { exact: true })).toBeDisabled();
  await configuration.getByRole('checkbox', { name: 'Allow multiple', exact: true }).check();
  await settings.getByLabel('Minimum', { exact: true }).fill('2');
  await settings.getByLabel('Maximum', { exact: true }).fill('5');
  await expect.poll(async () => ((await currentTemplate(page)).properties as any).Title.minItems).toBe(2);
  await expect.poll(async () => ((await currentTemplate(page)).properties as any).Title.maxItems).toBe(5);
  await settings.getByLabel('Minimum', { exact: true }).fill('8');
  await expect(settings.getByRole('alert')).toContainText('the minimum cannot be greater than the maximum');
  await expect(settings.getByRole('alert')).toHaveCSS('font-size', '12px');
  expect(((await currentTemplate(page)).properties as any).Title.minItems).toBe(2);
  const display = await openSettings(card, 'Presentation');
  await display.getByLabel('Field name', { exact: true }).fill('Immediate label');
  await expect(display.getByRole('alert')).toHaveCount(0);
  await openSettings(card, 'Configuration');
  await expect(settings.getByLabel('Minimum', { exact: true })).toHaveValue('8');
  await expect(settings.getByRole('alert')).toContainText('the minimum cannot be greater than the maximum');
  await settings.getByLabel('Maximum', { exact: true }).fill('10');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => ((await currentTemplate(page)).properties as any).Title.minItems).toBe(8);
});

test('a refused minimum says so under the bounds, for a field and for an element', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const field = await openSettings(page.locator('#field-card-1'), 'Configuration');
  const card = designer.locator('app-element-card').first();
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  const element = card.getByRole('tabpanel', { name: 'Configuration', exact: true });
  for (const panel of [field, element]) {
    const minimum = panel.getByLabel('Minimum', { exact: true });
    const key = panel.getByLabel('Key', { exact: true });
    const allow = panel.getByRole('checkbox', { name: 'Allow multiple', exact: true });
    if (!(await allow.isChecked())) await allow.check();
    await panel.getByLabel('Maximum', { exact: true }).fill('5');
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(minimum).not.toHaveAttribute('aria-describedby');
    await minimum.fill('8');
    const message = panel.getByRole('alert');
    await expect(message).toHaveCount(1);
    await expect(message).toContainText('the minimum cannot be greater than the maximum');
    await expect(minimum).toHaveAccessibleDescription(/the minimum cannot be greater than the maximum/);
    const box = async (item: typeof message) => (await item.boundingBox())!;
    const [said, bounds, property] = [
      await box(message),
      await box(minimum),
      await box(panel.getByText('Property IRI', { exact: true })),
    ];
    // It starts where the boxes do, close under them, and the key keeps its place beside them.
    const inset = await message.evaluate((element) => {
      const style = getComputedStyle(element);
      return parseFloat(style.borderInlineStartWidth) + parseFloat(style.paddingInlineStart);
    });
    expect(Math.abs(said.x + inset - bounds.x)).toBeLessThanOrEqual(1);
    expect(said.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
    expect(said.y - (bounds.y + bounds.height)).toBeLessThanOrEqual(12);
    expect(said.y + said.height).toBeLessThanOrEqual(property.y);
    expect((await box(key)).y).toBeCloseTo(bounds.y, 0);
    await panel.getByLabel('Maximum', { exact: true }).fill('10');
    await expect(panel.getByRole('alert')).toHaveCount(0);
  }
});

test('Configuration sets the display name and a wider description, the requirement beside Hidden, the key beside the bounds below Allow multiple, and the property IRI last', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await openDesigner(page);
  const panel = await openSettings(page.locator('#field-card-1'), 'Configuration');
  const box = async (label: string, checkbox = false) =>
    (await (
      checkbox ? panel.getByRole('checkbox', { name: label, exact: true }) : panel.getByLabel(label, { exact: true })
    ).boundingBox())!;
  const name = await box('Display name');
  const description = await box('Display description');
  const requirement = await box('Requirement');
  const hidden = await box('Hidden', true);
  const multiple = await box('Allow multiple', true);
  const key = await box('Key');
  const minimum = await box('Minimum');
  const maximum = await box('Maximum');
  const property = (await panel.getByText('Property IRI', { exact: true }).boundingBox())!;
  // The display name and the wider display description share the first row.
  expect(description.y).toBeCloseTo(name.y, 0);
  expect(name.x).toBeLessThan(description.x);
  expect(description.width).toBeGreaterThan(name.width * 1.5);
  // The requirement, without a heading of its own, leads the row Hidden shares.
  expect(requirement.y).toBeGreaterThan(name.y + name.height);
  expect(Math.abs(requirement.y + requirement.height / 2 - (hidden.y + hidden.height / 2))).toBeLessThanOrEqual(2);
  expect(requirement.x).toBeLessThan(hidden.x);
  // Placing a field beside the one before it is not offered: nothing that shows a form does it.
  await expect(panel.getByRole('checkbox', { name: 'Continue previous line' })).toHaveCount(0);
  await expect(panel.getByText('Requirement', { exact: true })).toHaveCount(0);
  // Allow multiple stands over the bounds it enables, so the key shares their row.
  expect(multiple.y).toBeGreaterThan(requirement.y + requirement.height);
  expect(Math.abs(multiple.x - minimum.x)).toBeLessThanOrEqual(1);
  expect(key.y).toBeGreaterThan(multiple.y + multiple.height);
  expect(minimum.y).toBeCloseTo(key.y, 0);
  expect(maximum.y).toBeCloseTo(key.y, 0);
  expect(key.x).toBeLessThan(minimum.x);
  expect(minimum.x).toBeLessThan(maximum.x);
  // The property IRI comes last.
  expect(property.y).toBeGreaterThan(key.y + key.height);
});

test('an element Configuration sets its display name and description, its key beside the bounds below Allow multiple, and its property IRI last', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const card = designer.locator('app-element-card').first();
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  const panel = card.getByRole('tabpanel', { name: 'Configuration', exact: true });
  const box = async (label: string) => (await panel.getByLabel(label, { exact: true }).boundingBox())!;
  const name = await box('Display name');
  const description = await box('Display description');
  const multiple = await box('Allow multiple');
  const key = await box('Key');
  const minimum = await box('Minimum');
  const maximum = await box('Maximum');
  const property = (await panel.getByText('Property IRI', { exact: true }).boundingBox())!;
  expect(description.y).toBeCloseTo(name.y, 0);
  expect(description.width).toBeGreaterThan(name.width * 1.5);
  expect(multiple.y).toBeGreaterThan(name.y + name.height);
  expect(Math.abs(multiple.x - minimum.x)).toBeLessThanOrEqual(1);
  expect(key.y).toBeGreaterThan(multiple.y + multiple.height);
  expect(minimum.y).toBeCloseTo(key.y, 0);
  expect(maximum.y).toBeCloseTo(key.y, 0);
  expect(property.y).toBeGreaterThan(key.y + key.height);
  // The element arrived with a description of its own, so its display description is its parent's alone.
  await panel.getByLabel('Display description', { exact: true }).fill('Shown help');
  await card.getByRole('tab', { name: 'Presentation', exact: true }).click();
  await expect(
    card
      .getByRole('tabpanel', { name: 'Presentation', exact: true })
      .getByLabel('Element description', { exact: true }),
  ).toHaveValue('');
});

test('writes the display name, description and Hidden', async ({ page }) => {
  await openDesigner(page);
  const section = await openSettings(page.locator('#field-card-1'), 'Presentation');
  await expect(section.getByLabel('Hidden', { exact: true })).toHaveCount(0);
  const configuration = await openSettings(page.locator('#field-card-1'), 'Configuration');
  await configuration.getByLabel('Display name', { exact: true }).fill('Shown title');
  await configuration.getByLabel('Display description', { exact: true }).fill('Shown help');
  await configuration.getByLabel('Hidden', { exact: true }).check();
  // A named field's display name and description are its parent's, so they leave its own alone.
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title)
    .toMatchObject({ 'schema:name': 'Title', 'schema:description': '' });
  await expect
    .poll(async () => (await currentTemplate(page))._ui)
    .toMatchObject({ propertyLabels: { Title: 'Shown title' }, propertyDescriptions: { Title: 'Shown help' } });
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title._ui)
    .toMatchObject({ hidden: true });
});

test('authors recommended fields without marking them required', async ({ page }) => {
  await openDesigner(page);
  const configuration = await openSettings(page.locator('#field-card-1'), 'Configuration');
  const requirement = configuration.getByLabel('Requirement', { exact: true });
  await requirement.selectOption('recommended');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title._valueConstraints)
    .toMatchObject({ recommendedValue: true, requiredValue: false });
  await requirement.selectOption('required');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title._valueConstraints)
    .toMatchObject({ requiredValue: true });
  expect(((await currentTemplate(page)).properties as any).Title._valueConstraints.recommendedValue).toBeUndefined();
});

test('authors text constraints and rejects invalid patterns', async ({ page }) => {
  await openDesigner(page);
  const section = await openSettings(page.locator('app-field-card').first(), 'Constraint');
  await section.getByLabel('Minimum length').fill('2');
  await section.getByLabel('Maximum length').fill('8');
  await section.getByLabel('Regular expression').fill('^[A-Z]+$');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title._valueConstraints)
    .toMatchObject({ minLength: 2, maxLength: 8, regex: '^[A-Z]+$' });
  await section.getByLabel('Regular expression').fill('[');
  await expect(section.getByRole('alert')).toBeVisible();
});

test('authors numeric datatype bounds precision and units', async ({ page }) => {
  await openDesigner(page);
  const card = page.locator('app-field-card').first();
  await loadFieldFixture(page, 'numeric');
  const section = await openSettings(card, 'Constraint');
  await section.getByLabel('Datatype', { exact: true }).selectOption('xsd:int');
  await section.getByLabel('Minimum value').fill('1');
  await section.getByLabel('Maximum value').fill('12');
  await section.getByLabel('Decimal places').fill('0');
  await section.getByLabel('Unit of measure').fill('mg');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Title._valueConstraints)
    .toMatchObject({ numberType: 'xsd:int', minValue: 1, maxValue: 12, decimalPlace: 0, unitOfMeasure: 'mg' });
});

test('authors datetime precision timezone and time format', async ({ page }) => {
  await openDesigner(page);
  const card = page.locator('#field-card-3');
  const section = await openSettings(card, 'Constraint');
  await section.getByLabel('Temporal type').selectOption('xsd:dateTime');
  await section.getByLabel('Granularity').selectOption('second');
  await section.getByLabel('Time format').selectOption('12h');
  await section.getByLabel('Show timezone').check();
  await expect
    .poll(
      async () => ((await currentTemplate(page)).properties as any)['Publication Date']._valueConstraints.temporalType,
    )
    .toBe('xsd:dateTime');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any)['Publication Date'])
    .toMatchObject({
      _valueConstraints: { temporalGranularity: 'second', timezoneEnabled: true },
      _ui: { inputTimeFormat: '12h' },
    });
  await expect(card.locator('.field-type-label').filter({ hasText: 'Date and time' })).toBeVisible();
  await section.getByLabel('Temporal type').selectOption('xsd:time');
  await expect(section.getByLabel('Granularity').locator('option')).toHaveText([
    'Hour',
    'Minute',
    'Second',
    'Fractional second',
  ]);
});

test('authors media dimensions and multiline rich text', async ({ page }) => {
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await designer
    .getByRole('button', { name: /^Add field$/ })
    .last()
    .click();
  await designer.locator('app-field-type-picker').getByRole('button', { name: 'Image', exact: true }).click();
  await expect(designer.locator('app-field-card')).toHaveCount(4);
  const card = designer.locator('app-field-card').last();
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Picture');
  const section = await openSettings(card, 'Content');
  await section.getByLabel('Width').fill('640');
  await expect.poll(async () => ((await currentTemplate(page)).properties as any).Picture._ui._size?.width).toBe(640);
  await section.getByLabel('Height').fill('360');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any).Picture._ui._size)
    .toEqual({ width: 640, height: 360 });
  await designer
    .getByRole('button', { name: /^Add field$/ })
    .last()
    .click();
  await designer.locator('app-field-type-picker').getByRole('button', { name: 'Rich Text', exact: true }).click();
  await expect(designer.locator('app-field-card')).toHaveCount(5);
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Rich content');
  await openSettings(card, 'Content');
  await expect(card.getByRole('tab').first()).toHaveText('Configuration');
  await expect(card.getByRole('tab').nth(1)).toHaveText('Presentation');
  await card.getByRole('textbox', { name: 'Content', exact: true }).fill('<p>First</p>\n<p>Second</p>');
  await expect
    .poll(async () => ((await currentTemplate(page)).properties as any)['Rich content']._ui._content)
    .toBe('<p>First</p>\n<p>Second</p>');
});

async function loadFieldFixture(page: import('@playwright/test').Page, inputType: string) {
  await page.evaluate((inputType) => {
    const designer = document.querySelector('cedar-embeddable-designer') as any;
    const template = structuredClone(designer.currentTemplate);
    template.properties.Title._ui = { inputType };
    template.properties.Title._valueConstraints = inputType === 'numeric' ? { numberType: 'xsd:decimal' } : {};
    designer.artifact = template;
  }, inputType);
}

test('one Temporal palette entry supports date, time and date-time without changing field identity', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  await recordListScrolling(designer);
  await designer
    .getByRole('button', { name: /^Add field$/ })
    .last()
    .click();
  const picker = designer.locator('app-field-type-picker');
  await expect(picker.getByRole('button', { name: 'Temporal', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('button', { name: /^(Date|Time|Date and time)$/ })).toHaveCount(0);
  await paletteAtRest(designer);
  await picker.getByRole('button', { name: 'Temporal', exact: true }).click();
  await designer.locator('[aria-label="Enter field name"]:focus').fill('Temporal');
  await expect(designer.locator('app-field-card')).toHaveCount(4);
  const card = designer.locator('app-field-card').last();
  const settings = await openSettings(card, 'Constraint');
  const original = ((await currentTemplate(page)).properties as any).Temporal['@id'];
  for (const [type, preview] of [
    ['xsd:time', 'Time'],
    ['xsd:dateTime', 'Date and time'],
    ['xsd:date', 'Date'],
  ]) {
    await settings.getByLabel('Temporal type', { exact: true }).selectOption(type);
    await expect(card.getByPlaceholder(preview, { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const field = ((await currentTemplate(page)).properties as any).Temporal;
        return [field['@id'], field._valueConstraints.temporalType];
      })
      .toEqual([original, type]);
  }
});

test('metadata keys are editable and unique within their parent while names and labels may repeat', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  const cards = designer.locator('app-field-card');
  const first = cards.nth(0);
  const second = cards.nth(1);
  await first.getByLabel('Enter field name', { exact: true }).fill('Repeated');
  await second.getByLabel('Enter field name', { exact: true }).fill('Repeated');
  const display = await openSettings(first, 'Presentation');
  await expect(display.getByLabel('Preferred name', { exact: true })).toHaveCount(0);
  // The fields have names, so their headers wrote only the names their parent shows.
  await expect(display.getByLabel('Field name', { exact: true })).toHaveValue('Title');
  await display.getByLabel('Field name', { exact: true }).fill('Same label');
  const otherDisplay = await openSettings(second, 'Presentation');
  await otherDisplay.getByLabel('Field name', { exact: true }).fill('Same label');
  const configuration = await openSettings(first, 'Configuration');
  await expect(configuration.getByLabel('Key', { exact: true })).toHaveValue('Title');
  await configuration.getByLabel('Key', { exact: true }).fill('subject');
  const otherConfiguration = await openSettings(second, 'Configuration');
  const key = otherConfiguration.getByLabel('Key', { exact: true });
  await key.fill('subject');
  await expect(otherConfiguration.getByRole('alert')).toContainText('already uses this key');
  await key.fill('');
  await expect(otherConfiguration.getByRole('alert')).toContainText('Key is required');
  await key.fill('category');
  await expect(otherConfiguration.getByRole('alert')).toHaveCount(0);
  const metadata = await openSettings(second, 'Metadata');
  await expect(metadata.getByLabel('Key', { exact: true })).toHaveCount(0);
  const saved = await currentTemplate(page);
  for (const key of ['subject', 'category']) {
    expect((saved.properties as any)[key]['schema:name']).toBe('Same label');
    expect((saved.properties as any)[key]['skos:prefLabel']).toBeUndefined();
    expect((saved._ui as any).propertyLabels[key]).toBe('Repeated');
  }
});

test("a named field's header and Configuration edit its display name, and Presentation its own", async ({ page }) => {
  const designer = await openDesigner(page);
  const card = () => designer.locator('app-field-card').first();
  const header = () => card().getByRole('textbox', { name: 'Enter field name', exact: true });
  let display = await openSettings(card(), 'Presentation');
  await expect(display.getByLabel('Field name', { exact: true })).toHaveValue('Title');
  await expect(display.getByLabel('Field name', { exact: true })).toHaveAttribute('placeholder', 'Field name');
  // The parent shows the field by its own name, so a rename from Presentation shows in the header.
  await display.getByLabel('Field name', { exact: true }).fill('Heading');
  await expect(header()).toHaveValue('Heading');

  // A parent label repeating the name is the writer's filler, not a second name.
  const artifact = await currentTemplate(page);
  expect((artifact._ui as any).propertyLabels.Title).toBe('Heading');
  (artifact._ui as any).propertyLabels.Title = 'Study title';
  await page.evaluate((value) => {
    (document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object }).artifact = value;
  }, artifact);
  // An authored display name is the parent's: the header and Configuration show and edit it, and the
  // Presentation tab keeps the field's own name.
  const configuration = await openSettings(card(), 'Configuration');
  await expect(configuration.getByLabel('Display name', { exact: true })).toHaveValue('Study title');
  await expect(header()).toHaveValue('Study title');
  await configuration.getByLabel('Display name', { exact: true }).fill('Study heading');
  await expect(header()).toHaveValue('Study heading');
  display = await openSettings(card(), 'Presentation');
  await expect(display.getByLabel('Field name', { exact: true })).toHaveValue('Heading');
  await display.getByLabel('Field name', { exact: true }).fill('Own heading');
  await expect(header()).toHaveValue('Study heading');
  // The field has a name, so its header edits only the name its parent shows.
  await header().fill('Shown heading');
  await expect(display.getByLabel('Field name', { exact: true })).toHaveValue('Own heading');
  await expect
    .poll(async () => (await currentTemplate(page))._ui)
    .toMatchObject({ propertyLabels: { Title: 'Shown heading' } });
  expect(((await currentTemplate(page)).properties as any).Title['schema:name']).toBe('Own heading');
});
