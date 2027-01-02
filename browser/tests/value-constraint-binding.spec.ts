import { test, expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility-gate';
import { openDesigner, openSettings, currentTemplate, child, tabKey } from './support';
import { buildTemplate, templateToJson } from '../../src/app/core/model/cedar-template';
import type { CedConstraintSearchFilters } from '../../src/app/ced-public-api';
import type { Field } from '../../src/app/core/models/types';

/**
 * Binding an unbound field to a published value constraint through the host's
 * `valueConstraintSource`: the picker the Constraint tab offers, its search, the datatypes it asks
 * for and the ones it hides, Load more, the binding it makes, a default the constraint refuses, and
 * the stored reference read back.
 */
const VC = 'https://repo.metadatacenter.org/value-constraints/';
const constraints = [
  { n: 1, name: 'Specimen code', datatype: 'xsd:string', rules: { minLength: 4, regex: '^SP-[0-9]+$' } },
  { n: 2, name: 'Specimen label', datatype: 'xsd:string', rules: { maxLength: 40 } },
  { n: 3, name: 'Collection date', datatype: 'xsd:date', rules: {} },
  { n: 4, name: 'Collection moment', datatype: 'xsd:dateTime', rules: {} },
  { n: 5, name: 'Collection time', datatype: 'xsd:time', rules: {} },
  { n: 6, name: 'Specimen legacy', datatype: null, rules: { maxLength: 80 } },
];

const composedConstraints = [
  {
    n: 7,
    name: 'Vascular subset',
    datatype: 'iri',
    ruleKinds: ['branch'],
    rules: {
      includeInactive: true,
      values: [
        {
          type: 'branch',
          sourceAcronym: 'ISSVA',
          sourceName: 'ISSVA',
          termBaseIri: 'http://purl.example.org/ISSVA_036',
          termBaseLabel: 'Capillary malformation',
          termMaxDepth: 1,
          operator: 'descendant-of',
        },
      ],
      exclude: [
        {
          type: 'class',
          sourceAcronym: 'ISSVA',
          termIri: 'http://purl.example.org/ISSVA_103',
          termType: 'class',
          termLabel: 'Nevus simplex',
        },
      ],
    },
  },
];

const field = (overrides: Partial<Field>): Field =>
  ({
    id: 1,
    type: 'text',
    name: 'Specimen',
    status: 'optional',
    allowMultiple: false,
    defaultValue: { kind: 'none' },
    ...overrides,
  }) as Field;

type SearchCall = CedConstraintSearchFilters & { query: string; cursor?: string };

/** Page two results at a time. Legacy sources ignore datatypes so the picker must still check them.
 * Filter-aware sources apply all criteria before paging, like the Designer host. */
async function withSource(
  page: Page,
  fields: Field[],
  sourceConstraints: readonly {
    n: number;
    name: string;
    version?: string;
    description?: string;
    datatype: string | null;
    rules: Record<string, unknown>;
    categories?: string[];
    ruleKinds?: string[];
  }[] = constraints,
  filters = false,
  failOnce?: { query: string; cursor?: string } | 'load',
): Promise<void> {
  const doc = templateToJson(
    buildTemplate({ name: 'Bindings', description: '', identifier: 'urn:bindings', version: '0.0.1', fields }),
  );
  await page.evaluate(
    ({ doc, constraints, VC, filters, failOnce }) => {
      const id = (n: number) => `${VC}${n}0000000-0000-4000-8000-000000000000`;
      const calls: SearchCall[] = [];
      (window as unknown as { __vcCalls: typeof calls }).__vcCalls = calls;
      const host = document.querySelector('cedar-embeddable-designer') as unknown as Record<string, unknown>;
      host['valueConstraintSource'] = {
        ...(filters
          ? {
              categoryTree: async () => [
                {
                  id: 'lab',
                  name: 'Laboratory science',
                  children: [
                    { id: 'samples', name: 'Biospecimens' },
                    { id: 'culture', name: 'Culture' },
                  ],
                },
                { id: 'other', name: 'Other' },
                ...[
                  'Curation & Collections',
                  'Metadata Scope',
                  'Programs & Consortia',
                  'Standards & Frameworks',
                  'FHIR',
                ].map((name, i) => ({ id: 'group' + i, name })),
                ...['Research', 'Standards'].map((name) => ({
                  id: name,
                  name,
                  children: [{ id: name + '-events', name: 'Adverse Events' }],
                })),
              ],
              ruleKinds: ['enumerated', 'branch', 'ontology', 'reference', 'intersection'],
            }
          : {}),
        search: async (query: string, options: Omit<SearchCall, 'query'>) => {
          const { cursor, datatypes, category, ruleKinds } = options;
          calls.push({ query, cursor, datatypes, category, ruleKinds });
          if (failOnce && failOnce !== 'load' && failOnce.query === query && failOnce.cursor === cursor) {
            failOnce = undefined;
            throw new Error('Search unavailable');
          }
          const matching = constraints.filter((c) => {
            if (!c.name.toLowerCase().includes(query.toLowerCase())) return false;
            if (!filters) return true;
            if (ruleKinds && !ruleKinds.some((rule) => c.ruleKinds?.includes(rule))) return false;
            if (datatypes && !datatypes.includes(c.datatype ?? '')) return false;
            if (!category) return true;
            const belongs = (id: string) => !!c.categories?.includes(id);
            return category.match === 'all' ? category.ids.every(belongs) : category.ids.some(belongs);
          });
          const offset = Number(options.cursor ?? 0);
          const page = matching.slice(offset, offset + 2);
          return {
            results: page.map((c) => ({
              id: id(c.n),
              name: c.name,
              description: c.description,
              version: c.version ?? '1.0.0',
              status: 'bibo:published',
              datatype: c.datatype,
              ruleKinds: c.ruleKinds,
            })),
            ...(offset + 2 < matching.length ? { nextCursor: String(offset + 2) } : {}),
          };
        },
        load: async (vcId: string) => {
          if (failOnce === 'load') {
            failOnce = undefined;
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            throw new Error('Definition unavailable');
          }
          const c = constraints.find((candidate) => id(candidate.n) === vcId)!;
          return {
            '@id': vcId,
            '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
            'schema:schemaVersion': '1.7.0',
            'schema:name': c.name,
            'schema:description': `${c.name}, as the repository publishes it.`,
            'pav:version': c.version ?? '1.0.0',
            'bibo:status': 'bibo:published',
            _valueConstraints: { datatype: c.datatype ?? 'xsd:string', ...c.rules },
          };
        },
      };
      host['template'] = doc;
    },
    { doc, constraints: sourceConstraints, VC, filters, failOnce },
  );
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __vcCalls: SearchCall[] }).__vcCalls);

