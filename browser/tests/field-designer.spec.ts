import { FIELD_TYPES } from '../../src/app/core/models/types';
import { test, expect, type Page } from '@playwright/test';
import type { CedarEmbeddableFieldDesignerElement } from '../../src/app/ced-public-api';

declare global {
  interface Window {
    fieldEvents: { type: string; detail: unknown }[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/field-host.html');
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            typeof (document.getElementById('field') as CedarEmbeddableFieldDesignerElement)?.newArtifact ===
            'function',
        ),
      { timeout: 30_000 },
    )
    .toBeTruthy();
});

test('opens the shared field picker in a dialog, supports cancel and keeps invalid saves blocked', async ({ page }) => {
  const picker = page.getByRole('dialog', { name: 'Choose field type', exact: true });
  await expect(picker.locator('app-field-type-picker')).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Text', exact: true }).locator('app-icon')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose field type', exact: true }).click();
  await picker.getByRole('button', { name: 'Number', exact: true }).click();
  await expect(picker).toHaveCount(0);
  const name = page.getByRole('textbox', { name: 'Enter field name', exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('.validation-summary')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave))
    .toBe(false);
  await name.press('Tab');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  const summary = page.locator('.validation-summary');
  await expect(summary.locator('summary')).toHaveText('1 error — fix before saving');
  expect((await summary.boundingBox())!.y).toBeLessThan((await name.boundingBox())!.y);
  await summary.locator('summary').click();
  await summary.getByRole('button', { name: /Field name is required/ }).click();
  await expect(name).toBeFocused();
  await name.fill('Named number');
  await expect(summary).toHaveCount(0);
});

test('says how to start when the chooser is closed, and shows the field as its author will see it', async ({
  page,
}) => {
  const picker = page.getByRole('dialog', { name: 'Choose field type', exact: true });
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(
    page.getByText('A field starts with its type, such as text, a date or a list of choices.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Preview', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose field type', exact: true }).click();
  await picker.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Beach');
  const open = page.getByRole('button', { name: 'Open Preview', exact: true });
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('app-cee-preview')).toHaveCount(0);
  await open.click();
  const preview = page.locator('app-cee-preview');
  await expect(preview).toBeVisible();
  // Beside the field where both fit, and under it where they do not.
  const card = page.locator('app-field-card');
  const boxes = async () => [(await card.boundingBox())!, (await preview.boundingBox())!];
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect
    .poll(async () => {
      const [field, form] = await boxes();
      return form.x >= field.x + field.width;
    })
    .toBe(true);
  await page.setViewportSize({ width: 600, height: 900 });
  await expect
    .poll(async () => {
      const [field, form] = await boxes();
      return form.y >= field.y + field.height;
    })
    .toBe(true);
  await page.getByRole('button', { name: 'Close Preview', exact: true }).click();
  await expect(preview).toHaveCount(0);
});

test('puts the author in the name box when a host asks', async ({ page }) => {
  await page
    .getByRole('dialog', { name: 'Choose field type', exact: true })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const name = page.getByRole('textbox', { name: 'Enter field name', exact: true });
  await expect(name).toBeFocused();
  await name.blur();
  await page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).focusName());
  await expect(name).toBeFocused();
});

test('keeps the summary at the top of the window while the page scrolls the field', async ({ page }) => {
  // Short enough that the field's settings run past the bottom of the window.
  await page.setViewportSize({ width: 1000, height: 420 });
  await page
    .getByRole('dialog', { name: 'Choose field type', exact: true })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).press('Tab');
  const summary = page.locator('.validation-summary');
  await expect(summary).toBeVisible();
  await page.mouse.move(500, 380);
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(Math.round((await summary.boundingBox())!.y)).toBe(0);
  await expect(summary.locator('summary')).toBeInViewport();
});

