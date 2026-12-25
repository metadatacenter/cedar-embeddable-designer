import { Injectable, signal } from '@angular/core';
import { CeeTemplateObject } from '../model/cee-preview';
import { CedConfig } from '../../ced-public-api';
import { LocalizedError, message, english } from '../../i18n/messages';
import { ValidationPolicy } from '../model/cedar-model/value-policy';
import { fetchWhenAllowed } from './rate-limit';

const LOOKUP_TIMEOUT_MS = 30_000;

/**
 * A host's endpoint base, in the one form the requests built on it hang their paths off.
 *
 * Accepts an absolute `http:` or `https:` URL, or a path from the root or from the page (`/…`, `./…`,
 * `../…`), and ends it in exactly one slash. Anything else is `null`, including another scheme such
 * as `javascript:` or `data:`, a protocol-relative `//host`, a URL that carries credentials, which
 * `fetch` refuses, and a query or fragment, which the appended paths would land inside. The Term
 * Picker applies the same rules to the terminology base CED passes on.
 */
export function normalizeEndpointUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[?#]/.test(trimmed)) return null;
  const slashed = `${trimmed.replace(/\/+$/, '')}/`;
  if (/^(\/(?!\/)|\.\.?\/)/.test(trimmed)) return slashed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  return slashed;
}

@Injectable({ providedIn: 'root' })
export class TerminologyService {
  /** Whether controlled-term search can run at all, for the panel to say so. */
  readonly configured = signal(false);

  /** The host's terminology base, passed to the version-aware term picker. */
  readonly baseUrl = signal<string | null>(null);

  configure(config: CedConfig): void {
    const normalized = normalizeEndpointUrl(config.terminologyBaseUrl);
    this.baseUrl.set(normalized);
    this.configured.set(normalized !== null);
  }

  /** Exact identifier verification; labels never participate in membership. */
  async verifyDefault(field: CeeTemplateObject, iri: string, signal?: AbortSignal): Promise<SemanticAnswer> {
    const base = this.baseUrl();
    if (!base)
      return { iri, status: 'notChecked', code: 'semanticNotChecked', message: english('terminology.notConfigured') };
    return verifySemantic(
      `${base}bioportal/validate-term`,
      { termIri: iri, valueConstraints: field['_valueConstraints'] ?? {} },
      iri,
      signal,
    );
  }

  /** Selection follows template save policy; document checks retain unverified warnings. */
  async allowsDefault(field: CeeTemplateObject, iri: string, _label: string, signal?: AbortSignal): Promise<boolean> {
    const result = await this.verifyDefault(field, iri, signal);
    return !ValidationPolicy.blocksSave(result.code, 'template');
  }
}

export interface SemanticAnswer {
  iri: string;
  status: 'passed' | 'failed' | 'notChecked' | 'unavailable';
  code: string;
  message: string;
}

/** Transport does not turn an unavailable authority into a non-existent identifier. */
export async function verifySemantic(
  url: string,
  body: unknown,
  iri: string,
  signal?: AbortSignal,
): Promise<SemanticAnswer> {
  const deadline = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
  try {
    const response = await fetchWhenAllowed(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      },
      LOOKUP_TIMEOUT_MS,
    );
    if (!response.ok) throw new LocalizedError(message('terminology.checkFailed', { status: String(response.status) }));
    const value: SemanticAnswer = await response.json();
    if (
      !value ||
      !ValidationPolicy.acceptsSemanticResult(
        !!body && typeof body === 'object' && Object.hasOwn(body, 'valueConstraints'),
        value.status,
        value.code,
      ) ||
      typeof value.message !== 'string' ||
      value.iri !== iri
    )
      throw new LocalizedError(message('terminology.unreadable'));
    return value;
  } catch {
    return { iri, status: 'unavailable', code: 'semanticUnavailable', message: english('terminology.unverified') };
  }
}
