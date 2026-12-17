/** Options for adopting a saved artifact without resetting inspection state. */
export interface CedLoadOptions {
  /** Retain tabs, expansion and selection for matching deployment paths and field types. */
  preserveView?: boolean;
}

/** Opaque JSON recovery state, including unfinished controls; never submit it as an artifact. */
export interface CedRecoveryDraft {
  format: 'cedar-designer-draft';
  version: 1;
  kind: 'template' | 'element' | 'field' | 'value-constraint';
  state: string;
}

/**
 * The contract an embedding page programs against.
 *
 * Everything here is deliberately self-contained: no imports, and no reference to
 * a type declared elsewhere in the designer. That is not tidiness — it is what
 * lets `tsc --emitDeclarationOnly` turn this one file into the `.d.ts` the npm
 * package ships, without dragging in paths that exist only in this repository.
 *
 * Types only, with no runtime values, and that is a constraint rather than a
 * style. The shipped bundle is a script that registers a custom element and
 * exports nothing at all, so a `const` declared here would satisfy a host's
 * compiler and then be `undefined` at runtime.
 */

/**
 * A language the designer's own text is available in.
 *
 * Assigning any other value to an element's `language` selects English.
 */
export type CedLanguage = 'en' | 'hu';

/** A configuration key, as a type. */
export type CedConfigKey = keyof CedConfig;

/**
 * The configuration the designer accepts.
 *
 * Every key is optional, and an omitted key takes its default.
 */
export interface CedConfig {
  /**
   * Base for controlled-term search. A missing trailing slash is normalized.
   *
   * Identifies the CEDAR terminology server, and nothing below it: the search
   * path hangs off this and is the designer's own. Unset, the controlled-term
   * panel offers no terms, and the designer says so once.
   *
   * There is no default. A hardcoded production endpoint is one an embedder
   * reaches without asking and without knowing.
   */
  terminologyBaseUrl?: string;
  /** Base URL for external-authority default lookups through CEF. A missing trailing slash is normalized. */
  bridgeBaseUrl?: string;
}

/** A preset the Preferences dialog offers. Choosing one sets every preference its definition holds. */
export type CedPreset = 'basic' | 'semantic' | 'modular';

/** The preferences one preset sets. */
export interface CedPresetDefinition {
  /** Whether a field's settings offer the Required control. */
  showRequired: boolean;
  /** Whether a field's settings offer the Allow multiple control. */
  showAllowMultiple: boolean;
  /** Whether the designer offers to add an element. */
  showElements: boolean;
  /** The field types the type pickers leave out, in the order `CedFieldType` lists them. */
  hiddenFieldTypes: CedFieldType[];
}

/**
 * An author's preferences, as the designer reports them and as a host stores them.
 *
 * The designer keeps preferences in memory, for one element. A host that wants them to outlast
 * the element stores the value `preferencesChange` carries and assigns it to `preferences` on a
 * later element. The value is plain JSON, so `JSON.stringify` and `JSON.parse` carry it.
 *
 * A preference changes which controls the designer offers and never changes the document. A field
 * of a hidden type or an element that an artifact already holds stays in it.
 */
export interface CedPreferences extends CedPresetDefinition {
  /** Where the author picks a field type: beside the insertion point, or in the library sidebar. */
  fieldSelectionStyle: 'inline' | 'sidebar';
  /** What each preset sets. The author can redefine a preset, so the definitions travel with the preferences. */
  presets: Record<CedPreset, CedPresetDefinition>;
}

/**
 * The preferences a host assigns.
 *
 * Every key is optional, and an omitted key takes the designer's default. A state stored by an
 * earlier version therefore remains assignable after a later version adds a preference.
 */
export interface CedPreferencesInput extends Partial<Omit<CedPreferences, 'presets'>> {
  presets?: Partial<Record<CedPreset, Partial<CedPresetDefinition>>>;
}

/** Exact numeric artifact atom; use String(value) to inspect it without rounding. */
export interface CedExactNumber {
  readonly cedarExactDecimal: true;
  toString(): string;
  toJSON(): unknown;
}
/** A JSON-serialisable value, as it appears in a CEDAR artifact. */
export type CedJsonValue = string | number | CedExactNumber | boolean | null | CedJsonObject | CedJsonValue[];

export interface CedJsonObject {
  [key: string]: CedJsonValue;
}