test('an unbound field offers no published value constraint when the host provides no source', async ({ page }) => {
  const designer = await openDesigner(page);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await expect(panel.getByRole('button', { name: 'Use published value constraint…' })).toHaveCount(0);
});

test('an unbound text field binds to a published value constraint chosen in the picker', async ({ page }) => {
  const designer = await openDesigner(page);
  await withSource(page, [field({ textConstraints: { minLength: 2, maxLength: null, regex: null } })]);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await expect(panel.locator('[name=minLength]')).toBeEditable();

  await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
  const dialog = panel.locator('dialog.vc-bind-picker-dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Choose a published value constraint' })).toBeVisible();
  const search = dialog.getByRole('searchbox', { name: 'Search published value constraints' });
  await expect(search).toBeFocused();
  const names = dialog.locator('.vc-candidate-meta strong');
  await expect(dialog.locator('app-constraint-filter')).toHaveCount(0);
  await expect(names).toHaveText(['Specimen code', 'Specimen label']);
  expect((await calls(page))[0]).toMatchObject({ query: '', datatypes: ['xsd:string'] });

  const done = dialog.getByRole('button', { name: 'Done' });
  await expect(dialog.getByRole('button', { name: 'Bind', exact: true })).toHaveCount(0);
  await expect(done).toBeDisabled();
  const label = dialog.getByRole('row', { name: 'Select Specimen label' });
  await label.click();
  await expect(label).toHaveAttribute('aria-selected', 'true');
  await expect(done).toBeEnabled();

  // The next pages hold only constraints a text field cannot bind, and one stating no datatype.
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(names).toHaveText(['Specimen code', 'Specimen label']);
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(names).toHaveText(['Specimen code', 'Specimen label', 'Specimen legacy']);
  await expect(dialog.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await expect(label).toHaveAttribute('aria-selected', 'true');
  await search.pressSequentially('code');
  await expect(done).toBeDisabled();
  await expect(names).toHaveText(['Specimen code']);
  expect((await calls(page)).at(-1)).toMatchObject({ query: 'code', datatypes: ['xsd:string'] });
  await expect(dialog.locator('.vc-candidate-row .vc-badge')).toHaveText(['Version 1.0.0', 'Text']);

  await dialog.getByRole('row', { name: 'Select Specimen code' }).click();
  await expect(panel.locator('.vc-identity')).toHaveCount(0);
  await done.click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);
  const card = panel.locator('.vc-identity');
  await expect(card).toBeFocused();
  await expect(card).toHaveAccessibleDescription('Specimen code 1.0.0');
  await expect(card.locator('.vc-identity-name')).toHaveText('Specimen code');
  await expect(card.locator('.vc-identity-version')).toHaveText('1.0.0');
  await expect(panel.getByRole('button', { name: 'Detach' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Use published value constraint…' })).toHaveCount(0);
  await expect(panel.locator('[name=minLength]')).not.toBeEditable();
  const detach = panel.getByRole('button', { name: 'Detach', exact: true });
  await detach.press('Enter');
  await panel
    .getByRole('region', { name: 'Confirm detaching value constraint' })
    .getByRole('button', { name: 'Cancel' })
    .press('Enter');
  await expect(detach).toBeFocused();

  // The stored reference reads back as the same binding.
  const saved = await currentTemplate(page);
  const stored = child(saved, 'Specimen');
  expect(stored['_valueConstraintRef']).toEqual({ id: `${VC}10000000-0000-4000-8000-000000000000`, version: '1.0.0' });
  expect((stored['_valueConstraints'] as Record<string, unknown>)['minLength']).toBe(4);
  await page.evaluate((doc) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as Record<string, unknown>)['template'] = doc;
  }, saved);
  const reopened = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await expect(reopened.locator('.vc-identity .vc-identity-name')).toHaveText('Specimen code');
  await expect(reopened.getByRole('button', { name: 'Use published value constraint…' })).toHaveCount(0);
});

