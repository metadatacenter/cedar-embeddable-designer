import { applyPreset } from './support';
import { expect, test, type Locator } from '@playwright/test';
import {
  DESIGNER,
  child,
  clickCentred,
  currentTemplate,
  expectOutlineNames,
  fieldName,
  fieldOrder,
  openSettings,
  openDesigner,
  templateName,
  waitForPublished,
} from './support';

/**
 * Editing, and the things that stop working silently.
 *
 * Under OnPush a view that is never marked dirty simply stops updating, and no
 * unit test sees it — the state is correct and the screen is not. The same is
 * true of an event the host stops receiving, a menu that will not close, and a
 * scroll that finds nothing because it searched the wrong tree.
 */

test('an edit reaches the published template', async ({ page }) => {
  const designer = await openDesigner(page);

  await templateName(page).fill('A renamed study');
  await waitForPublished(page, (template) => template['schema:name'] === 'A renamed study');
});

test('an edit reaches the overview sidebar', async ({ page }) => {
  const designer = await openDesigner(page);

  await fieldName(page, 0).fill('Study title');

  // The sidebar is a sibling view of the same signal. Under OnPush it is the
  // first thing to stop updating when a component is not marked dirty.
  const name = designer.locator('app-container-outline .node-name').first();
  await expectOutlineNames(name, 'Study title');
  await expect(name).toBeVisible();
});

test('field type icons have no conversion menu', async ({ page }) => {
  const designer = await openDesigner(page);
  const card = designer.locator('app-field-card').first();
  const before = await currentTemplate(page);
  await expect(card.getByRole('button', { name: '▼', exact: true })).toHaveCount(0);
  await card.locator('.field-type-icon').click();
  await expect(designer.locator('.field-type-dropdown-container')).toHaveCount(0);
  expect(await currentTemplate(page)).toEqual(before);
});

test('adding an option redraws the field and republishes', async ({ page }) => {
  const designer = await openDesigner(page);

  await openSettings(designer.locator('#field-card-2'));
  await clickCentred(designer.getByRole('button', { name: /Add option/ }).first());

  await expect(designer.getByPlaceholder('Option 3')).toBeVisible();

  // Named, because a blank option is deliberately not written: the row seeds an
  // empty label so its placeholder can show the hint, and `buildOptions` skips
  // it rather than sending out `{"label": ""}`. So adding a row changes what the
  // author sees and nothing in the artifact, and the republish this test is
  // about is the one the label produces.
  await designer.getByPlaceholder('Option 3').fill('Gamma');

  await waitForPublished(page, (template) => {
    const properties = template['properties'] as Record<string, Record<string, unknown>>;
    const category = (properties['Category']['items'] as Record<string, unknown>) ?? properties['Category'];
    const constraints = category['_valueConstraints'] as { literals?: Array<{ label: string }> };
    // Optional, and matched by label rather than counted. Every template
    // published before the label was typed carries no `literals` key at all, and
    // reading `length` of that threw inside the predicate — which fails the wait
    // outright instead of leaving it to match a later event.
    return (constraints.literals ?? []).some((literal) => literal.label === 'Gamma');
  });
});

