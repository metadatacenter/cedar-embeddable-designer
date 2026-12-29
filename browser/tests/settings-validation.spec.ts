import { expect, test } from '@playwright/test';
import {
  clickCentred,
  openDesigner,
  openSettings,
  currentTemplate,
  child,
  applyPreset,
  addElementFixture,
} from './support';
import type { CedarEmbeddableDesignerElement } from '../../src/app/ced-public-api';

const report = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).validate(),
  );

for (const width of [1280, 375]) {
  for (const origin of ['draft', 'imported']) {
    test(`invalid pattern ${origin} at ${width}: summary focuses the pattern and correction preserves other settings`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      const designer = await openDesigner(page, '?cee=stub');
      await designer.getByLabel('Template name', { exact: true }).fill('Pattern study');
      const source = await currentTemplate(page);
      child(source, 'Title')._valueConstraints = {
        ...(child(source, 'Title')._valueConstraints as Record<string, unknown>),
        minLength: 2,
        maxLength: 8,
        regex: origin === 'imported' ? '[' : '^[A-Z]+$',
      };
      await designer.evaluate(
        (element: CedarEmbeddableDesignerElement, artifact) => element.loadArtifact(artifact as never),
        source,
      );
      const card = designer.locator('app-field-card').first();
      const panel = await openSettings(card, 'Constraint');
      const pattern = panel.locator('input[name=regex]');
      if (origin === 'draft') await pattern.fill('[');
      await expect.poll(async () => (await report(page)).canSave).toBe(false);
      await expect
        .poll(async () => (await report(page)).issues)
        .toMatchObject([{ setting: 'regex', source: origin === 'draft' ? 'draft' : 'model' }]);
      await expect(panel.getByRole('alert')).toHaveText(
        'The regular expression is incomplete or invalid. Check its brackets, parentheses and escape characters, or clear it to remove the pattern constraint.',
      );
      await openSettings(card, 'Presentation');
      const summary = designer.locator('.validation-summary');
      await summary.locator('summary').focus();
      await page.keyboard.press('Enter');
      await summary.getByRole('button').focus();
      await page.keyboard.press('Enter');
      await expect(pattern).toBeFocused();
      await expect(pattern).toHaveValue('[');
      await pattern.fill('^[a-z]+$');
      await expect.poll(async () => (await report(page)).canSave).toBe(true);
      await expect(summary).toHaveCount(0);
      const corrected = structuredClone(source);
      (child(corrected, 'Title')._valueConstraints as Record<string, unknown>).regex = '^[a-z]+$';
      expect(await currentTemplate(page)).toEqual(corrected);
    });
  }
}

async function addNamedField(designer: import('@playwright/test').Locator) {
  await designer.getByRole('button', { name: 'Add field', exact: true }).first().click();
  await designer.getByRole('button', { name: 'Text', exact: true }).click();
  const id = await designer
    .locator('[aria-label="Enter field name"]:focus')
    .evaluate((input) => input.closest('[id^=field-card-]')!.id);
  const card = designer.locator('#' + id).locator('app-field-card');
  await card.getByLabel('Enter field name', { exact: true }).fill('Study title');
  return card;
}