for (const [label, type] of [
  ['Text', 'textfield'],
  ['Paragraph', 'textarea'],
  ['Number', 'numeric'],
  ['Temporal', 'temporal'],
  ['Boolean', 'boolean'],
  ['Duration', 'duration'],
  ['Email', 'email'],
  ['Link', 'link'],
  ['Phone', 'phone-number'],
  ['Controlled Terms', 'textfield'],
]) {
  test(`creates and reopens a ${label} field through the public component`, async ({ page }) => {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Presentation', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Metadata', exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill(`My ${label}`);
    if (label === 'Controlled Terms') {
      // Nothing can store it until it states a source, which this host then supplies.
      await page.keyboard.press('Tab');
      await expect(page.locator('.validation-summary summary')).toHaveText('1 error — fix before saving');
      await expect(page.locator('.validation-summary li')).toHaveText([
        'My Controlled Terms: No source of terms has been chosen.',
      ]);
      await page.evaluate(() => {
        const field = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
        expectBlocked(field.canSave);
        const artifact = structuredClone(field.currentArtifact) as any;
        artifact._valueConstraints.ontologies = [
          { uri: 'https://data.bioontology.org/ontologies/DOID', acronym: 'DOID', name: 'Human Disease Ontology' },
        ];
        field.loadArtifact(artifact);
        function expectBlocked(canSave: boolean): void {
          if (canSave) throw new Error('A field with no source of terms can be saved');
        }
      });
      await expect(page.locator('.validation-summary')).toHaveCount(0);
    }
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
      )
      .toBe(true);
    const artifact = await page.evaluate(
      () => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).currentArtifact!,
    );
    expect(artifact['schema:name']).toBe(`My ${label}`);
    expect((artifact['_ui'] as Record<string, unknown>).inputType).toBe(type);
    await page.evaluate(
      (artifact) => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).loadArtifact(artifact),
      artifact,
    );
    await expect(page.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveValue(`My ${label}`);
    await expect(page.getByRole('tab', { name: 'Presentation', exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).isDirty),
      )
      .toBe(false);
    await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Edited again');
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).isDirty),
      )
      .toBe(true);
  });
}

// A name is a label, not a key, so a field may be named as a reserved key and still be saved and reopened.
for (const name of ['@id', 'schema:name', '__proto__']) {
  test(`saves and reopens a field named ${name}`, async ({ page }) => {
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Enter field name', exact: true });
    await input.fill(name);
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
      )
      .toBe(true);
    const artifact = await page.evaluate(
      () => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).currentArtifact!,
    );
    expect(artifact['schema:name']).toBe(name);
    await page.evaluate(
      (artifact) => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).loadArtifact(artifact),
      artifact,
    );
    await expect(input).toHaveValue(name);
    expect(
      await page.evaluate(
        () => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).currentArtifact,
      ),
    ).toEqual(artifact);
  });
}

