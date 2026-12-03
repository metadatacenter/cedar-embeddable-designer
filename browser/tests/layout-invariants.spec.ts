/**
 * What the designer's own layout must hold for, whatever is on the page.
 *
 * The visual half of the test strategy usually means screenshots, and screenshots
 * answer a different question from this one. A baseline says "this is what it looked
 * like when someone approved it", and every deliberate change makes it red. These
 * say "no card clips its own text, nothing escapes its box, the column is a column",
 * which stays true across every redesign and needs no approval to remain meaningful.
 * So they cost nothing to keep and they never teach anyone to reach for
 * --update-snapshots.
 *
 * Every claim here passed the first time it was run, which is worth saying plainly:
 * this is a ratchet, not a bug report. It holds the layout where it already is. The
 * numbers in it were measured rather than chosen — 292 to 377 pixels tall and 848
 * wide across all twenty-six types — and the budget sits just above the range so
 * that growth is caught while ordinary variation is not.
 *
 * The palette is read off the page rather than listed here, so a field type added to
 * the designer is covered by every claim below without this file being touched. That
 * is the same rule the model matrices follow, for the same reason: a list of types
 * written into a test is a list that goes stale.
 *
 * Soft assertions throughout. One setup places all twenty-six cards, and a layout
 * failure is nearly always several failures at once — the first offender is rarely
 * the informative one, and re-running to find the next is how a suite like this
 * becomes something people skip.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesigner, applyPreset } from './support';
import { auditLayout } from './support-layout';
import { PALETTE_FIELD_TYPES } from '../../src/app/core/models/types';

const DESIGNER = 'cedar-embeddable-designer';

/** Cards whose disclosure rows do not share a left edge, which is this suite's own claim. */
async function misalignedRows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('cedar-embeddable-designer')!.shadowRoot!;
    const offenders: string[] = [];
    for (const card of root.querySelectorAll('[id^=field-card-]')) {
      const label = (card.querySelector('input') as HTMLInputElement | null)?.value || card.id;
      const lefts = [
        ...new Set([...card.querySelectorAll('summary')].map((row) => Math.round(row.getBoundingClientRect().left))),
      ];
      if (lefts.length > 1) offenders.push(`${label}: disclosure rows start at ${lefts.join(', ')}`);
    }
    return offenders;
  });
}

/**
 * The tallest a field card may be, measured and then rounded up.
 *
 * Cards ran 292 to 377 pixels across the whole palette when this was written, all of
 * them showing their name, their preview and four collapsed disclosure rows. The
 * budget is a ratchet on the designer's appetite for vertical space, which is the
 * complaint an author makes first about a form builder: raise it deliberately, with
 * a reason, or not at all.
 */
const HEIGHT_BUDGET = 420;

/** Every field type the palette offers, by the label its button shows. */
async function paletteLabels(page: Page): Promise<string[]> {
  const designer = page.locator(DESIGNER);
  await designer
    .getByRole('button', { name: /^Add field$/ })
    .first()
    .click();
  const picker = designer.locator('app-field-type-picker');
  await picker.locator('.btn-field-item').first().waitFor({ state: 'visible' });
  const labels = await picker.locator('.btn-field-item .field-item-label').allTextContents();
  await page.keyboard.press('Escape');
  return labels.map((label) => label.trim()).filter(Boolean);
}

/**
 * The designer with one card of every type on it.
 *
 * Modular is the preset that hides no type, so it is the one that can show the whole
 * palette at once. Waiting on the card count rather than on the last click: adding a
 * field scrolls its card in smoothly, so the click resolves before the card is laid
 * out and a measurement taken straight afterwards reads a card that is still moving.
 */
async function everyTypeOnPage(page: Page): Promise<string[]> {
  // Placing every type through the palette takes Firefox 24 to 28 seconds on a workstation and
  // longer on a CI runner, against a default limit of 30.
  test.slow();
  await openDesigner(page);
  await applyPreset(page, 'modular');
  const designer = page.locator(DESIGNER);
  const cardsBefore = await designer.locator('[id^=field-card-]').count();
  const labels = await paletteLabels(page);

  for (const [index, label] of labels.entries()) {
    await designer
      .getByRole('button', { name: /^Add field$/ })
      .first()
      .click();
    // This fixture measures every card, not pointer targeting during the previous
    // card's smooth scroll. Keyboard activation keeps setup independent of that motion.
    await designer.locator('app-field-type-picker').getByRole('button', { name: label, exact: true }).press('Enter');
    const name = designer.locator('[aria-label="Enter field name"]:focus');
    await name.fill(label);
    // Finish name validation before opening the next palette. Otherwise its deferred
    // blur update can move the next palette button during a pointer activation.
    await name.press('Tab');
    await expect(designer.locator('[id^=field-card-]')).toHaveCount(cardsBefore + index + 1);
  }
  await expect
    .poll(async () => designer.locator('[id^=field-card-]').count(), { timeout: 15_000 })
    .toBe(cardsBefore + labels.length);
  return labels;
}