test('invalid edits reach wrappers, cards and overview; summary opens the affected setting', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Test template');
  const source = await currentTemplate(page);
  child(source, 'Title')._valueConstraints = { minLength: 2, maxLength: 8, regex: '^[A-Z]+$' };
  await page.evaluate((artifact) => {
    const element = document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement;
    element.artifact = artifact as never;
    (window as unknown as { reports: unknown[] }).reports = [];
    element.addEventListener('validationChange', (event) =>
      (window as unknown as { reports: unknown[] }).reports.push(event.detail),
    );
  }, source);
  const card = designer.locator('app-field-card').first();
  const panel = await openSettings(card, 'Constraint');
  const input = panel.getByRole('textbox', { name: 'Default value', exact: true });
  await input.fill('OK');
  // The template accepts a default once the asynchronous pattern check has passed it, not on the keystroke.
  await expect
    .poll(
      async () =>
        (child(await currentTemplate(page), 'Title')._valueConstraints as Record<string, unknown>).defaultValue,
    )
    .toBe('OK');
  const saved = await currentTemplate(page);
  await input.fill('lower');
  // A pending check already blocks saving, so wait for the verdict itself rather than for canSave.
  await expect
    .poll(async () => (await report(page)).issues[0])
    .toMatchObject({ setting: 'defaultValue', source: 'draft', severity: 'error' });
  expect((await report(page)).canSave).toBe(false);
  await expect(card.locator('.validation-badge')).toContainText('1 error');
  const invalidCard = designer.locator('.field-drag-container.invalid');
  await expect(invalidCard).toHaveCount(1);
  await expect(invalidCard).toHaveClass(/\bselected\b/);
  const cardColours = async (colour: string) => {
    await expect(invalidCard).toHaveCSS('outline-color', colour);
    await expect(invalidCard).toHaveCSS('border-top-color', colour);
    await expect(invalidCard.locator('.field-selection-bar')).toHaveCSS('background-color', colour);
    await expect(card.locator('.validation-badge')).toHaveCSS('color', colour);
  };
  await cardColours('rgb(180, 35, 24)');
  // A host's error colour reaches the selected card's outline, border and bar as it reaches the badge.
  await page.evaluate(() =>
    document
      .querySelector<HTMLElement>('cedar-embeddable-designer')!
      .style.setProperty('--cedar-control-error', '#993311'),
  );
  await cardColours('rgb(153, 51, 17)');
  // Focusing the card leaves the error colour in place of the focus ring's.
  await invalidCard.focus();
  await cardColours('rgb(153, 51, 17)');
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('cedar-embeddable-designer')!.style.removeProperty('--cedar-control-error'),
  );
  await cardColours('rgb(180, 35, 24)');
  await expect(designer.locator('.outline-row.invalid').first()).toBeAttached();
  expect(await currentTemplate(page)).toEqual(saved);
  expect(
    await page.evaluate(() => {
      const element = document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement;
      element.validate().issues.length = 0;
      return element.canSave;
    }),
  ).toBe(false);
  await card.getByRole('button', { name: 'Collapse field settings', exact: true }).click();
  await designer.locator('.validation-summary summary').click();
  await designer.locator('.validation-summary button').first().click();
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill('YES');
  await expect.poll(async () => (await report(page)).valid).toBe(true);
  await expect(designer.locator('.validation-summary')).toHaveCount(0);
  await expect(designer.locator('.field-drag-container.invalid')).toHaveCount(0);
  await expect(card.locator('..').locator('.field-selection-bar')).not.toHaveCSS(
    'background-color',
    'rgb(180, 35, 24)',
  );
  expect(
    await page.evaluate(() =>
      (window as unknown as { reports: { canSave: boolean }[] }).reports.some((r) => !r.canSave),
    ),
  ).toBe(true);
});

test('settings and default errors coexist and malformed occurrence input blocks saving', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Test template');
  const card = designer.locator('app-field-card').first();
  const panel = await openSettings(card, 'Constraint');
  await panel.getByLabel('Minimum length', { exact: true }).fill('8');
  await panel.getByLabel('Maximum length', { exact: true }).fill('2');
  await panel.getByRole('textbox', { name: 'Default value', exact: true }).fill('abc');
  await expect.poll(async () => (await report(page)).issues.length).toBe(2);
  await panel.getByLabel('Maximum length', { exact: true }).fill('12');
  await expect.poll(async () => (await report(page)).issues.length).toBe(1);
  await panel.getByRole('textbox', { name: 'Default value', exact: true }).fill('abcdefgh');
  await expect.poll(async () => (await report(page)).valid).toBe(true);
  const configuration = await openSettings(card, 'Configuration');
  await configuration.getByLabel('Allow multiple', { exact: true }).check();
  const min = configuration.getByLabel('Minimum', { exact: true });
  await expect(min).toBeEnabled();
  await min.pressSequentially('1e');
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
  await min.fill('1');
  await expect.poll(async () => (await report(page)).canSave).toBe(true);
});

