import { JsonSourcePolicy } from '../../core/model/cedar-template';
import { ArtifactNameDirective } from '../../shared/artifact-name.directive';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { invalidSettingsInputs } from '../../shared/settings-input';
import { ElementLabelsComponent } from '../element-labels/element-labels.component';
import { LanguageSelectorComponent } from '../language-selector/language-selector.component';
import { AnnotationsEditorComponent } from '../annotations-editor/annotations-editor.component';
import { TypesPickerComponent } from '../types-picker/types-picker.component';
import { PropertyPickerComponent } from '../property-picker/property-picker.component';
import { VersionPanelComponent } from '../version-panel/version-panel.component';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  input,
  inject,
  signal,
  effect,
  computed,
  ChangeDetectorRef,
  ElementRef,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { SETTINGS_TABS, settingsTabKey } from '../../shared/settings-tabs';
import { ElementNode, ElementPlacement } from '../../core/model/container-draft';
import { elementDisplayDescription } from '../../core/model/field-display-name';
import { containerArtifactMetadata } from '../../core/model/cedar-template';
import { TemplateService } from '../../core/services/template.service';

@Component({
  selector: 'app-element-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ArtifactNameDirective,
    IconComponent,
    ElementLabelsComponent,
    LanguageSelectorComponent,
    AnnotationsEditorComponent,
    FormsModule,
    PropertyPickerComponent,
    TypesPickerComponent,
    TranslatePipe,
    VersionPanelComponent,
  ],
  templateUrl: './element-card.component.html',
  styleUrls: ['../field-settings/field-settings.component.scss', './element-card.component.scss'],
})
export class ElementCardComponent {
  toggleExpanded(): void {
    this.expanded = !this.expanded;
    this.changeDetector.markForCheck();
  }

