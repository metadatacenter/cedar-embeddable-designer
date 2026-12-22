import { test, expect, type Page } from '@playwright/test';
import { openDesigner, openSettings, currentTemplate, child } from './support';
import { buildTemplate, templateToJson } from '../../src/app/core/model/cedar-template';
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

/**
 * Give the designer `fields` and a host source over `constraints` that pages two results at a time
 * and ignores the datatypes it is asked for, so the designer's own filter is what hides the rest.
 */
async function withSource(
  page: Page,
  fields: Field[],
  sourceConstraints: readonly {
    n: number;
    name: string;
    datatype: string | null;
    rules: Record<string, unknown>;
  }[] = constraints,
): Promise<void> {
  const doc = templateToJson(
    buildTemplate({ name: 'Bindings', description: '', identifier: 'urn:bindings', version: '0.0.1', fields }),
  );
  await page.evaluate(
    ({ doc, constraints, VC }) => {
      const id = (n: number) => `${VC}${n}0000000-0000-4000-8000-000000000000`;
      const calls: { query: string; cursor?: string; datatypes?: readonly string[] }[] = [];
      (window as unknown as { __vcCalls: typeof calls }).__vcCalls = calls;
      const host = document.querySelector('cedar-embeddable-designer') as unknown as Record<string, unknown>;
      host['valueConstraintSource'] = {
        search: async (query: string, options: { cursor?: string; datatypes?: readonly string[] }) => {
          calls.push({ query, cursor: options.cursor, datatypes: options.datatypes });
          const matching = constraints.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));
          const offset = Number(options.cursor ?? 0);
          const page = matching.slice(offset, offset + 2);
          return {
            results: page.map((c) => ({
              id: id(c.n),
              name: c.name,
              version: '1.0.0',
              status: 'bibo:published',
              datatype: c.datatype,
            })),
            ...(offset + 2 < matching.length ? { nextCursor: String(offset + 2) } : {}),
          };
        },
        load: async (vcId: string) => {
          const c = constraints.find((candidate) => id(candidate.n) === vcId)!;
          return {
            '@id': vcId,
            '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
            'schema:schemaVersion': '1.7.0',
            'schema:name': c.name,
            'schema:description': `${c.name}, as the repository publishes it.`,
            'pav:version': '1.0.0',
            'bibo:status': 'bibo:published',
            _valueConstraints: { datatype: c.datatype ?? 'xsd:string', ...c.rules },
          };
        },
      };
      host['template'] = doc;
    },
    { doc, constraints: sourceConstraints, VC },
  );
}

const calls = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __vcCalls: { query: string; cursor?: string; datatypes?: readonly string[] }[] })
        .__vcCalls,
  );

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
  await expect(names).toHaveText(['Specimen code', 'Specimen label']);
  expect((await calls(page))[0]).toMatchObject({ query: '', datatypes: ['xsd:string'] });

  // The next pages hold only constraints a text field cannot bind, and one stating no datatype.
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(names).toHaveText(['Specimen code', 'Specimen label']);
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(names).toHaveText(['Specimen code', 'Specimen label', 'Specimen legacy']);
  await expect(dialog.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await search.pressSequentially('code');
  await expect(names).toHaveText(['Specimen code']);
  expect((await calls(page)).at(-1)).toMatchObject({ query: 'code', datatypes: ['xsd:string'] });
  await expect(dialog.locator('.vc-candidate-row .vc-badge')).toHaveText(['Version 1.0.0', 'xsd:string']);

  await dialog.getByRole('button', { name: 'Bind' }).click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);
  const card = panel.locator('.vc-identity');
  await expect(card.locator('.vc-identity-name')).toHaveText('Specimen code');
  await expect(card.locator('.vc-identity-version')).toHaveText('1.0.0');
  await expect(panel.getByRole('button', { name: 'Detach' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Use published value constraint…' })).toHaveCount(0);
  await expect(panel.locator('[name=minLength]')).not.toBeEditable();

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

test('a default the chosen constraint refuses is cleared only when the author says so', async ({ page }) => {
  const designer = await openDesigner(page);
  await withSource(page, [field({ defaultValue: { kind: 'literal', value: 'SP' } })]);
  const panel = await openSettings(designer.locator('app-field-card').first(), 'Constraint');
  await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
  const dialog = panel.locator('dialog.vc-bind-picker-dialog[open]');
  await dialog.locator('.vc-candidate-row', { hasText: 'Specimen code' }).getByRole('button', { name: 'Bind' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    "The field's current default value is not valid under Specimen code.",
  );
  await expect(panel.locator('.vc-identity')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Clear default and bind' }).click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);
  await expect(panel.locator('.vc-identity .vc-identity-name')).toHaveText('Specimen code');
  const stored = child(await currentTemplate(page), 'Specimen');
  expect(stored['_valueConstraintRef']).toMatchObject({ version: '1.0.0' });
  expect((stored['_valueConstraints'] as Record<string, unknown>)['defaultValue']).toBeUndefined();
});

test('a date field is offered date and date-time constraints only, and Escape closes the picker', async ({ page }) => {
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

  await page.keyboard.press('Escape');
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
  await dialog.getByRole('button', { name: 'Bind' }).click();
  await expect(panel.locator('dialog.vc-bind-picker-dialog')).toHaveCount(0);

  await expect(panel.locator('.vc-identity-name')).toHaveText('Vascular subset');
  const composed = panel.locator('.composed-rules');
  await expect(composed).toContainText('Branch: Capillary malformation (ISSVA, descendant-of, depth 1)');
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
