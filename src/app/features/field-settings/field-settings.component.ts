import { DurationInputComponent, durationUnits } from './duration-input.component';
import { TemporalRulesComponent } from './temporal-rules.component';
import { WrappingNameDirective } from '../../shared/wrapping-name.directive';
import { isBlank } from '../../core/model/cedar-model/text-policy';
import { JsonSourcePolicy } from '../../core/model/cedar-template';
import { NumericPolicy } from '../../core/model/cedar-template';
import { invalidSettingsInputs } from '../../shared/settings-input';
import { fieldDisplayDescription } from '../../core/model/field-display-name';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { LanguageSelectorComponent } from '../language-selector/language-selector.component';
import { AlternateQuestionsComponent } from '../alternate-questions/alternate-questions.component';
import { AnnotationsEditorComponent } from '../annotations-editor/annotations-editor.component';
import { PropertyPickerComponent } from '../property-picker/property-picker.component';
import { FieldDefaultValueComponent } from '../field-default-value/field-default-value.component';
import { ValueConstraintBindingComponent } from '../value-constraint-binding/value-constraint-binding.component';
import { VersionPanelComponent } from '../version-panel/version-panel.component';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  contentChild,
  Input,
  OnChanges,
  inject,
  effect,
  afterRenderEffect,
  afterNextRender,
  Injector,
  viewChild,
  ChangeDetectorRef,
  ElementRef,
  TemplateRef,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { SETTINGS_TABS, settingsTabKey } from '../../shared/settings-tabs';
import { Field } from '../../core/models/types';
import {
  accepts,
  allowsDefault,
  allowsMultiple,
  allowsOptions,
  allowsStatus,
  compatibleDatatypesForFieldType,
  descriptorOf,
  FieldParameter,
  fieldArtifactMetadata,
  NUMERIC_TYPES,
  temporalGranularities,
} from '../../core/model/cedar-template';
import { TemplateService } from '../../core/services/template.service';

