import { afterNextRender, computed, inject, Injectable, Injector, Signal, signal } from '@angular/core';
import type { CdkDrag, CdkDragDrop, CdkDragMove, CdkDragStart, CdkDropList } from '@angular/cdk/drag-drop';
import { CedLanguageService } from '../../i18n/ced-language.service';
import {
  ChildNode,
  ContainerDraft,
  fieldView,
  findContainer,
  moveRefusal,
  parentOf,
} from '../../core/model/container-draft';
import { elementDisplayName, fieldDisplayName } from '../../core/model/field-display-name';
import { TemplateService } from '../../core/services/template.service';
import { focusDropped } from '../../shared/focus-dropped';

/** Where a dragged child goes when it is let go: a place among another container's children. */
export interface DropPlace {
  readonly containerId: number;
  /** Its position among the children already there, the dragged one left out. */
  readonly index: number;
  /** Whether it goes into an element whose children are not on show, so there is no gap to mark. */
  readonly into: boolean;
}

/** The element whose rows or cards one container's children are, and what identifies it to a drag. */
const ZONE = '[data-drop-container]';

/**
 * Carries a card, or an Overview row, from one container to another.
 *
 * CDK reorders a list while the pointer stays among its own children. Its connected lists do not suit
 * nested ones: they measure every list once, when the drag starts, and each list here grows and shrinks
 * inside its parent as a card passes. So the list the drag began in keeps CDK's sorting, and anywhere
 * else this finds the innermost container under the pointer as it is now, and marks the gap the child
 * would take. Nothing moves until the child is let go.
 */
@Injectable({ providedIn: 'root' })
export class ChildDrag {
  private readonly service = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);
  private readonly injector = inject(Injector);
  private readonly dragged = signal<number | null>(null);
  /** The last request to return the focus, which an earlier one must not answer first. */
  private focusRequest: object | null = null;
  readonly place = signal<DropPlace | null>(null);

  /**
   * Whether CDK may put the dragged child where one of its neighbours is. An element that could take the
   * child keeps still instead, since it has to be under the pointer for the child to go into it. The gaps
   * before and after such an element are marked as those of another container are.
   */
  readonly sortable = (index: number, item: CdkDrag<number>, list: CdkDropList): boolean => {
    const there = list
      .getSortedItems()
      .find((candidate) => list._dropListRef.getItemIndex(candidate._dragRef) === index);
    return !there || there === item || !this.takesInto(item.data, there.data as number);
  };

  start(event: CdkDragStart<number>): void {
    this.dragged.set(event.source.data);
    this.place.set(null);
    drawSpecimens(event.source);
  }

  move(event: CdkDragMove<number>): void {
    const place = this.placeAt(event.source, event.pointerPosition.x, event.pointerPosition.y);
    const current = this.place();
    if (current?.containerId !== place?.containerId || current?.index !== place?.index || current?.into !== place?.into)
      this.place.set(place);
  }

  /**
   * Finish a drag that a list ended: carry the child to the marked place, or reorder it where it was. CDK
   * calls this for every drag, also one let go outside the lists, and only after it reports the release and
   * the end. The marked place must therefore last until here.
   */
  drop<T>(event: CdkDragDrop<T>, containerId: number): void {
    const id = event.item.data as number;
    const place = this.place();
    this.dragged.set(null);
    this.place.set(null);
    if (!place) {
      if (event.previousIndex !== event.currentIndex) this.service.moveChild(id, containerId, event.currentIndex);
    } else if (place.containerId !== containerId || place.index !== event.previousIndex)
      this.moveTo(id, place.containerId, place.index);
  }

  /** Move a child to a place in any container, show it there and say where it went. Returns whether it moved. */
  moveTo(id: number, containerId: number, index: number): boolean {
    const before = parentOf(this.service.session.document(), id)?.id;
    this.service.moveChild(id, containerId, index);
    const target = findContainer(this.service.session.document(), containerId);
    const position = target?.children.findIndex((child) => child.id === id) ?? -1;
    if (!target || position < 0) return false;
    this.service.showChildren(containerId);
    const moved = target.children[position];
    const params = {
      name: nameOf(moved).trim() || this.i18n.t(`validation.unnamed.${moved.kind}`),
      position: position + 1,
      count: target.children.length,
      container: target.name.trim() || this.i18n.t(`validation.unnamed.${target.kind}`),
    };
    this.service.announce(this.i18n.t(before === containerId ? 'announce.moved' : 'announce.movedInto', params));
    return true;
  }

  /**
   * Give the focus to a row's button once the move that dropped it is drawn. A second quick move asks again
   * before that, and only its row gets the focus.
   */
  returnFocus(find: () => HTMLElement | null): void {
    const request = (this.focusRequest = {});
    afterNextRender(
      () => {
        const button = this.focusRequest === request ? find() : null;
        if (button && focusDropped(button)) button.focus();
      },
      { injector: this.injector },
    );
  }

  /**
   * The gap above each of a container's children, and under `null` the one below the last, as places
   * number them. A child being dragged holds no place, so it has no gap.
   */
  gapsOf(container: () => ContainerDraft): Signal<ReadonlyMap<number | null, number>> {
    return computed(() => {
      const gaps = new Map<number | null, number>();
      let index = 0;
      for (const child of container().children) if (child.id !== this.dragged()) gaps.set(child.id, index++);
      return gaps.set(null, index);
    });
  }
  marksGap(containerId: number, index: number | undefined): boolean {
    const place = this.place();
    return !!place && index !== undefined && !place.into && place.containerId === containerId && place.index === index;
  }
  marksInto(containerId: number): boolean {
    const place = this.place();
    return !!place && place.into && place.containerId === containerId;
  }

  /** The place the pointer is over, or null where CDK's own sorting says where the child goes. */
  private placeAt(source: CdkDrag<number>, x: number, y: number): DropPlace | null {
    const own = (source.dropContainer.element.nativeElement as HTMLElement).closest<HTMLElement>(ZONE);
    const placeholder = source.getPlaceholderElement();
    const under = own && (own.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y);
    if (!own || !under || placeholder.contains(under)) return null;
    const scope = own.dataset['dropScope'];
    const zone = under.closest<HTMLElement>(`${ZONE}[data-drop-scope="${scope}"]`);
    if (!zone) {
      // The space under the last row of the Overview belongs to the document.
      const last = under.closest(`[data-drop-end="${scope}"]`)?.querySelector<HTMLElement>(ZONE);
      return last ? this.placeInGap(source.data, last, y, placeholder) : null;
    }
    const element = under.closest<HTMLElement>('[data-drop-into]');
    if (element && zone.contains(element)) return this.placeOnElement(source.data, zone, element, y, placeholder);
    if (zone !== own) return this.placeInGap(source.data, zone, y, placeholder);
    // CDK places a child among its own neighbours, but only over one of them.
    const last = itemsOf(zone, placeholder).at(-1);
    return last && y > last.getBoundingClientRect().bottom && elementIn(last)
      ? this.placeInGap(source.data, zone, y, placeholder)
      : null;
  }

  private placeInGap(id: number, zone: HTMLElement, y: number, placeholder: HTMLElement): DropPlace | null {
    const containerId = containerOf(zone);
    return this.accepts(id, containerId) ? { containerId, index: gapAt(zone, y, placeholder), into: false } : null;
  }

  /**
   * An element's card or Overview row stands both for the element and for a place among its neighbours.
   * Its upper and lower edges are the gaps before and after it, and the rest of it is the element. An
   * open card shows the element's own gaps, so its frame stands only for the neighbours.
   */
  private placeOnElement(
    id: number,
    zone: HTMLElement,
    element: HTMLElement,
    y: number,
    placeholder: HTMLElement,
  ): DropPlace | null {
    const inside = Number(element.dataset['dropInto']);
    const takes = this.takesInto(id, inside);
    if (!takes && zone.contains(placeholder)) return null;
    const box = element.getBoundingClientRect();
    const share = (y - box.top) / box.height;
    const open = element.dataset['dropOpen'] === 'true';
    const row = zone.dataset['dropScope'] === 'outline';
    if (takes && (!open || row) && share >= 0.25 && (open || share <= 0.75))
      return { containerId: inside, index: open ? 0 : Number.MAX_SAFE_INTEGER, into: !open };
    const around = containerOf(zone);
    const index = itemsOf(zone, placeholder).indexOf(element.closest('[data-drop-item]')!);
    return this.accepts(id, around) && index >= 0
      ? { containerId: around, index: share < 0.5 ? index : index + 1, into: false }
      : null;
  }

  private takesInto(id: number, elementId: number): boolean {
    return findContainer(this.service.session.document(), elementId)?.kind === 'element' && this.accepts(id, elementId);
  }

  /**
   * Whether a container could take the child at all. One that already has a child of the same key can,
   * once a key changes, so the drop is let through and says so.
   */
  private accepts(id: number, containerId: number): boolean {
    const refusal = moveRefusal(this.service.session.document(), id, containerId);
    return !this.service.definitionLocked(containerId) && (refusal === null || refusal.repairable);
  }
}