/**
 * What the change events carry: the complete template or element as CEDAR JSON-LD.
 *
 * The same document the CEDAR artifact server accepts, written by the CEDAR
 * model library rather than by the designer.
 */
export type CedTemplate = CedJsonObject;

/**
 * The element, as a host sees it.
 *
 * `artifact` (and its legacy alias `template`) takes CEDAR JSON-LD or CEDAR YAML — an object, or a string in
 * either serialization. A source that cannot be read is reported to the console
 * rather than thrown, because assigning a property should not fail inside the
 * host's own code.
 */
export interface CedarEmbeddableDesignerElement extends HTMLElement {
  config: CedConfig | null;
  /**
   * The language of the designer's own text, also settable as the `language` attribute.
   *
   * It may change at any time, and the designer, the term pickers it embeds and its CEE
   * preview follow. An unsupported value selects English, which is also the default. The
   * content of the template is never translated.
   */
  get language(): CedLanguage;
  set language(value: CedLanguage | string | null);
  /**
   * Host read-only mode: inspection and the validation report remain available;
   * editing, saving and inline authoring error markers are disabled.
   */
  readOnly: boolean;
  /**
   * The author's preferences. Reading the property returns the complete current state.
   *
   * An assignment replaces the state and may come at any time. An omitted key takes its default,
   * and `null` restores every default. A value the designer cannot use is reported to the console
   * and leaves the affected preference as it was or at its default; an assignment never throws.
   */
  get preferences(): CedPreferences;
  set preferences(value: CedPreferencesInput | null);
  /**
   * The complete preferences after the author changes one of them or redefines a preset. An
   * assignment to `preferences` is not reported back, and nothing is reported at startup.
   */
  addEventListener(
    type: 'preferencesChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedPreferences>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'preferencesChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedPreferences>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /** Host-owned repository search and artifact retrieval. Replaceable between documents. */
  childSource: CedChildSource | null;
  /** Host-owned published value-constraint lookup for field binding. */
  valueConstraintSource: CedValueConstraintSource | null;
  /** True when the author detached at least one bound field since the last load. */
  readonly hasDetachedBindings: boolean;
  /** A template or element document. The legacy property name remains supported. */
  template: CedJsonObject | string | null;
  /**
   * Assign a CEDAR template or element as JSON or YAML. Unreadable input is logged to the console
   * rather than thrown, preserving the open document (use `loadArtifact` when failures must throw).
   */
  artifact: CedJsonObject | string | null;
  /** Load a document synchronously; throws if it cannot be read. */
  loadArtifact(source: CedJsonObject | string, options?: CedLoadOptions): void;
  captureDraft(): CedRecoveryDraft;
  /** Throws before replacing the working document if the draft cannot be restored. */
  restoreDraft(draft: CedRecoveryDraft): void;
  /** Start an empty template or element, without the demo's starter fields. */
  newArtifact(kind: 'template' | 'element'): void;
  /** Includes invalid, uncommitted setting edits. Reset by loading a saved document. */
  readonly isDirty: boolean;
  addEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /** Findings for the current accepted artifact; replaced by assignment, cleared by an accepted edit or load. */
  set validationFindings(findings: CedHostFinding[]);
  /** Reveal a mapped host finding; false for stale or unsupported paths. */
  revealValidationFinding(location: string): boolean;
  readonly validationReport: CedValidationReport;
  readonly canSave: boolean;
  validate(): CedValidationReport;
  /**
   * The CEDAR meta-schema's verdict on any schema artifact, not only the open one: the same check the
   * designer applies to its own document. `kind` is read from the artifact's `@type` when omitted.
   */
  validateArtifact(artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict;
  addEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedValidationReport>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedValidationReport>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /** The complete open artifact. May throw for an invalid draft; check `canSave` first. */
  readonly currentArtifact: CedJsonObject;
  /** Legacy alias of `currentArtifact`. May throw for an invalid draft; check `canSave` first. */
  readonly currentTemplate: CedTemplate;
  addEventListener(
    type: 'templateChange' | 'artifactChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedTemplate>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'templateChange' | 'artifactChange',
    listener: ((this: CedarEmbeddableDesignerElement, event: CustomEvent<CedTemplate>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

declare global {
  interface Window {
    /** Promise for the page-wide CED Angular bootstrap that claimed registration. */
    cedarEmbeddableDesignerBootstrap?: Promise<unknown>;
    /** Version of the CED bundle that won the page-wide bootstrap slot. */
    cedarEmbeddableDesignerVersion?: string;
  }

  interface HTMLElementTagNameMap {
    'cedar-embeddable-designer': CedarEmbeddableDesignerElement;
    'cedar-embeddable-field-designer': CedarEmbeddableFieldDesignerElement;
    'cedar-embeddable-value-constraint-designer': CedarEmbeddableValueConstraintDesignerElement;
  }
}

export interface CedHostFinding {
  /** JSON Pointer into the schema artifact, including properties and items segments. */
  location: string;
  message: string;
  severity: 'error' | 'warning';
}

/**
 * Settings validation includes unsaved edits; IDs are stable within this document session.
 *
 * `label` and `message` are written for the author, in the element's `language`. `tab`
 * and `code` are identifiers, and stay the same in every language.
 */
export interface CedValidationIssue {
  nodeId: number;
  path: number[];
  label: string;
  setting: string;
  tab: string;
  code: string;
  message: string;
  severity: 'error' | 'warning';
  source: 'model' | 'draft' | 'host';
  location?: string;
  /** Unsupported paths remain in the report without navigating to an unrelated control. */
  unmapped?: boolean;
  /**
   * Whether the designer's error summary lists the issue. A name nobody has touched yet, and a new
   * choice field's blank starter option, block saving without being listed until the author
   * reaches them.
   */
  shown: boolean;
}
/**
 * A shape the loaded artifact stored that the designer cannot represent and the CEDAR validator refuses.
 * The designer's projection of the artifact holds `value` in its place, or nothing when there is no
 * `value`. A host that merges the projection into the stored artifact, retaining what the author did not
 * change, applies each of these to its stored copy first. A retained branch then cannot carry a refused
 * shape into a save that the server would reject and the author could not repair.
 */
export interface CedSupersededShape {
  /** JSON Pointer into the artifact as it was loaded. */
  location: string;
  /**
   * - `numberType`: a numeric field whose datatype is missing or unsupported, which the designer reads as `value`.
   * - `termDefault`: a controlled-term field whose default is stored as text rather than as a term.
   * - `fieldOrder`: an order on a field, which has no children to order.
   * - `termTextConstraint`: a length limit or pattern on a controlled-term field, which the validator would
   *   apply to the IRI of any term chosen as its default.
   */
  code: 'numberType' | 'termDefault' | 'fieldOrder' | 'termTextConstraint';
  value?: CedJsonValue;
}

export type CedArtifactKind = 'template' | 'element' | 'field' | 'value-constraint';
export type CedValueConstraintFamily = 'iri' | 'text' | 'numeric' | 'temporal' | 'duration' | 'boolean';

/** A summary of a published standalone value constraint returned by the embedding host. */
export interface CedValueConstraintSummary {
  id: string;
  name: string;
  description?: string | null;
  version?: string | null;
  status?: string | null;
  datatype?: string | null;
}

/** Host-owned repository search and retrieval for binding fields to published value constraints. */
export interface CedValueConstraintSource {
  search(
    query: string,
    options: { signal: AbortSignal; cursor?: string },
  ): Promise<{
    results: CedValueConstraintSummary[];
    nextCursor?: string;
  }>;
  load(id: string, options: { version?: string; signal: AbortSignal }): Promise<CedJsonObject>;
  versions?(id: string, options: { signal: AbortSignal }): Promise<CedArtifactVersion[] | null>;
  open?(id: string): void;
}

/** One reason the CEDAR meta-schema gives for its verdict on an artifact. */
export interface CedArtifactFinding {
  code: string;
  category: 'structural' | 'constraint' | 'completeness' | 'verification';
  /** JSON Pointer into the artifact, including array indexes and the offending property. */
  path: string;
  message: string;
  verificationStatus?: 'passed' | 'failed' | 'notChecked' | 'unavailable';
}

/**
 * What `validateArtifact` returns. `canSave` is false exactly when a finding would make the CEDAR
 * server refuse to store the artifact. `isValid` is false also when an applicable check could not run.
 */
export interface CedArtifactVerdict {
  findings: CedArtifactFinding[];
  structurallyValid: boolean;
  canSave: boolean;
  valid: boolean;
  /** Compatibility alias of `valid`. */
  isValid: boolean;
}

/** One semantic membership or existence check outcome in a designer validation report. */
export interface CedSemanticCheck {
  nodeId: number;
  path: number[];
  iri: string;
  code: string;
  message: string;
  status: 'passed' | 'failed' | 'notChecked' | 'unavailable';
}

export interface CedValidationReport {
  /**
   * The stored shapes the designer's projection superseded when the artifact was loaded, listed only when
   * there are any. They never affect `valid` or `canSave`, and they stay the same until the next load.
   */
  superseded?: CedSupersededShape[];
  /** Semantic coverage is independent of local consistency and save permission. */
  semanticChecks?: CedSemanticCheck[];
  /** Save remains unavailable while bounded pattern checks are running. */
  pendingValidation?: boolean;
  valid: boolean;
  canSave: boolean;
  issues: CedValidationIssue[];
}

/** A permission-filtered first-class artifact returned by the embedding host. */
export interface CedChildResult {
  id: string;
  name: string;
  type: 'field' | 'element';
  createdOn?: string | null;
  modifiedOn?: string | null;
  version?: string | null;
  status?: string | null;
}
export interface CedChildSource {
  /** Return one page. Omit nextCursor on the final page; honor the abort signal. */
  search(
    query: string,
    options: { signal: AbortSignal; cursor?: string },
  ): Promise<{
    results: CedChildResult[];
    nextCursor?: string;
  }>;
  /** Fetch the complete JSON-LD artifact, using the host's authentication. */
  load(result: CedChildResult, options: { signal: AbortSignal }): Promise<CedJsonObject>;
  /**
   * Every version of the artifact's version line that the user can read, newest first, or null
   * when the artifact itself cannot be read because it was deleted or the user has no access.
   * Reject only when the lookup itself fails. Without this method the Version tab offers nothing
   * that needs a stored origin.
   */
  versions?(reference: CedArtifactReference, options: { signal: AbortSignal }): Promise<CedArtifactVersion[] | null>;
  /**
   * Whether every instance that is valid under `current` stays valid under `candidate`. Both are
   * complete JSON-LD artifacts of the same type. This guarantee is distinct from checking only
   * currently stored instances. Without this method upgrades carry no verdict and the host must
   * enforce its update policy when saving. A document edit retires the assessment.
   */
  compatibility?(
    current: CedJsonObject,
    candidate: CedJsonObject,
    options: {
      type: CedChildResult['type'];
      signal: AbortSignal;
      /** The full open document and exact proposed document, including retained placement. */
      document: CedJsonObject;
      replacement: CedJsonObject;
    },
  ): Promise<CedCompatibility>;
  /**
   * Store a child as a new reusable artifact, as a draft or published, and return it as stored.
   * The stored artifact may carry an identifier, version and dates of the repository's choosing.
   */
  save?(
    artifact: CedJsonObject,
    options: { type: CedChildResult['type']; publish: boolean; signal: AbortSignal },
  ): Promise<CedJsonObject>;
  /** Show a stored artifact to the user, for example in another browser tab. */
  open?(reference: CedArtifactReference): void;
}

/** A stored artifact, identified by its `@id`. */
export interface CedArtifactReference {
  id: string;
  type: 'field' | 'element' | 'template';
}

/** One version of a stored artifact, as a `versions` lookup returns it. */
export interface CedArtifactVersion {
  id: string;
  name: string;
  version: string | null;
  publicationStatus: 'bibo:draft' | 'bibo:published' | null;
  /** Display text for the artifact's owner and folder, where the user may see them. */
  owner?: string | null;
  folder?: string | null;
}

/**
 * A host's verdict on replacing one version of a child with another.
 *
 * `invalidatedInstances` counts the instances of the open template that the replacement would
 * invalidate. A breaking replacement is refused while that count is above zero, because those
 * instances belong to this version of the template. For a breaking replacement the count must be
 * an explicit nonnegative safe integer, including zero to permit replacement. Missing, invalid or
 * contradictory answers withhold replacement. The server must enforce the same policy at write
 * time, including instances created after this assessment.
 */
export interface CedCompatibility {
  /** null means schema compatibility is unknown; only an explicit zero impact permits replacement. */
  compatible: boolean | null;
  invalidatedInstances?: number;
}

/** CED field kinds, including the temporal subtypes accepted when creating a definition. */
export type CedFieldType =
  | 'text'
  | 'paragraph'
  | 'multipleChoice'
  | 'checkboxes'
  | 'singleChoiceList'
  | 'multipleChoiceList'
  | 'date'
  | 'time'
  | 'boolean'
  | 'duration'
  | 'email'
  | 'link'
  | 'phone'
  | 'number'
  | 'controlledTerms'
  | 'attributeValue'
  | 'orcid'
  | 'ror'
  | 'pfas'
  | 'rrid'
  | 'pubmed'
  | 'nihGrantId'
  | 'doi'
  | 'image'
  | 'richText'
  | 'youtube'
  | 'sectionBreak'
  | 'pageBreak';

/**
 * <cedar-embeddable-field-designer>, registered by the same bundle as CED.
 * Designs a field definition; placement, persistence and lifecycle decisions belong to its host.
 */
export interface CedarEmbeddableFieldDesignerElement extends HTMLElement {
  config: CedConfig | null;
  /** Host-owned published value-constraint lookup for field binding. */
  valueConstraintSource: CedValueConstraintSource | null;
  /** True when the author detached a binding on this field since the last load. */
  readonly hasDetachedBindings: boolean;
  /** The language of the field designer's own text, as on `CedarEmbeddableDesignerElement`. */
  get language(): CedLanguage;
  set language(value: CedLanguage | string | null);
  /**
   * Assign a CEDAR field as JSON or YAML. Unreadable input is logged to the console rather than
   * thrown, preserving the open document (use `loadArtifact` when failures must throw).
   */
  artifact: CedJsonObject | string | null;
  /** Host read-only mode; published definitions are always read only. */
  readOnly: boolean;
  /** Throws on invalid input, preserving the currently open document. */
  loadArtifact(source: CedJsonObject | string, options?: CedLoadOptions): void;
  captureDraft(): CedRecoveryDraft;
  restoreDraft(draft: CedRecoveryDraft): void;
  /** Omit the type to show the field-type chooser. Resets the dirty baseline. */
  newArtifact(type?: CedFieldType): void;
  /** Null before choosing a type. May throw for an invalid draft; check canSave first. */
  readonly currentArtifact: CedJsonObject | null;
  readonly isDirty: boolean;
  readonly canSave: boolean;
  /** Same snapshot-scoped finding contract as the template designer. */
  set validationFindings(findings: CedHostFinding[]);
  revealValidationFinding(location: string): boolean;
  readonly validationReport: CedValidationReport;
  validate(): CedValidationReport;
  /** The CEDAR meta-schema's verdict on any schema artifact; see `CedarEmbeddableDesignerElement`. */
  validateArtifact(artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict;
  addEventListener(
    type: 'artifactChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<CedJsonObject>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'artifactChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<CedJsonObject>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<CedValidationReport>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableFieldDesignerElement, event: CustomEvent<CedValidationReport>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

/**
 * <cedar-embeddable-value-constraint-designer>, registered by the same bundle as CED.
 * Authors and inspects standalone CEDAR value-constraint artifacts.
 */
export interface CedarEmbeddableValueConstraintDesignerElement extends HTMLElement {
  config: CedConfig | null;
  get language(): CedLanguage;
  set language(value: CedLanguage | string | null);
  artifact: CedJsonObject | string | null;
  readOnly: boolean;
  loadArtifact(source: CedJsonObject | string, options?: CedLoadOptions): void;
  captureDraft(): CedRecoveryDraft;
  restoreDraft(draft: CedRecoveryDraft): void;
  newArtifact(family?: CedValueConstraintFamily): void;
  readonly currentArtifact: CedJsonObject | null;
  readonly isDirty: boolean;
  readonly canSave: boolean;
  set validationFindings(findings: CedHostFinding[]);
  revealValidationFinding(location: string): boolean;
  readonly validationReport: CedValidationReport;
  validate(): CedValidationReport;
  validateArtifact(artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict;
  addEventListener(
    type: 'artifactChange',
    listener:
      ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CedJsonObject>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'artifactChange',
    listener:
      ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CedJsonObject>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener(
    type: 'validationChange',
    listener:
      | ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CedValidationReport>) => unknown)
      | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener:
      | ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CedValidationReport>) => unknown)
      | null,
    options?: boolean | EventListenerOptions,
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}
