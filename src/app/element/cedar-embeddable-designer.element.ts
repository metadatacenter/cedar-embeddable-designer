import { JsonSourcePolicy } from '../core/model/cedar-template';
import type { CedHostFinding, CedLoadOptions, CedRecoveryDraft } from '../ced-public-api';
import { DesignerConfigService } from '../core/services/designer-config.service';
import {
  booleanAttribute,
  Component,
  DestroyRef,
  ElementRef,
  EnvironmentInjector,
  EventEmitter,
  Input,
  Output,
  ViewEncapsulation,
  effect,
  inject,
} from '@angular/core';
import { FieldLibraryService } from '../core/services/field-library.service';
import { TemplateService } from '../core/services/template.service';
import { ChildVersionService } from '../core/services/child-versions.service';
import { TerminologyService } from '../core/services/terminology.service';
import { PreferencesService } from '../core/services/preferences.service';
import {
  CedArtifactKind,
  CedArtifactVerdict,
  CedChildSource,
  CedConfig,
  CedJsonObject,
  CedLanguage,
  CedPreferences,
  CedPreferencesInput,
  CedValidationReport,
} from '../ced-public-api';
import { hasCustomElementListener, validateSchemaArtifact } from '../custom-element';
import { AppComponent } from '../app.component';
import { FontRegistrar } from '../shared/font-registrar/font-registrar';
import { CedLanguageService } from '../i18n/ced-language.service';
import { provideCedTranslations } from '../i18n/i18n';

/**
 * The element an embedding page programs against.
 *
 * Rendered in shadow DOM, which is what makes it embeddable rather than merely
 * loadable: the designer's styles cannot reach the host page, and the host page's
 * cannot reach in. That is also why the global stylesheet is listed here rather
 * than in `angular.json` — a stylesheet in the document head does not cross into a
 * shadow root, so the element has to carry its own.
 *
 * Shadow DOM is not free, and the places it costs are the places that used to
 * reach for `document`: looking a field card up by id, and reading `event.target`
 * on a document-level listener. Both are handled where they occur.
 */
@Component({
  selector: 'app-cedar-embeddable-designer-element',
  imports: [AppComponent, FontRegistrar],
  // The translation providers are listed here rather than inherited from the application,
  // so that each element owns its language.
  providers: [
    ...provideCedTranslations(),
    CedLanguageService,
    FieldLibraryService,
    TemplateService,
    ChildVersionService,
    TerminologyService,
    PreferencesService,
    DesignerConfigService,
  ],
  // The registrar renders nothing; it installs the `@font-face` declarations on the
  // document head because browsers ignore `@font-face` rules inside a shadow root.
  // The language is marked on the root inside the shadow tree, because the host element and its
  // attributes belong to the embedding page.
  template: `<ced-font-registrar /><app-root [attr.lang]="language"></app-root>`,
  styleUrls: ['../../styles.css', '../../authoring.scss', './cedar-embeddable-designer.element.scss'],
  encapsulation: ViewEncapsulation.ShadowDom,
  host: { '[class.ced-read-only]': 'readOnly' },
})
export class CedarEmbeddableDesignerElementComponent {
  readonly service = inject(TemplateService);
  private readonly hostElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly configuration = inject(DesignerConfigService);
  private readonly i18n = inject(CedLanguageService);

  /**
   * The language the designer's own text is shown in: `'en'` or `'hu'`.
   *
   * Settable as a property or as the `language` attribute, and changeable at any time;
   * the designer's text, the embedded term picker and the CEE preview follow. Any other
   * value selects English. Each element keeps its own language, so two designers on one
   * page may differ. Template content the author wrote is never translated.
   */
  @Input()
  set language(value: string | null) {
    this.i18n.setLanguage(value);
  }
  get language(): CedLanguage {
    return this.i18n.language();
  }

  /**
   * Whether the host lets the user change the document.
   *
   * Read only, nothing in the document can be edited, the designer cannot be saved from, and it
   * points at none of the document's problems, since a reader can fix none of them. The validation
   * report still names them all. The field designer takes the same property.
   */
  @Input({ transform: booleanAttribute })
  set readOnly(value: boolean) {
    this.service.validation.setReadOnly(value);
  }
  get readOnly(): boolean {
    return this.service.access.readOnly();
  }

  /**
   * The author's preferences, complete.
   *
   * The designer keeps them in memory, so a host that wants them to outlast the element stores what
   * `preferencesChange` carries and assigns it here on a later element. An assignment replaces the
   * state and may come at any time. An omitted key takes its default, and `null` restores every
   * default. A value the designer cannot use is reported to the console rather than thrown, for the
   * reason an unreadable template is.
   */
  @Input()
  set preferences(value: CedPreferencesInput | null) {
    this.service.preferencesService.supply(value);
  }
  get preferences(): CedPreferences {
    return structuredClone(this.service.preferencesService.exchanged());
  }
  /**
   * The complete preferences after the author changes one or redefines a preset.
   *
   * The host's own assignments are not reported back to it, and nothing is reported at startup, so
   * a host may store every value it hears without storing the defaults or echoing itself.
   */
  @Output() preferencesChange = new EventEmitter<CedPreferences>();

  @Input() set childSource(source: CedChildSource | null) {
    this.service.childSource.set(source);
    this.service.childPicker.set(null);
  }

