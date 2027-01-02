import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TemplateService } from '../../core/services/template.service';
import { FieldLibraryService } from '../../core/services/field-library.service';
import { TerminologyService } from '../../core/services/terminology.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { DesignerConfigService } from '../../core/services/designer-config.service';
import { provideCedTranslations } from '../../i18n/i18n';
import { ValueConstraintBindingComponent } from './value-constraint-binding.component';
import { CedJsonObject, CedValueConstraintSummary } from '../../ced-public-api';
import type { Field } from '../../core/models/types';
import { boundRuleSummary, clearIdentityCache } from './value-constraint-identity';

describe('ValueConstraintBindingComponent & TemplateService binding', () => {
  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        ...provideCedTranslations(),
        FieldLibraryService,
        TemplateService,
        TerminologyService,
        PreferencesService,
        DesignerConfigService,
      ],
    });
    const service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
    service.addField('text', 0);
    const field = service.fields()[0];
    return { service, field };
  };

  const publishedTextVc = (overrides?: {
    version?: string;
    status?: 'bibo:draft' | 'bibo:published';
    minLength?: number;
  }): CedJsonObject => ({
    '@id': 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
    '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
    'schema:schemaVersion': '1.7.0',
    'schema:name': 'Specimen code',
    'schema:description': '',
    'pav:version': overrides?.version ?? '1.0.0',
    'bibo:status': overrides?.status ?? 'bibo:published',
    _valueConstraints: {
      datatype: 'xsd:string',
      minLength: overrides?.minLength ?? 4,
      maxLength: 10,
      regex: '^SP-[0-9]+$',
    },
  });

  it('binds a published value constraint, enforces default compatibility, rebinds, and detaches cleanly', () => {
    const { service, field } = setup();
    service.updateDefaultValue(field.id, { kind: 'literal', value: 'bad' });

    const vc1 = publishedTextVc();
    const blocked = service.bindValueConstraint(field.id, vc1);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe('incompatible-default');

    const bound = service.bindValueConstraint(field.id, vc1, { clearDefault: true });
    expect(bound.ok).toBe(true);
    const afterBind = service.fields()[0];
    expect(afterBind.valueConstraintBinding).toMatchObject({
      id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
      version: '1.0.0',
      name: 'Specimen code',
    });
    expect(afterBind.textConstraints?.minLength).toBe(4);
    expect(afterBind.defaultValue).toEqual({ kind: 'none' });
    expect(service.hasDetachedBindings()).toBe(false);

    // Rebind to v2.0.0
    const vc2 = publishedTextVc({ version: '2.0.0', minLength: 5 });
    expect(service.bindValueConstraint(field.id, vc2).ok).toBe(true);
    expect(service.fields()[0].valueConstraintBinding?.version).toBe('2.0.0');
    expect(service.fields()[0].textConstraints?.minLength).toBe(5);

    // Detach unlocks rules and marks hasDetachedBindings
    expect(service.detachValueConstraint(field.id)).toBe(true);
    expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    expect(service.fields()[0].textConstraints?.minLength).toBe(5);
    expect(service.hasDetachedBindings()).toBe(true);
  });

  it('rejects draft or incompatible datatype value constraints', () => {
    const { service, field } = setup();
    const draftVc = publishedTextVc({ status: 'bibo:draft' });
    const draftResult = service.bindValueConstraint(field.id, draftVc);
    expect(draftResult.ok).toBe(false);

    const numericVc: CedJsonObject = {
      '@id': 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Age',
      'schema:description': '',
      'pav:version': '1.0.0',
      'bibo:status': 'bibo:published',
      _valueConstraints: {
        datatype: 'xsd:decimal',
      },
    };
    const typeResult = service.bindValueConstraint(field.id, numericVc);
    expect(typeResult.ok).toBe(false);
    if (!typeResult.ok) expect(typeResult.reason).toBe('incompatible-type');
  });

  const vcId = 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111';

  const render = (service: TemplateService) => {
    const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    return fixture;
  };
  const settle = async (fixture: ReturnType<typeof render>) => {
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('shows the bound value constraint by name, version and status, and opens it', async () => {
    clearIdentityCache();
    const { service, field } = setup();
    service.bindValueConstraint(field.id, publishedTextVc());
    const opened: string[] = [];
    const loads: string[] = [];
    service.valueConstraintSource.set({
      search: async () => ({ results: [] }),
      load: async (id, options) => {
        loads.push(`${id}@${options.version}`);
        return { ...publishedTextVc(), 'schema:description': 'Starts with SP- and a number.' };
      },
      versions: async () => [],
      open: (id) => opened.push(id),
    });

    const fixture = render(service);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-icon[key="field-multi-list"]')).not.toBeNull();
    expect(el.querySelector('.vc-identity-name')?.textContent?.trim()).toBe('Specimen code');
    expect(el.querySelector('.vc-identity-name')?.getAttribute('title')).toBe(vcId);
    expect(el.querySelector('.vc-identity-version')?.textContent?.trim()).toBe('1.0.0');
    expect(el.querySelector('.vc-identity-status')?.textContent?.trim()).toBe('Published');
    expect(el.querySelector('.vc-identity-description')?.textContent).toBe('Starts with SP- and a number.');
    expect(el.textContent).not.toContain('Bound to');
    expect(el.textContent).not.toContain('↗');

    const open = el.querySelector('.vc-icon-btn') as HTMLButtonElement;
    expect(open.textContent?.trim()).toBe('');
    expect(open.getAttribute('aria-label')).toBe('Open the value constraint');
    expect(open.getAttribute('title')).toBe('Open the value constraint');
    expect(open.querySelector('app-icon[key="external"]')).not.toBeNull();
    open.click();
    expect(opened).toEqual([vcId]);

    const buttons = [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Change version…', 'Detach', '']);

    // A second card for the same version reads the cached identity.
    const again = render(service);
    await settle(again);
    expect((again.nativeElement as HTMLElement).querySelector('.vc-identity-name')?.textContent?.trim()).toBe(
      'Specimen code',
    );
    expect(loads).toEqual([`${vcId}@1.0.0`]);
  });

  it('shows the bound value constraint family badge above the constraint details', async () => {
    clearIdentityCache();
    const { service, field } = setup();
    service.bindValueConstraint(field.id, publishedTextVc());
    const fixture = render(service);
    await settle(fixture);
    const family = (fixture.nativeElement as HTMLElement).querySelector('.vc-family-current');
    expect(family?.querySelector('.vc-field-label')?.textContent?.trim()).toBe('Value constraint type');
    expect(family?.querySelector('.vc-badge')?.textContent?.trim()).toBe('Text');
  });

  it('names a value constraint it cannot read by whether the user may read it, never by its identifier', async () => {
    for (const [error, label] of [
      [Object.assign(new Error('Forbidden'), { status: 403 }), 'Private value constraint'],
      [new Error('offline'), 'Shared value constraint'],
    ] as const) {
      clearIdentityCache();
      TestBed.resetTestingModule();
      const { service, field } = setup();
      service.bindValueConstraint(field.id, publishedTextVc());
      service.valueConstraintSource.set({
        search: async () => ({ results: [] }),
        load: async () => {
          throw error;
        },
      });
      // A template read from storage carries only the identifier and version.
      const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
      fixture.componentRef.setInput('field', {
        ...service.fields()[0],
        valueConstraintBinding: { id: vcId, version: '1.0.0', fieldType: 'text' },
      });
      fixture.detectChanges();
      await settle(fixture);
      const el = fixture.nativeElement as HTMLElement;
      const name = el.querySelector('.vc-identity-name');
      expect(name?.textContent?.trim()).toBe(label);
      expect(name?.getAttribute('title')).toBe(vcId);
      expect(el.querySelector('.vc-identity-version')?.textContent?.trim()).toBe('1.0.0');
      expect(el.querySelector('.vc-identity-status')).toBeNull();
      expect(el.querySelector('.vc-identity-description')).toBeNull();
      expect(el.querySelector('.vc-icon-btn')).toBeNull();
    }
  });
});