test('preserves a manual collapse during edits and opens settings for the next field', async ({ page }) => {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse field settings' }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Collapsed field');
  await expect(page.getByRole('tab', { name: 'Presentation', exact: true })).toBeHidden();
  await page.evaluate(() =>
    (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).newArtifact('number'),
  );
  await expect(page.getByRole('tab', { name: 'Presentation', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Constraint', exact: true })).toBeVisible();
});

test('hides placement controls, uses shadow styles and emits current artifacts', async ({ page }) => {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Reusable text');
  await expect(page.getByRole('combobox', { name: 'Requirement' })).toHaveCount(0);
  await expect(page.getByText('Allow multiple', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Collapse field settings' })).toBeVisible();
  // The field has no parent, so nothing places it: no Configuration, no display name. Its own name is
  // its definition's, and the Presentation tab offers it.
  await expect(page.getByRole('tab', { name: 'Configuration' })).toHaveCount(0);
  await expect(page.getByLabel('Display name', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Field name', { exact: true })).toHaveValue('Reusable text');
  await page.getByRole('tab', { name: 'Metadata', exact: true }).click();
  await expect(page.getByText('Property IRI', { exact: true })).toHaveCount(0);
  const background = await page
    .getByRole('textbox', { name: 'Enter field name', exact: true })
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(background).not.toBe('rgb(255, 105, 180)');
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.fieldEvents
          .filter((e) => e.type === 'artifactChange')
          .map((e) => (e.detail as Record<string, unknown>)['schema:name'])
          .includes('Reusable text'),
      ),
    )
    .toBe(true);
});

test('isolates two instances and enforces host read-only state', async ({ page }) => {
  await page.evaluate(() => {
    const a = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
    a.newArtifact('text');
    const b = document.createElement('cedar-embeddable-field-designer') as CedarEmbeddableFieldDesignerElement;
    b.id = 'second';
    document.body.append(b);
    b.newArtifact('number');
  });
  await page.locator('#field').getByRole('textbox', { name: 'Enter field name', exact: true }).fill('First');
  await page.locator('#second').getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Second');
  await page.evaluate(() => {
    (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).readOnly = true;
  });
  await expect(page.locator('#field').getByRole('textbox', { name: 'Enter field name', exact: true })).toBeDisabled();
  await expect(page.locator('#second').getByRole('textbox', { name: 'Enter field name', exact: true })).toBeEnabled();
  await page.evaluate(() => {
    (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).readOnly = false;
  });
  await expect(page.locator('#field').getByRole('textbox', { name: 'Enter field name', exact: true })).toBeEnabled();
});

test('a published standalone field is read only and states no notice of its own', async ({ page }) => {
  await page.evaluate(() => {
    const designer = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
    designer.newArtifact('text');
  });
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Published text');
  await page.evaluate(() => {
    const designer = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
    designer.loadArtifact({ ...(designer.currentArtifact as object), 'bibo:status': 'bibo:published' });
  });
  // Nothing places a field designed on its own, and the host says why it is read only.
  await expect(page.getByRole('textbox', { name: 'Enter field name', exact: true })).toBeDisabled();
  // The element's live region is a status too, and says nothing until something is announced.
  await expect(page.locator('#field').getByRole('status').filter({ hasText: /\S/ })).toHaveCount(0);
});

test('keeps invalid numeric settings dirty and unsaveable until corrected', async ({ page }) => {
  await page.getByRole('button', { name: 'Number', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Measured value');
  await page.evaluate(() => {
    const field = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
    field.loadArtifact(field.currentArtifact!);
  });
  await expect(page.getByRole('tab', { name: 'Constraint', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Constraint', exact: true }).click();
  await page.getByLabel('Minimum value', { exact: true }).fill('10');
  await page.evaluate(() => document.body.style.setProperty('--cedar-control-error', '#993311'));
  await page.getByLabel('Maximum value', { exact: true }).fill('5');
  await expect(page.getByRole('alert').first()).toHaveCSS('color', 'rgb(153, 51, 17)');
  const summary = page.locator('.validation-summary');
  await expect(summary).toBeVisible();
  await page.getByRole('tab', { name: 'Presentation', exact: true }).click();
  await summary.locator('summary').click();
  await summary.getByRole('button').first().click();
  await expect(page.getByRole('tab', { name: 'Constraint', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave))
    .toBe(false);
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).isDirty))
    .toBe(true);
  await expect(page.getByLabel('Maximum value', { exact: true })).toHaveValue('5');
  await page.getByLabel('Maximum value', { exact: true }).fill('15');
  await expect(summary).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave))
    .toBe(true);
  const constraints = await page.evaluate(
    () =>
      (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).currentArtifact!['_valueConstraints'],
  );
  expect(constraints).toMatchObject({ minValue: 10, maxValue: 15 });
});

test('standalone fields cannot be saved with an empty or whitespace name', async ({ page }) => {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Enter field name', exact: true });
  for (const blank of ['', '   ']) {
    await name.fill(blank);
    await name.blur();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Field name is required.', { exact: true }).first()).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
      )
      .toBe(false);
  }
  await name.fill('Named field');
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave))
    .toBe(true);
});

for (const type of Object.keys(FIELD_TYPES)) {
  test(`new ${type} field shows no errors before interaction`, async ({ page }) => {
    await page.evaluate(
      (type) => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).newArtifact(type as never),
      type,
    );
    const name = page.getByRole('textbox', { name: 'Enter field name', exact: true });
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('.validation-summary, .validation-badge, .ced-field-error:visible')).toHaveCount(0);
    expect(
      await page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
    ).toBe(false);
  });
}
for (const label of ['Multiple Choice', 'Checkboxes']) {
  test(`${label} starter option waits until naming finishes, then reports and recovers`, async ({ page }) => {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Choice');
    // While the name is still being typed, the blank starter option blocks saving without an error.
    await expect(page.locator('.validation-summary')).toHaveCount(0);
    expect(
      await page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
    ).toBe(false);
    // Leaving the name finishes it, so the option must now explain why saving is blocked.
    await page.getByRole('tab', { name: 'Constraint', exact: true }).click();
    const option = page.getByLabel('Option 1', { exact: true });
    await expect(option).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.validation-summary')).toBeVisible();
    await option.fill('First');
    await expect(page.locator('.validation-summary')).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).canSave),
      )
      .toBe(true);
  });
}

