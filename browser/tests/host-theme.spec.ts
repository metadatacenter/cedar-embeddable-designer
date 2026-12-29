import { expect, test, type Locator, type Page } from '@playwright/test';
import { openDesigner, openSettings, tabKey } from './support';

/**
 * What the embedding page passes down: the shared tokens it sets on an ancestor of the element.
 *
 * A component that declares the tokens on its own host element hides the page's values, and one that
 * sizes itself in `rem` takes the page's root font size without either of them meaning it.
 */

const setOnPage = (page: Page, tokens: Record<string, string>) =>
  page.evaluate((entries) => {
    for (const [name, value] of entries) document.documentElement.style.setProperty(name, value);
  }, Object.entries(tokens));

/** Reach a control by Tab. Browsers draw no ring on one focused after a click. */
async function focusFromKeyboard(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.press(tabKey(page, 'Tab'));
  await page.keyboard.press(tabKey(page, 'Shift+Tab'));
  await expect(control).toBeFocused();
}

const THEME = {
  '--cedar-color-primary': 'rgb(80, 20, 120)',
  '--cedar-surface-raised': 'rgb(255, 250, 240)',
  '--cedar-control-border-default': 'rgb(90, 60, 30)',
  '--cedar-text-muted': 'rgb(70, 70, 110)',
};

test('shared tokens an ancestor sets reach the designer', async ({ page }) => {
  const designer = await openDesigner(page);
  await setOnPage(page, THEME);
  await expect(designer.locator('.app-shell')).toHaveCSS('background-color', 'rgb(255, 250, 240)');
  const card = designer.locator('app-field-card').first();
  await expect(card.locator('.field-type-icon')).toHaveCSS('color', 'rgb(80, 20, 120)');
  await expect(card.locator('.field-type-label')).toHaveCSS('color', 'rgb(70, 70, 110)');
  const panel = await openSettings(card, 'Metadata');
  await expect(panel.locator('input[id^="field-identifier-"]')).toHaveCSS('border-top-color', 'rgb(90, 60, 30)');
});

test('shared tokens an ancestor sets reach the field designer', async ({ page }) => {
  await page.goto('/field-host.html');
  await setOnPage(page, THEME);
  const dialog = page.locator('cedar-embeddable-field-designer dialog');
  await expect(dialog).toHaveCSS('background-color', 'rgb(255, 250, 240)');
  await dialog.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.locator('cedar-embeddable-field-designer .field-type-icon')).toHaveCSS('color', 'rgb(80, 20, 120)');
});

test('a page that sets no token gets the compiled ones', async ({ page }) => {
  const designer = await openDesigner(page);
  await expect(designer).toHaveCSS('font-size', '14px');
  expect(await designer.evaluate((host) => getComputedStyle(host).fontFamily)).toContain('CEDAR Roboto');
  await expect(designer.locator('.app-shell')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(designer.locator('app-field-card').first().locator('.field-type-icon')).toHaveCSS(
    'color',
    'rgb(15, 118, 134)',
  );
});

test("the page's control overrides reach focus, an unnamed field and a static field's value", async ({ page }) => {
  const designer = await openDesigner(page);
  await setOnPage(page, {
    '--cedar-control-focus': 'rgb(1, 2, 3)',
    '--cedar-control-error': 'rgb(4, 5, 6)',
    '--cedar-control-border': 'rgb(7, 8, 9)',
    '--cedar-control-radius': '7px',
    '--cedar-control-font-size': '15px',
  });
  const toggle = designer.locator('.panel-toggle').first();
  await focusFromKeyboard(page, toggle);
  await expect(toggle).toHaveCSS('outline-color', 'rgb(1, 2, 3)');
  await expect(toggle).toHaveCSS('outline-width', '2px');

  const name = designer.locator('app-field-card textarea.field-name').first();
  await name.evaluate((element) => {
    element.setAttribute('aria-invalid', 'true');
  });
  expect(await name.evaluate((element) => getComputedStyle(element).getPropertyValue('--unnamed-line').trim())).toBe(
    'rgb(4, 5, 6)',
  );

  await designer.evaluate((host) => {
    const card = host.shadowRoot!.querySelector('app-field-card')!;
    const scope = [...card.querySelector('.field-header')!.attributes].find((a) => a.name.startsWith('_ngcontent'))!;
    const box = document.createElement('textarea');
    box.className = 'field-content-control';
    box.id = 'probe';
    box.setAttribute(scope.name, '');
    card.append(box);
  });
  const content = designer.locator('#probe');
  await expect(content).toHaveCSS('border-top-color', 'rgb(7, 8, 9)');
  await expect(content).toHaveCSS('border-top-left-radius', '7px');
  await expect(content).toHaveCSS('font-size', '15px');
});

test("the divider of the Overview takes the shared ring in the page's focus colour", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const designer = await openDesigner(page);
  await setOnPage(page, { '--cedar-control-focus': 'rgb(1, 2, 3)' });
  const divider = designer.locator('.overview-panel__resize');
  await focusFromKeyboard(page, divider);
  await expect(divider).toHaveCSS('outline-color', 'rgb(1, 2, 3)');
  await expect(divider).toHaveCSS('outline-offset', '2px');
});

test("the designer's size does not follow the page's root font size", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const designer = await openDesigner(page);
  await designer.locator('.user-menu-trigger').click();
  await designer.locator('.user-menu-dropdown').getByRole('button', { name: 'Preferences', exact: true }).click();
  const panel = designer.locator('.preferences-panel');
  await expect(panel).toBeVisible();
  const sizes = () =>
    designer.evaluate((host) =>
      [...host.shadowRoot!.querySelectorAll('.app-shell, .preferences-panel, .preferences-panel *')]
        .map((element) => (element as HTMLElement).offsetWidth + 'x' + (element as HTMLElement).offsetHeight)
        .filter((size) => !size.includes('undefined')),
    );
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const before = await sizes();
  expect(await panel.evaluate((element) => (element as HTMLElement).offsetWidth)).toBe(672);
  await page.addStyleTag({ content: 'html { font-size: 62.5%; }' });
  expect(await sizes()).toEqual(before);
});

test('library groups show a chevron that turns when the group closes', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const designer = await openDesigner(page);
  await designer.locator('.user-menu-trigger').click();
  await designer.locator('.user-menu-dropdown').getByRole('button', { name: 'Preferences', exact: true }).click();
  await designer.locator('.preferences-choice input').last().check();
  await designer.locator('.settings-dialog-done').click();
  const group = designer.locator('.btn-library-toggle').first();
  const icon = group.locator('app-icon.library-toggle-icon');
  await expect(icon.locator('svg')).toHaveAttribute('data-cedar-icon', /.+/);
  await expect(icon.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(group).toHaveAccessibleName((await group.locator('.library-toggle-text').innerText()).trim());
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(icon).toHaveCSS('transform', 'none');
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(icon).not.toHaveCSS('transform', 'none');
  await expect(designer.locator('.sidebar-container')).toHaveCSS('width', '288px');
  await designer.locator('.btn-collapse').click();
  await expect(designer.locator('.sidebar-container')).toHaveCSS('width', '48px');
  await expect(designer.locator('.designer-scroll')).toHaveCSS('padding-left', '48px');
});