for (const width of [1280, 375]) {
  test(`at ${width}: the published constraint grid keeps metadata and its actions accessible`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const designer = await openDesigner(page, '?picker=stub');
    const name = 'Vascular subset';
    const description = 'Terms for describing capillary malformations.';
    await withSource(
      page,
      [field({ type: 'controlledTerms', name: 'Diagnosis' })],
      [
        { ...composedConstraints[0], name, description },
        {
          ...composedConstraints[0],
          n: 8,
          name: 'Constraint'.repeat(8),
          ruleKinds: ['enumerated', 'reference', 'intersection'],
        },
      ],
    );
    const panel = await openSettings(designer.locator('app-field-card').first());
    const trigger = panel.getByRole('button', { name: 'Use published value constraint…' });
    const defaultValue = panel.getByRole('group', { name: 'Default value', exact: true });
    await expect(defaultValue).toBeVisible();
    const box = (await defaultValue.boundingBox())!;
    const button = (await trigger.boundingBox())!;
    expect(button.y).toBeGreaterThanOrEqual(box.y + box.height);
    expect(Math.abs(button.x + button.width - (box.x + box.width))).toBeLessThan(1);
    await panel.getByRole('button', { name: 'Select controlled-term constraints' }).focus();
    await page.keyboard.press(tabKey(page));
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = panel.getByRole('dialog', { name: 'Choose a published value constraint' });
    const search = dialog.getByRole('searchbox', { name: 'Search published value constraints' });
    await expect(search).toBeFocused();
    await expect(search).toHaveAttribute('placeholder', 'Search by name');
    const table = dialog.getByRole('grid', { name: 'Search results' });
    const row = table.getByRole('row').filter({ hasText: name });
    await expect(row.getByText(description)).toBeVisible();
    await expect(table.locator('.type-cell')).toHaveText([
      'Branch',
      'Listed terms, Referenced value constraint, Intersection',
    ]);
    await expect(row.locator('.version-cell')).toContainText('1.0.0');
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    const done = dialog.getByRole('button', { name: 'Done' });
    await expect(cancel).toBeInViewport();
    await expect(done).toBeInViewport();
    await expect(done).toBeDisabled();
    await row.getByText(description).click();
    await expect(row).toHaveAttribute('aria-selected', 'true');
    await expect(row.locator('[key="check"]')).toBeVisible();
    await expect(done).toBeEnabled();
    if (width > 600) {
      for (const heading of ['Name', 'Version', 'Rule kind'])
        await expect(table.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
    }
    for (const region of [dialog, dialog.locator('.table-scroll')])
      expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expectAccessible(page, 'published value constraints');
    await search.fill('no match');
    await expect(done).toBeDisabled();
    await expect(table.getByRole('status')).toHaveText('No compatible published value constraints found.');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(trigger).toBeFocused();
  });

  test(`at ${width}: the value-constraint picker's one-line boxes match the Constraint panel height`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const designer = await openDesigner(page);
    await withSource(page, [field({ type: 'text', name: 'Specimen identifier' })]);
    const panel = await openSettings(designer.locator('app-field-card').first());
    await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
    const dialog = panel.getByRole('dialog', { name: 'Choose a published value constraint' });
    await expect(dialog.getByRole('searchbox', { name: 'Search published value constraints' })).toBeVisible();
    const heights = await panel.evaluate((section) => {
      const selector =
        'input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select:not([multiple]):not([size]), textarea';
      return [...section.querySelectorAll<HTMLElement>(selector)]
        .filter((box) => box.getClientRects().length > 0 && parseFloat(getComputedStyle(box).borderTopWidth) > 0)
        .map((box) => Math.round(box.getBoundingClientRect().height));
    });
    expect(heights.length).toBeGreaterThanOrEqual(2);
    expect(new Set(heights)).toEqual(new Set([heights[0]]));
  });
}

