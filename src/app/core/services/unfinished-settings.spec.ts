/**
 * What the designer holds a new field to beyond the validator: a choice with options, an image address
 * a browser can open, and a maximum that lets the field be answered. A template stored before these
 * rules existed can still be saved after an unrelated edit. A controlled-terms field needs a source of
 * terms however it arrived, because the validator itself refuses one without.
 */
import { TestBed } from '@angular/core/testing';
import { CedJsonObject } from '../../ced-public-api';
import { TemplateService } from './template.service';

function started(type: string, name = 'Asked'): { service: TemplateService; id: number } {
  const service = TestBed.inject(TemplateService);
  service.resetTemplate('template', false);
  service.templateName.set('Study');
  service.addField(type, 0);
  const id = service.fields()[0].id;
  service.updateFieldName(id, name);
  service.touchName(id);
  return { service, id };
}
const listed = (service: TemplateService) =>
  service
    .validationReport()
    .issues.filter((issue) => issue.shown)
    .map(({ setting, severity, message }) => [setting, severity, message]);

describe('a choice', () => {
  for (const type of ['multipleChoice', 'checkboxes', 'singleChoiceList', 'multipleChoiceList']) {
    it(`${type} with no options cannot be saved, and says so`, () => {
      const { service, id } = started(type);
      expect(service.fields()[0].options).toEqual(['']);
      service.deleteOption(id, 0);
      expect(service.validationReport()).toMatchObject({ valid: false, canSave: false });
      expect(listed(service)).toEqual([['options', 'error', 'It has no options yet. Add at least one.']]);
      service.addOption(id);
      service.updateOption(id, 0, 'Calm');
      service.touchOption(id, 0);
      expect(service.validationReport()).toMatchObject({ valid: true, canSave: true, issues: [] });
    });
  }

  it('names an option that is listed twice once its box is left, and not while it is typed', () => {
    const { service, id } = started('multipleChoice');
    service.updateOption(id, 0, 'Calm');
    const second = service.addOption(id)!;
    service.updateOption(id, second, 'Calm');
    // It may be on the way to "Calmer".
    expect(service.optionError(id, second)).toBeNull();
    expect(service.validationReport().canSave).toBe(false);
    service.touchOption(id, second);
    expect(service.optionError(id, second)).toBe('“Calm” is listed twice.');
    expect(service.optionError(id, 0)).toBeNull();
    expect(listed(service)).toEqual([[`option-${second}`, 'error', '“Calm” is listed twice.']]);
    service.updateOption(id, second, 'Calmer');
    expect(service.validationReport().canSave).toBe(true);
  });

  it("puts a new option where it was asked for, and keeps each box's own judgement when others move", () => {
    const { service, id } = started('multipleChoice');
    expect(service.splitOption(id, 0, ['Calm', 'Slight', 'Rough'])).toBe(true);
    expect(service.fields()[0].options).toEqual(['Calm', 'Slight', 'Rough']);
    expect(service.addOption(id, 1)).toBe(1);
    expect(service.fields()[0].options).toEqual(['Calm', '', 'Slight', 'Rough']);
    expect(service.optionError(id, 1)).toBeNull();
    // A box put in above moves the untouched one down, and it stays quiet.
    service.addOption(id, 0);
    service.touchOption(id, 0);
    expect(service.optionError(id, 0)).toBe('Option 1 needs a name.');
    expect(service.optionError(id, 2)).toBeNull();
    service.deleteOption(id, 0);
    expect(service.optionError(id, 1)).toBeNull();
    service.touchOption(id, 1);
    expect(service.optionError(id, 1)).toBe('Option 2 needs a name.');
  });
});

describe('content', () => {
  it('refuses an image address that is not one, once its box is left', () => {
    const { service, id } = started('image');
    expect(listed(service)).toEqual([['content', 'warning', 'No image address has been entered.']]);
    expect(service.validationReport().canSave).toBe(true);
    for (const address of [
      'www.example.org/tide.png',
      'C:\\Pictures\\tide.png',
      'https:tide.png',
      'ftp://example.org/a.png',
    ]) {
      service.updateContent(id, address);
      expect(service.validationReport().canSave, address).toBe(false);
      expect(listed(service), address).toEqual([]);
      service.touchContent(id);
      expect(listed(service), address).toEqual([
        ['content', 'error', 'This is not a web address. It should start with https://.'],
      ]);
    }
    for (const address of [
      'https://example.org/tide.png',
      'http://example.org/a b.png',
      'data:image/png;base64,AAAA',
    ]) {
      service.updateContent(id, address);
      service.touchContent(id);
      expect(listed(service), address).toEqual([]);
      expect(service.validationReport().canSave, address).toBe(true);
    }
  });

  it('points out a video without an address, and lets it be saved', () => {
    const video = started('youtube');
    expect(listed(video.service)).toEqual([['content', 'warning', 'No YouTube video ID has been entered.']]);
    expect(video.service.validationReport()).toMatchObject({ valid: true, canSave: true });
    // Nothing is marked on the card, since nothing stands in the way of a save.
    expect(video.service.visibleIssuesFor(video.id)).toEqual([]);
  });

  it('says nothing of a new field until its author has named it', () => {
    const service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    service.addField('image', 0);
    expect(listed(service)).toEqual([]);
  });
});

