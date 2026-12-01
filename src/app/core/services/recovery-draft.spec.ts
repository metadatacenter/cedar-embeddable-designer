import { TestBed } from '@angular/core/testing';
import { TemplateService } from './template.service';
import nestedTemplate from '../model/fixtures/corpus/template-028.json';
import { parentOf } from '../model/container-draft';

describe('Designer recovery draft', () => {
  let service: TemplateService;
  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
  });

  it('restores invalid names and unfinished controls without serializing them as an artifact', () => {
    service.resetTemplate('template', false);
    service.templateName.set('Working template');
    service.addField('text', 0);
    const id = service.selectedField()!;
    service.updateOwnFieldName(id, '');
    service.validation.setInputError(id, 'textConstraints', 'unfinished length', 'Constraints', 'not-a-number');
    const before = service.captureDraft();
    const report = service.validationReport();
    service.resetTemplate('template', false);
    service.validation.setReadOnly(true);
    service.restoreDraft(JSON.parse(JSON.stringify(before)));
    expect(service.templateName()).toBe('Working template');
    expect(service.validation.inputValue(id, 'textConstraints')).toBe('not-a-number');
    expect(service.validationReport().issues).toEqual(report.issues);
    expect(service.validationReport().canSave).toBe(false);
    expect(service.access.hostReadOnly()).toBe(true);
    expect(service.isDirty()).toBe(true);
    service.validation.setReadOnly(false);
    service.addField('text', 1);
    expect(service.selectedField()).not.toBe(id);
    expect(parentOf(service.document(), id)).toBeDefined();
  });

  it("restores a new field's linked names and descriptions, and none from a draft that lists neither", () => {
    service.addField('text', 0);
    const id = service.selectedField()!;
    const draft = service.captureDraft();
    const own = () => service.fields().find((field) => field.id === id)!;
    service.restoreDraft(draft);
    service.updateFieldDisplayName(id, 'Linked');
    service.updateFieldDisplayDescription(id, 'Linked help');
    expect([own().name, own().helpText]).toEqual(['Linked', 'Linked help']);
    const { linkedNames, linkedDescriptions, ...earlier } = JSON.parse(draft.state);
    expect([linkedNames, linkedDescriptions]).toEqual([[id], [id]]);
    service.restoreDraft({ ...draft, state: JSON.stringify(earlier) });
    service.updateFieldDisplayName(id, 'Shown only');
    service.updateFieldDisplayDescription(id, 'Shown help');
    expect([own().name, own().helpText ?? '']).toEqual(['', '']);
    expect(() =>
      service.restoreDraft({ ...draft, state: JSON.stringify({ ...earlier, linkedNames: [99999999] }) }),
    ).toThrow();
  });

  it('round-trips nested schema content and its clean baseline', () => {
    service.loadTemplate(nestedTemplate);
    const artifact = service.templateJson();
    const draft = service.captureDraft();
    service.resetTemplate('template', false);
    service.restoreDraft(draft);
    expect(service.templateJson()).toEqual(artifact);
    expect(service.isDirty()).toBe(false);
    expect(service.captureDraft()).toEqual(draft);
  });

  it('preserves the current document when imported state or a control address is malformed', () => {
    const before = service.captureDraft();
    const parsed = JSON.parse(before.state);
    const malformed = [
      { ...before, version: 2 },
      { ...before, state: '{' },
      { ...before, state: JSON.stringify({ ...parsed, document: {} }) },
      {
        ...before,
        state: JSON.stringify({
          ...parsed,
          validation: { ...parsed.validation, inputs: { '99999999:numeric': { message: 'bad', tab: 'Constraints' } } },
        }),
      },
    ];
    for (const draft of malformed) {
      expect(() => service.restoreDraft(draft as typeof before)).toThrow();
      expect(service.captureDraft()).toEqual(before);
    }
  });

  it('refuses a draft of another format, kind or shape, and keeps the current document', () => {
    service.addField('text', 0);
    const before = service.captureDraft();
    const parsed = JSON.parse(before.state);
    const field = service.selectedField()!;
    const malformed: unknown[] = [
      null,
      { ...before, format: 'another-draft' },
      { ...before, kind: 'folder' },
      { ...before, kind: 'field' },
      { ...before, kind: 'element' },
      { ...before, state: JSON.stringify({ ...parsed, baseline: 1 }) },
      { ...before, state: JSON.stringify({ ...parsed, identifier: null }) },
      { ...before, state: JSON.stringify({ ...parsed, automaticKeys: [field + 0.5] }) },
      { ...before, state: JSON.stringify({ ...parsed, automaticKeys: [String(field)] }) },
      { ...before, state: JSON.stringify({ ...parsed, automaticKeys: [99999999] }) },
      { ...before, state: JSON.stringify({ ...parsed, automaticKeys: undefined }) },
      { ...before, state: JSON.stringify({ ...parsed, linkedDescriptions: {} }) },
    ];
    for (const draft of malformed) {
      expect(() => service.restoreDraft(draft as typeof before)).toThrow();
      expect(service.captureDraft()).toEqual(before);
    }
  });

  it('refuses a template draft in a field designer, and a field draft holding more than one field', () => {
    const template = service.captureDraft();
    service.access.fieldDocument.set(true);
    expect(() => service.restoreDraft(template)).toThrow();
    const parsed = JSON.parse(template.state);
    expect(parsed.document.children.length).toBeGreaterThan(1);
    expect(() => service.restoreDraft({ ...template, kind: 'field' })).toThrow();
    const single = { ...parsed, document: { ...parsed.document, children: parsed.document.children.slice(0, 1) } };
    expect(() => service.restoreDraft({ ...template, kind: 'field', state: JSON.stringify(single) })).not.toThrow();
  });

  it('lists only the children the document still holds, and numbers new children above restored ones', () => {
    service.addField('text', 0);
    const removed = service.selectedField()!;
    service.deleteField(removed);
    const draft = service.captureDraft();
    const parsed = JSON.parse(draft.state);
    for (const list of [parsed.automaticKeys, parsed.linkedNames, parsed.linkedDescriptions])
      expect(list).not.toContain(removed);
    const highest = removed + 5000;
    parsed.document.children[0].id = highest;
    service.restoreDraft({
      ...draft,
      state: JSON.stringify({ ...parsed, automaticKeys: [], linkedNames: [], linkedDescriptions: [] }),
    });
    service.addField('text', 0);
    expect(service.selectedField()).toBeGreaterThan(highest);
  });

  it('refuses validation state that addresses no child or has the wrong shape', () => {
    service.resetTemplate('template', false);
    service.addField('text', 0);
    const id = service.selectedField()!;
    service.updateFieldSettings(id, { textConstraints: { minLength: 3, maxLength: 2, regex: null } });
    service.validation.setInputError(id, 'numeric', 'unfinished number', 'Constraints', 'x');
    service.touchName(id);
    const before = service.captureDraft();
    const parsed = JSON.parse(before.state);
    const validation = parsed.validation;
    const [editKey] = Object.keys(validation.edits);
    expect(editKey).toBe(`${id}:textConstraints`);
    const edit = validation.edits[editKey];
    const input = validation.inputs[`${id}:numeric`];
    const variants: unknown[] = [
      { ...validation, edits: undefined },
      { ...validation, inputs: undefined },
      { ...validation, touched: {} },
      { ...validation, quiet: 'none' },
      { ...validation, inputs: { ['x:numeric']: input } },
      { ...validation, inputs: { [`${id}:numeric`]: { ...input, tab: 1 } } },
      { ...validation, inputs: { [`${id}:numeric`]: { ...input, message: null } } },
      { ...validation, edits: { [`${id}:numeric`]: edit } },
      { ...validation, edits: { [editKey]: { ...edit, changes: null } } },
      { ...validation, edits: { [editKey]: { ...edit, changes: 'x' } } },
      { ...validation, touched: [99999999] },
      { ...validation, quiet: [id + 0.5] },
    ];
    for (const variant of variants) {
      const draft = { ...before, state: JSON.stringify({ ...parsed, validation: variant }) };
      expect(() => service.restoreDraft(draft)).toThrow();
      expect(service.captureDraft()).toEqual(before);
    }
    expect(() => service.restoreDraft(before)).not.toThrow();
    expect(service.captureDraft()).toEqual(before);
  });
});