test('the grid stages one choice and Cancel discards it without touching the field', async ({ page }) => {
  const designer = await openDesigner(page);
  await withSource(page, [field({})]);
  const panel = await openSettings(designer.locator('app-field-card').first());
  const before = await currentTemplate(page);
  const trigger = panel.getByRole('button', { name: 'Use published value constraint…' });
  await trigger.click();
  const dialog = panel.getByRole('dialog', { name: 'Choose a published value constraint' });
  const rows = dialog.getByRole('row', { name: /^Select / });
  const done = dialog.getByRole('button', { name: 'Done' });
  await expect(rows).toHaveCount(2);
  await page.keyboard.press(tabKey(page));
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(rows.last()).toBeFocused();
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await expect(rows.last()).toHaveAttribute('aria-selected', 'true');
  await expect(rows.first()).toHaveAttribute('aria-selected', 'false');
  await expect(done).toBeEnabled();
  expect(await currentTemplate(page)).toEqual(before);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
  expect(await currentTemplate(page)).toEqual(before);
  await trigger.click();
  await expect(rows).toHaveCount(2);
  await expect(done).toBeDisabled();
  await rows.first().click();
  await rows.last().click();
  await expect(dialog.getByRole('row', { selected: true })).toHaveCount(1);
  await done.click();
  await expect(panel.locator('.vc-identity-name')).toHaveText('Specimen label');
});

test('a default the chosen constraint refuses is cleared only when the author says so', async ({ page }) => {
  const designer = await openDesigner(page);
  await withSource(page, [field({ defaultValue: { kind: 'literal', value: 'SP' } })]);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
  const dialog = panel.locator('dialog.vc-bind-picker-dialog[open]');
  const code = dialog.getByRole('row', { name: 'Select Specimen code' });
  const done = dialog.getByRole('button', { name: 'Done' });
  await code.click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await done.click();
  await expect(dialog.getByRole('alert')).toContainText(
    "The field's current default value is not valid under Specimen code.",
  );
  await expect(panel.locator('.vc-identity')).toHaveCount(0);
  await expect(done).toBeDisabled();
  await dialog.getByRole('row', { name: 'Select Specimen label' }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(done).toBeEnabled();
  await code.click();
  await done.click();
  await dialog.getByRole('button', { name: 'Clear default and bind' }).click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);
  await expect(panel.locator('.vc-identity .vc-identity-name')).toHaveText('Specimen code');
  const stored = child(await currentTemplate(page), 'Specimen');
  expect(stored['_valueConstraintRef']).toMatchObject({ version: '1.0.0' });
  expect((stored['_valueConstraints'] as Record<string, unknown>)['defaultValue']).toBeUndefined();
});

