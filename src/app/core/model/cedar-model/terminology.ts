import type { FieldBuilder } from './types';
import { ComposedCodedRules, ControlledTermConfig, ControlledTermSet } from '../../models/types';
import {
  BiboStatus,
  BioportalTermType,
  CedarBuilders,
  CedarFieldType,
  CedarWriters,
  ControlledTermActionBuilder,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermField,
  ControlledTermFieldBuilder,
  ControlledTermOntologyBuilder,
  ControlledTermValueSetBuilder,
  ControlledTermVersion,
  Iri,
  JsonNode,
  JsonSourcePolicy,
  JsonTemplateFieldReader,
  ModelCopies,
  SchemaVersion,
  TemplateField,
  ValueConstraintReference,
} from 'cedar-model-typescript-library';

let composedShell: JsonNode | null = null;

function composedFieldShell(): JsonNode {
  if (composedShell === null) {
    const empty = ModelCopies.withChanges(
      CedarBuilders.controlledTermFieldBuilder()
        .withTitle('x')
        .withDescription('')
        .withSchemaName('x')
        .withSchemaDescription('')
        .withStatus(BiboStatus.DRAFT)
        .build(),
      {
        schema_schemaVersion: SchemaVersion.EXTENDED,
        valueConstraintRef: ValueConstraintReference.of(
          'https://repo.metadatacenter.org/value-constraints/00000000-0000-4000-8000-000000000000',
          '1.0.0',
        ),
        valueConstraintResolved: true,
      },
    );
    composedShell = CedarWriters.json().getStrict().getFieldWriterForField(empty).getAsJsonNode(empty);
  }
  return JsonSourcePolicy.clone(composedShell);
}

/** Reconstruct frozen model-library `values` and `exclude` entries for a composed bound field. */
export function readComposedRules(
  composed: ComposedCodedRules,
  binding: { id: string; version: string },
): Pick<ControlledTermField['valueConstraints'], 'values' | 'exclude'> {
  const shell = composedFieldShell();
  shell['_valueConstraintRef'] = { id: binding.id, version: binding.version };
  const vc = shell['_valueConstraints'] as JsonNode;
  vc['values'] = JsonSourcePolicy.clone(composed.values) as unknown as JsonNode;
  if (composed.exclude?.length) {
    vc['exclude'] = JsonSourcePolicy.clone(composed.exclude) as unknown as JsonNode;
  }
  const field = JsonTemplateFieldReader.getStrict().readFromObject(shell).field as ControlledTermField;
  return { values: field.valueConstraints.values, exclude: field.valueConstraints.exclude };
}

export function buildControlledTermSet(builder: FieldBuilder, set: ControlledTermSet | undefined): void {
  if (!set) return;
  // Composed rules live in `values` and `exclude` on the bound field; the grouped arrays stay empty.
  if (!set.composed) {
    for (const config of set.constraints) buildControlledTerm(builder, config);
    for (const action of set.actions) {
      (builder as ControlledTermFieldBuilder).addAction(
        new ControlledTermActionBuilder()
          .withAction(action.action)
          .withTo(action.to ?? null)
          .withTermUri(new Iri(action.termUri))
          .withSourceUri(new Iri(action.sourceUri))
          .withSource(action.source)
          .withType(BioportalTermType.forJsonValue(action.type))
          .build(),
      );
    }
  }
  // Only a set that admits inactive terms says so; the model library writes nothing for false.
  if (set.includeInactive === true) (builder as ControlledTermFieldBuilder).withIncludeInactive(true);
}

