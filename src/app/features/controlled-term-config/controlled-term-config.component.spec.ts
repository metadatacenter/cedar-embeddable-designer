import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ControlledTermConfigComponent } from './controlled-term-config.component';
import { TerminologyService } from '../../core/services/terminology.service';
import { TemplateService } from '../../core/services/template.service';
import { ControlledTermSet, Field } from '../../core/models/types';
import { LocalizedError, english, message } from '../../i18n/messages';
import { provideCedTranslations } from '../../i18n/i18n';

describe('applying complete constraints', () => {
  const set: ControlledTermSet = {
    constraints: [
      { sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease' },
      { sourceType: 'ontology', ontologyId: 'NCIT', ontologyName: 'Cancer' },
    ],
    actions: [
      { action: 'delete', termUri: 'urn:excluded', sourceUri: 'urn:source', source: 'DOID', type: 'OntologyClass' },
    ],
  };
  let fixture: import('@angular/core/testing').ComponentFixture<ControlledTermConfigComponent>;
  let panel: ControlledTermConfigComponent;
  let service: TemplateService;
  let allows: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
    allows = vi.spyOn(TestBed.inject(TerminologyService), 'allowsDefault').mockResolvedValue(true);
    fixture = TestBed.createComponent(ControlledTermConfigComponent);
    panel = fixture.componentInstance;
    service.templateName.set('Study');
    panel.field = {
      id: 1,
      name: 'Terms',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'iri', iri: 'urn:term', label: 'Term' },
    } as Field;
    service.fields.set([panel.field]);
    panel.openPicker();
  });
  it('validates the whole set and keeps a permitted default', async () => {
    await panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    expect(allows.mock.calls[0][0]._valueConstraints.ontologies).toHaveLength(2);
    expect(allows.mock.calls[0][0]._valueConstraints.actions).toEqual(set.actions);
    expect(service.fields()[0].defaultValue).toEqual(panel.field.defaultValue);
    expect(service.fields()[0].controlledTermConstraints).toEqual(set);
  });
  it('says that a source is missing in the panel, and only what an attempt was refused for in the dialog', async () => {
    const missing = english('validation.unfinished.terms');
    expect(panel.error()).toBe(missing);
    expect(panel.dialogError()).toBeNull();
    allows.mockResolvedValue(false);
    await panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    expect(panel.dialogError()).toBe(english('controlledTerms.defaultNotPermitted'));
  });
  it('requires explicit clearing of an excluded default before applying', async () => {
    allows.mockResolvedValue(false);
    await panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    expect(panel.invalidDefault()).toBe(true);
    expect(service.fields()[0].controlledTermConstraints).toBeUndefined();
    panel.clearDefaultAndApply();
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
    expect(service.fields()[0].controlledTermConstraints).toEqual(set);
  });
  it('keeps the existing field on a validation outage or cancellation', async () => {
    // What the service raises when the terminology server does not answer.
    allows.mockRejectedValue(new LocalizedError(message('terminology.unreachable')));
    await panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    expect(panel.error()).toBe(english('terminology.unreachable'));
    panel.closePicker();
    panel.clearDefaultAndApply();
    expect(service.fields()[0]).toEqual(panel.field);
  });
  it('ignores a membership response after the author cancels', async () => {
    let resolve!: (allowed: boolean) => void;
    allows.mockReturnValue(
      new Promise<boolean>((done) => {
        resolve = done;
      }),
    );
    const pending = panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    panel.closePicker();
    resolve(true);
    await pending;
    expect(service.fields()[0]).toEqual(panel.field);
  });
  it('does not apply an earlier invalid draft after the author edits it again', async () => {
    allows.mockResolvedValue(false);
    await panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
    panel.draftChanged();
    panel.clearDefaultAndApply();
    expect(service.fields()[0]).toEqual(panel.field);
  });
  for (const outcome of ['accept', 'reject', 'offline'])
    for (const transition of ['rename', 'edit', 'delete', 'reset', 'cancel', 'destroy']) {
      it(`ignores late constraint ${outcome} after ${transition}`, async () => {
        let resolve!: (value: boolean) => void;
        let reject!: (error: Error) => void;
        allows.mockReturnValue(
          new Promise<boolean>((done, fail) => {
            resolve = done;
            reject = fail;
          }),
        );
        const pending = panel.applyPicked(new CustomEvent('constraintsSelected', { detail: set }));
        expect(service.validationReport().canSave).toBe(false);
        if (transition === 'rename') service.updateFieldDisplayName(1, 'Renamed');
        if (transition === 'edit') service.updateFieldSettings(1, { schemaIdentifier: 'Changed' });
        if (transition === 'delete') service.deleteField(1);
        if (transition === 'reset') service.resetTemplate();
        if (transition === 'cancel') panel.closePicker();
        if (transition === 'destroy') fixture.destroy();
        expect(service.validation.isChecking(1, 'controlledTerms')).toBe(false);
        const before = structuredClone(service.document());
        const report = service.validationReport();
        if (outcome === 'offline') reject(new Error('Old outage'));
        else resolve(outcome === 'accept');
        await pending;
        panel.clearDefaultAndApply();
        expect(service.document()).toEqual(before);
        expect(service.validationReport()).toEqual(report);
      });
    }
});

