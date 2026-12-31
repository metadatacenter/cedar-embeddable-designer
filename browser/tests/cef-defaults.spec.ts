import { expectOutlineNames } from './support';
import { fieldNode, newNodeId } from '../../src/app/core/model/container-draft';
import { expect, test, Page } from '@playwright/test';
import { NEEDS_PICKER } from './bundle-tags';
import { buildTemplate, templateToJson, newContainer, buildContainer } from '../../src/app/core/model/cedar-template';
import { Field } from '../../src/app/core/models/types';
import type { CedarEmbeddableDesignerElement, CedJsonObject } from '../../src/app/ced-public-api';
import {
  FAST_POLL,
  addSiblingBundle,
  openSettings,
  applyPreset,
  child,
  currentTemplate,
  openDesigner,
  openPreview,
} from './support';

// CI supplies a pinned real sibling; local runs opt in by setting CEF_BUNDLE.
async function openField(page: Page, type: string, extra: Partial<Field> = {}, query = '', loadBundle = true) {
  await openDesigner(page, query);
  if (loadBundle) {
    await addSiblingBundle(page, 'cef');
    await expect
      .poll(() => page.evaluate(() => !!customElements.get('cedar-embeddable-field')), {
        timeout: 30_000,
        ...FAST_POLL,
      })
      .toBeTruthy();
  }
  const template = templateToJson(
    buildTemplate({
      name: 'Defaults',
      description: '',
      identifier: 'urn:template:defaults',
      version: '0.0.1',
      fields: [
        {
          id: 1,
          type,
          name: 'Value',
          propertyIri: 'urn:test:value',
          status: 'required',
          allowMultiple: false,
          options: ['A', 'B'],
          defaultValue: { kind: 'none' },
          ...extra,
        },
      ],
    }),
  );
  // Exercise the preferred-label fallback without the builder's default deployment label.
  if (extra.preferredLabel && extra.displayLabel === undefined) {
    delete (template as { _ui: { propertyLabels: Record<string, string> } })._ui.propertyLabels.Value;
  }
  await page.evaluate((template) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = template;
  }, template);
  await applyPreset(page, 'semantic');
  await openSettings(page.locator('app-field-card').first());
  return page.locator('app-field-default-value');
}
async function constraints(page: Page) {
  return child(await currentTemplate(page), 'Value')['_valueConstraints'] as Record<string, unknown>;
}

