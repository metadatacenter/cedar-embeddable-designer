import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { CedChildResult } from '../../ced-public-api';
import { JsonSourcePolicy } from '../../core/model/cedar-template';
import { fieldView, parentOf } from '../../core/model/container-draft';
import { fieldDisplayName } from '../../core/model/field-display-name';
import type { ControlledTermConfig, ControlledTermSet, Field, FieldDefaultValue } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import type { TerminologyEdit } from '../../core/services/terminology-edit-commands';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { countKey, describeError, Message } from '../../i18n/messages';
import { buildSelectiveConstraintSet, compareControlledTermSets, ValueSetComparison } from './value-set-workbench.diff';
import {
  WORKBENCH_LIMITS,
  ValueSetWorkingCopy,
  cloneConstraintSet,
  createWorkingCopyFromField,
  findUnsupportedAction,
  isExplicitTerm,
  targetFieldSnapshotKey,
  validateCellText,
} from './value-set-workbench.model';
import { CodedPasteResult, parseCodedTermPaste } from './value-set-workbench.paste';
import {
  DraftExportResult,
  ImportFailureCode,
  exportWorkingCopyAsDraftField,
  importStandaloneControlledField,
} from './value-set-workbench.serialization';

const SETTING = 'controlledTerms';

interface UndoBefore {
  readonly fieldId: number;
  readonly loadRevision: number;
  readonly beforeConstraints: ControlledTermSet | undefined;
  readonly beforeDefault: FieldDefaultValue;
}

export interface ApplyUndoRecord extends UndoBefore {
  readonly afterSnapshotKey: string;
}

export type ApplyStatus = 'applied' | 'needs-clear' | 'rejected' | 'stale' | 'noop';