test('CEF invalid events block saving without replacing the last valid default', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Test template');
  await page.evaluate(() => {
    if (!customElements.get('cedar-embeddable-field'))
      customElements.define(
        'cedar-embeddable-field',
        class extends HTMLElement {
          config = {};
          fieldObject = {};
          value = { kind: 'none' };
          get currentValue() {
            return this.value;
          }
        },
      );
  });
  const card = designer.locator('app-field-card').last();
  await openSettings(card, 'Constraint');
  const cef = card.locator('app-field-default-value cedar-embeddable-field');
  await expect(cef).toBeAttached();
  const saved = await currentTemplate(page);
  await cef.evaluate((element) =>
    element.dispatchEvent(
      new CustomEvent('valueChange', { detail: { valid: false, value: { kind: 'literal', value: 'bad' } } }),
    ),
  );
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
  expect(await currentTemplate(page)).toEqual(saved);
  await cef.evaluate((element) =>
    element.dispatchEvent(new CustomEvent('valueChange', { detail: { valid: true, value: { kind: 'none' } } })),
  );
  await expect.poll(async () => (await report(page)).canSave).toBe(true);
});

test('blank and whitespace names block saving and summary navigation focuses the name', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Test template');
  await applyPreset(page, 'modular');
  await addElementFixture(page, designer);
  const newField = await addNamedField(designer);
  for (const name of [
    designer.getByRole('textbox', { name: 'Template name', exact: true }),
    designer.getByRole('textbox', { name: 'Element display name', exact: true }).first(),
    newField.getByRole('textbox', { name: 'Enter field name', exact: true }),
  ]) {
    const original = await name.inputValue();
    for (const blank of ['', '   ']) {
      await name.fill(blank);
      await name.blur();
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect.poll(async () => (await report(page)).canSave).toBe(false);
      expect((await report(page)).issues.some((issue) => issue.setting === 'name')).toBe(true);
    }
    await designer.locator('.validation-summary summary').click();
    await designer.locator('.validation-summary button').filter({ hasText: 'name is required' }).first().click();
    await expect(name).toBeFocused();
    await name.fill(original);
    await expect(name).toHaveAttribute('aria-invalid', 'false');
    await expect.poll(async () => (await report(page)).canSave).toBe(true);
  }
});

test('new fields and elements focus an unnamed draft and defer errors until blur', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Study');
  await applyPreset(page, 'modular');
  await designer.getByRole('button', { name: 'Add field', exact: true }).first().click();
  await designer.getByRole('button', { name: 'Text', exact: true }).click();
  const field = designer.getByRole('textbox', { name: 'Enter field name', exact: true }).last();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(designer.locator('.validation-summary')).toHaveCount(0);
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
  await field.blur();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(designer.locator('.validation-summary')).toContainText('1 error — fix before saving');
  await expect(designer.locator('.validation-summary')).toHaveCSS('color', 'rgb(180, 35, 24)');
  await field.fill('Study title');
  await expect.poll(async () => (await report(page)).canSave).toBe(true);
  await designer.getByRole('button', { name: 'Add element', exact: true }).first().click();
  const element = designer.getByRole('textbox', { name: 'Element display name', exact: true }).last();
  await expect(element).toBeFocused();
  await expect(element).toHaveValue('');
  await expect(element).toHaveAttribute('aria-invalid', 'false');
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
  await element.fill('   ');
  await element.blur();
  await expect(element).toHaveAttribute('aria-invalid', 'true');
  await element.fill('Study details');
  await expect.poll(async () => (await report(page)).canSave).toBe(true);
});

test('field error badge aligns its icon and text with the field name', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = await addNamedField(designer);
  const name = card.getByRole('textbox', { name: 'Enter field name', exact: true });
  await name.fill('');
  await name.blur();
  const badge = card.locator('.validation-badge');
  await expect(badge).toContainText('1 error');
  for (const width of [1280, 700]) {
    await page.setViewportSize({ width, height: 900 });
    const alignment = await card.evaluate((element) => {
      const input = element.querySelector<HTMLInputElement>('.field-heading > textarea')!;
      const text = element.querySelector('.validation-badge > span')!.getBoundingClientRect();
      const icon = element.querySelector('.validation-badge svg')!.getBoundingClientRect();
      const style = getComputedStyle(input);
      const nameCenter =
        input.getBoundingClientRect().top +
        parseFloat(style.borderTopWidth) +
        parseFloat(style.paddingTop) +
        parseFloat(style.lineHeight) / 2;
      return { nameCenter, textCenter: text.top + text.height / 2, iconCenter: icon.top + icon.height / 2 };
    });
    expect(Math.abs(alignment.textCenter - alignment.nameCenter)).toBeLessThanOrEqual(1);
    expect(Math.abs(alignment.iconCenter - alignment.textCenter)).toBeLessThanOrEqual(1);
  }
});

