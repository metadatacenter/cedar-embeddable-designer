import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FieldLibrarySidebarComponent } from './field-library-sidebar.component';
import { TemplateService } from '../../core/services/template.service';

/** The sidebar over the template a new designer starts with, which holds three fields, with none selected. */
function sidebar(): {
  fixture: ComponentFixture<FieldLibrarySidebarComponent>;
  service: TemplateService;
  ids: number[];
} {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  service.selectedField.set(null);
  service.focusRequest.set(null);
  const fixture = TestBed.createComponent(FieldLibrarySidebarComponent);
  fixture.detectChanges();
  return { fixture, service, ids: service.fields().map((field) => field.id) };
}

const builtInButtons = (fixture: ComponentFixture<FieldLibrarySidebarComponent>): HTMLButtonElement[] => [
  ...fixture.nativeElement.querySelectorAll('.library-group:first-child .btn-add-item'),
];

it('keeps built-in buttons and their focus when the template fields change', () => {
  const { fixture, service, ids } = sidebar();
  const before = builtInButtons(fixture);
  expect(before.length).toBeGreaterThan(1);
  const labels = before.map((button) => button.textContent);
  before[1].focus();
  for (const id of ids) service.deleteField(id);
  fixture.detectChanges();
  const after = builtInButtons(fixture);
  expect(after.map((button) => button.textContent)).toEqual(labels);
  after.forEach((button, index) => expect(button).toBe(before[index]));
  expect(document.activeElement).toBe(before[1]);
});

it('keeps the remaining built-in buttons and their actions when preferences hide and restore a type', () => {
  const { fixture, service } = sidebar();
  const before = builtInButtons(fixture);
  const types = fixture.componentInstance.visibleFieldTypesList().map((item) => item.key);
  before[1].focus();
  service.preferencesService.updateFieldTypeVisibility(types[0], false);
  fixture.detectChanges();
  const filtered = builtInButtons(fixture);
  expect(filtered.length).toBe(before.length - 1);
  filtered.forEach((button, index) => expect(button).toBe(before[index + 1]));
  expect(document.activeElement).toBe(before[1]);
  service.preferencesService.updateFieldTypeVisibility(types[0], true);
  fixture.detectChanges();
  const restored = builtInButtons(fixture);
  expect(restored.map((button) => button.textContent)).toEqual(before.map((button) => button.textContent));
  restored.slice(1).forEach((button, index) => expect(button).toBe(before[index + 1]));
  const count = service.fields().length;
  restored[1].click();
  fixture.detectChanges();
  expect(service.fields().length).toBe(count + 1);
  expect(service.fields().at(-1)?.type).toBe(types[1]);
});

it('leaves the fields of the document to the Overview, and collapses to a rail and back', () => {
  const { fixture } = sidebar();
  const host: HTMLElement = fixture.nativeElement;
  expect(host.querySelectorAll('[role="listbox"], [role="separator"]')).toHaveLength(0);
  expect(host.querySelector('.sidebar-title')?.textContent?.trim()).toBe('Libraries & Fields');
  host.querySelector<HTMLButtonElement>('.btn-collapse')!.click();
  fixture.detectChanges();
  expect(host.querySelector('.library-group')).toBeNull();
  host.querySelector<HTMLButtonElement>('.btn-expand')!.click();
  fixture.detectChanges();
  expect(host.querySelector('.library-group')).not.toBeNull();
});