/** Component-scoped Value Set Workbench coordinator (isolated working copy; zero browser storage). */
@Injectable()
export class ValueSetWorkbenchService {
  private readonly ts = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);

  private readonly tid = signal<number | null>(null);
  private readonly baseKey = signal<string | null>(null);
  private readonly copySig = signal<ValueSetWorkingCopy | null>(null);
  private readonly hist = signal<readonly ValueSetWorkingCopy[]>([]);
  private readonly selSig = signal<ReadonlySet<string>>(new Set());
  private readonly undoSig = signal<ApplyUndoRecord | null>(null);
  private readonly pend = signal<{ edit: TerminologyEdit; set: ControlledTermSet; before: UndoBefore } | null>(null);

  readonly isOpen = signal(false);
  readonly needsClearDefault = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly importError = signal<string | null>(null);
  readonly exportResult = signal<DraftExportResult | null>(null);
  readonly pasteReview = signal<CodedPasteResult | null>(null);
  readonly repoBusy = signal(false);
  readonly repoError = signal<string | null>(null);
  readonly repoResults = signal<readonly CedChildResult[]>([]);

  private ctrl: AbortController | null = null;
  private tok = 0;
  private ownsErr = false;

  readonly workingCopy = this.copySig.asReadonly();
  readonly selectedIds = this.selSig.asReadonly();
  readonly canUndoDraft = computed(() => this.hist().length > 0);
  readonly canSearchRepository = computed(() => !!this.ts.childSource());
  readonly hostSupportsSave = computed(() => !!this.ts.childSource()?.save);
  readonly hostSupportsOpen = computed(() => !!this.ts.childSource()?.open);

  readonly liveTargetField = computed<Field | null>(() => {
    const id = this.tid();
    const node = id === null ? undefined : parentOf(this.ts.session.document(), id)?.children.find((c) => c.id === id);
    return node?.kind === 'field' ? fieldView(node) : null;
  });

  readonly targetLocked = computed(() => {
    const id = this.tid();
    return id === null || this.ts.definitionLocked(id);
  });

  readonly isChecking = computed(() => {
    const id = this.tid();
    return id !== null && this.ts.validation.isChecking(id, SETTING);
  });

  readonly isTargetStale = computed(() => {
    if (!this.isOpen()) return false;
    const b = this.baseKey();
    const live = this.liveTargetField();
    return !b || !live || targetFieldSnapshotKey(live, this.ts.loadRevision(), this.ts.definitionLocked(live.id)) !== b;
  });

  readonly comparison = computed<ValueSetComparison | null>(() => {
    const c = this.copySig();
    const live = this.liveTargetField();
    return c && live
      ? compareControlledTermSets(live.controlledTermConstraints, {
          constraints: [...c.constraints],
          actions: [...c.actions],
        })
      : null;
  });

  readonly selectedChangeCount = computed(() => {
    const d = this.comparison();
    const s = this.selSig();
    return d ? d.changedItems.filter((i) => s.has(i.id)).length : 0;
  });

  readonly canApply = computed(
    () =>
      this.isOpen() &&
      !this.targetLocked() &&
      !this.isTargetStale() &&
      !this.isChecking() &&
      this.selectedChangeCount() > 0,
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.abort();
      this.dropPend(true);
    });
  }

  open(field: Field): boolean {
    if (this.ts.definitionLocked(field.id)) return false;
    this.abort();
    this.dropPend(false);
    this.tid.set(field.id);
    this.baseKey.set(targetFieldSnapshotKey(field, this.ts.loadRevision(), false));
    this.copySig.set(createWorkingCopyFromField(field, 'current-field'));
    this.clearUi(true);
    this.isOpen.set(true);
    return true;
  }

  cancel(): void {
    this.abort();
    this.dropPend(true);
    this.isOpen.set(false);
    this.copySig.set(null);
    this.baseKey.set(null);
    this.clearUi(true);
  }

  resetToCurrentField(): void {
    const live = this.liveTargetField();
    if (!live || this.targetLocked()) return;
    this.dropPend(true);
    this.baseKey.set(targetFieldSnapshotKey(live, this.ts.loadRevision(), false));
    this.copySig.set(createWorkingCopyFromField(live, 'current-field'));
    this.clearUi(false);
  }

  refreshTargetBaseline(): void {
    const live = this.liveTargetField();
    if (!live || this.targetLocked()) return;
    this.resetPend();
    this.baseKey.set(targetFieldSnapshotKey(live, this.ts.loadRevision(), false));
    this.syncSel();
  }

  updateWorkingCopyMetadata(changes: { name?: string; description?: string }): void {
    const c = this.copySig();
    if (!c) return;
    this.abort();
    this.copySig.set({ ...c, name: changes.name ?? c.name, description: changes.description ?? c.description });
    this.exportResult.set(null);
  }

  /** A pending read belongs to one open draft and input panel. */
  discardPendingInput(): void {
    this.abort();
    this.pasteReview.set(null);
    this.importError.set(null);
  }

  async importFile(file: Pick<File, 'size' | 'text'>): Promise<boolean> {
    if (!this.isOpen() || this.targetLocked()) return false;
    this.discardPendingInput();
    if (file.size > WORKBENCH_LIMITS.maxImportBytes) {
      this.importError.set(this.impErr('tooLarge'));
      return false;
    }
    const generation = this.tok;
    const revision = this.ts.loadRevision();
    try {
      const text = await file.text();
      return generation === this.tok && revision === this.ts.loadRevision() && this.importJson(text);
    } catch {
      if (generation === this.tok) this.importError.set(this.impErr('unreadableField'));
      return false;
    }
  }

  importJson(rawText: string): boolean {
    if (!this.isOpen() || this.targetLocked()) return false;
    this.resetPend();
    const res = importStandaloneControlledField(rawText, 'imported-json');
    if (!res.ok) {
      this.importError.set(this.impErr(res.code, res.detail));
      return false;
    }
    this.pushCopy(res.workingCopy);
    this.importError.set(null);
    this.pasteReview.set(null);
    return true;
  }

  searchRepository(query: string): Promise<void> {
    return this.runRepo(
      (s, sig) => s.search(query.trim(), { signal: sig }),
      (r) => this.repoResults.set((r?.results ?? []).filter((x) => x.type === 'field')),
      (e) => {
        this.repoError.set(describeError(e, this.i18n.t));
        this.repoResults.set([]);
      },
    );
  }

  importRepositoryField(item: CedChildResult): Promise<boolean> {
    this.resetPend();
    this.importError.set(null);
    let ok = false;
    return this.runRepo(
      (s, sig) => s.load(item, { signal: sig }),
      (art) => {
        const res = importStandaloneControlledField(art, 'repository');
        if (!res.ok) this.importError.set(this.impErr(res.code, res.detail));
        else {
          this.pushCopy(res.workingCopy);
          this.pasteReview.set(null);
          ok = true;
        }
      },
      (e) => this.importError.set(describeError(e, this.i18n.t)),
    ).then(() => ok);
  }

  openSourceInHost(): boolean {
    const p = this.copySig()?.sourceProvenance;
    const fn = this.ts.childSource()?.open;
    if (!p?.hasDurableProvenance || !p.fieldAtId || !fn) return false;
    fn({ id: p.fieldAtId, type: 'field' });
    return true;
  }

  reviewCodedPaste(rawText: string, defaultSource = ''): CodedPasteResult {
    const r = parseCodedTermPaste(rawText, { defaultSource, existingConstraints: this.copySig()?.constraints ?? [] });
    this.pasteReview.set(r);
    return r;
  }

  addReviewedPasteToWorkingCopy(): number {
    const c = this.copySig();
    const r = this.pasteReview();
    if (!c || !r || r.fatalError || !r.validRows.length) return 0;
    const added = r.validRows.map((row) => JsonSourcePolicy.clone(row.constraint));
    this.editCopy({ constraints: [...c.constraints, ...added], hasPastedRows: true });
    this.pasteReview.set(null);
    return added.length;
  }

  sourceLocked(c: ControlledTermConfig): boolean {
    return !!(c.version || c.iri || c.links || c.sourceSystem || (isExplicitTerm(c) && c.ontologyName));
  }

  editExplicitTerm(index: number, patch: { label?: string; source?: string }): string | null {
    const c = this.copySig();
    const e = c?.constraints[index];
    if (!c || !e || !isExplicitTerm(e)) return null;
    const lbl = patch.label ?? e.label ?? e.sourceName ?? '';
    const src = patch.source ?? e.source ?? e.ontologyId ?? '';
    const bad =
      (patch.label !== undefined ? validateCellText(lbl) : null) ??
      (patch.source !== undefined ? validateCellText(src) : null);
    if (bad) return this.i18n.t(`valueSetWorkbench.pst.r.${bad === 'empty' ? 'req' : 'bad'}`, { line: index + 1 });
    const label = lbl.trim();
    const source = src.trim();
    // Display text is local. Never rewrite a preferred label or move a pin to another source.
    if (patch.source !== undefined && this.sourceLocked(e) && source !== (e.source ?? e.ontologyId)) {
      return this.i18n.t('valueSetWorkbench.err.boundSource');
    }
    const upd: ControlledTermConfig = {
      ...e,
      ...(patch.label !== undefined ? { label } : {}),
      ...(patch.source !== undefined ? { source, ontologyId: source } : {}),
    };
    this.editCopy({ constraints: c.constraints.map((x, i) => (i === index ? upd : x)) });
    return null;
  }

  removeConstraint(index: number): void {
    const c = this.copySig();
    if (c && index >= 0 && index < c.constraints.length) {
      this.editCopy({ constraints: c.constraints.filter((_, i) => i !== index) });
    }
  }

  canMoveWithinKind(index: number, dir: -1 | 1): boolean {
    return this.swapTarget(index, dir) >= 0;
  }

  moveConstraintWithinKind(index: number, dir: -1 | 1): void {
    const c = this.copySig();
    const swap = this.swapTarget(index, dir);
    if (!c || swap < 0) return;
    const next = [...c.constraints];
    [next[index], next[swap]] = [next[swap], next[index]];
    this.editCopy({ constraints: next });
  }

  removeAction(index: number): void {
    const c = this.copySig();
    if (c && index >= 0 && index < c.actions.length) {
      this.editCopy({ actions: c.actions.filter((_, i) => i !== index) });
    }
  }

  undoDraft(): boolean {
    const h = this.hist();
    if (!h.length) return false;
    this.resetPend();
    this.hist.set(h.slice(0, -1));
    this.pasteReview.set(null);
    this.copySig.set(h[h.length - 1]);
    this.exportResult.set(null);
    this.syncSel();
    return true;
  }

  toggleDiffItem(id: string): void {
    this.resetPend();
    this.selSig.update((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  selectAllDiffItems(selected: boolean): void {
    this.resetPend();
    const d = this.comparison();
    this.selSig.set(selected && d ? new Set(d.changedItems.map((i) => i.id)) : new Set());
  }

  selectExplicitTermsOnly(): void {
    this.resetPend();
    const d = this.comparison();
    if (d) this.selSig.set(new Set(d.changedItems.filter((i) => i.category === 'explicit-term').map((i) => i.id)));
  }

  generateDraftExport(): DraftExportResult {
    const c = this.copySig();
    const r: DraftExportResult = c ? exportWorkingCopyAsDraftField(c) : { ok: false, code: 'nameRequired' };
    this.exportResult.set(r);
    return r;
  }

  applySelected(): Promise<ApplyStatus> {
    const c = this.copySig(),
      live = this.liveTargetField(),
      id = this.tid();
    if (!this.isOpen() || !c || !live || id === null) return Promise.resolve('stale');
    if (this.targetLocked() || this.isTargetStale()) {
      this.errorMessage.set(this.i18n.t('valueSetWorkbench.err.stale'));
      return Promise.resolve('stale');
    }
    if (this.isChecking() || !this.selSig().size) return Promise.resolve('noop');
    const proposed: ControlledTermSet = { constraints: [...c.constraints], actions: [...c.actions] };
    const bad = findUnsupportedAction(proposed.actions);
    if (bad) {
      this.errorMessage.set(this.i18n.t('valueSetWorkbench.err.action', { action: bad.action }));
      return Promise.resolve('rejected');
    }
    const merged = buildSelectiveConstraintSet(live.controlledTermConstraints, proposed, this.selSig());
    if (!compareControlledTermSets(live.controlledTermConstraints, merged).hasChanges) return Promise.resolve('noop');

    this.abort();
    this.needsClearDefault.set(false);
    this.errorMessage.set(null);
    const before: UndoBefore = {
      fieldId: id,
      loadRevision: this.ts.loadRevision(),
      beforeConstraints: live.controlledTermConstraints
        ? cloneConstraintSet(live.controlledTermConstraints)
        : undefined,
      beforeDefault: JsonSourcePolicy.clone(live.defaultValue),
    };
    const edit = this.ts.terminologyEdits.changeConstraints(id, merged);
    this.pend.set({ edit, set: merged, before });
    this.ownsErr = true;
    return edit.result.then((out): ApplyStatus => {
      if (this.pend()?.edit !== edit) return 'stale';
      if (out === 'applied') {
        this.done(live, merged, before, false);
        return 'applied';
      }
      if (out === 'needs-clear' || out === 'rejected') {
        if (out === 'needs-clear') this.needsClearDefault.set(true);
        const e = this.ts.settingError(id, SETTING);
        this.errorMessage.set(
          e ??
            this.i18n.t(out === 'needs-clear' ? 'controlledTerms.defaultNotPermitted' : 'controlledTerms.applyFailed'),
        );
        return out;
      }
      this.errorMessage.set(this.i18n.t('valueSetWorkbench.err.stale'));
      return 'stale';
    });
  }

  clearDefaultAndApply(): boolean {
    const p = this.pend();
    const live = this.liveTargetField();
    if (!p || !live || this.targetLocked() || this.isTargetStale()) return false;
    if (!p.edit.clearDefaultAndApply()) {
      this.errorMessage.set(this.i18n.t('valueSetWorkbench.err.stale'));
      return false;
    }
    this.done(live, p.set, p.before, true);
    return true;
  }

  canUndoApply(field: Field): boolean {
    const r = this.undoSig();
    return (
      !!r &&
      r.fieldId === field.id &&
      r.loadRevision === this.ts.loadRevision() &&
      !this.ts.definitionLocked(field.id) &&
      targetFieldSnapshotKey(field, this.ts.loadRevision(), false) === r.afterSnapshotKey
    );
  }

  undoLastApply(field: Field): boolean {
    if (!this.canUndoApply(field)) return false;
    const r = this.undoSig()!;
    if (
      this.ts.updateFieldSettings(field.id, {
        controlledTermConstraints: r.beforeConstraints ? cloneConstraintSet(r.beforeConstraints) : undefined,
        defaultValue: JsonSourcePolicy.clone(r.beforeDefault),
      }) !== null
    ) {
      return false;
    }
    this.undoSig.set(null);
    this.ts.announce(this.i18n.t('valueSetWorkbench.ann.undone', { field: fieldDisplayName(field) }));
    return true;
  }

  handleTargetLocked(): void {
    if (this.isOpen()) this.cancel();
    this.undoSig.set(null);
  }

  private swapTarget(index: number, dir: -1 | 1): number {
    const list = this.copySig()?.constraints;
    if (!list || index < 0 || index >= list.length) return -1;
    const k = list[index].sourceType;
    const peers = list.map((c, i) => (c.sourceType === k ? i : -1)).filter((i) => i >= 0);
    return peers[peers.indexOf(index) + dir] ?? -1;
  }

  private editCopy(patch: Partial<ValueSetWorkingCopy>): void {
    const c = this.copySig();
    if (!c) return;
    this.resetPend();
    this.pushCopy({ ...c, ...patch, hasLocalEdits: true });
  }

  private runRepo<T>(
    run: (src: NonNullable<ReturnType<TemplateService['childSource']>>, sig: AbortSignal) => Promise<T>,
    onOk: (v: T) => void,
    onErr: (e: unknown) => void,
  ): Promise<void> {
    const src = this.ts.childSource(),
      id = this.tid();
    if (!src || id === null || !this.isOpen() || this.targetLocked()) return Promise.resolve();
    this.abort();
    const c = new AbortController();
    this.ctrl = c;
    const t = ++this.tok;
    const rev = this.ts.loadRevision();
    this.repoBusy.set(true);
    this.repoError.set(null);
    return run(src, c.signal)
      .then(
        (v) => {
          if (
            !c.signal.aborted &&
            t === this.tok &&
            this.isOpen() &&
            this.tid() === id &&
            !this.targetLocked() &&
            this.ts.childSource() === src &&
            this.ts.loadRevision() === rev
          ) {
            onOk(v);
          }
        },
        (e) => {
          if (!c.signal.aborted && t === this.tok && this.isOpen()) onErr(e);
        },
      )
      .finally(() => {
        if (this.ctrl === c) {
          this.ctrl = null;
          this.repoBusy.set(false);
        }
      });
  }

  private clearUi(clearRepo: boolean): void {
    this.hist.set([]);
    this.selSig.set(new Set());
    this.needsClearDefault.set(false);
    this.errorMessage.set(null);
    this.importError.set(null);
    this.exportResult.set(null);
    this.pasteReview.set(null);
    if (clearRepo) {
      this.repoError.set(null);
      this.repoResults.set([]);
    }
  }

  private pushCopy(next: ValueSetWorkingCopy): void {
    const cur = this.copySig();
    if (cur) this.hist.set([...this.hist(), cur].slice(-WORKBENCH_LIMITS.maxUndoDepth));
    this.pasteReview.set(null);
    this.copySig.set(next);
    this.exportResult.set(null);
    this.syncSel();
  }

  private syncSel(): void {
    const d = this.comparison();
    this.selSig.set(d ? new Set(d.changedItems.map((i) => i.id)) : new Set());
  }

  private done(field: Field, set: ControlledTermSet, before: UndoBefore, cleared: boolean): void {
    const upd = this.liveTargetField();
    if (upd)
      this.undoSig.set({ ...before, afterSnapshotKey: targetFieldSnapshotKey(upd, this.ts.loadRevision(), false) });
    this.pend.set(null);
    this.ownsErr = false;
    this.isOpen.set(false);
    this.copySig.set(null);
    this.baseKey.set(null);
    this.clearUi(false);
    const n = set.constraints.length,
      name = fieldDisplayName(field);
    const msg: Message = n
      ? { key: countKey('announce.constraints.count', n), params: { field: name, count: n } }
      : { key: 'announce.constraints.none', params: { field: name } };
    this.ts.announce(
      cleared
        ? this.i18n.t('announce.constraints.defaultCleared', { constraints: msg })
        : this.i18n.t(msg.key, msg.params),
    );
  }

  private resetPend(): void {
    this.abort();
    this.dropPend(true);
    this.needsClearDefault.set(false);
    this.errorMessage.set(null);
  }

  private dropPend(clearErr: boolean): void {
    this.pend()?.edit.cancel();
    this.pend.set(null);
    if (clearErr && this.ownsErr) {
      const id = this.tid();
      if (id !== null) this.ts.setSettingsError(id, SETTING, null);
      this.ownsErr = false;
    }
  }

  private abort(): void {
    this.tok++;
    this.ctrl?.abort();
    this.ctrl = null;
    this.repoBusy.set(false);
  }

  private impErr(code: ImportFailureCode, detail?: string): string {
    if (code === 'tooLarge') return this.i18n.t('valueSetWorkbench.err.tooLarge');
    if (code === 'unsupportedAction') return this.i18n.t('valueSetWorkbench.err.action', { action: detail ?? '' });
    return this.i18n.t(
      `valueSetWorkbench.imp.err.${code === 'incompatibleLiteralField' ? 'literal' : code === 'notStandaloneField' || code === 'incompatibleFieldType' ? 'notField' : 'invalid'}`,
    );
  }
}
