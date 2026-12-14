import { expect, test } from '@playwright/test';
import { buildTemplate, fieldToJson, templateToJson } from '../../src/app/core/model/cedar-template';
import type { Field } from '../../src/app/core/models/types';
import { expectAccessible } from './accessibility-gate';
import { applyPreset, child, currentTemplate, openDesigner, openSettings, tabKey } from './support';

function sampleControlledField(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    atId: 'https://repo.metadatacenter.org/template-fields/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    propertyIri: 'https://schema.metadatacenter.org/properties/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    type: 'controlledTerms',
    name: 'Diagnosis',
    deploymentName: 'Diagnosis',
    helpText: 'Primary clinical diagnosis',
    status: 'required',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: true,
    minItems: 1,
    maxItems: 4,
    controlledTermConstraints: {
      constraints: [
        {
          sourceType: 'ontology-branch',
          branchRootId: 'http://purl.obolibrary.org/obo/DOID_162',
          branchRootName: 'cancer',
          sourceId: 'DOID',
          source: 'DOID',
          searchDepth: 0,
          version: { id: 'sha256:v1', effectiveDate: '2026-01-01', declaredVersion: '2026-01-01' },
        },
      ],
      actions: [],
    },
    ...overrides,
  };
}

function makeTemplateJson(name: string, fields: Field[]) {
  return templateToJson(
    buildTemplate({
      name,
      description: 'Workbench browser test template',
      identifier: `urn:template:${name.toLowerCase().replace(/\s+/g, '-')}`,
      version: '0.0.1',
      fields,
    }),
  );
}

test('collapsed disclosure on editable fields, keyboard operation, and zero UI on read-only or published fields', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  const template = makeTemplateJson('Keyboard Study', [sampleControlledField()]);
  await page.evaluate((value) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = value;
  }, template);
  await applyPreset(page, 'semantic');

  const card = designer.locator('app-field-card').first();
  await openSettings(card);

  const wb = card.locator('app-value-set-workbench');
  await expect(wb).toBeAttached();
  const details = wb.locator('details');
  await expect(details).not.toHaveAttribute('open', '');
  await expect(wb.getByRole('dialog')).toHaveCount(0);

  // Keyboard: expand disclosure, open workbench, verify dialog focus + Tab trap + Escape focus return
  const summary = details.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');

  const openBtn = wb.getByRole('button', { name: 'Open workbench' });
  await openBtn.focus();
  await page.keyboard.press('Enter');
  const dialog = wb.getByRole('dialog', { name: 'Value set workbench' });
  await expect(dialog).toBeVisible();

  // The workbench inherits the same host overrides as the surrounding designer.
  const entry = dialog.locator('input[type="text"]:visible').first();
  await expect(entry).toHaveCSS('font-size', '14px');
  await expect(entry).toHaveCSS('border-top-left-radius', '4px');
  await designer.evaluate((host) => {
    const s = (host as HTMLElement).style;
    s.setProperty('--cedar-control-font-size', '16px');
    s.setProperty('--cedar-control-height', '40px');
    s.setProperty('--cedar-control-radius', '7px');
    s.setProperty('--cedar-space-2', '10px');
  });
  await expect(entry).toHaveCSS('font-size', '16px');
  await expect(entry).toHaveCSS('min-height', '40px');
  await expect(entry).toHaveCSS('border-top-left-radius', '7px');
  await expect(entry).toHaveCSS('padding-left', '10px');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCSS('min-height', '40px');

  // Tab stays trapped inside the dialog
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press(tabKey(page, 'Tab'));
    // Document focus points at the shadow host. Assert focus inside the dialog on every step.
    await expect(dialog.locator(':focus')).toHaveCount(1);
  }

  // Escape closes dialog and restores focus to the trigger button
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(openBtn).toBeFocused();

  // Host switches readOnly -> zero workbench UI mounted
  await page.evaluate(() => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { readOnly: boolean }).readOnly = true;
  });
  await expect(card.locator('app-value-set-workbench')).toHaveCount(0);

  // Published controlled field -> zero workbench UI mounted even when designer is editable
  await page.evaluate(
    (publishedTpl) => {
      const el = document.querySelector('cedar-embeddable-designer') as unknown as {
        readOnly: boolean;
        template: unknown;
      };
      el.readOnly = false;
      el.template = publishedTpl;
    },
    makeTemplateJson('Published Field Study', [
      sampleControlledField({
        atId: 'https://repo.metadatacenter.org/template-fields/published-field-1',
        artifact: {
          title: 'Published Diagnosis',
          description: '',
          schemaVersion: '1.6.0',
          version: '1.0.0',
          publicationStatus: 'bibo:published',
          createdOn: '2026-01-01T00:00:00Z',
          createdBy: 'https://metadatacenter.org/users/1',
          modifiedOn: '2026-01-01T00:00:00Z',
          modifiedBy: 'https://metadatacenter.org/users/1',
          derivedFrom: null,
          previousVersion: null,
        },
      }),
    ]),
  );
  await openSettings(designer.locator('app-field-card').first());
  await expect(designer.locator('app-value-set-workbench')).toHaveCount(0);
});

