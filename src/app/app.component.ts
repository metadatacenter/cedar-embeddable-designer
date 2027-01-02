import { ValidationSummaryComponent } from './shared/validation-summary.component';
import { ChildPickerComponent } from './features/child-picker/child-picker.component';
import {
  Component,
  DestroyRef,
  afterNextRender,
  ElementRef,
  HostListener,
  ChangeDetectionStrategy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslatePipe } from './i18n/i18n';
import { TemplateService } from './core/services/template.service';
import { CED_VERSION } from './version';
import { CLICK_SLOP, nextPresetSize } from './shared/preset-sizes';

import { IconComponent } from './shared/components/icon/icon.component';
import { FieldLibrarySidebarComponent } from './features/field-library-sidebar/field-library-sidebar.component';
import { PreferencesModalComponent } from './features/modals/preferences/preferences.component';
import { PresetDefinitionsModalComponent } from './features/modals/preset-definitions/preset-definitions.component';
import { CeePreviewComponent } from './features/cee-preview/cee-preview.component';
import { ContainerEditorComponent } from './features/container-editor/container-editor.component';
import { ContainerOutlineComponent } from './features/container-outline/container-outline.component';
import { LiveRegionComponent } from './shared/components/live-region/live-region.component';

/** The width `.user-menu-dropdown` is drawn at, in CSS px. */
const USER_MENU_WIDTH = 224;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    TranslatePipe,
    ValidationSummaryComponent,
    ChildPickerComponent,
    IconComponent,
    FieldLibrarySidebarComponent,
    PreferencesModalComponent,
    PresetDefinitionsModalComponent,
    CeePreviewComponent,
    ContainerEditorComponent,
    ContainerOutlineComponent,
    LiveRegionComponent,
  ],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./app.component.scss'],
})
export class AppComponent {
  /** Shown in the header, from package.json rather than a literal beside it. */
  readonly version = CED_VERSION;
  readonly service = inject(TemplateService);
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly showFieldsOverview = signal(true);
  private readonly availableWidth = signal(1280);
  /**
   * Below 768px the Overview takes no column beside the canvas. Its toggle opens it over the canvas
   * instead, closed until asked for, as the container query in the stylesheet lays it out.
   */
  readonly narrow = computed(() => this.availableWidth() < 768);
  /** Below 1024px the field library starts collapsed to its rail and overlays rather than crushing the canvas. */
  readonly narrowSidebar = computed(() => this.availableWidth() < 1024);
  /** Phone-sized hosts show one full-width editing or Preview pane at a time. */
  readonly phone = computed(() => this.availableWidth() < 600);
  readonly phonePreview = computed(() => this.phone() && this.service.showPreview());
  readonly overviewOverlayOpen = signal(false);
  /** Whether the Overview is shown: in its column on a wide host, over the canvas on a narrow one. */
  readonly overviewShown = computed(() => (this.narrow() ? this.overviewOverlayOpen() : this.showFieldsOverview()));
  private readonly overviewToggle = viewChild<ElementRef<HTMLButtonElement>>('overviewToggle');
  private readonly previewToggle = viewChild<ElementRef<HTMLButtonElement>>('previewToggle');
  readonly overviewMinWidth = 224;
  private readonly overviewRequestedWidth = signal<number | null>(null);
  readonly overviewMaxWidth = computed(() => {
    const library =
      this.service.preferences().fieldSelectionStyle === 'sidebar' && !this.service.access.readOnly()
        ? this.service.sidebarCollapsed() || this.narrowSidebar()
          ? 48
          : 288
        : 0;
    return Math.max(this.overviewMinWidth, Math.min(480, Math.floor((this.availableWidth() - library) * 0.4)));
  });
  /** The width the Overview takes until the author resizes it, and again after a reset. */
  private readonly preferredOverviewWidth = computed(() => (this.service.showPreview() ? 224 : 256));
  readonly overviewWidth = computed(() =>
    Math.min(
      this.overviewMaxWidth(),
      Math.max(this.overviewMinWidth, this.overviewRequestedWidth() ?? this.preferredOverviewWidth()),
    ),
  );
  private overviewDrag: { x: number; width: number } | null = null;
  /** The last press on the divider: the width it began at, and whether it moved far enough to be a drag. */
  private overviewPress: { width: number; moved: boolean } | null = null;

  startOverviewResize(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    this.overviewDrag = { x: event.clientX, width: this.overviewWidth() };
    this.overviewPress = { width: this.overviewWidth(), moved: false };
  }

  resizeOverview(event: PointerEvent): void {
    if (!this.overviewDrag) return;
    if (this.overviewPress && Math.abs(event.clientX - this.overviewDrag.x) > CLICK_SLOP)
      this.overviewPress.moved = true;
    this.setOverviewWidth(this.overviewDrag.width + event.clientX - this.overviewDrag.x);
  }