test('deleting a field removes its card and its child', async ({ page }) => {
  const designer = await openDesigner(page);
  const template = await currentTemplate(page);
  const before = fieldOrder(template);

  const card = designer.locator('[id^=field-card-]').last();
  const question = card.getByRole('dialog', { name: 'Delete field?' });
  await card.getByTitle('Delete field', { exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(question).toContainText('Publication Date will be deleted.');
  await expect(question.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  // Cancel, and Escape, leave the field where it is and give the button its focus back.
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(card.getByTitle('Delete field', { exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  expect(await currentTemplate(page)).toEqual(template);
  await expect(designer.locator('[id^=field-card-]')).toHaveCount(before.length);

  await clickCentred(card.getByTitle('Delete field', { exact: true }));
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(designer.locator('[id^=field-card-]')).toHaveCount(before.length - 1);
  await waitForPublished(page, (template) => (template['_ui'] as { order: string[] }).order.length === 2);
});

test('the requirement selector reaches the template', async ({ page }) => {
  const designer = await openDesigner(page);
  const requiredOf = (template: Record<string, unknown>) =>
    (child(template, 'Title')['_valueConstraints'] as { requiredValue: boolean }).requiredValue;

  expect(requiredOf(await currentTemplate(page))).toBe(true);
  const configuration = await openSettings(designer.locator('#field-card-1'), 'Configuration');
  await configuration.getByLabel('Requirement', { exact: true }).selectOption('optional');

  /*
   * `_valueConstraints.requiredValue`, not the template's top-level `required`.
   * That array is JSON Schema's, and it names every property an instance must
   * carry — the four provenance keys, `@context`, `@id` and every field — so it
   * lists a field whether or not its author marked it required. The author's flag
   * is the one below, and reading the other is a mistake worth a test of its own.
   */
  await waitForPublished(page, (template) => {
    const properties = template['properties'] as Record<string, Record<string, unknown>>;
    const title = (properties['Title']['items'] as Record<string, unknown>) ?? properties['Title'];
    return (title['_valueConstraints'] as { requiredValue: boolean }).requiredValue === false;
  });
  expect(requiredOf(await currentTemplate(page))).toBe(false);
});

test.describe('identity', () => {
  test('the template keeps its identifier across edits', async ({ page }) => {
    const designer = await openDesigner(page);
    const before = (await currentTemplate(page))['@id'];

    await templateName(page).fill('Renamed');
    await waitForPublished(page, (template) => template['schema:name'] === 'Renamed');

    // Editing a field must preserve the template's `@id` rather than minting a fresh one.
    expect((await currentTemplate(page))['@id']).toBe(before);
  });

  test('a field keeps its identifier across edits', async ({ page }) => {
    const designer = await openDesigner(page);
    const before = child(await currentTemplate(page), 'Title')['@id'];

    await templateName(page).fill('Renamed again');
    await waitForPublished(page, (template) => template['schema:name'] === 'Renamed again');

    expect(child(await currentTemplate(page), 'Title')['@id']).toBe(before);
  });

  test('reading the template twice gives the same bytes', async ({ page }) => {
    await openDesigner(page);

    const once = JSON.stringify(await currentTemplate(page));
    const twice = JSON.stringify(await currentTemplate(page));

    expect(twice).toBe(once);
  });
});

test('adding a field scrolls to it without reaching for the document', async ({ page }) => {
  // A short page, so the list scrolls and a card added at its end starts outside the scrolled box.
  await page.setViewportSize({ width: 1280, height: 420 });
  const designer = await openDesigner(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const scroller = designer.locator('.designer-scroll');
  const within = async (card: Locator) => {
    const [box, frame] = await Promise.all([card.boundingBox(), scroller.boundingBox()]);
    return !!box && !!frame && box.y >= frame.y && box.y + box.height <= frame.y + frame.height;
  };

  await designer.getByRole('button', { name: /^Add field$/ }).click();
  const text = designer.getByRole('button', { name: 'Text', exact: true }).first();
  await expect(text).toBeVisible();
  // Visibility precedes the picker's after-render scroll. Let that scroll finish before
  // resetting the starting position, or it can overwrite the reset below.
  await expect.poll(() => within(designer.locator('.picker-container'))).toBe(true);
  // Opening the picker scrolled the list to it. Back at the top, the type is chosen without the
  // pointer, which would scroll again, so only the designer's own scroll can reach the new card.
  await scroller.evaluate((element) => element.scrollTo({ top: 0, behavior: 'instant' }));
  expect(await within(designer.locator('[id^=field-card-]').last())).toBe(false);
  await text.dispatchEvent('click');

  const cards = designer.locator('[id^=field-card-]');
  await expect(cards).toHaveCount(4);
  // Card lookup must resolve within the component's shadow root rather than `document`.
  await expect.poll(() => within(cards.last())).toBe(true);
  expect(errors).toEqual([]);
});

test('dragging a field leaves nothing behind in the host document', async ({ page }) => {
  const designer = await openDesigner(page);
  const cards = designer.locator('[id^=field-card-]');
  const before = fieldOrder(await currentTemplate(page));
  // A card drags by its handle only; pressing anywhere else starts no drag at all.
  const from = (await cards.nth(1).locator('.field-drag-handle').boundingBox())!;
  const to = (await cards.nth(0).boundingBox())!;
  const bodyPreviews = () => page.evaluate(() => document.body.querySelectorAll('.cdk-drag-preview').length);

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 3 });
  await page.mouse.move(from.x + from.width / 2, to.y + 2, { steps: 12 });
  // The CDK appends a drag preview to the body by default, where the designer's styles cannot
  // reach it. While the pointer is down, the preview is inside the designer and the body holds none.
  await expect(designer.locator('.cdk-drag-preview')).toBeVisible();
  expect(await bodyPreviews()).toBe(0);
  await page.mouse.up();

  await expect
    .poll(async () => fieldOrder(await currentTemplate(page)))
    .toEqual([before[1], before[0], ...before.slice(2)]);
  expect(await bodyPreviews()).toBe(0);
});

test('the element publishes each edit once', async ({ page }) => {
  const designer = await openDesigner(page);

  await templateName(page).fill('Counted');
  await waitForPublished(page, (template) => template['schema:name'] === 'Counted');

  const names = await page.evaluate(
    () =>
      (window as unknown as { __events: Array<Record<string, unknown>> }).__events.map(
        (template) => template['schema:name'] as string,
      ),
    DESIGNER,
  );
  // One event per distinct state, not one per character: `fill` sets the value in
  // a single input event.
  expect(names.filter((name) => name === 'Counted')).toHaveLength(1);
});

test('header panel icons toggle Overview and CEE without changing the template', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const designer = await openDesigner(page);
  const header = designer.locator('.app-header');
  const before = await currentTemplate(page);
  await header.getByRole('button', { name: 'Close Overview', exact: true }).click();
  await expect(designer.locator('.overview-panel')).toHaveCount(0);
  await expect(designer.locator('.btn-overview-toggle')).toHaveCount(0);
  await header.getByRole('button', { name: 'Open Overview', exact: true }).click();
  await expect(designer.locator('.overview-panel')).toBeVisible();
  await header.getByRole('button', { name: 'Open Preview', exact: true }).click();
  await expect(designer.locator('app-cee-preview')).toBeVisible();
  await header.getByRole('button', { name: 'Close Preview', exact: true }).click();
  await expect(designer.locator('app-cee-preview')).toHaveCount(0);
  expect(await currentTemplate(page)).toEqual(before);
});

test('the field picker scrolls into a short designer and keeps its last option reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  const designer = await openDesigner(page);
  await applyPreset(page, 'modular');
  await designer.getByRole('button', { name: /^Add field$/ }).click();
  const picker = designer.locator('.picker-container');
  await expect
    .poll(() =>
      picker.evaluate((node) => {
        const frame = node.closest('.designer-scroll')!.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        return rect.top >= frame.top && rect.bottom <= frame.bottom;
      }),
    )
    .toBe(true);
  const count = await designer.locator('app-field-card').count();
  await picker.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(designer.locator('app-field-card')).toHaveCount(count + 1);
});

test('CED identifies its build beside the logo', async ({ page }) => {
  const designer = await openDesigner(page);
  const identity = designer.locator('.designer-identity');
  await expect(identity.locator('.designer-identity__name')).toHaveText('CED');
  const version = identity.locator('.designer-identity__version');
  await expect(version).toHaveText(/\d+\.\d+\.\d+/);
  expect(await version.getAttribute('title')).toBe(await version.textContent());
  const logoBox = (await identity.locator('svg').boundingBox())!;
  const nameBox = (await identity.locator('.designer-identity__name').boundingBox())!;
  const versionBox = (await version.boundingBox())!;
  // The mark is Workspace's brand mark, as tall as the header's controls.
  expect(logoBox.width).toBe(36);
  expect(logoBox.height).toBe(36);
  // The name and the version share a left edge to the right of the mark, the version beneath the name.
  expect(nameBox.x).toBe(logoBox.x + logoBox.width + 8);
  expect(versionBox.x).toBe(nameBox.x);
  expect(versionBox.y - nameBox.y - nameBox.height).toBe(2);
  // Together they sit within the mark's height, centred on it.
  expect(nameBox.y).toBeGreaterThanOrEqual(logoBox.y);
  expect(versionBox.y + versionBox.height).toBeLessThanOrEqual(logoBox.y + logoBox.height);
  expect(nameBox.y - logoBox.y).toBeCloseTo(logoBox.y + logoBox.height - versionBox.y - versionBox.height, 0);
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        version.evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1,
        ),
      )
      .toBe(true);
  }
});

