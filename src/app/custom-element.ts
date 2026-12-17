import type { NgElement, NgElementConstructor } from '@angular/elements';
import type { CedArtifactKind, CedArtifactVerdict, CedJsonObject, CedValidationReport } from './ced-public-api';
import { isValueConstraintJson, JsonSourcePolicy, validateValueConstraintArtifact } from './core/model/cedar-template';
import { SchemaArtifactValidator } from './core/model/cedar-model/value-policy';

export const CED_CUSTOM_ELEMENT_NAME = 'cedar-embeddable-designer';
export const CEFD_CUSTOM_ELEMENT_NAME = 'cedar-embeddable-field-designer';
export const CEVCD_CUSTOM_ELEMENT_NAME = 'cedar-embeddable-value-constraint-designer';

export interface CedarDesignerBootstrapState {
  cedarEmbeddableDesignerBootstrap?: Promise<unknown>;
  cedarEmbeddableDesignerVersion?: string;
}

type CustomElementRegistryLike = Pick<CustomElementRegistry, 'define' | 'get'>;

/**
 * Resolve the page's CSP nonce for `<style>` tags installed by standalone bundles.
 *
 * Matches CEE and CETP: checks `ngCspNonce` on `<body>` or any descendant, then
 * `<meta name="csp-nonce">`, then the `<script>` element that loaded the bundle.
 */
export function resolveCspNonce(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  scriptNonce: string | null = null,
): string | null {
  if (!doc) return null;
  const nonce =
    doc.body?.getAttribute('ngCspNonce') ||
    doc.body?.querySelector('[ngCspNonce]')?.getAttribute('ngCspNonce') ||
    doc.querySelector('meta[name="csp-nonce"]')?.getAttribute('content') ||
    scriptNonce;
  return nonce ? nonce.trim() || null : null;
}

/**
 * Claim the page-wide CED bootstrap slot before Angular starts asynchronously.
 *
 * Prevents a second copy of the bundle from starting a redundant Angular application
 * while the first is still booting or after the custom elements are already defined.
 */
export function bootstrapCedarDesignerOnce(
  state: CedarDesignerBootstrapState,
  bootstrap: () => Promise<unknown>,
  reportError: (error: unknown) => void,
  alreadyDefined: () => boolean = () => false,
): void {
  if (state.cedarEmbeddableDesignerBootstrap || alreadyDefined()) {
    return;
  }

  const bootstrapPromise = bootstrap();
  state.cedarEmbeddableDesignerBootstrap = bootstrapPromise;
  void bootstrapPromise.catch(reportError);
}

/**
 * Attach read-only getters and non-writable methods to an Angular Elements constructor.
 *
 * Keeps getters and methods off `observedAttributes`, prevents accidental overwrites,
 * and provides safe pre-connect defaults or clear errors before `connectedCallback()`.
 */
export function withPublicMembers<T>(
  base: NgElementConstructor<T>,
  getters: Readonly<Record<string, () => unknown>>,
  methods: Readonly<Record<string, (...args: unknown[]) => unknown>>,
): CustomElementConstructor {
  class ExtendedElement extends (base as unknown as typeof HTMLElement) {}
  for (const [name, fallback] of Object.entries(getters)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      get(this: NgElement) {
        const value = this.ngElementStrategy.getInputValue(name);
        return value === undefined ? fallback() : value;
      },
      configurable: true,
      enumerable: true,
    });
  }
  for (const [name, fallback] of Object.entries(methods)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      value(this: NgElement, ...args: unknown[]) {
        const fn = this.ngElementStrategy.getInputValue(name);
        if (typeof fn === 'function') {
          return (fn as (...callArgs: unknown[]) => unknown)(...args);
        }
        return fallback(...args);
      },
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
  return ExtendedElement;
}

const emptyValidationReport = (): CedValidationReport => ({ valid: false, canSave: false, issues: [] });