  endOverviewResize(): void {
    this.overviewDrag = null;
  }

  /** A cancelled press is no click. */
  cancelOverviewResize(): void {
    if (this.overviewPress) this.overviewPress.moved = true;
    this.endOverviewResize();
  }

  /**
   * A click that is no drag steps the divider through the Overview's smallest, default and largest
   * widths, the ones Home, End and a reset give. The step starts from the width the press began at,
   * so a slight movement during the click does not change where it goes.
   */
  stepOverviewWidth(event: MouseEvent): void {
    const press = this.overviewPress;
    this.overviewPress = null;
    if (event.button !== 0 || press?.moved) return;
    const preferred = this.preferredOverviewWidth();
    const next = nextPresetSize(press?.width ?? this.overviewWidth(), [
      this.overviewMinWidth,
      preferred,
      this.overviewMaxWidth(),
    ]);
    if (next === preferred) this.resetOverviewWidth();
    else this.setOverviewWidth(next);
  }

  resizeOverviewWithKeyboard(event: KeyboardEvent): void {
    const step = event.shiftKey ? 32 : 16;
    const widths: Record<string, number> = {
      ArrowLeft: this.overviewWidth() - step,
      ArrowRight: this.overviewWidth() + step,
      Home: this.overviewMinWidth,
      End: this.overviewMaxWidth(),
    };
    if (!(event.key in widths)) return;
    event.preventDefault();
    this.setOverviewWidth(widths[event.key]);
  }

  private resetOverviewWidth(): void {
    this.overviewRequestedWidth.set(null);
  }

  private setOverviewWidth(width: number): void {
    this.overviewRequestedWidth.set(Math.max(this.overviewMinWidth, Math.min(this.overviewMaxWidth(), width)));
  }

  toggleOverview(): void {
    if (this.phonePreview()) this.service.showPreview.set(false);
    if (this.narrow()) {
      this.overviewOverlayOpen.update((open) => !open);
      this.overviewToggle()?.nativeElement.focus();
    } else this.showFieldsOverview.update((shown) => !shown);
  }

  togglePreview(): void {
    this.service.showPreview.update((shown) => !shown);
    if (this.phone()) {
      this.overviewOverlayOpen.set(false);
      this.previewToggle()?.nativeElement.focus();
    }
  }

  /** The existing Preview control also returns to authoring on a phone. */
  closePhonePreview(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || !this.phonePreview()) return;
    if (
      !event.composedPath().some((node) => node instanceof Element && node.matches('.preview-panel, .preview-toggle'))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    this.service.showPreview.set(false);
    this.previewToggle()?.nativeElement.focus();
  }

