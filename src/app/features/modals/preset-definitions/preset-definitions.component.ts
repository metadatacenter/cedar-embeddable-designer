import { PALETTE_FIELD_TYPES } from '../../../core/models/types';
import { Component, inject, output, ChangeDetectionStrategy } from '@angular/core';

import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../../i18n/i18n';
import { TemplateService } from '../../../core/services/template.service';
import { PresetDefinition } from '../../../core/models/types';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { ModalSurfaceDirective } from '../../../shared/modal-surface.directive';

@Component({
  selector: 'app-preset-definitions-modal',
  standalone: true,
  imports: [FormsModule, IconComponent, ModalSurfaceDirective, TranslatePipe],
  templateUrl: './preset-definitions.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./preset-definitions.component.scss'],
  host: {
    '(click)': 'onHostClick($event)',
  },
})
export class PresetDefinitionsModalComponent {
  readonly service = inject(TemplateService);
  readonly presets: Array<'basic' | 'semantic' | 'modular'> = ['basic', 'semantic', 'modular'];

  get fieldTypesList() {
    return Object.entries(PALETTE_FIELD_TYPES).map(([key, value]) => ({ key, value }));
  }

  updateDef(preset: 'basic' | 'semantic' | 'modular', key: keyof PresetDefinition, value: boolean) {
    this.service.presetDefinitions.update((prev) => ({
      ...prev,
      [preset]: {
        ...prev[preset],
        [key]: value,
      },
    }));
  }

  toggleFieldType(preset: 'basic' | 'semantic' | 'modular', fieldType: string) {
    this.service.presetDefinitions.update((prev) => {
      const currentHidden = prev[preset].hiddenFieldTypes;
      const newHidden = currentHidden.includes(fieldType)
        ? currentHidden.filter((ft) => ft !== fieldType)
        : [...currentHidden, fieldType];

      return {
        ...prev,
        [preset]: {
          ...prev[preset],
          hiddenFieldTypes: newHidden,
        },
      };
    });
  }

  /** Said when the dialog closes, so the user menu's button, which opened it, can take focus back. */
  readonly closed = output<void>();

  onHostClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.classList.contains('cedar-modal-backdrop')) {
      this.close();
    }
  }

  close() {
    this.service.showPresetDefinitionsModal.set(false);
    this.closed.emit();
  }
}
