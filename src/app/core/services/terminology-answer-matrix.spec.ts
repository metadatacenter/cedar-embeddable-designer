import { TestBed } from '@angular/core/testing';
import { TerminologyService } from './terminology.service';

/** An unavailable membership authority remains a warning under template save policy. */
describe('Terminology membership failures', () => {
  const original = globalThis.fetch;
  afterEach(() => (globalThis.fetch = original));
  const answers: Record<string, () => Promise<Response>> = {
    offline: () => Promise.reject(new TypeError('Failed to fetch')),
    refused: () => Promise.resolve(new Response('{}', { status: 400 })),
    unavailable: () => Promise.resolve(new Response('', { status: 503 })),
    html: () => Promise.resolve(new Response('<html>Sign in</html>')),
    malformed: () => Promise.resolve(new Response('{"page":1}')),
  };
  for (const [name, answer] of Object.entries(answers)) {
    it(`preserves selection policy when the authority is ${name}`, async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(TerminologyService);
      service.configure({ terminologyBaseUrl: 'https://terminology.example/' });
      globalThis.fetch = (() => answer()) as typeof fetch;
      await expect(service.allowsDefault({}, 'https://example.org/term', 'term')).resolves.toBe(true);
      await expect(service.verifyDefault({}, 'https://example.org/term')).resolves.toMatchObject({
        status: 'unavailable',
        code: 'semanticUnavailable',
      });
    });
  }
});
