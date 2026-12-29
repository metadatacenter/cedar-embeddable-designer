import { TestBed } from '@angular/core/testing';
import { TemplateService } from '../../core/services/template.service';
import { ChildDrag } from './child-drag.service';

function study() {
  const service = TestBed.inject(TemplateService);
  const drag = TestBed.inject(ChildDrag);
  service.resetTemplate('template', false);
  service.templateName.set('Study');
  service.addField('text', 0);
  const title = service.fields()[0].id;
  service.updateFieldName(title, 'Title');
  const part = service.addElement(service.document().id);
  service.updateContainerDefinition(part, { name: 'Part' });
  service.addField('text', 0, part);
  const inner = service.selectedField()!;
  service.updateFieldName(inner, 'Inner');
  const names = (id: number) => {
    const root = service.document();
    const at = root.id === id ? root : root.children.find((child) => child.id === id)!.definition;
    return ('children' in at ? at.children : []).map((child) => child.definition.name);
  };
  return { service, drag, title, part, inner, names, root: service.document().id };
}

it('moves a field into an element, opens the element and says where it went', () => {
  const { service, drag, title, part, names, root } = study();
  service.collapseAllElements();
  const announce = vi.spyOn(service, 'announce');
  expect(drag.moveTo(title, part, Number.MAX_SAFE_INTEGER)).toBe(true);
  expect(names(root)).toEqual(['Part']);
  expect(names(part)).toEqual(['Inner', 'Title']);
  expect(service.collapsedElements().has(part)).toBe(false);
  expect(announce).toHaveBeenCalledWith('Title moved into Part, at position 2 of 2.');
});

it('moves a field out of its element', () => {
  const { service, drag, inner, names, root } = study();
  const announce = vi.spyOn(service, 'announce');
  expect(drag.moveTo(inner, root, 0)).toBe(true);
  expect(names(root)).toEqual(['Inner', 'Title', 'Part']);
  expect(announce).toHaveBeenCalledWith('Inner moved into Study, at position 1 of 3.');
});

it('leaves a field where it is when the element already has one of its key, and says why', () => {
  const { service, drag, title, inner, part, names, root } = study();
  service.updateFieldSettings(inner, { deploymentName: 'Title' });
  expect(drag.moveTo(title, part, 0)).toBe(false);
  expect(names(root)).toEqual(['Title', 'Part']);
  expect(service.loadError()).toBe(
    'The destination already has a field or element with the key “Title”. Change one of the keys first.',
  );
});

it('numbers the gaps without the child being dragged', () => {
  const { service, drag, title, part } = study();
  const gaps = TestBed.runInInjectionContext(() => drag.gapsOf(service.document));
  expect([...gaps()]).toEqual([
    [title, 0],
    [part, 1],
    [null, 2],
  ]);
});
