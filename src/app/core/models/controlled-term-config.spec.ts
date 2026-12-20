/**
 * What the constraint union forbids.
 *
 * A type change needs proving like any other, and the proof of a type is that the
 * wrong code no longer compiles. `@ts-expect-error` is what makes that checkable: each
 * one fails the build if the error it claims does not happen, so this file goes red
 * both if the union is loosened back into a bag and if someone quietly deletes a
 * variant's required field.
 *
 * The runtime assertions beside them are the other half. The shape crosses to
 * `<cedar-embeddable-term-picker>` through its `constraintSet` input, so narrowing the type must
 * not have changed what is actually sent: the same keys, on the same variants, with the
 * same values.
 */
import { describe, expect, it } from 'vitest';
import {
  BranchConstraint,
  ClassConstraint,
  ControlledTermConfig,
  ControlledTermSet,
  OntologyConstraint,
  ValueSetConstraint,
} from './types';

describe('the constraint union', () => {
  it('will not let a branch be built without its root', () => {
    // @ts-expect-error a branch is its root term and its descendants, so the root is not optional
    const missing: BranchConstraint = { sourceType: 'ontology-branch', sourceId: 'DOID' };
    expect(missing.sourceType).toBe('ontology-branch');
  });

  it('will not let an ontology be built without its acronym', () => {
    // @ts-expect-error the acronym is the ontology's identity in a CEDAR constraint
    const missing: OntologyConstraint = { sourceType: 'ontology', ontologyName: 'Human Disease Ontology' };
    expect(missing.sourceType).toBe('ontology');
  });

  it('will not let a term or a value set be built without its IRI', () => {
    // @ts-expect-error a term constraint is the term's IRI
    const term: ClassConstraint = { sourceType: 'ontology-term', label: 'melanoma' };
    // @ts-expect-error a value-set constraint is the value set's IRI
    const set: ValueSetConstraint = { sourceType: 'value-set', sourceName: 'A list' };
    expect([term.sourceType, set.sourceType]).toEqual(['ontology-term', 'value-set']);
  });

  /** Each constraint kind exposes only its own properties, preventing cross-kind field access. */
  it('will not let one kind be read as another', () => {
    const term: ControlledTermConfig = { sourceType: 'ontology-term', sourceId: 'urn:melanoma' };
    // @ts-expect-error a term has no branch root
    expect(term.branchRootId).toBeUndefined();
    // @ts-expect-error a term has no search depth
    expect(term.searchDepth).toBeUndefined();
  });

  it('takes only the three branch operators, and only on a branch', () => {
    const operators: BranchConstraint[] = (['is-a', 'descendant-of', 'descendant-leaf'] as const).map((operator) => ({
      sourceType: 'ontology-branch',
      branchRootId: 'urn:disease',
      operator,
    }));
    const misspelled: BranchConstraint = {
      sourceType: 'ontology-branch',
      branchRootId: 'urn:disease',
      // @ts-expect-error a branch selects with one of three operators, spelled exactly
      operator: 'child-of',
    };
    // @ts-expect-error an operator selects beneath a root, so only a branch has one
    const onAnOntology: OntologyConstraint = { sourceType: 'ontology', ontologyId: 'DOID', operator: 'is-a' };

    expect(operators.map((branch) => branch.operator)).toEqual(['is-a', 'descendant-of', 'descendant-leaf']);
    expect([misspelled.operator, onAnOntology.sourceType]).toEqual(['child-of', 'ontology']);
  });

  it('says whether a set admits inactive terms with a boolean, or not at all', () => {
    const admitting: ControlledTermSet = { constraints: [], actions: [], includeInactive: true };
    const silent: ControlledTermSet = { constraints: [], actions: [] };
    // @ts-expect-error includeInactive is a boolean, not its spelling
    const spelled: ControlledTermSet = { constraints: [], actions: [], includeInactive: 'true' };

    expect([admitting.includeInactive, silent.includeInactive, spelled.includeInactive]).toEqual([
      true,
      undefined,
      'true',
    ]);
  });

  it('reads the fields of whichever variant it has been narrowed to', () => {
    const constraints: ControlledTermConfig[] = [
      { sourceType: 'ontology', ontologyId: 'DOID' },
      { sourceType: 'ontology-branch', branchRootId: 'urn:disease', sourceId: 'DOID', searchDepth: 3 },
    ];
    const depths = constraints.flatMap((constraint) =>
      constraint.sourceType === 'ontology-branch' ? [constraint.searchDepth] : [],
    );

    expect(depths).toEqual([3]);
  });

  /**
   * `PublishedConfig` mirrors `ControlledTermConfig` from
   * `cedar-embeddable-value-constraint-designer/src/app/search/constraint-set.ts` — mirrored rather than
   * imported because CED loads the picker as a script and does not depend on its package.
   * Mutual assignability catches contract drift between the two definitions.
   */
  it('matches the contract the picker publishes', () => {
    // What every kind records about its source and the release it pins.
    type PublishedCommon = {
      links?: { readonly landingPage?: string; readonly icon?: string };
      iri?: string;
      sourceSystem?: string;
      version?: { id: string; effectiveDate?: string; declaredVersion?: string };
    };
    type PublishedConfig = PublishedCommon &
      (
        | {
            sourceType: 'ontology';
            ontologyId: string;
            ontologyName?: string;
            uri?: string;
            sourceId?: string;
            numTerms?: number | null;
          }
        | {
            sourceType: 'ontology-branch';
            branchRootId: string;
            branchRootName?: string;
            sourceId?: string;
            source?: string;
            ontologyName?: string;
            searchDepth?: number;
            operator?: 'is-a' | 'descendant-of' | 'descendant-leaf';
          }
        | {
            sourceType: 'ontology-term';
            sourceId: string;
            label?: string;
            sourceName?: string;
            ontologyId?: string;
            ontologyName?: string;
            source?: string;
            termType?: 'OntologyClass' | 'Value';
          }
        | {
            sourceType: 'value-set';
            sourceId: string;
            sourceName?: string;
            ontologyId?: string;
            ontologyName?: string;
            numTerms?: number | null;
          }
      );

    const ours: ControlledTermConfig[] = [
      {
        sourceType: 'ontology',
        ontologyId: 'DOID',
        ontologyName: 'Human Disease Ontology',
        iri: 'http://purl.obolibrary.org/obo/doid',
        sourceSystem: 'bioportal',
        links: { landingPage: 'https://example.org/doid' },
        version: { id: 'hash', effectiveDate: '2026-11-01', declaredVersion: '2026-11-01' },
      },
      {
        sourceType: 'ontology-branch',
        branchRootId: 'urn:disease',
        sourceId: 'DOID',
        searchDepth: 2,
        operator: 'descendant-leaf',
      },
      { sourceType: 'ontology-term', sourceId: 'urn:melanoma', label: 'melanoma' },
      { sourceType: 'value-set', sourceId: 'urn:list', sourceName: 'A list' },
    ];
    // Assignable both ways: neither side accepts a constraint the other would refuse.
    const asPublished: PublishedConfig[] = ours;
    const asOurs: ControlledTermConfig[] = asPublished;

    expect(asOurs.map((constraint) => constraint.sourceType)).toEqual([
      'ontology',
      'ontology-branch',
      'ontology-term',
      'value-set',
    ]);

    // The set itself: the picker publishes whether it admits inactive terms beside the constraints.
    type PublishedSet = {
      constraints: PublishedConfig[];
      actions: ControlledTermSet['actions'];
      includeInactive?: boolean;
    };
    const ourSet: ControlledTermSet = { constraints: ours, actions: [], includeInactive: true };
    const setAsPublished: PublishedSet = ourSet;
    const setAsOurs: ControlledTermSet = setAsPublished;
    expect(setAsOurs.includeInactive).toBe(true);
  });

  /** The wire shape is the picker's, so narrowing must not have added or renamed a key. */
  it('sends the keys the picker publishes, and no others', () => {
    const branch: BranchConstraint = {
      sourceType: 'ontology-branch',
      branchRootId: 'urn:disease',
      branchRootName: 'disease',
      sourceId: 'DOID',
      source: 'DOID',
      ontologyName: 'Human Disease Ontology',
      searchDepth: 3,
      operator: 'descendant-of',
      iri: 'urn:doid',
      sourceSystem: 'bioportal',
      version: { id: 'hash' },
      links: { landingPage: 'https://example.org/disease' },
    };
    const published = new Set([
      'sourceType',
      'links',
      'uri',
      'iri',
      'sourceSystem',
      'source',
      'label',
      'termType',
      'numTerms',
      'sourceId',
      'sourceName',
      'ontologyId',
      'ontologyName',
      'branchRootId',
      'branchRootName',
      'searchDepth',
      'operator',
      'version',
    ]);

    expect(Object.keys(branch).filter((key) => !published.has(key))).toEqual([]);
  });
});
