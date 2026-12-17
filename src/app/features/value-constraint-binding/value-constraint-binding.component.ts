import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Input,
  signal,
  viewChild,
} from '@angular/core';
import type { CedArtifactVersion, CedJsonObject, CedValueConstraintSummary } from '../../ced-public-api';
import { bindableFamilyForFieldType, datatypeFamilyOf, readValueConstraint } from '../../core/model/cedar-template';
import type { Field } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { TranslatePipe } from '../../i18n/i18n';

@Component({
  selector: 'app-value-constraint-binding',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  templateUrl: './value-constraint-binding.component.html',
  styleUrl: './value-constraint-binding.component.scss',
})
export class ValueConstraintBindingComponent {
  readonly service = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly fieldSignal = signal<Field | undefined>(undefined);
  @Input({ required: true })
  set field(value: Field) {
    this.fieldSignal.set(value);
  }
  get field(): Field {
    return this.fieldSignal()!;
  }

  readonly source = this.service.valueConstraintSource;
  readonly bindableFamily = computed(() => {
    const f = this.fieldSignal();
    return f ? bindableFamilyForFieldType(f.type) : null;
  });
  readonly locked = computed(() => {
    const f = this.fieldSignal();
    return f ? this.service.definitionLocked(f.id) : true;
  });

  readonly pickerOpen = signal(false);
  readonly searchQuery = signal('');
  readonly loading = signal(false);
  readonly results = signal<CedValueConstraintSummary[]>([]);
  readonly pickerError = signal<string | null>(null);

  readonly versionsOpen = signal(false);
  readonly versionsLoading = signal(false);
  readonly versions = signal<CedArtifactVersion[]>([]);
  readonly versionError = signal<string | null>(null);

  readonly detachConfirmOpen = signal(false);
  readonly pendingDefaultClear = signal<{ artifact: CedJsonObject; name: string } | null>(null);
  readonly actionError = signal<string | null>(null);

  private readonly pickerDialog = viewChild<ElementRef<HTMLDialogElement>>('pickerDialog');
  private readonly versionsDialog = viewChild<ElementRef<HTMLDialogElement>>('versionsDialog');
  private activeAbort: AbortController | null = null;

  constructor() {
    effect(() => {
      const dialog = this.pickerDialog()?.nativeElement;
      if (this.pickerOpen() && dialog && !dialog.open) dialog.showModal();
      else if (!this.pickerOpen() && dialog?.open) dialog.close();
    });
    effect(() => {
      const dialog = this.versionsDialog()?.nativeElement;
      if (this.versionsOpen() && dialog && !dialog.open) dialog.showModal();
      else if (!this.versionsOpen() && dialog?.open) dialog.close();
    });
    this.destroyRef.onDestroy(() => this.activeAbort?.abort());
  }

  shortId(id: string): string {
    const parts = id.split('/');
    const tail = parts[parts.length - 1] || id;
    return tail.length > 12 ? tail.slice(0, 12) : tail;
  }

  openBound(): void {
    const binding = this.field.valueConstraintBinding;
    const opener = this.source()?.open;
    if (binding && opener) opener(binding.id);
  }

  async openPicker(): Promise<void> {
    if (this.locked() || !this.source()) return;
    this.pickerError.set(null);
    this.pendingDefaultClear.set(null);
    this.actionError.set(null);
    this.searchQuery.set('');
    this.pickerOpen.set(true);
    await this.runSearch('');
  }

  closePicker(): void {
    this.activeAbort?.abort();
    this.pickerOpen.set(false);
    this.pendingDefaultClear.set(null);
    this.pickerError.set(null);
  }

  async onSearchInput(query: string): Promise<void> {
    this.searchQuery.set(query);
    await this.runSearch(query);
  }