const requireConnected = (tag: string, method: string): never => {
  throw new Error(`Connect <${tag}> to the document before calling ${method}().`);
};

export function validateSchemaArtifact(artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict {
  if (kind === 'value-constraint' || (!kind && isValueConstraintJson(artifact))) {
    return validateValueConstraintArtifact(artifact);
  }
  const verdict = JsonSourcePolicy.clone(SchemaArtifactValidator.validate(artifact, kind));
  return { ...verdict, valid: verdict.isValid };
}

const staticValidateArtifact = (artifact: unknown, kind?: unknown): CedArtifactVerdict =>
  validateSchemaArtifact(artifact as CedJsonObject, kind as CedArtifactKind);

export function createDesignerCustomElement<T>(base: NgElementConstructor<T>): CustomElementConstructor {
  return withPublicMembers(
    base,
    {
      currentTemplate: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'currentTemplate'),
      currentArtifact: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'currentArtifact'),
      isDirty: () => false,
      canSave: () => false,
      hasDetachedBindings: () => false,
      validationReport: emptyValidationReport,
    },
    {
      loadArtifact: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'loadArtifact'),
      newArtifact: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'newArtifact'),
      captureDraft: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'captureDraft'),
      restoreDraft: () => requireConnected(CED_CUSTOM_ELEMENT_NAME, 'restoreDraft'),
      revealValidationFinding: () => false,
      validate: emptyValidationReport,
      validateArtifact: staticValidateArtifact,
    },
  );
}

export function createFieldDesignerCustomElement<T>(base: NgElementConstructor<T>): CustomElementConstructor {
  return withPublicMembers(
    base,
    {
      currentArtifact: () => null,
      isDirty: () => false,
      canSave: () => false,
      hasDetachedBindings: () => false,
      validationReport: emptyValidationReport,
    },
    {
      loadArtifact: () => requireConnected(CEFD_CUSTOM_ELEMENT_NAME, 'loadArtifact'),
      newArtifact: () => requireConnected(CEFD_CUSTOM_ELEMENT_NAME, 'newArtifact'),
      captureDraft: () => requireConnected(CEFD_CUSTOM_ELEMENT_NAME, 'captureDraft'),
      restoreDraft: () => requireConnected(CEFD_CUSTOM_ELEMENT_NAME, 'restoreDraft'),
      revealValidationFinding: () => false,
      validate: emptyValidationReport,
      validateArtifact: staticValidateArtifact,
    },
  );
}

export function createValueConstraintDesignerCustomElement<T>(base: NgElementConstructor<T>): CustomElementConstructor {
  return withPublicMembers(
    base,
    {
      currentArtifact: () => null,
      isDirty: () => false,
      canSave: () => false,
      validationReport: emptyValidationReport,
    },
    {
      loadArtifact: () => requireConnected(CEVCD_CUSTOM_ELEMENT_NAME, 'loadArtifact'),
      newArtifact: () => requireConnected(CEVCD_CUSTOM_ELEMENT_NAME, 'newArtifact'),
      captureDraft: () => requireConnected(CEVCD_CUSTOM_ELEMENT_NAME, 'captureDraft'),
      restoreDraft: () => requireConnected(CEVCD_CUSTOM_ELEMENT_NAME, 'restoreDraft'),
      revealValidationFinding: () => false,
      validate: emptyValidationReport,
      validateArtifact: staticValidateArtifact,
    },
  );
}

/**
 * Register the designer without replacing a definition an earlier bundle supplied.
 *
 * `customElements.define` throws on a tag that is already defined, so a page that
 * loads two copies of this bundle would fail on the second rather than keep the
 * one it has.
 */
export function defineCustomElementOnce(
  createElement: () => CustomElementConstructor,
  registry: CustomElementRegistryLike = customElements,
  name = CED_CUSTOM_ELEMENT_NAME,
): boolean {
  if (registry.get(name)) {
    return false;
  }

  registry.define(name, createElement());
  return true;
}