for (const [type, text, stored] of [
  ['paragraph', 'First line\nSecond line', 'First line\nSecond line'],
  ['email', 'author@example.org', 'author@example.org'],
  ['phone', '+1 555 123 4567', '+1 555 123 4567'],
  ['link', 'https://example.org/item', 'https://example.org/item'],
  ['number', '0', '0'],
] as const) {
  test(`${type} default uses the real widget, saves, and clears`, async ({ page }) => {
    const control = await openField(page, type);
    const input = control.locator(type === 'paragraph' ? 'textarea' : 'input').first();
    await input.fill(text);
    await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe(stored);
    await input.press('Tab');
    const summary = page.locator('app-field-summary .cee-spec-box');
    await expect(summary).toContainText('default');
    await expect(summary).toContainText(text.replace(/\s+/g, ' '));
    await expect(input).toHaveValue(text);
    const saved = await currentTemplate(page);
    await page.evaluate((template) => {
      (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = template;
    }, saved);
    await expect(page.locator('app-field-card').first().locator('.settings-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await openSettings(page.locator('app-field-card').first());
    await expect(input).toHaveValue(text);
    await input.fill('');
    await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBeUndefined();
    await expect(summary).not.toContainText('default');
  });
}

test('real CEE preview honors deployment display overrides over field metadata', async ({ page }) => {
  await openField(page, 'shortText', { preferredLabel: 'Semantic label', helpText: 'Artifact description' });
  const section = await openSettings(page.locator('app-field-card').first(), 'Configuration');
  await section.getByLabel('Display name', { exact: true }).fill('Deployment heading');
  await section.getByLabel('Display description', { exact: true }).fill('Deployment help');
  const preview = await openPreview(page);
  await expect(preview.locator('.title-label')).toContainText('Deployment heading');
  await expect(preview.locator('.cee-field-spec-description')).toHaveText('Deployment help');
  await expect(preview.getByText('Semantic label', { exact: true })).toHaveCount(0);
});

for (const type of ['multipleChoice', 'checkboxes', 'singleChoiceList', 'multipleChoiceList']) {
  test(`${type} saves selected options as defaults`, async ({ page }) => {
    const control = await openField(page, type);
    if (type === 'multipleChoice') await control.getByRole('radio', { name: 'A', exact: true }).check();
    else if (type === 'checkboxes') {
      await control.getByRole('checkbox', { name: 'A', exact: true }).check();
      await control.getByRole('checkbox', { name: 'B', exact: true }).check();
    } else {
      await control.getByRole('combobox').click();
      await page.getByRole('option', { name: 'A', exact: true }).click();
      if (type === 'multipleChoiceList') {
        await page.getByRole('option', { name: 'B', exact: true }).click();
        await page.keyboard.press('Escape');
      }
    }
    const wanted = ['checkboxes', 'multipleChoiceList'].includes(type) ? ['A', 'B'] : ['A'];
    await expect
      .poll(async () =>
        ((await constraints(page))['literals'] as Array<{ label: string; selectedByDefault?: boolean }>)
          .filter((x) => x.selectedByDefault)
          .map((x) => x.label),
      )
      .toEqual(wanted);
    await expect(page.locator('app-field-summary .cee-spec-box')).toContainText('default ' + wanted.join(' · '));
    if (type === 'singleChoiceList' || type === 'multipleChoiceList') {
      await expect(control.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(
        type === 'singleChoiceList' ? 1 : 0,
      );
    }
  });
}

test('time default comes from time segments and restores on reopen', async ({ page }) => {
  const control = await openField(page, 'time');
  await control.getByRole('textbox', { name: 'Hour', exact: true }).fill('14');
  await control.getByRole('textbox', { name: 'Minute', exact: true }).fill('30');
  await control.getByRole('textbox', { name: 'Minute', exact: true }).press('Tab');
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe('14:30');
  await expect(page.locator('app-field-summary .cee-spec-box')).toContainText('default 14:30');
  const saved = await currentTemplate(page);
  await page.evaluate((template) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = template;
  }, saved);
  await expect(page.locator('app-field-card').first().locator('.settings-toggle')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await openSettings(page.locator('app-field-card').first());
  await expect(control.getByRole('textbox', { name: 'Hour', exact: true })).toHaveValue('14');
  await expect(control.getByRole('textbox', { name: 'Minute', exact: true })).toHaveValue('30');
});

test('a full datetime default retains its granularity and offset in CEF', async ({ page }) => {
  const control = await openField(page, 'date', {
    temporal: { type: 'xsd:dateTime', granularity: 'decimalSecond', timezoneEnabled: true, inputTimeFormat: '24h' },
    defaultValue: { kind: 'temporal', value: '2026-09-09T14:30:10.25+05:30' },
  });
  await expect(control.getByRole('textbox', { name: 'Hour', exact: true })).toHaveValue('14');
  await expect(control.getByRole('textbox', { name: 'Minute', exact: true })).toHaveValue('30');
  expect((await constraints(page))['defaultValue']).toBe('2026-09-09T14:30:10.25+05:30');
  await control.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBeUndefined();
});

const authorities = [
  ['orcid', 'https://orcid.org/0000-0002-1825-0097', 'orcid'],
  ['ror', 'https://ror.org/03yrm5c26', 'ror'],
  ['pfas', 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID7020182', 'comp-tox'],
  ['rrid', 'https://scicrunch.org/resolver/RRID:AB_90755', 'rrid'],
  ['pubmed', 'https://pubmed.ncbi.nlm.nih.gov/12345678/', 'pmid'],
  ['nihGrantId', 'https://reporter.nih.gov/project-details/12345678', 'nih-grant'],
  ['doi', 'https://doi.org/10.1000/example', 'doi'],
] as const;
for (const [type, iri, authority] of authorities) {
  test(`${type} default uses the configured authority lookup`, async ({ page }) => {
    await page.route('**/fake-bridge/ext-auth/**', (route) =>
      route.fulfill({ json: { found: true, results: { [iri]: { name: 'Sample record' } } } }),
    );
    await page.route('**/fake-bridge/ext-auth/*/verify', (route) => {
      expect(new URL(route.request().url()).pathname).toBe(`/fake-bridge/ext-auth/${authority}/verify`);
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({ iri });
      return route.fulfill({ json: { iri, status: 'passed', code: 'authorityVerified', message: 'Record exists.' } });
    });
    const control = await openField(page, type);
    const input = control.locator('input').first();
    await input.click();
    await expect(input).toBeFocused();
    await page.keyboard.type('Sample');
    await page.getByRole('option', { name: /Sample record/ }).click();
    await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe(iri);
    await expect(page.locator('app-field-summary .cee-spec-box')).toContainText('default ' + iri);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).validationReport
              .semanticChecks,
        ),
      )
      .toEqual([expect.objectContaining({ iri, status: 'passed', code: 'authorityVerified' })]);
  });
}

test('choosing an allowed term leaves the default visibly empty and absent from the saved schema', async ({ page }) => {
  const control = await openField(page, 'controlledTerms', {}, '?picker=stub');
  const notice = control.getByRole('status');
  await expect(notice).toContainText('Choose a constraint before setting a default');
  const controlBox = (await control.boundingBox())!;
  const noticeBox = (await notice.boundingBox())!;
  expect(noticeBox.x).toBeCloseTo(controlBox.x, 0);
  await page.getByRole('button', { name: 'Select controlled-term constraints' }).click();
  await page.locator('#stub-pick').click();
  await expect.poll(async () => (await constraints(page))['classes']).toHaveLength(1);
  const summary = page.locator('app-controlled-term-config');
  await expect(summary.locator('.cee-spec-box')).toHaveCount(0);
  await expect(summary.locator('cedar-embeddable-term-picker.constraint-table')).toHaveCount(1);
  await expect(summary.locator('app-cedar-component-header')).toHaveCount(0);
  await expect(page.locator('app-field-summary .cee-spec-box')).toContainText('cancer');
  await expect(control.getByRole('textbox', { name: 'Default value', exact: true })).toHaveValue('');
  expect((await constraints(page))['defaultValue']).toBeUndefined();
  await test.info().attach('constraint-without-default', {
    body: await page.locator('app-field-card').first().screenshot(),
    contentType: 'image/png',
  });
  const saved = await currentTemplate(page);
  await page.evaluate((template) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = template;
  }, saved);
  await openSettings(page.locator('app-field-card').first());
  await expect(control.getByRole('textbox', { name: 'Default value', exact: true })).toHaveValue('');
  expect((await constraints(page))['defaultValue']).toBeUndefined();
});

test('controlled default uses the term picker and verifies field membership', async ({ page }) => {
  let checked = false;
  let expectedConstraints: Record<string, unknown>;
  const iri = 'http://purl.obolibrary.org/obo/DOID_162';
  const defaultValue = { termUri: iri, 'rdfs:label': 'cancer' };
  await page.route('**/fake-terminology/bioportal/validate-term', async (route) => {
    checked = true;
    const body = route.request().postDataJSON();
    expect(route.request().method()).toBe('POST');
    // The default editor has no declared default; CEF's specification summary retains it.
    // The pinned released CEF sends iri; current sources send termIri. Both are supported
    // by the terminology server until released hosts migrate, with exactly one spelling.
    expect(
      ['termIri', 'iri'].flatMap((key) => [
        { [key]: iri, valueConstraints: expectedConstraints },
        { [key]: iri, valueConstraints: { ...expectedConstraints, defaultValue } },
      ]),
    ).toContainEqual(body);
    await route.fulfill({ json: { iri, status: 'passed', code: 'controlledTermVerified', message: 'Within scope.' } });
  });
  const control = await openField(
    page,
    'controlledTerms',
    {
      controlledTermConstraints: {
        // Released CEE 2.0.48 still requires an ontology service address; address-less
        // ontology search requests are covered separately in the real-picker test below.
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Disease Ontology',
            uri: 'https://data.bioontology.org/ontologies/DOID',
          },
        ],
        actions: [],
      },
    },
    '?picker=stub',
  );
  // A standalone field is optional; requiredness belongs to its authored deployment.
  expectedConstraints = { ...(await constraints(page)), requiredValue: false };
  const chooser = control.getByRole('button', { name: 'Select default term' });
  const defaultInput = control.getByRole('textbox', { name: 'Default value', exact: true });
  await expect(defaultInput).toHaveValue('');
  expect((await constraints(page))['defaultValue']).toBeUndefined();
  const constraintEdit = page.getByRole('button', { name: 'Select controlled-term constraints' });
  for (const property of ['fontSize', 'fontWeight', 'color', 'lineHeight', 'textUnderlineOffset'] as const) {
    const expected = await constraintEdit.evaluate((node, key) => getComputedStyle(node)[key], property);
    await expect.poll(() => chooser.evaluate((node, key) => getComputedStyle(node)[key], property)).toBe(expected);
  }
  // The constraint summary renders the read-only term picker rather than CEF's condensed spec box.
  await expect(page.locator('app-controlled-term-config .cee-spec-box')).toHaveCount(0);
  await expect(page.locator('app-controlled-term-config cedar-embeddable-term-picker.constraint-table')).toHaveCount(1);
  const valueBox = (await control.locator('.default-value-control').boundingBox())!;
  const actionBox = (await chooser.boundingBox())!;
  expect(actionBox.x).toBeGreaterThanOrEqual(valueBox.x + valueBox.width);
  expect(Math.abs(actionBox.y + actionBox.height / 2 - valueBox.y - valueBox.height / 2)).toBeLessThan(2);
  await control.getByRole('button', { name: 'Select default term' }).click();
  await control.locator('#stub-pick').click();
  await expect
    .poll(async () => (await constraints(page))['defaultValue'])
    .toEqual({ termUri: 'http://purl.obolibrary.org/obo/DOID_162', 'rdfs:label': 'cancer' });
  await expect(page.locator('app-field-summary .cee-spec-box')).toContainText(/default.*cancer/i);
  await expect(defaultInput).toHaveValue('cancer');
  expect(checked).toBe(true);
  await page.setViewportSize({ width: 375, height: 900 });
  const narrowValue = (await control.locator('.default-value-control').boundingBox())!;
  const narrowActions = (await control.locator('.default-value-actions').boundingBox())!;
  expect(narrowActions.y).toBeGreaterThanOrEqual(narrowValue.y + narrowValue.height);
  expect(narrowActions.x + narrowActions.width).toBeCloseTo(narrowValue.x + narrowValue.width, 0);

  await control.getByRole('button', { name: 'Clear default' }).click();
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBeUndefined();
  await expect(defaultInput).toHaveValue('');
});