describe('a controlled-terms field', () => {
  const MISSING = ['controlledTerms', 'error', 'No source of terms has been chosen.'];
  const DOID = {
    constraints: [{ sourceType: 'ontology' as const, ontologyId: 'DOID', ontologyName: 'Human Disease Ontology' }],
    actions: [],
  };

  it('cannot be saved until it has a source, and says only that', () => {
    const { service, id } = started('controlledTerms');
    expect(listed(service)).toEqual([MISSING]);
    expect(service.validationReport()).toMatchObject({ valid: false, canSave: false });
    expect(service.validationReport().issues).toEqual([
      expect.objectContaining({
        nodeId: id,
        code: 'controlledTerms.missingSource',
        tab: 'Constraints',
        source: 'model',
        unmapped: false,
      }),
    ]);
    expect(service.visibleIssuesFor(id)).toHaveLength(1);
    expect(service.updateFieldSettings(id, { controlledTermConstraints: DOID })).toBeNull();
    expect(service.validationReport()).toMatchObject({ valid: true, canSave: true, issues: [] });
  });

  it('gives up its last source at once, and says so', () => {
    const { service, id } = started('controlledTerms');
    service.updateFieldSettings(id, { controlledTermConstraints: DOID });
    expect(service.updateFieldSettings(id, { controlledTermConstraints: { constraints: [], actions: [] } })).toBeNull();
    expect(service.fields()[0].controlledTermConstraints?.constraints).toEqual([]);
    expect(service.validation.hasPendingEdits()).toBe(false);
    expect(listed(service)).toEqual([MISSING]);
    expect(service.validationReport().canSave).toBe(false);
    service.updateFieldSettings(id, { controlledTermConstraints: DOID });
    expect(service.validationReport()).toMatchObject({ canSave: true, issues: [] });
  });

  it('takes its key from the whole name as it is typed', () => {
    const service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    service.addField('controlledTerms', 0);
    const id = service.fields()[0].id;
    for (let length = 1; length <= 'Disease'.length; length++) {
      service.updateFieldName(id, 'Disease'.slice(0, length));
      // The author is still naming it, so what else it lacks waits, though it blocks a save.
      expect(listed(service)).toEqual([]);
      expect(service.settingError(id, 'controlledTerms')).toBeNull();
      expect(service.validationReport().canSave).toBe(false);
    }
    service.touchName(id);
    expect(service.childKey(id)).toBe('Disease');
    expect(listed(service)).toEqual([MISSING]);
    expect(service.settingError(id, 'controlledTerms')).toBe(MISSING[2]);
  });

  it('is an error whatever else is wrong, and whether it is new, imported or stored', () => {
    const { service, id } = started('controlledTerms');
    const code = () =>
      service
        .validationReport()
        .issues.filter((issue) => issue.nodeId === service.fields()[0].id)
        .map((issue) => [issue.code, issue.severity]);
    // A document that another error keeps from being built is not judged as a whole.
    service.templateName.set('');
    expect(code()).toEqual([['controlledTerms.missingSource', 'error']]);
    service.templateName.set('Study');
    service.updateFieldSettings(id, { controlledTermConstraints: DOID });
    const json = JSON.parse(JSON.stringify(service.templateJson())) as CedJsonObject;
    const field = (json['properties'] as Record<string, CedJsonObject>)['Asked'];
    (field['_valueConstraints'] as CedJsonObject)['ontologies'] = [];
    service.loadTemplate(json);
    expect(listed(service)).toEqual([MISSING]);
    expect(service.validationReport().canSave).toBe(false);
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    service.importChildren([{ type: 'field', artifact: field }], service.document().id, 0);
    expect(listed(service)).toEqual([MISSING]);
  });

  it('is read as inspection where nothing can be changed', () => {
    const { service } = started('controlledTerms');
    service.validation.setReadOnly(true);
    expect(service.validationReport().issues.map((issue) => issue.message)).toEqual([MISSING[2]]);
    expect(service.visibleIssues()).toEqual([]);
  });
});