for (const width of [1440, 1024, 640]) {
  test(`preview is no wider than template editing at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const designer = await openDesigner(page);
    const header = designer.locator('.app-header');
    await header.getByRole('button', { name: 'Open Preview', exact: true }).click();
    async function checkWidths() {
      const preview = designer.locator('app-cee-preview');
      await expect(preview).toBeVisible();
      // Sidebar changes animate the designer width; compare the settled layout.
      await expect
        .poll(async () => {
          const editingWidth = await designer.locator('.designer-workspace').evaluate((node) => {
            const css = getComputedStyle(node);
            return node.getBoundingClientRect().width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
          });
          const previewWidth = (await preview.boundingBox())!.width;
          expect(previewWidth).toBeGreaterThan(0);
          return previewWidth - editingWidth;
        })
        .toBeLessThanOrEqual(1);
    }
    await checkWidths();
    const closeOverview = header.getByRole('button', { name: 'Close Overview', exact: true });
    if (await closeOverview.isVisible()) {
      await closeOverview.click();
      await checkWidths();
    }
    await designer.locator('.user-menu-container button').first().click();
    await designer.getByRole('button', { name: 'Preferences', exact: true }).click();
    await designer.getByRole('radio', { name: /Library Sidebar/ }).check();
    await designer.getByRole('button', { name: 'Done', exact: true }).click();
    await checkWidths();
    if (width < 1024) {
      // A narrow host starts with the library collapsed.
      await designer.getByTitle('Expand sidebar', { exact: true }).click();
      await checkWidths();
    }
    await designer.getByTitle('Collapse sidebar', { exact: true }).click();
    await checkWidths();
  });
}

test('template identity keeps the compact authoring header layout', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const designer = await openDesigner(page);
  await designer.getByRole('textbox', { name: 'Template name', exact: true }).fill('Named template');
  const header = designer.locator('app-container-editor > .template-header-card').first();
  const inputs = header.locator(
    '.template-header-row > .template-field-group :is(.template-input--name, .template-input--fact)',
  );
  const boxes = await inputs.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { top: box.top, right: box.right, left: box.left };
    }),
  );
  // Name and version share the row; the identifier sits in the Metadata tab.
  expect(boxes).toHaveLength(2);
  expect(Math.max(...boxes.map((box) => box.top)) - Math.min(...boxes.map((box) => box.top))).toBeLessThanOrEqual(1);
  expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].left);
  await expect(inputs.first()).toHaveCSS('font-size', '14px');
  await expect(header.locator('.template-header-card__icon')).toBeVisible();
  await expect(header).toHaveCSS('border-top-width', '1px');
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(140);
  await expect(header.locator('.template-input--description')).toHaveCSS('resize', 'none');
});

for (const width of [1280, 375]) {
  test(`field identifier has a wider bounded input at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const designer = await openDesigner(page);
    const card = designer.locator('app-field-card').first();
    await openSettings(card, 'Metadata');
    const identifier = card.getByLabel('Identifier', { exact: true });
    await expect(identifier).toBeVisible();
    const geometry = await identifier.evaluate((input) => ({
      width: input.getBoundingClientRect().width,
      available: input.parentElement!.getBoundingClientRect().width,
    }));
    expect(geometry.width).toBeCloseTo(Math.min(250, geometry.available), 0);
    expect(geometry.width).toBeLessThanOrEqual(geometry.available);
  });
}

test('side panels use only the header toggles to close', async ({ page }) => {
  const designer = await openDesigner(page, '?cee=stub');
  const header = designer.locator('.app-header');
  await expect(designer.locator('.overview-panel__header button')).toHaveCount(0);
  await header.getByRole('button', { name: 'Open Preview', exact: true }).click();
  await expect(designer.locator('.cee-preview__bar button')).toHaveCount(0);
  await expect(designer.getByRole('button', { name: 'Close Overview', exact: true })).toHaveCount(1);
  await expect(designer.getByRole('button', { name: 'Close Preview', exact: true })).toHaveCount(1);
  await header.getByRole('button', { name: 'Close Overview', exact: true }).click();
  await expect(designer.locator('.overview-panel')).toHaveCount(0);
  await header.getByRole('button', { name: 'Open Overview', exact: true }).click();
  await expect(designer.locator('.overview-panel')).toBeVisible();
  await header.getByRole('button', { name: 'Close Preview', exact: true }).click();
  await expect(designer.locator('app-cee-preview')).toHaveCount(0);
});
