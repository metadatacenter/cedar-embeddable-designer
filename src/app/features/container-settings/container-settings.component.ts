import { IconComponent } from '../../shared/components/icon/icon.component';
import { ElementLabelsComponent } from '../element-labels/element-labels.component';
import { LanguageSelectorComponent } from '../language-selector/language-selector.component';
import { AnnotationsEditorComponent } from '../annotations-editor/annotations-editor.component';
import {
  afterRenderEffect,
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../i18n/i18n';
import { SETTINGS_TABS, settingsTabKey } from '../../shared/settings-tabs';
import { ContainerDraft } from '../../core/model/container-draft';
import { containerArtifactMetadata } from '../../core/model/cedar-template';
import { TemplateService } from '../../core/services/template.service';
import { VersionPanelComponent } from '../version-panel/version-panel.component';
import { TypesPickerComponent } from '../types-picker/types-picker.component';

@Component({
  selector: 'app-container-settings',
  imports: [
    IconComponent,
    ElementLabelsComponent,
    LanguageSelectorComponent,
    AnnotationsEditorComponent,
    FormsModule,
    TypesPickerComponent,
    TranslatePipe,
    VersionPanelComponent,
  ],
  templateUrl: './container-settings.component.html',
  styleUrls: [
    '../field-settings/field-settings.component.scss',
    '../element-card/element-card.component.scss',
    './container-settings.component.scss',
  ],
})
export class ContainerSettingsComponent {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  toggleExpanded(): void {
    this.expanded = !this.expanded;
    this.changeDetector.markForCheck();
  }

  readonly container = input.required<ContainerDraft>();
  readonly service = inject(TemplateService);
  readonly tabKey = settingsTabKey;
  readonly artifact = computed(() => containerArtifactMetadata(this.container()));
  constructor() {
    let focused: unknown;
    afterRenderEffect(() => {
      const issue = this.service.validationTarget();
      if (
        !issue ||
        issue.setting === 'name' ||
        issue.setting === 'description' ||
        issue === focused ||
        issue.nodeId !== this.container().id
      )
        return;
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
      if (
        issue &&
        issue.setting !== 'name' &&
        issue.setting !== 'description' &&
        issue.nodeId === this.container().id
      ) {
        this.expanded = true;
        this.activeTab = issue.tab;
        this.changeDetector.markForCheck();
      }
    });
  }
  private isExpanded = false;
  settingsCreated = false;
  get expanded(): boolean {
    return this.isExpanded;
  }
  set expanded(value: boolean) {
    this.isExpanded = value;
    if (value) this.settingsCreated = true;
  }
  activeTab = 'Display';
  error(): string | null {
    return (
      this.service
        .displayedIssues()
        .find(
          (issue) =>
            issue.nodeId === this.container().id &&
            issue.tab === this.selected() &&
            issue.setting !== 'name' &&
            issue.setting !== 'annotations' &&
            issue.setting !== 'language',
        )?.message ?? null
    );
  }
  readonly metadataTab = computed<string>(() =>
    this.container().kind === 'template' ? SETTINGS_TABS.templateMetadata : SETTINGS_TABS.elementMetadata,
  );
  readonly tabs = computed(() => ['Display', 'Annotations', this.metadataTab(), SETTINGS_TABS.version]);
  tabId(tab: string): string {
    return 'container-settings-' + this.container().id + '-' + tab.replaceAll(' ', '-');
  }
  selected(): string {
    return this.tabs().includes(this.activeTab) ? this.activeTab : this.metadataTab();
  }
  keydown(event: KeyboardEvent, index: number): void {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % this.tabs().length;
    else if (event.key === 'ArrowLeft') next = (index + this.tabs().length - 1) % this.tabs().length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = this.tabs().length - 1;
    else return;
    event.preventDefault();
    this.activeTab = this.tabs()[next];
    (event.currentTarget as HTMLElement).parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next].focus();
  }
  update(key: 'header' | 'footer', value: string): void {
    const container = this.container();
    const metadata = container.metadata ?? {
      artifact: this.artifact(),
      language: null,
      annotations: undefined,
      instanceType: null,
      header: null,
      footer: null,
    };
    this.service.updateContainerDefinition(container.id, { metadata: { ...metadata, [key]: value || null } });
  }
}
