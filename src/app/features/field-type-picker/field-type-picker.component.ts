import { PALETTE_FIELD_TYPES } from '../../core/models/types';
import {
  Component,
  ElementRef,
  afterNextRender,
  Input,
  input,
  output,
  inject,
  signal,
  HostListener,
  computed,
  ChangeDetectionStrategy,
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { TemplateService } from '../../core/services/template.service';
import { CustomField } from '../../core/models/types';
import { CedFieldType } from '../../ced-public-api';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { deepestActiveElement } from '../../shared/focus-trap';

@Component({
  selector: 'app-field-type-picker',
  standalone: true,
  imports: [FormsModule, IconComponent, TranslatePipe],
  templateUrl: './field-type-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./field-type-picker.component.scss'],
})
export class FieldTypePickerComponent {
  readonly service = inject(TemplateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The control that opened the palette, which takes focus back when the author closes it. */
  private readonly opener = deepestActiveElement();

  constructor() {
    afterNextRender(() => {
      const host = this.host.nativeElement;
      const scroller = host.closest<HTMLElement>('.designer-scroll');
      const picker = host.querySelector<HTMLElement>('.picker-container');
      if (!scroller || !picker) return;
      // Bound the picker to its embedding panel, which may be shorter than the viewport.
      picker.style.maxHeight = Math.max(80, scroller.clientHeight - 24) + 'px';
      const bounds = scroller.getBoundingClientRect();
      const rect = picker.getBoundingClientRect();
      if (rect.bottom > bounds.bottom - 12 || rect.top < bounds.top + 12) {
        scroller.scrollTo({
          top: scroller.scrollTop + rect.top - bounds.top - 12,
          behavior: 'smooth',
        });
      }
    });
  }

  @Input() insertPosition = 0;
  readonly containerId = input<number>();
  readonly standalone = input(false);
  readonly fieldSelected = output<CedFieldType>();
  readonly dismissed = output<void>();

  searchText = '';
  readonly showDropdown = signal(false);

  /** The chosen library's name, or null for the standard field types, which the template labels. */
  get selectedLibraryName(): string | null {
    const libId = this.service.fieldTypeDropdownLibrary();
    if (libId === null) return null;
    const lib = this.service.libraries().find((l) => l.id === libId);
    return lib ? lib.name : null;
  }

  get filteredLibraries() {
    return this.service.libraries().filter((lib) => lib.name.toLowerCase().includes(this.searchText.toLowerCase()));
  }

  get libraryCustomFields(): CustomField[] {
    const libId = this.service.fieldTypeDropdownLibrary();
    return libId !== null ? this.service.customFields().filter((f) => f.libraryId === libId) : [];
  }

  readonly visibleFieldTypesList = computed(() => {
    const visible = this.service.preferences().visibleFieldTypes;
    return Object.entries(PALETTE_FIELD_TYPES)
      .filter(
        ([key]) => this.standalone() || (visible[key] !== false && this.service.canAddField(key, this.containerId())),
      )
      .map(([key, value]) => ({ key, value }));
  });

  handleSelectLibrary(id: number | null) {
    this.service.fieldTypeDropdownLibrary.set(id);
    this.showDropdown.set(false);
    this.searchText = '';
  }

  onFieldClick(key: string) {
    if (this.standalone()) this.fieldSelected.emit(key as CedFieldType);
    else this.service.addField(key, this.insertPosition, this.containerId());
  }

  onCustomFieldClick(field: CustomField) {
    this.service.addCustomFieldToTemplate(field, this.insertPosition, this.containerId());
  }

  close() {
    this.service.showPicker.set(null);
    this.dismissed.emit();
    if (this.opener instanceof HTMLElement && this.opener.isConnected) this.opener.focus();
  }

  /**
   * Escape closes the library list if it is open, and otherwise the palette. Focus usually stays on
   * the button that opened the palette, so the key is taken anywhere in this designer, not only
   * inside the palette. In the field designer the palette sits in a native dialog, whose own Escape
   * closes it and restores focus.
   */
  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || this.standalone()) return;
    const root = this.host.nativeElement.getRootNode();
    const designer = root instanceof ShadowRoot ? root.host : this.host.nativeElement;
    if (!event.composedPath().includes(designer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.showDropdown()) {
      this.showDropdown.set(false);
      this.searchText = '';
    } else this.close();
  }

  @HostListener('document:mousedown', ['$event'])
  handleClickOutside(event: MouseEvent) {
    if (!this.showDropdown()) {
      return;
    }
    // The composed path, not `event.target`: an event leaving a shadow root is
    // retargeted at its host, so the dropdown would close on its own opening click.
    const insideDropdown = event
      .composedPath()
      .some(
        (node) =>
          node instanceof Element &&
          this.host.nativeElement.contains(node) &&
          node.matches('.library-dropdown-container'),
      );
    if (!insideDropdown) {
      this.showDropdown.set(false);
      this.searchText = '';
    }
  }
}