for (const status of ['unavailable', 'notChecked'] as const) {
  for (const type of ['controlledTerms', 'ror'] as const) {
    test(`${type} accepts an ${status} default with a warning through selection and reload`, async ({ page }) => {
      const controlled = type === 'controlledTerms';
      const iri = controlled ? 'http://purl.obolibrary.org/obo/DOID_162' : 'https://ror.org/03yrm5c26';
      const code = status === 'unavailable' ? 'semanticUnavailable' : 'semanticNotChecked';
      if (!controlled)
        await page.route('**/fake-bridge/ext-auth/**', (route) =>
          route.fulfill({ json: { found: true, results: { [iri]: { name: 'Sample record' } } } }),
        );
      await page.route(
        controlled ? '**/fake-terminology/bioportal/validate-term' : '**/fake-bridge/ext-auth/ror/verify',
        (route) =>
          status === 'unavailable'
            ? route.fulfill({ status: 503, body: 'Unavailable' })
            : route.fulfill({ json: { iri, status, code, message: 'Not checked.' } }),
      );
      const control = await openField(
        page,
        type,
        controlled
          ? {
              controlledTermConstraints: {
                constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease Ontology' }],
                actions: [],
              },
            }
          : {},
        '?picker=stub',
      );
      const report = () =>
        page.evaluate(() =>
          (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).validate(),
        );
      await expect.poll(async () => (await report()).valid).toBe(true);
      await expect(page.locator('.validation-summary')).toHaveCount(0);
      if (controlled) {
        await control.getByRole('button', { name: 'Select default term' }).click();
        await control.locator('#stub-pick').click();
        await expect(control.locator('#stub-pick')).toHaveCount(0);
      } else {
        const input = control.locator('input').first();
        await input.fill('Sample');
        await page.getByRole('option', { name: /Sample record/ }).click();
      }
      const expected = controlled ? { termUri: iri, 'rdfs:label': 'cancer' } : iri;
      await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toEqual(expected);
      const expectWarning = async () => {
        await expect.poll(report).toMatchObject({
          valid: false,
          canSave: true,
          semanticChecks: [{ iri, status, code }],
          issues: [{ code, severity: 'warning', setting: 'defaultValue' }],
        });
        await expect(page.locator('.validation-summary')).toContainText('Validation issues (1)');
        await page.locator('.validation-summary summary').click();
        await expect(page.locator('.validation-summary')).toContainText('could not be verified');
        await page.locator('.validation-summary summary').click();
      };
      await expectWarning();
      await page.locator('.validation-summary summary').click();
      await test.info().attach('unverified-default-warning', {
        body: await page.screenshot({ path: test.info().outputPath('unverified-default-warning.png') }),
        contentType: 'image/png',
      });
      await page.locator('.validation-summary summary').click();
      const saved = await currentTemplate(page);
      await page.evaluate((artifact) => {
        (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).template =
          artifact as CedJsonObject;
      }, saved);
      await expectWarning();
      expect((await constraints(page))['defaultValue']).toEqual(expected);
      await openSettings(page.locator('app-field-card').first());
      if (controlled) await control.getByRole('button', { name: 'Clear default' }).click();
      else await control.locator('input').first().fill('');
      await expect.poll(async () => (await report()).valid).toBe(true);
      await expect(page.locator('.validation-summary')).toHaveCount(0);
      await test.info().attach('cleared-default', {
        body: await page.screenshot({ path: test.info().outputPath('cleared-default.png') }),
        contentType: 'image/png',
      });
    });
  }
}