  private async runSearch(query: string): Promise<void> {
    const src = this.source();
    if (!src) return;
    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;
    this.loading.set(true);
    this.pickerError.set(null);
    try {
      const page = await src.search(query, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const expectedFamily = this.bindableFamily();
      const filtered = page.results.filter((item) => {
        if (item.status && item.status !== 'bibo:published') return false;
        if (!item.datatype || !expectedFamily) return true;
        return datatypeFamilyOf(item.datatype) === expectedFamily;
      });
      this.results.set(filtered);
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      this.pickerError.set(
        error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.searchFailed'),
      );
      this.results.set([]);
    } finally {
      if (!controller.signal.aborted) this.loading.set(false);
    }
  }

  async selectCandidate(item: CedValueConstraintSummary): Promise<void> {
    const src = this.source();
    if (!src) return;
    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;
    this.loading.set(true);
    this.pickerError.set(null);
    this.pendingDefaultClear.set(null);
    try {
      const artifact = await src.load(item.id, {
        version: item.version ?? undefined,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      this.applyLoadedArtifact(artifact, item.name, 'picker');
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      this.pickerError.set(
        error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.loadFailed'),
      );
    } finally {
      if (!controller.signal.aborted) this.loading.set(false);
    }
  }

  async openVersions(): Promise<void> {
    const binding = this.field.valueConstraintBinding;
    const versionsFn = this.source()?.versions;
    if (this.locked() || !binding || !versionsFn) return;
    this.versionError.set(null);
    this.pendingDefaultClear.set(null);
    this.versionsOpen.set(true);
    this.versionsLoading.set(true);
    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;
    try {
      const list = await versionsFn(binding.id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const published = (list ?? []).filter((v) => v.publicationStatus === 'bibo:published' && v.version);
      this.versions.set(published);
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      this.versionError.set(
        error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.versionsFailed'),
      );
      this.versions.set([]);
    } finally {
      if (!controller.signal.aborted) this.versionsLoading.set(false);
    }
  }

  closeVersions(): void {
    this.activeAbort?.abort();
    this.versionsOpen.set(false);
    this.pendingDefaultClear.set(null);
    this.versionError.set(null);
  }

  async selectVersion(version: CedArtifactVersion): Promise<void> {
    const src = this.source();
    if (!src) return;
    this.activeAbort?.abort();
    const controller = new AbortController();
    this.activeAbort = controller;
    this.versionsLoading.set(true);
    this.versionError.set(null);
    this.pendingDefaultClear.set(null);
    try {
      const artifact = await src.load(version.id, {
        version: version.version ?? undefined,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      this.applyLoadedArtifact(artifact, version.name, 'versions');
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      this.versionError.set(
        error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.loadFailed'),
      );
    } finally {
      if (!controller.signal.aborted) this.versionsLoading.set(false);
    }
  }

  private applyLoadedArtifact(artifact: CedJsonObject, fallbackName: string, origin: 'picker' | 'versions'): void {
    const outcome = this.service.bindValueConstraint(this.field.id, artifact);
    if (outcome.ok) {
      if (origin === 'picker') this.closePicker();
      else this.closeVersions();
      return;
    }
    if (outcome.reason === 'incompatible-default') {
      let name = fallbackName;
      try {
        name = readValueConstraint(artifact).name || fallbackName;
      } catch {
        // keep fallback
      }
      this.pendingDefaultClear.set({ artifact, name });
      return;
    }
    if (origin === 'picker') this.pickerError.set(outcome.message);
    else this.versionError.set(outcome.message);
  }

  confirmClearDefaultAndBind(origin: 'picker' | 'versions'): void {
    const pending = this.pendingDefaultClear();
    if (!pending) return;
    const outcome = this.service.bindValueConstraint(this.field.id, pending.artifact, { clearDefault: true });
    if (outcome.ok) {
      if (origin === 'picker') this.closePicker();
      else this.closeVersions();
      return;
    }
    if (origin === 'picker') this.pickerError.set(outcome.message);
    else this.versionError.set(outcome.message);
  }

  requestDetach(): void {
    if (this.locked() || !this.field.valueConstraintBinding) return;
    this.actionError.set(null);
    this.detachConfirmOpen.set(true);
  }

  cancelDetach(): void {
    this.detachConfirmOpen.set(false);
  }

  confirmDetach(): void {
    this.detachConfirmOpen.set(false);
    this.service.detachValueConstraint(this.field.id);
  }
}