describe('a maximum of 0', () => {
  it('is refused on a field and on an element, and only where several are allowed', () => {
    const { service, id } = started('text');
    service.toggleAllowMultiple(id);
    expect(service.updateFieldSettings(id, { minItems: 0, maxItems: 0 })).toBeNull();
    expect(service.validationReport().canSave).toBe(false);
    expect(listed(service)).toEqual([['occurrences', 'error', 'The maximum must be at least 1.']]);
    service.toggleAllowMultiple(id);
    expect(service.validationReport().canSave).toBe(true);
    const element = service.addElement();
    service.updateContainerDefinition(element, { name: 'Part' });
    service.updateElementPlacement(element, { allowMultiple: true, minItems: 0, maxItems: 0 });
    expect(listed(service)).toEqual([['placement', 'error', 'The maximum must be at least 1.']]);
    service.updateElementPlacement(element, { maxItems: 1 });
    expect(service.validationReport().canSave).toBe(true);
  });
});

describe('a stored artifact', () => {
  function stored(): CedJsonObject {
    const { service, id } = started('image', 'Picture');
    service.updateContent(id, 'www.example.org/tide.png');
    service.addField('singleChoiceList', 1);
    const list = service.fields()[1].id;
    service.updateFieldName(list, 'State');
    service.deleteOption(list, 0);
    return JSON.parse(JSON.stringify(service.templateJson())) as CedJsonObject;
  }

  it('keeps the unfinished settings it came with as warnings, and refuses one its author makes', () => {
    const json = stored();
    const service = TestBed.inject(TemplateService);
    service.loadTemplate(json);
    expect(listed(service).map(([setting, severity]) => [setting, severity])).toEqual([
      ['content', 'warning'],
      ['options', 'warning'],
    ]);
    expect(service.validationReport()).toMatchObject({ valid: true, canSave: true });
    const [picture, state] = service.fields();
    service.updateFieldName(picture.id, 'Photograph');
    expect(service.validationReport().canSave).toBe(true);
    // Another address that is not one is this author's doing.
    service.updateContent(picture.id, 'example.org');
    expect(service.validationReport().canSave).toBe(false);
    service.updateContent(picture.id, 'https://example.org/tide.png');
    expect(service.validationReport().canSave).toBe(true);
    service.addOption(state.id);
    expect(service.validationReport().canSave).toBe(false);
  });

  it('is saveable as an import too', () => {
    const json = stored();
    const service = TestBed.inject(TemplateService);
    const picture = (json['properties'] as Record<string, CedJsonObject>)['Picture'];
    service.resetTemplate('template', false);
    service.templateName.set('Study');
    service.importChildren([{ type: 'field', artifact: picture }], service.document().id, 0);
    expect(listed(service)).toEqual([
      ['content', 'warning', 'This is not a web address. It should start with https://.'],
    ]);
    expect(service.validationReport().canSave).toBe(true);
  });
});

describe('two children of one name', () => {
  it('says which name is taken, and giving another name settles it', () => {
    const { service, id: first } = started('text', 'Depth');
    service.addField('text', 1);
    const second = service.fields()[1].id;
    service.updateFieldName(second, 'Depth');
    expect(service.namingUnderway(second)).toBe(true);
    service.touchName(second);
    expect(service.namingUnderway(second)).toBe(false);
    expect(listed(service)).toEqual([
      ['key', 'error', '“Depth” is already the name of another field or element here. Give this one a different name.'],
    ]);
    // Its author has left the box, and renaming it still gives it another key.
    service.updateFieldDisplayName(second, 'Depth at Low Tide');
    expect(service.validationReport()).toMatchObject({ canSave: true, issues: [] });
    expect(service.childKey(second)).toBe('Depth at Low Tide');
    expect(service.childKey(first)).toBe('Depth');
  });

  it('speaks of the key where the names differ', () => {
    const { service } = started('text', 'Depth');
    service.addField('text', 1);
    const second = service.fields()[1].id;
    service.updateFieldName(second, 'Height');
    service.touchName(second);
    service.updateFieldSettings(second, { deploymentName: 'Depth' });
    expect(listed(service)).toEqual([['key', 'error', 'Another field or element here already uses this key.']]);
  });
});
