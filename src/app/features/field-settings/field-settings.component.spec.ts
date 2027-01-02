import { CedLanguageService } from '../../i18n/ced-language.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FieldSettingsComponent } from './field-settings.component';
import { TemplateService } from '../../core/services/template.service';
import { readContainer } from '../../core/model/cedar-template';

// These cases exercise controls inside the panel, as an author sees them after opening it.
function openSettings(fixture: ComponentFixture<FieldSettingsComponent>): void {
  fixture.detectChanges();
  if (!fixture.componentInstance.expanded) fixture.componentInstance.toggleExpanded();
  fixture.detectChanges();
}

it('restores incomplete numeric settings without showing the accepted bound or clearing it on another edit', () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.addField('number', 0);
  const id = service.fields()[0].id;
  service.updateFieldName(id, 'Number');
  service.updateFieldSettings(id, {
    numeric: { type: 'xsd:decimal', min: 0, max: 100, decimalPlaces: null, unit: null },
  });
  const create = () => {
    const fixture = TestBed.createComponent(FieldSettingsComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    return fixture;
  };
  const first = create();
  const input = first.nativeElement.querySelector('[name=numericMax]') as HTMLInputElement;
  Object.defineProperty(input, 'validity', { value: { badInput: true } });
  first.componentInstance.numeric.max = null;
  first.componentInstance.saveNumeric(input.form!, 'numericMax');
  first.destroy();
  const restored = create();
  const panel = restored.componentInstance;
  expect(panel.numeric.max).toBeNull();
  expect(service.fields()[0].numeric?.max).toBe(100);
  expect(service.validationReport().canSave).toBe(false);
  panel.numeric.unit = 'mg';
  panel.saveNumeric(undefined, 'unit');
  expect(service.validationReport().canSave).toBe(false);
  expect(service.fields()[0].numeric?.unit).toBeNull();
  panel.numeric.max = 200;
  panel.saveNumeric(undefined, 'numericMax');
  expect(service.fields()[0].numeric).toMatchObject({ max: 200, unit: 'mg' });
  expect(service.validationReport().canSave).toBe(true);
});

it('marks a tab that holds an error with the warning icon as well as its colour', () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.addField('number', 0);
  const id = service.fields()[0].id;
  service.updateFieldName(id, 'Number');
  service.updateFieldSettings(id, {
    numeric: { type: 'xsd:decimal', min: 0, max: 100, decimalPlaces: null, unit: null },
  });
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  openSettings(fixture);
  const tabs = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(tabs().filter((tab) => tab.querySelector('app-icon'))).toEqual([]);
  const input = fixture.nativeElement.querySelector('[name=numericMax]') as HTMLInputElement;
  Object.defineProperty(input, 'validity', { value: { badInput: true } });
  fixture.componentInstance.numeric.max = null;
  fixture.componentInstance.saveNumeric(input.form!, 'numericMax');
  openSettings(fixture);
  expect(tabs().some((tab) => tab.classList.contains('has-errors'))).toBe(true);
  for (const tab of tabs()) {
    expect(tab.querySelector('app-icon[key="warning"]') !== null).toBe(tab.classList.contains('has-errors'));
  }
});

