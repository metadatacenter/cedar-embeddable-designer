import { test, expect, type Locator, type Page } from '@playwright/test';
import { openSettings, openDesigner, currentTemplate, child, applyPreset } from './support';

test('Field Designer is absent in every authoring profile', async ({ page }) => {
  const designer = await openDesigner(page);
  for (const preset of ['basic', 'modular', 'semantic'] as const) {
    await applyPreset(page, preset);
    await expect(designer.getByRole('button', { name: 'Field Designer', exact: true })).toHaveCount(0);
  }
});

test('published first-class fields show lifecycle information while their definition stays read-only', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  const source = await currentTemplate(page);
  const field = child(source, 'Title');
  field['pav:version'] = '1.2.0';
  field['bibo:status'] = 'bibo:published';
  await designer.evaluate((node, template) => {
    (node as unknown as { template: unknown }).template = template;
  }, source);
  await expect(designer.getByLabel('Field version and publication status')).toHaveCount(0);
  // The header edits the name the template shows the field by, which is the template's to change.
  await expect(designer.getByPlaceholder('Enter field name').first()).toBeEnabled();
  const display = await openSettings(designer.locator('app-field-card').first(), 'Presentation');
  await expect(display.getByLabel('Field name', { exact: true })).toBeDisabled();
  // The version and publication status are on the Version tab.
  const version = await openSettings(designer.locator('app-field-card').first(), 'Version');
  await expect(version).toContainText('1.2.0');
  await expect(version).toContainText('Published');
});

/** The designer with the library sidebar chosen in Preferences, in place of the inline palette. */
async function openWithSidebar(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: 'User Menu' }).click();
  await designer.getByRole('button', { name: 'Preferences', exact: true }).click();
  await designer.getByRole('radio', { name: /Library Sidebar/ }).check();
  await designer.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(designer.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  return designer;
}

test('the sidebar holds the libraries alone, and the Overview lists the fields', async ({ page }) => {
  const designer = await openWithSidebar(page);
  const sidebar = designer.locator('app-field-library-sidebar');
  await expect(sidebar.getByRole('listbox')).toHaveCount(0);
  await expect(sidebar.getByRole('separator')).toHaveCount(0);
  await expect(sidebar.getByText('Title', { exact: true })).toHaveCount(0);
  await expect(
    designer
      .locator('.overview-panel')
      .getByRole('button', { name: /^Title/ })
      .first(),
  ).toBeVisible();
  // The heading and the button that collapses the sidebar share a row.
  const heading = (await sidebar.getByText('Libraries & Fields', { exact: true }).boundingBox())!;
  const collapse = (await sidebar.getByRole('button', { name: 'Collapse sidebar' }).boundingBox())!;
  expect(Math.abs(heading.y + heading.height / 2 - (collapse.y + collapse.height / 2))).toBeLessThanOrEqual(2);
});

/**
 * The sidebar's box and the content area's, and whether a pointer at the middle of the insertion
 * actions' first button, and of the libraries' last button once their list is scrolled to its end,
 * reaches that button.
 */
async function sidebarLayout(page: Page) {
  const designer = page.locator('cedar-embeddable-designer');
  await designer
    .locator('app-field-library-sidebar .sidebar-scrollable')
    .evaluate((list) => (list.scrollTop = list.scrollHeight));
  return designer.locator('app-field-library-sidebar .sidebar-container').evaluate((sidebar) => {
    const box = (element: Element) => element.getBoundingClientRect();
    const reached = (button: Element) => {
      const { x, y, width, height } = box(button);
      return button.contains((button.getRootNode() as ShadowRoot).elementFromPoint(x + width / 2, y + height / 2));
    };
    const main = sidebar.closest('.main-content')!;
    const list = sidebar.querySelector('.sidebar-scrollable')!;
    return {
      sidebar: box(sidebar).toJSON(),
      main: box(main).toJSON(),
      mainScrolled: main.scrollTop,
      libraries: box(list).toJSON(),
      insertionReached: reached(sidebar.querySelector('app-insertion-actions button')!),
      lastReached: reached([...list.querySelectorAll('.btn-add-item')].at(-1)!),
    };
  });
}

test('the libraries end at the sidebar edge, and both ends of the sidebar can be reached', async ({ page }) => {
  await openWithSidebar(page);
  const layout = await sidebarLayout(page);
  // Nothing overruns the content area, so nothing scrolls it out of place.
  expect(layout.mainScrolled).toBe(0);
  expect(layout.sidebar.top).toBe(layout.main.top);
  expect(layout.sidebar.bottom).toBe(layout.main.bottom);
  expect(Math.abs(layout.libraries.bottom - layout.sidebar.bottom)).toBeLessThanOrEqual(1);
  // Under load the designer can still be settling when the layout is first read, so ask until it has.
  await expect
    .poll(async () => {
      const settled = await sidebarLayout(page);
      return [settled.insertionReached, settled.lastReached];
    })
    .toEqual([true, true]);
});
