import { NEEDS_PICKER } from './bundle-tags';
import { expect, test, type Page } from '@playwright/test';
import { buildTemplate, templateToJson } from '../../src/app/core/model/cedar-template';
import type { Field } from '../../src/app/core/models/types';
import { expectAccessible } from './accessibility-gate';
import {
  DESIGNER,
  applyPreset,
  clickCentred,
  currentTemplate,
  expectSharedFocusRing,
  openDesigner,
  openSettings,
  publishedTemplates,
  tabKey,
} from './support';

test.describe('CETP authoring in CED', { tag: NEEDS_PICKER }, () => {
  function makeTemplate(fields: Field[]) {
    return templateToJson(
      buildTemplate({
        name: 'Preview Study',
        description: '',
        identifier: 'urn:template:preview-study',
        version: '0.0.1',
        fields,
      }),
    );
  }

  async function loadControlledTemplate(page: Page, fields: Field[], query = '') {
    const designer = await openDesigner(page, query);
    await page.addScriptTag({ path: process.env.AUTHORING_PICKER_BUNDLE ?? process.env.PICKER_BUNDLE! });
    const template = makeTemplate(fields);
    await page.evaluate((value) => {
      (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = value;
    }, template);
    await applyPreset(page, 'semantic');
    const card = designer
      .locator('app-field-card')
      .filter({ has: page.locator('.field-type-label', { hasText: 'Controlled Terms' }) })
      .first();
    await expect(card).toBeVisible();
    return { designer, card };
  }

  const SINGLE_BRANCH_FIELD: Field = {
    id: 1,
    name: 'Cell Type',
    helpText: 'Confidential authoring note that must stay private',
    type: 'controlledTerms',
    status: 'optional',
    options: [],
    allowMultiple: false,
    defaultValue: {
      kind: 'iri',
      iri: 'http://purl.obolibrary.org/obo/CL_0000066',
      label: 'epithelial cell',
    },
    controlledTermConstraints: {
      constraints: [
        {
          sourceType: 'ontology-branch',
          sourceId: 'CL',
          source: 'Cell Ontology',
          branchRootId: 'http://purl.obolibrary.org/obo/CL_0000066',
          branchRootName: 'epithelial cell',
          searchDepth: 1,
          version: { id: 'sha256:cl-v1', effectiveDate: '2026-07-01', declaredVersion: 'CL 2026-07' },
        },
      ],
      actions: [
        {
          action: 'delete',
          termUri: 'http://purl.obolibrary.org/obo/CL_0000067',
          sourceUri: 'http://purl.obolibrary.org/obo/CL_0000066',
          source: 'CL',
          type: 'OntologyClass',
        },
      ],
    },
  };

  test('zero eager preview requests, branch vs branch+root comparison, action exclusion, and byte-identical template', async ({
    page,
  }) => {
    const searchRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const validateRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const unexpectedRequests: string[] = [];

    await page.route('**/fake-terminology/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/bioportal/integrated-search')) {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        searchRequests.push({ url, body });
        const vc = body['valueConstraints'] as { classes?: unknown[] };
        const includesRoot = Array.isArray(vc.classes) && vc.classes.length > 0;
        return route.fulfill({
          json: includesRoot
            ? {
                totalCount: 2,
                currentOffset: 0,
                collection: [
                  { '@id': 'http://purl.obolibrary.org/obo/CL_0000066', prefLabel: 'epithelial cell', source: 'CL' },
                  {
                    '@id': 'http://purl.obolibrary.org/obo/CL_0000068',
                    prefLabel: 'duct epithelial cell',
                    source: 'CL',
                  },
                ],
              }
            : {
                totalCount: 1,
                currentOffset: 0,
                collection: [
                  {
                    '@id': 'http://purl.obolibrary.org/obo/CL_0000068',
                    prefLabel: 'duct epithelial cell',
                    source: 'CL',
                  },
                ],
              },
        });
      }
      if (url.includes('/bioportal/validate-term')) {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        validateRequests.push({ url, body });
        const iri = String(body['termIri']);
        if (iri === 'http://purl.obolibrary.org/obo/CL_0000066') {
          return route.fulfill({
            json: { iri, status: 'passed', code: 'controlledTermVerified', message: 'Permitted.' },
          });
        }
        return route.fulfill({
          json: {
            iri,
            status: 'failed',
            code: 'controlledTermMembership',
            message: "The identifier is excluded by the field's actions.",
          },
        });
      }
      if (url.endsWith('/search')) return route.fulfill({ json: { sources: [], results: {} } });
      unexpectedRequests.push(url);
      return route.fulfill({ status: 404, json: {} });
    });

    const { designer, card } = await loadControlledTemplate(page, [SINGLE_BRANCH_FIELD]);
    await openSettings(card, 'Constraints');
    await card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();

    await expect(designer.locator('app-value-set-workbench,app-controlled-term-preview')).toHaveCount(0);
    const panel = card.locator('app-controlled-term-config');
    const toggle = panel.getByRole('button', { name: 'Preview choices', exact: true });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(searchRequests).toHaveLength(0);
    expect(unexpectedRequests).toHaveLength(0);

    // Capture saved template and event count before inspecting preview.
    const beforeTemplate = JSON.stringify(await currentTemplate(page));
    const beforeEvents = (await publishedTemplates(page)).length;
    const validateBeforeExpand = validateRequests.length;

    await clickCentred(toggle);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const preview = panel.locator('cetp-controlled-term-preview');
    await expect(preview).toBeVisible();
    await expect(preview.locator('[data-preview-side="captured"]')).toContainText('duct epithelial cell');
    await expect(preview.locator('[data-preview-section="default"]')).toContainText('Allowed');
    await expect(preview).toContainText('CL 2026-07');
    await expect(preview).toContainText('1 excluded by action');

    expect(searchRequests).toHaveLength(1);
    expect(validateRequests.length).toBe(validateBeforeExpand + 1);
    expect(JSON.stringify(searchRequests[0].body)).not.toContain('Confidential authoring note');
    expect(JSON.stringify(searchRequests[0].body)).not.toContain('defaultValue');

    // Compare with in-memory branch + root class alternative.
    await preview.getByRole('checkbox', { name: /Compare with branch root added/ }).check();
    await expect(preview.locator('[data-preview-side="alternative"]')).toContainText('epithelial cell');
    await expect(preview.locator('[data-preview-side="captured"] .preview-item-label')).toHaveText([
      'duct epithelial cell',
    ]);
    expect(searchRequests).toHaveLength(2);
    const altVc = searchRequests[1].body['valueConstraints'] as {
      branches: Array<{ maxDepth: number; version: { id: string } }>;
      classes: Array<{ uri: string; source: string; version: { id: string } }>;
      actions: unknown[];
    };
    expect(altVc.branches[0].maxDepth).toBe(1);
    expect(altVc.branches[0].version.id).toBe('sha256:cl-v1');
    expect(altVc.classes[0]).toMatchObject({
      uri: 'http://purl.obolibrary.org/obo/CL_0000066',
      source: 'CL',
      version: { id: 'sha256:cl-v1' },
    });
    expect(altVc.actions).toHaveLength(1);

    // Check an action-excluded exact example IRI across both captured and alternative constraints.
    const exampleBox = preview.getByRole('textbox', { name: 'Exact identifier (IRI)', exact: true });
    await exampleBox.fill('http://purl.obolibrary.org/obo/CL_0000067');
    await clickCentred(preview.getByRole('button', { name: 'Check', exact: true }));
    await expect(preview.locator('[data-preview-section="example"] .preview-verdict')).toHaveCount(2);
    await expect(preview.locator('[data-preview-section="example"]')).toContainText('Excluded');
    await expect(preview.locator('[data-preview-section="example"]')).toContainText('delete action');

    // Invalid example IRI sends zero additional requests.
    const validateCountBeforeInvalid = validateRequests.length;
    await exampleBox.fill('not an iri');
    await clickCentred(preview.getByRole('button', { name: 'Check', exact: true }));
    await expect(preview.locator('[data-preview-section="example"]')).toContainText('Unresolved');
    expect(validateRequests).toHaveLength(validateCountBeforeInvalid);

    // Collapse preview and verify saved template is byte-identical with zero templateChange events.
    await panel.locator('.authoring-tools').getByRole('button', { name: 'Select', exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(preview).toHaveCount(0);
    expect(JSON.stringify(await currentTemplate(page))).toBe(beforeTemplate);
    expect((await publishedTemplates(page)).length).toBe(beforeEvents);
    expect(unexpectedRequests).toHaveLength(0);

    // A comparison is read-only. Select can make the exact same change without opening the Workbench.
    const root = panel.getByRole('checkbox', { name: 'Include branch root in choices' });
    await expect(root).not.toBeChecked();
    await root.check();
    await clickCentred(toggle);
    await expect(preview.locator('[data-preview-side="captured"] .preview-item-label')).toHaveText([
      'epithelial cell',
      'duct epithelial cell',
    ]);
    expect(searchRequests.at(-1)?.body['valueConstraints']).toEqual(altVc);
    expect(JSON.stringify(await currentTemplate(page))).toBe(beforeTemplate);
    await panel.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(toggle).toHaveCount(0);
    const after = await currentTemplate(page);
    const properties = after['properties'] as Record<string, { _valueConstraints: unknown }>;
    expect(properties['Cell Type']._valueConstraints).toEqual({
      ...JSON.parse(beforeTemplate).properties['Cell Type']._valueConstraints,
      classes: [
        expect.objectContaining({ uri: altVc.classes[0].uri, source: 'CL', version: altVc.classes[0].version }),
      ],
    });
    await card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    await expect(root).toBeChecked();
    await root.uncheck();
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await currentTemplate(page)).toEqual(after);
  });

  test('union with mixed pins, capped count, pagination, filtered empty sample, local explicit list, 422 and network outage', async ({
    page,
  }) => {
    const searchBodies: Array<Record<string, unknown>> = [];
    await page.route('**/fake-terminology/bioportal/integrated-search*', (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      searchBodies.push(body);
      if (body['inputText'] === 'nothing') {
        return route.fulfill({ json: { totalCount: 0, currentOffset: 0, collection: [] } });
      }
      const offset = Number(body['offset'] ?? 0);
      return route.fulfill({
        json: {
          totalCount: 1000,
          countCapped: true,
          currentOffset: offset,
          collection: Array.from({ length: offset === 0 ? 10 : 2 }, (_, idx) => ({
            '@id': `https://example.org/term/${offset + idx}`,
            prefLabel: `Result ${offset + idx}`,
            source: idx % 2 === 0 ? 'DOID' : 'CEDARVS',
          })),
        },
      });
    });

    const unionField: Field = {
      id: 1,
      name: 'Finding',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      allowMultiple: false,
      defaultValue: { kind: 'none' },
      controlledTermConstraints: {
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Human Disease Ontology',
            version: { id: 'sha256:doid-v1', declaredVersion: 'DOID 2026' },
          },
          {
            sourceType: 'value-set',
            sourceId: 'https://example.org/vs/severity',
            sourceName: 'Severity',
            ontologyId: 'CEDARVS',
          },
        ],
        actions: [],
      },
    };
    const { card } = await loadControlledTemplate(page, [unionField]);
    await openSettings(card, 'Constraints');
    await card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    const panel = card.locator('app-controlled-term-config');
    await clickCentred(panel.getByRole('button', { name: 'Preview choices', exact: true }));

    const preview = panel.locator('cetp-controlled-term-preview');
    await expect(preview).toContainText('Mixed pins and latest');
    await expect(preview.getByRole('checkbox')).toHaveCount(0);
    await expect(preview).toContainText('count capped; not exhaustive');
    await expect(preview).toContainText('Result 0');

    await clickCentred(preview.getByRole('button', { name: 'Next', exact: true }));
    await expect(preview).toContainText('Result 10');
    expect(searchBodies[1]['offset']).toBe(10);

    await preview.getByRole('searchbox', { name: 'Filter sample', exact: true }).fill('nothing');
    await expect(preview).toContainText('do not prove whether an IRI is allowed or excluded');
    expect(searchBodies.at(-1)?.['inputText']).toBe('nothing');

    // Simple explicit list works offline with zero network calls.
    let offlineRequests = 0;
    await page.unroute('**/fake-terminology/bioportal/integrated-search*');
    await page.route('**/fake-terminology/**', (route) => {
      if (route.request().url().includes('/integrated-search')) offlineRequests++;
      return route.abort('failed');
    });
    const explicitField: Field = {
      id: 1,
      name: 'Short List',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      allowMultiple: false,
      defaultValue: { kind: 'none' },
      controlledTermConstraints: {
        constraints: [
          { sourceType: 'ontology-term', sourceId: 'urn:choice:b', sourceName: 'Beta', ontologyId: 'LOCAL' },
          { sourceType: 'ontology-term', sourceId: 'urn:choice:a', sourceName: 'Alpha', ontologyId: 'LOCAL' },
        ],
        actions: [],
      },
    };
    const offline = await loadControlledTemplate(page, [explicitField]);
    await openSettings(offline.card, 'Constraints');
    await offline.card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    await clickCentred(offline.card.getByRole('button', { name: 'Preview choices', exact: true }));
    const localPreview = offline.card.locator('cetp-controlled-term-preview');
    await expect(localPreview.locator('.preview-item-label')).toHaveText(['Alpha', 'Beta']);
    expect(offlineRequests).toBe(0);

    // Absent pin (422 pinnedVersionUnavailable) reports Unresolved without falling back to latest.
    await page.unroute('**/fake-terminology/**');
    await page.route('**/fake-terminology/bioportal/integrated-search*', (route) =>
      route.fulfill({
        status: 422,
        json: { errorKey: 'pinnedVersionUnavailable', message: 'Missing pin' },
      }),
    );
    const pinnedMissing = await loadControlledTemplate(page, [
      { ...SINGLE_BRANCH_FIELD, defaultValue: { kind: 'none' } },
    ]);
    await openSettings(pinnedMissing.card, 'Constraints');
    await pinnedMissing.card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    await clickCentred(pinnedMissing.card.getByRole('button', { name: 'Preview choices', exact: true }));
    await expect(pinnedMissing.card.locator('cetp-controlled-term-preview')).toContainText(
      'did not fall back to latest',
    );

    // Network outage fails quietly while keeping Edit and CETP dialog fully usable.
    await page.unroute('**/fake-terminology/bioportal/integrated-search*');
    await page.route('**/fake-terminology/**', (route) => route.abort('failed'));
    const outage = await loadControlledTemplate(page, [{ ...SINGLE_BRANCH_FIELD, defaultValue: { kind: 'none' } }]);
    await openSettings(outage.card, 'Constraints');
    await outage.card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    await clickCentred(outage.card.getByRole('button', { name: 'Preview choices', exact: true }));
    await expect(outage.card.locator('cetp-controlled-term-preview')).toContainText('Unavailable');
    await expect(outage.card.locator('app-controlled-term-config .ced-field-error')).toHaveCount(0);
    const editButton = outage.card.getByRole('button', { name: 'Edit controlled-term constraints', exact: true });
    await expect(editButton).toBeEnabled();
    await clickCentred(editButton);
    await expect(page.locator('cedar-embeddable-term-picker')).toBeVisible();
  });

  test('cancels stale replies on rapid reopen, endpoint switch, and language change', async ({ page }) => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let callIndex = 0;
    const seenUrls: string[] = [];

    await page.route('**/fake-terminology*/bioportal/integrated-search*', async (route) => {
      const url = route.request().url();
      seenUrls.push(url);
      const current = ++callIndex;
      if (current === 1) {
        await firstGate;
        try {
          await route.fulfill({
            json: { totalCount: 1, collection: [{ '@id': 'urn:stale', prefLabel: 'Stale reply' }] },
          });
        } catch {
          // Request was aborted before fulfillment.
        }
        return;
      }
      const label = url.includes('lang=hu')
        ? 'Magyar talalat'
        : url.includes('fake-terminology-v2')
          ? 'Endpoint V2 term'
          : 'Current reply';
      await route.fulfill({
        json: { totalCount: 1, collection: [{ '@id': `urn:reply:${current}`, prefLabel: label }] },
      });
    });

    const { card } = await loadControlledTemplate(page, [{ ...SINGLE_BRANCH_FIELD, defaultValue: { kind: 'none' } }]);
    await openSettings(card, 'Constraints');
    await card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    const toggle = card.getByRole('button', { name: 'Preview choices', exact: true });

    // Rapid reopen: open -> close -> open while first request is still pending.
    await clickCentred(toggle);
    await expect.poll(() => seenUrls.length).toBe(1);
    await card.locator('.authoring-tools').getByRole('button', { name: 'Select', exact: true }).click();
    await expect(card.locator('cetp-controlled-term-preview')).toHaveCount(0);
    await toggle.click();
    const preview = card.locator('cetp-controlled-term-preview');
    await expect(preview).toContainText('Current reply');
    releaseFirst();
    await expect(preview).not.toContainText('Stale reply');

    // Switch language to Hungarian dynamically on the live element.
    await page.evaluate((tag) => {
      (document.querySelector(tag) as unknown as { language: string }).language = 'hu';
    }, DESIGNER);
    const firstCard = page.locator(DESIGNER).locator('app-field-card').first();
    await expect(
      firstCard.getByRole('button', { name: 'Választási lehetőségek előnézete', exact: true }),
    ).toBeVisible();
    await expect(firstCard.locator('cetp-controlled-term-preview')).toContainText('Magyar talalat');
    expect(seenUrls.some((url) => url.includes('fake-terminology/bioportal/integrated-search?lang=hu'))).toBe(true);

    // Changing endpoint replaces the host element (CED config is set-once), tearing down the old preview cleanly.
    const replacementTemplate = makeTemplate([{ ...SINGLE_BRANCH_FIELD, defaultValue: { kind: 'none' } }]);
    await page.evaluate(
      ({ tag, template }) => {
        const next = document.createElement(tag) as HTMLElement & { config: Record<string, string>; template: unknown };
        next.id = 'designer';
        next.config = { terminologyBaseUrl: new URL('/fake-terminology-v2/', location.href).href };
        document.querySelector(tag)!.replaceWith(next);
        next.template = template;
      },
      { tag: DESIGNER, template: replacementTemplate },
    );
    await applyPreset(page, 'semantic');
    const nextCard = page
      .locator(DESIGNER)
      .locator('app-field-card')
      .filter({ has: page.locator('.field-type-label', { hasText: 'Controlled Terms' }) })
      .first();
    await openSettings(nextCard, 'Constraints');
    await nextCard.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
    await clickCentred(nextCard.getByRole('button', { name: 'Preview choices', exact: true }));
    await expect(nextCard.locator('cetp-controlled-term-preview')).toContainText('Endpoint V2 term');
    expect(seenUrls.some((url) => url.includes('fake-terminology-v2/bioportal/integrated-search'))).toBe(true);
  });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'phone', width: 375, height: 812 },
  ]) {
    test(`preview disclosure and expanded panel stay unobstructed, accessible and overflow-free at ${viewport.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.route('**/fake-terminology/bioportal/integrated-search*', (route) =>
        route.fulfill({
          json: {
            totalCount: 2,
            currentOffset: 0,
            collection: [
              {
                '@id': 'http://purl.obolibrary.org/obo/CL_0000068_very_long_identifier_segment_for_wrapping_check',
                prefLabel: 'duct epithelial cell',
                source: 'CL',
              },
            ],
          },
        }),
      );
      await page.route('**/fake-terminology/bioportal/validate-term', (route) =>
        route.fulfill({
          json: {
            iri: route.request().postDataJSON()['termIri'],
            status: 'passed',
            code: 'controlledTermVerified',
            message: 'Permitted.',
          },
        }),
      );

      const { card } = await loadControlledTemplate(page, [SINGLE_BRANCH_FIELD]);
      await openSettings(card, 'Constraints');
      await card.getByRole('button', { name: 'Edit controlled-term constraints' }).click();
      const toggle = card.getByRole('button', { name: 'Preview choices', exact: true });
      // Keyboard focus triggers :focus-visible on buttons across Chromium, Firefox and WebKit.
      await toggle.focus();
      await page.keyboard.press(tabKey(page, 'Shift+Tab'));
      await page.keyboard.press(tabKey(page, 'Tab'));
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveCSS('outline-style', 'solid');
      await expectAccessible(page, `constraint preview collapsed at ${viewport.name}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      await clickCentred(toggle);
      const preview = card.locator('cetp-controlled-term-preview');
      await expect(preview).toContainText('duct epithelial cell');
      await preview.getByRole('checkbox', { name: /Compare with branch root added/ }).check();
      await expect(preview.locator('[data-preview-side="alternative"]')).toContainText('duct epithelial cell');
      await expectSharedFocusRing(preview.getByRole('searchbox', { name: 'Filter sample', exact: true }));
      await expectSharedFocusRing(preview.getByRole('textbox', { name: 'Exact identifier (IRI)', exact: true }));

      // Every input in the expanded preview disables spellcheck and autocomplete.
      for (const input of await preview.locator('input:not([type="checkbox"])').all()) {
        await expect(input).toHaveAttribute('spellcheck', 'false');
        await expect(input).toHaveAttribute('autocomplete', 'off');
      }

      // The scroll viewport starts below the picker controls even when the sample is scrolled.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const editBox = (await toggle.boundingBox())!;
      const previewBox = (await card
        .locator('cedar-embeddable-term-picker')
        .locator('.preview-panel')
        .first()
        .boundingBox())!;
      expect(previewBox.y).toBeGreaterThanOrEqual(editBox.y + editBox.height - 1);

      // Focusing the last input can leave the top of the comparison under the sticky host bar.
      // Bring the panel back into view before measuring contrast.
      await preview.scrollIntoViewIfNeeded();
      await expectAccessible(page, `constraint preview expanded at ${viewport.name}`);
    });
  }
});
