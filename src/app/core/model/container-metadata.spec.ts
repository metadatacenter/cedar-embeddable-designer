import { ModelDrafts } from 'cedar-model-typescript-library';
import { describe, expect, it } from 'vitest';
import {
  Annotations,
  AnnotationAtId,
  AnnotationAtValue,
  BiboStatus,
  CedarArtifactId,
  CedarUser,
  IsoDate,
  JsonNode,
  Language,
} from 'cedar-model-typescript-library';
import { buildTemplate, readTemplate, templateToJson, toDesignerTemplate } from './cedar-template';
import { templateToYaml } from './cedar-model/template-yaml.testing';

for (const format of ['JSON', 'YAML']) {
  describe(`${format} container metadata`, () => {
    it('preserves imported lifecycle and container properties through opening and editing', () => {
      const template = ModelDrafts.copyOf(
        buildTemplate({
          name: 'Study',
          description: 'Study help',
          identifier: 'urn:test:study',
          version: '2.3.4',
          fields: [],
        }),
      );
      ModelDrafts.assign(template, { bibo_status: BiboStatus.PUBLISHED });
      ModelDrafts.assign(template, { pav_createdOn: IsoDate.forValue('2026-09-01T00:00:00Z') });
      ModelDrafts.assign(template, { pav_lastUpdatedOn: IsoDate.forValue('2026-09-02T00:00:00Z') });
      ModelDrafts.assign(template, { pav_createdBy: CedarUser.forValue('urn:test:creator') });
      ModelDrafts.assign(template, { oslc_modifiedBy: CedarUser.forValue('urn:test:editor') });
      ModelDrafts.assign(template, { pav_derivedFrom: CedarArtifactId.forValue('urn:test:source') });
      ModelDrafts.assign(template, { pav_previousVersion: CedarArtifactId.forValue('urn:test:previous') });
      ModelDrafts.assign(template, { schema_identifier: 'study-id' });
      ModelDrafts.assign(template, { language: Language.forValue('en') });
      ModelDrafts.assign(template, { instanceTypeSpecifications: ['urn:test:instance-type', 'urn:test:second-type'] });
      ModelDrafts.assign(template, { header: 'Header' });
      ModelDrafts.assign(template, { footer: 'Footer' });
      ModelDrafts.assign(template, { annotations: ModelDrafts.create(() => new Annotations()) });
      template.annotations!.add(new AnnotationAtValue('https://example.org/note', 'Preserve me'));
      template.annotations!.add(new AnnotationAtId('https://example.org/source', 'urn:test:annotation'));
      const original = templateToJson(template);
      expect(original['@context']).toMatchObject({ _annotations: '@nest' });
      // The language is the template's own, in its own context. The meta-schema refuses one in the
      // schema of its instances' context, so a template written there could not be saved.
      expect(original['@context']).toMatchObject({ '@language': 'en' });
      expect((original['properties'] as JsonNode)['@context']).not.toHaveProperty('@language');
      const source = format === 'JSON' ? original : templateToYaml(template);
      const state = toDesignerTemplate(readTemplate(source));
      expect(templateToJson(buildTemplate(state))).toEqual(original);
      const edited = templateToJson(buildTemplate({ ...state, name: 'Renamed', version: '2.3.5' }));
      // The title is the one the new name gives, which is what the model library reads it as.
      expect(edited).toEqual({
        ...original,
        'schema:name': 'Renamed',
        title: 'Renamed template schema',
        'pav:version': '2.3.5',
      });
    });
  });
}