function buildControlledTerm(builder: FieldBuilder, config: ControlledTermConfig | undefined): void {
  if (!config) {
    return;
  }
  /*
   * The snapshot the author pinned, given to whichever entry is being built. An
   * entry with no version resolves against the latest snapshot the terminology
   * server serves, which is what a null means here rather than an omission.
   */
  const version = config.version
    ? new ControlledTermVersion(
        config.version.id,
        config.version.effectiveDate ?? null,
        config.version.declaredVersion ?? null,
      )
    : null;
  // The real builder, rather than a hand-written shape reached through `as unknown`:
  // `ControlledTermFieldBuilder` declares all four adders, and only a controlled-term
  // field gets here.
  const controlled = builder as ControlledTermFieldBuilder;

  switch (config.sourceType) {
    case 'ontology':
      if (config.ontologyId) {
        const ontology = new ControlledTermOntologyBuilder()
          .withVersion(version)
          .withLinks(config.links ?? null)
          .withIri(config.iri ? new Iri(config.iri) : null)
          .withSourceSystem(config.sourceSystem ?? null)
          .withNumTerms(config.numTerms ?? null)
          .withAcronym(config.ontologyId)
          .withName(config.ontologyName ?? '')
          .withExclusions(config.exclusions ?? []);
        /*
         * A lookup reads the source system and the acronym, and `iri` is the ontology's canonical
         * identity. A service address is written only where a stored constraint states one, and then
         * unchanged. None is derived from the acronym.
         */
        if (config.uri) ontology.withUri(new Iri(config.uri));
        controlled.addOntology(ontology.build());
      }
      break;
    case 'ontology-branch':
      if (config.branchRootId) {
        controlled.addBranch(
          new ControlledTermBranchBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.branchRootId))
            .withSource(config.source ?? branchSourceName(config))
            .withAcronym(config.sourceId ?? '')
            .withName(config.branchRootName ?? '')
            // No depth means every level, as the terminology server and the legacy designer read it.
            // Writing 1 turned a branch without one into its root's direct subtypes on the next save.
            .withMaxDepth(config.searchDepth ?? 0)
            // No operator is written as none, which selects as `is-a` does.
            .withOperator(config.operator ?? null)
            .build(),
        );
      }
      break;
    case 'ontology-term':
      if (config.sourceId) {
        controlled.addClass(
          new ControlledTermClassBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.sourceId))
            .withSource(config.source ?? config.ontologyId ?? '')
            .withType(BioportalTermType.forJsonValue(config.termType ?? 'OntologyClass'))
            .withLabel(config.label ?? config.sourceName ?? '')
            .withPrefLabel(config.sourceName ?? '')
            .build(),
        );
      }
      break;
    case 'value-set':
      if (config.sourceId) {
        controlled.addValueSet(
          new ControlledTermValueSetBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.sourceId))
            .withNumTerms(config.numTerms ?? null)
            .withVsCollection(config.ontologyId ?? '')
            .withName(config.sourceName ?? '')
            .withExclusions(config.exclusions ?? [])
            .build(),
        );
      }
      break;
  }
}

/**
 * A new branch's ontology, as "Human Disease Ontology (DOID)". The legacy editor writes it so, as do
 * the branches production holds, and the form shows it as written. The acronym alone was shown twice.
 */
function branchSourceName(config: { readonly ontologyName?: string; readonly sourceId?: string }): string {
  const acronym = config.sourceId ?? '';
  const name = config.ontologyName?.trim() ?? '';
  return name === '' || name === acronym ? acronym : `${name} (${acronym})`;
}

/** The name inside such a source, for a branch read back. A source of any other form gives none. */
function branchOntologyName(source: string, acronym: string): string | undefined {
  const end = ` (${acronym})`;
  const name = source.endsWith(end) ? source.slice(0, -end.length).trim() : '';
  // The legacy editor wrote "undefined (DOID)" where it had no name.
  return name === '' || name === 'undefined' ? undefined : name;
}

/** The snapshot an entry names, as the designer records one. */
function versionRefOf(entry: {
  version?: { id: string; effectiveDate: string | null; declaredVersion: string | null } | null;
}) {
  const version = entry.version;
  if (!version) {
    return undefined;
  }
  return {
    id: version.id,
    effectiveDate: version.effectiveDate ?? undefined,
    declaredVersion: version.declaredVersion ?? undefined,
  };
}

