import { WrappingNameDirective } from '../../shared/wrapping-name.directive';
import { ArtifactNameDirective } from '../../shared/artifact-name.directive';
import { InsertionActionsComponent } from '../insertion-actions/insertion-actions.component';
import { HeaderToggleDirective } from '../../shared/header-toggle.directive';
import { ContainerSettingsComponent } from '../container-settings/container-settings.component';
import { ChildDrag } from '../child-drag/child-drag.service';
import { publicationStatusLabel } from '../../shared/publication-status';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  computed,
  viewChild,
  signal,
  effect,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Message } from '../../i18n/messages';
import { TranslatePipe } from '../../i18n/i18n';
import { CountKeyPipe } from '../../i18n/count-key.pipe';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { TemplateService } from '../../core/services/template.service';
import { fieldView, findContainer } from '../../core/model/container-draft';
import { elementDisplayDescription, elementDisplayName, fieldDisplayName } from '../../core/model/field-display-name';
import { publishedContainer } from '../../core/model/child-locks';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { FieldCardComponent } from '../field-card/field-card.component';
import { FieldTypePickerComponent } from '../field-type-picker/field-type-picker.component';
import { ElementCardComponent } from '../element-card/element-card.component';

/** The collapse button's name for a container that has no name yet, by action and kind. */
const UNNAMED_TOGGLE = {
  collapse: {
    template: 'containerEditor.collapseUnnamed.template',
    element: 'containerEditor.collapseUnnamed.element',
  },
  expand: { template: 'containerEditor.expandUnnamed.template', element: 'containerEditor.expandUnnamed.element' },
} as const;