it('edits identifier and key while preserving a hidden preferred label', async () => {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.updateFieldSettings(service.fields()[0].id, { preferredLabel: 'Study subject' });
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  openSettings(fixture);
  await fixture.whenStable();
  const edit = async (name: string, value: string) => {
    const input = fixture.nativeElement.querySelector(`[name="${name}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    openSettings(fixture);
    await fixture.whenStable();
  };
  await edit('schemaIdentifier', 'local field 42');
  await edit('deploymentName', 'subject');
  expect(fixture.nativeElement.querySelector('input[name="preferredLabel"]')).toBeNull();
  const field = service.fields()[0];
  expect(field.schemaIdentifier).toBe('local field 42');
  expect(field.preferredLabel).toBe('Study subject');
  expect(field.displayLabel).toBeUndefined();
  const restored = readContainer(service.templateJson()).children[0];
  expect(restored.kind).toBe('field');
  if (restored.kind === 'field') {
    expect(restored.definition.schemaIdentifier).toBe('local field 42');
    expect(restored.definition.preferredLabel).toBe('Study subject');
  }
  await edit('schemaIdentifier', '');
  expect(service.fields()[0].deploymentName).toBe('subject');
  expect(service.fields()[0].schemaIdentifier).toBeUndefined();
  expect(service.fields()[0].preferredLabel).toBe('Study subject');
});

describe('the Configuration tab', () => {
  const panel = (fixture: { nativeElement: HTMLElement }) =>
    fixture.nativeElement.querySelector<HTMLElement>('[role="tabpanel"][id$="-Configuration"]');
  const control = (fixture: { nativeElement: HTMLElement }, name: string) =>
    panel(fixture)?.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`) ?? null;
  const create = (type: string) => {
    localStorage.clear();
    const service = TestBed.inject(TemplateService);
    service.templateName.set('Study');
    service.addField(type, 0);
    const fixture = TestBed.createComponent(FieldSettingsComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    return { service, fixture };
  };
  const refresh = async (service: TemplateService, fixture: ReturnType<typeof create>['fixture']): Promise<void> => {
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    await fixture.whenStable();
    openSettings(fixture);
  };

  it('shows the stored key once the author leaves a key typed with padding the key does not keep', async () => {
    const { service, fixture } = create('text');
    service.updateFieldSettings(service.fields()[0].id, { deploymentName: 'title' });
    await refresh(service, fixture);
    const key = control(fixture, 'deploymentName') as HTMLInputElement;
    const type = async (value: string) => {
      key.value = value;
      key.dispatchEvent(new Event('input'));
      await refresh(service, fixture);
    };

    // A space typed inside a key is not removed while the author is still typing it.
    await type('ti');
    await type('ti ');
    expect(key.value).toBe('ti ');
    await type('ti tle');
    expect(key.value).toBe('ti tle');
    expect(service.fields()[0].deploymentName).toBe('ti tle');

    await type('title');
    await type('title ');
    expect(service.fields()[0].deploymentName).toBe('title');
    key.dispatchEvent(new Event('blur'));
    await refresh(service, fixture);
    expect(key.value).toBe('title');
  });

  it('comes first and holds the requirement, key, description, multiplicity and bounds', async () => {
    const { service, fixture } = create('text');
    await fixture.whenStable();
    openSettings(fixture);
    expect(fixture.componentInstance.tabs[0]).toBe('Configuration');
    expect(fixture.componentInstance.selectedTab).toBe('Configuration');
    const names = [
      'shownName',
      'shownDescription',
      'requirement',
      'hidden',
      'deploymentName',
      'allowMultiple',
      'min',
      'max',
    ];
    // The key precedes the complete occurrence group, including when the form stacks.
    expect(
      [...panel(fixture)!.querySelectorAll<HTMLInputElement>('[name]')]
        .map((node) => node.name)
        .filter((name) => names.includes(name)),
    ).toEqual(names);
    expect(fixture.componentInstance.tabs).not.toContain('Occurrences');
    expect(control(fixture, 'min')!.disabled).toBe(true);
    expect(control(fixture, 'max')!.disabled).toBe(true);
    service.toggleAllowMultiple(service.fields()[0].id);
    await refresh(service, fixture);
    expect(control(fixture, 'min')!.disabled).toBe(false);
    expect(control(fixture, 'max')!.disabled).toBe(false);
    const display = fixture.nativeElement.querySelector('[role="tabpanel"][id$="-Display"]') as HTMLElement;
    expect(display.querySelector('[name="hidden"], [name="continue"], [name="shownName"]')).toBeNull();
    expect(display.querySelector('[name="name"]')).not.toBeNull();
    const metadata = fixture.nativeElement.querySelector('[role="tabpanel"][id$="-Field-metadata"]') as HTMLElement;
    expect(metadata.querySelector('[name="deploymentName"], app-property-picker')).toBeNull();
  });

  it('offers a static field only its display name and description, key and Hidden', () => {
    const { fixture } = create('richText');
    expect(control(fixture, 'shownName')).not.toBeNull();
    expect(control(fixture, 'deploymentName')).not.toBeNull();
    expect(control(fixture, 'shownDescription')).not.toBeNull();
    expect(control(fixture, 'hidden')).not.toBeNull();
    for (const name of ['requirement', 'allowMultiple', 'min', 'max', 'continue'])
      expect(control(fixture, name), name).toBeNull();
  });

  it('enables the bounds of a type that is always multiple, without an Allow multiple control', () => {
    const { fixture } = create('multipleChoiceList');
    expect(control(fixture, 'allowMultiple')).toBeNull();
    expect(control(fixture, 'min')!.disabled).toBe(false);
  });

  it('holds an attribute-value minimum at 0 unless a stated one must be cleared', async () => {
    const { service, fixture } = create('attributeValue');
    await refresh(service, fixture);
    expect(control(fixture, 'min')!.disabled).toBe(true);
    expect(control(fixture, 'max')!.disabled).toBe(false);
    // A panel opened on a field already stating a higher minimum leaves it open to be cleared.
    service.updateFieldSettings(service.fields()[0].id, { minItems: 2 });
    const stated = TestBed.createComponent(FieldSettingsComponent);
    stated.componentRef.setInput('field', service.fields()[0]);
    await refresh(service, stated);
    expect(control(stated, 'min')!.disabled).toBe(false);
    stated.componentInstance.min = 0;
    stated.componentInstance.saveBounds();
    await refresh(service, stated);
    expect(control(stated, 'min')!.disabled).toBe(true);
  });

  it('hides the requirement and Allow multiple where the profile does, and the bounds of a single field', async () => {
    const { service, fixture } = create('text');
    service.updatePreference('showRequired', false);
    service.updatePreference('showAllowMultiple', false);
    await refresh(service, fixture);
    for (const name of ['requirement', 'allowMultiple', 'min', 'max']) expect(control(fixture, name), name).toBeNull();
    service.toggleAllowMultiple(service.fields()[0].id);
    await refresh(service, fixture);
    expect(control(fixture, 'min')!.disabled).toBe(false);
  });

  it('is absent from a field edited as a document of its own', () => {
    const service = TestBed.inject(TemplateService);
    service.fieldDocumentMode.set(true);
    const fixture = TestBed.createComponent(FieldSettingsComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    expect(fixture.componentInstance.tabs).not.toContain('Configuration');
    expect(fixture.componentInstance.selectedTab).toBe('Display');
    expect(panel(fixture)).toBeNull();
  });
});

describe('a field description edited from Configuration and from Presentation', () => {
  let service: TemplateService;
  let fixture: ComponentFixture<FieldSettingsComponent>;
  // The field under test is the first: a new field is added in front of the starter fields.
  const render = async () => {
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    await fixture.whenStable();
  };
  const input = (tab: string, name: string) =>
    fixture.nativeElement.querySelector(`[role="tabpanel"][id$="-${tab}"] [name="${name}"]`) as HTMLInputElement;
  const type = async (control: HTMLInputElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new Event('input'));
    await render();
  };
  const leave = async (control: HTMLInputElement) => {
    control.dispatchEvent(new Event('blur'));
    await render();
  };
  beforeEach(() => {
    localStorage.clear();
    service = TestBed.inject(TemplateService);
    service.templateName.set('Study');
    fixture = TestBed.createComponent(FieldSettingsComponent);
  });

  it("is a new field's own description too until it is left", async () => {
    service.addField('text', 0);
    await render();
    await type(input('Configuration', 'shownDescription'), 'First help');
    expect(input('Display', 'helpText').value).toBe('First help');
    await leave(input('Configuration', 'shownDescription'));
    await type(input('Configuration', 'shownDescription'), 'Shown help');
    expect(service.fields()[0].helpText).toBe('First help');
    expect(input('Display', 'helpText').value).toBe('First help');
  });

  it("is apart from a named field's own description", async () => {
    await render();
    // The parent shows the field as itself, so its own description is the one shown.
    await type(input('Display', 'helpText'), 'Own help');
    expect(input('Configuration', 'shownDescription').value).toBe('Own help');
    await type(input('Configuration', 'shownDescription'), 'Shown help');
    expect(service.fields()[0].helpText).toBe('Own help');
    expect(input('Display', 'helpText').value).toBe('Own help');
    await type(input('Display', 'name'), 'Study title');
    expect(input('Configuration', 'shownName').value).toBe('Study title');
  });
});

it('creates settings on first opening and retains an unfinished input across collapse', async () => {
  const service = TestBed.inject(TemplateService);
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('form')).toBeNull();
  const button = fixture.nativeElement.querySelector('.settings-toggle') as HTMLButtonElement;
  expect(fixture.nativeElement.querySelector('#' + button.getAttribute('aria-controls'))).not.toBeNull();
  button.click();
  fixture.detectChanges();
  await fixture.whenStable();
  const input = fixture.nativeElement.querySelector('[name="shownDescription"]') as HTMLInputElement;
  input.value = 'An unfinished description';
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  await fixture.whenStable();
  button.click();
  fixture.detectChanges();
  expect(button.getAttribute('aria-expanded')).toBe('false');
  button.click();
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[name="shownDescription"]')).toBe(input);
  expect(input.value).toBe('An unfinished description');
});

it('opens an unmounted panel when revealing an invalid numeric constraint', async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.addField('number', 0);
  const id = service.fields()[0].id;
  service.updateFieldName(id, 'Number');
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('form')).toBeNull();
  service.updateFieldSettings(id, {
    numeric: { type: 'xsd:decimal', min: 10, max: 1, decimalPlaces: null, unit: null },
  });
  const issue = service.validationReport().issues.find((issue) => issue.nodeId === id && issue.setting !== 'name');
  expect(issue).toBeDefined();
  service.revealIssue(issue!);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  expect(fixture.componentInstance.expanded).toBe(true);
  expect(fixture.componentInstance.selectedTab).toBe(issue!.tab);
  expect(fixture.nativeElement.querySelector('[name="numericMin"]')).not.toBeNull();
});