test('a known invalid controlled default is rejected by selection and blocks an imported definition', async ({
  page,
}) => {
  const iri = 'http://purl.obolibrary.org/obo/DOID_162';
  await page.route('**/fake-terminology/bioportal/validate-term', (route) =>
    route.fulfill({ json: { iri, status: 'failed', code: 'controlledTermMembership', message: 'Outside scope.' } }),
  );
  const control = await openField(
    page,
    'controlledTerms',
    {
      controlledTermConstraints: {
        // Released CEE 2.0.48 still requires an ontology service address; address-less
        // ontology search requests are covered separately in the real-picker test below.
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Disease Ontology',
            uri: 'https://data.bioontology.org/ontologies/DOID',
          },
        ],
        actions: [],
      },
    },
    '?picker=stub',
  );
  await control.getByRole('button', { name: 'Select default term' }).click();
  await control.locator('#stub-pick').click();
  await expect(control).toContainText('not permitted');
  expect((await constraints(page))['defaultValue']).toBeUndefined();
  const artifact = await currentTemplate(page);
  (child(artifact, 'Value')['_valueConstraints'] as Record<string, unknown>)['defaultValue'] = {
    termUri: iri,
    'rdfs:label': 'cancer',
  };
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).template =
      artifact as CedJsonObject;
  }, artifact);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (document.querySelector('cedar-embeddable-designer') as CedarEmbeddableDesignerElement).validate(),
      ),
    )
    .toMatchObject({
      valid: false,
      canSave: false,
      semanticChecks: [{ iri, status: 'failed', code: 'controlledTermMembership' }],
      issues: [{ code: 'controlledTermMembership', severity: 'error' }],
    });
});

test('the real picker selects a default within the field vocabulary', { tag: NEEDS_PICKER }, async ({ page }) => {
  const iri = 'http://purl.obolibrary.org/obo/DOID_162';
  // The picker searches within the field's constraints, as the metadata editor offers its values,
  // rather than across the ontologies they name.
  await page.route('**/fake-terminology/search', (route) => route.abort());
  let searchedWithin = false;
  await page.route('**/fake-terminology/bioportal/integrated-search', async (route) => {
    const request = route.request().postDataJSON();
    // Current sources send flat inputText/valueConstraints; pinned released bundles send parameterObject.
    const params = request.parameterObject ?? request;
    expect(params.inputText).toBe('cancer');
    // The field repeats one pin; it is searched once, and the second release stays a release of its own.
    // The stored constraints state no service address, so none is derived and none is sent.
    // The reserved JSON array may be absent or empty. It cannot supply search operands.
    const { valueSets = [], ...constraints } = params.valueConstraints;
    expect(valueSets).toEqual([]);
    expect(constraints).toEqual({
      ontologies: [
        {
          acronym: 'DOID',
          name: 'Disease Ontology',
          version: { id: 'pinned-release' },
        },
        {
          acronym: 'DOID',
          name: 'Disease Ontology',
          version: { id: 'another-release' },
        },
      ],
      branches: [],
      classes: [],
      actions: [
        { action: 'delete', termUri: 'urn:excluded', type: 'OntologyClass', source: 'DOID', sourceUri: 'urn:doid' },
      ],
    });
    searchedWithin = true;
    // One term in all, so a page after the first holds nothing, as the server's would.
    const offset = request.offset ?? 0;
    await route.fulfill({
      json: {
        totalCount: 1,
        request: { limit: request.limit, offset },
        currentOffset: offset,
        collection:
          offset > 0
            ? []
            : [
                {
                  '@id': iri,
                  id: 'DOID_162',
                  type: 'OntologyClass',
                  prefLabel: 'cancer',
                  source: 'https://data.bioontology.org/ontologies/DOID',
                },
              ],
      },
    });
  });
  let browsedPinnedRelease = false;
  await page.route('**/search/hierarchy*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    // The integration gate also exercises the supported released picker.
    expect(['version_id', 'versionId'].filter((key) => query.has(key))).toHaveLength(1);
    expect(query.get('version_id') ?? query.get('versionId')).toBe('pinned-release');
    browsedPinnedRelease = true;
    return route.fulfill({
      json: {
        sourceAcronym: 'DOID',
        termIri: iri,
        termLabel: 'cancer',
        children: [],
        totalCount: 0,
        childCount: 0,
        currentOffset: 0,
        descendantCount: 0,
      },
    });
  });
  let expectedConstraints: Record<string, unknown>;
  const defaultValue = { termUri: iri, 'rdfs:label': 'cancer' };
  await page.route('**/fake-terminology/bioportal/validate-term', (route) => {
    expect(route.request().method()).toBe('POST');
    // The pinned released CEF sends iri; current sources send termIri. Both are supported
    // by the terminology server until released hosts migrate, with exactly one spelling.
    expect(
      ['termIri', 'iri'].flatMap((key) => [
        { [key]: iri, valueConstraints: expectedConstraints },
        { [key]: iri, valueConstraints: { ...expectedConstraints, defaultValue } },
      ]),
    ).toContainEqual(route.request().postDataJSON());
    return route.fulfill({ json: { iri, status: 'passed', code: 'controlledTermVerified', message: 'Within scope.' } });
  });
  const control = await openField(page, 'controlledTerms', {
    controlledTermConstraints: {
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Disease Ontology',
          version: { id: 'pinned-release' },
        },
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Disease Ontology',
          version: { id: 'pinned-release' },
        },
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Disease Ontology',
          version: { id: 'another-release' },
        },
      ],
      actions: [
        { action: 'delete', termUri: 'urn:excluded', sourceUri: 'urn:doid', source: 'DOID', type: 'OntologyClass' },
      ],
    },
  });
  expectedConstraints = { ...(await constraints(page)), requiredValue: false };
  await addSiblingBundle(page, 'picker');
  await control.getByRole('button', { name: 'Select default term' }).click();
  const picker = control.locator('cedar-embeddable-term-picker');
  const dialog = control.getByRole('dialog', { name: 'Choose default term' });
  await expect(dialog).toBeVisible();
  await expect(picker.locator('.narrowing .chip.within')).toHaveCount(2);
  const opening = (await dialog.boundingBox())!;
  const openingTop = opening.y;
  const expectedTop = Math.min(40, Math.max(8, page.viewportSize()!.height * 0.05));
  // Top-anchored modal placement keeps the dialog near the top of the viewport and naturally stable as results grow.
  expect(openingTop).toBeCloseTo(expectedTop, 1);
  await picker.locator('input[type=search]').fill('cancer');
  await expect.poll(() => searchedWithin).toBe(true);
  await expect(picker.locator('.tab')).toHaveCount(1);
  await picker.locator('.rowhead').first().click();
  await picker.locator('.child.pick').first().click();
  await expect.poll(() => browsedPinnedRelease).toBe(true);
  // A request starting does not mean its pinned-release validation has finished.
  // The released picker names the button for the term. Current sources name it as every dialog does.
  const use = picker.getByRole('button', { name: /^(Use this term|Select)$/ });
  await expect(use).toBeEnabled();
  expect((await dialog.boundingBox())!.y).toBeCloseTo(openingTop, 1);
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 500 });
  const small = (await dialog.boundingBox())!;
  expect(small.x).toBeGreaterThanOrEqual(0);
  expect(small.y).toBeGreaterThanOrEqual(0);
  expect(small.x + small.width).toBeLessThanOrEqual(375);
  expect(small.y + small.height).toBeLessThanOrEqual(500);
  // The picker scrolls under the dialog's heading. A trial click proves that nothing covers the button.
  await use.click({ trial: true });
  await expect(use).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(viewport);
  expect((await dialog.boundingBox())!.y).toBeCloseTo(openingTop, 1);
  await picker.locator('.child.pick').first().dblclick();
  await expect
    .poll(async () => (await constraints(page))['defaultValue'])
    .toEqual({ termUri: iri, 'rdfs:label': 'cancer' });
});

