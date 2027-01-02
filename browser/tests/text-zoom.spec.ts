import { type Page, expect, test } from '@playwright/test';
import { openDesigner, openSettings } from './support';

/**
 * Whether the designer keeps its text whole under Firefox's text-only zoom at 200%, which enlarges
 * text and leaves every length in pixels as it was. Two preferences make Firefox apply it itself, so
 * nothing here is emulated. No other engine has them, so the configuration runs this file in the
 * Firefox project alone.
 */
const SCALE = 2;
test.use({
  launchOptions: [
    async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        // The scale the operating system would ask for, applied to text rather than to the page.
        firefoxUserPrefs: { 'ui.textScaleFactor': 100 * SCALE, 'browser.display.os-zoom-behavior': 2 },
      }),
    { scope: 'worker' },
  ],
});

/** A preference Firefox no longer reads would leave the text at its size and every check passing. */
async function expectTextZoom(page: Page): Promise<void> {
  const size = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.fontSize = '10px';
    document.body.append(probe);
    const drawn = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return drawn;
  });
  expect(size, '10px text as Firefox draws it').toBe(10 * SCALE);
}

for (const width of [1440, 1280, 1024, 800])
  test(`an empty Annotation property IRI box shows its whole example at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const designer = await openDesigner(page);
    await expectTextZoom(page);
    const card = designer.locator('[id^=field-card-]').first();
    await card.getByRole('textbox', { name: 'Enter field name' }).focus();
    const panel = await openSettings(card, 'Annotations');
    const property = panel.getByRole('textbox', { name: 'New annotation property IRI', exact: true });
    const drawn = await property.evaluate((element) => {
      const box = element as HTMLInputElement;
      // A box reports how far its value runs, and never its placeholder, so it holds the example as a value.
      box.value = box.placeholder;
      const width = { needed: box.scrollWidth, shown: box.clientWidth };
      box.value = '';
      const row = box.closest('.add-row')!;
      const right = row.getBoundingClientRect().right;
      return {
        ...width,
        example: box.placeholder,
        beyond: [...row.children].filter((child) => child.getBoundingClientRect().right > right + 1).length,
      };
    });
    expect(drawn.example).toBe('https://example.org/property');
    expect(drawn.needed, 'width of the example against its box').toBeLessThanOrEqual(drawn.shown);
    expect(drawn.beyond, "the row's boxes that reach past its end").toBe(0);
  });
