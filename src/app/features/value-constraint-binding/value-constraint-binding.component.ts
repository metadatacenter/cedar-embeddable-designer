import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  Input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type {
  CedArtifactVersion,
  CedConstraintSearchFilters,
  CedJsonObject,
  CedValueConstraintSummary,
} from '../../ced-public-api';
import {
  bindableFamilyForFieldType,
  compatibleDatatypesForFieldType,
  readValueConstraint,
} from '../../core/model/cedar-template';
import type { Field } from '../../core/models/types';
import { TemplateService, type BindOutcome } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { countKey } from '../../i18n/messages';
import { TranslatePipe } from '../../i18n/i18n';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { deepestActiveElement } from '../../shared/focus-trap';
import { ResultGrid } from '../../shared/result-grid';
import { publicationStatusLabel } from '../../shared/publication-status';
import { ConstraintFilterComponent, constraintOptionLabel } from './constraint-filter.component';
import {
  cachedFailure,
  cachedIdentity,
  failureOf,
  identityOf,
  rememberFailure,
  rememberIdentity,
  type IdentityFailure,
  type ValueConstraintIdentity,
} from './value-constraint-identity';

/** How long typing pauses before the picker searches. */
const SEARCH_DEBOUNCE_MS = 200;

@Component({
  selector: 'app-value-constraint-binding',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConstraintFilterComponent, DialogHeaderComponent, IconComponent, TranslatePipe],
  templateUrl: './value-constraint-binding.component.html',
  styleUrl: './value-constraint-binding.component.scss',
})
export class ValueConstraintBindingComponent {
  readonly service = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  readonly bindingChanged = output<void>();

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
  readonly compatibleDatatypes = computed(() => compatibleDatatypesForFieldType(this.field.type));
  readonly hasDatatypeFilter = computed(() => this.compatibleDatatypes().length > 1);
  readonly typeHeadingKey = computed(() => {
    if (this.bindableFamily() === 'iri') return 'constraintFilter.rule';
    if (this.hasDatatypeFilter()) return 'constraintFilter.datatype';
    return 'childPicker.columns.type';
  });

  rowLabel({ name, version }: CedValueConstraintSummary): string {
    return version
      ? this.i18n.t('valueConstraintBinding.selectVersion', { name, version })
      : this.i18n.t('childPicker.selectRow', { name });
  }

  typeLabel(item: CedValueConstraintSummary): string {
    const family = this.bindableFamily();
    if (family === 'iri') {
      return item.ruleKinds?.map((kind) => constraintOptionLabel(this.i18n, kind)).join(', ') || '—';
    }
    if (!item.datatype) return '—';
    if (this.hasDatatypeFilter()) return constraintOptionLabel(this.i18n, item.datatype);
    if (family === 'temporal' || !family) return item.datatype;
    return this.i18n.t('valueConstraintBinding.families.' + family);
  }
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

  readonly pickerOpen = signal(false);
  readonly searchQuery = signal('');
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly readingChoice = signal(false);
  readonly pageAnnouncement = signal('');
  readonly results = signal<CedValueConstraintSummary[]>([]);
  readonly selected = signal<CedValueConstraintSummary | null>(null);
  readonly grid = new ResultGrid(
    this.results,
    (row) => row.id,
    (row) => this.selectCandidate(row),
  );
  /** The cursor of the next page of the search whose results are shown, or null after the last page. */
  readonly nextCursor = signal<string | null>(null);
  readonly pickerError = signal<string | null>(null);
  /** Whether a controlled-term default is being checked against the constraint being bound. */
  readonly checkingDefault = signal(false);

  readonly versionsOpen = signal(false);
  readonly versionsLoading = signal(false);
  readonly versions = signal<CedArtifactVersion[]>([]);
  readonly versionError = signal<string | null>(null);