test('validation summary centers its heading and indents expanded issues', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByLabel('Template name', { exact: true }).fill('Study');
  const card = await addNamedField(designer);
  const name = card.getByLabel('Enter field name', { exact: true });
  await name.fill('');
  await name.blur();
  const notice = designer.locator('.validation-summary');
  await notice.locator('summary').click();
  await expect(notice.locator('li').first()).toBeVisible();
  const layout = await notice.evaluate((el) => {
    const summary = el.querySelector('summary')!;
    const box = summary.getBoundingClientRect();
    const children = [...summary.children].map((child) => child.getBoundingClientRect());
    const left = Math.min(...children.map((child) => child.left));
    const right = Math.max(...children.map((child) => child.right));
    return {
      delta: Math.abs((left + right) / 2 - (box.left + box.right) / 2),
      indent: parseFloat(getComputedStyle(el.querySelector('ul')!).paddingInlineStart),
    };
  });
  expect(layout.delta).toBeLessThanOrEqual(1);
  expect(layout.indent).toBeGreaterThan(0);
});

test('an invalid blank field name remains editable with real keystrokes', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByLabel('Template name', { exact: true }).fill('Study');
  const card = await addNamedField(designer);
  const name = card.getByLabel('Enter field name', { exact: true });
  await name.fill('');
  await name.blur();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await openSettings(card, 'Presentation');
  const bounds = (await name.boundingBox())!;
  // Hit the top edge physically: locator.click() would retry around an overlay.
  await page.mouse.click(bounds.x + 30, bounds.y + 2);
  await expect(name).toBeFocused();
  await page.keyboard.type('Study title', { delay: 80 });
  await expect(name).toHaveValue('Study title');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'false');
});

test('tabs retain their error marker when another tab is selected', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByLabel('Template name', { exact: true }).fill('Study');
  const card = designer.locator('app-field-card').first();
  const panel = await openSettings(card, 'Configuration');
  await panel.getByLabel('Allow multiple', { exact: true }).check();
  await panel.getByLabel('Minimum', { exact: true }).fill('2');
  await panel.getByLabel('Maximum', { exact: true }).fill('1');
  const tab = card.getByRole('tab', { name: 'Configuration', exact: true });
  await expect(tab).toHaveAttribute('aria-description', 'Contains errors');
  await expect(tab).toHaveCSS('border-bottom-color', 'rgb(180, 35, 24)');
  await card.getByRole('tab', { name: 'Presentation', exact: true }).click();
  await expect(tab).toHaveAttribute('aria-selected', 'false');
  // An underline marks only the open tab, so the errored one keeps its red text and warning icon.
  await expect(tab).toHaveCSS('color', 'rgb(180, 35, 24)');
  await expect(tab.locator('app-icon[key="warning"]')).toHaveCount(1);
  await expect(tab).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
  await expect(card.getByRole('tab', { name: 'Presentation', exact: true })).toHaveCSS(
    'border-bottom-color',
    'rgb(15, 118, 134)',
  );
  await expect(card.getByRole('tab', { name: 'Presentation', exact: true })).not.toHaveAttribute('aria-description');
  await tab.click();
  await panel.getByLabel('Maximum', { exact: true }).fill('3');
  await expect(tab).not.toHaveAttribute('aria-description');
  await expect(tab.locator('app-icon')).toHaveCount(0);
  await expect(tab).not.toHaveCSS('border-bottom-color', 'rgb(180, 35, 24)');
});

