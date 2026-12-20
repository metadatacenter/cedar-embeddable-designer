import {
  CEE_PREVIEW_TAG,
  CeePreviewElement,
  ceePreviewAvailable,
  createCeePreview,
  editorPreview,
} from './cee-preview';

/**
 * What the designer asks of CEE, checked without CEE.
 *
 * The editor is a sibling component the host loads, so the unit under test is
 * the request: the tag asked for, and the configuration it is made with. That a
 * real CEE honours it is the browser suite's question.
 */

describe('offering the preview', () => {
  it('is offered when the host has registered CEE', () => {
    expect(ceePreviewAvailable({ get: () => class extends HTMLElement {} })).toBe(true);
  });

  it('is not offered when the host has not', () => {
    // CEE is a sibling component the host loads, not a dependency this bundle
    // carries, so its absence is a normal state rather than a fault.
    expect(ceePreviewAvailable({ get: () => undefined })).toBe(false);
  });
});

describe('the editor the preview builds', () => {
  const created: string[] = [];
  const factory = {
    createElement: (tag: string) => {
      created.push(tag);
      return document.createElement('div') as unknown as HTMLElement;
    },
  } as Pick<Document, 'createElement'>;

  beforeEach(() => (created.length = 0));

  it('asks for CEE by its registered tag', () => {
    createCeePreview(factory);

    expect(created).toEqual([CEE_PREVIEW_TAG]);
  });

  it('defaults to read-only', () => {
    const editor: CeePreviewElement = createCeePreview(factory);

    expect(editor.config.readOnlyMode).toBe(true);
    expect(editor.getAttribute('density')).toBe('compact');
    expect(editor.config.wrapFieldNames).toBe(true);
    expect(editor.config).not.toHaveProperty('previewMode');
  });

  it('can create an editable preview without changing the read-only default', () => {
    expect(createCeePreview(factory, false).config.readOnlyMode).toBe(false);
    expect(createCeePreview(factory, false).config.suppressEmptyFieldErrors).toBe(true);
    expect(createCeePreview(factory).config.readOnlyMode).toBe(true);
  });

  it("turns off the editor's own expand and collapse controls", () => {
    // The designer has its own controls over the same template beside the
    // preview, and a second set acting on a copy of it is two answers to one
    // question.
    expect(createCeePreview(factory).config.showExpandCollapseAll).toBe(false);
  });

  it('asks for the description unconditionally', () => {
    // CEE renders one only where the template carries one, so asking costs nothing
    // on a template with none — and it keeps the configuration free of the template,
    // which matters because CEE applies a configuration once.
    expect(createCeePreview(factory).config.showTemplateDescription).toBe(true);
  });

  it("renders in the designer's language, falling back to English", () => {
    expect(createCeePreview(factory).config).toMatchObject({ defaultLanguage: 'en', fallbackLanguage: 'en' });
    expect(createCeePreview(factory, true, 'hu').config).toMatchObject({
      defaultLanguage: 'hu',
      fallbackLanguage: 'en',
    });
  });

  it('carries no template until the caller assigns one', () => {
    // CEE takes one assignment, and the element has to be in the document first.
    const editor: CeePreviewElement = createCeePreview(factory);

    expect(editor.templateObject).toBeUndefined();
  });

  it('forwards configured terminology and bridge base URLs into preview config', () => {
    const editor = createCeePreview(factory, false, 'en', {
      terminologyBaseUrl: 'https://terminology.example.org/',
      bridgeBaseUrl: 'https://bridge.example.org/',
    });
    expect(editor.config).toMatchObject({
      terminologyBaseUrl: 'https://terminology.example.org/',
      bridgeBaseUrl: 'https://bridge.example.org/',
    });
  });
});

describe('temporal rules sent to an embedded editor', () => {
  it.each([true, false])('mirrors a timezone setting of %s only on the preview copy', (timezoneEnabled) => {
    const rules = { temporalGranularity: 'minute', timezoneEnabled };
    const field = { _ui: { inputType: 'temporal' }, _valueConstraints: rules };
    const result = editorPreview(field);
    expect(result).toEqual({ _ui: { ...field._ui, ...rules }, _valueConstraints: rules });
    expect(field._ui).toEqual({ inputType: 'temporal' });
  });

  it('reaches repeated fields in repeated elements and leaves date-only fields without a timezone setting', () => {
    const field = { _ui: { inputType: 'temporal' }, _valueConstraints: { temporalGranularity: 'day' } };
    const element = { properties: { dates: { type: 'array', items: field } } };
    const source = { properties: { visits: { type: 'array', items: element } } };
    const preview = editorPreview(source);
    expect(preview).toHaveProperty('properties.visits.items.properties.dates.items._ui', {
      inputType: 'temporal',
      temporalGranularity: 'day',
    });
    expect(field._ui).toEqual({ inputType: 'temporal' });
  });

  it('preserves legacy settings, conflicting rules and unrelated fields for validation', () => {
    const legacy = { _ui: { inputType: 'temporal', temporalGranularity: 'minute', timezoneEnabled: false } };
    const conflict = { ...legacy, _valueConstraints: { temporalGranularity: 'second', timezoneEnabled: true } };
    const duration = { _ui: { inputType: 'duration' }, _valueConstraints: { finestGranularity: 'second' } };
    const source = { properties: { legacy, conflict, duration } };
    const expected = structuredClone(source);
    expect(editorPreview(source)).toEqual(expected);
    expect(source).toEqual(expected);
  });
});