/** The service address a stored ontology constraint states, and nothing where it states none. */
function serviceAddress(ontology: { readonly uri: Iri | null }): { uri?: string } {
  const uri = ontology.uri?.getValue();
  return uri ? { uri } : {};
}

export function controlledTermConstraintsOf(field: TemplateField): ControlledTermSet | undefined {
  if (field.cedarFieldType !== CedarFieldType.CONTROLLED_TERM) return undefined;
  const ct = field as ControlledTermField;
  const c = ct.valueConstraints;
  if (c.isComposed) {
    const written = CedarWriters.json()
      .getStrict()
      .getFieldWriterForField(ct)
      .getAsJsonNode(
        c.defaultValue
          ? ModelCopies.withChanges(ct, {
              valueConstraints: ModelCopies.withChanges(c, { defaultValue: null }),
            })
          : ct,
      );
    const vc = written['_valueConstraints'] as JsonNode | undefined;
    const values = Array.isArray(vc?.['values'])
      ? (JsonSourcePolicy.clone(vc['values']) as Record<string, unknown>[])
      : [];
    const exclude =
      Array.isArray(vc?.['exclude']) && vc['exclude'].length
        ? (JsonSourcePolicy.clone(vc['exclude']) as Record<string, unknown>[])
        : undefined;
    return {
      constraints: [],
      actions: [],
      ...(c.includeInactive ? { includeInactive: true } : {}),
      composed: { values, ...(exclude ? { exclude } : {}) },
    };
  }
  const common = (
    entry:
      | (typeof c.ontologies)[number]
      | (typeof c.branches)[number]
      | (typeof c.classes)[number]
      | (typeof c.valueSets)[number],
  ) => ({
    iri: entry.iri?.getValue() ?? undefined,
    sourceSystem: entry.sourceSystem ?? undefined,
    version: versionRefOf(entry),
    links: entry.links ? { ...entry.links } : undefined,
  });
  return {
    constraints: [
      ...c.ontologies.map((o): ControlledTermConfig => ({
        ...common(o),
        sourceType: 'ontology',
        ...serviceAddress(o),
        sourceId: o.acronym,
        ontologyId: o.acronym,
        ontologyName: o.name,
        numTerms: o.numTerms,
        ...(o.exclusions.length ? { exclusions: [...o.exclusions] } : {}),
      })),
      ...c.branches.map((b): ControlledTermConfig => ({
        ...common(b),
        sourceType: 'ontology-branch',
        sourceId: b.acronym,
        source: b.source,
        ontologyName: branchOntologyName(b.source, b.acronym),
        branchRootId: b.uri.getValue() ?? '',
        branchRootName: b.name,
        searchDepth: b.maxDepth,
        ...(b.operator === null ? {} : { operator: b.operator }),
      })),
      ...c.classes.map((t): ControlledTermConfig => ({
        ...common(t),
        sourceType: 'ontology-term',
        sourceId: t.uri.getValue() ?? '',
        ontologyId: t.source,
        source: t.source,
        label: t.label,
        sourceName: t.prefLabel,
        termType: t.type.getJsonValue() as 'OntologyClass' | 'Value',
      })),
      ...c.valueSets.map((v): ControlledTermConfig => ({
        ...common(v),
        sourceType: 'value-set',
        sourceId: v.uri.getValue() ?? '',
        ontologyId: v.vsCollection,
        sourceName: v.name,
        numTerms: v.numTerms,
        ...(v.exclusions.length ? { exclusions: [...v.exclusions] } : {}),
      })),
    ],
    actions: c.actions.map((a) => ({
      action: a.action,
      termUri: a.termUri.getValue() ?? '',
      sourceUri: a.sourceUri.getValue() ?? '',
      source: a.source,
      type: a.type.getJsonValue() as 'OntologyClass' | 'Value',
      ...(a.to === null ? {} : { to: a.to }),
    })),
    ...(c.includeInactive ? { includeInactive: true } : {}),
  };
}
