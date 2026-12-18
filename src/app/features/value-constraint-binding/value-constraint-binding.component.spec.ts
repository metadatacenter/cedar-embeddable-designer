import { TestBed } from '@angular/core/testing';
import { TemplateService } from '../../core/services/template.service';
import { FieldLibraryService } from '../../core/services/field-library.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { DesignerConfigService } from '../../core/services/designer-config.service';
import { provideCedTranslations } from '../../i18n/i18n';
import { ValueConstraintBindingComponent } from './value-constraint-binding.component';
import { CedJsonObject } from '../../ced-public-api';

describe('ValueConstraintBindingComponent & TemplateService binding', () => {
  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        ...provideCedTranslations(),
        FieldLibraryService,
        TemplateService,
        TerminologyService,
        PreferencesService,
        DesignerConfigService,
      ],
    });
    const service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
    service.addField('text', 0);
    const field = service.fields()[0];
    return { service, field };
  };

  const publishedTextVc = (overrides?: {
    version?: string;
    status?: 'bibo:draft' | 'bibo:published';
    minLength?: number;
  }): CedJsonObject => ({
    '@id': 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
    '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
    'schema:schemaVersion': '1.7.0',
    'schema:name': 'Specimen code',
    'schema:description': '',
    'pav:version': overrides?.version ?? '1.0.0',
    'bibo:status': overrides?.status ?? 'bibo:published',
    _valueConstraints: {
      datatype: 'xsd:string',
      minLength: overrides?.minLength ?? 4,
      maxLength: 10,
      regex: '^SP-[0-9]+$',
    },
  });

  it('binds a published value constraint, enforces default compatibility, rebinds, and detaches cleanly', () => {
    const { service, field } = setup();
    service.updateDefaultValue(field.id, { kind: 'literal', value: 'bad' });

    const vc1 = publishedTextVc();
    const blocked = service.bindValueConstraint(field.id, vc1);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe('incompatible-default');

    const bound = service.bindValueConstraint(field.id, vc1, { clearDefault: true });
    expect(bound.ok).toBe(true);
    const afterBind = service.fields()[0];
    expect(afterBind.valueConstraintBinding).toMatchObject({
      id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
      version: '1.0.0',
      name: 'Specimen code',
    });
    expect(afterBind.textConstraints?.minLength).toBe(4);
    expect(afterBind.defaultValue).toEqual({ kind: 'none' });
    expect(service.hasDetachedBindings()).toBe(false);

    // Rebind to v2.0.0
    const vc2 = publishedTextVc({ version: '2.0.0', minLength: 5 });
    expect(service.bindValueConstraint(field.id, vc2).ok).toBe(true);
    expect(service.fields()[0].valueConstraintBinding?.version).toBe('2.0.0');
    expect(service.fields()[0].textConstraints?.minLength).toBe(5);

    // Detach unlocks rules and marks hasDetachedBindings
    expect(service.detachValueConstraint(field.id)).toBe(true);
    expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    expect(service.fields()[0].textConstraints?.minLength).toBe(5);
    expect(service.hasDetachedBindings()).toBe(true);
  });

  it('rejects draft or incompatible datatype value constraints', () => {
    const { service, field } = setup();
    const draftVc = publishedTextVc({ status: 'bibo:draft' });
    const draftResult = service.bindValueConstraint(field.id, draftVc);
    expect(draftResult.ok).toBe(false);

    const numericVc: CedJsonObject = {
      '@id': 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Age',
      'schema:description': '',
      'pav:version': '1.0.0',
      'bibo:status': 'bibo:published',
      _valueConstraints: {
        datatype: 'xsd:decimal',
      },
    };
    const typeResult = service.bindValueConstraint(field.id, numericVc);
    expect(typeResult.ok).toBe(false);
    if (!typeResult.ok) expect(typeResult.reason).toBe('incompatible-type');
  });

  it('renders the provenance strip and View/Detach controls for a bound field', () => {
    const { service, field } = setup();
    const opened: string[] = [];
    service.valueConstraintSource.set({
      search: async () => ({ results: [] }),
      load: async () => publishedTextVc(),
      versions: async () => [],
      open: (id) => opened.push(id),
    });
    service.bindValueConstraint(field.id, publishedTextVc());

    const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Specimen code');
    expect(el.textContent).toContain('Version 1.0.0');
    (el.querySelector('.vc-link-btn') as HTMLButtonElement).click();
    expect(opened).toEqual(['https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111']);
  });
});
