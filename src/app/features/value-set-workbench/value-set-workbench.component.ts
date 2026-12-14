import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { CedChildResult } from '../../ced-public-api';
import { fieldDisplayName } from '../../core/model/field-display-name';
import type { ControlledTermConfig, Field } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { countKey, MessageParams } from '../../i18n/messages';
import { DialogHeaderComponent } from '../../shared/components/dialog-header/dialog-header.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { trapTab } from '../../shared/focus-trap';
import { publicationStatusLabel } from '../../shared/publication-status';
import { ValueSetDiffItem } from './value-set-workbench.diff';
import {
  ValueSetWorkingCopy,
  constraintDisplayLabel,
  constraintIdentifier,
  constraintSourceAcronym,
  formatVersionPin,
  isBranchConstraint,
  isExplicitTerm,
} from './value-set-workbench.model';
import { PasteRowIssue } from './value-set-workbench.paste';
import { ValueSetWorkbenchService } from './value-set-workbench.service';

type Panel = 'none' | 'import' | 'repository' | 'paste' | 'export';

@Component({
  selector: 'app-value-set-workbench',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ValueSetWorkbenchService],
  imports: [DialogHeaderComponent, IconComponent],
  templateUrl: './value-set-workbench.component.html',
  styleUrl: './value-set-workbench.component.scss',
})
export class ValueSetWorkbenchComponent {
  readonly field = input.required<Field>();
  readonly service = inject(TemplateService);
  readonly wb = inject(ValueSetWorkbenchService);
  private readonly i18n = inject(CedLanguageService);

  readonly displayName = fieldDisplayName;
  readonly labelOf = constraintDisplayLabel;
  readonly idOf = constraintIdentifier;
  readonly isExplicit = isExplicitTerm;

  readonly open = signal(false);
  readonly panel = signal<Panel>('none');
  readonly text = signal('');
  readonly src = signal('');
  readonly notice = signal<string | null>(null);
  readonly rowErr = signal<string | null>(null);

  private readonly dlg = viewChild<ElementRef<HTMLElement>>('dialog');
  private readonly trigger = viewChild<ElementRef<HTMLElement>>('openBtn');
  private readonly sum = viewChild<ElementRef<HTMLElement>>('summary');

  readonly summaryText = computed(() => {
    const s = this.field().controlledTermConstraints;
    const n = (s?.constraints.length ?? 0) + (s?.actions.length ?? 0);
    return n ? this.vc('count', n) : this.v('empty');
  });

  readonly tabs = computed(() => {
    const out: { id: Panel; k: string }[] = [{ id: 'import', k: 'act.imp' }];
    if (this.wb.canSearchRepository()) out.push({ id: 'repository', k: 'act.repo' });
    out.push({ id: 'paste', k: 'act.paste' }, { id: 'export', k: 'act.exp' });
    return out;
  });

  readonly provRows = computed(() => {
    const p = this.wb.workingCopy()?.sourceProvenance;
    if (!p) return [];
    const rows: { k: string; v: string; open?: boolean }[] = [
      { k: this.v('prv.origin'), v: this.v(`prv.o.${p.origin}`) },
      { k: this.t('settings.displayLabel'), v: p.fieldName || this.t('common.notSpecified') },
    ];
    if (p.fieldAtId)
      rows.push({ k: this.v('prv.id'), v: p.fieldAtId, open: p.hasDurableProvenance && this.wb.hostSupportsOpen() });
    if (p.version) rows.push({ k: this.t('settings.version'), v: p.version });
    const st = publicationStatusLabel(p.publicationStatus);
    if (st) rows.push({ k: this.t('common.publicationStatus'), v: this.t(st) });
    if (p.derivedFrom) rows.push({ k: this.t('settings.derivedFrom'), v: p.derivedFrom });
    return rows;
  });

  readonly pasteIssues = computed(() => {
    const r = this.wb.pasteReview();
    return !r || r.fatalError ? [] : [...r.duplicates, ...r.errors].map((iss) => this.issueText(iss));
  });

  readonly panelErr = computed(() => {
    const p = this.panel();
    if (p === 'import') return this.wb.importError();
    if (p === 'repository') return this.wb.repoError() || this.wb.importError();
    if (p === 'paste') {
      const f = this.wb.pasteReview()?.fatalError;
      return !f
        ? null
        : f === 'literalListNotAllowed'
          ? this.v('imp.err.literal')
          : this.v(`pst.f.${f === 'empty' ? 'empty' : 'limit'}`);
    }
    if (p === 'export') {
      const r = this.wb.exportResult();
      return !r || r.ok
        ? null
        : r.code === 'unsupportedAction'
          ? this.v('err.action', { action: r.detail ?? '' })
          : this.v('exp.err');
    }
    return null;
  });

  readonly exportJson = computed(() => {
    const r = this.wb.exportResult();
    return r?.ok ? r.jsonText : '';
  });

  constructor() {
    effect(() => this.dlg()?.nativeElement.focus());
    effect(() => {
      if (this.service.definitionLocked(this.field().id)) {
        untracked(() => {
          this.wb.handleTargetLocked();
          this.panel.set('none');
          this.open.set(false);
        });
      }
    });
  }

