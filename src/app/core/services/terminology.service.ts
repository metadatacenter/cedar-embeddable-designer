import { Injectable, signal } from '@angular/core';
import { CeeTemplateObject } from '../model/cee-preview';
import { CedConfig } from '../../ced-public-api';
import { LocalizedError, message, english } from '../../i18n/messages';
import { ValidationPolicy } from '../model/cedar-model/value-policy';

const LOOKUP_TIMEOUT_MS = 30_000;

/** Accepts http(s) absolute URLs and root/dot-relative paths (rejecting javascript:, data:, //, etc.). */
export function normalizeEndpointUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(\/(?!\/)|\.\.?\/)/.test(trimmed)) return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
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
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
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