test('an unfinished controlled-term field stays controlled when reopened', async ({ page }) => {
  const control = await openField(page, 'controlledTerms');
  await expect(control.getByRole('status')).toContainText('Choose a constraint');
  const before = await currentTemplate(page);
  expect(child(before, 'Value').properties).toHaveProperty('@id');
  await page.evaluate((template) => {
    (document.querySelector('cedar-embeddable-designer') as unknown as { template: unknown }).template = template;
  }, before);
  await openSettings(page.locator('app-field-card').first());
  await expect(page.locator('app-controlled-term-config')).toBeVisible();
});

test('loads CEF after opening a document without losing its saved default', async ({ page }) => {
  const control = await openField(
    page,
    'phone',
    { defaultValue: { kind: 'literal', value: '+1 555 123 4567' } },
    '',
    false,
  );
  expect(await page.evaluate(() => !!customElements.get('cedar-embeddable-field'))).toBe(false);
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe('+1 555 123 4567');
  await addSiblingBundle(page, 'cef');
  const input = control.locator('input').first();
  await expect(input).toHaveValue('+1 555 123 4567');
  await input.fill('+1 555 987 6543');
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe('+1 555 987 6543');
});

test('previews an element document through CEE while publishing element artifacts', async ({ page }) => {
  await openDesigner(page);
  await addSiblingBundle(page, 'cef');
  await expect
    .poll(() => page.evaluate(() => !!customElements.get('cedar-embeddable-editor')), { timeout: 30_000 })
    .toBeTruthy();
  const element = newContainer('element', 'Study element');
  element.children.push(
    fieldNode({
      id: newNodeId(),
      name: 'Element field',
      type: 'text',
      status: 'required',
      allowMultiple: false,
      options: [],
      defaultValue: { kind: 'none' },
    }),
  );
  await page.evaluate(
    (artifact) => {
      const designer = document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object };
      designer.artifact = artifact;
    },
    templateToJson(buildContainer(element)),
  );
  const preview = await openPreview(page);
  await expect(preview.locator('.title-label').filter({ hasText: 'Element field' })).toBeVisible();
  expect((await currentTemplate(page))['@type']).toBe('https://schema.metadatacenter.org/core/TemplateElement');
});

test('the CEE preview follows the selected field onto the page that holds it', async ({ page }) => {
  const designer = await openDesigner(page);
  await addSiblingBundle(page, 'cef');
  await expect
    .poll(() => page.evaluate(() => !!customElements.get('cedar-embeddable-editor')), { timeout: 30_000 })
    .toBeTruthy();
  const template = newContainer('template', 'Paged study');
  for (const [name, type] of [
    ['First question', 'text'],
    ['Break', 'pageBreak'],
    ['Second question', 'text'],
  ]) {
    template.children.push(
      fieldNode({
        id: newNodeId(),
        name,
        type,
        status: 'optional',
        allowMultiple: false,
        options: [],
        defaultValue: { kind: 'none' },
      }),
    );
  }
  await page.evaluate(
    (artifact) => {
      const host = document.querySelector('cedar-embeddable-designer') as HTMLElement & { artifact: object };
      host.artifact = artifact;
    },
    templateToJson(buildContainer(template)),
  );
  const preview = await openPreview(page);
  const first = preview.locator('.title-label').filter({ hasText: 'First question' });
  await expect(first).toBeVisible();
  const cards = designer.locator('.field-drag-container');

  await cards.nth(2).locator('.field-type-icon').click();

  const second = preview.locator('.title-label').filter({ hasText: 'Second question' });
  await expect(second).toBeInViewport();
  await expect(first).toHaveCount(0);
  // The author is still working in the designer.
  await expect(cards.nth(2)).toBeFocused();
});