  readonly detachConfirmOpen = signal(false);
  readonly detachConfirmBodyKey = computed(() =>
    this.fieldSignal()?.controlledTermConstraints?.composed
      ? 'valueConstraintBinding.detachConfirmBodyComposed'
      : 'valueConstraintBinding.detachConfirmBody',
  );
  readonly pendingDefaultClear = signal<{
    artifact: CedJsonObject;
    name: string;
    referencedArtifacts?: readonly CedJsonObject[];
  } | null>(null);
  readonly busyKey = computed(() =>
    this.checkingDefault() ? 'valueConstraintBinding.checkingDefault' : 'valueConstraintBinding.loading',
  );

  private readonly pickerDialog = viewChild<ElementRef<HTMLDialogElement>>('pickerDialog');
  readonly focusTarget = viewChild<ElementRef<HTMLElement>>('focusTarget');
  private readonly detachTrigger = viewChild<ElementRef<HTMLButtonElement>>('detachTrigger');
  private readonly versionsDialog = viewChild<ElementRef<HTMLDialogElement>>('versionsDialog');
  private readonly versionsTrigger = viewChild<ElementRef<HTMLButtonElement>>('versionsTrigger');
  private activeAbort: AbortController | null = null;
  private filters: CedConstraintSearchFilters = {};
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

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
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.searchTimer);
      this.activeAbort?.abort();
    });
  }

  openBound(): void {
    const binding = this.field.valueConstraintBinding;
    const opener = this.source()?.open;
    if (binding && opener) opener(binding.id);
  }

  async openPicker(): Promise<void> {
    if (this.locked() || !this.source()) return;
    this.searchQuery.set('');
    this.filters = {};
    this.results.set([]);
    this.nextCursor.set(null);
    this.pickerOpen.set(true);
    await this.runSearch();
  }

  closePicker(bound = false): void {
    clearTimeout(this.searchTimer);
    this.activeAbort?.abort();
    this.pickerDialog()?.nativeElement.close();
    this.pickerOpen.set(false);
    this.selected.set(null);
    this.grid.focused.set(null);
    if (bound) this.bindingChanged.emit();
    else this.focusTarget()?.nativeElement.focus();
    this.loading.set(false);
    this.loadingMore.set(false);
    this.readingChoice.set(false);
    this.checkingDefault.set(false);
    this.pendingDefaultClear.set(null);
    this.pickerError.set(null);
  }

  private beginRequest(): AbortSignal {
    this.activeAbort?.abort();
    this.activeAbort = new AbortController();
    return this.activeAbort.signal;
  }

  private resetSearch(): void {
    // A new search replaces the choices. Load more only extends them.
    this.activeAbort?.abort();
    clearTimeout(this.searchTimer);
    this.readingChoice.set(false);
    this.checkingDefault.set(false);
    this.pickerError.set(null);
    this.selected.set(null);
    this.pendingDefaultClear.set(null);
    this.loading.set(true);
  }

  /** Search once typing pauses, so each keystroke does not send a request. */
  onSearchInput(query: string): void {
    this.resetSearch();
    this.searchQuery.set(query);
    this.searchTimer = setTimeout(() => void this.runSearch(), SEARCH_DEBOUNCE_MS);
  }

  async filterChanged(patch: CedConstraintSearchFilters): Promise<void> {
    this.resetSearch();
    this.filters = { ...this.filters, ...patch };
    await this.runSearch();
  }

  /** Keep a user's new focus if they left Load more while the request was in flight. */
  private pageLoaded(count: number, signal: AbortSignal): void {
    this.pageAnnouncement.set(this.i18n.t(countKey('valueConstraintBinding.added', count), { count }));
    const dialog = this.pickerDialog()?.nativeElement;
    if (!dialog?.querySelector('.vc-load-more:focus') || (!count && this.nextCursor())) return;
    afterNextRender(
      () => {
        if (signal.aborted) return;
        const rows = dialog.querySelectorAll<HTMLElement>('tr.result-row');
        // A legacy source can return a final page without any compatible rows.
        (rows[rows.length - (count || 1)] ?? dialog.querySelector('input'))?.focus();
      },
      { injector: this.injector },
    );
  }

  /**
   * Whether the picker offers a search result: a published value constraint whose datatype the field
   * can bind to. Keep unknown datatypes unless the author requested a specific datatype.
   * Binding still checks the loaded definition.
   */
  private offered(item: CedValueConstraintSummary, datatypes: readonly string[]): boolean {
    if (item.status && item.status !== 'bibo:published') return false;
    return item.datatype ? datatypes.includes(item.datatype) : !this.filters.datatypes;
  }

  /** A query or filter change blocks paging until its first page arrives. */
  async runSearch(cursor?: string): Promise<void> {
    const src = this.source();
    const more = cursor !== undefined;
    if (!src || (more && (this.loading() || this.loadingMore() || this.readingChoice()))) return;
    // A search still waiting for typing to pause replaces the results a further page would extend.
    if (!more) clearTimeout(this.searchTimer);
    const signal = this.beginRequest();
    this.loading.set(!more);
    this.loadingMore.set(more);
    this.pageAnnouncement.set('');
    this.pickerError.set(null);
    try {
      const datatypes = this.filters.datatypes ?? this.compatibleDatatypes();
      const page = await src.search(this.searchQuery(), {
        ...this.filters,
        signal,
        ...(more ? { cursor } : {}),
        datatypes,
      });
      if (signal.aborted) return;
      const seen = new Set(more ? this.results().map((item) => item.id) : []);
      const fresh = page.results.filter((item) => {
        if (seen.has(item.id) || !this.offered(item, datatypes)) return false;
        seen.add(item.id);
        return true;
      });
      this.results.set(more ? [...this.results(), ...fresh] : fresh);
      this.nextCursor.set(page.nextCursor || null);
      if (more) this.pageLoaded(fresh.length, signal);
    } catch (error: unknown) {
      if (signal.aborted) return;
      this.pickerError.set(
        (error instanceof Error && error.message) || this.i18n.t('valueConstraintBinding.errors.searchFailed'),
      );
      // A page that fails to load leaves the results shown, and Load more can ask for it again.
      if (!more) {
        this.results.set([]);
        this.nextCursor.set(null);
      }
    } finally {
      if (!signal.aborted) {
        this.loading.set(false);
        this.loadingMore.set(false);
      }
    }
  }

  selectCandidate(item: CedValueConstraintSummary): void {
    if (this.readingChoice() || this.selected() === item) return;
    this.pendingDefaultClear.set(null);
    this.pickerError.set(null);
    this.selected.set(item);
  }

  async done(): Promise<void> {
    const item = this.selected();
    if (!item || this.loading() || this.readingChoice() || this.pendingDefaultClear() || this.locked()) return;
    clearTimeout(this.searchTimer);
    this.loadingMore.set(false);
    await this.loadChoice(item, 'picker');
  }

  async openVersions(): Promise<void> {
    const binding = this.field.valueConstraintBinding;
    const versionsFn = this.source()?.versions;
    if (this.locked() || !binding || !versionsFn) return;
    this.versionError.set(null);
    this.pendingDefaultClear.set(null);
    this.versionsOpen.set(true);
    this.versionsLoading.set(true);
    const signal = this.beginRequest();
    try {
      const list = await versionsFn(binding.id, { signal });
      if (signal.aborted) return;
      const published = (list ?? []).filter((v) => v.publicationStatus === 'bibo:published' && v.version);
      this.versions.set(published);
    } catch (error: unknown) {
      if (signal.aborted) return;
      this.versionError.set(
        error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.versionsFailed'),
      );
      this.versions.set([]);
    } finally {
      if (!signal.aborted) this.versionsLoading.set(false);
    }
  }

  closeVersions(): void {
    this.activeAbort?.abort();
    this.versionsDialog()?.nativeElement.close();
    this.versionsOpen.set(false);
    this.versionsTrigger()?.nativeElement.focus();
    this.pendingDefaultClear.set(null);
    this.versionError.set(null);
  }

  async loadChoice(item: CedValueConstraintSummary | CedArtifactVersion, origin: 'picker' | 'versions'): Promise<void> {
    const src = this.source();
    if (!src) return;
    const loading = origin === 'picker' ? this.readingChoice : this.versionsLoading;
    const problem = origin === 'picker' ? this.pickerError : this.versionError;
    const signal = this.beginRequest();
    loading.set(true);
    problem.set(null);
    this.pendingDefaultClear.set(null);
    try {
      const artifact = await src.load(item.id, { version: item.version ?? undefined, signal });
      if (!signal.aborted) await this.bindLoaded(artifact, item.name, origin, signal);
    } catch (error: unknown) {
      if (!signal.aborted)
        problem.set(error instanceof Error ? error.message : this.i18n.t('valueConstraintBinding.errors.loadFailed'));
    } finally {
      if (!signal.aborted) {
        loading.set(false);
        if (origin === 'picker' && problem()) this.revealFailedChoice(signal);
      }
    }
  }

  /** The alert can reduce the list height. Keep the selection visible without stealing a new focus. */
  private revealFailedChoice(signal: AbortSignal): void {
    afterNextRender(
      () => {
        const dialog = this.pickerDialog()?.nativeElement;
        if (signal.aborted || !dialog?.open || !this.pickerError()) return;
        const active = deepestActiveElement();
        const done = dialog.querySelector<HTMLButtonElement>('.actions .primary');
        if (active && active !== document.body && active !== dialog && active !== done) return;
        done?.focus({ preventScroll: true });
        dialog.querySelector('.result-row.selected')?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  /** The binding just made reads its identity from the document it was made from. */
  private rememberBound(artifact: CedJsonObject): void {
    // The bind just read the same document, so the reader accepts it again.
    const { id, version } = readValueConstraint(artifact);
    if (id && version) rememberIdentity(id, version, identityOf(artifact, version));
  }

  /**
   * Bind the field to a loaded published version. A controlled-term default is first checked against
   * the version's constraints, which can take a request to the terminology server.
   */
  private async bindLoaded(
    artifact: CedJsonObject,
    fallbackName: string,
    origin: 'picker' | 'versions',
    signal: AbortSignal,
  ): Promise<void> {
    const checks = this.field.type === 'controlledTerms' && this.field.defaultValue.kind === 'iri';
    this.checkingDefault.set(checks);
    let outcome: BindOutcome | { ok: false; reason: 'stale' };
    try {
      outcome = await this.service.bindValueConstraintChecked(this.field.id, artifact, signal);
    } finally {
      if (!signal.aborted) this.checkingDefault.set(false);
    }
    if (signal.aborted || (!outcome.ok && outcome.reason === 'stale')) return;
    this.settleBinding(outcome, artifact, fallbackName, origin);
  }

  private settleBinding(
    outcome: BindOutcome,
    artifact: CedJsonObject,
    fallbackName: string,
    origin: 'picker' | 'versions',
  ): void {
    if (outcome.ok) {
      this.rememberBound(artifact);
      if (origin === 'picker') this.closePicker(true);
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
      this.pendingDefaultClear.set({ artifact, name, referencedArtifacts: outcome.referencedArtifacts });
      return;
    }
    if (origin === 'picker') this.pickerError.set(outcome.message);
    else this.versionError.set(outcome.message);
  }

  confirmClearDefaultAndBind(origin: 'picker' | 'versions'): void {
    const pending = this.pendingDefaultClear();
    if (!pending) return;
    const outcome = this.service.bindValueConstraint(this.field.id, pending.artifact, {
      clearDefault: true,
      referencedArtifacts: pending.referencedArtifacts,
    });
    this.pendingDefaultClear.set(null);
    this.settleBinding(outcome, pending.artifact, pending.name, origin);
  }

  requestDetach(): void {
    if (this.locked() || !this.field.valueConstraintBinding) return;
    this.detachConfirmOpen.set(true);
  }

  cancelDetach(): void {
    this.detachConfirmOpen.set(false);
    this.detachTrigger()?.nativeElement.focus();
  }

  confirmDetach(): void {
    this.detachConfirmOpen.set(false);
    if (this.service.detachValueConstraint(this.field.id)) this.bindingChanged.emit();
  }
}