test('the whole palette lays out without clipping, escaping or drifting', async ({ page }) => {
  const labels = await everyTypeOnPage(page);
  const textareas = page.locator('cedar-embeddable-designer textarea');
  expect(await textareas.count()).toBeGreaterThan(0);
  for (const textarea of await textareas.all()) {
    await expect(textarea).toHaveCSS('resize', 'none');
  }
  const cards = page.locator('cedar-embeddable-designer .field-drag-container');
  expect(await cards.count()).toBeGreaterThan(0);
  for (const card of await cards.all()) {
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      await expect(card).toHaveCSS(`border-${edge}-width`, '1px');
      await expect(card).toHaveCSS(`border-${edge}-style`, 'solid');
    }
    const colors = await card.evaluate((node) => {
      const css = getComputedStyle(node);
      const expected = css
        .getPropertyValue(
          node.classList.contains('invalid')
            ? '--cedar-status-error-text'
            : node.classList.contains('selected')
              ? '--cedar-color-primary'
              : '--cedar-border-rule',
        )
        .trim();
      const probe = document.createElement('span');
      probe.style.color = expected;
      node.appendChild(probe);
      const tokenColor = getComputedStyle(probe).color;
      probe.remove();
      return { actual: css.borderTopColor, expected: tokenColor };
    });
    expect(colors.actual).toBe(colors.expected);
  }
  const { clipped, escaped, geometry } = await auditLayout(page);
  const misaligned = await misalignedRows(page);

  // The palette itself, so a type that stopped being offered is not silently uncovered.
  expect(labels).toEqual(Object.values(PALETTE_FIELD_TYPES).map((type) => type.label));

  expect.soft(clipped, 'text a card cannot show in the space it gives it').toEqual([]);
  expect.soft(escaped, 'content reaching outside the card that holds it').toEqual([]);
  expect.soft(misaligned, 'disclosure rows that do not share a left edge').toEqual([]);

  // One column: every card the same width, whatever it holds.
  const widths = [...new Set(geometry.map((card) => card.width))];
  expect.soft(widths, 'cards of differing widths in one column').toHaveLength(1);

  const overBudget = geometry.filter((card) => card.height > HEIGHT_BUDGET);
  expect
    .soft(
      overBudget.map((card) => `${card.label} at ${card.height}px`),
      `cards taller than ${HEIGHT_BUDGET}px`,
    )
    .toEqual([]);
});

/**
 * Sideways scrolling, at the width the designer is built for and at a narrow one.
 *
 * Its own test because it is a property of the page rather than of a card, and
 * because the narrow case is the one that breaks: a fixed width or an unwrapped row
 * shows up nowhere else and makes every card unreachable at the right edge.
 */