test('end-to-end import with pin diff & duplicate, selective adopt, safe paste, draft export, cancel, and two-template isolation', async ({
  page,
}) => {
  const designer = await openDesigner(page);
  const templateA = makeTemplateJson('Study A', [
    sampleControlledField({ id: 1, name: 'Diagnosis A1', deploymentName: 'Diagnosis A1' }),
    sampleControlledField({
      id: 2,
      atId: 'https://repo.metadatacenter.org/template-fields/cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      propertyIri: 'https://schema.metadatacenter.org/properties/dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      name: 'Diagnosis A2',
      deploymentName: 'Diagnosis A2',
    }),
  ]);
  const templateB = makeTemplateJson('Study B', [
    sampleControlledField({ id: 10, name: 'Diagnosis B', deploymentName: 'Diagnosis B' }),
  ]);

  await page.evaluate(
    ({ a, b }) => {
      const first = document.querySelector('cedar-embeddable-designer') as HTMLElement & { template: unknown };
      first.template = a;
      const second = document.createElement('cedar-embeddable-designer') as HTMLElement & { template: unknown };
      second.id = 'second-designer';
      document.body.append(second);
      second.template = b;
    },
    { a: templateA, b: templateB },
  );
  await applyPreset(page, 'semantic');

  const secondBefore = await page.evaluate(() =>
    JSON.stringify(
      (document.querySelector('#second-designer') as unknown as { currentTemplate: unknown }).currentTemplate,
    ),
  );
  const siblingBefore = JSON.stringify(child(await currentTemplate(page), 'Diagnosis A2'));

  // Open workbench on Field 1 of Template A
  const card1 = designer.locator('app-field-card').first();
  await openSettings(card1);
  const wb = card1.locator('app-value-set-workbench');
  await wb.locator('summary').click();
  await wb.getByRole('button', { name: 'Open workbench' }).click();
  const dialog = wb.getByRole('dialog', { name: 'Value set workbench' });

  // Import standalone published field with changed branch pin + duplicate term + exclusion action
  const importedJson = JSON.stringify(
    fieldToJson(
      sampleControlledField({
        id: 99,
        atId: 'https://repo.metadatacenter.org/template-fields/22222222-2222-4222-8222-222222222222',
        name: 'Curated Oncology Set',
        artifact: {
          title: 'Curated Oncology Set',
          description: 'Published oncology value set',
          schemaVersion: '1.6.0',
          version: '2.0.0',
          publicationStatus: 'bibo:published',
          createdOn: '2026-01-01T00:00:00Z',
          createdBy: 'https://metadatacenter.org/users/1',
          modifiedOn: '2026-05-01T00:00:00Z',
          modifiedBy: 'https://metadatacenter.org/users/1',
          derivedFrom: null,
          previousVersion: null,
        },
        controlledTermConstraints: {
          constraints: [
            {
              sourceType: 'ontology-branch',
              branchRootId: 'http://purl.obolibrary.org/obo/DOID_162',
              branchRootName: 'cancer',
              sourceId: 'DOID',
              source: 'DOID',
              searchDepth: 0,
              version: { id: 'sha256:v2', effectiveDate: '2026-06-01', declaredVersion: '2026-06-01' },
            },
            {
              sourceType: 'ontology-term',
              sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
              label: 'Melanoma',
              sourceName: 'Melanoma',
              ontologyId: 'DOID',
              source: 'DOID',
              termType: 'OntologyClass',
            },
            {
              sourceType: 'ontology-term',
              sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
              label: 'Melanoma',
              sourceName: 'Melanoma',
              ontologyId: 'DOID',
              source: 'DOID',
              termType: 'OntologyClass',
            },
          ],
          actions: [
            {
              action: 'delete',
              termUri: 'http://purl.obolibrary.org/obo/DOID_999',
              sourceUri: 'https://data.bioontology.org/ontologies/DOID',
              source: 'DOID',
              type: 'OntologyClass',
            },
          ],
        },
      }),
    ),
  );

  await dialog.getByRole('button', { name: 'Import JSON' }).click();
  await dialog.getByRole('textbox', { name: 'Standalone field JSON' }).fill(importedJson);
  await dialog.getByRole('button', { name: 'Load', exact: true }).click();

  await expect(dialog).toContainText('whole-source evaluation');
  await expect(dialog).toContainText('1 duplicate detected');
  await expect(dialog).toContainText('2026-01-01');
  await expect(dialog).toContainText('2026-06-01');

  // Remove the duplicate row so only one Melanoma remains, then selectively adopt Terms only (keep original v1 pin!)
  const deleteMelanomaButtons = dialog.getByRole('button', { name: 'Delete Melanoma' });
  await expect(deleteMelanomaButtons).toHaveCount(2);
  await deleteMelanomaButtons.nth(1).click();

  await dialog.getByRole('button', { name: 'Terms only' }).click();
  await dialog.getByRole('button', { name: 'Apply selected' }).click();
  await expect(dialog).toHaveCount(0);

  // Verify Template A Field 1 adopted Melanoma while keeping original v1 branch pin & field metadata
  const afterA = await currentTemplate(page);
  const field1 = child(afterA, 'Diagnosis A1');
  const vc1 = field1['_valueConstraints'] as {
    branches: Array<{ version: { id: string } }>;
    classes: Array<{ uri: string; prefLabel: string }>;
    actions?: unknown[];
    requiredValue?: boolean;
  };
  expect(vc1.branches).toHaveLength(1);
  expect(vc1.branches[0].version.id).toBe('sha256:v1');
  expect(vc1.classes).toHaveLength(1);
  expect(vc1.classes[0].uri).toBe('http://purl.obolibrary.org/obo/DOID_1909');
  expect(vc1.requiredValue).toBe(true);
  expect(field1['schema:name']).toBe('Diagnosis A1');

  // Sibling field in Template A and separate Template B remain byte-identically untouched!
  expect(JSON.stringify(child(afterA, 'Diagnosis A2'))).toBe(siblingBefore);
  const secondAfter = await page.evaluate(() =>
    JSON.stringify(
      (document.querySelector('#second-designer') as unknown as { currentTemplate: unknown }).currentTemplate,
    ),
  );
  expect(secondAfter).toBe(secondBefore);

  // Re-open, test paste (HTML-as-text, Unicode, formula rejection, hostile oversized paste), draft export, then Cancel
  const templateBeforeCancel = JSON.stringify(afterA);
  await wb.getByRole('button', { name: 'Open workbench' }).click();
  await dialog.getByRole('button', { name: 'Paste list' }).click();

  // Hostile oversized paste rejected cleanly
  await dialog.getByRole('textbox', { name: 'Coded terms' }).fill('x'.repeat(105_000));
  await dialog.getByRole('button', { name: 'Review' }).click();
  await expect(dialog.getByRole('alert')).toContainText('100 KB');

  // HTML payload + Unicode + formula + unsafe scheme
  await dialog.getByRole('textbox', { name: 'Default source (optional)' }).fill('DOID');
  await dialog
    .getByRole('textbox', { name: 'Coded terms' })
    .fill(
      [
        '<img src=x onerror=alert(1)>\thttps://example.org/term/html',
        'β-catenin\thttps://example.org/term/beta',
        '=SUM(1,2)\thttps://example.org/term/formula',
        'Bad\tjavascript:alert(1)',
      ].join('\n'),
    );
  await dialog.getByRole('button', { name: 'Review' }).click();
  await expect(dialog).toContainText('2 valid · 0 skipped · 2 rejected');
  await dialog.getByRole('button', { name: 'Add valid' }).click();

  // Zero injected <img> or <script> tags
  expect(await dialog.locator('img, script').count()).toBe(0);

  // Export draft JSON -> bibo:draft, @id: null
  await dialog.getByRole('button', { name: 'Export draft' }).click();
  const exportedRaw = await dialog.getByRole('textbox', { name: 'Export draft' }).inputValue();
  const exportedObj = JSON.parse(exportedRaw) as Record<string, unknown>;
  expect(exportedObj['@id']).toBeNull();
  expect(exportedObj['bibo:status']).toBe('bibo:draft');
  expect(exportedObj['pav:version']).toBe('0.0.1');

  // Cancel leaves template byte-identical
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(JSON.stringify(await currentTemplate(page))).toBe(templateBeforeCancel);
});

