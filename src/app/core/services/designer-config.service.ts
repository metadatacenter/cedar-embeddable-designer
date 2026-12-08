import { Injectable, inject } from '@angular/core';
import { CedConfig } from '../../ced-public-api';
import { TemplateService } from './template.service';
import { TerminologyService, normalizeEndpointUrl } from './terminology.service';

/** One accepted configuration per component, shared by its lookups and embedded CEF. */
@Injectable()
export class DesignerConfigService {
  private configured = false;
  private readonly template = inject(TemplateService);
  private readonly terminology = inject(TerminologyService);
  apply(value: unknown): void {
    if (value == null) return;
    if (this.configured) {
      console.warn(
        'CEDAR designer config ignored, because the designer is already configured. Create a new element to configure it differently.',
      );
      return;
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      console.warn('CEDAR designer config must be an object. Ignored.');
      return;
    }
    const accepted: CedConfig = {};
    for (const [key, base] of Object.entries(value)) {
      if (key !== 'terminologyBaseUrl' && key !== 'bridgeBaseUrl') {
        console.warn(`Unknown designer configuration key "${key}". Ignored.`);
      } else if (base !== undefined) {
        if (typeof base !== 'string') {
          console.warn(`Designer configuration key "${key}" must be a string. Ignored.`);
        } else if (base.trim()) {
          const normalized = normalizeEndpointUrl(base);
          if (normalized) {
            accepted[key] = normalized;
          } else {
            console.warn(
              `Designer configuration key "${key}" must be an http(s) or relative URL, without credentials, a query or a fragment. Ignored.`,
            );
          }
        }
      }
    }
    this.configured = true;
    this.terminology.configure(accepted);
    this.template.fieldEditorConfig.set(accepted);
  }
}