describe('ValueConstraintBindingComponent picker', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const setup = (type: string) => {
    clearIdentityCache();
    TestBed.configureTestingModule({
      providers: [
        ...provideCedTranslations(),
        FieldLibraryService,
        TemplateService,
        TerminologyService,
        PreferencesService,
        DesignerConfigService,
      ],
    });
    const service = TestBed.inject(TemplateService);
    service.resetTemplate('template', false);
    service.addField(type, 0);
    return { service, field: service.fields()[0] };
  };
  const render = (service: TemplateService) => {
    const fixture = TestBed.createComponent(ValueConstraintBindingComponent);
    fixture.componentRef.setInput('field', service.fields()[0]);
    fixture.detectChanges();
    return fixture;
  };
  const settle = async (fixture: ComponentFixture<ValueConstraintBindingComponent>) => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const id = (n: number) => `https://repo.metadatacenter.org/value-constraints/${n}0000000-0000-4000-8000-000000000000`;
  const summary = (n: number, datatype: string | null, extra: Partial<CedValueConstraintSummary> = {}) => ({
    id: id(n),
    name: `Constraint ${n}`,
    version: '1.0.0',
    status: 'bibo:published',
    datatype,
    ...extra,
  });
  const artifact = (n: number, rules: Record<string, unknown>, name = `Constraint ${n}`): CedJsonObject => ({
    '@id': id(n),
    '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
    'schema:schemaVersion': '1.7.0',
    'schema:name': name,
    'schema:description': '',
    'pav:version': '1.0.0',
    'bibo:status': 'bibo:published',
    _valueConstraints: rules as CedJsonObject,
  });
  const neuron = {
    type: 'class',
    sourceAcronym: 'CL',
    termIri: 'http://purl.obolibrary.org/obo/CL_0000540',
    termType: 'class',
    termLabel: 'neuron',
  };
  const buttonNamed = (el: HTMLElement, name: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
  const chooseFirst = (fixture: ComponentFixture<ValueConstraintBindingComponent>) => {
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLElement>('.vc-candidate-row')!.click();
    fixture.detectChanges();
    buttonNamed(el, 'Done')!.click();
  };
  const names = (el: HTMLElement) =>
    [...el.querySelectorAll('.vc-bind-picker-dialog .vc-candidate-meta strong')].map((n) => n.textContent?.trim());

  it('offers the picker on an editable unbound field only when the host can search', async () => {
    const { service } = setup('text');
    const without = render(service);
    expect(buttonNamed(without.nativeElement, 'Use published value constraint…')).toBeUndefined();

    service.valueConstraintSource.set({ search: async () => ({ results: [] }), load: async () => ({}) });
    const offered = render(service);
    expect(buttonNamed(offered.nativeElement, 'Use published value constraint…')).toBeDefined();

    vi.spyOn(service, 'definitionLocked').mockReturnValue(true);
    const locked = render(service);
    expect(buttonNamed(locked.nativeElement, 'Use published value constraint…')).toBeUndefined();
  });

  it.each([
    ['controlledTerms', 'Rule kind'],
    ['number', 'Datatype'],
    ['date', 'Datatype'],
    ['time', 'Type'],
    ['text', 'Type'],
  ])('labels the last column for %s even before there are results', async (type, heading) => {
    const { service } = setup(type);
    service.valueConstraintSource.set({ search: async () => ({ results: [] }), load: async () => ({}) });
    const fixture = render(service);
    await fixture.componentInstance.openPicker();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.vc-bind-picker-dialog th:last-child')?.textContent?.trim()).toBe(heading);
  });

  it('shows all recorded rule kinds and leaves unknown kinds unspecified, even without a filter', async () => {
    const { service } = setup('controlledTerms');
    service.valueConstraintSource.set({
      search: async () => ({
        results: [
          summary(1, 'iri', { ruleKinds: ['enumerated', 'branch'] }),
          summary(2, 'iri'),
          summary(3, 'iri', { ruleKinds: [] }),
        ],
      }),
      load: async () => ({}),
    });
    const fixture = render(service);
    const el = fixture.nativeElement as HTMLElement;
    buttonNamed(el, 'Use published value constraint…')!.click();
    await settle(fixture);
    expect([...el.querySelectorAll('.type-cell')].map((cell) => cell.textContent?.trim())).toEqual([
      'Listed terms, Branch',
      '—',
      '—',
    ]);
  });

  it('asks for the datatypes a date field binds to, hides the rest and appends further pages once', async () => {
    const { service } = setup('date');
    const calls: { query: string; cursor?: string; datatypes?: readonly string[] }[] = [];
    service.valueConstraintSource.set({
      search: async (query, { cursor, datatypes }) => {
        calls.push({ query, cursor, datatypes });
        return cursor === undefined
          ? {
              results: [
                summary(1, 'xsd:date', { description: 'Calendar dates only.' }),
                summary(2, 'xsd:time'),
                summary(3, 'xsd:dateTime'),
                summary(4, null),
                summary(5, 'xsd:date', { status: 'bibo:draft' }),
                summary(6, 'xsd:string'),
              ],
              nextCursor: '6',
            }
          : { results: [summary(3, 'xsd:dateTime'), summary(7, 'xsd:date'), summary(8, 'xsd:time')] };
      },
      load: async () => ({}),
    });
    const fixture = render(service);
    const el = fixture.nativeElement as HTMLElement;
    buttonNamed(el, 'Use published value constraint…')!.click();
    await settle(fixture);

    expect(calls).toEqual([{ query: '', cursor: undefined, datatypes: ['xsd:date', 'xsd:dateTime'] }]);
    expect(names(el)).toEqual(['Constraint 1', 'Constraint 3', 'Constraint 4']);
    const first = el.querySelector('.vc-bind-picker-dialog .vc-candidate-row')!;
    expect(first.querySelector('.version-cell')?.textContent?.trim()).toBe('Version 1.0.0');
    expect([...el.querySelectorAll('.type-cell')].map((cell) => cell.textContent?.trim())).toEqual([
      'Date',
      'Date Time',
      '—',
    ]);
    expect(first.querySelector('.vc-identity-description')?.textContent).toBe('Calendar dates only.');
    const search = el.querySelector('.vc-bind-picker-dialog input[type="search"]') as HTMLInputElement;
    expect(search.getAttribute('autocomplete')).toBe('off');
    expect(search.getAttribute('spellcheck')).toBe('false');
    expect(search.labels?.[0].textContent?.trim()).toBe('Search published value constraints');
    expect(el.querySelector('.vc-bind-picker-dialog h2')?.textContent?.trim()).toBe(
      'Choose a published value constraint',
    );

    buttonNamed(el, 'Load more')!.click();
    await settle(fixture);
    expect(calls[1]).toEqual({ query: '', cursor: '6', datatypes: ['xsd:date', 'xsd:dateTime'] });
    expect(names(el)).toEqual(['Constraint 1', 'Constraint 3', 'Constraint 4', 'Constraint 7']);
    expect(buttonNamed(el, 'Load more')).toBeUndefined();
  });

  it('offers a time field only time constraints when the host ignores the datatypes', async () => {
    const { service } = setup('time');
    service.valueConstraintSource.set({
      search: async () => ({ results: [summary(1, 'xsd:date'), summary(2, 'xsd:dateTime'), summary(3, 'xsd:time')] }),
      load: async () => ({}),
    });
    const fixture = render(service);
    await fixture.componentInstance.openPicker();
    await settle(fixture);
    expect(names(fixture.nativeElement)).toEqual(['Constraint 3']);
    expect(buttonNamed(fixture.nativeElement, 'Datatype')).toBeUndefined();
  });

  it('keeps the grid while reading, prevents duplicate requests and drops a late failure after a new search', async () => {
    const { service } = setup('text');
    const results = [summary(1, 'xsd:string'), summary(2, 'xsd:string')];
    let reject!: (reason: Error) => void;
    const load = vi.fn(() => new Promise<CedJsonObject>((_, fail) => (reject = fail)));
    const search = vi.fn(async () => ({ results, nextCursor: 'more' }));
    service.valueConstraintSource.set({ search, load });
    const fixture = render(service);
    const picker = fixture.componentInstance;
    await picker.openPicker();
    picker.selectCandidate(results[0]);
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('.result-row.selected');
    const read = picker.done();
    fixture.detectChanges();
    expect(row).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.result-row.selected')).toBe(row);
    picker.selectCandidate(results[1]);
    await picker.done();
    await picker.runSearch('more');
    expect(load).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(picker.selected()).toBe(results[0]);
    await picker.filterChanged({ category: { ids: ['lab'], match: 'any' } });
    reject(new Error('Old failure'));
    await read;
    expect(picker.pickerError()).toBeNull();
    expect(picker.readingChoice()).toBe(false);
    expect(picker.selected()).toBeNull();
  });

  it('applies a datatype to the current query and ignores an earlier search that finishes later', async () => {
    const { service } = setup('number');
    let first!: AbortSignal;
    let resolve!: (page: { results: CedValueConstraintSummary[] }) => void;
    const search = vi
      .fn()
      .mockImplementationOnce((_query, { signal }) => {
        first = signal;
        return new Promise((done) => {
          resolve = done;
        });
      })
      .mockResolvedValue({ results: [summary(1, 'xsd:decimal'), summary(2, 'xsd:int'), summary(3, null)] });
    service.valueConstraintSource.set({ search, load: async () => ({}) });
    const fixture = render(service);
    const picker = fixture.componentInstance;
    const initial = picker.openPicker();
    picker.onSearchInput('mass');
    await picker.filterChanged({ datatypes: ['xsd:decimal'] });
    expect(first.aborted).toBe(true);
    resolve({ results: [summary(4, 'xsd:long')] });
    await initial;
    expect(search).toHaveBeenLastCalledWith('mass', expect.objectContaining({ datatypes: ['xsd:decimal'] }));
    expect(picker.results().map((row) => row.id)).toEqual([id(1)]);
    picker.selectCandidate(picker.results()[0]);
    await picker.filterChanged({ datatypes: undefined });
    expect(picker.selected()).toBeNull();
    expect(picker.results().map((row) => row.id)).toEqual([id(1), id(2), id(3)]);
    picker.closePicker();
  });

  it('searches once typing pauses and abandons the search it replaces', async () => {
    const { service } = setup('text');
    const calls: { query: string; signal: AbortSignal }[] = [];
    service.valueConstraintSource.set({
      search: (query, { signal }) => {
        calls.push({ query, signal });
        return query === '' ? new Promise(() => {}) : Promise.resolve({ results: [summary(1, 'xsd:string')] });
      },
      load: async () => ({}),
    });
    const fixture = render(service);
    const component = fixture.componentInstance;
    void component.openPicker();
    component.onSearchInput('s');
    component.onSearchInput('sp');
    component.onSearchInput('spe');
    expect(calls.map((c) => c.query)).toEqual(['']);
    await new Promise((resolve) => setTimeout(resolve, 260));
    await settle(fixture);
    expect(calls.map((c) => c.query)).toEqual(['', 'spe']);
    expect(calls[0].signal.aborted).toBe(true);
    expect(names(fixture.nativeElement)).toEqual(['Constraint 1']);

    // Closing cancels a pending search, and the component going away cancels the one in flight.
    component.onSearchInput('spec');
    component.closePicker();
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(calls.map((c) => c.query)).toEqual(['', 'spe']);
    void component.openPicker();
    fixture.destroy();
    expect(calls[2].signal.aborted).toBe(true);
  });

  it('loads only the confirmed row and forgets a cancelled selection', async () => {
    const { service } = setup('text');
    const load = vi.fn(async () => artifact(2, { datatype: 'xsd:string', minLength: 4 }));
    service.valueConstraintSource.set({
      search: async () => ({ results: [summary(1, 'xsd:string'), summary(2, 'xsd:string')] }),
      load,
    });
    const fixture = render(service);
    const el = fixture.nativeElement as HTMLElement;
    const open = async () => {
      await fixture.componentInstance.openPicker();
      await settle(fixture);
      expect(buttonNamed(el, 'Done')!.disabled).toBe(true);
      return el.querySelectorAll<HTMLElement>('.vc-candidate-row');
    };
    const first = await open();
    first[0].click();
    fixture.detectChanges();
    expect(buttonNamed(el, 'Done')!.disabled).toBe(false);
    buttonNamed(el, 'Cancel')!.click();
    await settle(fixture);
    const rows = await open();
    rows[0].click();
    rows[1].click();
    fixture.detectChanges();
    expect([...rows].map((row) => row.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(load).not.toHaveBeenCalled();
    expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    buttonNamed(el, 'Done')!.click();
    await settle(fixture);
    expect(load).toHaveBeenCalledExactlyOnceWith(id(2), expect.objectContaining({ version: '1.0.0' }));
    expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(2));
  });

  it('binds the chosen constraint, replacing inline rules without asking, and closes the picker', async () => {
    const { service, field } = setup('text');
    service.updateFieldSettings(field.id, { textConstraints: { minLength: 1, maxLength: 3, regex: null } });
    service.valueConstraintSource.set({
      search: async () => ({ results: [summary(1, 'xsd:string')] }),
      load: async () => artifact(1, { datatype: 'xsd:string', minLength: 4 }),
    });
    const fixture = render(service);
    const el = fixture.nativeElement as HTMLElement;
    await fixture.componentInstance.openPicker();
    await settle(fixture);
    chooseFirst(fixture);
    await settle(fixture);
    expect(service.fields()[0].valueConstraintBinding).toMatchObject({ id: id(1), version: '1.0.0' });
    expect(service.fields()[0].textConstraints).toEqual({ minLength: 4, maxLength: null, regex: null });
    expect(fixture.componentInstance.pickerOpen()).toBe(false);
    expect(el.querySelector('.vc-bind-picker-dialog')).toBeNull();
  });

  it('asks before clearing a default the chosen constraint refuses', async () => {
    const { service, field } = setup('text');
    service.updateDefaultValue(field.id, { kind: 'literal', value: 'bad' });
    service.valueConstraintSource.set({
      search: async () => ({ results: [summary(1, 'xsd:string')] }),
      load: async () => artifact(1, { datatype: 'xsd:string', minLength: 4 }, 'Specimen code'),
    });
    const fixture = render(service);
    const el = fixture.nativeElement as HTMLElement;
    await fixture.componentInstance.openPicker();
    await settle(fixture);
    chooseFirst(fixture);
    await settle(fixture);
    expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    expect(el.querySelector('.vc-default-warning')?.textContent).toContain(
      "The field's current default value is not valid under Specimen code.",
    );
    buttonNamed(el, 'Clear default and bind')!.click();
    await settle(fixture);
    expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(1));
    expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
  });

  describe('a controlled-term default', () => {
    const term = 'http://purl.obolibrary.org/obo/CL_0000540';
    /** Answers checks against the bound constraint with `answer`, and every other check as not checked. */
    const terminology = (answer: (signal?: AbortSignal | null) => Promise<Response> | Response) => {
      const checked: unknown[] = [];
      globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        if (JSON.stringify(body.valueConstraints ?? {}).includes('CL_0000540')) {
          checked.push(body);
          return answer(init?.signal);
        }
        return new Response(
          JSON.stringify({ iri: body.termIri, status: 'notChecked', code: 'semanticNotChecked', message: '' }),
        );
      }) as typeof fetch;
      return checked;
    };
    const verdict = (status: 'passed' | 'failed') =>
      new Response(
        JSON.stringify({
          iri: term,
          status,
          code: status === 'passed' ? 'controlledTermVerified' : 'controlledTermMembership',
          message: status,
        }),
      );
    const withDefault = (rules: Record<string, unknown>, configured = true) => {
      const { service, field } = setup('controlledTerms');
      if (configured)
        TestBed.inject(TerminologyService).configure({ terminologyBaseUrl: 'https://terminology.example/' });
      service.updateDefaultValue(field.id, { kind: 'iri', iri: term, label: 'neuron' });
      expect(service.fields()[0].defaultValue).toMatchObject({ kind: 'iri', iri: term });
      service.valueConstraintSource.set({
        search: async () => ({ results: [summary(1, 'iri')] }),
        load: async () => artifact(1, rules, 'Cells'),
        versions: async () => [{ id: id(1), name: 'Cells', version: '1.0.0', publicationStatus: 'bibo:published' }],
      });
      return service;
    };
    const bind = async (service: TemplateService) => {
      const fixture = render(service);
      await fixture.componentInstance.openPicker();
      await settle(fixture);
      chooseFirst(fixture);
      await settle(fixture);
      return fixture;
    };

    it('keeps a default the constraint permits', async () => {
      const checked = terminology(() => verdict('passed'));
      const service = withDefault({ datatype: 'iri', values: [neuron] });
      await bind(service);
      expect(checked).toEqual([{ termIri: term, valueConstraints: expect.objectContaining({}) }]);
      expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(service.fields()[0].defaultValue).toMatchObject({ kind: 'iri', iri: term });
    });

    it('asks before clearing a default the constraint refuses', async () => {
      terminology(() => verdict('failed'));
      const service = withDefault({ datatype: 'iri', values: [neuron] });
      const fixture = await bind(service);
      const el = fixture.nativeElement as HTMLElement;
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
      expect(el.querySelector('.vc-default-warning')?.textContent).toContain('is not valid under Cells');
      buttonNamed(el, 'Clear default and bind')!.click();
      await settle(fixture);
      expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
    });

    it('checks a default against a composed constraint with values and exclude, and clears only on refusal', async () => {
      const checked = terminology(() => verdict('failed'));
      const exclude = [{ ...neuron, termIri: 'http://purl.obolibrary.org/obo/CL_0000066', termLabel: 'epithelium' }];
      const service = withDefault({ datatype: 'iri', values: [neuron], exclude });
      const fixture = await bind(service);
      expect(checked).toEqual([
        {
          termIri: term,
          valueConstraints: expect.objectContaining({
            ontologies: [],
            classes: [],
            branches: [],
            values: [expect.objectContaining({ type: 'class', termIri: term })],
            exclude: [expect.objectContaining({ type: 'class', termIri: 'http://purl.obolibrary.org/obo/CL_0000066' })],
          }),
        },
      ]);
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.vc-default-warning')?.textContent).toContain('is not valid under Cells');
      buttonNamed(el, 'Clear default and bind')!.click();
      await settle(fixture);
      expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(service.fields()[0].controlledTermConstraints?.composed?.exclude).toHaveLength(1);
      expect(service.fields()[0].defaultValue).toEqual({ kind: 'none' });
    });

    it('resolves transitive references when binding a composed constraint and reports missing references', async () => {
      const { service } = setup('controlledTerms');
      const refArtifact = artifact(2, { datatype: 'iri', values: [neuron] }, 'Base cells');
      const composedArtifact = artifact(
        1,
        { datatype: 'iri', values: [{ type: 'reference', id: id(2), version: '1.0.0' }] },
        'Composed cells',
      );
      service.valueConstraintSource.set({
        search: async () => ({ results: [summary(1, 'iri')] }),
        load: async (requestedId) => (requestedId === id(1) ? composedArtifact : refArtifact),
      });
      const fixture = await bind(service);
      expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(service.fields()[0].controlledTermConstraints?.composed?.values).toEqual([
        expect.objectContaining({
          type: 'reference',
          id: id(2),
          version: '1.0.0',
          resolved: expect.objectContaining({ includeInactive: false }),
        }),
      ]);

      // Detaching a composed binding warns and clears the composed rules so the field remains valid.
      fixture.componentRef.setInput('field', service.fields()[0]);
      fixture.detectChanges();
      buttonNamed(fixture.nativeElement, 'Detach')!.click();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('.vc-detach-confirm')?.textContent).toContain(
        'Composed rules cannot be edited inline',
      );
      buttonNamed(fixture.nativeElement, 'Detach binding')!.click();
      fixture.detectChanges();
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
      expect(service.fields()[0].controlledTermConstraints).toEqual({ constraints: [], actions: [] });

      // Missing referenced constraint blocks binding with an error.
      service.valueConstraintSource.set({
        search: async () => ({ results: [summary(1, 'iri')] }),
        load: async (requestedId) => {
          if (requestedId === id(1)) return composedArtifact;
          throw Object.assign(new Error('Forbidden'), { status: 403 });
        },
      });
      const failed = await bind(service);
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
      expect((failed.nativeElement as HTMLElement).querySelector('.vc-binding-error')?.textContent).toContain(
        'Could not load a value constraint referenced by this definition.',
      );
    });

    it('keeps the default when the terminology server cannot answer or is not configured', async () => {
      terminology(() => new Response('', { status: 503 }));
      const unavailable = withDefault({ datatype: 'iri', values: [neuron] });
      await bind(unavailable);
      expect(unavailable.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(unavailable.fields()[0].defaultValue).toMatchObject({ kind: 'iri', iri: term });

      TestBed.resetTestingModule();
      const checked = terminology(() => verdict('failed'));
      const unconfigured = withDefault({ datatype: 'iri', values: [neuron] }, false);
      await bind(unconfigured);
      expect(checked).toEqual([]);
      expect(unconfigured.fields()[0].valueConstraintBinding?.id).toBe(id(1));
      expect(unconfigured.fields()[0].defaultValue).toMatchObject({ kind: 'iri', iri: term });
    });

    it.each(['close', 'search'])('abandons an in-progress default check on %s', async (action) => {
      let signal: AbortSignal | null | undefined;
      terminology((s) => {
        signal = s;
        return new Promise<Response>(() => {});
      });
      const service = withDefault({ datatype: 'iri', values: [neuron] });
      const fixture = await bind(service);
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.vc-bind-picker-dialog [role="status"]')?.textContent?.trim()).toBe(
        'Checking the default value against the value constraint…',
      );
      if (action === 'search') {
        fixture.componentInstance.onSearchInput('Tissue');
        fixture.detectChanges();
        expect(signal?.aborted).toBe(true);
        expect(el.querySelector('.vc-bind-picker-dialog [role="status"]')?.textContent?.trim()).toBe('Loading…');
      }
      fixture.componentInstance.closePicker();
      expect(signal?.aborted).toBe(true);
      await settle(fixture);
      expect(service.fields()[0].valueConstraintBinding).toBeUndefined();
    });

    it('checks the default when the author changes the bound version', async () => {
      terminology(() => verdict('failed'));
      const service = withDefault({ datatype: 'iri', values: [neuron] });
      const fieldId = service.fields()[0].id;
      expect(service.bindValueConstraint(fieldId, artifact(2, { datatype: 'iri', values: [neuron] })).ok).toBe(true);
      const fixture = render(service);
      const el = fixture.nativeElement as HTMLElement;
      await fixture.componentInstance.openVersions();
      await settle(fixture);
      buttonNamed(el, 'Use version')!.click();
      await settle(fixture);
      expect(service.fields()[0].valueConstraintBinding?.id).toBe(id(2));
      expect(el.querySelector('.vc-version-picker-dialog .vc-default-warning')?.textContent).toContain(
        'is not valid under Cells',
      );
    });
  });
});