describe('the box that says no constraint is chosen', () => {
  const render = (status?: 'published') => {
    TestBed.configureTestingModule({ providers: [...provideCedTranslations()] });
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    vi.spyOn(TestBed.inject(TemplateService), 'definitionLocked').mockReturnValue(status === 'published');
    fixture.componentRef.setInput('field', {
      id: 1,
      name: 'Test',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'none' },
    } as Field);
    fixture.componentInstance.pickerAvailable.set(true);
    TestBed.inject(TerminologyService).baseUrl.set('https://terms.example/');
    fixture.detectChanges();
    return { fixture, box: fixture.nativeElement.querySelector('.empty-constraint') as HTMLElement };
  };

  it('opens the picker, and is not a second stop for Tab', () => {
    const { fixture, box } = render();
    expect(box.tagName).toBe('BUTTON');
    expect(box.tabIndex).toBe(-1);
    box.click();
    expect(fixture.componentInstance.pickerOpen()).toBe(true);
  });

  it('is plain text where the constraints cannot be edited', () => {
    expect(render('published').box.tagName).toBe('SPAN');
  });
});

describe('displaying composed controlled-term constraints', () => {
  it('identifies a current-only source inside a composed rule', () => {
    TestBed.configureTestingModule({ providers: [...provideCedTranslations()] });
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    fixture.componentRef.setInput('field', {
      id: 1,
      name: 'Test',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'none' },
      controlledTermConstraints: {
        constraints: [],
        actions: [],
        composed: {
          values: [
            { type: 'ontology', sourceAcronym: 'GAZ', sourceSystem: 'bioportal-current', sourceName: 'Gazetteer' },
          ],
        },
      },
    } as Field);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('Unversioned');
    expect(text).toContain('Geographic containment is excluded');
  });

  it('lists included rules, excluded rules and inactive-term inclusion without needing the picker', () => {
    TestBed.configureTestingModule({ providers: [...provideCedTranslations()] });
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    fixture.componentRef.setInput('field', {
      id: 1,
      name: 'Vascular anomaly',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'none' },
      valueConstraintBinding: {
        id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
        version: '1.0.0',
        fieldType: 'controlledTerms',
      },
      controlledTermConstraints: {
        constraints: [],
        actions: [],
        includeInactive: true,
        composed: {
          values: [
            {
              type: 'branch',
              sourceAcronym: 'ISSVA',
              termBaseLabel: 'Capillary malformation',
              termBaseIri: 'http://purl.example.org/ISSVA_036',
              termMaxDepth: 1,
              operator: 'descendant-of',
            },
            {
              type: 'intersection',
              of: [
                { type: 'ontology', sourceAcronym: 'ISSVA', sourceName: 'ISSVA' },
                {
                  type: 'reference',
                  id: 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222',
                  version: '1.0.0',
                },
              ],
            },
          ],
          exclude: [
            {
              type: 'class',
              sourceAcronym: 'ISSVA',
              termLabel: 'Nevus simplex',
              termIri: 'http://purl.example.org/ISSVA_103',
            },
            {
              type: 'class',
              termType: 'value',
              sourceAcronym: 'caDSR',
              termLabel: 'ALIVE',
              termIri: 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive',
            },
            {
              type: 'class',
              termType: 'value',
              sourceAcronym: 'LOCAL',
              termLabel: 'Other',
              termIri: 'https://example.org/values/other',
            },
          ],
        },
      },
    } as Field);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.empty-constraint')).toBeNull();
    const text = el.querySelector('.composed-rules')?.textContent ?? '';
    expect(text).toContain('Included');
    expect(text).toContain('Branch: Capillary malformation (ISSVA, descendant of, depth 1)');
    expect(text).toContain('Ontology: ISSVA ∩ Value constraint (v1.0.0)');
    expect(text).toContain('Excluded');
    expect(text).toContain('Term: Nevus simplex (ISSVA)');
    expect(text).toContain('Term: ALIVE (caDSR)');
    expect(text).toContain('Term: Other');
    expect(text).not.toContain('LOCAL');
    expect(text).toContain('Includes inactive terms');
  });
});
