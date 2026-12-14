import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlledTermConfigComponent } from './controlled-term-config.component';
import { FieldCardComponent } from '../field-card/field-card.component';
import { TemplateService } from '../../core/services/template.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { buildContainer, templateToJson } from '../../core/model/cedar-template';
import type { ControlledTermSet, Field } from '../../core/models/types';

interface RecordedRequest {
  url: string;
  body: Record<string, unknown>;
  signal: AbortSignal | undefined;
}

interface DeferredResponse {
  readonly request: RecordedRequest;
  resolve(response: Response): void;
  reject(error: unknown): void;
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function controlledField(overrides: Partial<Field> = {}): Field {
  return {
    id: 1,
    atId: 'https://repo.example.org/template-fields/f1',
    name: 'Cell type secret field name',
    helpText: 'Private authoring help description',
    displayLabel: 'Shown label',
    displayDescription: 'Shown description',
    type: 'controlledTerms',
    status: 'optional',
    options: [],
    allowMultiple: false,
    defaultValue: { kind: 'none' },
    controlledTermConstraints: {
      constraints: [
        {
          sourceType: 'ontology-branch',
          sourceId: 'CL',
          source: 'Cell Ontology',
          branchRootId: 'http://purl.obolibrary.org/obo/CL_0000066',
          branchRootName: 'epithelial cell',
          searchDepth: 1,
          version: { id: 'sha256:cl-v1', effectiveDate: '2026-07-01', declaredVersion: 'CL 2026-07' },
        },
      ],
      actions: [
        {
          action: 'delete',
          termUri: 'http://purl.obolibrary.org/obo/CL_0000067',
          sourceUri: 'http://purl.obolibrary.org/obo/CL_0000066',
          source: 'CL',
          type: 'OntologyClass',
        },
      ],
    },
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('ControlledTermConfigComponent preview choices', () => {
  const originalFetch = globalThis.fetch;
  let service: TemplateService;
  let terminology: TerminologyService;
  let i18n: CedLanguageService;
  let requests: RecordedRequest[];

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
    terminology = TestBed.inject(TerminologyService);
    i18n = TestBed.inject(CedLanguageService);
    i18n.setLanguage('en');
    terminology.configure({ terminologyBaseUrl: 'https://term.example/' });
    service.templateName.set('Study');
    requests = [];
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mockFetch(handler: (request: RecordedRequest) => Promise<Response> | Response): void {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const record: RecordedRequest = {
        url: String(input),
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        signal: init?.signal ?? undefined,
      };
      requests.push(record);
      return handler(record);
    }) as typeof fetch;
  }

  function createHost(field: Field): ComponentFixture<ControlledTermConfigComponent> {
    service.fields.set([field]);
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    fixture.componentRef.setInput('field', field);
    fixture.detectChanges();
    return fixture;
  }

  function toggleButton(fixture: ComponentFixture<unknown>): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('.preview-toggle');
  }

  it('starts collapsed with zero eager requests and leaves the saved template byte-identical through the real FieldCard parent flow', async () => {
    mockFetch((req) => {
      if (req.url.includes('/bioportal/integrated-search')) {
        const vc = req.body['valueConstraints'] as { classes: unknown[] };
        return jsonResponse(
          vc.classes.length
            ? {
                totalCount: 2,
                currentOffset: 0,
                collection: [
                  { '@id': 'http://purl.obolibrary.org/obo/CL_0000066', prefLabel: 'epithelial cell', source: 'CL' },
                  {
                    '@id': 'http://purl.obolibrary.org/obo/CL_0000068',
                    prefLabel: 'duct epithelial cell',
                    source: 'CL',
                  },
                ],
              }
            : {
                totalCount: 1,
                currentOffset: 0,
                collection: [
                  {
                    '@id': 'http://purl.obolibrary.org/obo/CL_0000068',
                    prefLabel: 'duct epithelial cell',
                    source: 'CL',
                  },
                ],
              },
        );
      }
      return jsonResponse({
        iri: req.body['termIri'],
        status: 'passed',
        code: 'controlledTermVerified',
        message: 'Permitted.',
      });
    });

    const field = controlledField();
    service.fields.set([field]);
    const beforeJson = JSON.stringify(templateToJson(buildContainer(service.document())));
    const beforeSelected = service.selectedField();

    // Actual parent flow: FieldCard -> FieldSettings -> ControlledTermConfig (no Workbench slot present).
    const cardFixture = TestBed.createComponent(FieldCardComponent);
    cardFixture.componentRef.setInput('field', field);
    cardFixture.detectChanges();

    expect(cardFixture.nativeElement.querySelector('app-value-set-workbench')).toBeNull();
    const settingsToggle = cardFixture.nativeElement.querySelector('.settings-toggle') as HTMLButtonElement;
    settingsToggle.click();
    cardFixture.detectChanges();

    const tabs = [...cardFixture.nativeElement.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    const constraintsTab = tabs.find((tab) => tab.textContent?.trim() === 'Constraints');
    expect(constraintsTab).toBeTruthy();
    constraintsTab!.click();
    cardFixture.detectChanges();

    // Collapsed by default -> zero preview HTTP requests!
    const disclosure = toggleButton(cardFixture);
    expect(disclosure).not.toBeNull();
    expect(disclosure!.getAttribute('aria-expanded')).toBe('false');
    expect(requests).toHaveLength(0);

    // Expand -> 1 bounded integrated-search request, zero field labels/descriptions leaked.
    disclosure!.click();
    cardFixture.detectChanges();
    await flushMicrotasks();
    cardFixture.detectChanges();

    expect(disclosure!.getAttribute('aria-expanded')).toBe('true');
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://term.example/bioportal/integrated-search?lang=en');
    expect(JSON.stringify(requests[0].body)).not.toContain('Cell type secret field name');
    expect(JSON.stringify(requests[0].body)).not.toContain('Private authoring help description');
    expect(cardFixture.nativeElement.textContent).toContain('duct epithelial cell');
    expect(cardFixture.nativeElement.textContent).toContain('CL 2026-07');

    // Toggle in-memory branch+root comparison -> 1 alternative integrated-search request with root added as class.
    const compareCheckbox = cardFixture.nativeElement.querySelector(
      '.preview-compare-toggle input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(compareCheckbox).not.toBeNull();
    compareCheckbox.click();
    cardFixture.detectChanges();
    await flushMicrotasks();
    cardFixture.detectChanges();

    expect(requests).toHaveLength(2);
    const altVc = requests[1].body['valueConstraints'] as {
      branches: Array<{ maxDepth: number; version: { id: string } }>;
      classes: Array<{ uri: string; source: string; version: { id: string } }>;
      actions: unknown[];
    };
    expect(altVc.branches[0].maxDepth).toBe(1);
    expect(altVc.branches[0].version.id).toBe('sha256:cl-v1');
    expect(altVc.classes).toHaveLength(1);
    expect(altVc.classes[0]).toMatchObject({
      uri: 'http://purl.obolibrary.org/obo/CL_0000066',
      source: 'CL',
      version: { id: 'sha256:cl-v1' },
    });
    expect(altVc.actions).toHaveLength(1);
    expect(cardFixture.nativeElement.textContent).toContain('epithelial cell');

    // Saved template is byte-identical, selection unchanged, no settings errors added.
    const afterJson = JSON.stringify(templateToJson(buildContainer(service.document())));
    expect(afterJson).toBe(beforeJson);
    expect(service.selectedField()).toBe(beforeSelected);
    expect(service.settingError(field.id, 'controlledTerms')).toBeNull();
  });

  it('distinguishes branch root listing omission vs exact verification acceptance, action exclusion, and invalid default', async () => {
    mockFetch((req) => {
      if (req.url.includes('/bioportal/integrated-search')) {
        return jsonResponse({
          totalCount: 1,
          currentOffset: 0,
          collection: [
            { '@id': 'http://purl.obolibrary.org/obo/CL_0000068', prefLabel: 'duct epithelial cell', source: 'CL' },
          ],
        });
      }
      const iri = String(req.body['termIri']);
      if (iri === 'http://purl.obolibrary.org/obo/CL_0000066') {
        return jsonResponse({
          iri,
          status: 'passed',
          code: 'controlledTermVerified',
          message: 'Permitted.',
        });
      }
      if (iri === 'http://purl.obolibrary.org/obo/CL_0000067') {
        return jsonResponse({
          iri,
          status: 'failed',
          code: 'controlledTermMembership',
          message: "The identifier is excluded by the field's actions.",
        });
      }
      return jsonResponse({
        iri,
        status: 'failed',
        code: 'controlledTermMembership',
        message: 'Outside constraints.',
      });
    });

    // Coded default is the branch root itself!
    const field = controlledField({
      defaultValue: {
        kind: 'iri',
        iri: 'http://purl.obolibrary.org/obo/CL_0000066',
        label: 'epithelial cell',
      },
    });
    const fixture = createHost(field);
    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    // 1 integrated-search + 1 validate-term for coded default.
    expect(requests).toHaveLength(2);
    const defaultSection = fixture.nativeElement.querySelector('[data-preview-section="default"]') as HTMLElement;
    expect(defaultSection.textContent).toContain('Allowed');
    expect(defaultSection.textContent).toContain('Permitted by exact verification.');

    // Check action-excluded example IRI.
    const exampleInput = fixture.nativeElement.querySelector('input[name="previewExampleIri"]') as HTMLInputElement;
    exampleInput.value = 'http://purl.obolibrary.org/obo/CL_0000067';
    exampleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.preview-check-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    const exampleSection = fixture.nativeElement.querySelector('[data-preview-section="example"]') as HTMLElement;
    expect(exampleSection.textContent).toContain('Excluded');
    expect(exampleSection.textContent).toContain('delete action');

    // Malformed example IRI triggers 0 network calls and reports Unresolved.
    const countBeforeInvalid = requests.length;
    exampleInput.value = 'not an iri';
    exampleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.preview-check-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(requests).toHaveLength(countBeforeInvalid);
    expect(exampleSection.textContent).toContain('Unresolved');
    expect(exampleSection.textContent).toContain('valid absolute IRI');

    // Invalid (disallowed) coded default reports Excluded without mutating the field default.
    const invalidDefaultField = controlledField({
      defaultValue: { kind: 'iri', iri: 'http://purl.obolibrary.org/obo/DOID_999', label: 'Outside term' },
    });
    fixture.componentRef.setInput('field', invalidDefaultField);
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();
    expect(defaultSection.textContent).toContain('Excluded');
    expect(defaultSection.textContent).toContain('Outside permitted constraints.');
  });

  it('handles union with mixed pins, value set, zero and capped counts, and omits ambiguous single-branch compare', async () => {
    let pageCalls = 0;
    mockFetch(() => {
      pageCalls++;
      if (pageCalls === 1) {
        return jsonResponse({
          totalCount: 1000,
          countCapped: true,
          currentOffset: 0,
          collection: Array.from({ length: 10 }, (_, idx) => ({
            '@id': `https://example.org/term/${idx}`,
            prefLabel: `Term ${idx}`,
            source: idx % 2 === 0 ? 'DOID' : 'CEDARVS',
          })),
        });
      }
      if (pageCalls === 2) {
        return jsonResponse({
          totalCount: 1000,
          countCapped: true,
          currentOffset: 10,
          collection: [{ '@id': 'https://example.org/term/10', prefLabel: 'Term 10', source: 'CEDARVS' }],
        });
      }
      return jsonResponse({ totalCount: 0, currentOffset: 0, collection: [] });
    });

    const unionField = controlledField({
      controlledTermConstraints: {
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Human Disease Ontology',
            version: { id: 'sha256:doid', declaredVersion: 'DOID 2026' },
          },
          {
            sourceType: 'value-set',
            sourceId: 'https://example.org/vs/severity',
            sourceName: 'Severity',
            ontologyId: 'CEDARVS',
          },
        ],
        actions: [],
      },
    });
    const fixture = createHost(unionField);
    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    // Mixed pins shown, NO single-branch root toggle offered on a union.
    expect(fixture.nativeElement.textContent).toContain('Mixed pins and latest');
    expect(fixture.nativeElement.querySelector('.preview-compare-toggle')).toBeNull();
    // Capped count never claims exhaustive distinct count.
    expect(fixture.nativeElement.textContent).toContain('count capped; not exhaustive');
    expect(fixture.nativeElement.textContent).not.toContain('distinct');

    // Pagination Next moves to offset 10.
    const nextButton = [...fixture.nativeElement.querySelectorAll('.preview-pager button')].find(
      (btn: Element) => btn.textContent?.trim() === 'Next',
    ) as HTMLButtonElement;
    nextButton.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();
    expect(requests[1].body['offset']).toBe(10);
    expect(fixture.nativeElement.textContent).toContain('Term 10');

    // Zero returned entries shows honest non-proof note.
    vi.useFakeTimers();
    const searchInput = fixture.nativeElement.querySelector('input[name="previewSearch"]') as HTMLInputElement;
    searchInput.value = 'no-match';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(250);
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('do not prove whether an IRI is allowed or excluded');
  });

  it('previews simple explicit lists locally with zero network requests and keeps pinned lists server-checked', async () => {
    mockFetch((req) => {
      if (req.url.includes('/bioportal/integrated-search')) {
        return jsonResponse({ errorKey: 'pinnedVersionUnavailable', message: 'Pinned release absent' }, 422);
      }
      return jsonResponse({
        iri: req.body['termIri'],
        status: 'passed',
        code: 'controlledTermVerified',
        message: 'ok',
      });
    });

    terminology.configure({});
    const explicitField = controlledField({
      controlledTermConstraints: {
        constraints: [
          { sourceType: 'ontology-term', sourceId: 'urn:opt:b', sourceName: 'Beta', ontologyId: 'LOCAL' },
          { sourceType: 'ontology-term', sourceId: 'urn:opt:a', sourceName: 'Alpha', ontologyId: 'LOCAL' },
        ],
        actions: [],
      },
    });
    const fixture = createHost(explicitField);
    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(requests).toHaveLength(0);
    const items = [...fixture.nativeElement.querySelectorAll('.preview-item-label')].map((el: Element) =>
      el.textContent?.trim(),
    );
    expect(items).toEqual(['Alpha', 'Beta']);
    expect(fixture.nativeElement.textContent).toContain('Explicit list (local preview)');

    // Local filter works instantly without network.
    const searchInput = fixture.nativeElement.querySelector('input[name="previewSearch"]') as HTMLInputElement;
    searchInput.value = 'bet';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(requests).toHaveLength(0);
    expect(fixture.nativeElement.querySelectorAll('.preview-item-label')).toHaveLength(1);

    // Offline exact check for listed term reports Unresolved (vocabulary existence not verified), not Allowed.
    const exampleInput = fixture.nativeElement.querySelector('input[name="previewExampleIri"]') as HTMLInputElement;
    exampleInput.value = 'urn:opt:a';
    exampleInput.dispatchEvent(new Event('input'));
    (fixture.nativeElement.querySelector('.preview-check-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(requests).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('[data-preview-section="example"]')!.textContent).toContain(
      'Unresolved',
    );

    // Pinned explicit list with configured endpoint MUST consult server and report 422 pinnedVersionUnavailable.
    terminology.configure({ terminologyBaseUrl: 'https://term.example/' });
    const pinnedExplicit = controlledField({
      controlledTermConstraints: {
        constraints: [
          {
            sourceType: 'ontology-term',
            sourceId: 'urn:opt:a',
            sourceName: 'Alpha',
            ontologyId: 'LOCAL',
            version: { id: 'sha256:missing-pin' },
          },
        ],
        actions: [],
      },
    });
    fixture.componentRef.setInput('field', pinnedExplicit);
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(requests).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Unresolved');
    expect(fixture.nativeElement.textContent).toContain('did not fall back to latest');
  });

  it('cancels in-flight requests and discards late replies across rapid reopen, endpoint/language/constraint change, typing and destroy', async () => {
    const pending: DeferredResponse[] = [];
    mockFetch((req) => {
      return new Promise<Response>((resolve, reject) => {
        pending.push({ request: req, resolve, reject });
      });
    });

    const field = controlledField();
    const fixture = createHost(field);

    // Rapid reopen: expand -> collapse -> expand.
    toggleButton(fixture)!.click();
    fixture.detectChanges();
    expect(pending).toHaveLength(1);
    const firstSignal = pending[0].request.signal!;
    expect(firstSignal.aborted).toBe(false);

    toggleButton(fixture)!.click();
    fixture.detectChanges();
    expect(firstSignal.aborted).toBe(true);

    toggleButton(fixture)!.click();
    fixture.detectChanges();
    expect(pending).toHaveLength(2);
    const secondSignal = pending[1].request.signal!;

    // Late reply for generation 1 is discarded cleanly.
    pending[0].resolve(jsonResponse({ totalCount: 1, collection: [{ '@id': 'urn:stale', prefLabel: 'Stale item' }] }));
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Stale item');

    // Endpoint change aborts generation 2 and starts generation 3 on new base URL.
    terminology.configure({ terminologyBaseUrl: 'https://term-v2.example/' });
    fixture.detectChanges();
    expect(secondSignal.aborted).toBe(true);
    expect(pending).toHaveLength(3);
    expect(pending[2].request.url).toBe('https://term-v2.example/bioportal/integrated-search?lang=en');

    // Language change aborts generation 3 and sends ?lang=hu.
    i18n.setLanguage('hu');
    fixture.detectChanges();
    expect(pending[2].request.signal!.aborted).toBe(true);
    expect(pending).toHaveLength(4);
    expect(pending[3].request.url).toBe('https://term-v2.example/bioportal/integrated-search?lang=hu');

    // Resolve current generation 4 -> renders!
    pending[3].resolve(jsonResponse({ totalCount: 1, collection: [{ '@id': 'urn:fresh', prefLabel: 'Friss elem' }] }));
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Friss elem');

    // Start an example check, then type -> aborts in-flight example check and clears verdict!
    const exampleInput = fixture.nativeElement.querySelector('input[name="previewExampleIri"]') as HTMLInputElement;
    exampleInput.value = 'urn:check:1';
    exampleInput.dispatchEvent(new Event('input'));
    (fixture.nativeElement.querySelector('.preview-check-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(pending).toHaveLength(5);
    const exampleSignal = pending[4].request.signal!;
    expect(exampleSignal.aborted).toBe(false);

    exampleInput.value = 'urn:check:12';
    exampleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(exampleSignal.aborted).toBe(true);

    // Late reply for aborted example check does not reappear.
    pending[4].resolve(
      jsonResponse({ iri: 'urn:check:1', status: 'passed', code: 'controlledTermVerified', message: 'ok' }),
    );
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-preview-section="example"] .preview-verdict')).toBeNull();

    // Constraint change starts a new request; destroy aborts it cleanly without throwing.
    const updatedConstraints: ControlledTermSet = {
      constraints: [{ sourceType: 'ontology', ontologyId: 'NCIT', ontologyName: 'NCI Thesaurus' }],
      actions: [],
    };
    fixture.componentRef.setInput('field', controlledField({ controlledTermConstraints: updatedConstraints }));
    fixture.detectChanges();
    expect(pending).toHaveLength(6);
    const finalSignal = pending[5].request.signal!;
    expect(finalSignal.aborted).toBe(false);

    fixture.destroy();
    expect(finalSignal.aborted).toBe(true);
    pending[5].resolve(
      jsonResponse({ totalCount: 1, collection: [{ '@id': 'urn:after-destroy', prefLabel: 'Ghost' }] }),
    );
    await flushMicrotasks();
  });

  it('fails quietly on missing network while keeping Edit available and recovers on retry', async () => {
    let fail = true;
    mockFetch(() => {
      if (fail) return Promise.reject(new TypeError('Failed to fetch'));
      return jsonResponse({ totalCount: 1, collection: [{ '@id': 'urn:recovered', prefLabel: 'Recovered' }] });
    });

    const field = controlledField();
    const fixture = createHost(field);
    fixture.componentInstance.pickerAvailable.set(true);
    fixture.detectChanges();

    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Unavailable');
    expect(fixture.nativeElement.textContent).toContain('Constraint editing remains available.');
    // No settings error registered on TemplateService.
    expect(service.settingError(field.id, 'controlledTerms')).toBeNull();
    // Edit button stays enabled and usable.
    const editBtn = fixture.nativeElement.querySelector('.constraint-summary button') as HTMLButtonElement;
    expect(editBtn.disabled).toBe(false);

    fail = false;
    const retryBtn = [...fixture.nativeElement.querySelectorAll('[data-preview-section="sample"] button')].find(
      (btn: Element) => btn.textContent?.trim() === 'Retry',
    ) as HTMLButtonElement;
    retryBtn.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Recovered');
  });

  it('collapses preview when template resets or field changes, and keeps preview steady on unrelated edits', async () => {
    mockFetch(() => jsonResponse({ totalCount: 0, collection: [] }));
    const field1 = controlledField();
    const field2 = controlledField({ id: 2, atId: 'https://repo.example.org/template-fields/f2' });
    service.fields.set([field1, field2]);
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    fixture.componentRef.setInput('field', field1);
    fixture.detectChanges();

    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.componentInstance.previewOpen()).toBe(true);
    expect(requests).toHaveLength(1);

    // Unrelated edits (renaming or updating help text) do not drop preview or trigger duplicate fetches.
    fixture.componentRef.setInput('field', { ...field1, name: 'Renamed field', helpText: 'Updated help' });
    fixture.detectChanges();
    await flushMicrotasks();
    expect(fixture.componentInstance.previewOpen()).toBe(true);
    expect(requests).toHaveLength(1);

    // Switching to another field id collapses preview.
    fixture.componentRef.setInput('field', field2);
    fixture.detectChanges();
    expect(fixture.componentInstance.previewOpen()).toBe(false);

    // Reopen on field2, then reset template -> collapses preview.
    toggleButton(fixture)!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.previewOpen()).toBe(true);

    service.resetTemplate();
    fixture.detectChanges();
    expect(fixture.componentInstance.previewOpen()).toBe(false);
  });

  it('reports unconfigured endpoint and unresolved 404 branch roots cleanly with zero eager or unconfigured requests', async () => {
    mockFetch(() => jsonResponse({ message: 'Branch root absent' }, 404));

    terminology.configure({});
    const field = controlledField({
      defaultValue: { kind: 'iri', iri: 'http://purl.obolibrary.org/obo/CL_0000066', label: 'epithelial cell' },
    });
    const fixture = createHost(field);

    toggleButton(fixture)!.click();
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(requests).toHaveLength(0);
    expect(fixture.nativeElement.textContent).toContain('No terminology endpoint is configured.');
    expect(fixture.nativeElement.querySelector('[data-preview-section="default"]')!.textContent).toContain(
      'Unavailable',
    );

    // Configuring an endpoint starts a fetch; 404 renders Unresolved.
    terminology.configure({ terminologyBaseUrl: 'https://term.example/' });
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(requests.length).toBeGreaterThanOrEqual(1);
    expect(fixture.nativeElement.querySelector('[data-preview-section="sample"]')!.textContent).toContain('Unresolved');
    expect(fixture.nativeElement.querySelector('[data-preview-section="sample"]')!.textContent).toContain(
      'Branch root or value set could not be resolved.',
    );
  });
});
