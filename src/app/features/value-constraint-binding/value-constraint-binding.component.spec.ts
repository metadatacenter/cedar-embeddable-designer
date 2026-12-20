import { TestBed } from '@angular/core/testing';
import { TemplateService } from '../../core/services/template.service';
import { FieldLibraryService } from '../../core/services/field-library.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { DesignerConfigService } from '../../core/services/designer-config.service';
import { provideCedTranslations } from '../../i18n/i18n';
import { ValueConstraintBindingComponent } from './value-constraint-binding.component';
import { CedJsonObject } from '../../ced-public-api';
import type { Field } from '../../core/models/types';
import { boundRuleSummary, clearIdentityCache } from './value-constraint-identity';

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

  const vcId = 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111';

  const render = (service: TemplateService) => {
    const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    return fixture;
  };
  const settle = async (fixture: ReturnType<typeof render>) => {
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('shows the bound value constraint by name, version and status, and opens it', async () => {
    clearIdentityCache();
    const { service, field } = setup();
    service.bindValueConstraint(field.id, publishedTextVc());
    const opened: string[] = [];
    const loads: string[] = [];
    service.valueConstraintSource.set({
      search: async () => ({ results: [] }),
      load: async (id, options) => {
        loads.push(`${id}@${options.version}`);
        return { ...publishedTextVc(), 'schema:description': 'Starts with SP- and a number.' };
      },
      versions: async () => [],
      open: (id) => opened.push(id),
    });

    const fixture = render(service);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-icon[key="field-multi-list"]')).not.toBeNull();
    expect(el.querySelector('.vc-identity-name')?.textContent?.trim()).toBe('Specimen code');
    expect(el.querySelector('.vc-identity-name')?.getAttribute('title')).toBe(vcId);
    expect(el.querySelector('.vc-identity-version')?.textContent?.trim()).toBe('1.0.0');
    expect(el.querySelector('.vc-identity-status')?.textContent?.trim()).toBe('Published');
    expect(el.querySelector('.vc-identity-description')?.textContent).toBe('Starts with SP- and a number.');
    expect(el.textContent).not.toContain('Bound to');
    expect(el.textContent).not.toContain('↗');

    const open = el.querySelector('.vc-icon-btn') as HTMLButtonElement;
    expect(open.textContent?.trim()).toBe('');
    expect(open.getAttribute('aria-label')).toBe('Open the value constraint');
    expect(open.getAttribute('title')).toBe('Open the value constraint');
    expect(open.querySelector('app-icon[key="external"]')).not.toBeNull();
    open.click();
    expect(opened).toEqual([vcId]);

    const buttons = [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Change version…', 'Detach', '']);

    // A second card for the same version reads the cached identity.
    const again = render(service);
    await settle(again);
    expect((again.nativeElement as HTMLElement).querySelector('.vc-identity-name')?.textContent?.trim()).toBe(
      'Specimen code',
    );
    expect(loads).toEqual([`${vcId}@1.0.0`]);
  });

  it('shows the bound value constraint family badge above the constraint details', async () => {
    clearIdentityCache();
    const { service, field } = setup();
    service.bindValueConstraint(field.id, publishedTextVc());
    const fixture = render(service);
    await settle(fixture);
    const family = (fixture.nativeElement as HTMLElement).querySelector('.vc-family-current');
    expect(family?.querySelector('.vc-field-label')?.textContent?.trim()).toBe('Value constraint type');
    expect(family?.querySelector('.vc-badge')?.textContent?.trim()).toBe('Text');
  });

  it('names a value constraint it cannot read by whether the user may read it, never by its identifier', async () => {
    for (const [error, label] of [
      [Object.assign(new Error('Forbidden'), { status: 403 }), 'Private value constraint'],
      [new Error('offline'), 'Shared value constraint'],
    ] as const) {
      clearIdentityCache();
      TestBed.resetTestingModule();
      const { service, field } = setup();
      service.bindValueConstraint(field.id, publishedTextVc());
      service.valueConstraintSource.set({
        search: async () => ({ results: [] }),
        load: async () => {
          throw error;
        },
      });
      // A template read from storage carries only the identifier and version.
      const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
      fixture.componentRef.setInput('field', {
        ...service.fields()[0],
        valueConstraintBinding: { id: vcId, version: '1.0.0', fieldType: 'text' },
      });
      fixture.detectChanges();
      await settle(fixture);
      const el = fixture.nativeElement as HTMLElement;
      const name = el.querySelector('.vc-identity-name');
      expect(name?.textContent?.trim()).toBe(label);
      expect(name?.getAttribute('title')).toBe(vcId);
      expect(el.querySelector('.vc-identity-version')?.textContent?.trim()).toBe('1.0.0');
      expect(el.querySelector('.vc-identity-status')).toBeNull();
      expect(el.querySelector('.vc-identity-description')).toBeNull();
      expect(el.querySelector('.vc-icon-btn')).toBeNull();
    }
  });
});

describe('boundRuleSummary', () => {
  const t = (key: string) => key;
  const base: Field = {
    id: 1,
    type: 'number',
    name: 'Count',
    status: 'optional',
    options: [],
    allowMultiple: false,
    defaultValue: { kind: 'none' },
    valueConstraintBinding: { id: 'urn:vc', version: '1.0.0', fieldType: 'number' },
  };

  it('lists numeric rules in order and leaves out those the constraint does not set', () => {
    expect(
      boundRuleSummary(
        { ...base, numeric: { type: 'xsd:float', min: null, max: 10, decimalPlaces: 0, unit: null } },
        t,
      ),
    ).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'xsd:float' },
      { label: 'fieldSettings.numeric.max', value: '10' },
      { label: 'fieldSettings.numeric.decimalPlaces', value: '0' },
    ]);
  });

  it('renders temporal, duration and Boolean rules in words', () => {
    expect(
      boundRuleSummary(
        {
          ...base,
          type: 'time',
          temporal: { type: 'xsd:time', granularity: 'second', timezoneEnabled: true, inputTimeFormat: '12h' },
        },
        t,
      ),
    ).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'fieldTypes.time.label' },
      { label: 'fieldSettings.temporal.precision', value: 'fieldSettings.temporal.granularity.second' },
      { label: 'valueConstraintBinding.rules.timezone', value: 'valueConstraintBinding.rules.included' },
    ]);
    expect(
      boundRuleSummary(
        {
          ...base,
          type: 'duration',
          duration: { coarsestGranularity: 'day', finestGranularity: null, minValue: 'P1DT2H', maxValue: null },
        },
        t,
      ),
    ).toEqual([
      { label: 'fieldSettings.duration.coarsestGranularity', value: 'fieldSettings.temporal.granularity.day' },
      {
        label: 'fieldSettings.duration.minValue',
        value: '1 fieldSettings.duration.day, 2 fieldSettings.duration.hour',
      },
    ]);
    expect(boundRuleSummary({ ...base, type: 'boolean' }, t)).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'fieldTypes.boolean.label' },
    ]);
  });

  it("leaves a coded field's terms to the controlled-term panel", () => {
    expect(boundRuleSummary({ ...base, type: 'controlledTerms' }, t)).toEqual([]);
  });
});