test('a date field filters by Date and Date Time, and Escape closes the picker', async ({ page }) => {
  const designer = await openDesigner(page);
  await withSource(page, [
    field({
      type: 'date',
      name: 'Collected',
      temporal: { type: 'xsd:date', granularity: 'day', timezoneEnabled: false, inputTimeFormat: null },
    }),
  ]);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  const trigger = panel.getByRole('button', { name: 'Use published value constraint…' });
  await trigger.click();
  const dialog = panel.locator('dialog.vc-bind-picker-dialog[open]');
  await dialog.getByRole('searchbox').pressSequentially('collection');
  await expect(dialog.locator('.vc-candidate-meta strong')).toHaveText(['Collection date', 'Collection moment']);
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(dialog.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await expect(dialog.locator('.vc-candidate-meta strong')).toHaveText(['Collection date', 'Collection moment']);
  expect((await calls(page)).at(-1)).toMatchObject({ datatypes: ['xsd:date', 'xsd:dateTime'] });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const types = dialog.locator('.type-cell');
  await expect(dialog.getByRole('columnheader', { name: 'Datatype', exact: true })).toBeVisible();
  await expect(types).toHaveText(['Date', 'Date Time']);
  await expect(button('Rule kind')).toHaveCount(0);
  await button('Datatype').click();
  const options = dialog.getByRole('dialog', { name: 'Datatype' });
  await expect(options.getByRole('checkbox')).toHaveCount(2);
  const date = options.getByRole('checkbox', { name: 'Date', exact: true });
  const dateTime = options.getByRole('checkbox', { name: 'Date Time', exact: true });
  await expect(date).toBeFocused();
  await page.keyboard.press(tabKey(page, 'Shift+Tab'));
  await expect(button('Apply')).toBeFocused();
  await page.keyboard.press(tabKey(page));
  await expect(date).toBeFocused();
  await dateTime.check();
  await button('Apply').click();
  await expect(button('Datatype: Date Time')).toBeVisible();
  await expect(types).toHaveText(['Date Time']);
  expect((await calls(page)).at(-1)).toMatchObject({ query: 'collection', datatypes: ['xsd:dateTime'] });
  await button('Datatype: Date Time').click();
  await dateTime.uncheck();
  await date.check();
  await button('Apply').click();
  await expect(button('Datatype: Date')).toBeVisible();
  await expect(types).toHaveText(['Date']);
  expect((await calls(page)).at(-1)?.datatypes).toEqual(['xsd:date']);
  await button('Clear Datatype filter').click();
  await expect(types).toHaveText(['Date', 'Date Time']);
  expect((await calls(page)).at(-1)?.datatypes).toEqual(['xsd:date', 'xsd:dateTime']);

  const before = await currentTemplate(page);
  await dialog.getByRole('row', { name: 'Select Collection date' }).click();
  await page.keyboard.press('Escape');
  expect(await currentTemplate(page)).toEqual(before);
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('a controlled-term field binds a composed value constraint, displays its rules and preserves them on reopen', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  await withSource(page, [field({ type: 'controlledTerms', name: 'Diagnosis' })], composedConstraints);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
  const dialog = panel.locator('dialog.vc-bind-picker-dialog[open]');
  await expect(dialog.locator('.vc-candidate-meta strong')).toHaveText(['Vascular subset']);
  await dialog.getByRole('row', { name: 'Select Vascular subset' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);

  await expect(panel.locator('.vc-identity-name')).toHaveText('Vascular subset');
  const composed = panel.locator('.composed-rules');
  await expect(composed).toContainText('Branch: Capillary malformation (ISSVA, descendant of, depth 1)');
  await expect(composed).toContainText('Term: Nevus simplex (ISSVA)');
  await expect(composed).toContainText('Includes inactive terms');

  const saved = await currentTemplate(page);
  const stored = child(saved, 'Diagnosis');
  const vc = stored['_valueConstraints'] as Record<string, unknown>;
  expect(stored['_valueConstraintRef']).toEqual({ id: `${VC}70000000-0000-4000-8000-000000000000`, version: '1.0.0' });
  expect([vc['ontologies'], vc['branches'], vc['classes'], vc['valueSets']]).toEqual([[], [], [], []]);
  expect(vc['includeInactive']).toBe(true);
  expect(vc['values']).toHaveLength(1);
  expect(vc['exclude']).toHaveLength(1);

  await page.evaluate((doc) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as Record<string, unknown>)['template'] = doc;
  }, saved);
  const reopened = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await expect(reopened.locator('.composed-rules')).toContainText('Term: Nevus simplex (ISSVA)');
});

for (const width of [1280, 375]) {
  test(`at ${width}: filter controlled terms by category and rule, page, clear, and confirm`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const designer = await openDesigner(page, '?picker=stub');
    const rows = ['Other', 'Site', 'Blood', 'Cells', 'Tissue'].map((name, index) => ({
      ...composedConstraints[0],
      n: index + 1,
      name,
      categories: index === 0 ? ['other'] : index === 1 ? ['samples'] : ['samples', 'culture'],
      ruleKinds: index === 1 ? ['ontology'] : ['branch'],
    }));
    await withSource(page, [field({ type: 'controlledTerms' })], rows, true);
    const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
    await panel.getByRole('button', { name: /Use published value/ }).click();
    const dialog = panel.getByRole('dialog', { name: 'Choose a published value constraint' });
    const button = (name: string) => dialog.getByRole('button', { name, exact: true });
    const category = dialog.getByRole('dialog', { name: 'Category', exact: true });
    const search = dialog.getByRole('searchbox');
    const names = dialog.locator('.vc-candidate-meta strong');
    await expect(names).toHaveText(['Other', 'Site']);
    await expect(dialog.locator('.type-cell')).toHaveText(['Branch', 'Ontology']);
    await expect(button('Datatype')).toHaveCount(0);
    const top = (await search.boundingBox())!;
    const pill = (await dialog.locator('app-constraint-filter[kind=category] .chip').boundingBox())!;
    const primaryColor = await button('Cancel').evaluate((el) => getComputedStyle(el).color);
    expect(pill.y).toBeGreaterThan(top.y + top.height);
    expect(pill.x).toBeCloseTo(top.x, 0);
    await dialog.getByRole('row', { name: 'Select Other' }).click();
    await expectAccessible(page, 'controlled-term picker with a selection');
    await button('Category').click();
    const find = category.getByRole('textbox', { name: 'Find a category' });
    await expect(find).toBeFocused();
    await find.fill('missing');
    await expect(category.getByRole('status')).toHaveText('No matching categories.');
    await find.fill('bio');
    await category.getByRole('checkbox', { name: 'Biospecimens' }).check();
    await page.keyboard.press('Escape');
    await expect(category).toBeHidden();
    await expect(button('Category')).toBeFocused();
    await expect(dialog).toBeVisible();
    await expect(button('Done')).toBeEnabled();
    await button('Category').click();
    await button('Expand Laboratory science').click();
    const bio = category.getByRole('checkbox', { name: 'Biospecimens' });
    await expect(bio).not.toBeChecked();
    await bio.check();
    await category.getByRole('checkbox', { name: 'Culture' }).check();
    await category.getByRole('radio', { name: 'In all of these' }).check();
    await page.mouse.move(0, 0);
    await expect(button('Apply')).toHaveCSS('background-color', primaryColor);
    await expectAccessible(page, 'category filter');
    expect(await calls(page)).toHaveLength(1);
    await button('Apply').click();
    await expect(button('Done')).toBeDisabled();
    await expect(button('Category: Biospecimens and Culture')).toBeVisible();
    await expect(names).toHaveText(['Blood', 'Cells']);
    await button('Rule kind').click();
    const rules = dialog.getByRole('dialog', { name: 'Rule kind' });
    await rules.getByRole('checkbox', { name: 'Branch' }).check();
    await button('Apply').click();
    await expect(button('Rule kind: Branch')).toBeVisible();
    await button('Load more').click();
    await expect(names).toHaveText(['Blood', 'Cells', 'Tissue']);
    expect((await calls(page)).at(-1)).toMatchObject({
      cursor: '2',
      category: { ids: ['samples', 'culture'], match: 'all' },
      ruleKinds: ['branch'],
      datatypes: ['iri'],
    });
    await button('Rule kind: Branch').click();
    await button('Clear all').click();
    await rules.getByRole('button', { name: 'Cancel' }).click();
    await expect(button('Rule kind: Branch')).toBeFocused();
    await search.fill('tissue');
    await expect(names).toHaveText(['Tissue']);
    await button('Clear Category filter').click();
    await expect(button('Category')).toBeVisible();
    const last = (await calls(page)).at(-1)!;
    expect(last).toMatchObject({ query: 'tissue', ruleKinds: ['branch'] });
    expect(last.category).toBeUndefined();
    expect(last.cursor).toBeUndefined();
    await button('Clear Rule kind filter').click();
    await expect(button('Rule kind')).toBeFocused();
    await expect(names).toHaveText(['Tissue']);
    await dialog.getByRole('row', { name: 'Select Tissue' }).click();
    await expect(button('Done')).toHaveCSS('background-color', primaryColor);
    await button('Done').click();
    await expect(panel.locator('.vc-identity')).toBeFocused();
  });
}

