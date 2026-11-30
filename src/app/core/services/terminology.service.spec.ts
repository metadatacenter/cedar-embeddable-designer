import { TestBed } from '@angular/core/testing';
import { TerminologyService } from './terminology.service';

describe('TerminologyService', () => {
  let service: TerminologyService;
  let calls: string[];

  beforeEach(() => {
    calls = [];
    TestBed.configureTestingModule({});
    service = TestBed.inject(TerminologyService);
  });

  /** A fetch that records the URL it was given and answers with `body`. */
  function respondWith(body: unknown, ok = true, status = 200): void {
    globalThis.fetch = ((input: string | URL) => {
      calls.push(String(input));
      return Promise.resolve({
        ok,
        status,
        statusText: ok ? 'OK' : 'Server Error',
        json: () => Promise.resolve(body),
      } as Response);
    }) as typeof fetch;
  }

  it('passes the configured base to the version-aware picker without calling a legacy search route', () => {
    respondWith({});
    expect(service.configured()).toBe(false);
    service.configure({ terminologyBaseUrl: 'https://terminology.example.org' });
    expect(service.baseUrl()).toBe('https://terminology.example.org/');
    expect(service.configured()).toBe(true);
    service.configure({});
    expect(service.baseUrl()).toBeNull();
    expect(service.configured()).toBe(false);
    expect(calls).toEqual([]);
  });

  describe('default term membership', () => {
    const field = {
      _valueConstraints: {
        ontologies: [{ acronym: 'DOID', version: { id: 'release' } }],
        actions: [{ action: 'delete', termUri: 'urn:removed' }],
      },
    };
    beforeEach(() => service.configure({ terminologyBaseUrl: 'https://terminology.example.org/' }));

    it('uses the exact identifier and complete versioned constraints without label search', async () => {
      const bodies: unknown[] = [];
      globalThis.fetch = (async (url, init) => {
        expect(String(url)).toBe('https://terminology.example.org/bioportal/validate-term');
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({
            iri: 'urn:chosen',
            status: 'passed',
            code: 'controlledTermVerified',
            message: 'Permitted.',
          }),
        );
      }) as typeof fetch;
      await expect(service.allowsDefault(field, 'urn:chosen', 'a stale label')).resolves.toBe(true);
      expect(bodies).toEqual([{ termIri: 'urn:chosen', valueConstraints: field._valueConstraints }]);
    });

    it('distinguishes failed membership from unavailable and omitted verification', async () => {
      respondWith({ iri: 'urn:chosen', status: 'failed', code: 'controlledTermMembership', message: 'Outside scope.' });
      await expect(service.allowsDefault(field, 'urn:chosen', 'label')).resolves.toBe(false);
      respondWith({}, false, 503);
      await expect(service.verifyDefault(field, 'urn:chosen')).resolves.toMatchObject({
        status: 'unavailable',
        code: 'semanticUnavailable',
      });
      await expect(service.allowsDefault(field, 'urn:chosen', 'label')).resolves.toBe(true);
      respondWith({ iri: 'urn:chosen', status: 'notChecked', code: 'semanticNotChecked', message: 'Not checked.' });
      await expect(service.verifyDefault(field, 'urn:chosen')).resolves.toMatchObject({ status: 'notChecked' });
      await expect(service.allowsDefault(field, 'urn:chosen', 'label')).resolves.toBe(true);
      service.configure({});
      await expect(service.verifyDefault(field, 'urn:chosen')).resolves.toMatchObject({
        status: 'notChecked',
        code: 'semanticNotChecked',
      });
      await expect(service.allowsDefault(field, 'urn:chosen', 'label')).resolves.toBe(true);
    });

    it('does not accept malformed or mismatched service responses as proof', async () => {
      for (const result of [
        {},
        { iri: 'urn:other', status: 'passed', code: 'controlledTermVerified', message: 'Permitted.' },
        { iri: 'urn:chosen', status: 'failed', code: 'unexpectedStructuralCode', message: 'Unknown code.' },
        { iri: 'urn:chosen', status: 'failed', code: 'controlledTermVerified', message: 'Wrong status.' },
        { iri: 'urn:chosen', status: 'passed', code: 'controlledTermMembership', message: 'Wrong status.' },
        { iri: 'urn:chosen', status: 'passed', code: 'authorityVerified', message: 'Wrong service.' },
      ]) {
        respondWith(result);
        await expect(service.verifyDefault(field, 'urn:chosen')).resolves.toMatchObject({ status: 'unavailable' });
      }
    });

    it('passes cancellation to the transport', async () => {
      const controller = new AbortController();
      globalThis.fetch = vi.fn(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
          }),
      );
      const pending = service.verifyDefault(field, 'urn:chosen', controller.signal);
      controller.abort();
      await expect(pending).resolves.toMatchObject({ status: 'unavailable' });
    });
  });
});
