import { buildContainer, readContainer, templateToJson } from '../../core/model/cedar-template';
import { templateToYaml } from '../../core/model/cedar-model/template-yaml.testing';
import { TestBed } from '@angular/core/testing';
import { AnnotationsEditorComponent } from './annotations-editor.component';
import { TemplateService } from '../../core/services/template.service';

const NOTE = 'https://example.org/note';

it('asks for a property IRI and shows the shape of one, in the existing entry row', async () => {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  const fixture = TestBed.createComponent(AnnotationsEditorComponent);
  fixture.componentRef.setInput('field', service.fields()[0]);
  fixture.detectChanges();
  await fixture.whenStable();
  const row = (fixture.nativeElement as HTMLElement).querySelector('.add-row')!;
  expect([...row.children].map((child) => child.tagName)).toEqual(['LABEL', 'LABEL', 'LABEL', 'BUTTON']);
  const [name, value] = [...row.querySelectorAll('input')];
  expect(name.placeholder).toBe('https://example.org/property');
  expect(name.getAttribute('aria-label')).toBe('New annotation property IRI');
  expect(name.closest('label')!.textContent).toContain('Annotation property IRI');
  expect(value.placeholder).toBe('');
});

for (const kind of ['field', 'template', 'element'] as const) {
  describe(`${kind} annotations`, () => {
    it('keeps incomplete rows local, rejects duplicate names and invalid IRIs, and saves removals', async () => {
      localStorage.clear();
      const service = TestBed.inject(TemplateService);
      service.templateName.set('Study');
      const fixture = TestBed.createComponent(AnnotationsEditorComponent);
      if (kind === 'element')
        service.updateContainerDefinition(service.addElement(service.document().id), { name: 'Element' });
      const element = service.document().children.find((node) => node.kind === 'element');
      const container = kind === 'element' && element?.kind === 'element' ? element.definition : service.document();
      const owner = kind === 'field' ? service.fields()[0] : container;
      fixture.componentRef.setInput(kind === 'field' ? 'field' : 'container', owner);
      fixture.detectChanges();
      await fixture.whenStable();
      const editor = fixture.componentInstance;
      const before = service.templateJson();
      editor.add();
      expect(editor.addError()).toBe('Each annotation needs a property IRI.');
      expect(editor.rows()).toHaveLength(0);
      expect(service.validationReport().canSave).toBe(true);
      expect(service.templateJson()).toEqual(before);
      for (const valueKind of ['literal', 'iri'] as const) {
        for (const name of ['note', 'rdfs:comment', 'ex:note', 'relative/path', 'https://']) {
          editor.editDraft({ name, kind: valueKind, value: 'urn:value' });
          expect(editor.addError()).toBeNull();
          editor.add();
          expect(editor.addError()).toBe(
            'Annotation property IRI must be an absolute IRI, such as https://example.org/property.',
          );
          expect(editor.draft().name).toBe(name);
          expect(editor.rows()).toHaveLength(0);
          expect(service.validationReport().canSave).toBe(true);
          expect(service.templateJson()).toEqual(before);
        }
        for (const value of ['', '  \n\t']) {
          editor.editDraft({ name: NOTE, kind: valueKind, value });
          expect(editor.addError()).toBeNull();
          editor.add();
          expect(editor.addError()).toBe('An annotation value is required.');
          expect(editor.rows()).toHaveLength(0);
          expect(service.templateJson()).toEqual(before);
        }
      }
      editor.editDraft({ name: NOTE, kind: 'literal', value: 'Reviewed' });
      expect(editor.addError()).toBeNull();
      editor.add();
      expect(editor.error()).toBeNull();
      expect(service.validationReport().canSave).toBe(true);
      const saved = service.templateJson();
      editor.editDraft({ name: NOTE, value: 'duplicate' });
      expect(editor.addError()).toBeNull();
      editor.add();
      expect(editor.addError()).toContain('unique');
      expect(service.templateJson()).toEqual(saved);
      editor.editDraft({ name: 'https://example.org/source', kind: 'iri', value: 'not an IRI' });
      expect(editor.addError()).toBeNull();
      editor.add();
      expect(editor.addError()).toBe('Annotation value must be a valid IRI.');
      expect(service.templateJson()).toEqual(saved);
      editor.editDraft({ value: 'urn:source' });
      editor.add();
      expect(editor.addError()).toBeNull();
      expect(editor.draft()).toEqual({ name: '', kind: 'literal', value: '' });
      const json = JSON.stringify(service.templateJson());
      expect(json).toContain('urn:source');
      expect(json).toContain('Reviewed');
      expect(json).toContain('"_annotations":"@nest"');
      const artifact = service.templateJson();
      for (const source of [artifact, templateToYaml(service.template())]) {
        expect(templateToJson(buildContainer(readContainer(source)))).toEqual(artifact);
      }

      editor.remove(1);
      editor.remove(0);
      expect(JSON.stringify(service.templateJson())).not.toContain('Reviewed');
      expect(JSON.stringify(service.templateJson())).not.toContain('"_annotations":"@nest"');
      expect(service.validationReport().canSave).toBe(true);
    });
  });
}

it('retains partial entry through unrelated input updates and protects published fields', async () => {
  localStorage.clear();
  const service = TestBed.inject(TemplateService);
  const fixture = TestBed.createComponent(AnnotationsEditorComponent);
  const field = service.fields()[0];
  fixture.componentRef.setInput('field', {
    ...field,
    annotations: [{ name: NOTE, kind: 'literal', value: 'imported' }],
  });
  fixture.detectChanges();
  await fixture.whenStable();
  const editor = fixture.componentInstance;
  expect(editor.rows()[0].value).toBe('imported');
  editor.editDraft({ name: 'unfinished', kind: 'iri', value: 'partial' });
  fixture.componentRef.setInput('field', {
    ...field,
    name: 'Renamed',
    annotations: [{ name: NOTE, kind: 'literal', value: 'imported' }],
  });
  fixture.detectChanges();
  await fixture.whenStable();
  expect(editor.rows()).toHaveLength(1);
  expect(editor.draft().value).toBe('partial');
  expect(editor.addError()).toBeNull();
  fixture.componentRef.setInput('field', { ...field, publishedDefinition: {} });
  fixture.detectChanges();
  await fixture.whenStable();
  const rows = editor.rows();
  editor.add();
  editor.remove(0);
  expect(editor.rows()).toEqual(rows);
});