test('retry keeps the failed query and filters without showing publication advice', async ({ page }) => {
  const designer = await openDesigner(page, '?picker=stub');
  await withSource(page, [field({ type: 'controlledTerms' })], composedConstraints, true, { query: 'vasc' });
  const panel = await openSettings(designer.locator('app-field-card').first());
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Rule kind' }).click();
  await dialog.getByRole('checkbox', { name: 'Branch' }).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  const search = dialog.getByRole('searchbox');
  await search.fill('vasc');
  await expect(dialog.getByRole('alert')).toContainText('Search unavailable');
  await expect(dialog).not.toContainText(/No compatible|Publish a draft/);
  await dialog.getByRole('button', { name: 'Retry' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('row', { name: /Select Vascular/ })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  const requests = await calls(page);
  expect(requests.at(-1)).toMatchObject({ query: 'vasc', ruleKinds: ['branch'] });
  expect(requests.at(-1)).toEqual(requests.at(-2));
  await search.fill('absent');
  await expect(dialog.getByRole('grid')).toContainText('No compatible');
});

test('paging preserves selection, keeps retry reachable and focuses the first new version', async ({ page }) => {
  const designer = await openDesigner(page);
  const versions = ['1.0.0', '2.0.0', '3.0.0', '4.0.0'].map((version, i) => ({ ...constraints[0], n: i + 1, version }));
  await withSource(page, [field({})], versions, false, { query: '', cursor: '2' });
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.locator('dialog[open]');
  const rows = dialog.locator('tr.result-row');
  await rows.first().press('Space');
  const more = dialog.getByRole('button', { name: 'Load more' });
  await more.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('Search unavailable');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2)).toBeFocused();
  await expect(rows.nth(2)).toBeInViewport();
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(2)).toHaveAccessibleName('Select Specimen code, version 3.0.0');
  await expect(rows.nth(3)).toHaveAccessibleName('Select Specimen code, version 4.0.0');
  await expect(dialog.getByRole('status')).toHaveText('2 more results loaded.');
});

