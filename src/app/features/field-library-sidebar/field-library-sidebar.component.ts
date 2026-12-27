import { InsertionActionsComponent } from '../insertion-actions/insertion-actions.component';
import { FieldTypePickerComponent } from '../field-type-picker/field-type-picker.component';
import { PALETTE_FIELD_TYPES } from '../../core/models/types';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  signal,
  computed,
  ChangeDetectionStrategy,
} from '@angular/core';

import { TemplateService } from '../../core/services/template.service';
import { CustomField } from '../../core/models/types';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { TranslatePipe } from '../../i18n/i18n';

@Component({
  selector: 'app-field-library-sidebar',
  standalone: true,
  imports: [IconComponent, InsertionActionsComponent, FieldTypePickerComponent, TranslatePipe],
  templateUrl: './field-library-sidebar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./field-library-sidebar.component.scss'],
})
export class FieldLibrarySidebarComponent {
  readonly service = inject(TemplateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /**
   * Collapsing or expanding the sidebar replaces the button that was pressed, so the button that
   * reverses it takes focus once it renders.
   */
  setCollapsed(collapsed: boolean): void {
    this.service.sidebarCollapsed.set(collapsed);
    afterNextRender(
      () =>
        this.host.nativeElement.querySelector<HTMLButtonElement>(collapsed ? '.btn-expand' : '.btn-collapse')?.focus(),
      { injector: this.injector },
    );
  }

  readonly expandedBuiltIn = signal(true);
  readonly expandedLibraries = signal<Set<number>>(new Set());

  readonly visibleFieldTypesList = computed(() => {
    const visible = this.service.preferences().visibleFieldTypes;
    return Object.entries(PALETTE_FIELD_TYPES)
      .filter(([key]) => visible[key] !== false && this.service.canAddField(key))
      .map(([key, value]) => ({ key, value }));
  });

  getFieldsForLibrary(libraryId: number): CustomField[] {
    return this.service.customFields().filter((cf) => cf.libraryId === libraryId);
  }

  toggleLibrary(libraryId: number) {
    this.expandedLibraries.update((prev) => {
      const next = new Set(prev);
      if (next.has(libraryId)) {
        next.delete(libraryId);
      } else {
        next.add(libraryId);
      }
      return next;
    });
  }
}
