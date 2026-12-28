import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FieldCardComponent } from './field-card.component';
import { FIELD_TYPES, TemplateService } from '../../core/services/template.service';

/** A card for a new field of `type`, with its settings open, where the options are edited. */
function cardFor(type: string): { fixture: ComponentFixture<FieldCardComponent>; service: TemplateService } {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  service.addField(type, 0);
  const fixture = TestBed.createComponent(FieldCardComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  fixture.nativeElement.querySelector('.settings-toggle').click();
  fixture.detectChanges();
  return { fixture, service };
}

it('draws no caption before the name box, which keeps its own accessible name', () => {
  const { fixture } = cardFor('text');
  const heading: HTMLElement = fixture.nativeElement.querySelector('.field-heading');
  const name = heading.querySelector<HTMLInputElement>('.field-name')!;
  // The box is the card's title. The type icon is all that stands before it.
  expect([...heading.children].map((child) => child.localName)).toEqual(['app-icon', 'textarea']);
  expect(heading.textContent?.trim()).toBe('');
  // A label tied to the box would take the header click that toggles the settings.
  expect(heading.querySelector('label')).toBeNull();
  expect(name.getAttribute('aria-label')).toBe('Enter field name');
  expect(name.placeholder).toBe('Enter field name');
});

it('puts the occurrence range after the name, and the type between the name and the actions', () => {
  const { fixture, service } = cardFor('text');
  service.toggleAllowMultiple(service.fields()[0].id);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  const header: HTMLElement = fixture.nativeElement.querySelector('.field-header');
  expect([...header.children].map((child) => child.className)).toEqual([
    'field-heading',
    'field-type-label',
    'field-header-details',
  ]);
  expect(header.querySelector('.field-heading > .field-name + .occurrence-range')).not.toBeNull();
});

it('draws no specimen for a page break, whose header already names it', () => {
  const { fixture } = cardFor('pageBreak');
  expect(fixture.nativeElement.querySelector('app-field-summary')).toBeNull();
  expect(fixture.nativeElement.querySelector('.field-type-label').textContent.trim()).toBe('Page Break');
});

it('numbers each option box, and renumbers the boxes when an option is removed', () => {
  const { fixture, service } = cardFor('multipleChoice');
  const id = service.fields()[0].id;
  service.updateOption(id, 0, 'Red');
  service.addOption(id);
  service.updateOption(id, 1, 'Green');
  service.addOption(id);
  service.updateOption(id, 2, 'Blue');
  const render = () => {
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
  };
  const rows = () =>
    [...fixture.nativeElement.querySelectorAll('.choice-option-row')].map((row: HTMLElement) => {
      const number = row.querySelector('.choice-option-number')!;
      // The number sits directly before the box it labels.
      expect(number.nextElementSibling).toBe(row.querySelector('input'));
      return [number.textContent?.trim(), row.querySelector('input')!.getAttribute('aria-label')];
    });
  render();
  expect(rows()).toEqual([
    ['1', 'Option 1'],
    ['2', 'Option 2'],
    ['3', 'Option 3'],
  ]);
  service.deleteOption(id, 0);
  render();
  expect(rows()).toEqual([
    ['1', 'Option 1'],
    ['2', 'Option 2'],
  ]);
});

it('defers mounting controlled-term configuration until settings are expanded', () => {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  service.addField('controlledTerms', 0);
  const fixture = TestBed.createComponent(FieldCardComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-controlled-term-config')).toBeNull();
  fixture.nativeElement.querySelector('.settings-toggle').click();
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-controlled-term-config')).not.toBeNull();
});

it.each(Object.keys(FIELD_TYPES))('deletes a new %s field without a question', (type) => {
  const { fixture, service } = cardFor(type);
  const id = service.fields()[0].id;
  const dialog = document.createElement('dialog');
  dialog.showModal = vi.fn();
  fixture.componentInstance.requestDelete(dialog);
  expect(dialog.showModal).not.toHaveBeenCalled();
  expect(service.fields().some((f) => f.id === id)).toBe(false);
});

it('asks for confirmation before deleting an unnamed field whose property was chosen', () => {
  const { fixture, service } = cardFor('text');
  service.updateFieldSettings(service.fields()[0].id, { propertyIri: 'http://purl.org/dc/terms/title' });
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  const dialog = document.createElement('dialog');
  dialog.showModal = vi.fn();
  fixture.componentInstance.requestDelete(dialog);
  expect(dialog.showModal).toHaveBeenCalledOnce();
});

it('asks for confirmation before deleting an unnamed field that has configured constraints', () => {
  const { fixture, service } = cardFor('text');
  const id = service.fields()[0].id;
  service.updateFieldSettings(id, { textConstraints: { minLength: 3, maxLength: null, regex: null } });
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  const dialog = document.createElement('dialog');
  const showModal = vi.fn();
  dialog.showModal = showModal;
  fixture.componentInstance.requestDelete(dialog);
  expect(showModal).toHaveBeenCalledOnce();
  expect(service.fields().some((f) => f.id === id)).toBe(true);
});
