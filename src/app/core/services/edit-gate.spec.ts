/**
 * Which edits the designer accepts into the document.
 *
 * An edit is judged against the child it changes and nothing else. It is refused for a defect it
 * introduces, never for one the child or its siblings already had, so an author can repair one
 * setting of an imported child while another is still wrong.
 */
import { TestBed } from '@angular/core/testing';
import { ChildNode, ContainerDraft, containerFromFlat, fieldNode, fieldView, parentOf } from '../model/container-draft';
import { Field } from '../models/types';
import { TemplateService } from './template.service';

function field(overrides: Partial<Field>): Field {
  return {
    id: 1,
    type: 'text',
    name: 'Title',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
    ...overrides,
  };
}

function documentOf(children: ChildNode[]): ContainerDraft {
  return {
    ...containerFromFlat({ name: 'Study', description: '', identifier: 'urn:study', version: '0.0.1', fields: [] }),
    children,
  };
}

describe('the edit gate', () => {
  let service: TemplateService;
  beforeEach(() => {
    localStorage.clear();
    service = TestBed.inject(TemplateService);
  });

  const viewOf = (id: number): Field => {
    const node = parentOf(service.document(), id)?.children.find((child) => child.id === id);
    if (node?.kind !== 'field') throw new Error('no such field');
    return fieldView(node);
  };

  it('accepts a setting while the field still lacks a name and an option label', () => {
    service.session.replace(
      documentOf([fieldNode(field({ id: 1, name: '', type: 'multipleChoice', options: ['A', ''] }))]),
    );
    expect(service.updateFieldSettings(1, { status: 'required' })).toBeNull();
    expect(viewOf(1).status).toBe('required');
  });

  it("accepts an element's placement while a field inside the element is invalid", () => {
    const broken = field({ id: 3, textConstraints: { minLength: 3, maxLength: 2, regex: null } });
    service.session.replace(
      documentOf([
        {
          kind: 'element',
          id: 2,
          placement: { deploymentName: 'Part', allowMultiple: false },
          definition: {
            id: 2,
            kind: 'element',
            name: 'Part',
            description: '',
            identifier: 'urn:part',
            version: '0.0.1',
            children: [fieldNode(broken)],
          },
        },
      ]),
    );
    expect(service.updateElementPlacement(2, { allowMultiple: true, minItems: 1, maxItems: 3 })).toBeNull();
    const element = service.document().children[0];
    expect(element.placement).toMatchObject({ allowMultiple: true, minItems: 1, maxItems: 3 });
  });

  it('reports a placement edit of an element the document does not hold as a missing element', () => {
    service.session.replace(documentOf([fieldNode(field({ id: 1 }))]));
    const before = service.document();
    expect(service.updateElementPlacement(99, { allowMultiple: true })).toBe('The element no longer exists.');
    expect(service.document()).toBe(before);
  });

  it('reports a settings edit of a field the document does not hold as a missing element', () => {
    service.session.replace(documentOf([fieldNode(field({ id: 1 }))]));
    const before = service.document();
    expect(service.updateFieldSettings(99, { status: 'required' })).toBe('The element no longer exists.');
    expect(service.document()).toBe(before);
  });

  it('drops the offset from a default when the time zone is turned off', () => {
    const temporal = {
      type: 'xsd:dateTime',
      granularity: 'minute',
      timezoneEnabled: true,
      inputTimeFormat: '24h',
    } as const;
    service.session.replace(
      documentOf([
        fieldNode(
          field({ id: 1, type: 'date', temporal, defaultValue: { kind: 'temporal', value: '2026-04-30T12:00+05:30' } }),
        ),
      ]),
    );
    expect(service.updateFieldSettings(1, { temporal: { ...temporal, timezoneEnabled: false } })).toBeNull();
    expect(viewOf(1).defaultValue).toEqual({ kind: 'temporal', value: '2026-04-30T12:00' });
  });
});
