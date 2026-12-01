import { DefaultSemanticChecks } from './default-semantic-checks';
import { containerFromFlat } from '../model/container-draft';
import { Field } from '../models/types';
import { english } from '../../i18n/messages';

const field = (type: string, iri: string): Field => ({
  id: 8,
  type,
  name: 'Identifier',
  status: 'optional',
  options: [],
  allowMultiple: false,
  defaultValue: { kind: 'iri', iri, label: 'Stored label' },
});
const document = (value: Field) =>
  containerFromFlat({
    name: 'Template',
    description: '',
    identifier: 'urn:template',
    version: '0.0.1',
    fields: [value],
  });
const config = { bridgeBaseUrl: 'https://bridge.example.org/' };

describe('all-document default semantic verification', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['unavailable', 30_000],
    ['notChecked', 30_000],
    ['passed', 300_000],
    ['failed', 300_000],
  ] as const)(
    'revalidates %s evidence on inspection after its lifetime, without restarting pending work',
    async (status, lifetime) => {
      let now = 1_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const iri = 'https://ror.org/03yrm5c26';
      const code = {
        unavailable: 'semanticUnavailable',
        notChecked: 'semanticNotChecked',
        passed: 'authorityVerified',
        failed: 'authorityMembership',
      }[status];
      const fetcher = vi.fn(async () => new Response(JSON.stringify({ iri, status, code, message: 'Checked.' })));
      vi.stubGlobal('fetch', fetcher);
      const checks = new DefaultSemanticChecks();
      const draft = document(field('ror', iri));
      checks.inspect(draft, config);
      await checks.settled();
      now += lifetime - 1;
      expect(checks.inspect(draft, config).pendingValidation).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(1);
      now++;
      expect(checks.inspect(draft, config).pendingValidation).toBe(true);
      checks.refreshExpired();
      checks.inspect(draft, config);
      expect(fetcher).toHaveBeenCalledTimes(2);
      await checks.settled();
      expect(checks.inspect(draft, config).pendingValidation).toBe(false);
      checks.dispose();
    },
  );

  it('reports imported authority defaults even when no default editor is mounted', async () => {
    const fetcher = vi.fn(
      async (_input: string | URL | Request) =>
        new Response(
          JSON.stringify({
            iri: 'https://example.org/wrong',
            status: 'failed',
            code: 'authorityIdentifier',
            message: 'Wrong authority.',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    const checks = new DefaultSemanticChecks();
    const draft = document(field('orcid', 'https://example.org/wrong'));
    expect(checks.inspect(draft, config).pendingValidation).toBe(true);
    await checks.settled();
    expect(fetcher.mock.calls[0][0]).toBe('https://bridge.example.org/ext-auth/orcid/verify');
    expect(checks.inspect(draft, config)).toMatchObject({
      pendingValidation: false,
      issues: [{ nodeId: 8, code: 'authorityIdentifier', severity: 'error' }],
      semanticChecks: [{ status: 'failed' }],
    });
    checks.dispose();
  });

  it.each(['controlledTerms', 'orcid', 'ror', 'pfas', 'rrid', 'pubmed', 'nihGrantId', 'doi'])(
    'does not request semantic verification for a malformed %s default or duplicate its structural issue',
    async (type) => {
      const fetcher = vi.fn();
      vi.stubGlobal('fetch', fetcher);
      const checks = new DefaultSemanticChecks();
      const result = checks.inspect(document(field(type, 'relative/path')), {
        ...config,
        terminologyBaseUrl: 'https://terminology.example.org/',
      });
      await checks.settled();
      expect(result).toMatchObject({
        issues: [],
        pendingValidation: false,
        semanticChecks: [{ iri: 'relative/path', status: 'notChecked', code: 'semanticNotChecked', nodeId: 8 }],
      });
      expect(result.semanticChecks[0].message).toContain('well-formed absolute IRI');
      expect(fetcher).not.toHaveBeenCalled();
      checks.dispose();
    },
  );

  it('does not turn absent configuration or transport failure into success or invalid membership', async () => {
    const checks = new DefaultSemanticChecks();
    const draft = document(field('ror', 'https://ror.org/03yrm5c26'));
    expect(checks.inspect(draft, {}).semanticChecks[0].status).toBe('notChecked');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    checks.inspect(draft, config);
    await checks.settled();
    const result = checks.inspect(draft, config);
    expect(result.semanticChecks[0].status).toBe('unavailable');
    expect(result.issues[0].severity).toBe('warning');
    checks.dispose();
  });

  it('distinguishes a configured omitted membership check from an absent service configuration', async () => {
    const iri = 'https://example.org/term';
    const checks = new DefaultSemanticChecks();
    const draft = document(field('controlledTerms', iri));
    expect(checks.inspect(draft, {}).issues[0].message).toBe('Terminology server is not configured.');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              iri,
              status: 'notChecked',
              code: 'semanticNotChecked',
              message: 'No membership constraint was declared; existence was not checked.',
            }),
          ),
      ),
    );
    const terminologyConfig = { terminologyBaseUrl: 'https://terminology.example.org/' };
    checks.inspect(draft, terminologyConfig);
    await checks.settled();
    const result = checks.inspect(draft, terminologyConfig);
    expect(result.issues[0]).toMatchObject({
      code: 'semanticNotChecked',
      severity: 'warning',
      message: 'The default could not be verified with the terminology or authority service.',
    });
    expect(result.semanticChecks[0]).toMatchObject({
      status: 'notChecked',
      message: 'No membership constraint was declared; existence was not checked.',
    });
    checks.dispose();
  });

  it('discards late verification for replaced defaults', async () => {
    let complete!: (value: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      ),
    );
    const checks = new DefaultSemanticChecks();
    checks.inspect(document(field('orcid', 'https://orcid.org/0000-0001-2345-6789')), config);
    const empty = document({ ...field('orcid', 'unused'), defaultValue: { kind: 'none' } });
    expect(checks.inspect(empty, config).semanticChecks).toEqual([]);
    complete(
      new Response(
        JSON.stringify({
          iri: 'https://orcid.org/0000-0001-2345-6789',
          status: 'failed',
          code: 'authorityMembership',
          message: 'Missing.',
        }),
      ),
    );
    await Promise.resolve();
    expect(checks.inspect(empty, config).issues).toEqual([]);
    checks.dispose();
  });
});

