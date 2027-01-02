import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { TemplateService } from '../../core/services/template.service';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { TranslatePipe } from '../../i18n/i18n';

@Component({
  selector: 'app-insertion-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TranslatePipe],
  template: `
    <button type="button" (click)="addField()">
      <app-icon key="add" size="small" />{{ (here() ? 'insertion.addFieldHere' : 'insertion.addField') | translate }}
    </button>
    @if (service.getActivePreset() !== 'basic') {
      @if (service.preferences().showElements) {
        <button type="button" (click)="addElement()">
          <app-icon key="add" size="small" />{{
            (here() ? 'insertion.addElementHere' : 'insertion.addElement') | translate
          }}
        </button>
      }
      <button type="button" (click)="importChild()">
        <app-icon key="library" size="small" />{{ (here() ? 'insertion.importHere' : 'insertion.import') | translate }}
      </button>
    }
  `,
  styleUrl: './insertion-actions.component.scss',
})
export class InsertionActionsComponent {
  readonly service = inject(TemplateService);
  readonly targetId = input.required<number>();
  readonly position = input.required<number>();
  readonly here = input(false);
  readonly used = output<void>();
  importChild(): void {
    this.used.emit();
    this.service.openChildPicker(this.targetId(), this.position());
  }
  addElement(): void {
    this.used.emit();
    const id = this.service.addElement(this.targetId(), this.position());
    this.service.openContainer(id);
    this.service.selectedField.set(id);
  }
  addField(): void {
    this.used.emit();
    this.service.session.activeId.set(this.targetId());
    this.service.showPicker.set(this.position());
  }
}