/**
 * A select whose options are drawn after it shows the option the field holds. Bound by the select's
 * own value, it found no option yet and fell back to its first: Year for a new date, whose
 * definition holds Day, and Unrestricted for a duration range after a redraw.
 */
async function fieldConstraints(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(
    () =>
      (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).currentArtifact?.[
        '_valueConstraints'
      ] as Record<string, unknown>,
  );
}

/** Leave the Constraint tab and return, reload the field as saved, and lock and unlock it. */
async function redrawConstraints(page: Page): Promise<void> {
  const constraint = page.getByRole('tab', { name: 'Constraint', exact: true });
  await page.getByRole('tab', { name: 'Presentation', exact: true }).click();
  await constraint.click();
  await page.evaluate(() => {
    const field = document.getElementById('field') as CedarEmbeddableFieldDesignerElement;
    field.loadArtifact(field.currentArtifact!);
  });
  await expect(constraint).toBeVisible();
  await constraint.click();
  for (const readOnly of [true, false]) {
    await page.evaluate((readOnly) => {
      (document.getElementById('field') as CedarEmbeddableFieldDesignerElement).readOnly = readOnly;
    }, readOnly);
  }
}

test('a new Temporal field shows the precision it holds, and keeps a chosen one through redraws', async ({ page }) => {
  await page.getByRole('button', { name: 'Temporal', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Visit date');
  await page.getByRole('tab', { name: 'Constraint', exact: true }).click();
  const granularity = page.getByLabel('Granularity', { exact: true });
  await expect(granularity.locator('option').first()).toHaveAttribute('value', 'year');
  await expect.poll(async () => (await fieldConstraints(page))?.['temporalGranularity']).toBe('day');
  await expect(granularity).toHaveValue('day');

  await granularity.selectOption('month');
  await expect.poll(async () => (await fieldConstraints(page))['temporalGranularity']).toBe('month');
  await redrawConstraints(page);
  await expect(granularity).toHaveValue('month');
  expect((await fieldConstraints(page))['temporalGranularity']).toBe('month');
});

test('a Duration field shows its granularity range as held after edits and redraws', async ({ page }) => {
  await page.getByRole('button', { name: 'Duration', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Window');
  await page.getByRole('tab', { name: 'Constraint', exact: true }).click();
  const coarsest = page.getByLabel('Coarsest granularity', { exact: true });
  const finest = page.getByLabel('Finest granularity', { exact: true });
  await expect(coarsest).toHaveValue('');
  await coarsest.selectOption('day');
  await finest.selectOption('hour');
  await expect
    .poll(async () => fieldConstraints(page))
    .toMatchObject({ coarsestGranularity: 'day', finestGranularity: 'hour' });
  await redrawConstraints(page);
  await expect(coarsest).toHaveValue('day');
  await expect(finest).toHaveValue('hour');
  expect(await fieldConstraints(page)).toMatchObject({ coarsestGranularity: 'day', finestGranularity: 'hour' });
});