it('labels all three Boolean choices, keeps No through translation and removes a cleared default', async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.addField('boolean', 0);
  service.updateFieldName(service.fields()[0].id, 'Frozen');
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  openSettings(fixture);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const select = root.querySelector<HTMLSelectElement>('select[data-setting=defaultValue]')!;
  const label = root.querySelector('#' + select.getAttribute('aria-labelledby'))!;
  expect(label.textContent?.trim()).toBe('Default value');
  const choices = () => Array.from(select.options, (option) => option.text);
  expect(choices()).toEqual(['No default', 'True', 'False']);
  expect(select.selectedIndex).toBe(0);
  const choose = async (index: number) => {
    select.selectedIndex = index;
    select.dispatchEvent(new Event('change'));
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.validationReport().canSave).toBe(true);
    return service.fields()[0].defaultValue;
  };
  expect(await choose(1)).toEqual({ kind: 'boolean', value: true });
  expect(await choose(2)).toEqual({ kind: 'boolean', value: false });
  TestBed.inject(CedLanguageService).setLanguage('hu');
  fixture.detectChanges();
  expect(choices()).toEqual(['Nincs alapértelmezés', 'Igaz', 'Hamis']);
  expect(select.selectedIndex).toBe(2);
  expect(await choose(0)).toEqual({ kind: 'none' });
});

