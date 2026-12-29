import { LiveRegionComponent } from '../shared/components/live-region/live-region.component';
import { JsonSourcePolicy } from '../core/model/cedar-template';
import type { CedHostFinding, CedLoadOptions } from '../ced-public-api';
import { ValidationSummaryComponent } from '../shared/validation-summary.component';
import { DesignerConfigService } from '../core/services/designer-config.service';
import {
  afterNextRender,
  booleanAttribute,
  Component,
  ElementRef,
  DestroyRef,
  EnvironmentInjector,
  EventEmitter,
  Injector,
  Input,
  Output,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  signal,
  viewChild,
  afterRenderEffect,
} from '@angular/core';
import { FieldLibraryService } from '../core/services/field-library.service';
import { TemplateService } from '../core/services/template.service';
import { ChildDrag } from '../features/child-drag/child-drag.service';
import { ChildVersionService } from '../core/services/child-versions.service';
import { TerminologyService } from '../core/services/terminology.service';
import { PreferencesService } from '../core/services/preferences.service';
import {
  CedArtifactKind,
  CedArtifactVerdict,
  CedConfig,
  CedFieldType,
  CedJsonObject,
  CedLanguage,
  CedValidationReport,
  CedValueConstraintSource,
} from '../ced-public-api';
import { validateSchemaArtifact } from '../custom-element';
import { allowsOptions, fieldToJson, readField, newFieldIdentity } from '../core/model/cedar-template';
import { newNodeId } from '../core/model/container-draft';
import { Field, FIELD_TYPES } from '../core/models/types';
import { CeePreviewComponent } from '../features/cee-preview/cee-preview.component';
import { IconComponent } from '../shared/components/icon/icon.component';
import { FieldCardComponent } from '../features/field-card/field-card.component';
import { FieldTypePickerComponent } from '../features/field-type-picker/field-type-picker.component';
import { focusNameBox } from '../shared/focus-name-box';
import { FontRegistrar } from '../shared/font-registrar/font-registrar';
import { CedLanguageService } from '../i18n/ced-language.service';
import { provideCedTranslations, TranslatePipe } from '../i18n/i18n';

