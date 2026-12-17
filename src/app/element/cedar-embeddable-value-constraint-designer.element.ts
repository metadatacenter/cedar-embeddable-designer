import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  effect,
  ElementRef,
  EnvironmentInjector,
  EventEmitter,
  inject,
  Input,
  Output,
  signal,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  CedArtifactKind,
  CedArtifactVerdict,
  CedConfig,
  CedHostFinding,
  CedJsonObject,
  CedLanguage,
  CedLoadOptions,
  CedRecoveryDraft,
  CedValidationIssue,
  CedValidationReport,
  CedValueConstraintFamily,
} from '../ced-public-api';
import {
  buildValueConstraint,
  defaultGranularityForTemporal,
  draftHasRules,
  JsonSourcePolicy,
  newValueConstraintDraft,
  NUMERIC_TYPES,
  readValueConstraint,
  resetDraftRulesForFamily,
  temporalGranularities,
  ValueConstraintAnnotation,
  ValueConstraintDraft,
  ValueConstraintFamilyId,
  valueConstraintToJson,
  valueConstraintToYaml,
} from '../core/model/cedar-template';
import { ControlledTermSet, TemporalSettings } from '../core/models/types';
import { termPickerAvailable } from '../core/model/term-picker';
import { DesignerConfigService } from '../core/services/designer-config.service';
import { TerminologyService } from '../core/services/terminology.service';
import { DurationInputComponent, durationUnits } from '../features/field-settings/duration-input.component';
import { TemporalRulesComponent } from '../features/field-settings/temporal-rules.component';
import { CedLanguageService } from '../i18n/ced-language.service';
import { provideCedTranslations, TranslatePipe } from '../i18n/i18n';
import { CountKeyPipe } from '../i18n/count-key.pipe';
import { IconComponent } from '../shared/components/icon/icon.component';
import { FontRegistrar } from '../shared/font-registrar/font-registrar';
import { publicationStatusLabel } from '../shared/publication-status';
import { WrappingNameDirective } from '../shared/wrapping-name.directive';
import { validateSchemaArtifact } from '../custom-element';

type VcTab = 'rules' | 'annotations' | 'metadata' | 'version';

const FAMILIES: readonly ValueConstraintFamilyId[] = ['iri', 'text', 'numeric', 'temporal', 'duration', 'boolean'];

@Component({
  selector: 'app-cedar-embeddable-value-constraint-designer-element',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [
    FormsModule,
    FontRegistrar,
    DurationInputComponent,
    TemporalRulesComponent,
    IconComponent,
    WrappingNameDirective,
    CountKeyPipe,
    TranslatePipe,
  ],
  providers: [...provideCedTranslations(), DesignerConfigService, TerminologyService],
  host: { '[class.ced-read-only]': 'locked()' },
  styleUrls: ['../../styles.css', '../../authoring.scss', './cedar-embeddable-value-constraint-designer.element.scss'],
  templateUrl: './cedar-embeddable-value-constraint-designer.element.html',
})
export class CedarEmbeddableValueConstraintDesignerElementComponent {
  private readonly configuration = inject(DesignerConfigService);
  private readonly terminology = inject(TerminologyService);
  private readonly i18n = inject(CedLanguageService);

  readonly families = FAMILIES;
  readonly numericTypes = NUMERIC_TYPES;
  readonly durationUnits = durationUnits;
  readonly publicationStatusLabel = publicationStatusLabel;
  readonly terminologyBaseUrl = this.terminology.baseUrl;
  readonly pickerAvailable = signal(termPickerAvailable());