test('invalid default refusal, explicit Clear default and apply, Undo last apply, and mid-edit lock', async ({
  page,
}) => {
  await page.route('**/fake-terminology/bioportal/validate-term', (route) => {
    const body = route.request().postDataJSON() as { valueConstraints?: { branches?: unknown[] } };
    const allows = (body.valueConstraints?.branches?.length ?? 0) > 0;
    return route.fulfill({
      json: {
        iri: 'http://purl.obolibrary.org/obo/DOID_162',
        status: allows ? 'passed' : 'failed',
        code: allows ? 'controlledTermVerified' : 'controlledTermMembership',
        message: allows ? 'Permitted.' : 'Outside the narrowed value set.',
      },
    });
  });

  const designer = await openDesigner(page);
  const template = makeTemplateJson('Default Validation Study', [
    sampleControlledField({
      defaultValue: { kind: 'iri', iri: 'http://purl.obolibrary.org/obo/DOID_162', label: 'cancer' },
    }),
  ]);
  await page.evaluate((value) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = value;
  }, template);
  await applyPreset(page, 'semantic');

  const card = designer.locator('app-field-card').first();
  await openSettings(card);
  const wb = card.locator('app-value-set-workbench');
  await wb.locator('summary').click();
  await wb.getByRole('button', { name: 'Open workbench' }).click();
  const dialog = wb.getByRole('dialog', { name: 'Value set workbench' });

  // Remove the branch that permitted the default and paste a different term
  await dialog.getByRole('button', { name: 'Delete cancer' }).click();
  await dialog.getByRole('button', { name: 'Paste list' }).click();
  await dialog
    .getByRole('textbox', { name: 'Coded terms' })
    .fill('Asthma\thttp://purl.obolibrary.org/obo/DOID_2841\tDOID');
  await dialog.getByRole('button', { name: 'Review' }).click();
  await dialog.getByRole('button', { name: 'Add valid' }).click();

  // Apply -> refused because default is invalidated
  await dialog.getByRole('button', { name: 'Apply selected' }).click();
  const clearBtn = dialog.getByRole('button', { name: 'Clear default and apply constraints' });
  await expect(clearBtn).toBeVisible();
  await expect(dialog).toBeVisible();

  // Default and constraints remain unchanged until explicit override
  let vc = child(await currentTemplate(page), 'Diagnosis')['_valueConstraints'] as Record<string, unknown>;
  expect((vc['defaultValue'] as Record<string, unknown>)?.['termUri']).toBe('http://purl.obolibrary.org/obo/DOID_162');

  // Explicit override clears default and applies new constraints atomically
  await clearBtn.click();
  await expect(dialog).toHaveCount(0);
  vc = child(await currentTemplate(page), 'Diagnosis')['_valueConstraints'] as Record<string, unknown>;
  expect(vc['defaultValue']).toBeUndefined();
  expect((vc['classes'] as Array<{ uri: string }>)[0].uri).toBe('http://purl.obolibrary.org/obo/DOID_2841');

  // Undo last apply restores BOTH default and prior branch atomically
  await wb.getByRole('button', { name: 'Undo last apply' }).click();
  vc = child(await currentTemplate(page), 'Diagnosis')['_valueConstraints'] as Record<string, unknown>;
  expect((vc['defaultValue'] as Record<string, unknown>)?.['termUri']).toBe('http://purl.obolibrary.org/obo/DOID_162');
  expect((vc['branches'] as unknown[]).length).toBe(1);

  // Mid-edit lock closes open workbench without mutating template
  await wb.getByRole('button', { name: 'Open workbench' }).click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { readOnly: boolean }).readOnly = true;
  });
  await expect(dialog).toHaveCount(0);
});

test('375px narrow viewport layout and WCAG 2.2 AA accessibility', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const designer = await openDesigner(page);
  const template = makeTemplateJson('Mobile Study', [sampleControlledField()]);
  await page.evaluate((value) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = value;
  }, template);
  await applyPreset(page, 'semantic');

  const card = designer.locator('app-field-card').first();
  await openSettings(card);
  const wb = card.locator('app-value-set-workbench');
  await wb.locator('summary').click();
  await expectAccessible(page, 'value set disclosure at 375px');

  await wb.getByRole('button', { name: 'Open workbench' }).click();
  const dialog = wb.getByRole('dialog', { name: 'Value set workbench' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Paste list' }).click();
  await dialog
    .getByRole('textbox', { name: 'Coded terms' })
    .fill('Melanoma\thttp://purl.obolibrary.org/obo/DOID_1909\tDOID');
  await dialog.getByRole('button', { name: 'Review' }).click();
  await dialog.getByRole('button', { name: 'Add valid' }).click();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375.5);

  await expectAccessible(page, 'value set workbench dialog with diff at 375px');
});
