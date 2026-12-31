import { TestBed } from '@angular/core/testing';
import { TemplateService } from './template.service';
import { TerminologyService } from './terminology.service';
import type { BranchConstraint, ControlledTermSet, OntologyConstraint } from '../models/types';

it('owns constraint recovery without a view and commits the cleared default and new constraints together', async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  service.fields.set([
    {
      id: 1,
      type: 'controlledTerms',
      name: 'Term',
      options: [],
      status: 'optional',
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'iri', iri: 'urn:term', label: 'Term' },
    },
  ]);
  vi.spyOn(TestBed.inject(TerminologyService), 'allowsDefault').mockResolvedValue(false);
  const constraints: ControlledTermSet = {
    constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease' }],
    actions: [],
  };
  const edit = service.terminologyEdits.changeConstraints(1, constraints);
  constraints.constraints.length = 0;
  expect(await edit.result).toBe('needs-clear');
  expect(service.fields()[0].controlledTermConstraints).toBeUndefined();
  const update = vi.spyOn(service.session.document, 'update');
  expect(edit.clearDefaultAndApply()).toBe(true);
  expect(update).toHaveBeenCalledTimes(1);
  expect(service.fields()[0]).toMatchObject({
    defaultValue: { kind: 'none' },
    controlledTermConstraints: { constraints: [{ ontologyId: 'DOID' }] },
  });
  expect(service.validationReport().canSave).toBe(true);
  expect(edit.clearDefaultAndApply()).toBe(false);
});

it("checks no default again when Done lists the same constraints in the dialog's order", async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  const ontology: OntologyConstraint = { sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Disease' };
  const branch: BranchConstraint = {
    sourceType: 'ontology-branch',
    sourceId: 'NCIT',
    source: 'NCIT',
    ontologyName: 'NCI Thesaurus',
    branchRootId: 'http://ncit/Root',
    branchRootName: 'Root',
    searchDepth: 0,
  };
  service.fields.set([
    {
      id: 1,
      type: 'controlledTerms',
      name: 'Term',
      options: [],
      status: 'optional',
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'iri', iri: 'urn:term', label: 'Term' },
      controlledTermConstraints: { constraints: [ontology, branch], actions: [] },
    },
  ]);
  const check = vi.spyOn(TestBed.inject(TerminologyService), 'allowsDefault').mockResolvedValue(true);
  const reordered: ControlledTermSet = { constraints: [branch, ontology], actions: [] };
  expect(await service.terminologyEdits.changeConstraints(1, reordered).result).toBe('applied');
  expect(check).not.toHaveBeenCalled();
  const deeper: ControlledTermSet = { constraints: [{ ...branch, searchDepth: 2 }, ontology], actions: [] };
  expect(await service.terminologyEdits.changeConstraints(1, deeper).result).toBe('applied');
  expect(check).toHaveBeenCalledOnce();
});

it('checks the default again when a branch operator or the inactive-term setting changes', async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  const branch: BranchConstraint = {
    sourceType: 'ontology-branch',
    sourceId: 'NCIT',
    source: 'NCIT',
    branchRootId: 'http://ncit/Root',
    branchRootName: 'Root',
    searchDepth: 0,
  };
  service.fields.set([
    {
      id: 1,
      type: 'controlledTerms',
      name: 'Term',
      options: [],
      status: 'optional',
      propertyIri: 'urn:test:value',
      allowMultiple: false,
      defaultValue: { kind: 'iri', iri: 'urn:term', label: 'Term' },
      controlledTermConstraints: { constraints: [branch], actions: [], includeInactive: true },
    },
  ]);
  const check = vi.spyOn(TestBed.inject(TerminologyService), 'allowsDefault').mockResolvedValue(true);
  const same: ControlledTermSet = { constraints: [branch], actions: [], includeInactive: true };
  expect(await service.terminologyEdits.changeConstraints(1, same).result).toBe('applied');
  expect(check).not.toHaveBeenCalled();
  // Excluding inactive terms can exclude the default.
  const active: ControlledTermSet = { constraints: [branch], actions: [] };
  expect(await service.terminologyEdits.changeConstraints(1, active).result).toBe('applied');
  expect(check).toHaveBeenCalledTimes(1);
  expect(service.fields()[0].controlledTermConstraints).not.toHaveProperty('includeInactive');
  // Excluding the root can exclude the default too.
  const narrower: ControlledTermSet = { constraints: [{ ...branch, operator: 'descendant-of' }], actions: [] };
  expect(await service.terminologyEdits.changeConstraints(1, narrower).result).toBe('applied');
  expect(check).toHaveBeenCalledTimes(2);
  expect(service.fields()[0].controlledTermConstraints?.constraints[0]).toMatchObject({ operator: 'descendant-of' });
});

it('accepts clearing the last term source as an unfinished draft and checks it again on save', async () => {
  const service = TestBed.inject(TemplateService);
  service.templateName.set('Study');
  const original: ControlledTermSet = {
    constraints: [{ sourceType: 'ontology', ontologyId: 'CL', ontologyName: 'Cell Ontology' }],
    actions: [],
  };
  service.fields.set([
    {
      id: 1,
      type: 'controlledTerms',
      name: 'Term',
      options: [],
      status: 'optional',
      propertyIri: 'urn:test:term',
      allowMultiple: false,
      defaultValue: { kind: 'none' },
      controlledTermConstraints: original,
    },
  ]);
  expect(service.validationReport().canSave).toBe(true);
  expect(await service.terminologyEdits.changeConstraints(1, { constraints: [], actions: [] }).result).toBe('applied');
  expect(service.fields()[0].controlledTermConstraints?.constraints).toEqual([]);
  expect(service.validationReport().canSave).toBe(false);
  expect(service.validationReport().issues).toEqual([
    expect.objectContaining({ setting: 'controlledTerms', tab: 'Constraints', severity: 'error' }),
  ]);
  expect(await service.terminologyEdits.changeConstraints(1, original).result).toBe('applied');
  expect(service.validationReport().canSave).toBe(true);
});