  readonly draft = signal<ValueConstraintDraft>(newValueConstraintDraft('iri'));
  private readonly baseline = signal<string>(JsonSourcePolicy.stringify(newValueConstraintDraft('iri')));
  private readonly hostReadOnly = signal(false);
  private readonly hostFindings = signal<CedHostFinding[]>([]);
  readonly nameTouched = signal(false);
  readonly controlledTermsTouched = signal(false);
  readonly activeTab = signal<VcTab>('rules');
  readonly pendingFamilySwitch = signal<ValueConstraintFamilyId | null>(null);
  readonly durationDrafts = signal<Partial<Record<'minValue' | 'maxValue', string>>>({});
  readonly exchangeFormat = signal<'json' | 'yaml'>('json');
  readonly importText = signal('');
  readonly importError = signal<string | null>(null);
  readonly copyNotice = signal<string | null>(null);

  private readonly switchDialog = viewChild<ElementRef<HTMLDialogElement>>('switchDialog');

  readonly locked = computed(() => this.hostReadOnly() || this.draft().status === 'bibo:published');

  readonly temporalDatatype = computed<TemporalSettings['type']>(() => {
    const dt = this.draft().datatype;
    return dt === 'xsd:date' || dt === 'xsd:time' || dt === 'xsd:dateTime' ? dt : 'xsd:date';
  });

  readonly serializedExport = computed(() => {
    try {
      const current = this.draft();
      if (this.exchangeFormat() === 'yaml') {
        return valueConstraintToYaml(current);
      }
      return JSON.stringify(valueConstraintToJson(current), null, 2);
    } catch {
      return '';
    }
  });