/** The same field controls CED uses, with one field document and no repository policy. */
@Component({
  selector: 'app-cedar-embeddable-field-designer-element',
  imports: [
    FieldCardComponent,
    FieldTypePickerComponent,
    FontRegistrar,
    LiveRegionComponent,
    ValidationSummaryComponent,
    TranslatePipe,
    IconComponent,
    CeePreviewComponent,
  ],
  // Each element owns its translation service, and therefore its language.
  providers: [
    ...provideCedTranslations(),
    FieldLibraryService,
    TemplateService,
    ChildVersionService,
    ChildDrag,
    TerminologyService,
    PreferencesService,
    DesignerConfigService,
  ],
  encapsulation: ViewEncapsulation.ShadowDom,
  host: { '[class.ced-read-only]': 'readOnly' },
  styleUrls: ['../../styles.scss', '../../authoring.scss', './cedar-embeddable-field-designer.element.scss'],
  styles: [
    `
      :host {
        display: block;
        container-type: inline-size;
      }
      .field-editor {
        padding: var(--cedar-space-4);
      }
      .field-tools {
        display: flex;
        justify-content: flex-end;
        margin-bottom: var(--cedar-space-2);
      }
      .field-preview {
        display: block;
        margin-top: var(--cedar-space-4);
        border: 1px solid var(--cedar-border-rule);
        border-radius: var(--cedar-radius);
      }
      /* The preview stands beside the field where both fit, and under it where they do not. */
      @container (min-width: 900px) {
        .field-panes--split {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: var(--cedar-space-4);
          align-items: start;
        }
        .field-preview {
          margin-top: 0;
        }
      }
      .field-start {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--cedar-space-4);
        padding: var(--cedar-space-6) var(--cedar-space-4);
        border: 1px dashed var(--cedar-border-rule);
        border-radius: var(--cedar-radius);
        text-align: center;
      }
      .field-start p {
        margin: 0;
        max-width: 48ch;
        color: var(--cedar-text-muted);
      }
      /* The field designer grows with its field, so whatever embeds it scrolls. The summary stays
         at the top of that scrolling area rather than leaving it. */
      .field-summary {
        position: sticky;
        top: 0;
        z-index: var(--cedar-layer-sticky);
      }
      fieldset {
        border: 0;
        padding: 0;
        margin: 0;
        min-width: 0;
      }
    `,
  ],
  // One root inside the shadow tree carries the language, because the host element and its
  // attributes belong to the embedding page.
  template: `<ced-font-registrar />
    <div [attr.lang]="language">
      <app-live-region />
      <div class="field-summary"><app-validation-summary /></div>
      <section class="field-editor" [attr.aria-label]="'fieldElement.label' | translate">
        <!-- Keyed by the field's session id: a load mints a new one and opens a fresh card, and
          preserveView keeps the id, and with it the card's tabs and expansion. -->
        @for (field of card(); track field.id) {
          <div class="field-tools">
            <button
              type="button"
              class="panel-toggle"
              (click)="service.showPreview.set(!service.showPreview())"
              [attr.aria-expanded]="service.showPreview()"
              [attr.aria-controls]="service.showPreview() ? 'ced-field-preview' : null"
              [attr.aria-label]="(service.showPreview() ? 'app.preview.close' : 'app.preview.open') | translate"
              [title]="(service.showPreview() ? 'app.preview.closeTitle' : 'app.preview.openTitle') | translate"
            >
              <app-icon key="panelRight" size="default" />
            </button>
          </div>
          <div [class.field-panes--split]="service.showPreview()">
            <!-- The host says why the field is read only, as it does for CED. -->
            <app-field-card [field]="field" [standalone]="true" />
            @if (service.showPreview()) {
              <app-cee-preview id="ced-field-preview" class="field-preview" />
            }
          </div>
        } @empty {
          <div class="field-start">
            <p>{{ 'fieldElement.start' | translate }}</p>
            <button type="button" class="field-start__action" [disabled]="readOnly" (click)="choosingType.set(true)">
              <app-icon key="add" size="small" />{{ 'fieldElement.chooseType' | translate }}
            </button>
          </div>
          @if (choosingType() && !readOnly) {
            <dialog
              #typeDialog
              [attr.aria-label]="'fieldElement.chooseType' | translate"
              (cancel)="dismissTypePicker()"
            >
              <app-field-type-picker
                [standalone]="true"
                (fieldSelected)="newArtifact($event)"
                (dismissed)="dismissTypePicker()"
              />
            </dialog>
          }
        }
      </section>
    </div>`,
})
export class CedarEmbeddableFieldDesignerElementComponent {
  readonly service = inject(TemplateService);
  private readonly configuration = inject(DesignerConfigService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly i18n = inject(CedLanguageService);
  private readonly baseline = signal('');
  readonly field = computed(() => this.service.fields()[0] as Field | undefined);
  readonly card = computed(() => this.service.fields().slice(0, 1));
  readonly choosingType = signal(true);
  private readonly typeDialog = viewChild<ElementRef<HTMLDialogElement>>('typeDialog');

  dismissTypePicker(): void {
    this.choosingType.set(false);
    afterNextRender(
      () => this.host.nativeElement.shadowRoot?.querySelector<HTMLButtonElement>('.field-start__action')?.focus(),
      { injector: this.injector },
    );
  }

  @Input() set config(value: CedConfig | null) {
    this.configuration.apply(value);
  }

  @Input() set valueConstraintSource(source: CedValueConstraintSource | null) {
    this.service.valueConstraintSource.set(source);
  }

  get hasDetachedBindings(): boolean {
    return this.service.hasDetachedBindings();
  }
  /**
   * The language the field designer's own text is shown in: `'en'` or `'hu'`.
   *
   * Settable as a property or as the `language` attribute, and changeable at any time;
   * the field designer's text and the embedded term picker follow. Any other
   * value selects English. Each element keeps its own language, so two field designers on one
   * page may differ. Field content the author wrote is never translated.
   */
  @Input()
  set language(value: string | null) {
    this.i18n.setLanguage(value);
  }
  get language(): CedLanguage {
    return this.i18n.language();
  }
  @Input({ transform: booleanAttribute }) set readOnly(value: boolean) {
    this.service.validation.setReadOnly(value);
  }
  get readOnly(): boolean {
    return this.service.access.readOnly();
  }
  /**
   * A field for the designer to open, as CEDAR JSON or CEDAR YAML.
   *
   * Matches `<cedar-embeddable-designer>`: an unreadable assignment is logged to the console
   * rather than thrown from a property setter, while `loadArtifact()` throws explicitly.
   */
  @Input() set artifact(source: object | string | null) {
    if (!source) return;
    try {
      this.loadArtifact(source);
    } catch (error: unknown) {
      console.error('<cedar-embeddable-field-designer> could not read the field it was given', error);
    }
  }
  readonly loadArtifact = (source: object | string, options?: CedLoadOptions): void => {
    // Parse before replacing anything: a failed load must preserve the author's work.
    const field = readField(typeof source === 'string' ? source : JsonSourcePolicy.stringify(source));
    const current = this.field();
    const next = options?.preserveView && current?.type === field.type ? { ...field, id: current.id } : field;
    this.replace(next);
    this.service.touchName(next.id);
    this.service.recordLoaded(source, () => this.currentArtifact);
  };
  /** No argument opens the type chooser. A type starts a new, unnamed definition. */
  readonly newArtifact = (type?: CedFieldType): void => {
    if (type !== undefined && !Object.hasOwn(FIELD_TYPES, type)) throw new Error(`Unsupported field type: ${type}`);
    this.reset();
    this.choosingType.set(!type);
    if (type) {
      // Explicit host replacement bypasses editing commands without changing permissions.
      this.service.fields.set([
        {
          ...newFieldIdentity(type),
          id: newNodeId(),
          type,
          name: '',
          status: 'optional',
          options: allowsOptions(type) ? [''] : [],
          defaultValue: { kind: 'none' },
          allowMultiple: false,
        },
      ]);
      const field = this.service.fields()[0];
      if (field.options[0] === '') this.service.validation.startOption(field.id);
      this.service.nameFocusRequest.set(field.id);
    }
    this.baseline.set(JsonSourcePolicy.stringify(this.field() ?? null));
  };
  readonly focusName = (): void => focusNameBox(this.host, this.injector, '.field-name');
  get currentArtifact(): object | null {
    const field = this.field();
    return field ? JsonSourcePolicy.clone(fieldToJson(field)) : null;
  }
  get isDirty(): boolean {
    return (
      JsonSourcePolicy.stringify(this.field() ?? null) !== this.baseline() ||
      this.service.validation.hasPendingEdits() ||
      this.service.validationReport().issues.some((issue) => issue.source === 'draft')
    );
  }
  @Input() set validationFindings(findings: CedHostFinding[]) {
    this.service.setHostFindings(findings);
  }
  readonly revealValidationFinding = (location: string): boolean => this.service.revealValidationFinding(location);
  get validationReport(): CedValidationReport {
    const report = JsonSourcePolicy.clone(this.service.validationReport());
    const hasField = !!this.field();
    return {
      ...report,
      valid: hasField && report.valid,
      canSave: hasField && !this.readOnly && report.canSave,
    };
  }
  get canSave(): boolean {
    return !!this.field() && !this.readOnly && this.service.validationReport().canSave;
  }
  readonly validate = (): CedValidationReport => {
    this.service.validate();
    return this.validationReport;
  };
  /**
   * The CEDAR meta-schema's verdict on any schema artifact, not only the open one. A host checks with
   * it the exact payload it is about to store, which may hold content the designer never loaded.
   */
  readonly validateArtifact = (artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict =>
    validateSchemaArtifact(artifact, kind);
  @Output() artifactChange = new EventEmitter<object>();
  @Output() dirtyChange = new EventEmitter<boolean>();
  @Output() validationChange = new EventEmitter<CedValidationReport>();

  constructor() {
    this.service.fieldDocumentMode.set(true);
    this.newArtifact();
    afterRenderEffect(() => {
      const dialog = this.typeDialog()?.nativeElement;
      if (dialog && !dialog.open) dialog.showModal();
    });
    const injector = inject(EnvironmentInjector);
    const destroy = inject(DestroyRef);
    for (const callback of [
      () => this.dirtyChange.emit(this.isDirty),
      () => {
        const report = this.service.validationReport();
        const hasField = !!this.field();
        const readOnly = this.readOnly;
        const cloned = JsonSourcePolicy.clone(report);
        this.validationChange.emit({
          ...cloned,
          valid: hasField && cloned.valid,
          canSave: hasField && !readOnly && cloned.canSave,
        });
      },
      () => {
        const fieldId = this.service.scrollRequest();
        if (fieldId === null) return;
        this.service.scrollRequest.set(null);
      },
      () => {
        // Invalid drafts are reported through validation, never as a stale or fabricated artifact.
        // Valid read-only or published fields, and fields with only non-blocking semantic warnings,
        // still publish their snapshot, matching CED.
        const field = this.field();
        const report = this.service.validationReport();
        if (field && !report.pendingValidation && !report.issues.some((issue) => issue.severity === 'error')) {
          let artifact: object;
          try {
            artifact = fieldToJson(field);
          } catch {
            return;
          }
          this.artifactChange.emit(JsonSourcePolicy.clone(artifact));
        }
      },
    ]) {
      const ref = effect(callback, { injector });
      destroy.onDestroy(() => ref.destroy());
    }
  }
  private reset(): void {
    this.service.resetTemplate('template', false);
    this.service.templateName.set('Field document');
  }
  private replace(field: Field): void {
    this.reset();
    this.service.fields.set([JsonSourcePolicy.clone(field)]);
    this.service.validation.inherit();
    this.baseline.set(JsonSourcePolicy.stringify(this.field()));
  }
}