test('Tab stays in open filters and duplicate category names identify their branches', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const designer = await openDesigner(page, '?picker=stub');
  await withSource(page, [field({ type: 'controlledTerms' })], composedConstraints, true);
  const panel = await openSettings(designer.locator('app-field-card').first());
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.locator('dialog[open]');
  const row = dialog.locator('tr.result-row');
  await row.click();
  for (const name of ['Rule kind', 'Category']) {
    const trigger = dialog.getByRole('button', { name, exact: true });
    await trigger.press('Enter');
    const filter = dialog.getByRole('dialog', { name, exact: true });
    const first = filter.locator('input').first();
    await expect(first).toBeFocused();
    await page.keyboard.press(tabKey(page, 'Shift+Tab'));
    await expect(filter.getByRole('button', { name: 'Apply' })).toBeFocused();
    await page.keyboard.press(tabKey(page));
    await expect(first).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(row).toHaveAttribute('aria-selected', 'true');
  }
  await dialog.getByRole('button', { name: 'Category' }).click();
  const find = dialog.getByRole('textbox');
  await find.fill('Adverse Events');
  for (const parent of ['Research', 'Standards']) {
    await dialog.getByRole('checkbox', { name: 'Adverse Events (' + parent + ')' }).check();
  }
  await dialog.getByRole('button', { name: 'Apply' }).click();
  const pill = dialog.getByRole('button', {
    name: 'Category: Adverse Events (Research) or Adverse Events (Standards)',
  });
  await expect(pill).toBeFocused();
  expect((await calls(page)).at(-1)?.category).toEqual({ ids: ['Research-events', 'Standards-events'], match: 'any' });
  await pill.press('Enter');
  await expect(find).toBeFocused();
  await expect(dialog.getByRole('checkbox', { checked: true }).first()).toBeInViewport();
});

test('wrapped filter pills leave readable results and an empty state across the short viewport boundary', async ({
  page,
}) => {
  const designer = await openDesigner(page, '?picker=stub');
  const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...composedConstraints[0], n, categories: ['group0'] }));
  await withSource(page, [field({ type: 'controlledTerms' })], rows, true);
  const panel = await openSettings(designer.locator('app-field-card').first());
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Category' }).click();
  for (const name of [
    'Curation & Collections',
    'Metadata Scope',
    'Programs & Consortia',
    'Standards & Frameworks',
    'FHIR',
  ]) {
    await dialog.getByRole('checkbox', { name }).check();
  }
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await dialog.getByRole('button', { name: 'Rule kind' }).click();
  const rules = dialog.getByRole('dialog', { name: 'Rule kind' });
  await expect(rules.getByRole('checkbox')).toHaveCount(5);
  for (const option of await rules.getByRole('checkbox').all()) await option.check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  const applied = dialog.getByRole('button', { name: /^Rule kind: Listed terms/ });
  await expect(applied).toBeFocused();
  const more = dialog.getByRole('button', { name: 'Load more' });
  for (const count of [4, 6]) {
    await more.press('Enter');
    await expect(dialog.locator('tr.result-row')).toHaveCount(count);
    await expect(dialog.locator('tr.result-row').nth(count - 2)).toBeFocused();
  }
  // The grid remembers the first row of the last page loaded.
  const row = dialog.locator('tr.result-row').nth(4);
  const category = dialog.getByRole('button', { name: /^Category: Curation/ });
  for (const height of [500, 501, 520, 568]) {
    await page.setViewportSize({ width: 320, height });
    await category.scrollIntoViewIfNeeded();
    // A tall pill's curved edge used to clip the first letter even with no horizontal overflow.
    expect(
      await category.evaluate((button) => {
        const text = document.createRange();
        text.selectNodeContents(button.firstChild!);
        const first = text.getClientRects()[0];
        const root = button.getRootNode() as ShadowRoot;
        return button.contains(root.elementFromPoint(first.left + 1, first.top + 2));
      }),
    ).toBe(true);
    await applied.focus();
    await page.keyboard.press(tabKey(page));
    await page.keyboard.press(tabKey(page));
    // Firefox also tabs to a scrollable container before its first row.
    if (await dialog.locator('.table-scroll:focus').count()) await page.keyboard.press(tabKey(page));
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 0.99 });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.keyboard.press('Space');
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('searchbox').fill('absent');
  const empty = dialog.getByRole('grid').getByRole('status');
  await expect(empty).toContainText('No compatible');
  await empty.scrollIntoViewIfNeeded();
  await expect(empty).toBeInViewport({ ratio: 0.99 });
});