test.describe('the page never scrolls sideways', () => {
  /*
   * 375 is the width that earned its place. At 1280 and 768 the designer was clean,
   * and at 375 three separate rules pushed content out: a settings label that would
   * not shrink below its input, the header's action group, and the template header's
   * own row — together scrolling the page 109px sideways and putting the right edge
   * of every card out of reach. None of that was visible at the two wider sizes.
   */
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'narrow', width: 768, height: 900 },
    { name: 'phone', width: 375, height: 900 },
  ]) {
    test(`at ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await everyTypeOnPage(page);
      const { pageOverflow } = await auditLayout(page);

      expect(pageOverflow, `${viewport.name} scrolls ${pageOverflow}px sideways`).toBeLessThanOrEqual(0);
    });
  }
});

/**
 * What the boxes in a settings tab share, measured in every tab of every type.
 *
 * A box that holds one line takes one height, whichever tab it is on, and a text area that holds one
 * line shows it where an input shows its line. A tab whose boxes took the authoring tables' density,
 * and a text area whose one line sat at its top, each passed every other claim in this file while
 * they read as wrong at a glance.
 */
test('every settings tab of every type draws its one-line boxes at one height, with their text centred', async ({
  page,
}) => {
  test.slow();
  await everyTypeOnPage(page);
  const designer = page.locator(DESIGNER);
  const heights = new Map<number, string[]>();
  const offCentre: string[] = [];
  for (const card of await designer.locator('app-field-card').all()) {
    const label = await card.locator('.field-name').inputValue();
    const toggle = card.locator('app-field-settings .settings-toggle');
    await toggle.scrollIntoViewIfNeeded();
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    const tabs = card.locator('app-field-settings [role=tab]');
    await expect(tabs.first()).toBeVisible();
    for (const tab of await tabs.all()) {
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      const where = `${label} / ${(await tab.textContent())!.trim()}`;
      const boxes = await card.evaluate((element) => {
        const panel = element.querySelector('app-field-settings [role=tabpanel]:not([hidden])');
        if (!panel) return [];
        return [
          ...panel.querySelectorAll<HTMLElement>(
            'input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select:not([multiple]):not([size]), textarea',
          ),
        ]
          .filter((box) => box.getClientRects().length > 0)
          .map((box) => {
            const css = getComputedStyle(box);
            const line = parseFloat(css.lineHeight);
            const top = parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop);
            const height = box.getBoundingClientRect().height;
            return {
              box: `${box.localName}${box.getAttribute('name') ? `[name=${box.getAttribute('name')}]` : ''}`,
              height,
              // A borderless box is written on, not filled in, and draws no box to compare.
              drawn: parseFloat(css.borderTopWidth) > 0,
              // A one-row text area holds one line until it grows past its minimum height or overflows.
              oneLine:
                !(box instanceof HTMLTextAreaElement) ||
                (box.rows === 1 &&
                  height <= (parseFloat(css.minHeight) || 0) + 1 &&
                  box.scrollHeight <= box.clientHeight + 1),
              // Only a text area places its line itself; an input and a select centre theirs.
              centreOffset: box.localName === 'textarea' ? top + line / 2 - height / 2 : 0,
            };
          });
      });
      for (const box of boxes) {
        if (!box.drawn || !box.oneLine) continue;
        const height = Math.round(box.height);
        heights.set(height, [...(heights.get(height) ?? []), `${where}: ${box.box}`]);
        if (Math.abs(box.centreOffset) > 1)
          offCentre.push(`${where}: ${box.box} sets its line ${box.centreOffset.toFixed(1)}px from its centre`);
      }
    }
  }
  expect(heights.size, 'one-line boxes were measured').toBeGreaterThan(0);
  expect
    .soft(
      [...heights.entries()].map(([height, boxes]) => `${height}px: ${boxes.length} boxes, first ${boxes[0]}`),
      'one-line boxes of differing heights in the settings tabs',
    )
    .toHaveLength(1);
  expect.soft(offCentre, 'one-line text areas whose line is not centred').toEqual([]);
});

/**
 * A header's labels on one line share their line. The type stands between Name and Version on the
 * template's header, and between the name and the actions on a field's; a few pixels lower or higher
 * than the text beside it reads as a mistake.
 */
for (const width of [1440, 768]) {
  test(`header labels on one line share it at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const designer = await openDesigner(page);
    const lines = await designer.evaluate((host) => {
      const root = host.shadowRoot!;
      const textBox = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = range.getClientRects()[0];
        return { top: box.top, bottom: box.bottom };
      };
      const header = root.querySelector('.template-header-card')!;
      const field = root.querySelector('app-field-card')!;
      return {
        template: [
          textBox(header.querySelector('.template-field-label')!),
          textBox(header.querySelector('.container-type-label')!),
          textBox(header.querySelector('.version-group .template-field-label')!),
        ],
        field: [textBox(field.querySelector('.field-type-label')!)],
        name: field.querySelector('.field-name')!.getBoundingClientRect().top,
        nameLine: parseFloat(getComputedStyle(field.querySelector('.field-name')!).lineHeight),
      };
    });
    const centres = lines.template.map((line) => (line.top + line.bottom) / 2);
    expect(Math.max(...centres) - Math.min(...centres), 'Name, the type and Version').toBeLessThanOrEqual(1);
    const type = (lines.field[0].top + lines.field[0].bottom) / 2;
    expect(Math.abs(type - (lines.name + lines.nameLine / 2)), "a field's type and its name").toBeLessThanOrEqual(1);
  });
}