@Component({
  selector: 'app-field-settings',
  imports: [
    DurationInputComponent,
    TemporalRulesComponent,
    NgTemplateOutlet,
    WrappingNameDirective,
    IconComponent,
    LanguageSelectorComponent,
    AlternateQuestionsComponent,
    AnnotationsEditorComponent,
    FormsModule,
    FieldDefaultValueComponent,
    PropertyPickerComponent,
    TranslatePipe,
    ValueConstraintBindingComponent,
    VersionPanelComponent,
  ],
  templateUrl: './field-settings.component.html',
  styleUrl: './field-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FieldSettingsComponent implements OnChanges {
  toggleExpanded(): void {
    this.expanded = !this.expanded;
    this.changeDetector.markForCheck();
  }

  @Input({ required: true }) field!: Field;
  @Input() hasValues = false;
  readonly fieldValues = contentChild<TemplateRef<unknown>>('fieldValues');
  private readonly i18n = inject(CedLanguageService);
  readonly tabKey = settingsTabKey;
  private isExpanded = false;
  // Mount controls on first use, then retain their DOM and uncommitted input when collapsed.
  settingsCreated = false;
  get expanded(): boolean {
    return this.isExpanded;
  }
  set expanded(value: boolean) {
    this.isExpanded = value;
    if (value && !this.settingsCreated) {
      this.settingsCreated = true;
      if (this.field) this.syncFromField(true);
    }
  }
  activeTab: string = SETTINGS_TABS.configuration;
  get valuesTab(): string {
    return ['richText', 'image', 'youtube'].includes(this.field.type) ? 'Content' : 'Constraints';
  }
  readonly allowsDefault = allowsDefault;
  get hasConstraints(): boolean {
    return (
      allowsDefault(this.field.type) ||
      this.accepts('temporalPrecision') ||
      this.accepts('textLength') ||
      this.accepts('numericBounds')
    );
  }
  /**
   * Configuration holds the settings of the field's place in its parent, so a field edited as a
   * document of its own, which has no parent, has no such tab.
   */
  get tabs(): string[] {
    return [
      ...(this.service.fieldDocumentMode() ? [] : [SETTINGS_TABS.configuration]),
      SETTINGS_TABS.display,
      ...(this.hasValues || this.hasConstraints ? [this.valuesTab] : []),
      SETTINGS_TABS.annotations,
      SETTINGS_TABS.fieldMetadata,
      SETTINGS_TABS.version,
    ];
  }
  get selectedTab(): string {
    return this.tabs.includes(this.activeTab) ? this.activeTab : this.tabs[0];
  }
  selectTab(tab: string): void {
    this.activeTab = tab;
  }
  onTabKey(event: KeyboardEvent, index: number): void {
    const tabs = this.tabs;
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    this.selectTab(tabs[next]);
    const parent = (event.currentTarget as HTMLElement).parentElement;
    parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  readonly service = inject(TemplateService);
  get artifact() {
    return fieldArtifactMetadata(this.field);
  }
  deploymentName = '';
  schemaIdentifier = '';
  hidden = false;
  continuePreviousLine = false;
  /** Whether the field's own definition is locked: it is published, or inside a published element. */
  get definitionLocked(): boolean {
    return this.service.definitionLocked(this.field.id);
  }
  /** Only the unbound field offers the picker below its default. The bound identity stays above the rules. */
  get offerValueConstraintBinding(): boolean {
    return (
      !this.field.valueConstraintBinding &&
      !this.definitionLocked &&
      Boolean(this.service.valueConstraintSource()) &&
      compatibleDatatypesForFieldType(this.field.type).length > 0
    );
  }
  /** Whether its placement in the parent is locked: it is inside a published element. */
  get placementLocked(): boolean {
    return this.service.placementLocked(this.field.id);
  }
  /** The name and description the parent shows the field by, which its header shares. */
  get shownName(): string {
    return this.service.fieldShownName(this.field);
  }
  get shownDescription(): string {
    return fieldDisplayDescription(this.field);
  }
  /** Why the bounds are refused, said under the two boxes that hold them. */
  get boundsError(): string | null {
    if (!this.offersBounds) return null;
    return this.messageOf(
      this.service.visibleIssues().filter((issue) => issue.nodeId === this.field.id && issue.setting === 'occurrences'),
    );
  }
  get dynamic(): boolean {
    return descriptorOf(this.field.type).deployment !== 'static';
  }
  /** Whether this field's type takes a parameter, so the panel offers its control. */
  accepts(parameter: FieldParameter): boolean {
    return accepts(this.field.type, parameter);
  }
  text: NonNullable<Field['textConstraints']> = { minLength: null, maxLength: null, regex: null };
  readonly numericTypes = NUMERIC_TYPES;
  numeric: NonNullable<Field['numeric']> = {
    type: 'xsd:decimal',
    min: null,
    max: null,
    decimalPlaces: null,
    unit: null,
  };
  readonly durationUnits = durationUnits;
  readonly endpoints = ['coarsestGranularity', 'finestGranularity'] as const;
  readonly bounds = ['minValue', 'maxValue'] as const;
  duration: NonNullable<Field['duration']> = {
    coarsestGranularity: null,
    finestGranularity: null,
    minValue: null,
    maxValue: null,
  };
  durationDraft(key: string) {
    const value = this.service.validation.inputValue(this.field.id, 'duration.' + key);
    return typeof value === 'string' ? value : undefined;
  }
  setDurationDraft(key: string, draft?: string) {
    this.service.validation.setInputError(
      this.field.id,
      'duration.' + key,
      draft ? this.i18n.t('fieldSettings.duration.invalid') : null,
      'Constraints',
      draft,
    );
  }
  saveDuration(key: keyof NonNullable<Field['duration']>, value: string | null) {
    if (this.definitionLocked || this.field.valueConstraintBinding) return;
    this.setDurationDraft(key);
    this.duration = { ...this.duration, [key]: value || null };
    this.service.updateFieldSettings(this.field.id, { duration: { ...this.duration } });
  }
  get booleanDefault(): boolean | null {
    const value = this.service.editingField(this.field).defaultValue;
    return value.kind === 'boolean' ? value.value : null;
  }

  saveBooleanDefault(value: boolean | null) {
    if (this.definitionLocked) return;
    this.service.updateDefaultValue(this.field.id, value === null ? { kind: 'none' } : { kind: 'boolean', value });
  }

  get durationDefault() {
    const value = this.service.editingField(this.field).defaultValue;
    return value.kind === 'duration' ? value.value : null;
  }
  saveDurationDefault(value: string | null) {
    if (this.definitionLocked) return;
    this.setDurationDraft('defaultValue');
    this.service.updateDefaultValue(this.field.id, value === null ? { kind: 'none' } : { kind: 'duration', value });
  }
  get durationError() {
    return this.service.settingError(this.field.id, 'defaultValue');
  }
  temporal: NonNullable<Field['temporal']> = {
    type: 'xsd:date',
    granularity: 'day',
    timezoneEnabled: false,
    inputTimeFormat: null,
  };
  get granularities() {
    return temporalGranularities(this.temporal.type);
  }
  changeTemporalType(type: NonNullable<Field['temporal']>['type']): void {
    this.temporal.type = type;
    const { granularity } = this.temporal;
    // A date with a time asks for the time, which a granularity of a day or longer leaves out.
    if (type !== 'xsd:date' && !temporalGranularities('xsd:time').includes(granularity))
      this.temporal.granularity = 'minute';
    else if (!this.granularities.includes(granularity)) this.temporal.granularity = 'day';
  }
  width: number | null = null;
  height: number | null = null;
  min: number | null = null;
  max: number | null = null;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  private readonly binding = viewChild(ValueConstraintBindingComponent);

  // The bound card and the unbound trigger live in different places in the field panel.
  focusBindingAfterChange(): void {
    afterNextRender(() => this.binding()?.focusTarget()?.nativeElement.focus(), { injector: this.injector });
  }

  private readonly changeDetector = inject(ChangeDetectorRef);
  constructor() {
    let focused: unknown;
    afterRenderEffect(() => {
      const issue = this.service.validationTarget();
      if (!issue || issue.setting === 'name' || issue === focused || issue.nodeId !== this.field?.id) return;
      focused = issue;
      if (this.service.access.readOnly()) {
        const tab = this.host.nativeElement.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        tab?.focus();
        if (this.service.fieldDocumentMode()) tab?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      const panel = this.host.nativeElement.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
      // A panel holding several settings marks each one's controls, so an issue reaches its own.
      const setting = issue.setting.replace(/^duration\./, '');
      const group = panel?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting)}"]`) ?? panel;
      if (
        this.field.type === 'duration' &&
        (setting === 'defaultValue' || this.bounds.some((bound) => bound === setting))
      ) {
        const input =
          group?.querySelector<HTMLElement>('input[aria-invalid=true]') ?? group?.querySelector<HTMLElement>('input');
        input?.focus({ preventScroll: true });
        if (this.service.fieldDocumentMode()) input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      const control =
        issue.setting === 'defaultValue'
          ? (panel?.querySelector<HTMLElement>(
              'select[data-setting="defaultValue"], app-field-default-value input, app-field-default-value select, app-field-default-value textarea, app-field-default-value button',
            ) ??
            panel
              ?.querySelector<HTMLElement>('app-field-default-value cedar-embeddable-field')
              ?.shadowRoot?.querySelector<HTMLElement>('input, select, textarea, button'))
          : /^option-\d+$/.test(issue.setting)
            ? panel?.querySelector<HTMLElement>(
                `input[aria-label="${CSS.escape(this.i18n.t('fieldCard.option', { number: Number(issue.setting.slice(7)) + 1 }))}"]`,
              )
            : group?.matches(
                  'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
                )
              ? group
              : (group?.querySelector<HTMLElement>(
                  'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
                ) ?? group?.querySelector<HTMLElement>('input, select, textarea, button'));
      control?.focus({ preventScroll: true });
      if (this.service.fieldDocumentMode()) control?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    effect(() => {
      const issue = this.service.validationTarget();
      if (issue?.setting !== 'name' && issue?.nodeId === this.field?.id) {
        this.expanded = true;
        this.activeTab = issue.tab;
        this.changeDetector.markForCheck();
      }
    });
  }
  /** Why the field cannot be saved, said on the card while the settings that would say it are closed. */
  get reasons(): string[] {
    return this.expanded
      ? []
      : [
          ...new Set(
            this.service
              .visibleIssues()
              .filter(
                (issue) =>
                  issue.nodeId === this.field.id &&
                  issue.setting !== 'name' &&
                  (issue.setting !== 'key' || !this.service.namingUnderway(this.field.id)) &&
                  // The card itself explains a default its options no longer hold, and offers to clear it.
                  !(issue.setting === 'defaultValue' && allowsOptions(this.field.type)),
              )
              .map((issue) => issue.message),
          ),
        ];
  }
  get error(): string | null {
    return this.messageOf(
      this.service.visibleIssues().filter(
        (issue) =>
          issue.nodeId === this.field.id &&
          issue.setting !== 'name' &&
          issue.setting !== 'key' &&
          // The bounds say what is wrong beside their own boxes, where the panel offers those.
          !(issue.setting === 'occurrences' && this.offersBounds) &&
          !issue.setting.startsWith('duration.') &&
          issue.setting !== 'defaultValue' &&
          issue.setting !== 'language' &&
          issue.setting !== 'controlledTerms' &&
          issue.setting !== 'content' &&
          !issue.setting.startsWith('option-') &&
          issue.tab === this.selectedTab,
      ),
    );
  }
  /** The issues as one message, without the field's name, since the message stands on that field's own card. */
  private messageOf(issues: readonly { message: string }[]): string | null {
    const message = issues.map((issue) => issue.message).join(' ') || null;
    const prefix = this.i18n.t('errors.namedField', {
      name: isBlank(this.field.name) ? this.i18n.t('common.anUnnamedField') : this.field.name,
      message: '',
    });
    return message?.startsWith(prefix) ? message.slice(prefix.length) : message;
  }
  get multiple(): boolean {
    return descriptorOf(this.field.type).deployment === 'alwaysMultiple' || this.field.allowMultiple;
  }
  /**
   * Whether the minimum is held at 0. Whoever fills in the form names an attribute-value field's
   * attributes, so its minimum can be nothing else. A template stating a higher one keeps the
   * control open so that its author can clear it.
   */
  get minimumHeld(): boolean {
    return this.field.type === 'attributeValue' && !((this.min ?? 0) > 0);
  }
  /** Whether the type takes a requirement and the profile shows the control. */
  get offersRequirement(): boolean {
    return this.service.preferences().showRequired && allowsStatus(this.field.type);
  }
  /** Whether the author chooses the count and the profile shows the control. */
  get offersAllowMultiple(): boolean {
    return this.service.preferences().showAllowMultiple && allowsMultiple(this.field.type);
  }
  /**
   * Whether the panel offers the bounds. They stay in view, disabled, while Allow multiple is off,
   * except where the profile hides Allow multiple: the bounds then appear only on a field that is
   * already multiple. A checkbox takes none.
   */
  get offersBounds(): boolean {
    return this.field.type !== 'checkboxes' && (this.multiple || this.offersAllowMultiple);
  }
  private loadedFieldId: number | null = null;

  ngOnChanges(): void {
    const first = this.loadedFieldId !== this.field.id;
    if (first) {
      this.loadedFieldId = this.field.id;
      this.expanded = this.service.fieldDocumentMode();
    }
    if (!this.settingsCreated) return;
    this.syncFromField(first);
  }

  private syncFromField(first: boolean): void {
    const editing = this.service.editingField(this.field);
    const groups: Record<string, string> = {
      text: 'textConstraints',
      numeric: 'numeric',
      temporal: 'temporal',
      min: 'occurrences',
      max: 'occurrences',
      width: 'media',
      height: 'media',
    };
    const take = <T>(key: string, current: T, incoming: T, discard = first): T => {
      // An unparseable number has no typed draft. Retain its input buffer until
      // that control changes; typed rejected values belong to the coordinator.
      if (!discard && this.service.validation.inputError(this.field.id, groups[key] ?? key)) return current;
      return JsonSourcePolicy.clone(incoming);
    };

    this.deploymentName = take(
      'deploymentName',
      this.deploymentName,
      editing.deploymentName ?? this.service.childKey(editing.id),
    );
    this.schemaIdentifier = take('schemaIdentifier', this.schemaIdentifier, editing.schemaIdentifier ?? '');
    this.hidden = take('hidden', this.hidden, editing.hidden ?? false);
    this.continuePreviousLine = take(
      'continuePreviousLine',
      this.continuePreviousLine,
      editing.continuePreviousLine ?? false,
    );
    this.text = take('text', this.text, {
      ...(editing.textConstraints ?? { minLength: null, maxLength: null, regex: null }),
    });
    this.numeric = take('numeric', this.numeric, {
      ...(editing.numeric ?? { type: 'xsd:decimal', min: null, max: null, decimalPlaces: null, unit: null }),
    });
    this.duration = take(
      'duration',
      this.duration,
      editing.duration ?? { coarsestGranularity: null, finestGranularity: null, minValue: null, maxValue: null },
    );
    this.temporal = take('temporal', this.temporal, {
      ...(editing.temporal ?? {
        type: editing.type === 'time' ? 'xsd:time' : 'xsd:date',
        granularity: editing.type === 'time' ? 'minute' : 'day',
        timezoneEnabled: false,
        inputTimeFormat: null,
      }),
    });
    this.width = take('width', this.width, editing.width ?? null);
    this.height = take('height', this.height, editing.height ?? null);
    // Turning Allow multiple off disables the bounds, and a refused bound goes with it.
    // Turned back on, they show the bounds the field kept.
    this.min = take('min', this.min, editing.minItems ?? null, first || !this.multiple);
    this.max = take('max', this.max, editing.maxItems ?? null, first || !this.multiple);
  }

  private badInput(
    form: HTMLElement | undefined,
    setting: string,
    tab: string,
    changes: Partial<Field>,
    changed?: string,
  ): boolean {
    const previous = this.service.validation.settingsInput(this.field.id, setting);
    const invalid = invalidSettingsInputs(form, previous?.invalid, changed);
    if (!Object.keys(invalid).length) return false;
    this.service.validation.setInputError(
      this.field.id,
      setting,
      this.i18n.t('settings.invalidNumber', {
        label: Object.values(invalid)[0] || this.i18n.t('settings.value'),
      }),
      tab,
      undefined,
      { changes, invalid },
    );
    return true;
  }
  saveIdentifier(): void {
    this.service.updateFieldSettings(this.field.id, { schemaIdentifier: this.schemaIdentifier || undefined });
  }
  get keyError(): string | null {
    return (
      this.service.displayedIssues().find((issue) => issue.nodeId === this.field.id && issue.setting === 'key')
        ?.message ?? null
    );
  }
  saveKey(): void {
    this.service.updateFieldSettings(this.field.id, { deploymentName: this.deploymentName });
  }
  /**
   * Show the key as it is held once the author leaves the box.
   *
   * The coordinator trims padding from a key, and an edit that trims to the stored key leaves the
   * field unchanged, so no change reaches the panel to rewrite the box. Rewriting it on each
   * keystroke would also remove a space typed inside a key, so it is rewritten on blur instead.
   * A refused key is held among the pending changes and stays in the box.
   */
  settleKey(): void {
    const editing = this.service.editingField(this.field);
    this.deploymentName = editing.deploymentName ?? this.service.childKey(editing.id);
  }
  saveProperty(iri: string): void {
    this.service.updateFieldSettings(this.field.id, { propertyIri: iri });
  }
  saveMedia(form?: HTMLFormElement, changed?: string): void {
    if (this.badInput(form, 'media', 'Content', { width: this.width, height: this.height }, changed)) return;
    this.service.updateFieldSettings(this.field.id, { width: this.width, height: this.height });
  }
  saveTemporal(): void {
    this.service.updateFieldSettings(this.field.id, {
      temporal: { ...this.temporal },
      type: this.temporal.type === 'xsd:time' ? 'time' : 'date',
    });
  }
  editNumericBound(key: 'min' | 'max', text: string, form: HTMLFormElement, changed: string): void {
    try {
      const value = text === '' ? null : NumericPolicy.value(text);
      this.numeric[key] = value === null || typeof value === 'number' ? value : text;
    } catch {
      this.numeric[key] = text;
    }
    this.saveNumeric(form, changed);
  }
  saveNumeric(form?: HTMLFormElement, changed?: string): void {
    if (this.definitionLocked || this.field.valueConstraintBinding) return;
    if (this.badInput(form, 'numeric', 'Constraints', { numeric: { ...this.numeric } }, changed)) return;
    this.service.updateFieldSettings(this.field.id, { numeric: { ...this.numeric, unit: this.numeric.unit || null } });
  }
  saveText(form?: HTMLFormElement, changed?: string): void {
    if (this.definitionLocked || this.field.valueConstraintBinding) return;
    if (this.badInput(form, 'textConstraints', 'Constraints', { textConstraints: { ...this.text } }, changed)) return;
    this.service.updateFieldSettings(this.field.id, {
      textConstraints: { ...this.text, regex: this.accepts('textPattern') ? this.text.regex || null : null },
    });
  }
  rename(value: string): void {
    this.service.updateFieldDisplayName(this.field.id, value);
  }
  saveLayout(): void {
    this.service.updateFieldSettings(this.field.id, {
      hidden: this.hidden,
      continuePreviousLine: this.continuePreviousLine,
    });
  }
  saveBounds(form?: HTMLFormElement, changed?: string): void {
    const bounds = { minItems: this.min, maxItems: this.max };
    if (this.badInput(form, 'occurrences', SETTINGS_TABS.configuration, bounds, changed)) return;
    this.service.updateFieldSettings(this.field.id, bounds);
  }
}