test('turning Allow multiple off disables the bounds and drops a refused one', async ({ page }) => {
  const designer = await openDesigner(page);
  await designer.getByLabel('Template name', { exact: true }).fill('Study');
  const card = designer.locator('app-field-card').first();
  const panel = await openSettings(card, 'Configuration');
  const multiple = panel.getByLabel('Allow multiple', { exact: true });
  await multiple.check();
  await panel.getByLabel('Minimum', { exact: true }).fill('2');
  await panel.getByLabel('Maximum', { exact: true }).fill('1');
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
  await multiple.uncheck();
  await expect(panel.getByLabel('Minimum', { exact: true })).toBeDisabled();
  await expect(panel.getByLabel('Maximum', { exact: true })).toBeDisabled();
  await expect.poll(async () => (await report(page)).valid).toBe(true);
  // Turned back on, the bounds are the ones the field kept, not the draft it refused.
  await multiple.check();
  await expect(panel.getByLabel('Minimum', { exact: true })).toBeEnabled();
  await expect(panel.getByLabel('Minimum', { exact: true })).toHaveValue('2');
  await expect(panel.getByLabel('Maximum', { exact: true })).toHaveValue('');
  await expect(card.getByRole('tab', { name: 'Configuration', exact: true })).not.toHaveAttribute('aria-description');
  expect((await report(page)).valid).toBe(true);
});