describe('default semantic verification requests and reports', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const answering = (status: string, code: string) =>
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const sent: unknown = JSON.parse(String(init?.body));
      const iri =
        sent && typeof sent === 'object' && 'iri' in sent
          ? sent.iri
          : sent && typeof sent === 'object' && 'termIri' in sent
            ? sent.termIri
            : null;
      return new Response(JSON.stringify({ iri, status, code, message: 'Checked.' }));
    });

  it('adds the missing slash to a configured base and sends a term with its constraints', async () => {
    const fetcher = answering('passed', 'controlledTermVerified');
    vi.stubGlobal('fetch', fetcher);
    const checks = new DefaultSemanticChecks();
    const term: Field = {
      ...field('controlledTerms', 'https://example.org/term'),
      controlledTermConstraints: {
        constraints: [{ sourceType: 'ontology', ontologyId: 'OBI', ontologyName: 'OBI' }],
        actions: [],
      },
    };
    checks.inspect(document(term), { terminologyBaseUrl: 'https://terminology.example.org' });
    checks.inspect(document(field('ror', 'https://ror.org/03yrm5c26')), {
      bridgeBaseUrl: 'https://bridge.example.org',
    });
    await checks.settled();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://terminology.example.org/bioportal/validate-term',
      'https://bridge.example.org/ext-auth/ror/verify',
    ]);
    const body: unknown = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      termIri: 'https://example.org/term',
      valueConstraints: { ontologies: [expect.objectContaining({ acronym: 'OBI' })] },
    });
    checks.dispose();
  });

  it('reports nothing for a verified default, and an error naming the rule for a refused one', async () => {
    const checks = new DefaultSemanticChecks();
    const terminology = { terminologyBaseUrl: 'https://terminology.example.org/' };
    vi.stubGlobal('fetch', answering('passed', 'authorityVerified'));
    const verified = document(field('ror', 'https://ror.org/03yrm5c26'));
    checks.inspect(verified, config);
    await checks.settled();
    expect(checks.inspect(verified, config)).toMatchObject({ issues: [], pendingValidation: false });
    vi.stubGlobal('fetch', answering('failed', 'controlledTermMembership'));
    const term = document(field('controlledTerms', 'https://example.org/term'));
    checks.inspect(term, terminology);
    await checks.settled();
    expect(checks.inspect(term, terminology).issues).toEqual([
      {
        nodeId: 8,
        path: [term.id, term.children[0].id],
        label: 'Identifier',
        setting: 'defaultValue',
        tab: 'Constraints',
        code: 'controlledTermMembership',
        message: english('defaultValue.termNotPermitted'),
        severity: 'error',
        source: 'model',
        shown: true,
      },
    ]);
    checks.dispose();
  });

  it('reports a pending check as pending, under the field nested in an element', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const checks = new DefaultSemanticChecks();
    const inner = document(field('orcid', 'https://orcid.org/0000-0001-2345-6789'));
    const root = containerFromFlat({
      name: 'Root',
      description: '',
      identifier: 'urn:root',
      version: '0.0.1',
      fields: [],
    });
    root.children = [
      { kind: 'element', id: inner.id, definition: { ...inner, kind: 'element' }, placement: { allowMultiple: false } },
    ];
    const result = checks.inspect(root, config);
    expect(result.pendingValidation).toBe(true);
    expect(result.issues).toEqual([
      expect.objectContaining({
        path: [root.id, inner.id, inner.children[0].id],
        message: english('controlledTerms.checkingConstraints'),
        severity: 'warning',
      }),
    ]);
    checks.dispose();
  });

  it('checks only authority and controlled-term defaults that hold an IRI', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const checks = new DefaultSemanticChecks();
    expect(checks.inspect(document(field('link', 'https://example.org/page')), config).semanticChecks).toEqual([]);
    expect(checks.inspect(document(field('ror', '')), config).semanticChecks).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    checks.dispose();
  });

  it('places each check under the field it judges, and says why a check has not run', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const checks = new DefaultSemanticChecks();
    const malformed = document(field('ror', 'relative/path'));
    expect(checks.inspect(malformed, config).semanticChecks[0].path).toEqual([malformed.id, 8]);
    const unconfigured = document(field('ror', 'https://ror.org/03yrm5c26'));
    expect(checks.inspect(unconfigured, {}).semanticChecks[0]).toMatchObject({
      path: [unconfigured.id, 8],
      code: 'semanticNotChecked',
      message: english('terminology.notConfigured'),
    });
    expect(checks.inspect(unconfigured, config).semanticChecks[0]).toMatchObject({
      code: 'semanticNotChecked',
      message: english('controlledTerms.checkingConstraints'),
    });
    checks.dispose();
  });

  it('names a refused authority default as invalid', async () => {
    vi.stubGlobal('fetch', answering('failed', 'authorityMembership'));
    const checks = new DefaultSemanticChecks();
    const draft = document(field('ror', 'https://ror.org/03yrm5c26'));
    checks.inspect(draft, config);
    await checks.settled();
    expect(checks.inspect(draft, config).issues[0]).toMatchObject({
      severity: 'error',
      message: english('defaultValue.invalid'),
    });
    checks.dispose();
  });

  it('asks again for a default that returns after its request was cancelled', () => {
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal('fetch', fetcher);
    const checks = new DefaultSemanticChecks();
    const first = document(field('orcid', 'https://orcid.org/0000-0001-2345-6789'));
    checks.inspect(first, config);
    checks.inspect(document(field('orcid', 'https://orcid.org/0000-0002-2345-6789')), config);
    checks.inspect(first, config);
    expect(fetcher).toHaveBeenCalledTimes(3);
    checks.dispose();
  });

  it('retries when any one check has expired, while the others are still current', async () => {
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).includes('orcid')) throw new Error('offline');
        return new Response(
          JSON.stringify({
            iri: 'https://ror.org/03yrm5c26',
            status: 'passed',
            code: 'authorityVerified',
            message: 'Checked.',
          }),
        );
      }),
    );
    const checks = new DefaultSemanticChecks();
    const both = containerFromFlat({
      name: 'Template',
      description: '',
      identifier: 'urn:template',
      version: '0.0.1',
      fields: [
        field('ror', 'https://ror.org/03yrm5c26'),
        { ...field('orcid', 'https://orcid.org/0000-0001-2345-6789'), id: 9 },
      ],
    });
    checks.inspect(both, config);
    await checks.settled();
    now += 30_000;
    const revision = checks.revision();
    checks.refreshExpired();
    expect(checks.revision()).toBe(revision + 1);
    checks.dispose();
  });

  it('cancels a request whose default has gone, and every request on disposal', () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: string | URL | Request, init?: RequestInit) => {
        if (init?.signal) signals.push(init.signal);
        return new Promise<Response>(() => undefined);
      }),
    );
    const checks = new DefaultSemanticChecks();
    checks.inspect(document(field('orcid', 'https://orcid.org/0000-0001-2345-6789')), config);
    checks.inspect(document(field('orcid', 'https://orcid.org/0000-0002-2345-6789')), config);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    checks.dispose();
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  });

  it('retries nothing while no evidence has expired', async () => {
    vi.stubGlobal('fetch', answering('passed', 'authorityVerified'));
    const checks = new DefaultSemanticChecks();
    checks.inspect(document(field('ror', 'https://ror.org/03yrm5c26')), config);
    await checks.settled();
    const revision = checks.revision();
    checks.refreshExpired();
    expect(checks.revision()).toBe(revision);
    checks.dispose();
  });
});