/** The same editing surface serves the root document and every nested element. */
@Component({
  selector: 'app-container-editor',
  imports: [
    WrappingNameDirective,
    ArtifactNameDirective,
    InsertionActionsComponent,
    FormsModule,
    HeaderToggleDirective,
    DragDropModule,
    IconComponent,
    FieldCardComponent,
    FieldTypePickerComponent,
    ElementCardComponent,
    ContainerSettingsComponent,
    CountKeyPipe,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './container-editor.component.html',
  styleUrls: ['../../shared/_field-error.scss', './container-editor.component.scss'],
})
export class ContainerEditorComponent {
  /**
   * A click in a nested element belongs to the editor of that element, so the cards around it leave
   * it alone. The click still travels on: a list or menu open elsewhere on the page closes when it
   * sees a click outside itself, and one stopped here left it open over the next dialog.
   */
  selectCardFromKeyboard(event: Event, id: number): void {
    if (event.target !== event.currentTarget) return;
    this.activate();
    this.service.selectedField.set(id);
  }

  selectCard(event: MouseEvent, id: number): void {
    const path = event.composedPath();
    const inCard = path.slice(0, path.indexOf(event.currentTarget as EventTarget));
    if (inCard.some((node) => node instanceof Element && node.matches('app-container-editor'))) return;
    this.activate();
    this.service.selectedField.set(id);
    // Clicking card chrome enables arrows without stealing focus from editing controls.
    // Embedded CEF controls live in a shadow root: event.target is retargeted to
    // their host. Inspect the original path so clicking an input keeps its focus.
    const interactive = path.some(
      (node) =>
        node instanceof Element &&
        node.matches(
          'input, textarea, select, button, a, label, [contenteditable], [role="tab"], [role="combobox"], [role="option"], [role="checkbox"], [role="radio"]',
        ),
    );
    if (!interactive) {
      (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    }
  }
  private readonly templateSettings = viewChild(ContainerSettingsComponent);
  private readonly elementSettings = viewChild(ElementCardComponent);
  toggleSettings(): void {
    const settings = this.placementNode() ? this.elementSettings() : this.templateSettings();
    settings?.toggleExpanded();
  }

  readonly publicationStatusLabel = publicationStatusLabel;
  readonly service = inject(TemplateService);
  readonly drag = inject(ChildDrag);
  /**
   * Whether the buttons under the last card stay in view. The document's own do, since they are how a
   * form goes on being built. An element's do while the author works in it, and otherwise wait for the
   * pointer or the keyboard, so a template of several elements is not a row of buttons under each.
   */
  readonly addShown = computed(
    () =>
      !this.placementNode() ||
      this.service.session.active().id === this.container().id ||
      !this.container().children.length,
  );
  readonly containerId = input<number>();
  readonly placementNode = input<import('../../core/model/container-draft').ElementNode>();
  readonly container = computed(
    () =>
      findContainer(this.service.session.document(), this.containerId() ?? this.service.session.document().id) ??
      this.service.session.document(),
  );
  readonly gaps = this.drag.gapsOf(this.container);
  readonly collapsed = computed(
    () => this.container().children.length > 0 && this.service.collapsedElements().has(this.container().id),
  );
  /**
   * The child whose insertion actions, in the gap above it, stay hidden although the pointer that
   * showed them is still there. Escape hides them, and so does using an action with the pointer.
   * The dismissal ends when the pointer leaves the gap or focus moves to one of the actions.
   */
  readonly dismissedInsertion = signal<number | null>(null);
  insertionPointerLeft(id: number): void {
    // Touch dismissal belongs to the selected card until selection or focus changes.
    // Layout changes can synthesize mouseleave, including on another insertion row.
    if (this.dismissedInsertion() !== id || (this.cannotHover && this.service.selectedField() === id)) return;
    this.dismissedInsertion.set(null);
  }
  /**
   * Whether this is a device that cannot hover, where the actions show above the selected card
   * instead. The component's stylesheet reveals them under the same query.
   */
  private get cannotHover(): boolean {
    const view = this.host.nativeElement.ownerDocument.defaultView;
    return (
      typeof view?.matchMedia === 'function' &&
      view.matchMedia('(hover: none), (pointer: coarse), (pointer: none)').matches
    );
  }
  readonly fieldView = fieldView;
  readonly fieldDisplayName = fieldDisplayName;
  readonly elementDisplayName = elementDisplayName;

  /**
   * Escape hides the insertion actions shown above a child, as WCAG 1.4.13 requires of content that
   * covers its neighbours on hover or focus. While the pointer shows them, focus can be anywhere in
   * the host page, so the key is taken from the window. It reaches the window after every control
   * that uses Escape for its own purpose, such as closing the palette. An Escape one of those
   * controls has used is left alone, and one that hides the actions is marked as used.
   *
   * A hidden action must not keep focus, which nobody could then see, so focus inside the actions
   * moves to the card below them, the one they insert before.
   */
  private dismissInsertion(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // Native dialog cancellation is the key's default action, after it bubbles. A hovered
    // insertion zone behind the modal must not consume Escape before the browser can close it.
    if (event.composedPath().some((node) => node instanceof HTMLDialogElement && node.matches(':modal'))) return;
    const root = this.host.nativeElement.getRootNode();
    const designer = root instanceof ShadowRoot ? root.host : this.host.nativeElement;
    const insideDesigner = event.composedPath().includes(designer);
    const shown = this.container().children.find(
      (child) =>
        this.dismissedInsertion() !== child.id &&
        (this.insertZone(child.id)?.matches(':hover, :focus-within') ||
          (insideDesigner && this.cannotHover && this.service.selectedField() === child.id)),
    );
    if (!shown) return;
    event.preventDefault();
    const focused = this.insertZone(shown.id)?.matches(':focus-within');
    this.dismissedInsertion.set(shown.id);
    if (focused) {
      this.host.nativeElement
        .querySelector<HTMLElement>(`[id="field-card-${shown.id}"] > .field-drag-container`)
        ?.focus();
    }
  }

  /**
   * Using an action with the pointer hides the actions, so they no longer cover the cards beside
   * them. An action used from the keyboard keeps focus, so the actions stay shown, and closing the
   * palette it opens returns focus to a control that can be seen.
   */
  insertionUsed(id: number): void {
    if (this.insertZone(id)?.querySelector(':focus-visible')) return;
    this.dismissedInsertion.set(id);
  }

  private insertZone(id: number): HTMLElement | null {
    const selector = `[id="field-card-${id}"] > .insert-zone`;
    return this.host.nativeElement.querySelector<HTMLElement>(selector);
  }
  update(
    changes: Partial<
      Pick<import('../../core/model/container-draft').ContainerDraft, 'name' | 'description' | 'version'>
    >,
  ): void {
    this.service.updateContainerDefinition(this.container().id, changes);
  }
  /** A nested element's header shows the name and description its parent shows it by. */
  readonly shownName = computed(() => {
    const node = this.placementNode();
    return node ? this.service.elementShownName(node) : this.container().name;
  });
  readonly shownDescription = computed(() => {
    const node = this.placementNode();
    return node ? elementDisplayDescription(node) : this.container().description;
  });
  /** Whether this element's own content is locked: it is published, or inside a published element. */
  readonly definitionLocked = computed(() => this.service.definitionLocked(this.container().id));
  /** Whether its placement in its parent is locked: it is inside a published element. */
  readonly placementLocked = computed(() => !this.service.access.canEditHeader(this.container().id));
  /**
   * Whether this element is itself published and its parent can still configure it, which its header
   * says once for everything inside it. A read-only document configures nothing.
   */
  readonly published = computed(
    () => publishedContainer(this.container()) && this.service.validation.canPlace(this.container().id),
  );
  rename(value: string): void {
    const node = this.placementNode();
    if (node) this.service.updateElementDisplayName(node, value);
    else this.update({ name: value });
  }
  describe(value: string): void {
    const node = this.placementNode();
    if (node) this.service.updateElementDisplayDescription(node, value);
    else this.update({ description: value });
  }
  activate(): void {
    this.service.session.activeId.set(this.container().id);
    const node = this.placementNode();
    if (node) this.service.selectedField.set(node.id);
  }
  pickerAt(index: number): boolean {
    return this.service.session.active().id === this.container().id && this.service.showPicker() === index;
  }

  /** The collapse button's name, which falls back to the kind of container while it has no name. */
  readonly toggleLabel = computed<Message>(() => {
    const collapsed = this.collapsed();
    const name = this.shownName();
    if (!name.trim()) return { key: UNNAMED_TOGGLE[collapsed ? 'expand' : 'collapse'][this.container().kind] };
    return { key: collapsed ? 'common.expandNamed' : 'common.collapseNamed', params: { name } };
  });

  readonly confirmingDelete = signal(false);
  private readonly deleteDialogRef = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly cdr = inject(ChangeDetectorRef);

  requestDeleteElement(): void {
    if (!this.container().children.length) {
      this.deleteElement();
      return;
    }
    const existing = this.deleteDialogRef()?.nativeElement;
    if (existing) {
      if (!existing.open) existing.showModal();
      return;
    }
    this.confirmingDelete.set(true);
    this.cdr.detectChanges();
    const el = this.deleteDialogRef()?.nativeElement;
    if (el && !el.open) el.showModal();
  }

  onDeleteDialogClose(event: Event): void {
    const dialog = event.target as HTMLDialogElement | null;
    if (dialog && !dialog.open) this.confirmingDelete.set(false);
  }

  /** Deletes this element, then gives focus to the next card, else the previous one, else Add field. */
  deleteElement(): void {
    const id = this.container().id;
    const next = this.service.focusAfterRemoving(id);
    if (this.service.deleteChild(id) && next) this.service.focusRequest.set(next);
  }

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly bottomZone = viewChild<ElementRef<HTMLElement>>('bottomZone');

  constructor() {
    // This listens on the window directly. A host listener would mark this editor for checking on
    // every key pressed anywhere.
    const view = this.host.nativeElement.ownerDocument.defaultView;
    const dismiss = (event: KeyboardEvent) => this.dismissInsertion(event);
    view?.addEventListener('keydown', dismiss);
    inject(DestroyRef).onDestroy(() => view?.removeEventListener('keydown', dismiss));
    // Where the selected card shows the actions, a dismissal ends when another card is selected, as one
    // ends elsewhere when the pointer leaves the gap.
    effect(() => {
      this.service.selectedField();
      untracked(() => this.dismissedInsertion.set(null));
    });

    // A focus request for one of this container's own cards, or for its own Add field, is this editor's to perform.
    afterRenderEffect(() => {
      const request = this.service.focusRequest();
      if (!request) return;
      const container = this.container();
      const target =
        request.kind === 'card' && container.children.some((child) => child.id === request.id)
          ? this.host.nativeElement.querySelector<HTMLElement>(
              `[id="field-card-${request.id}"] > .field-drag-container`,
            )
          : request.kind === 'add-field' && request.containerId === container.id
            ? (this.bottomZone()?.nativeElement.querySelector<HTMLElement>('button') ?? null)
            : null;
      if (!target) return;
      target.focus();
      this.service.focusRequest.set(null);
    });
  }
}