for (const type of ['number', 'date']) {
  test(`${type} default aligns with its neighboring settings controls`, async ({ page }) => {
    const control = await openField(
      page,
      type,
      type === 'date'
        ? { temporal: { type: 'xsd:date', granularity: 'year', timezoneEnabled: false, inputTimeFormat: null } }
        : {},
    );
    const settings = page.locator('app-field-settings');
    const neighbor = settings.getByRole('combobox', {
      name: type === 'number' ? 'Datatype' : 'Temporal type',
      exact: true,
    });
    const defaultBox =
      type === 'number' ? control.locator('input').first() : control.locator('.mat-mdc-text-field-wrapper').first();
    await expect(defaultBox).toBeVisible();
    // Firefox can report 36.0000305px for the same 36px box.
    await expect.poll(async () => (await defaultBox.boundingBox())!.height).toBeCloseTo(36, 3);
    await expect
      .poll(async () => (await defaultBox.boundingBox())!.height)
      .toBeCloseTo((await neighbor.boundingBox())!.height, 3);
    const input = control.locator('input').first();
    await expect(input).toHaveCSS('font-size', await neighbor.evaluate((el) => getComputedStyle(el).fontSize));
    await expect(input).toHaveCSS('font-weight', await neighbor.evaluate((el) => getComputedStyle(el).fontWeight));
    if (type === 'number') {
      expect((await defaultBox.boundingBox())!.y).toBe((await neighbor.boundingBox())!.y);
      await expect(input).toHaveCSS(
        'border-radius',
        await neighbor.evaluate((el) => getComputedStyle(el).borderRadius),
      );
    }
  });
}

test('Presentation controls use the standard CEE scale', async ({ page }) => {
  await openField(page, 'number');
  const panel = await openSettings(page.locator('app-field-card').first(), 'Presentation');
  // The alternate-question entry row sits in the tab too, so it takes the same height as every other box.
  for (const input of await panel.locator('input:not([type="checkbox"])').all()) {
    await expect(input).toHaveCSS('height', '36px');
    // Authoring and CEE use the same readable body scale.
    await expect(input).toHaveCSS('font-size', '14px');
  }
});

for (const host of ['CED', 'CEFD']) {
  test(`${host} passes inherited density overrides to native settings and nested CEF`, async ({ page }) => {
    if (host === 'CED') {
      await openField(page, 'date');
    } else {
      await page.goto('/field-host.html');
      await addSiblingBundle(page, 'cef');
      await page.getByRole('button', { name: 'Temporal', exact: true }).click();
      await page.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Date field');
      await openSettings(page.locator('app-field-card'), 'Constraint');
    }
    const native = page.getByRole('combobox', { name: 'Temporal type', exact: true });
    const cef = page.locator('app-field-default-value cedar-embeddable-field');
    const cefBox = cef.locator('.mat-mdc-text-field-wrapper').first();
    await expect.poll(async () => (await cefBox.boundingBox())!.height).toBeCloseTo(36, 3);
    await page.evaluate(() => {
      document.body.style.setProperty('--cedar-control-height', '44px');
      document.body.style.setProperty('--cedar-control-font-size', '16px');
      document.body.style.setProperty('--cedar-control-line-height', '24px');
      document.body.style.setProperty('--cedar-control-radius', '9px');
      document.body.style.setProperty('--cedar-control-border', '#654321');
      document.body.style.setProperty('--cedar-control-focus', '#663399');
    });
    await expect(native).toHaveCSS('height', '44px');
    await expect(native).toHaveCSS('font-size', '16px');
    await expect(native).toHaveCSS('border-radius', '9px');
    await expect(native).toHaveCSS('border-top-color', 'rgb(101, 67, 33)');
    await page.keyboard.press('Tab');
    await native.focus();
    await expect(native).toHaveCSS('outline-color', 'rgb(102, 51, 153)');
    await expect(native).toHaveCSS('outline-width', '2px');
    await expect(native).toHaveCSS('outline-offset', '2px');
    await expect.poll(async () => (await cefBox.boundingBox())!.height).toBeCloseTo(44, 3);
    await expect(cef.locator('input').first()).toHaveCSS('font-size', '16px');
    await page.setViewportSize({ width: 375, height: 800 });
    await expect(native).toBeVisible();
    await expect(cefBox).toBeVisible();
    await page.evaluate(() => document.body.removeAttribute('style'));
    await expect(native).toHaveCSS('height', '36px');
    await expect.poll(async () => (await cefBox.boundingBox())!.height).toBeCloseTo(36, 3);
  });
}

for (const [type, invalid] of [
  ['email', 'e'],
  ['link', 'not a URL'],
] as const) {
  test(`${type} default reports one specific validation error`, async ({ page }) => {
    const control = await openField(page, type);
    const input = control.locator('input').first();
    if (type === 'email') expect((await input.getAttribute('placeholder')) || '').toBe('');
    await input.fill(invalid);
    await input.press('Tab');
    await expect(control).not.toContainText('Enter a valid default value.');
    await expect(control.locator('mat-error, .ced-field-error')).toHaveCount(1);
    expect((await constraints(page))['defaultValue']).toBeUndefined();
    await input.fill(type === 'email' ? 'person@example.org' : 'https://example.org');
    await input.press('Tab');
    await expect(control.locator('mat-error, .ced-field-error')).toHaveCount(0);
  });
}