for (const inputType of ['radio', 'checkbox', 'list']) {
  test(`unnamed ${inputType} options remain invalid when settings close and recover when named or removed`, async ({
    page,
  }) => {
    const designer = await openDesigner(page);
    const template = await currentTemplate(page);
    const choice = child(template, 'Category');
    (choice._ui as Record<string, unknown>).inputType = inputType;
    choice._valueConstraints = { literals: [{ label: 'First' }] };
    template['schema:name'] = 'Choices';
    await page.evaluate((artifact) => {
      (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).artifact =
        artifact as never;
    }, template);
    const card = designer.locator('app-field-card').nth(1);
    await openSettings(card, 'Constraint');
    await clickCentred(card.getByRole('button', { name: 'Add option', exact: true }));
    // The new box takes the focus and is judged once it is left.
    await expect(card.getByLabel('Option 2', { exact: true })).toBeFocused();
    await expect(card.getByLabel('Option 2', { exact: true })).not.toHaveAttribute('aria-invalid', 'true');
    await card.getByLabel('Option 1', { exact: true }).click();
    await expect(card.getByLabel('Option 2', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
    await clickCentred(card.getByRole('button', { name: 'Collapse field settings', exact: true }));
    await expect(card).toContainText('1 error');
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
    await openSettings(card, 'Constraint');
    await card.getByLabel('Option 2', { exact: true }).fill('Second');
    await expect.poll(async () => (await report(page)).canSave).toBe(true);
    await clickCentred(card.getByRole('button', { name: 'Add option', exact: true }));
    // Adding updates the model before Angular renders the new row. A `.last()` locator can
    // still resolve to the named second option and delete that instead of the new blank one.
    await expect(card.getByLabel('Option 3', { exact: true })).toHaveValue('');
    await card.getByRole('button', { name: 'Delete option 3', exact: true }).click();
    await expect(card.getByLabel('Option 3', { exact: true })).toHaveCount(0);
    await expect(card.getByLabel('Option 2', { exact: true })).toHaveValue('Second');
    await expect.poll(async () => (await report(page)).canSave).toBe(true);
  });
}

test('key errors are attached directly below the key and preserve the previous schema', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  await openSettings(card, 'Configuration');
  const key = card.getByLabel('Key', { exact: true });
  const before = await currentTemplate(page);
  for (const invalid of ['', '@context', '__proto__', 'Category']) {
    await key.fill(invalid);
    await expect(key).toHaveAttribute('aria-invalid', 'true');
    const error = card.locator(`#${await key.getAttribute('aria-describedby')}`);
    await expect(error).toHaveRole('alert');
    await expect(error).toBeVisible();
    const inputBox = (await key.boundingBox())!;
    const errorBox = (await error.boundingBox())!;
    expect(errorBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);
    expect(await currentTemplate(page)).toEqual(before);
  }
  await key.fill('type');
  await expect(key).toHaveAttribute('aria-invalid', 'false');
  expect((await currentTemplate(page)).properties).toHaveProperty('type');
});

for (const kind of ['template', 'element'] as const) {
  test(`new ${kind} names stay quiet until blur while saving remains blocked`, async ({ page }) => {
    const designer = await openDesigner(page);
    const start = () =>
      page.evaluate((kind) => {
        (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).newArtifact(kind);
      }, kind);
    await start();
    // The designer renders the new artifact after newArtifact returns, and the starter template's
    // name is empty too, so an empty name box proves nothing. Until the starter's field cards go,
    // the box still belongs to the starter, and a blur there touches the starter's name.
    await expect(designer.locator('[id^=field-card-]')).toHaveCount(0);
    const name = designer.getByRole('textbox', {
      name: kind === 'template' ? 'Template name' : 'Element name',
      exact: true,
    });
    await expect(name).toHaveValue('');
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
    await name.fill('   ');
    await expect(name).toHaveAttribute('aria-invalid', 'false');
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await name.press('Tab');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(designer.locator('.validation-summary')).toContainText('1 error — fix before saving');
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
    await name.fill('Study');
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await expect.poll(async () => (await report(page)).canSave).toBe(true);
    await start();
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
  });
}

test('adding a field reveals the missing template name while its own name waits for blur', async ({ page }) => {
  const designer = await openDesigner(page);
  await page.evaluate(() =>
    (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).newArtifact('template'),
  );
  await designer.getByRole('button', { name: 'Add field', exact: true }).click();
  await designer.getByRole('button', { name: 'Text', exact: true }).click();
  const name = designer.getByRole('textbox', { name: 'Enter field name', exact: true });
  await expect(name).toBeFocused();
  await expect(designer.locator('.validation-summary')).toContainText('1 error — fix before saving');
  await expect(designer.locator('.validation-summary li')).toHaveCount(1);
  await name.press('Tab');
  await expect(designer.locator('.validation-summary')).toContainText('2 errors — fix before saving');
  await expect(designer.locator('.validation-summary li')).toHaveCount(2);
  expect((await report(page)).issues.filter((issue) => issue.setting === 'name')).toHaveLength(2);
  await expect.poll(async () => (await report(page)).canSave).toBe(false);
});

for (const kind of ['template', 'element'] as const) {
  test(`adding a field reveals a missing ${kind} name even when it was never focused`, async ({ page }) => {
    const designer = await openDesigner(page);
    await page.evaluate(
      (kind) =>
        (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).newArtifact(kind),
      kind,
    );
    const containerName = designer.getByRole('textbox', {
      name: kind === 'template' ? 'Template name' : 'Element name',
      exact: true,
    });
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await designer.getByRole('button', { name: 'Add field', exact: true }).click();
    await designer.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(containerName).toHaveAttribute('aria-invalid', 'true');
    await designer.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Study title');
    await expect(designer.locator('.validation-summary')).toContainText('1 error — fix before saving');
    await expect.poll(async () => (await report(page)).canSave).toBe(false);
    await designer.locator('.validation-summary summary').click();
    await designer
      .locator('.validation-summary button')
      .filter({ hasText: `${kind === 'template' ? 'Template' : 'Element'} name is required` })
      .click();
    await expect(containerName).toBeFocused();
    await containerName.fill('Study');
    await expect(designer.locator('.validation-summary')).toHaveCount(0);
    await expect.poll(async () => (await report(page)).canSave).toBe(true);
  });
}

test('bounded patterns keep the designer responsive and preserve defaults through timeout and correction', async ({
  page,
}) => {
  const designer = await openDesigner(page, '?cee=stub');
  const source = await currentTemplate(page);
  source['schema:name'] = 'Pattern study';
  const value = 'a'.repeat(100) + '!';
  const constraints = child(source, 'Title')._valueConstraints as Record<string, unknown>;
  constraints.defaultValue = value;
  await designer.evaluate(
    (element: CedarEmbeddableDesignerElement, artifact) => element.loadArtifact(artifact as never),
    source,
  );
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  const pattern = panel.locator('input[name=regex]');
  const pending = await pattern.evaluate((input: HTMLInputElement) => {
    input.value = '(a+)+';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).validate();
  });
  expect(pending).toMatchObject({ pendingValidation: true, canSave: false, issues: [] });
  await expect(panel.getByRole('alert')).toContainText('allowed time');
  expect((child(await currentTemplate(page), 'Title')._valueConstraints as Record<string, unknown>).defaultValue).toBe(
    value,
  );
  await pattern.fill('a+!');
  await expect.poll(async () => (await report(page)).canSave).toBe(true);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect((child(await currentTemplate(page), 'Title')._valueConstraints as Record<string, unknown>).defaultValue).toBe(
    value,
  );
});
