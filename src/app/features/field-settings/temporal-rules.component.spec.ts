import { TestBed } from '@angular/core/testing';
import { TemporalRulesComponent } from './temporal-rules.component';

/**
 * The precision options follow the type, so they are drawn after the select. A value bound to the
 * select found no option to choose and fell back to the first: Year for a date that holds Day.
 */
it.each([
  ['xsd:date', 'day'],
  ['xsd:time', 'second'],
  ['xsd:dateTime', 'minute'],
] as const)('shows the %s precision %s it is given, and follows a change of it', (type, granularity) => {
  const fixture = TestBed.createComponent(TemporalRulesComponent);
  fixture.componentRef.setInput('type', type);
  fixture.componentRef.setInput('granularity', granularity);
  fixture.detectChanges();
  const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('select[name="granularity"]')!;
  expect(select.options[0]!.value).not.toBe(granularity);
  expect(select.value).toBe(granularity);

  const first = select.options[0]!.value;
  fixture.componentRef.setInput('granularity', first);
  fixture.detectChanges();
  expect(select.value).toBe(first);
  fixture.componentRef.setInput('granularity', granularity);
  fixture.detectChanges();
  expect(select.value).toBe(granularity);
});