for (const [type, granularity] of [
  ['xsd:date', 'year'],
  ['xsd:date', 'month'],
  ['xsd:date', 'day'],
  ['xsd:dateTime', 'minute'],
  ['xsd:dateTime', 'second'],
  ['xsd:dateTime', 'decimalSecond'],
  ['xsd:time', 'minute'],
  ['xsd:time', 'second'],
  ['xsd:time', 'decimalSecond'],
] as const) {
  test(`${type} ${granularity} default controls center their icons`, async ({ page }) => {
    const control = await openField(page, type === 'xsd:time' ? 'time' : 'date', {
      temporal: { type, granularity, timezoneEnabled: true, inputTimeFormat: '24h' },
    });
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 1000 });
      const toggle = control.locator('mat-datepicker-toggle');
      if (type !== 'xsd:time') {
        const box = (await control.locator('.cee-temporal-date .mat-mdc-text-field-wrapper').boundingBox())!;
        const icon = (await toggle.locator('mat-icon').boundingBox())!;
        expect(Math.abs(icon.y + icon.height / 2 - box.y - box.height / 2)).toBeLessThanOrEqual(1);
      } else await expect(toggle).toHaveCount(0);
    }
  });
}

test('radio default selection and clearing keep every option stationary', async ({ page }) => {
  const control = await openField(page, 'multipleChoice');
  const rows = control.locator('.choice-option-row');
  const geometry = () =>
    rows.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { y, height } = node.getBoundingClientRect();
        return { y, height };
      }),
    );
  const before = await geometry();
  for (const name of ['A', 'B']) {
    await control.getByRole('radio', { name, exact: true }).check();
    await expect.poll(geometry).toEqual(before);
  }
  await control.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(geometry).toEqual(before);
});

for (const type of ['checkboxes', 'multipleChoice', 'singleChoiceList', 'multipleChoiceList']) {
  test(`${type} option text and row spacing match default choices and host overrides`, async ({ page }) => {
    await openField(page, type);
    const card = page.locator('app-field-card').first();
    await openSettings(card, 'Constraint');
    if (type === 'checkboxes')
      await expect(card.locator('[role="tabpanel"][id$="-Configuration"] input[name="min"]')).toHaveCount(0);
    const option = card.getByRole('textbox', { name: 'Option 1', exact: true });
    const isList = type.endsWith('List');
    if (isList) await card.locator('app-field-default-value').getByRole('combobox').click();
    const labels = isList
      ? page.locator('.mat-mdc-option .mdc-list-item__primary-text')
      : card.locator('app-field-default-value .mdc-label');
    await expect(labels.first()).toBeVisible();
    for (const override of [false, true]) {
      if (override) {
        await page.locator('cedar-embeddable-designer').evaluate((host) => {
          const style = (host as HTMLElement).style;
          style.setProperty('--cedar-control-font-size', '16px');
          style.setProperty('--cedar-control-line-height', '28px');
          style.setProperty('--cedar-row-height-compact', '36px');
        });
      }
      for (const property of ['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color']) {
        await expect(option).toHaveCSS(
          property,
          await labels.first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property),
        );
      }
      await expect(option).toHaveCSS('font-size', override ? '16px' : '14px');
      const rows = card.locator('.choice-option-row');
      const a = (await rows.nth(0).boundingBox())!;
      const b = (await rows.nth(1).boundingBox())!;
      expect(b.y - a.y).toBe(override ? 36 : 28);
      // Overlay opening animates its scale; wait for the settled row geometry.
      await expect
        .poll(async () => {
          const x = (await labels.nth(0).boundingBox())!;
          const y = (await labels.nth(1).boundingBox())!;
          return Math.abs(b.y - a.y - (y.y - x.y));
        })
        .toBeLessThan(0.1);
    }
  });
}

for (const type of ['singleChoiceList', 'multipleChoiceList']) {
  test(`${type} long default labels grow beyond the shared minimum without clipping`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 1000 });
    const label = 'An option with a long descriptive label that must wrap onto several lines';
    const control = await openField(page, type, { options: [label, 'Short'] });
    await control.getByRole('combobox').click();
    const option = page.getByRole('option', { name: label, exact: true });
    const text = option.locator('.mdc-list-item__primary-text');
    await expect(option).toBeVisible();
    const metrics = await text.evaluate((el) => ({ height: el.clientHeight, content: el.scrollHeight }));
    expect(metrics.height).toBeGreaterThan(28);
    expect(metrics.content).toBeLessThanOrEqual(metrics.height);
  });
}

test('disabling timezone removes the offset and hides its control without rejecting the default', async ({ page }) => {
  const control = await openField(page, 'date', {
    temporal: { type: 'xsd:dateTime', granularity: 'decimalSecond', timezoneEnabled: true, inputTimeFormat: '24h' },
    defaultValue: { kind: 'temporal', value: '2026-09-08T02:02:02.222-10:00' },
  });
  await page.getByLabel('Show timezone', { exact: true }).uncheck();
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe('2026-09-08T02:02:02.222');
  await expect(control.locator('.cee-temporal-offset')).toHaveCount(0);
  await expect(page.getByText('Enable Show timezone or remove the timezone from the default.')).toHaveCount(0);
  await expect(control.getByRole('textbox', { name: 'Hour', exact: true })).toHaveValue('02');
});

test('reducing date precision trims the default and updates the editor without an error', async ({ page }) => {
  const control = await openField(page, 'date', {
    temporal: { type: 'xsd:date', granularity: 'month', timezoneEnabled: false, inputTimeFormat: null },
    defaultValue: { kind: 'temporal', value: '2021-11' },
  });
  await page.getByLabel('Granularity', { exact: true }).selectOption('year');
  await expect.poll(async () => (await constraints(page))['defaultValue'], FAST_POLL).toBe('2021');
  await expect(control.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('The default must match the selected precision.')).toHaveCount(0);
});

for (const [type, value] of [
  ['shortText', 'trial'],
  ['paragraph', 'trial'],
  ['number', '12'],
] as const) {
  test(`${type} editable preview clears quietly without changing the draft`, async ({ page }) => {
    await openField(page, type);
    const original = await currentTemplate(page);
    const preview = await openPreview(page);
    await preview.getByRole('combobox', { name: 'Preview mode' }).selectOption('editable');
    const input = preview
      .locator('cedar-embeddable-editor')
      .getByRole(type === 'number' ? 'spinbutton' : 'textbox', { name: 'Value', exact: true });
    await input.fill(value);
    await input.fill('');
    await input.blur();
    await expect(input.locator('xpath=ancestor::mat-form-field')).not.toHaveClass(/mat-form-field-invalid/);
    await expect(preview.locator('mat-error')).toHaveCount(0);
    expect(await currentTemplate(page)).toEqual(original);
  });
}

