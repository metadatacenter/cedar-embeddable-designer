import { CedarWriters, Template, TemplateElement } from 'cedar-model-typescript-library';

/** A template or element as the full YAML document a host may hand the designer to open. */
export function templateToYaml(artifact: Template | TemplateElement): string {
  const writers = CedarWriters.yaml().getStrict();
  return artifact instanceof Template
    ? writers.getTemplateWriter().getAsYamlString(artifact, false)
    : writers.getTemplateElementWriter().getAsYamlString(artifact, false);
}