  readonly node = input.required<ElementNode>();
  readonly service = inject(TemplateService);
  private readonly language = inject(CedLanguageService);
  readonly tabKey = settingsTabKey;
  readonly draft = signal<ElementPlacement>({ allowMultiple: false });
  error(): string | null {
    return (
      this.service
        .displayedIssues()
        .find(
          (issue) =>
            issue.nodeId === this.node().id &&
            issue.tab === this.activeTab &&
            issue.setting !== 'name' &&
            issue.setting !== 'key' &&
            issue.setting !== 'placement' &&
            issue.setting !== 'annotations' &&
            issue.setting !== 'language',
        )?.message ?? null
    );
  }
  /** Why the bounds are refused, said under the two boxes that hold them. */
  readonly boundsError = computed(
    () =>
      this.service.displayedIssues().find((issue) => issue.nodeId === this.node().id && issue.setting === 'placement')
        ?.message ?? null,
  );
  /** Why the element cannot be saved, said on its card while the settings that would say it are closed. */
  reasons(): string[] {
    return this.expanded
      ? []
      : [
          ...new Set(
            this.service
              .visibleIssues()
              .filter(
                (issue) =>
                  issue.nodeId === this.node().id &&
                  issue.setting !== 'name' &&
                  (issue.setting !== 'key' || !this.service.namingUnderway(this.node().id)),
              )
              .map((issue) => issue.message),
          ),
        ];
  }
  readonly keyDraft = signal<string | null>(null);
  readonly keyError = computed(
    () =>
      this.service.displayedIssues().find((issue) => issue.nodeId === this.node().id && issue.setting === 'key')
        ?.message ?? null,
  );
  private isExpanded = false;
  settingsCreated = false;
  get expanded(): boolean {
    return this.isExpanded;
  }
  set expanded(value: boolean) {
    this.isExpanded = value;
    if (value) this.settingsCreated = true;
  }
  activeTab: string = SETTINGS_TABS.configuration;
  readonly tabs: string[] = [
    SETTINGS_TABS.configuration,
    SETTINGS_TABS.display,
    SETTINGS_TABS.annotations,
    SETTINGS_TABS.elementMetadata,
    SETTINGS_TABS.version,
  ];
  readonly artifact = computed(() => containerArtifactMetadata(this.node().definition));
  /** Whether the element's own definition is locked: it is published, or inside a published element. */
  readonly definitionLocked = computed(() => this.service.definitionLocked(this.node().id));
  /** Whether its placement in the parent is locked: it is inside a published element. */
  readonly placementLocked = computed(() => this.service.placementLocked(this.node().id));
  readonly shownDescription = computed(() => elementDisplayDescription(this.node()));
  tabId(tab: string): string {
    return 'element-settings-' + this.node().id + '-' + tab.replaceAll(' ', '-');
  }
  onTabKeydown(event: KeyboardEvent, index: number): void {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % this.tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + this.tabs.length - 1) % this.tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = this.tabs.length - 1;
    else return;
    event.preventDefault();
    this.activeTab = this.tabs[next];
    const buttons = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    );
    buttons?.[next].focus();
  }
  private loadedPlacement = '';
  private readonly changeDetector = inject(ChangeDetectorRef);
  constructor() {
    let focused: unknown;
    afterRenderEffect(() => {
      const issue = this.service.validationTarget();
      if (!issue || issue.setting === 'name' || issue === focused || issue.nodeId !== this.node().id) return;
      focused = issue;
      if (this.service.access.readOnly()) {
        this.host.nativeElement.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
        return;
      }
      const panel = this.host.nativeElement.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
      const group = panel?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(issue.setting)}"]`) ?? panel;
      const control = group?.matches(
        'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
      )
        ? group
        : (group?.querySelector<HTMLElement>(
            'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
          ) ?? group?.querySelector<HTMLElement>('input, select, textarea, button'));
      control?.focus({ preventScroll: true });
    });
    effect(() => {
      const issue = this.service.validationTarget();
      if (issue?.setting !== 'name' && issue?.nodeId === this.node().id) {
        this.expanded = true;
        this.activeTab = issue.tab;
        this.changeDetector.markForCheck();
      }
    });
    effect(() => {
      // Editing an inline descendant must not reset incomplete placement input.
      const placement = { ...this.node().placement, ...this.service.validation.changes(this.node().id) };
      const signature = JSON.stringify([this.node().id, placement]);
      if (signature === this.loadedPlacement) return;
      this.loadedPlacement = signature;
      this.draft.set(JsonSourcePolicy.clone(placement));
      this.keyDraft.set(placement.deploymentName ?? null);
    });
  }
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  saveProperty(iri: string): void {
    this.service.updateElementPlacement(
      this.node().id,
      { propertyIri: iri },
      'propertyIri',
      SETTINGS_TABS.configuration,
    );
  }
  saveKey(value: string): void {
    this.keyDraft.set(value);
    this.service.updateElementPlacement(this.node().id, { deploymentName: value }, 'key', SETTINGS_TABS.configuration);
  }
  /**
   * Show the key as it is held once the author leaves the box.
   *
   * The coordinator trims padding from a key, and an edit that trims to the stored key leaves the
   * placement unchanged, so the draft is not reloaded and the box keeps the padding. Rewriting it on
   * each keystroke would also remove a space typed inside a key, so it is rewritten on blur instead.
   * A refused key is held among the pending changes and stays in the box.
   */
  settleKey(): void {
    const placement = { ...this.node().placement, ...this.service.validation.changes(this.node().id) };
    this.keyDraft.set(placement.deploymentName ?? null);
  }
  readonly displayName = computed(() => this.service.elementShownName(this.node()));
  rename(value: string): void {
    this.service.updateElementDisplayName(this.node(), value);
  }
  applyPlacement(changed?: string): void {
    const tab = SETTINGS_TABS.configuration;
    const invalid = invalidSettingsInputs(
      this.host.nativeElement,
      this.service.validation.settingsInput(this.node().id, 'placement')?.invalid,
      changed,
    );
    const draft = this.draft();
    if (Object.keys(invalid).length && draft.allowMultiple) {
      this.service.validation.setInputError(
        this.node().id,
        'placement',
        this.language.t('settings.invalidNumber', {
          label: Object.values(invalid)[0] || this.language.t('settings.value'),
        }),
        tab,
        undefined,
        { changes: { ...draft }, invalid },
      );
      return;
    }
    this.service.updateElementPlacement(
      this.node().id,
      { allowMultiple: draft.allowMultiple, minItems: draft.minItems, maxItems: draft.maxItems },
      'placement',
      tab,
    );
  }
}