test('a failed Done keeps a later choice visible and focused for retry', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const designer = await openDesigner(page);
  const rows = [1, 2, 3, 4].map((n) => ({
    ...constraints[0],
    n,
    name: 'Specimen ' + n,
    description: 'Specimen description. '.repeat(6),
  }));
  await withSource(page, [field({})], rows, false, 'load');
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Load more' }).press('Enter');
  const choice = dialog.getByRole('row', { name: /Select Specimen 4/ });
  await expect(dialog.getByRole('row', { name: /Select Specimen 3/ })).toBeFocused();
  await choice.press('Space');
  const done = dialog.getByRole('button', { name: 'Done' });
  await expect(done).toBeEnabled();
  await done.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('Definition unavailable');
  await expect(choice).toHaveAttribute('aria-selected', 'true');
  await expect(choice).toBeInViewport({ ratio: 0.99 });
  await expect(done).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.locator('.vc-identity-name')).toHaveText('Specimen 4');
});

for (const lang of ['en', 'hu']) {
  test(`filter choices and focus remain in view at high zoom in ${lang}`, async ({ page }) => {
    const designer = await openDesigner(page, '?picker=stub');
    await withSource(page, [field({ type: 'controlledTerms' })], composedConstraints, true);
    const panel = await openSettings(designer.locator('app-field-card').first());
    await panel.getByRole('button', { name: /Use published value/ }).click();
    const dialog = designer.locator('dialog.vc-bind-picker-dialog[open]');
    await designer.evaluate((el, language) => el.setAttribute('language', language), lang);
    const filters = dialog.locator('app-constraint-filter');
    const rule = filters.last().locator('.chip button').first();
    const category = filters.first().locator('.chip button').first();
    for (const [width, height] of [
      [360, 180],
      [320, 256],
      [375, 667],
      [320, 667],
    ]) {
      await page.setViewportSize({ width, height });
      await category.press('Enter');
      const popover = dialog.locator('section:popover-open');
      await expect(popover.getByRole('textbox')).toBeFocused();
      await expect(popover.locator('label').first()).toBeInViewport({ ratio: 0.99 });
      for (const el of [page.locator('html'), dialog, popover]) {
        expect(await el.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
      }
      await page.keyboard.press('Escape');
      await expect(category).toBeFocused();
      await rule.press('Enter');
      await expect(popover.getByRole('checkbox').first()).toBeFocused();
      await expect(popover.locator('label').first()).toBeInViewport({ ratio: 0.99 });
      await page.keyboard.press(tabKey(page));
      await page.keyboard.press(tabKey(page));
      await page.keyboard.press('Space');
      await popover.getByRole('button', { name: lang === 'hu' ? 'Alkalmaz' : 'Apply' }).press('Enter');
      await expect(rule).toHaveText(lang === 'hu' ? 'Szabálytípus: Ontológia' : 'Rule kind: Ontology');
      await expect(rule).toBeFocused();
      await expect(rule).toBeInViewport({ ratio: 0.99 });
      await filters.last().locator('.clear').press('Enter');
    }
  });
}

test('filter numeric constraints by multiple datatypes and restore all compatible options', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 620 });
  const designer = await openDesigner(page);
  const numeric = { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null } as const;
  await withSource(
    page,
    [field({ type: 'number', numeric })],
    ['long', 'decimal', 'int'].map((type, i) => ({
      n: i + 1,
      name: type,
      datatype: 'xsd:' + type,
      rules: {},
      categories: ['samples'],
    })),
    true,
  );
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: /Use published value/ }).click();
  const dialog = panel.getByRole('dialog', { name: 'Choose a published value constraint' });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await expect(button('Rule kind')).toHaveCount(0);
  await expect(dialog.getByRole('columnheader', { name: 'Datatype', exact: true })).toBeVisible();
  await expectAccessible(page, 'numeric constraint picker');
  await button('Datatype').focus();
  await page.keyboard.press('Enter');
  const options = dialog.getByRole('dialog', { name: 'Datatype' });
  await expect(options.getByRole('checkbox')).toHaveCount(7);
  await expect(options.getByRole('checkbox', { name: 'Decimal' })).toBeFocused();
  await page.keyboard.press('Space');
  await options.getByRole('checkbox', { name: 'Int', exact: true }).check();
  await expect(button('Apply')).toBeInViewport();
  await expectAccessible(page, 'numeric datatype filter');
  await button('Apply').click();
  await expect(button('Datatype: Decimal, Int')).toBeVisible();
  await expect(dialog.locator('.vc-candidate-meta strong')).toHaveText(['decimal', 'int']);
  await expect(dialog.locator('.type-cell')).toHaveText(['Decimal', 'Int']);
  expect((await calls(page)).at(-1)?.datatypes).toEqual(['xsd:decimal', 'xsd:int']);
  await button('Clear Datatype filter').click();
  await expect(dialog.locator('.vc-candidate-meta strong')).toHaveText(['long', 'decimal']);
  await expect(dialog.locator('.type-cell')).toHaveText(['Long', 'Decimal']);
  expect((await calls(page)).at(-1)?.datatypes).toEqual((await calls(page))[0].datatypes);
  await expect(button('Done')).toBeDisabled();
});
