import { JsonSourcePolicy } from './cedar-template';

/**
 * What the designer needs from `<cedar-embeddable-editor>` to preview a template.
 *
 * CEE is a sibling web component, not a dependency: a host page loads both
 * scripts and neither bundles the other. That is the same arrangement the term
 * picker is in, and for the same reason — CEE is a form renderer weighing rather
 * more than this designer, and an author previewing a template wants the renderer
 * production uses rather than a second implementation of one.
 *
 * The shape below is declared here rather than imported, because CEE's package is
 * not installed and the designer uses two properties and one method of a much larger
 * element.
 */

/** The tag the host is expected to have registered. */
export const CEE_PREVIEW_TAG = 'cedar-embeddable-editor';

/**
 * A CEDAR artifact as CEE takes it.
 *
 * The index signature is the model library's `JsonNode`, so what the designer
 * already builds can be handed over without a cast.
 */
export interface CeeTemplateObject {
  readonly [key: string]: string | number | boolean | object | null | undefined;
}

/**
 * Older CEE and CEF read temporal precision and offsets only from the UI.
 * Mirror the effective rules on the disposable preview copy. Current readers
 * accept identical copies and retain constraint validation. Never write the
 * compatibility keys back into an author's template.
 */
export function editorPreview(artifact: CeeTemplateObject): CeeTemplateObject {
  const copy = JsonSourcePolicy.clone(artifact);
  function visit(node: CeeTemplateObject): void {
    const ui = node['_ui'] as Record<string, unknown> | undefined;
    const rules = node['_valueConstraints'] as CeeTemplateObject | undefined;
    if (ui?.['inputType'] === 'temporal' && rules) {
      for (const key of ['temporalGranularity', 'timezoneEnabled']) {
        if (rules[key] != null && ui[key] === undefined) ui[key] = rules[key];
      }
    }
    const children = node['properties'] as Record<string, CeeTemplateObject> | undefined;
    for (const child of Object.values(children ?? {})) {
      if (!child || typeof child !== 'object') continue;
      const items = child['items'];
      visit(child['type'] === 'array' && items && typeof items === 'object' ? (items as CeeTemplateObject) : child);
    }
  }
  visit(copy);
  return copy;
}

/**
 * The configuration a preview asks for.
 *
 * Constant, and no part of it derived from the template: CEE applies a
 * configuration once, so a preview whose configuration changed with its content
 * would be back to replacing the element. `showTemplateDescription` is always on
 * because CEE renders a description only where the template carries one, so
 * asking for it costs nothing on a template with none.
 */
export interface CeePreviewConfig {
  readonly readOnlyMode: boolean;
  readonly wrapFieldNames: true;
  readonly suppressEmptyFieldErrors: true;
  readonly showTemplateDescription: true;
  readonly showExpandCollapseAll: false;
  /** Leaves out the form's own header, which would name the wrapper a lone field is shown in. */
  readonly previewMode?: true;
  /** The language CEE renders the form in, which is the designer's own. */
  readonly defaultLanguage: string;
  /** The language CEE falls back to for a string its chosen map lacks. */
  readonly fallbackLanguage: 'en';
  /** Optional terminology server base URL forwarded from the designer's configuration. */
  readonly terminologyBaseUrl?: string;
  /** Optional external-authority bridge base URL forwarded from the designer's configuration. */
  readonly bridgeBaseUrl?: string;
}

export const CEE_PREVIEW_CONFIG: CeePreviewConfig = {
  readOnlyMode: true,
  wrapFieldNames: true,
  suppressEmptyFieldErrors: true,
  showTemplateDescription: true,
  showExpandCollapseAll: false,
  defaultLanguage: 'en',
  fallbackLanguage: 'en',
};

/**
 * The element, as the designer uses it.
 *
 * `config` is set-once: CEE accepts the first assignment and reports and ignores
 * any later one. `templateObject` is not, while no instance has been supplied —
 * each assignment builds the form afresh, which is what lets a preview follow an
 * author's edits without discarding the editor. A template keeping the previous
 * one's `@id` is an edit of it, and the new form keeps as much of what an author
 * entered while trying the form as it will take without showing an error.
 */
export interface CeePreviewElement extends HTMLElement {
  config: CeePreviewConfig;
  templateObject: CeeTemplateObject;
  /**
   * Scroll the form to a field or element, turning its page and opening the panels
   * around it. Optional, because a host may load a CEE that predates it, and the
   * preview then simply stays where it is.
   */
  readonly reveal?: (location: { path: string[] }, options?: { focus?: boolean }) => Promise<boolean>;
}

/** Whether a host has loaded CEE, which decides whether a preview can be offered. */
export function ceePreviewAvailable(registry: Pick<CustomElementRegistry, 'get'> = customElements): boolean {
  return registry.get(CEE_PREVIEW_TAG) !== undefined;
}

/**
 * A configured editor, with no template in it yet.
 *
 * One of these lasts as long as the panel: the caller keeps it and assigns each
 * new template to it.
 *
 * Read-only is the default; editable mode lets an author try filling in the form.
 * Preview answers are temporary and never change the authored template. Switching
 * modes requires a new element because CEE applies configuration once, and so does
 * switching language: CEE renders in the designer's language, falling back to English.
 *
 * Expand All and Collapse All are off for the same reason. The designer has its
 * own controls over the same template beside the preview, and a second set acting
 * on a copy of it is two answers to one question. Each section still opens and
 * closes on its own header.
 *
 * The template is assigned by the caller once the element is in the document,
 * which is the order CEE's own hosts use, and again whenever it changes.
 */
export function createCeePreview(
  factory: Pick<Document, 'createElement'> = document,
  readOnly = true,
  language = 'en',
  endpoints: { terminologyBaseUrl?: string; bridgeBaseUrl?: string } = {},
  fieldDocument = false,
): CeePreviewElement {
  const editor = factory.createElement(CEE_PREVIEW_TAG) as CeePreviewElement;
  editor.setAttribute('density', 'compact');
  editor.config = {
    ...CEE_PREVIEW_CONFIG,
    ...endpoints,
    ...(fieldDocument ? { previewMode: true } : {}),
    readOnlyMode: readOnly,
    defaultLanguage: language,
  };
  return editor;
}