  readonly internalValidation = computed<CedValidationReport>(() => {
    const current = this.draft();
    const issues: CedValidationIssue[] = [];
    const nameBlank = !current.name.trim();
    if (nameBlank) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.i18n.t('valueConstraint.name'),
        setting: 'name',
        tab: 'rules',
        code: 'nameRequired',
        message: this.i18n.t('valueConstraint.errors.nameRequired'),
        severity: 'error',
        source: 'model',
        shown: this.nameTouched(),
      });
    }

    const durDrafts = this.durationDrafts();
    for (const bound of ['minValue', 'maxValue'] as const) {
      if (durDrafts[bound] !== undefined) {
        issues.push({
          nodeId: 0,
          path: [],
          label: this.i18n.t('fieldSettings.duration.' + bound),
          setting: bound,
          tab: 'rules',
          code: 'invalidDuration',
          message: this.i18n.t('fieldSettings.duration.invalid'),
          severity: 'error',
          source: 'draft',
          shown: true,
        });
      }
    }

    if (current.family === 'iri' && current.controlledTermSet.constraints.length === 0) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.i18n.t('valueConstraint.families.iri'),
        setting: 'controlledTerms',
        tab: 'rules',
        code: 'emptyControlledTerms',
        message: this.i18n.t('valueConstraint.errors.emptyControlledTerms'),
        severity: 'error',
        source: 'model',
        shown: this.controlledTermsTouched(),
      });
    } else if (issues.every((issue) => issue.setting === 'name')) {
      try {
        buildValueConstraint(nameBlank ? { ...current, name: 'Placeholder' } : current);
      } catch (error: unknown) {
        const raw = error instanceof Error ? error.message : String(error);
        const translated = raw.startsWith('errors.') ? this.i18n.t(raw) : raw;
        issues.push({
          nodeId: 0,
          path: [],
          label: this.i18n.t('valueConstraint.tabs.rules'),
          setting: 'rules',
          tab: 'rules',
          code: 'invalidRules',
          message: translated,
          severity: 'error',
          source: 'model',
          shown: true,
        });
      }
    }

    for (const finding of this.hostFindings()) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.i18n.t('valueConstraint.label'),
        setting: 'host',
        tab: 'rules',
        code: 'host',
        message: finding.message,
        severity: finding.severity,
        source: 'host',
        location: finding.location,
        shown: true,
      });
    }

    const hasError = issues.some((issue) => issue.severity === 'error');
    const valid = !hasError;
    return {
      valid,
      canSave: valid && !this.locked(),
      issues,
    };
  });

  readonly shownIssues = computed(() => this.internalValidation().issues.filter((issue) => issue.shown));

  @Input() set config(value: CedConfig | null) {
    this.configuration.apply(value);
  }

  @Input()
  set language(value: string | null) {
    this.i18n.setLanguage(value);
  }
  get language(): CedLanguage {
    return this.i18n.language();
  }

  @Input({ transform: booleanAttribute })
  set readOnly(value: boolean) {
    this.hostReadOnly.set(value);
  }
  get readOnly(): boolean {
    return this.hostReadOnly();
  }

  @Input() set artifact(source: object | string | null) {
    if (!source) return;
    try {
      this.loadArtifact(source);
    } catch (error: unknown) {
      console.error(
        '<cedar-embeddable-value-constraint-designer> could not read the value constraint it was given',
        error,
      );
    }
  }

  @Input() set validationFindings(findings: CedHostFinding[]) {
    this.hostFindings.set(Array.isArray(findings) ? JsonSourcePolicy.clone(findings) : []);
  }

  readonly loadArtifact = (source: object | string, options?: CedLoadOptions): void => {
    const parsed = readValueConstraint(source);
    const keepTab = options?.preserveView ? this.activeTab() : 'rules';
    this.draft.set(parsed);
    this.baseline.set(JsonSourcePolicy.stringify(parsed));
    this.durationDrafts.set({});
    this.hostFindings.set([]);
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
    this.pendingFamilySwitch.set(null);
    this.importError.set(null);
    this.activeTab.set(keepTab);
  };

  readonly newArtifact = (family?: CedValueConstraintFamily): void => {
    const next = newValueConstraintDraft(family ?? 'iri');
    this.draft.set(next);
    this.baseline.set(JsonSourcePolicy.stringify(next));
    this.durationDrafts.set({});
    this.hostFindings.set([]);
    this.nameTouched.set(false);
    this.controlledTermsTouched.set(false);
    this.pendingFamilySwitch.set(null);
    this.importError.set(null);
    this.activeTab.set('rules');
  };

  get currentArtifact(): CedJsonObject | null {
    const report = this.internalValidation();
    if (!report.valid) return null;
    try {
      return valueConstraintToJson(this.draft());
    } catch {
      return null;
    }
  }

  get isDirty(): boolean {
    return (
      JsonSourcePolicy.stringify(this.draft()) !== this.baseline() || Object.keys(this.durationDrafts()).length > 0
    );
  }

  get canSave(): boolean {
    return this.internalValidation().canSave;
  }

  get validationReport(): CedValidationReport {
    return JsonSourcePolicy.clone(this.internalValidation());
  }

  readonly validate = (): CedValidationReport => {
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
    return this.validationReport;
  };

  readonly validateArtifact = (artifact: CedJsonObject, kind?: CedArtifactKind): CedArtifactVerdict =>
    validateSchemaArtifact(artifact, kind ?? 'value-constraint');

  readonly revealValidationFinding = (location: string): boolean => {
    if (location.includes('annotations')) {
      this.activeTab.set('annotations');
      return true;
    }
    this.activeTab.set('rules');
    return true;
  };

  readonly captureDraft = (): CedRecoveryDraft => ({
    format: 'cedar-designer-draft',
    version: 1,
    kind: 'value-constraint',
    state: JsonSourcePolicy.stringify({
      draft: this.draft(),
      baseline: this.baseline(),
      activeTab: this.activeTab(),
    }),
  });

  readonly restoreDraft = (recovery: CedRecoveryDraft): void => {
    if (!recovery || typeof recovery.state !== 'string') {
      throw new Error('CEDAR value-constraint designer recovery draft is missing state.');
    }
    const parsed = JsonSourcePolicy.parse(recovery.state) as {
      draft?: ValueConstraintDraft;
      baseline?: string;
      activeTab?: VcTab;
    };
    if (!parsed.draft || typeof parsed.baseline !== 'string') {
      throw new Error('CEDAR value-constraint designer recovery draft is incomplete.');
    }
    this.draft.set(parsed.draft);
    this.baseline.set(parsed.baseline);
    this.activeTab.set(
      parsed.activeTab === 'annotations' || parsed.activeTab === 'metadata' || parsed.activeTab === 'version'
        ? parsed.activeTab
        : 'rules',
    );
    this.durationDrafts.set({});
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
  };

  @Output() artifactChange = new EventEmitter<CedJsonObject>();
  @Output() dirtyChange = new EventEmitter<boolean>();
  @Output() validationChange = new EventEmitter<CedValidationReport>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    const injector = inject(EnvironmentInjector);
    void customElements.whenDefined('cedar-embeddable-term-picker').then(() => {
      if (!destroyRef.destroyed) this.pickerAvailable.set(true);
    });

    for (const callback of [
      () => this.dirtyChange.emit(this.isDirty),
      () => this.validationChange.emit(JsonSourcePolicy.clone(this.internalValidation())),
      () => {
        if (!this.internalValidation().valid) return;
        try {
          this.artifactChange.emit(valueConstraintToJson(this.draft()));
        } catch {
          // Validation already tracks invalid rule combinations.
        }
      },
      () => {
        const dialog = this.switchDialog()?.nativeElement;
        if (this.pendingFamilySwitch() && dialog && !dialog.open) {
          dialog.showModal();
        } else if (!this.pendingFamilySwitch() && dialog?.open) {
          dialog.close();
        }
      },
    ]) {
      const ref = effect(callback, { injector });
      destroyRef.onDestroy(() => ref.destroy());
    }
  }

  private patchDraft(changes: Partial<ValueConstraintDraft>): void {
    if (this.locked()) return;
    this.hostFindings.set([]);
    this.draft.update((current) => ({ ...current, ...changes }));
  }

  onNameChange(value: string): void {
    this.patchDraft({ name: value });
  }

  onDescriptionChange(value: string): void {
    this.patchDraft({ description: value });
  }

  requestFamilyChange(family: ValueConstraintFamilyId): void {
    if (this.locked() || family === this.draft().family) return;
    if (draftHasRules(this.draft())) {
      this.pendingFamilySwitch.set(family);
      return;
    }
    this.applyFamilyChange(family);
  }

  confirmFamilySwitch(): void {
    const target = this.pendingFamilySwitch();
    this.pendingFamilySwitch.set(null);
    if (target) this.applyFamilyChange(target);
  }

  cancelFamilySwitch(): void {
    this.pendingFamilySwitch.set(null);
  }

  private applyFamilyChange(family: ValueConstraintFamilyId): void {
    this.durationDrafts.set({});
    this.hostFindings.set([]);
    this.controlledTermsTouched.set(false);
    this.draft.update((current) => resetDraftRulesForFamily(current, family));
  }

  onControlledTermsSelected(event: Event): void {
    if (this.locked()) return;
    const detail = (event as CustomEvent<ControlledTermSet>).detail;
    if (!detail || !Array.isArray(detail.constraints)) return;
    this.controlledTermsTouched.set(true);
    this.patchDraft({ controlledTermSet: JsonSourcePolicy.clone(detail) });
  }

  onNumberInput(field: 'minLength' | 'maxLength' | 'decimalPlaces', raw: string): void {
    const trimmed = raw.trim();
    if (trimmed === '') {
      this.patchDraft({ [field]: null });
      return;
    }
    const parsed = Number(trimmed);
    this.patchDraft({ [field]: Number.isFinite(parsed) ? parsed : Number.NaN });
  }

  onTextField(
    field: 'regex' | 'minValue' | 'maxValue' | 'unit' | 'schemaIdentifier' | 'language',
    value: string,
  ): void {
    this.patchDraft({ [field]: value });
  }

  onNumericDatatypeChange(datatype: string): void {
    this.patchDraft({ datatype });
  }

  onTemporalDatatypeChange(datatype: string): void {
    const validGranularities = temporalGranularities(datatype as TemporalSettings['type']);
    const currentGran = this.draft().granularity;
    const granularity = validGranularities.includes(currentGran)
      ? currentGran
      : defaultGranularityForTemporal(datatype);
    this.patchDraft({
      datatype,
      granularity,
      timezoneEnabled: datatype === 'xsd:date' || granularity === 'day' ? null : Boolean(this.draft().timezoneEnabled),
    });
  }

  onTemporalGranularityChange(granularity: TemporalSettings['granularity']): void {
    this.patchDraft({
      granularity,
      timezoneEnabled:
        this.draft().datatype === 'xsd:date' || granularity === 'day' ? null : Boolean(this.draft().timezoneEnabled),
    });
  }

  onTimezoneChange(enabled: boolean): void {
    this.patchDraft({ timezoneEnabled: enabled });
  }

  onDurationEndpointChange(endpoint: 'coarsestGranularity' | 'finestGranularity', value: string): void {
    this.patchDraft({ [endpoint]: value || null });
  }

  onDurationBoundChange(bound: 'minValue' | 'maxValue', value: string | null): void {
    this.setDurationDraft(bound, null);
    if (bound === 'minValue') this.patchDraft({ durationMin: value });
    else this.patchDraft({ durationMax: value });
  }

  setDurationDraft(bound: 'minValue' | 'maxValue', draft: string | null): void {
    this.durationDrafts.update((current) => {
      const next = { ...current };
      if (draft === null) delete next[bound];
      else next[bound] = draft;
      return next;
    });
  }

  addAnnotation(): void {
    if (this.locked()) return;
    this.patchDraft({
      annotations: [...this.draft().annotations, { name: '', kind: 'literal', value: '' }],
    });
  }

  updateAnnotation(index: number, patch: Partial<ValueConstraintAnnotation>): void {
    if (this.locked()) return;
    const next = this.draft().annotations.map((entry, i) => (i === index ? { ...entry, ...patch } : entry));
    this.patchDraft({ annotations: next });
  }

  removeAnnotation(index: number): void {
    if (this.locked()) return;
    this.patchDraft({ annotations: this.draft().annotations.filter((_, i) => i !== index) });
  }

  async copyExport(): Promise<void> {
    const text = this.serializedExport();
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      this.copyNotice.set(this.i18n.t('valueConstraint.exchange.copied'));
      setTimeout(() => this.copyNotice.set(null), 2000);
    } catch {
      this.copyNotice.set(null);
    }
  }

  downloadExport(): void {
    const text = this.serializedExport();
    if (!text) return;
    const ext = this.exchangeFormat() === 'yaml' ? 'yaml' : 'json';
    const mime = ext === 'yaml' ? 'application/yaml' : 'application/json';
    const safeName = (this.draft().name.trim() || 'value-constraint').replace(/[^a-zA-Z0-9._-]+/g, '-');
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  applyImport(): void {
    if (this.locked()) return;
    const raw = this.importText().trim();
    if (!raw) return;
    try {
      const parsed = readValueConstraint(raw);
      // Preserve current resource identity & lifecycle when importing rules into an existing draft.
      const current = this.draft();
      this.draft.set({
        ...parsed,
        id: current.id,
        version: current.version,
        status: current.status,
        previousVersion: current.previousVersion,
        createdOn: current.createdOn,
        createdBy: current.createdBy,
        lastUpdatedOn: current.lastUpdatedOn,
        modifiedBy: current.modifiedBy,
      });
      this.importError.set(null);
      this.importText.set('');
      this.activeTab.set('rules');
    } catch (error: unknown) {
      this.importError.set(error instanceof Error ? error.message : String(error));
    }
  }
}
