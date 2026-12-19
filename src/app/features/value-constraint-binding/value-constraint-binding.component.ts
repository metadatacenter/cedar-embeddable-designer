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
import { IconComponent } from '../../shared/components/icon/icon.component';
import { publicationStatusLabel } from '../../shared/publication-status';
import {
  boundRuleSummary,
  cachedFailure,
  cachedIdentity,
  failureOf,
  identityOf,
  rememberFailure,
  rememberIdentity,
  type IdentityFailure,
  type ValueConstraintIdentity,
} from './value-constraint-identity';

@Component({
  selector: 'app-value-constraint-binding',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TranslatePipe],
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

  /** The bound version's identifier and version, so an edit elsewhere on the field reads nothing again. */
  private readonly boundKey = computed(
    () => {
      const binding = this.fieldSignal()?.valueConstraintBinding;
      return binding ? { id: binding.id, version: binding.version } : null;
    },
    { equal: (a, b) => a?.id === b?.id && a?.version === b?.version },
  );
  readonly identity = signal<ValueConstraintIdentity | null>(null);
  readonly identityFailure = signal<IdentityFailure | null>(null);

  /** The name the block shows: the constraint's own, or a label stating why it cannot be read. */
  readonly displayName = computed(() => {
    const name = this.identity()?.name || this.fieldSignal()?.valueConstraintBinding?.name;
    if (name) return name;
    return this.i18n.t(
      this.identityFailure() === 'private'
        ? 'valueConstraintBinding.privateConstraint'
        : 'valueConstraintBinding.sharedConstraint',
    );
  });
  readonly statusKey = computed(() => publicationStatusLabel(this.identity()?.status));
  readonly description = computed(() => this.identity()?.description ?? '');
  readonly rules = computed(() => {
    const f = this.fieldSignal();
    return f?.valueConstraintBinding ? boundRuleSummary(f, (k, p) => this.i18n.t(k, p)) : [];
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
    // Read the bound version's name, description and status, once per version for the page.
    effect((onCleanup) => {
      const bound = this.boundKey();
      const source = this.source();
      const cached = bound ? (cachedIdentity(bound.id, bound.version) ?? null) : null;
      const failed = bound ? (cachedFailure(source, bound.id, bound.version) ?? null) : null;
      this.identity.set(cached);
      this.identityFailure.set(failed);
      if (!bound || !source || cached || failed) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      source.load(bound.id, { version: bound.version, signal: controller.signal }).then(
        (artifact) => {
          if (controller.signal.aborted) return;
          const identity = identityOf(artifact, bound.version);
          rememberIdentity(bound.id, bound.version, identity);
          this.identity.set(identity);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const failure = failureOf(error);
          rememberFailure(source, bound.id, bound.version, failure);
          this.identityFailure.set(failure);
        },
      );
    });
    this.destroyRef.onDestroy(() => this.activeAbort?.abort());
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

  /** The binding just made reads its identity from the document it was made from. */
  private rememberBound(artifact: CedJsonObject): void {
    // The bind just read the same document, so the reader accepts it again.
    const { id, version } = readValueConstraint(artifact);
    if (id && version) rememberIdentity(id, version, identityOf(artifact, version));
  }

  private applyLoadedArtifact(artifact: CedJsonObject, fallbackName: string, origin: 'picker' | 'versions'): void {
    const outcome = this.service.bindValueConstraint(this.field.id, artifact);
    if (outcome.ok) {
      this.rememberBound(artifact);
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
      this.rememberBound(pending.artifact);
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
