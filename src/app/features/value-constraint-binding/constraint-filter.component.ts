import { ChangeDetectionStrategy, Component, computed, inject, input, OnDestroy, output, signal } from '@angular/core';
import type { CedConstraintCategory, CedConstraintSearchFilters, CedValueConstraintSource } from '../../ced-public-api';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { TranslatePipe } from '../../i18n/i18n';
import { IconComponent } from '../../shared/components/icon/icon.component';

type Kind = 'category' | 'rule' | 'datatype';

/** The same rule or datatype has the same label in the filter and the results. */
export function constraintOptionLabel(language: CedLanguageService, id: string): string {
  return language.t('constraintFilter.options.' + id.replace(/^xsd:/, ''));
}

interface Choice {
  id: string;
  name: string;
  level?: number;
  expanded?: boolean;
}

/** A Workspace filter has a draft while open. Only Apply and the pill's clear button change the search. */
@Component({
  selector: 'app-constraint-filter',
  imports: [IconComponent, TranslatePipe],
  templateUrl: './constraint-filter.component.html',
  styleUrl: './constraint-filter.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConstraintFilterComponent implements OnDestroy {
  private readonly language = inject(CedLanguageService);
  readonly kind = input.required<Kind>();
  readonly source = input.required<CedValueConstraintSource>();
  readonly datatypes = input<readonly string[]>([]);
  readonly changed = output<CedConstraintSearchFilters>();
  readonly applied = signal<string[]>([]);
  readonly draft = signal<string[]>([]);
  readonly all = signal(false);
  private readonly appliedAll = signal(false);
  readonly filterName = computed(() => this.language.t('constraintFilter.' + this.kind()));
  readonly title = computed(() => {
    if (!this.applied().length) return this.filterName();
    const names = this.applied().map((id) => this.name(id));
    const choice =
      this.kind() === 'category'
        ? new Intl.ListFormat(this.language.locale(), {
            type: this.appliedAll() ? 'conjunction' : 'disjunction',
          }).format(names)
        : names.join(', ');
    return this.language.t('constraintFilter.named', { name: this.filterName(), choice });
  });

  readonly query = signal('');
  readonly problem = signal(false);
  readonly categories = signal<readonly CedConstraintCategory[] | null>(null);
  private readonly categoryIndex = new Map<string, { name: string; parent?: string }>();
  private readonly expanded = signal(new Set<string>());
  private readonly collapsedMatches = signal(new Set<string>());
  private session?: AbortController;

  private name(id: string): string {
    if (this.kind() === 'category') return this.categoryIndex.get(id)?.name ?? id;
    return constraintOptionLabel(this.language, id);
  }

  readonly choices = computed<Choice[]>(() => {
    if (this.kind() !== 'category') {
      const ids = this.kind() === 'rule' ? (this.source().ruleKinds ?? []) : this.datatypes();
      return ids.map((id) => ({ id, name: this.name(id) }));
    }
    // A match shows its ancestors and allows browsing the entire subtree below it.
    const fold = (value: string) =>
      value.toLocaleLowerCase(this.language.locale()).normalize('NFD').replace(/\p{M}/gu, '');
    const query = fold(this.query().trim());
    const order = new Intl.Collator(this.language.locale(), { numeric: true, sensitivity: 'base' });
    const visit = (nodes: readonly CedConstraintCategory[], level: number, within: boolean): Choice[] => {
      const rows: Choice[] = [];
      for (const { id, name, children = [] } of [...nodes].sort((a, b) => order.compare(a.name, b.name))) {
        const match = within || fold(name).includes(query);
        const open = this.expanded().has(id);
        const nested = open || query ? visit(children, level + 1, match) : [];
        if (!match && !nested.length) continue;
        const expanded = children.length ? (query ? !this.collapsedMatches().has(id) : open) : undefined;
        rows.push({ id, name, level, expanded });
        if (expanded) rows.push(...nested);
      }
      return rows;
    };
    return visit(this.categories() ?? [], 0, !query);
  });

  find(text: string): void {
    this.query.set(text);
    this.collapsedMatches.set(new Set());
    // A category chosen from a search must still be in view when the search is cleared or reopened.
    if (!text.trim() && this.kind() === 'category') {
      const expanded = new Set(this.expanded());
      for (const id of this.draft()) {
        let parent = this.categoryIndex.get(id)?.parent;
        while (parent && !expanded.has(parent)) {
          expanded.add(parent);
          parent = this.categoryIndex.get(parent)?.parent;
        }
      }
      this.expanded.set(expanded);
    }
  }

  expand(id: string): void {
    const state = this.query().trim() ? this.collapsedMatches : this.expanded;
    const ids = new Set(state());
    if (!ids.delete(id)) ids.add(id);
    state.set(ids);
  }

  choose(id: string): void {
    this.draft.update((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  }

  private async readTree(signal: AbortSignal): Promise<void> {
    const source = this.source();
    if (this.categories() || !source.categoryTree) return;
    this.problem.set(false);
    try {
      const nodes = await source.categoryTree({ signal });
      if (signal.aborted) return;
      const index = (nodes: readonly CedConstraintCategory[], parent?: string) => {
        for (const node of nodes) {
          this.categoryIndex.set(node.id, { name: node.name, parent });
          if (node.children) index(node.children, node.id);
        }
      };
      index(nodes);
      this.categories.set(nodes);
    } catch {
      if (!signal.aborted) this.problem.set(true);
    }
  }

  /** Native popovers handle outside clicks and let Escape dismiss the filter before the enclosing dialog. */
  toggle(event: Event, chip: HTMLElement, panel: HTMLElement): void {
    this.session?.abort();
    if ((event as ToggleEvent).newState !== 'open') return;
    this.session = new AbortController();
    const { signal } = this.session;
    this.draft.set(this.applied());
    this.all.set(this.appliedAll());
    this.find('');
    if (this.kind() === 'category') void this.readTree(signal);
    const position = () => {
      const rect = chip.getBoundingClientRect();
      const gap = 8;
      const below = window.innerHeight - rect.bottom;
      const above = below < 300 && rect.top > below;
      // When neither side can fit the search, a complete choice and the footer, use the viewport.
      const available = (above ? rect.top : below) - 2 * gap;
      const compact = available < 240;
      panel.classList.toggle('compact', compact);
      panel.style.left = Math.max(gap, Math.min(rect.left, window.innerWidth - panel.offsetWidth - gap)) + 'px';
      panel.style.top = compact ? gap + 'px' : above ? 'auto' : rect.bottom + gap + 'px';
      panel.style.bottom = !compact && above ? window.innerHeight - rect.top + gap + 'px' : 'auto';
      panel.style.setProperty('--available', available + 'px');
    };
    // The popover gets its width once the browser opens it.
    requestAnimationFrame(() => {
      if (signal.aborted) return;
      position();
      panel.scrollTop = 0;
      panel.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
    });
    // On WebKit a pointer click on a checkbox can leave focus outside the popover.
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        panel.hidePopover();
        chip.querySelector('button')?.focus();
      },
      { capture: true, signal },
    );
    window.addEventListener('resize', position, { signal });
    chip.closest('dialog')?.addEventListener('scroll', position, { signal });
  }

  apply(ids: string[], button: HTMLButtonElement, panel: HTMLElement): void {
    panel.hidePopover();
    button.focus();
    const all = ids.length > 1 && this.all();
    if (
      all === this.appliedAll() &&
      ids.length === this.applied().length &&
      ids.every((id) => this.applied().includes(id))
    )
      return;
    this.applied.set(ids);
    this.appliedAll.set(all);
    // The new label may wrap the focused pill onto another line.
    requestAnimationFrame(() => {
      if (button.matches(':focus')) button.scrollIntoView({ block: 'nearest' });
    });
    switch (this.kind()) {
      case 'category':
        this.changed.emit({ category: ids.length ? { ids, match: all ? 'all' : 'any' } : undefined });
        break;
      case 'rule':
        this.changed.emit({
          ruleKinds: ids.length ? this.source().ruleKinds?.filter((id) => ids.includes(id)) : undefined,
        });
        break;
      case 'datatype':
        this.changed.emit({ datatypes: ids.length ? ids : undefined });
    }
  }

  ngOnDestroy(): void {
    this.session?.abort();
  }
}