  t(key: string, params?: MessageParams): string {
    return this.i18n.t(key, params);
  }
  v(key: string, params?: MessageParams): string {
    return this.i18n.t(`valueSetWorkbench.${key}`, params);
  }
  vc(key: string, count: number): string {
    return this.i18n.t(countKey(`valueSetWorkbench.${key}`, count), { count });
  }
  val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLTextAreaElement).value;
  }
  onToggle(e: Event): void {
    this.open.set(!!(e.target as HTMLDetailsElement | null)?.open);
  }

  openWb(): void {
    if (!this.wb.open(this.field())) return;
    this.panel.set('none');
    this.text.set('');
    this.src.set('');
    this.notice.set(null);
    this.rowErr.set(null);
  }

  closeWb(): void {
    this.wb.cancel();
    this.panel.set('none');
    this.notice.set(null);
    this.rowErr.set(null);
    this.focusBack();
  }

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      this.closeWb();
      return;
    }
    const d = this.dlg()?.nativeElement;
    if (d) trapTab(d, e);
  }

  setPanel(p: Panel): void {
    const next = this.panel() === p ? 'none' : p;
    this.wb.discardPendingInput();
    this.panel.set(next);
    this.text.set('');
    this.notice.set(null);
    if (next === 'export') this.wb.generateDraftExport();
  }

  importNow(): void {
    if (this.wb.importJson(this.text())) {
      this.text.set('');
      this.panel.set('none');
      this.rowErr.set(null);
    }
  }

  onFile(e: Event): void {
    const inp = e.target as HTMLInputElement | null;
    const f = inp?.files?.[0];
    if (!f) return;
    inp.value = '';
    this.wb.importFile(f).then((ok) => {
      if (ok) {
        this.panel.set('none');
        this.rowErr.set(null);
      }
    });
  }

  loadRepo(item: CedChildResult): void {
    this.wb.importRepositoryField(item).then((ok) => {
      if (ok) {
        this.panel.set('none');
        this.rowErr.set(null);
      }
    });
  }

  addPaste(): void {
    const n = this.wb.addReviewedPasteToWorkingCopy();
    if (n > 0) {
      this.text.set('');
      this.notice.set(this.vc('pst.added', n));
      this.panel.set('none');
    }
  }

  editTerm(idx: number, patch: { label?: string; source?: string }): void {
    this.rowErr.set(this.wb.editExplicitTerm(idx, patch));
  }

  rowMeta(c: ControlledTermConfig): string {
    const p: string[] = [];
    if (!isExplicitTerm(c)) {
      const s = constraintSourceAcronym(c);
      if (s) p.push(s);
      if (isBranchConstraint(c) && c.searchDepth) p.push(this.v('depth', { depth: c.searchDepth }));
    }
    p.push(formatVersionPin(c.version) || this.v('pin'));
    return p.join(' · ');
  }

  badge(item: ValueSetDiffItem): string {
    return this.v(`dif.b.${item.changeKind !== 'changed' ? item.changeKind : item.pinChanged ? 'pin' : 'changed'}`);
  }

  kind(c: ControlledTermConfig): string {
    return this.v(`kind.${c.sourceType}`);
  }

  provHint(c: ValueSetWorkingCopy): string {
    return [
      !c.sourceProvenance.hasDurableProvenance ? this.v('prv.noDurable') : '',
      c.hasPastedRows ? this.v('prv.unsynced') : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  pinDiff(item: ValueSetDiffItem): string {
    return item.pinChanged
      ? this.v('dif.pin', { before: item.beforePin || this.v('pin'), after: item.afterPin || this.v('pin') })
      : '';
  }

  textLabel(): string {
    const p = this.panel();
    return this.v(p === 'import' ? 'imp.label' : p === 'paste' ? 'pst.label' : 'act.exp');
  }

  copyExport(): void {
    const s = this.exportJson();
    if (!s) return;
    navigator.clipboard?.writeText(s).then(
      () => this.notice.set(this.v('exp.copied')),
      () => undefined,
    );
  }

  downloadExport(): void {
    const r = this.wb.exportResult();
    if (!r?.ok) return;
    const u = URL.createObjectURL(new Blob([r.jsonText], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = u;
    a.download = r.filename;
    a.click();
    URL.revokeObjectURL(u);
  }

  apply(): void {
    this.wb.applySelected().then((s) => {
      if (s === 'applied') {
        this.panel.set('none');
        this.focusBack();
      }
    });
  }

  clearAndApply(): void {
    if (this.wb.clearDefaultAndApply()) {
      this.panel.set('none');
      this.focusBack();
    }
  }

  private issueText(iss: PasteRowIssue): string {
    const c = iss.code;
    const k =
      c === 'missingIri' || c === 'missingLabel' || c === 'missingSource'
        ? 'req'
        : c === 'invalidIri' || c === 'unsafeScheme'
          ? 'iri'
          : c === 'duplicateInPaste'
            ? 'dup'
            : c === 'conflictingDuplicate'
              ? 'conflict'
              : c === 'alreadyInWorkingCopy'
                ? 'exists'
                : 'bad';
    return this.v(`pst.r.${k}`, { line: iss.line, firstLine: iss.firstLine ?? iss.line });
  }

  private focusBack(): void {
    queueMicrotask(() => (this.trigger()?.nativeElement ?? this.sum()?.nativeElement)?.focus());
  }
}