describe('an unbound field and published value constraints', () => {
  const constraintsPanel = (type: string) => {
    const service = TestBed.inject(TemplateService);
    service.addField(type, 0);
    const fixture = TestBed.createComponent(FieldSettingsComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    fixture.componentInstance.selectTab('Constraints');
    fixture.detectChanges();
    const panel = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="tabpanel"][id$="-Constraints"]',
    )!;
    return { service, panel, fixture };
  };
  const trigger = (panel: HTMLElement) =>
    [...panel.querySelectorAll('app-value-constraint-binding button')].find(
      (button) => button.textContent?.trim() === 'Use published value constraint…',
    );

  it('offers a published value constraint below the default only when the host can search', () => {
    const { service, panel, fixture } = constraintsPanel('text');
    expect(panel.querySelector('app-value-constraint-binding')).toBeNull();
    service.valueConstraintSource.set({ search: async () => ({ results: [] }), load: async () => ({}) });
    fixture.detectChanges();
    expect(trigger(panel)).toBeDefined();
    const defaultValue = panel.querySelector('app-field-default-value')!;
    expect(defaultValue.compareDocumentPosition(trigger(panel)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers none on a field type that cannot bind', () => {
    const { service, panel, fixture } = constraintsPanel('email');
    service.valueConstraintSource.set({ search: async () => ({ results: [] }), load: async () => ({}) });
    fixture.detectChanges();
    expect(panel.querySelector('app-value-constraint-binding')).toBeNull();
  });
});

describe('a field bound to a value constraint', () => {
  const published = (datatype: string, rules: Record<string, unknown>) => ({
    '@id': 'https://repo.metadatacenter.org/value-constraints/33333333-3333-4333-8333-333333333333',
    '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
    'schema:schemaVersion': '1.7.0',
    'schema:name': 'Count',
    'schema:description': '',
    'pav:version': '1.0.0',
    'bibo:status': 'bibo:published',
    _valueConstraints: { datatype, ...rules },
  });
  const bound = (type: string, datatype: string, rules: Record<string, unknown> = {}) => {
    const service = TestBed.inject(TemplateService);
    service.templateName.set('Study');
    service.addField(type, 0);
    const id = service.fields()[0].id;
    service.updateFieldName(id, 'Bound');
    expect(service.bindValueConstraint(id, published(datatype, rules)).ok).toBe(true);
    const fixture = TestBed.createComponent(FieldSettingsComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    openSettings(fixture);
    fixture.componentInstance.selectTab('Constraints');
    fixture.detectChanges();
    const panel = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="tabpanel"][id$="-Constraints"]',
    )!;
    return { panel, fixture };
  };

  it('shows read-only text constraint inputs alongside the local default value', async () => {
    const { panel, fixture } = bound('text', 'xsd:string', { minLength: 2 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(panel.querySelector('app-value-constraint-binding .vc-badge')?.textContent?.trim()).toBe('Text');
    const minLength = panel.querySelector<HTMLInputElement>('[name=minLength]');
    expect(minLength).not.toBeNull();
    const identity = panel.querySelector('.vc-identity')!;
    expect(identity.compareDocumentPosition(minLength!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(minLength!.value).toBe('2');
    expect(minLength!.matches(':disabled')).toBe(true);
    expect(panel.querySelector<HTMLInputElement>('[name=regex]')?.matches(':disabled')).toBe(true);
    expect(panel.querySelector('app-field-default-value')).not.toBeNull();
  });

  it('shows read-only numeric constraint inputs and keeps the default value editable', async () => {
    const { panel, fixture } = bound('number', 'xsd:decimal', { minValue: 0 });
    await fixture.whenStable();
    fixture.detectChanges();
    for (const name of ['numericType', 'numericMin', 'numericMax', 'decimalPlaces', 'unit']) {
      const control = panel.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${name}]`);
      expect(control).not.toBeNull();
      expect(control!.disabled).toBe(true);
    }
    const input = panel.querySelector<HTMLInputElement>('app-field-default-value input');
    expect(input).not.toBeNull();
    expect(input!.disabled).toBe(false);
  });

  it("keeps a time's own time format editable while temporal rule controls stay read-only", () => {
    const { panel } = bound('time', 'xsd:time');
    const timeFormat = panel.querySelector<HTMLSelectElement>('[name=timeFormat]');
    expect(timeFormat).not.toBeNull();
    expect(timeFormat!.disabled).toBe(false);
    expect(panel.querySelector<HTMLSelectElement>('[name=temporalType]')?.disabled).toBe(true);
    expect(panel.querySelector<HTMLSelectElement>('[name=granularity]')?.disabled).toBe(true);
    expect(panel.querySelector<HTMLInputElement>('[name=timezone]')?.disabled).toBe(true);
  });

  it('keeps the duration default editable while duration rule controls stay read-only', () => {
    const { panel } = bound('duration', 'xsd:duration');
    expect(panel.querySelector('[data-setting=duration]')).not.toBeNull();
    expect(panel.querySelector<HTMLSelectElement>('[name=coarsestGranularity]')?.disabled).toBe(true);
    expect(panel.querySelector('[data-setting=defaultValue] app-duration-input')).not.toBeNull();
  });
});