test('inline summaries omit headings and help text while full previews retain both', async ({ page }) => {
  await openField(page, 'shortText', { preferredLabel: 'Lab ID', helpText: 'An external laboratory identifier.' });
  const summary = page.locator('app-field-summary');
  await expect(summary.locator('.cee-spec-box')).toBeVisible();
  await expect(summary.locator('app-cedar-component-header')).toHaveCount(0);
  await expect(summary).not.toContainText('An external laboratory identifier.');
  const preview = await openPreview(page);
  await expect(preview.locator('app-cedar-component-header').filter({ hasText: 'Lab ID' })).toBeVisible();
  await expect(preview.locator('.cee-field-spec-description')).toHaveText('An external laboratory identifier.');
});

for (const [labels, wanted] of [
  [{ preferredLabel: 'Lab ID' }, 'Lab ID'],
  [{ preferredLabel: 'Lab ID', displayLabel: 'Laboratory identifier' }, 'Laboratory identifier'],
  [{}, 'Value'],
] as const) {
  test(`Overview uses the effective field label: ${wanted}`, async ({ page }) => {
    await openField(page, 'shortText', labels);
    await expectOutlineNames(page.locator('app-container-outline .node-name'), wanted);
    await expect(page.locator('app-container-outline .required-mark')).toBeVisible();
    await expect(
      page.locator('app-container-outline').getByRole('button', { name: `Reorder ${wanted}`, exact: true }),
    ).toBeVisible();
    expect((await currentTemplate(page)).properties).toHaveProperty('Value');
    await expect(page.getByRole('textbox', { name: 'Enter field name', exact: true })).toHaveValue(wanted);
  });
}

test('editing a display name updates Overview without renaming the field key', async ({ page }) => {
  await openField(page, 'shortText', { preferredLabel: 'Lab ID', displayLabel: 'Value' });
  const heading = page.getByRole('textbox', { name: 'Enter field name', exact: true });
  await expect(heading).toHaveValue('Lab ID');
  await expectOutlineNames(page.locator('app-container-outline .node-name'), 'Lab ID');
  await heading.fill('Laboratory identifier');
  await heading.blur();
  await expectOutlineNames(page.locator('app-container-outline .node-name'), 'Laboratory identifier');
  // The parent already shows the field by another name, so the header edits the parent's display name
  // and leaves the field's own name and preferred label as they were.
  const template = await currentTemplate(page);
  expect(template.properties).toHaveProperty('Value');
  expect(child(template, 'Value')['schema:name']).toBe('Value');
  expect(child(template, 'Value')['skos:prefLabel']).toBe('Lab ID');
  expect((template._ui as { propertyLabels: Record<string, string> }).propertyLabels['Value']).toBe(
    'Laboratory identifier',
  );
});

for (const type of ['email', 'phone', 'link']) {
  for (const transition of ['metadata', 'language']) {
    test(`${type} rejected input survives ${transition} and remains repairable`, async ({ page }) => {
      const control = await openField(page, type);
      const card = page.locator('app-field-card').first();
      const input = control.locator('input').first();
      await input.fill('invalid');
      const canSave = () =>
        page.evaluate(
          () => (document.querySelector('cedar-embeddable-designer') as unknown as { canSave: boolean }).canSave,
        );
      await expect.poll(canSave).toBe(false);
      if (transition === 'metadata') {
        await openSettings(card, 'Metadata');
        await card.locator('input[name=schemaIdentifier]').fill('Edited');
      } else {
        await page.evaluate(
          () =>
            ((document.querySelector('cedar-embeddable-designer') as unknown as { language: string }).language = 'hu'),
        );
        await page.evaluate(
          () =>
            ((document.querySelector('cedar-embeddable-designer') as unknown as { language: string }).language = 'en'),
        );
      }
      await openSettings(card);
      await expect(input).toHaveValue('invalid');
      expect(await canSave()).toBe(false);
      await input.fill(
        type === 'email' ? 'author@example.org' : type === 'phone' ? '+1 650 555 0100' : 'https://example.org/item',
      );
      await expect.poll(canSave).toBe(true);
    });
  }
}

for (const width of [768, 375]) {
  test(`real Designer Preview wraps the complete name and keeps its identity header at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await openField(page, 'shortText', {
      displayLabel: 'Participant identifier',
      allowMultiple: true,
      minItems: 1,
      maxItems: 3,
    });
    const preview = await openPreview(page);
    await expect(preview.locator('.logo-block')).toBeVisible();
    const header = preview.locator('app-cedar-component-header').filter({ hasText: 'Participant identifier' }).first();
    await expect(header.locator('.title-label')).toHaveText('Participant identifier');
    await expect(header.locator('.required-mark')).toBeVisible();
    await expect(header.locator('.multi-instance-range')).toHaveText('(1 .. 3)');
    const geometry = await header.evaluate((el) => {
      const label = el.querySelector('.title-label')!;
      const range = document.createRange();
      range.selectNodeContents(label);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      const box = el.getBoundingClientRect();
      const mark = el.querySelector('.required-mark')!.getBoundingClientRect();
      const last = lines.at(-1)!;
      return {
        lines: lines.length,
        outside: lines.some((r) => r.left < box.left - 1 || r.right > box.right + 1),
        markerSameLine: mark.top < last.bottom && mark.bottom > last.top,
        overflow: el.scrollWidth > el.clientWidth + 1,
      };
    });
    expect(geometry.outside).toBe(false);
    expect(geometry.overflow).toBe(false);
    expect(geometry.markerSameLine).toBe(true);
    // Full-width phone Preview may fit this name on one line; containment and the marker remain required.
    expect(geometry.lines).toBeGreaterThan(0);
  });
}
