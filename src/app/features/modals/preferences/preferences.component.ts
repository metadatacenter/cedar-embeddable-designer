import { PALETTE_FIELD_TYPES } from '../../../core/models/types';
import { Component, inject, output, ChangeDetectionStrategy } from '@angular/core';

import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../../i18n/i18n';
import { TemplateService } from '../../../core/services/template.service';
import { UserPreferences } from '../../../core/models/types';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { ModalSurfaceDirective } from '../../../shared/modal-surface.directive';

@Component({
  selector: 'app-preferences-modal',
  standalone: true,
  imports: [FormsModule, IconComponent, ModalSurfaceDirective, TranslatePipe],
  templateUrl: './preferences.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./preferences.component.scss'],
  host: {
    '(click)': 'onHostClick($event)',
  },
})
export class PreferencesModalComponent {
  readonly service = inject(TemplateService);

  readonly presets: Array<'basic' | 'semantic' | 'modular'> = ['basic', 'semantic', 'modular'];

  get fieldTypesList() {
    return Object.entries(PALETTE_FIELD_TYPES).map(([key, value]) => ({ key, value }));
  }

  updatePref<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    this.service.updatePreference(key, value);
  }

  updateFieldVisibility(key: string, visible: boolean) {
    this.service.updateFieldTypeVisibility(key, visible);
  }

  /** Said when the dialog closes, so the user menu's button, which opened it, can take focus back. */
  readonly closed = output<void>();

  onHostClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.classList.contains('cedar-modal-backdrop')) {
      this.close();
    }
  }

  close() {
    this.service.showPreferencesModal.set(false);
    this.closed.emit();
  }
}
