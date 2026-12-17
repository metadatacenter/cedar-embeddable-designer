import { CSP_NONCE } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { createCustomElement } from '@angular/elements';
import { CedarEmbeddableFieldDesignerElementComponent } from './app/element/cedar-embeddable-field-designer.element';
import { CedarEmbeddableValueConstraintDesignerElementComponent } from './app/element/cedar-embeddable-value-constraint-designer.element';
import { appConfig } from './app/app.config';
import { CedarEmbeddableDesignerElementComponent } from './app/element/cedar-embeddable-designer.element';
import {
  CED_CUSTOM_ELEMENT_NAME,
  CEFD_CUSTOM_ELEMENT_NAME,
  CEVCD_CUSTOM_ELEMENT_NAME,
  CedarDesignerBootstrapState,
  bootstrapCedarDesignerOnce,
  createDesignerCustomElement,
  createFieldDesignerCustomElement,
  createValueConstraintDesignerCustomElement,
  defineCustomElementOnce,
  resolveCspNonce,
} from './app/custom-element';
import { version } from '../package.json';

const scriptNonce =
  typeof document !== 'undefined' && document.currentScript instanceof HTMLScriptElement
    ? document.currentScript.nonce || document.currentScript.getAttribute('nonce')
    : null;

/**
 * Register the designer as a custom element, and do nothing else.
 *
 * `createApplication` rather than `bootstrapApplication`: nothing on the page is
 * bootstrapped by us. The host decides where and when a `<cedar-embeddable-designer>`
 * appears, and the application exists only to give the element an injector.
 */
bootstrapCedarDesignerOnce(
  window as Window & CedarDesignerBootstrapState,
  () => {
    (window as Window & CedarDesignerBootstrapState).cedarEmbeddableDesignerVersion = version;
    const nonce = resolveCspNonce(typeof document === 'undefined' ? undefined : document, scriptNonce);
    const config = nonce
      ? { ...appConfig, providers: [...appConfig.providers, { provide: CSP_NONCE, useValue: nonce }] }
      : appConfig;
    return createApplication(config).then((application) => {
      const definedField = defineCustomElementOnce(
        () =>
          createFieldDesignerCustomElement(
            createCustomElement(CedarEmbeddableFieldDesignerElementComponent, { injector: application.injector }),
          ),
        customElements,
        CEFD_CUSTOM_ELEMENT_NAME,
      );
      const definedDesigner = defineCustomElementOnce(
        () =>
          createDesignerCustomElement(
            createCustomElement(CedarEmbeddableDesignerElementComponent, { injector: application.injector }),
          ),
        customElements,
        CED_CUSTOM_ELEMENT_NAME,
      );
      const definedValueConstraint = defineCustomElementOnce(
        () =>
          createValueConstraintDesignerCustomElement(
            createCustomElement(CedarEmbeddableValueConstraintDesignerElementComponent, {
              injector: application.injector,
            }),
          ),
        customElements,
        CEVCD_CUSTOM_ELEMENT_NAME,
      );
      if (!definedField && !definedDesigner && !definedValueConstraint) {
        application.destroy();
      }
      return application;
    });
  },
  (error: unknown) => console.error(`<${CED_CUSTOM_ELEMENT_NAME}> failed to register`, error),
  () =>
    typeof customElements !== 'undefined' &&
    Boolean(customElements.get(CED_CUSTOM_ELEMENT_NAME)) &&
    Boolean(customElements.get(CEFD_CUSTOM_ELEMENT_NAME)) &&
    Boolean(customElements.get(CEVCD_CUSTOM_ELEMENT_NAME)),
);