function containerOf(zone: HTMLElement): number {
  return Number(zone.dataset['dropContainer']);
}

function nameOf(node: ChildNode): string {
  return node.kind === 'field' ? fieldDisplayName(fieldView(node)) : elementDisplayName(node);
}

/** A container's own rows or cards, without the stand-in for the one being dragged. */
function itemsOf(zone: HTMLElement, placeholder: HTMLElement): Element[] {
  return [...zone.querySelectorAll('[data-drop-item]')].filter(
    (item) => item.closest(ZONE) === zone && item !== placeholder,
  );
}

/** Whether a card or row is an element's own. */
function elementIn(item: Element): boolean {
  return [item, ...item.children].some((part) => part.matches('[data-drop-into]'));
}

function gapAt(zone: HTMLElement, y: number, placeholder: HTMLElement): number {
  return itemsOf(zone, placeholder).filter((item) => {
    const box = item.getBoundingClientRect();
    return y > box.top + box.height / 2;
  }).length;
}

/**
 * Draw the answer boxes in the two copies CDK makes of a dragged card.
 *
 * A copied element brings its attributes and not its properties, so CEF's field, which takes everything
 * through properties, came out empty and the card shrank as it was picked up. Each copy gets what the
 * original has on screen.
 */
function drawSpecimens(source: CdkDrag): void {
  const original = source.getRootElement();
  const placeholder = source.getPlaceholderElement();
  const root = placeholder.getRootNode() as Document | ShadowRoot;
  const drawn = [...original.querySelectorAll('cedar-embeddable-field')];
  for (const copy of [placeholder, root.querySelector('.cdk-drag-preview')]) {
    const blanks = [...(copy?.querySelectorAll('cedar-embeddable-field') ?? [])];
    if (blanks.length !== drawn.length) continue;
    blanks.forEach((blank, index) => {
      const shown = drawn[index].shadowRoot;
      if (!shown) return;
      const picture = original.ownerDocument.createElement('div');
      const shadow = picture.attachShadow({ mode: 'open' });
      shadow.adoptedStyleSheets = [...shown.adoptedStyleSheets];
      shadow.append(...[...shown.childNodes].map((node) => node.cloneNode(true)));
      blank.replaceWith(picture);
    });
  }
}
