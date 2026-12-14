import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CedChildSource, CedJsonObject } from '../../ced-public-api';
import { fieldToJson, JsonSourcePolicy } from '../../core/model/cedar-template';
import type { Field } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { FieldCardComponent } from '../field-card/field-card.component';
import { ValueSetWorkbenchComponent } from './value-set-workbench.component';

function makeControlledField(overrides: Partial<Field> = {}): Field {
  return {
    id: 101,
    atId: 'https://repo.metadatacenter.org/template-fields/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    propertyIri: 'https://schema.metadatacenter.org/properties/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    type: 'controlledTerms',
    name: 'Diagnosis',
    deploymentName: 'Diagnosis',
    helpText: 'Primary clinical diagnosis',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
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

describe('ValueSetWorkbenchComponent', () => {
  let service: TemplateService;
  let language: CedLanguageService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
    language = TestBed.inject(CedLanguageService);
    language.setLanguage('en');
    service.templateName.set('Clinical Study');
  });

  describe('mounting inside FieldCardComponent', () => {
    it('shows a collapsed low-emphasis "Value set" disclosure on editable controlled-term fields', () => {
      const field = makeControlledField();
      service.fields.set([field]);
      const fixture = TestBed.createComponent(FieldCardComponent);
      fixture.componentInstance.field = service.fields()[0];
      fixture.detectChanges();
      fixture.componentInstance.toggleSettings();
      fixture.detectChanges();

      const wb = fixture.nativeElement.querySelector('app-value-set-workbench') as HTMLElement | null;
      expect(wb).not.toBeNull();
      const details = wb!.querySelector('details') as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(details.querySelector('summary')?.textContent?.trim()).toBe('Value set');
      expect(wb!.querySelector('[role="dialog"]')).toBeNull();
    });

    it('renders zero workbench UI on read-only, published, or non-controlled fields', () => {
      // Read-only controlled field
      const field = makeControlledField();
      service.fields.set([field]);
      service.validation.setReadOnly(true);
      const roFixture = TestBed.createComponent(FieldCardComponent);
      roFixture.componentInstance.field = service.fields()[0];
      roFixture.detectChanges();
      roFixture.componentInstance.toggleSettings();
      roFixture.detectChanges();
      expect(roFixture.nativeElement.querySelector('app-value-set-workbench')).toBeNull();

      // Published controlled field
      service.validation.setReadOnly(false);
      const published = makeControlledField({
        id: 102,
        publishedDefinition: 'https://repo.metadatacenter.org/template-fields/published-1',
      });
      service.fields.set([published]);
      const pubFixture = TestBed.createComponent(FieldCardComponent);
      pubFixture.componentInstance.field = service.fields()[0];
      pubFixture.detectChanges();
      pubFixture.componentInstance.toggleSettings();
      pubFixture.detectChanges();
      expect(pubFixture.nativeElement.querySelector('app-value-set-workbench')).toBeNull();

      // Non-controlled literal choice field
      const literalField: Field = {
        id: 103,
        type: 'multipleChoice',
        name: 'Severity',
        status: 'optional',
        options: ['Mild', 'Severe'],
        defaultValue: { kind: 'none' },
        allowMultiple: false,
      };
      service.fields.set([literalField]);
      const litFixture = TestBed.createComponent(FieldCardComponent);
      litFixture.componentInstance.field = service.fields()[0];
      litFixture.detectChanges();
      litFixture.componentInstance.toggleSettings();
      litFixture.detectChanges();
      expect(litFixture.nativeElement.querySelector('app-value-set-workbench')).toBeNull();
    });
  });

  it('renders HTML-like labels purely as text, reviews paste issues, and selectively applies without touching unrelated settings', async () => {
    const field = makeControlledField();
    service.fields.set([field]);
    const fixture = TestBed.createComponent(ValueSetWorkbenchComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const component = fixture.componentInstance;
    component.openWb();
    fixture.detectChanges();

    // Open paste subpanel and test hostile HTML + formula + unsafe scheme + duplicate + valid Unicode
    component.setPanel('paste');
    fixture.detectChanges();
    component.src.set('DOID');
    component.text.set(
      [
        '<img src=x onerror=alert(1)>\thttp://purl.obolibrary.org/obo/DOID_1909',
        'β-catenin (α/γ)\thttps://example.org/term/beta',
        'β-catenin (α/γ)\thttps://example.org/term/beta',
        "=cmd|'/C calc'!A0\thttps://example.org/term/formula",
        'Bad scheme\tjavascript:alert(1)',
      ].join('\n'),
    );
    component.wb.reviewCodedPaste(component.text(), component.src());
    fixture.detectChanges();

    expect(component.pasteIssues().length).toBe(3);
    component.addPaste();
    fixture.detectChanges();

    // Verify zero injected <img> or <script> tags anywhere in the workbench DOM
    expect(el.querySelectorAll('img, script').length).toBe(0);
    const inputs = [...el.querySelectorAll('input[type="text"]')] as HTMLInputElement[];
    expect(inputs.some((i) => i.value === '<img src=x onerror=alert(1)>')).toBe(true);
    expect(inputs.some((i) => i.value === 'β-catenin (α/γ)')).toBe(true);

    // Edit explicit term inline, test validation error on blank label, reorder, and draft undo
    component.editTerm(1, { label: '' });
    fixture.detectChanges();
    expect(component.rowErr()).toBeTruthy();

    component.editTerm(1, { label: 'Melanoma' });
    fixture.detectChanges();
    expect(component.rowErr()).toBeNull();

    expect(component.wb.canMoveWithinKind(2, -1)).toBe(true);
    component.wb.moveConstraintWithinKind(2, -1);
    fixture.detectChanges();
    expect(component.wb.canUndoDraft()).toBe(true);
    component.wb.undoDraft();
    fixture.detectChanges();

    // Apply selected and confirm field updated cleanly
    const applied = component.wb.applySelected();
    expect(await applied).toBe('applied');
    fixture.detectChanges();
    expect(component.wb.isOpen()).toBe(false);
    expect(service.fields()[0].controlledTermConstraints?.constraints).toHaveLength(3);
  });

  it('imports standalone JSON, shows pin diff + duplicate + whole-branch notice, and exports schema-valid draft JSON', () => {
    const field = makeControlledField();
    service.fields.set([field]);
    const fixture = TestBed.createComponent(ValueSetWorkbenchComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    component.openWb();
    fixture.detectChanges();

    const importedField: Field = makeControlledField({
      id: 2,
      atId: 'https://repo.metadatacenter.org/template-fields/22222222-2222-4222-8222-222222222222',
      name: 'Imported Oncology Set',
      artifact: {
        title: 'Imported Oncology Set',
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
    });

    component.setPanel('import');
    component.text.set(JsonSourcePolicy.stringify(fieldToJson(importedField)));
    component.importNow();
    fixture.detectChanges();

    const dialogText = fixture.nativeElement.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(dialogText).toContain('whole-source evaluation');
    expect(dialogText).toContain('duplicate detected');
    expect(dialogText).toContain('2026-01-01');
    expect(dialogText).toContain('2026-06-01');
    expect(dialogText).toContain('http://purl.obolibrary.org/obo/DOID_999');

    // Remove action and deduplicate the duplicate explicit term, then export draft JSON
    component.wb.removeAction(0);
    component.wb.removeConstraint(2);
    fixture.detectChanges();
    expect(component.wb.workingCopy()?.actions).toHaveLength(0);

    // Export draft JSON
    component.setPanel('export');
    fixture.detectChanges();
    expect(component.wb.exportResult()?.ok, JSON.stringify(component.wb.exportResult())).toBe(true);
    const exportedText = component.exportJson();
    expect(exportedText).toBeTruthy();
    const parsed = JSON.parse(exportedText) as Record<string, unknown>;
    expect(parsed['@id']).toBeNull();
    expect(parsed['bibo:status']).toBe('bibo:draft');
    expect(parsed['pav:derivedFrom']).toBe(
      'https://repo.metadatacenter.org/template-fields/22222222-2222-4222-8222-222222222222',
    );

    // Blank draft name produces export error cleanly
    component.wb.updateWorkingCopyMetadata({ name: '   ' });
    component.wb.generateDraftExport();
    fixture.detectChanges();
    expect(component.panelErr()).toBeTruthy();
  });

  it('refuses invalid default, supports Clear default and apply + Undo, and handles Escape, stale target, mid-edit lock, repo open, and Hungarian', async () => {
    const allows = vi.spyOn(TestBed.inject(TerminologyService), 'allowsDefault').mockResolvedValue(false);
    const openSpy = vi.fn();
    const repoArtifact = JsonSourcePolicy.clone(
      fieldToJson(
        makeControlledField({
          id: 5,
          atId: 'https://repo.metadatacenter.org/template-fields/55555555-5555-4555-8555-555555555555',
          name: 'Repo Set',
          controlledTermConstraints: {
            constraints: [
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
            actions: [],
          },
        }),
      ),
    ) as CedJsonObject;

    const childSource: CedChildSource = {
      search: vi.fn().mockResolvedValue({
        results: [
          {
            id: 'https://repo.metadatacenter.org/template-fields/55555555-5555-4555-8555-555555555555',
            type: 'field',
            name: 'Repo Set',
            version: '1.0.0',
          },
        ],
      }),
      load: vi.fn().mockResolvedValue(repoArtifact),
      open: openSpy,
    };
    service.childSource.set(childSource);

    const field = makeControlledField({
      defaultValue: { kind: 'iri', iri: 'http://purl.obolibrary.org/obo/DOID_162', label: 'cancer' },
    });
    service.fields.set([field]);
    service.markSaved();

    const fixture = TestBed.createComponent(ValueSetWorkbenchComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    component.openWb();
    fixture.detectChanges();

    // Repository search + load + Open original
    component.setPanel('repository');
    await component.wb.searchRepository('Repo');
    fixture.detectChanges();
    expect(component.wb.repoResults()).toHaveLength(1);
    await component.wb.importRepositoryField(component.wb.repoResults()[0]);
    fixture.detectChanges();
    expect(component.wb.openSourceInHost()).toBe(true);
    expect(openSpy).toHaveBeenCalledWith({
      id: 'https://repo.metadatacenter.org/template-fields/55555555-5555-4555-8555-555555555555',
      type: 'field',
    });

    // Apply refused because default is invalidated -> explicit clear & apply succeeds
    expect(await component.wb.applySelected()).toBe('needs-clear');
    fixture.detectChanges();
    expect(component.wb.needsClearDefault()).toBe(true);
    expect(service.fields()[0].defaultValue).toEqual(field.defaultValue);

    component.clearAndApply();
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
    expect(component.wb.canUndoApply(service.fields()[0])).toBe(true);

    // Undo restores both default and prior constraints
    expect(component.wb.undoLastApply(service.fields()[0])).toBe(true);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    expect(service.fields()[0].defaultValue).toEqual(field.defaultValue);

    // Escape closes dialog cleanly
    allows.mockResolvedValue(true);
    component.openWb();
    fixture.detectChanges();
    component.onKey(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    fixture.detectChanges();
    expect(component.wb.isOpen()).toBe(false);

    // Stale target detection & refresh
    component.openWb();
    fixture.detectChanges();
    service.updateFieldSettings(field.id, { defaultValue: { kind: 'none' } });
    fixture.detectChanges();
    expect(component.wb.isTargetStale()).toBe(true);
    component.wb.refreshTargetBaseline();
    fixture.detectChanges();
    expect(component.wb.isTargetStale()).toBe(false);

    // Mid-edit lock closes dialog automatically
    service.validation.setReadOnly(true);
    fixture.detectChanges();
    expect(component.wb.isOpen()).toBe(false);
    service.validation.setReadOnly(false);

    // Hungarian localization switches text reactively
    language.setLanguage('hu');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('summary')?.textContent?.trim()).toBe('Értékkészlet');
  });
});
