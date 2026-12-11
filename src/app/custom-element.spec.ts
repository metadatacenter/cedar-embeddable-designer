import type { NgElementConstructor } from '@angular/elements';
import type {
  CedarEmbeddableDesignerElement,
  CedarEmbeddableFieldDesignerElement,
  CedJsonObject,
  CedValidationReport,
} from './ced-public-api';
import {
  CED_CUSTOM_ELEMENT_NAME,
  CedarDesignerBootstrapState,
  bootstrapCedarDesignerOnce,
  createDesignerCustomElement,
  createFieldDesignerCustomElement,
  defineCustomElementOnce,
  hasCustomElementListener,
  resolveCspNonce,
} from './custom-element';

describe('CED custom element bootstrap and public members', () => {
  it('claims bootstrap once and skips when elements are already defined', () => {
    const state: CedarDesignerBootstrapState = {};
    const pending = new Promise<void>(() => undefined);
    let calls = 0;

    bootstrapCedarDesignerOnce(
      state,
      () => {
        calls++;
        return pending;
      },
      () => undefined,
    );
    bootstrapCedarDesignerOnce(
      state,
      () => {
        calls++;
        return Promise.resolve();
      },
      () => undefined,
    );
    expect(calls).toBe(1);
    expect(state.cedarEmbeddableDesignerBootstrap).toBe(pending);

    const alreadyState: CedarDesignerBootstrapState = {};
    bootstrapCedarDesignerOnce(
      alreadyState,
      () => {
        calls++;
        return Promise.resolve();
      },
      () => undefined,
      () => true,
    );
    expect(calls).toBe(1);
    expect(alreadyState.cedarEmbeddableDesignerBootstrap).toBeUndefined();
  });

  it('resolves CSP nonces from ngCspNonce, meta, and script in order', () => {
    const makeDoc = (bodyAttr: string | null, childAttr: string | null, metaContent: string | null) =>
      ({
        body: {
          getAttribute: (name: string) => (name === 'ngCspNonce' ? bodyAttr : null),
          querySelector: () => (childAttr ? { getAttribute: () => childAttr } : null),
        },
        querySelector: () => (metaContent ? { getAttribute: () => metaContent } : null),
      }) as unknown as Document;

    expect(resolveCspNonce(makeDoc('body-n', 'child-n', 'meta-n'), 'script-n')).toBe('body-n');
    expect(resolveCspNonce(makeDoc(null, 'child-n', 'meta-n'), 'script-n')).toBe('child-n');
    expect(resolveCspNonce(makeDoc(null, null, 'meta-n'), 'script-n')).toBe('meta-n');
    expect(resolveCspNonce(makeDoc(null, null, null), ' script-n ')).toBe('script-n');
    expect(resolveCspNonce(makeDoc(null, null, null), '   ')).toBeNull();
  });

  it('reports whether defineCustomElementOnce registered the element', () => {
    const defined = new Map<string, CustomElementConstructor>();
    const registry = {
      get: (name: string) => defined.get(name),
      define: (name: string, ctor: CustomElementConstructor) => defined.set(name, ctor),
    };
    const ctor = class extends HTMLElement {};
    expect(defineCustomElementOnce(() => ctor, registry, CED_CUSTOM_ELEMENT_NAME)).toBe(true);
    expect(defineCustomElementOnce(() => ctor, registry, CED_CUSTOM_ELEMENT_NAME)).toBe(false);
  });

  it('provides safe pre-connect behavior, prevents overwrites, and runs validateArtifact before connect', () => {
    class FakeNgElement extends HTMLElement {
      ngElementStrategy = {
        getInputValue: () => undefined,
      };
    }

    const DesignerCtor = createDesignerCustomElement(FakeNgElement as unknown as NgElementConstructor<unknown>);
    const FieldCtor = createFieldDesignerCustomElement(FakeNgElement as unknown as NgElementConstructor<unknown>);
    customElements.define('ced-test-designer-el', DesignerCtor);
    customElements.define('ced-test-field-el', FieldCtor);

    const designer = document.createElement('ced-test-designer-el') as unknown as CedarEmbeddableDesignerElement;
    const field = document.createElement('ced-test-field-el') as unknown as CedarEmbeddableFieldDesignerElement;

    expect(designer.isDirty).toBe(false);
    expect(designer.canSave).toBe(false);
    expect(designer.validationReport).toEqual({ valid: false, canSave: false, issues: [] });
    expect(designer.revealValidationFinding('/properties/x')).toBe(false);
    expect(() => designer.loadArtifact({})).toThrow(/Connect <cedar-embeddable-designer>/);
    const verdict = designer.validateArtifact({} as CedJsonObject, 'template');
    expect(verdict.canSave).toBe(false);
    expect(verdict.valid).toBe(verdict.isValid);

    expect(field.currentArtifact).toBeNull();
    expect(field.isDirty).toBe(false);
    expect(field.canSave).toBe(false);
    expect(() => field.newArtifact('text')).toThrow(/Connect <cedar-embeddable-field-designer>/);

    // Typed addEventListener/removeEventListener + HTMLElementEventMap compile cleanly.
    const onVal = (e: CustomEvent<CedValidationReport>) => void e.detail.canSave;
    const onKey = (e: KeyboardEvent) => void e.key;
    designer.addEventListener('validationChange', onVal);
    designer.removeEventListener('validationChange', onVal);
    designer.addEventListener('keydown', onKey);
    designer.removeEventListener('keydown', onKey);
    field.addEventListener('validationChange', onVal);
    field.removeEventListener('validationChange', onVal);
    field.addEventListener('keydown', onKey);
    field.removeEventListener('keydown', onKey);
  });

  it('tracks real DOM listener presence for tracked output events across add, remove, once, and signal abort', () => {
    class FakeNgElement extends HTMLElement {
      ngElementStrategy = { getInputValue: () => undefined };
    }
    const Ctor = createDesignerCustomElement(FakeNgElement as unknown as NgElementConstructor<unknown>);
    const tag = 'ced-test-listener-tracker-el';
    if (!customElements.get(tag)) customElements.define(tag, Ctor);
    const el = document.createElement(tag);

    expect(hasCustomElementListener(el, 'artifactChange')).toBe(false);
    expect(hasCustomElementListener(el, 'templateChange')).toBe(false);
    expect(hasCustomElementListener(document.createElement('div'), 'artifactChange')).toBeUndefined();

    const listener = () => undefined;
    el.addEventListener('artifactChange', listener);
    expect(hasCustomElementListener(el, 'artifactChange')).toBe(true);
    expect(hasCustomElementListener(el, 'templateChange')).toBe(false);
    el.removeEventListener('artifactChange', listener);
    expect(hasCustomElementListener(el, 'artifactChange')).toBe(false);

    el.addEventListener('templateChange', listener, { once: true });
    expect(hasCustomElementListener(el, 'templateChange')).toBe(true);
    el.dispatchEvent(new CustomEvent('templateChange', { detail: {} }));
    expect(hasCustomElementListener(el, 'templateChange')).toBe(false);

    // Test AbortSignal cleanup on a minimal target (jsdom+Zone rejects Node AbortSignal on DOM EventTarget).
    class StubTarget {
      ngElementStrategy = { getInputValue: () => undefined };
      addEventListener(): void {
        /* no-op */
      }
      removeEventListener(): void {
        /* no-op */
      }
      dispatchEvent(): boolean {
        return true;
      }
    }
    const SignalCtor = createDesignerCustomElement(StubTarget as unknown as NgElementConstructor<unknown>);
    const signalEl = new (SignalCtor as unknown as new () => Element)();
    const controller = new AbortController();
    signalEl.addEventListener('validationChange', listener, { signal: controller.signal });
    expect(hasCustomElementListener(signalEl, 'validationChange')).toBe(true);
    controller.abort();
    expect(hasCustomElementListener(signalEl, 'validationChange')).toBe(false);
  });
});
