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
  input,
  signal,
  untracked,
} from '@angular/core';
import type { CedCategory, CedCategorySource, CedCategoryState } from '../../ced-public-api';
import { ChildVersionService } from '../../core/services/child-versions.service';
import { TemplateService } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { TranslatePipe } from '../../i18n/i18n';
import { IconComponent } from '../../shared/components/icon/icon.component';

/** The most categories the search lists at once. Typing more narrows them. */
const MOST_MATCHES = 10;

/** Each panel's element identifiers, since a page may hold several designers. */
let panels = 0;

/**
 * The Categories tab of the document: the categories the stored artifact has, which the author adds
 * and removes. The host makes each change as it is asked for, so none of them edits the document.
 */
@Component({
  selector: 'app-category-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TranslatePipe],
  templateUrl: './category-panel.component.html',
  styleUrl: './category-panel.component.scss',
})
export class CategoryPanelComponent {
  /** Whether the tab shows. Opening it reads the categories again. */
  readonly active = input(false);

  readonly service = inject(TemplateService);
  private readonly versions = inject(ChildVersionService);
  private readonly i18n = inject(CedLanguageService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly inputId = `category-search-${++panels}`;
  readonly listId = `${this.inputId}-options`;

  readonly state = signal<CedCategoryState | null>(null);
  /** Whether the document is not a stored artifact yet, so there is nothing to give a category. */
  readonly unsaved = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly query = signal('');
  readonly open = signal(false);
  readonly highlighted = signal(0);

  /** Nothing is changed while an answer is awaited, or after a failure left what is shown in doubt. */
  readonly blocked = computed(() => this.busy() || this.error() !== null);
  readonly matches = computed<readonly CedCategory[]>(() => {
    const words = this.query().trim().toLocaleLowerCase();
    if (!words) return [];
    return (this.state()?.available ?? [])
      .filter((category) => category.label.toLocaleLowerCase().includes(words))
      .slice(0, MOST_MATCHES);
  });
  readonly expanded = computed(() => this.open() && this.matches().length > 0);
  readonly noMatches = computed(() => this.open() && this.query().trim() !== '' && !this.matches().length);
  readonly noneUsable = computed(() => {
    const state = this.state();
    return !!state?.editable && !state.available.length && !state.attached.length;
  });

  private reading: AbortController | null = null;
  /** Counts the artifacts and sources shown, so that an answer about an earlier one is ignored. */
  private generation = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.reading?.abort();
    });
    effect(() => {
      this.service.categorySource();
      this.versions.documentIdentifier();
      this.service.loadRevision();
      untracked(() => this.reset());
    });
    effect(() => {
      this.service.categorySource();
      this.versions.documentIdentifier();
      this.service.loadRevision();
      if (this.active()) untracked(() => void this.load());
    });
  }

  private reset(): void {
    this.generation++;
    this.reading?.abort();
    this.reading = null;
    this.state.set(null);
    this.unsaved.set(false);
    this.busy.set(false);
    this.error.set(null);
    this.clearSearch();
  }

  async load(): Promise<void> {
    const source = this.service.categorySource();
    // A change in progress answers with the categories as they then are.
    if (!source || (this.busy() && !this.reading)) return;
    const id = this.versions.documentIdentifier();
    if (!id) {
      this.unsaved.set(true);
      return;
    }
    this.reading?.abort();
    const controller = new AbortController();
    this.reading = controller;
    await this.settle(() => source.load(id, { signal: controller.signal }), controller);
  }

  add(category: CedCategory): Promise<void> {
    this.clearSearch();
    return this.change((source, id) => source.add(id, category.id), 'add', category);
  }
  remove(category: CedCategory): Promise<void> {
    return this.change((source, id) => source.remove(id, category.id), 'remove', category);
  }

  private async change(
    ask: (source: CedCategorySource, id: string) => Promise<CedCategoryState>,
    kind: 'add' | 'remove',
    category: CedCategory,
  ): Promise<void> {
    const source = this.service.categorySource();
    const id = this.versions.documentIdentifier();
    if (!source || !id || this.blocked()) return;
    const before = this.state()?.attached ?? [];
    if (await this.settle(() => ask(source, id))) {
      const afterIds = new Set((this.state()?.attached ?? []).map((item) => item.id));
      const replaced = kind === 'add' ? before.filter((item) => !afterIds.has(item.id)) : [];
      const message =
        replaced.length > 0
          ? this.i18n.t('categories.replaced', {
              previous: replaced.map((item) => item.label).join(', '),
              name: category.label,
            })
          : this.i18n.t(kind === 'add' ? 'categories.added' : 'categories.removed', { name: category.label });
      this.service.announce(message);
    }
    this.keepFocus();
  }

  /** Show what the host answers, and return whether it answered about what is still shown. */
  private async settle(ask: () => Promise<CedCategoryState | null>, reading?: AbortController): Promise<boolean> {
    const generation = this.generation;
    const current = () => generation === this.generation && !reading?.signal.aborted;
    this.busy.set(true);
    this.error.set(null);
    try {
      const state = await ask();
      if (!current()) return false;
      this.state.set(state);
      this.unsaved.set(state === null);
      return true;
    } catch (error) {
      if (current()) this.error.set(this.i18n.describe(error));
      return false;
    } finally {
      if (current()) {
        this.busy.set(false);
        this.reading = null;
      }
    }
  }

  /**
   * A change disables the controls while it runs and removes the button of a category it removes, so
   * focus is given back once its outcome is drawn. It goes to the search rather than to another
   * category's button, where a second press of the key would remove that category too.
   */
  private keepFocus(): void {
    afterNextRender(
      () => {
        const root = this.host.nativeElement;
        const focused = (root.getRootNode() as Document | ShadowRoot).activeElement;
        if (focused && focused !== document.body && !focused.matches(':disabled')) return;
        const usable = (selector: string) => root.querySelector<HTMLElement>(`${selector}:not(:disabled)`);
        (usable('input') ?? usable('button'))?.focus();
      },
      { injector: this.injector },
    );
  }

  private clearSearch(): void {
    this.query.set('');
    this.open.set(false);
    this.highlighted.set(0);
  }
  search(text: string): void {
    this.query.set(text);
    this.open.set(true);
    this.highlighted.set(0);
  }
  onSearchKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.open.set(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.open.set(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.highlighted.update((at) => Math.max(0, Math.min(this.matches().length - 1, at + step)));
    } else if (event.key === 'Enter' && this.open()) {
      event.preventDefault();
      const match = this.matches()[this.highlighted()];
      if (match) void this.add(match);
    }
  }
}
