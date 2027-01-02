import { elementDisplayName, fieldDisplayName } from '../../core/model/field-display-name';
import { ChangeDetectionStrategy, Component, ElementRef, input, inject } from '@angular/core';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { ContainerDraft, ChildNode, fieldView, parentOf } from '../../core/model/container-draft';
import { ChildDrag } from '../child-drag/child-drag.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { TemplateService } from '../../core/services/template.service';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { TranslatePipe } from '../../i18n/i18n';
import { CountKeyPipe } from '../../i18n/count-key.pipe';

@Component({
  selector: 'app-container-outline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DragDropModule, IconComponent, CountKeyPipe, TranslatePipe],
  template: `<ul
    cdkDropList
    [cdkDropListData]="container().children"
    [cdkDropListSortPredicate]="drag.sortable"
    (cdkDropListDropped)="drag.drop($event, container().id)"
    [attr.data-drop-container]="container().id"
    data-drop-scope="outline"
    [class.drop-last]="drag.marksGap(container().id, gaps().get(null))"
  >
    @for (node of container().children; track node.id; let first = $first, last = $last) {
      <li
        cdkDrag
        [cdkDragData]="node.id"
        [cdkDragDisabled]="locked(node)"
        (cdkDragStarted)="drag.start($event)"
        (cdkDragMoved)="drag.move($event)"
        data-drop-item
        [class.drop-before]="drag.marksGap(container().id, gaps().get(node.id))"
      >
        @let name =
          displayName(node) ||
          ((node.kind === 'field' ? 'validation.unnamed.field' : 'validation.unnamed.element') | translate);
        <div
          class="outline-row"
          [attr.data-drop-into]="node.kind === 'element' ? node.id : null"
          [attr.data-drop-open]="
            node.kind === 'element' && node.definition.children.length > 0 && !service.collapsedElements().has(node.id)
          "
          [class.drop-into]="node.kind === 'element' && drag.marksInto(node.id)"
          [class.active]="service.selectedField() === node.id"
          [class.invalid]="service.visibleIssuesFor(node.id).length > 0"
        >
          <button type="button" class="select-node" (click)="select(node)">
            <app-icon [key]="node.kind === 'field' ? node.definition.type : 'folder'" size="small" />
            <!-- The name, its error count and its required mark flow as one text, so a count that
                 does not fit beside the name moves under it rather than breaking the name's words. -->
            <span class="node-label"
              ><span class="node-name">
                @if (node.kind === 'field' && node.placement.status === 'required') {
                  {{ namePrefix(name)
                  }}<span class="required-name-tail"
                    >{{ nameTail(name) }}&nbsp;<span
                      class="required-mark"
                      [attr.aria-label]="'common.required' | translate"
                      >*</span
                    ></span
                  >
                } @else {
                  {{ name }}
                }
              </span>
              @if (service.visibleIssuesFor(node.id).length; as count) {
                <span
                  class="validation-badge"
                  [attr.aria-label]="'outline.errors' | countKey: count | translate: { count: count }"
                  [title]="'outline.errors' | countKey: count | translate: { count: count }"
                  ><app-icon key="warning" size="small" /> {{ count }}</span
                >
              }
            </span>
          </button>
          @if (node.kind === 'element' && node.definition.children.length > 0) {
            <button
              type="button"
              class="outline-toggle"
              [attr.aria-expanded]="!service.collapsedElements().has(node.id)"
              [attr.aria-label]="
                (service.collapsedElements().has(node.id) ? 'common.expandNamed' : 'common.collapseNamed')
                  | translate: { name }
              "
              [title]="(service.collapsedElements().has(node.id) ? 'outline.expand' : 'outline.collapse') | translate"
              (click)="service.toggleElement(node.id)"
            >
              <app-icon
                key="chevronDown"
                size="fill"
                class="outline-chevron"
                [style.transform]="service.collapsedElements().has(node.id) ? 'rotate(-90deg)' : ''"
              />
            </button>
          }
          <!-- A click route for reordering, beside the handle a drag or the arrow keys use. -->
          <button
            type="button"
            class="outline-move outline-move--up"
            [disabled]="locked(node)"
            [attr.aria-disabled]="first || null"
            [attr.aria-label]="'outline.moveUp' | translate: { name }"
            [title]="'outline.moveUp' | translate: { name }"
            (click)="moveByClick($event, node, -1)"
          >
            <app-icon key="chevron-up" size="small" />
          </button>
          <button
            type="button"
            class="outline-move"
            [disabled]="locked(node)"
            [attr.aria-disabled]="last || null"
            [attr.aria-label]="'outline.moveDown' | translate: { name }"
            [title]="'outline.moveDown' | translate: { name }"
            (click)="moveByClick($event, node, 1)"
          >
            <app-icon key="chevron-down" size="small" />
          </button>
          <button
            type="button"
            class="outline-drag-handle"
            cdkDragHandle
            [attr.data-reorder]="node.id"
            [disabled]="locked(node)"
            [attr.aria-label]="'outline.reorder' | translate: { name }"
            [title]="'outline.reorderHint' | translate"
            (keydown)="moveWithKeyboard($event, node)"
          >
            <app-icon key="drag" size="small" />
          </button>
        </div>
        @if (node.kind === 'element') {
          <app-container-outline [container]="node.definition" [hidden]="service.collapsedElements().has(node.id)" />
        }
      </li>
    }
  </ul>`,
  styleUrl: './container-outline.component.scss',
})
export class ContainerOutlineComponent {
  readonly container = input.required<ContainerDraft>();
  readonly service = inject(TemplateService);
  private readonly i18n = inject(CedLanguageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly drag = inject(ChildDrag);
  readonly gaps = this.drag.gapsOf(this.container);
  displayName(node: ChildNode): string {
    return node.kind === 'field' ? fieldDisplayName(fieldView(node)) : elementDisplayName(node);
  }
  // Give only the last word and mark one inline box; earlier words retain ordinary wrapping.
  namePrefix(name: string): string {
    return name.replace(/\S+\s*$/u, '');
  }
  nameTail(name: string): string {
    return name.match(/\S+\s*$/u)?.[0] ?? name;
  }
  /** A child inside a published element keeps its place. */
  locked(node: ChildNode): boolean {
    return this.service.placementLocked(node.id);
  }
  /** Up and Down reorder a child. Right puts it into the element above it, and Left takes it out of its own. */
  moveWithKeyboard(event: KeyboardEvent, node: ChildNode): void {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (this.moveBy(node, event.key === 'ArrowUp' ? -1 : 1)) this.keepFocus(event.currentTarget);
    } else if (event.key === 'ArrowRight') this.moveIn(node);
    else if (event.key === 'ArrowLeft') this.moveOut(node);
    else return;
    event.preventDefault();
  }
  private moveIn(node: ChildNode): void {
    const children = this.siblings(node);
    const above = children[children.findIndex((child) => child.id === node.id) - 1];
    if (above?.kind === 'element' && !this.service.definitionLocked(above.id))
      this.moveAcross(node, above.id, above.definition.children.length);
  }
  private moveOut(node: ChildNode): void {
    const from = this.holder(node);
    const around = from && parentOf(this.service.session.document(), from.id);
    if (!around || this.service.definitionLocked(around.id)) return;
    this.moveAcross(node, around.id, around.children.findIndex((child) => child.id === from.id) + 1);
  }
  /** Another list draws the row once it has moved, so focus goes on to the row's handle there. */
  private moveAcross(node: ChildNode, containerId: number, index: number): void {
    if (this.locked(node)) return;
    const root = this.host.nativeElement.getRootNode() as Document | ShadowRoot;
    if (!this.drag.moveTo(node.id, containerId, index)) return;
    this.drag.returnFocus(() => root.querySelector<HTMLElement>(`[data-reorder="${node.id}"]`));
  }
  /**
   * Move up and Move down move the child one place, as the arrow keys on its handle do. At either
   * end the button is only marked disabled, so it keeps focus, and a click on it does nothing.
   */
  moveByClick(event: MouseEvent, node: ChildNode, offset: -1 | 1): void {
    const button = event.currentTarget;
    if (!(button instanceof HTMLButtonElement) || button.getAttribute('aria-disabled') === 'true') return;
    const focused = button.matches(':focus');
    if (this.moveBy(node, offset) && focused) this.keepFocus(button);
  }
  /** Moving the row's view can take a button in it out of the page for an instant, which drops its focus. */
  private keepFocus(button: EventTarget | null): void {
    if (button instanceof HTMLButtonElement) this.drag.returnFocus(() => (button.isConnected ? button : null));
  }
  /** The container a child is in now. A quick second key comes before the row is drawn in its new place. */
  private holder(node: ChildNode): ContainerDraft | undefined {
    return parentOf(this.service.session.document(), node.id);
  }
  private siblings(node: ChildNode): readonly ChildNode[] {
    return this.holder(node)?.children ?? [];
  }
  /** Move a child one place and announce where it went. Returns whether it moved. */
  private moveBy(node: ChildNode, offset: -1 | 1): boolean {
    if (this.locked(node)) return false;
    const holder = this.holder(node);
    if (!holder) return false;
    const children = holder.children;
    const index = children.findIndex((child) => child.id === node.id);
    const next = index + offset;
    if (index < 0 || next < 0 || next >= children.length) return false;
    this.service.moveChild(node.id, holder.id, next);
    const moved = this.siblings(node);
    if (moved[next]?.id !== node.id) return false;
    this.service.announce(
      this.i18n.t('announce.moved', {
        name: this.displayName(node).trim() || this.i18n.t(`validation.unnamed.${node.kind}`),
        position: next + 1,
        count: moved.length,
      }),
    );
    return true;
  }
  select(node: ChildNode): void {
    this.service.openContainer(node.kind === 'element' ? node.id : this.container().id);
    this.service.selectedField.set(node.id);
    this.service.revealRequest.set(node.id);
  }
}