  /**
   * The designer's configuration, which takes one assignment and keeps it.
   *
   * A host wanting different settings creates a new element, which is CEE's rule
   * and for its reason: a second assignment that patched some keys and replaced
   * others is a contract no host could reason about.
   */
  @Input()
  set config(value: CedConfig | null) {
    this.configuration.apply(value);
  }

  /**
   * A template for the designer to open, as CEDAR JSON or CEDAR YAML.
   *
   * A source the model library cannot read is reported to the host's console
   * rather than thrown: this runs inside a property setter the host wrote, and an
   * exception there would surface as a failure in the host's own code rather than
   * as something the designer said about the value it was given.
   */
  @Input()
  set template(data: unknown) {
    if (!data) {
      return;
    }
    try {
      this.service.loadTemplate(data);
    } catch (error: unknown) {
      console.error('<cedar-embeddable-designer> could not read the template it was given', error);
    }
  }

  /** The template as it now stands, for a host that would rather read than listen. */
  get currentTemplate(): object {
    return this.cedarTemplate();
  }

  @Input() set artifact(data: unknown) {
    this.template = data;
  }
  get currentArtifact(): object {
    return this.cedarTemplate();
  }
  /** Explicit host loading reports failures instead of retaining a different document silently. */
  readonly loadArtifact = (source: object | string, options?: CedLoadOptions): void =>
    this.service.loadTemplate(source, options?.preserveView);
  readonly newArtifact = (kind: 'template' | 'element'): void => this.service.resetTemplate(kind, false);
  readonly captureDraft = (): CedRecoveryDraft => this.service.captureDraft();
  readonly restoreDraft = (draft: CedRecoveryDraft): void => this.service.restoreDraft(draft);
  get isDirty(): boolean {
    return this.service.isDirty() || this.service.validationReport().issues.some((issue) => issue.source === 'draft');
  }
  @Output() dirtyChange = new EventEmitter<boolean>();

  @Input() set validationFindings(findings: CedHostFinding[]) {
    this.service.setHostFindings(findings);
  }
  readonly revealValidationFinding = (location: string): boolean => this.service.revealValidationFinding(location);
  get validationReport(): CedValidationReport {
    return JsonSourcePolicy.clone(this.service.validationReport());
  }
  get canSave(): boolean {
    return this.service.validationReport().canSave;
  }
  readonly validate = (): CedValidationReport => JsonSourcePolicy.clone(this.service.validate());
  /**
   * The CEDAR meta-schema's verdict on any schema artifact, not only the open one. A host checks with
   * it the exact payload it is about to store, which may hold content the designer never loaded.
   */
  readonly validateArtifact = (artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict =>
    validateSchemaArtifact(artifact, kind);
  @Output() validationChange = new EventEmitter<CedValidationReport>();
  @Output() artifactChange = new EventEmitter<object>();
  @Output() templateChange = new EventEmitter<object>();

  constructor() {
    /*
     * A root effect, not a view effect.
     *
     * An `effect()` created in a component's injection context runs when that
     * component's view is refreshed. This component's own template is one static
     * tag, so under Angular 22's default OnPush its view is never dirty and the
     * effect ran exactly once — the host saw the initial template and then nothing,
     * however much the author edited. Naming the environment injector makes it a
     * root effect, scheduled on state changes rather than on this view's refresh,
     * so what the host receives no longer depends on the wrapper's change detection.
     */
    const dirty = effect(() => this.dirtyChange.emit(this.isDirty), {
      injector: inject(EnvironmentInjector),
    });
    inject(DestroyRef).onDestroy(() => dirty.destroy());
    const validation = effect(
      () => {
        const report = this.service.validationReport();
        if (this.isObserved('validationChange', this.validationChange)) {
          this.validationChange.emit(JsonSourcePolicy.clone(report));
        }
      },
      {
        injector: inject(EnvironmentInjector),
      },
    );
    inject(DestroyRef).onDestroy(() => validation.destroy());
    const preferences = effect(
      () => {
        const changed = this.service.preferencesService.takeChange();
        // The event carries a copy, so a listener cannot change the state the designer holds.
        if (changed) this.preferencesChange.emit(structuredClone(changed));
      },
      {
        injector: inject(EnvironmentInjector),
      },
    );
    inject(DestroyRef).onDestroy(() => preferences.destroy());
    const changes = effect(
      () => {
        // Track document changes even if listeners attach later, but skip serializing while unobserved.
        this.service.document();
        const emitTemplate = this.isObserved('templateChange', this.templateChange);
        const emitArtifact = this.isObserved('artifactChange', this.artifactChange);
        if (!emitTemplate && !emitArtifact) return;
        // A loaded document can be editable before it is serializable. The
        // validation report communicates that state; never publish an old artifact.
        let json: object;
        try {
          json = this.service.templateJson();
        } catch {
          return;
        }
        // Each public channel owns its snapshot, including synchronous subscribers.
        if (emitTemplate) this.templateChange.emit(JsonSourcePolicy.clone(json));
        if (emitArtifact) this.artifactChange.emit(JsonSourcePolicy.clone(json));
      },
      {
        injector: inject(EnvironmentInjector),
      },
    );
    inject(DestroyRef).onDestroy(() => changes.destroy());
  }

  private isObserved(
    type: 'templateChange' | 'artifactChange' | 'validationChange',
    emitter: { readonly observed: boolean },
  ): boolean {
    return hasCustomElementListener(this.hostElement, type) ?? emitter.observed;
  }

  private cedarTemplate(): object {
    return JsonSourcePolicy.clone(this.service.templateJson());
  }
}
