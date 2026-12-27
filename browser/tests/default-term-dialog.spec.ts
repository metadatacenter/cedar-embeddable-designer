import { expect, test } from '@playwright/test';
import { buildTemplate, templateToJson } from '../../src/app/core/model/cedar-template';
import { applyPreset, openDesigner, openSettings } from './support';

test('Cancel stays below the results of the default-term dialog, and leaves without a choice', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  // Only the dialog is under test. The answer control beside it has its own suite.
  await page.addInitScript(() => customElements.define('cedar-embeddable-field', class extends HTMLElement {}));
  const designer = await openDesigner(page, '?picker=stub');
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
    (document.querySelector('cedar-embeddable-designer') as HTMLElement & { template: unknown }).template = artifact;
  }, artifact);
  await applyPreset(page, 'semantic');
  await openSettings(designer.locator('app-field-card').first(), 'Constraint');

  const trigger = designer.getByRole('button', { name: 'Select default term', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Choose default term', exact: true });
  const picker = dialog.locator('cedar-embeddable-term-picker');
  await picker.evaluate((element) => {
    element.style.display = 'block';
    const tall = document.createElement('div');
    tall.style.height = '2000px';
    element.append(tall);
  });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  const [bar, results] = [(await cancel.boundingBox())!, (await picker.boundingBox())!];
  expect(bar.y).toBeGreaterThanOrEqual(results.y + results.height);
  await picker.evaluate((element) => element.scrollTo(0, 1000));
  expect(await cancel.boundingBox()).toEqual(bar);

  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