describe('boundRuleSummary', () => {
  const t = (key: string) => key;
  const base: Field = {
    id: 1,
    type: 'number',
    name: 'Count',
    status: 'optional',
    options: [],
    allowMultiple: false,
    defaultValue: { kind: 'none' },
    valueConstraintBinding: { id: 'urn:vc', version: '1.0.0', fieldType: 'number' },
  };

  it('lists numeric rules in order and leaves out those the constraint does not set', () => {
    expect(
      boundRuleSummary(
        { ...base, numeric: { type: 'xsd:float', min: null, max: 10, decimalPlaces: 0, unit: null } },
        t,
      ),
    ).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'xsd:float' },
      { label: 'fieldSettings.numeric.max', value: '10' },
      { label: 'fieldSettings.numeric.decimalPlaces', value: '0' },
    ]);
  });

  it('renders temporal, duration and Boolean rules in words', () => {
    expect(
      boundRuleSummary(
        {
          ...base,
          type: 'time',
          temporal: { type: 'xsd:time', granularity: 'second', timezoneEnabled: true, inputTimeFormat: '12h' },
        },
        t,
      ),
    ).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'fieldTypes.time.label' },
      { label: 'fieldSettings.temporal.precision', value: 'fieldSettings.temporal.granularity.second' },
      { label: 'valueConstraintBinding.rules.timezone', value: 'valueConstraintBinding.rules.included' },
    ]);
    expect(
      boundRuleSummary(
        {
          ...base,
          type: 'duration',
          duration: { coarsestGranularity: 'day', finestGranularity: null, minValue: 'P1DT2H', maxValue: null },
        },
        t,
      ),
    ).toEqual([
      { label: 'fieldSettings.duration.coarsestGranularity', value: 'fieldSettings.temporal.granularity.day' },
      {
        label: 'fieldSettings.duration.minValue',
        value: '1 fieldSettings.duration.day, 2 fieldSettings.duration.hour',
      },
    ]);
    expect(boundRuleSummary({ ...base, type: 'boolean' }, t)).toEqual([
      { label: 'valueConstraintBinding.rules.type', value: 'fieldTypes.boolean.label' },
    ]);
  });

  it("leaves a coded field's terms to the controlled-term panel", () => {
    expect(boundRuleSummary({ ...base, type: 'controlledTerms' }, t)).toEqual([]);
  });
});
