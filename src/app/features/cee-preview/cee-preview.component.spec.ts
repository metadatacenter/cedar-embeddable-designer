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

  it('gives CEE a mutable preview with legacy day precision while keeping public output canonical', async () => {
    const service = TestBed.inject(TemplateService);
    service.templateName.set('Previewed');
    const original = structuredClone(service.templateJson());
    const fixture = TestBed.createComponent(CeePreviewComponent);
    fixture.detectChanges();
    await vi.runAllTimersAsync();

    const assigned = RecordingEditor.assigned.at(-1);
    expect(assigned).toBeDefined();
    expect(assigned).not.toBe(service.templateJson());
    expect(service.templateJson()).toEqual(original);
    expect(holdsFrozen(assigned)).toBe(false);
    // The sample contains one date. Its UI mirror is the only permitted difference.
    const fields = Object.values(original['properties'] as Record<string, CeeTemplateObject>);
    const date = fields.find((field) => (field['_ui'] as CeeTemplateObject | undefined)?.['inputType'] === 'temporal');
    expect(date).toHaveProperty('_valueConstraints.temporalGranularity', 'day');
    expect(date).not.toHaveProperty('_ui.temporalGranularity');
    Object.assign(date?.['_ui'] as object, { temporalGranularity: 'day' });
    expect(assigned).toEqual(original);
  });
});
