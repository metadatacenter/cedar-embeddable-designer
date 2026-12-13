import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { CEE_PREVIEW_TAG, CeeTemplateObject } from '../../core/model/cee-preview';
import { TemplateService } from '../../core/services/template.service';
import { CeePreviewComponent } from './cee-preview.component';

/** Records each template the preview assigns, standing in for the CEE element a host registers. */
class RecordingEditor extends HTMLElement {
  static readonly assigned: CeeTemplateObject[] = [];
  config: unknown;

  set templateObject(template: CeeTemplateObject) {
    RecordingEditor.assigned.push(template);
  }
}

if (!customElements.get(CEE_PREVIEW_TAG)) customElements.define(CEE_PREVIEW_TAG, RecordingEditor);

const holdsFrozen = (value: unknown): boolean =>
  !!value && typeof value === 'object' && (Object.isFrozen(value) || Object.values(value).some(holdsFrozen));

describe('the template the preview hands to CEE', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    RecordingEditor.assigned.length = 0;
  });

  afterEach(() => vi.useRealTimers());

  it('is a mutable copy rather than the memoized document every public output is copied from', async () => {
    const service = TestBed.inject(TemplateService);
    service.templateName.set('Previewed');
    const fixture = TestBed.createComponent(CeePreviewComponent);
    fixture.detectChanges();
    await vi.runAllTimersAsync();

    const assigned = RecordingEditor.assigned.at(-1);
    expect(assigned).toBeDefined();
    expect(assigned).not.toBe(service.templateJson());
    expect(assigned).toEqual(service.templateJson());
    expect(holdsFrozen(assigned)).toBe(false);
  });
});
