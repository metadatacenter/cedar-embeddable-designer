import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { NEEDS_CEF } from './bundle-tags';
import { openDesigner, openSettings, openPreview, applyPreset, addElementFixture, clickCentred } from './support';
import { buildTemplate, templateToJson } from '../../src/app/core/model/cedar-template';
import { surfaceCases, checkSurface } from './surface-contracts.generated.mjs';
const registry = JSON.parse(readFileSync(new URL('../../.ui-surfaces.json', import.meta.url), 'utf8'));
const scenarios: Record<string, (page: Page) => Promise<void>> = {
  'vc-bind-picker': async (page) => {
    const d = await openDesigner(page);
    await page.evaluate(() => {
      const host = document.querySelector('cedar-embeddable-designer') as any;
      host.valueConstraintSource = {
        categoryTree: async () => [{ id: 'specimens', name: 'Biospecimens' }],
        search: async () => ({
          results: [
            {
              id: 'https://repo.metadatacenter.org/value-constraints/1',
              name: 'Specimen code',
              description: 'Starts with SP-',
              version: '1.0.0',
              status: 'bibo:published',
              datatype: 'xsd:string',
            },
          ],
          nextCursor: '1',
        }),
        load: async () => ({}),
      };
    });
    const panel = await openSettings(d.locator('app-field-card').first(), 'Constraint');
    await panel.getByRole('button', { name: 'Use published value constraint…' }).click();
    await panel.locator('dialog.vc-bind-picker-dialog[open] .vc-candidate-row').waitFor();
  },
  'vc-filter': async (page) => {
    await scenarios['vc-bind-picker'](page);
    await page.locator('app-constraint-filter').getByRole('button', { name: 'Category', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Biospecimens' }).waitFor();
  },
  'vc-version-picker': async (page) => {
    const d = await openDesigner(page);
    const artifact = templateToJson(
      buildTemplate({
        name: 'Bound',
        description: '',
        identifier: 'urn:bound',
        version: '0.0.1',
        fields: [
          {
            id: 1,
            type: 'text',
            name: 'Specimen',
            status: 'optional',
            allowMultiple: false,
            defaultValue: { kind: 'none' },
            textConstraints: { minLength: 6, maxLength: null, regex: null },
            valueConstraintBinding: {
              id: 'https://repo.metadatacenter.org/value-constraints/1',
              version: '1.0.0',
              fieldType: 'text',
            },
          },
        ],
      }),
    );
    await page.evaluate((doc) => {
      const host = document.querySelector('cedar-embeddable-designer') as any;
      host.valueConstraintSource = {
        search: async () => ({ results: [] }),
        load: async () => ({
          '@id': 'https://repo.metadatacenter.org/value-constraints/1',
          '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
          'schema:schemaVersion': '1.7.0',
          'schema:name': 'Specimen code',
          'schema:description': 'Starts with SP-',
          'pav:version': '1.0.0',
          'bibo:status': 'bibo:published',
          _valueConstraints: { datatype: 'xsd:string', minLength: 6 },
        }),
        versions: async () => [
          {
            id: 'https://repo.metadatacenter.org/value-constraints/1',
            name: 'Specimen code',
            version: '1.0.0',
            publicationStatus: 'bibo:published',
          },
          {
            id: 'https://repo.metadatacenter.org/value-constraints/2',
            name: 'Specimen code',
            version: '1.0.1',
            publicationStatus: 'bibo:published',
          },
        ],
      };
      host.template = doc;
    }, artifact);
    const panel = await openSettings(d.locator('app-field-card').first(), 'Constraint');
    await panel.getByRole('button', { name: /Change version/ }).click();
    await panel.locator('dialog.vc-version-picker-dialog[open]').waitFor();
  },
  'replace-origin': async (page) => {
    const d = await openDesigner(page);
    await page.evaluate(() => {
      const host = document.querySelector('cedar-embeddable-designer') as any;
      const doc = host.currentArtifact;
      const field = doc.properties.Title.items ?? doc.properties.Title;
      const origin = field['@id'];
      field['pav:derivedFrom'] = origin;
      field['@id'] = `${origin}-copy`;
      field['bibo:status'] = 'bibo:draft';
      // The origin is a stored field on its own, which states no requirement of itself.
      const candidate = {
        ...field,
        '@id': origin,
        'bibo:status': 'bibo:published',
        'pav:version': '1.0.0',
        _valueConstraints: { ...field._valueConstraints, requiredValue: false },
      };
      host.childSource = {
        search: async () => ({ results: [] }),
        load: async () => candidate,
        versions: async () => [{ id: origin, name: 'Title', version: '1.0.0', publicationStatus: 'bibo:published' }],
        compatibility: async () => ({ compatible: true }),
      };
      host.artifact = doc;
    });
    const panel = await openSettings(d.locator('app-field-card').first(), 'Version');
    await panel.getByRole('button', { name: /^Replace with origin/ }).click();
    await panel.getByRole('dialog').waitFor();
  },
  annotations: async (page) => {
    const d = await openDesigner(page);
    await openSettings(d.locator('app-field-card').first(), 'Annotations');
  },
  'user-menu': async (page) => {
    const d = await openDesigner(page);
    await d.getByRole('button', { name: 'User Menu', exact: true }).click();
  },
  preferences: async (page) => {
    await scenarios['user-menu'](page);
    await page.locator('.user-menu-dropdown').getByRole('button', { name: 'Preferences', exact: true }).click();
  },
  presets: async (page) => {
    await scenarios['user-menu'](page);
    await page.locator('.user-menu-dropdown').getByRole('button', { name: 'Define Presets', exact: true }).click();
  },
  'field-type': async (page) => {
    await page.goto('/field-host.html');
  },
  'field-designer': async (page) => {
    await page.goto('/field-host.html');
    const picker = page.getByRole('dialog', { name: 'Choose field type', exact: true });
    await picker.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(picker).toHaveCount(0);
  },
  'designer-page': async (page) => {
    await openDesigner(page);
  },
  // A column beside the canvas at 1440px. On a narrow host its toggle opens it over the canvas.
  overview: async (page) => {
    const d = await openDesigner(page);
    const open = d.getByRole('button', { name: 'Open Overview', exact: true });
    if (await open.count()) await open.click();
  },
  'library-menu': async (page) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'ced-field-library-v1',
        JSON.stringify({ libraries: [{ id: 'lab', name: 'Lab' }], fields: [] }),
      ),
    );
    const d = await openDesigner(page);
    await d.getByRole('button', { name: 'Add field', exact: true }).last().click();
    await d.locator('.btn-library-dropdown').click();
  },
  property: async (page) => {
    const d = await openDesigner(page, '?picker=stub');
    const panel = await openSettings(d.locator('app-field-card').first(), 'Configuration');
    await panel.getByRole('button', { name: 'Replace property IRI', exact: true }).click();
  },
  types: async (page) => {
    const d = await openDesigner(page, '?picker=stub');
    const settings = d.locator('app-container-settings').first();
    await settings.getByRole('button', { name: 'Expand template settings', exact: true }).click();
    await settings.getByRole('tab', { name: 'Metadata', exact: true }).click();
    await settings.getByRole('button', { name: 'Add types', exact: true }).click();
  },
  validation: async (page) => {
    const d = await openDesigner(page);
    await d.getByRole('textbox', { name: 'Template name', exact: true }).fill('');
    await d.getByRole('textbox', { name: 'Template name', exact: true }).blur();
  },
  'delete-element': async (page) => {
    const d = await openDesigner(page);
    await applyPreset(page, 'modular');
    await addElementFixture(page, d);
    const nested = d.locator('app-container-editor').nth(1);
    await nested.getByRole('button', { name: 'Add field', exact: true }).click();
    await nested.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(nested.locator('app-field-card')).toHaveCount(1);
    // This contract inspects the dialog. A new field can scroll into view after insertion;
    // use the existing handler helper so that scroll cannot redirect the setup click.
    // Real pointer deletion remains covered by the element and focus-return journeys.
    await clickCentred(nested.getByRole('button', { name: 'Delete element Element', exact: true }));
  },
  'delete-field': async (page) => {
    const d = await openDesigner(page);
    await clickCentred(d.locator('app-field-card').first().getByRole('button', { name: 'Delete field', exact: true }));
  },
  'publish-reusable': async (page) => {
    const d = await openDesigner(page);
    await page.evaluate(() => {
      const host = document.querySelector('cedar-embeddable-designer') as any;
      host.childSource = { search: async () => ({ results: [] }), load: async () => ({}), save: async () => ({}) };
    });
    const version = await openSettings(d.locator('app-field-card').first(), 'Version');
    await version.getByRole('button', { name: 'Publish as reusable', exact: true }).click();
  },
};
scenarios['discard-question'] = async (page) => {
  await scenarios['types'](page);
  const dialog = page.locator('app-types-picker dialog[open]');
  await dialog.locator('cedar-embeddable-term-picker').evaluate((picker) => picker.setAttribute('cetp-pending', ''));
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
};
scenarios['import-fields-and-elements'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'modular');
  await d.getByRole('button', { name: 'Add field', exact: true }).first().click();
  await d.getByRole('button', { name: 'Import fields and elements', exact: true }).first().click();
};
async function termField(page: Page) {
  // Only the CED-owned dialog is under test. Sibling internals have their own suite.
  await page.addInitScript(() => customElements.define('cedar-embeddable-field', class extends HTMLElement {}));
  const d = await openDesigner(page, '?picker=stub');
  const artifact = templateToJson(
    buildTemplate({
      name: 'Terms',
      description: '',
      identifier: 'urn:terms',
      version: '0.0.1',
      fields: [
        {
          id: 1,
          type: 'controlledTerms',
          name: 'Disease',
          status: 'optional',
          allowMultiple: false,
          defaultValue: { kind: 'none' },
          controlledTermConstraints: {
            constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease Ontology' }],
            actions: [],
          },
        },
      ],
    }),
  );
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as any).template = artifact;
  }, artifact);
  await applyPreset(page, 'semantic');
  await openSettings(d.locator('app-field-card').first(), 'Constraint');
}
scenarios.constraints = async (page) => {
  await termField(page);
  await page.getByRole('button', { name: 'Select controlled-term constraints', exact: true }).click();
};
scenarios['default-term'] = async (page) => {
  await termField(page);
  await page.getByRole('button', { name: 'Select default term', exact: true }).click();
};
scenarios['field-library'] = async (page) => {
  const d = await openDesigner(page);
  await d.getByRole('button', { name: 'User Menu', exact: true }).click();
  await d.locator('.user-menu-dropdown').getByRole('button', { name: 'Preferences', exact: true }).click();
  await d.getByRole('radio', { name: /Library Sidebar/ }).check();
  await d.getByRole('button', { name: 'Done', exact: true }).click();
};
scenarios['default-value-error'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'semantic');
  const panel = await openSettings(d.locator('app-field-card').first(), 'Constraint');
  await panel.getByLabel('Minimum length', { exact: true }).fill('8');
  await panel.getByRole('textbox', { name: 'Default value', exact: true }).fill('abc');
};
scenarios['import-error'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'modular');
  await page.evaluate(() => {
    (document.querySelector('cedar-embeddable-designer') as any).childSource = {
      async search() {
        throw new Error('The repository is unreachable.');
      },
      async load() {
        throw new Error('The repository is unreachable.');
      },
    };
  });
  // Import is its own insertion action; opening the field palette first scrolls
  // this row while the next pointer activation is being prepared.
  await d.getByRole('button', { name: 'Import fields and elements', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
};
// The test host loads no CEE, so the preview reports the component it needs.
scenarios['preview-unavailable'] = async (page) => {
  const d = await openDesigner(page);
  await openPreview(page);
  await expect(d.locator('app-cee-preview .cee-preview__missing')).toBeVisible();
};
// Without `?picker=stub` the host has not loaded the term picker.
scenarios['picker-unavailable'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'semantic');
  await d.getByRole('button', { name: /^Add field$/ }).click();
  await d.getByRole('button', { name: 'Controlled Terms', exact: true }).click();
  const card = d
    .locator('app-field-card')
    .filter({ has: page.locator('.field-type-label', { hasText: 'Controlled Terms' }) });
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Controlled Terms');
  await openSettings(card);
};
scenarios['invalid-field'] = async (page) => {
  const d = await openDesigner(page);
  const panel = await openSettings(d.locator('app-field-card').first(), 'Constraint');
  await panel.getByLabel('Minimum length', { exact: true }).fill('8');
  await panel.getByLabel('Maximum length', { exact: true }).fill('2');
};
// One of each authoring control kind in each context the authoring matrix spans. The field-type
// and label-weight suites cover every type and tab; these hold representatives to the central contracts.
scenarios['field-metadata'] = async (page) => {
  const d = await openDesigner(page);
  await openSettings(d.locator('app-field-card').first(), 'Metadata');
};
scenarios['field-configuration'] = async (page) => {
  const d = await openDesigner(page);
  await openSettings(d.locator('app-field-card').first(), 'Configuration');
};
scenarios['temporal-constraints'] = async (page) => {
  const d = await openDesigner(page);
  await d.getByRole('button', { name: /^Add field$/ }).click();
  await d.getByRole('button', { name: 'Temporal', exact: true }).click();
  const card = d.locator('app-field-card').last();
  await card.getByRole('textbox', { name: 'Enter field name', exact: true }).fill('Temporal');
  await openSettings(card);
};
scenarios['element-metadata'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, d);
  const card = d.locator('app-element-card').first();
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  await card.getByRole('tab', { name: 'Metadata', exact: true }).click();
};
scenarios['element-configuration'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, d);
  const card = d.locator('app-element-card').first();
  await card.getByRole('button', { name: 'Expand element settings', exact: true }).click();
  await expect(card.getByRole('tabpanel', { name: 'Configuration', exact: true })).toBeVisible();
};
scenarios['nested-field'] = async (page) => {
  const d = await openDesigner(page);
  await applyPreset(page, 'modular');
  await addElementFixture(page, d);
  const nested = d.locator('app-container-editor').nth(1);
  await nested.getByRole('button', { name: 'Add field', exact: true }).click();
  await nested.getByRole('button', { name: 'Text', exact: true }).click();
  await openSettings(nested.locator('app-field-card').first());
};
// CI supplies the real sibling bundle; local runs opt in by setting CEF_BUNDLE. Its cases carry the
// NEEDS_CEF tag, below.
scenarios['cef-default'] = async (page) => {
  const d = await openDesigner(page);
  await page.addScriptTag({ path: process.env.CEF_BUNDLE! });
  await expect
    .poll(() => page.evaluate(() => !!customElements.get('cedar-embeddable-field')), { timeout: 30_000 })
    .toBeTruthy();
  const artifact = templateToJson(
    buildTemplate({
      name: 'Defaults',
      description: '',
      identifier: 'urn:template:defaults',
      version: '0.0.1',
      fields: [
        {
          id: 1,
          type: 'singleChoiceList',
          name: 'Value',
          status: 'optional',
          allowMultiple: false,
          options: ['A', 'B'],
          defaultValue: { kind: 'none' },
        },
      ],
    }),
  );
  await page.evaluate((artifact) => {
    (document.querySelector('cedar-embeddable-designer') as any).template = artifact;
  }, artifact);
  await openSettings(d.locator('app-field-card').first());
  await expect(d.locator('app-field-default-value cedar-embeddable-field')).toBeVisible();
};
// The contracts resolve each token where the surface sits, so a host's override of a shared role
// must reach the authoring surfaces. Asserting the override arrived keeps the check from passing vacuously.
scenarios['host-override'] = async (page) => {
  const d = await openDesigner(page);
  await d.evaluate((host) => (host as HTMLElement).style.setProperty('--cedar-font-size', '16px'));
  const panel = await openSettings(d.locator('app-field-card').first(), 'Metadata');
  await expect(panel.locator('label[for^="field-identifier-"]')).toHaveCSS('font-size', '16px');
};
for (const { surface, state, width, title } of surfaceCases(registry, scenarios))
  test(title, { tag: surface.scenario === 'cef-default' ? NEEDS_CEF : [] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await scenarios[surface.scenario](page);
    await checkSurface(page, surface, state, expect, testInfo);
    if (surface.id === 'ced.discard-question') {
      // It asks about the dialog under it, so it stands in the middle, over the edits it would discard.
      const offCentre = async () => {
        const box = (await page.locator(surface.selector).boundingBox())!;
        return Math.max(Math.abs(box.y + box.height / 2 - 500), Math.abs(box.x + box.width / 2 - width / 2));
      };
      await expect.poll(offCentre).toBeLessThanOrEqual(1);
    } else if (surface.id === 'ced.vc-filter') {
      // This dialog opens from the filter pill inside the picker.
      const pill = (await page.locator('app-constraint-filter[kind=category] .chip').boundingBox())!;
      const panel = (await page.locator(surface.selector).boundingBox())!;
      expect(panel.y).toBeCloseTo(pill.y + pill.height + 8, 0);
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    } else if (surface.contract === 'dialog') {
      const expectedTop = width <= 600 ? 8 : 40;
      await expect
        .poll(async () => Math.abs(((await page.locator(surface.selector).boundingBox())?.y ?? -999) - expectedTop))
        .toBeLessThanOrEqual(1);
    }
  });
