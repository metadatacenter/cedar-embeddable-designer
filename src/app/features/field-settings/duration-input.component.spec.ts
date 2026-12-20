import { TestBed } from '@angular/core/testing';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { FieldSettingsComponent } from './field-settings.component';
import { TemplateService } from '../../core/services/template.service';
import { Field } from '../../core/models/types';
import { fieldToJson, readField } from '../../core/model/cedar-template';
import { IconComponent } from '../../shared/components/icon/icon.component';

function setup(first: string | null, last: string | null, initial: Partial<Field> = {}) {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.addField('duration', 0);
  const field: Field = {
    ...service.fields()[0],
    name: 'Procedure',
    duration: { minValue: null, maxValue: null, coarsestGranularity: first, finestGranularity: last },
    ...initial,
  };
  service.fields.set([field]);
  const fixture = TestBed.createComponent(FieldSettingsComponent);
  function refresh() {
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
  }
  refresh();
  fixture.componentInstance.toggleExpanded();
  fixture.componentInstance.activeTab = 'Constraints';
  refresh();
  const root = fixture.nativeElement as HTMLElement;
  function group(setting = 'defaultValue') {
    return root.querySelector<HTMLElement>('[data-setting="' + setting + '"]')!;
  }
  function edit(unit: string, value: string, setting = 'defaultValue') {
    const input = group(setting).querySelector<HTMLInputElement>('[data-unit="' + unit + '"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    refresh();
  }
  return { service, root, group, edit, refresh, field };
}
it.each([
  ['day', 'minute', ['day', 'hour', 'minute'], ['1', '2', '30'], 'P1DT2H30M'],
  ['hour', 'minute', ['hour', 'minute'], ['1', '30'], 'PT1H30M'],
  ['minute', 'minute', ['minute'], ['90'], 'PT90M'],
] as const)('authors and clears the %s to %s layout', (first, last, units, values, literal) => {
  const { group, edit, service } = setup(first, last);
  const controls = [...group().querySelectorAll<HTMLInputElement>('input')];
  expect(controls.map((c) => c.dataset['unit'] ?? 'negative')).toEqual([...units, 'negative']);
  expect(controls.every((c) => c.labels?.length && c.tabIndex === 0)).toBe(true);
  units.forEach((unit, i) => edit(unit, values[i]));
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: literal });
  expect(readField(JSON.stringify(fieldToJson(service.fields()[0]))).defaultValue).toEqual({
    kind: 'duration',
    value: literal,
  });
  units.forEach((unit) => edit(unit, ''));
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
  edit(first, '0');
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: 'PT0S' });
});
it('rejects fractions without rounding, preserves long decimal seconds and applies one sign', () => {
  const { group, edit, service } = setup(null, null);
  for (const unit of ['year', 'month', 'day', 'hour', 'minute']) {
    edit(unit, '1.5');
    expect(group().querySelector('[role=alert]')).toBeTruthy();
    expect(service.validationReport().canSave).toBe(false);
    edit(unit, '');
  }
  const negative = group().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  negative.checked = true;
  negative.dispatchEvent(new Event('change'));
  edit('second', '01,500');
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: '-PT1.5S' });
  edit('second', '0.250000000000000001');
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: '-PT0.250000000000000001S' });
  expect(service.validationReport().canSave).toBe(true);
});
it('preserves a bound equivalent spelling, leaves shared rules to the value constraint and allows a local default', () => {
  const { field, group, root, service, edit } = setup('minute', 'minute', {
    defaultValue: { kind: 'duration', value: 'PT1H30M' },
    valueConstraintBinding: {
      fieldType: 'duration',
      id: 'https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000042',
      version: '1.2.2',
    },
  });
  expect(group().querySelector('input')?.value).toBe('90');
  // Shared rules remain visible as read-only inputs while the local default stays editable.
  expect(root.querySelector<HTMLSelectElement>('[name=finestGranularity]')?.disabled).toBe(true);
  expect(root.querySelector('[data-setting=minValue] input')?.matches(':disabled')).toBe(true);
  expect(service.updateFieldSettings(field.id, { duration: undefined })).toBeTruthy();
  expect(service.fields()[0].defaultValue).toEqual(field.defaultValue);
  edit('minute', '91');
  expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: 'PT91M' });
});
it('shows the granularity range the field holds, though the unit options are drawn after each select', () => {
  const { root, refresh } = setup('day', 'hour');
  const endpoint = (name: string) => root.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
  expect([endpoint('coarsestGranularity').value, endpoint('finestGranularity').value]).toEqual(['day', 'hour']);
  refresh();
  expect([endpoint('coarsestGranularity').value, endpoint('finestGranularity').value]).toEqual(['day', 'hour']);
});
it('keeps incomparable bounds pending until repaired', () => {
  const { edit, service } = setup(null, null);
  edit('month', '1', 'minValue');
  edit('day', '30', 'maxValue');
  expect(service.validationReport().canSave).toBe(false);
  edit('day', '32', 'maxValue');
  expect(service.validationReport().canSave).toBe(true);
});
it('uses the shared field-duration icon at all three sizes', () => {
  const fixture = TestBed.createComponent(IconComponent);
  fixture.componentRef.setInput('key', 'duration');
  for (const [size, width] of [
    ['small', 16],
    ['default', 20],
    ['large', 24],
  ]) {
    fixture.componentRef.setInput('size', size);
    fixture.detectChanges();
    const svg = fixture.nativeElement.querySelector('svg');
    expect(svg.getAttribute('data-cedar-icon')).toBe('field-duration');
    expect(svg.getAttribute('width')).toBe(String(width));
  }
});

it('switches duration labels without replacing the entered amount', () => {
  const { group, edit, refresh, service } = setup('minute', 'minute');
  const language = TestBed.inject(CedLanguageService);
  edit('minute', '90');
  for (const [code, label] of [
    ['hu', 'Percek'],
    ['en', 'Minutes'],
  ]) {
    language.setLanguage(code);
    refresh();
    const minutes = group().querySelector<HTMLInputElement>('[data-unit="minute"]')!;
    expect(minutes.labels?.[0].textContent?.trim()).toBe(label);
    expect(minutes.value).toBe('90');
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'duration', value: 'PT90M' });
  }
});