  /** Escape in the Overview over the canvas, or on its toggle, closes it and gives focus to the toggle. */
  closeOverviewOverlay(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || !this.narrow() || !this.overviewOverlayOpen()) return;
    const inside = event
      .composedPath()
      .some((node) => node instanceof Element && node.matches('.overview-panel--overlay, .overview-toggle'));
    if (!inside) return;
    event.preventDefault();
    event.stopPropagation();
    this.overviewOverlayOpen.set(false);
    this.overviewToggle()?.nativeElement.focus();
  }

  private scrollAnchor: number | null = null;

  private readonly userMenuTrigger = viewChild<ElementRef<HTMLElement>>('userMenuTrigger');

  /** Whether the user menu starts under its button rather than ending under it, for want of room to the left. */
  readonly userMenuFromStart = signal(false);

  toggleUserMenu(): void {
    const trigger = this.userMenuTrigger()?.nativeElement;
    const header = trigger?.closest('.app-header');
    if (trigger && header)
      this.userMenuFromStart.set(
        trigger.getBoundingClientRect().right - header.getBoundingClientRect().left < USER_MENU_WIDTH,
      );
    this.service.showUserMenu.set(!this.service.showUserMenu());
  }

  /** A settings dialog the user menu opened gives focus back to the menu's button when it closes. */
  focusUserMenu(): void {
    this.userMenuTrigger()?.nativeElement.focus();
  }

  /** Escape inside the user menu closes it and gives focus back to the button that opened it. */
  onUserMenuKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || !this.service.showUserMenu()) return;
    const inMenu = event
      .composedPath()
      .some((node) => node instanceof Element && node.classList.contains('user-menu-container'));
    if (!inMenu) return;
    event.preventDefault();
    event.stopPropagation();
    this.service.showUserMenu.set(false);
    this.userMenuTrigger()?.nativeElement.focus();
  }

  /**
   * Whether `ancestor` contains `target`, crossing shadow roots so a light-DOM host wrapper
   * (such as `<main tabindex="-1">`) is still recognized as an ancestor of a shadow-DOM menu.
   */
  private containsThroughShadow(ancestor: Node, target: Node): boolean {
    let current: Node | null = target;
    while (current) {
      if (ancestor.contains(current)) return true;
      const root = current.getRootNode();
      current = root instanceof ShadowRoot ? root.host : null;
    }
    return false;
  }

  /**
   * Tabbing out of the user menu closes it. Only a move to another control counts: a pointer press
   * outside is `handleClickOutside`'s, and Safari (or a click on non-focusable menu padding) blurs
   * the trigger to no element or to a focusable ancestor such as a host `<main tabindex="-1">`,
   * which must not close the menu before the item's click arrives.
   */
  onUserMenuFocusout(event: FocusEvent): void {
    const next = event.relatedTarget;
    const container = event.currentTarget as HTMLElement;
    if (next instanceof Node && !container.contains(next) && !this.containsThroughShadow(next, container))
      this.service.showUserMenu.set(false);
  }

  constructor() {
    const destroyRef = inject(DestroyRef);
    // A host that becomes narrow starts with the Overview closed over the canvas.
    effect(() => {
      this.narrow();
      untracked(() => this.overviewOverlayOpen.set(false));
    });
    // Below 1024px collapse the library sidebar to its rail so narrow canvases and split previews stay usable.
    effect(() => {
      if (this.narrowSidebar()) {
        untracked(() => this.service.sidebarCollapsed.set(true));
      }
    });
    effect(() => {
      if (!this.phonePreview()) return;
      // Resizing an embed can hide a focused authoring control. Keep focus on a visible way back.
      const focused = (this.host.nativeElement.getRootNode() as Document | ShadowRoot).activeElement;
      if (
        focused &&
        [...this.host.nativeElement.querySelectorAll('.designer-scroll, app-field-library-sidebar')].some((region) =>
          region.contains(focused),
        )
      )
        this.previewToggle()?.nativeElement.focus();
    });
    afterNextRender(() => {
      // A host not yet laid out, or hidden, measures zero. That width is unknown rather than narrow:
      // treating it as narrow builds the phone layout and rebuilds the wide one moments later.
      const observer = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width > 0) this.availableWidth.set(entry.contentRect.width);
      });
      observer.observe(this.host.nativeElement);
      const workspace = this.host.nativeElement.querySelector('.designer-workspace');
      const scroller = this.host.nativeElement.querySelector('.designer-scroll');
      let width = workspace?.getBoundingClientRect().width;
      const layoutObserver = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width === width) return;
        width = entry.contentRect.width;
        if (this.scrollAnchor !== null) this.scrollToCard(this.scrollAnchor, 'instant');
      });
      if (workspace) layoutObserver.observe(workspace);
      // Stop preserving the insertion position once the author scrolls elsewhere.
      const releaseAnchor = () => {
        this.scrollAnchor = null;
      };
      scroller?.addEventListener('wheel', releaseAnchor, { passive: true });
      scroller?.addEventListener('touchstart', releaseAnchor, { passive: true });
      const releaseScrollbarAnchor = (event: Event) => {
        if (event.target === scroller) releaseAnchor();
      };
      scroller?.addEventListener('pointerdown', releaseScrollbarAnchor);
      destroyRef.onDestroy(() => {
        observer.disconnect();
        layoutObserver.disconnect();
        scroller?.removeEventListener('wheel', releaseAnchor);
        scroller?.removeEventListener('touchstart', releaseAnchor);
        scroller?.removeEventListener('pointerdown', releaseScrollbarAnchor);
      });
    });
    // A newly added field asks to be scrolled to; the component owns the DOM, so
    // it is the component that finds the card. `afterNextRender` is not enough on
    // its own here — the request outlives the render that satisfies it — so the
    // request is cleared once served.
    let scrollFrame: number | undefined;
    let revealFrame: number | undefined;
    destroyRef.onDestroy(() => {
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
      if (revealFrame !== undefined) cancelAnimationFrame(revealFrame);
    });
    effect(() => {
      const fieldId = this.service.scrollRequest();
      if (fieldId === null) {
        return;
      }
      this.service.scrollRequest.set(null);
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = undefined;
        this.scrollToCard(fieldId);
      });
    });
    effect(() => {
      const fieldId = this.service.revealRequest();
      if (fieldId === null) {
        return;
      }
      this.service.revealRequest.set(null);
      if (this.narrow() && this.overviewOverlayOpen()) {
        untracked(() => this.overviewOverlayOpen.set(false));
      }
      if (revealFrame !== undefined) cancelAnimationFrame(revealFrame);
      revealFrame = requestAnimationFrame(() => {
        revealFrame = undefined;
        this.scrollToCard(fieldId, 'smooth', true);
      });
    });
  }

  /**
   * The card for a field, looked up in this component's own root.
   *
   * `getRootNode()` rather than `document`, because the designer renders inside the
   * element's shadow root when it is embedded, and a document-wide lookup finds
   * nothing there.
   */
  private scrollToCard(fieldId: number, behavior: ScrollBehavior = 'smooth', onlyIfHidden = false): void {
    const root = this.host.nativeElement.getRootNode() as Document | ShadowRoot;
    const card = root.querySelector(`#field-card-${fieldId}`);
    const elementHeader: Element | null =
      card?.querySelector(':scope > .field-drag-container > app-container-editor > .template-header-card') ??
      (!card && fieldId === this.service.session.document().id
        ? (this.host.nativeElement as HTMLElement).querySelector('.template-header-card')
        : null);
    // A card already in view stays where it is, and no earlier anchor moves the canvas later.
    if (onlyIfHidden && (card || elementHeader) && this.whollyInView((elementHeader ?? card)!)) {
      this.scrollAnchor = null;
      return;
    }
    if (elementHeader) {
      this.scrollAnchor = fieldId;
      const scroller = elementHeader.closest<HTMLElement>('.designer-scroll');
      if (scroller) {
        const gap = parseFloat(getComputedStyle(scroller).getPropertyValue('--cedar-space-6')) || 24;
        scroller.scrollTo({
          top:
            scroller.scrollTop + elementHeader.getBoundingClientRect().top - scroller.getBoundingClientRect().top - gap,
          behavior,
        });
      }
    } else {
      this.scrollAnchor = null;
      card?.scrollIntoView({ behavior: 'smooth', block: onlyIfHidden ? 'nearest' : 'center' });
    }
  }

  /** Whether `target` lies wholly inside the visible area of the canvas that scrolls it. */
  private whollyInView(target: Element): boolean {
    const scroller = target.closest('.designer-scroll');
    if (!scroller) return false;
    const box = target.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    return box.top >= view.top && box.bottom <= view.bottom;
  }

  getDesignerClasses(): Record<string, boolean> {
    const preview = this.service.showPreview();
    const beside = this.service.preferences().fieldSelectionStyle === 'sidebar' && !this.service.access.readOnly();
    const collapsed = this.service.sidebarCollapsed();
    return {
      'designer-scroll--split': preview,
      'designer-scroll--beside-library': beside && !collapsed,
      'designer-scroll--beside-rail': beside && collapsed,
    };
  }

  getGridTemplateColumns(): string {
    const overview = this.showFieldsOverview();
    if (overview) {
      return `${this.overviewWidth()}px minmax(0, 1fr)`;
    }
    return 'minmax(0, 1fr)';
  }

  /** One listener per event on a host: Angular binds only one of two that name the same event. */
  @HostListener('keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    this.onUserMenuKeydown(event);
    this.closePhonePreview(event);
    this.closeOverviewOverlay(event);
    this.navigateCards(event);
  }

  /** Arrow navigation belongs to cards, never to controls editing their contents. */
  navigateCards(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const origin = event.composedPath()[0];
    if (!(origin instanceof HTMLElement) || !origin.matches('.field-drag-container')) return;
    const host = this.host.nativeElement as HTMLElement;
    const cards = Array.from(host.querySelectorAll<HTMLElement>('.field-drag-container')).filter(
      (card) => card.getClientRects().length > 0 && !card.closest('dialog'),
    );
    const index = cards.indexOf(origin);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = cards[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return; // Stop at the boundary rather than wrapping to the other end.
    next.focus({ preventScroll: true });
    const header = next.querySelector('.field-header, .template-header-card') ?? next;
    header.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  @HostListener('document:mousedown', ['$event'])
  handleClickOutside(event: MouseEvent) {
    /*
     * `composedPath()` rather than `event.target`. A mousedown inside the shadow
     * root is retargeted at the host element by the time it reaches the document,
     * so every `closest()` below would miss and each of these menus would close on
     * its own opening click. The composed path is the route the event actually
     * took, shadow tree included.
     */
    const path = event.composedPath();
    const within = (selector: string) =>
      path.some((node) => node instanceof Element && this.host.nativeElement.contains(node) && node.matches(selector));

    if (this.service.showUserMenu() && !within('.user-menu-container')) {
      this.service.showUserMenu.set(false);
    }
    if (
      this.narrow() &&
      this.overviewOverlayOpen() &&
      !within('.overview-panel--overlay') &&
      !within('.overview-toggle')
    ) {
      this.overviewOverlayOpen.set(false);
    }
  }
}
