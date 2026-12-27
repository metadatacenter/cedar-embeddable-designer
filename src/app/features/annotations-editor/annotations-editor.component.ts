import { ArtifactNameDirective } from '../../shared/artifact-name.directive';
import { IconComponent } from '../../shared/components/icon/icon.component';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../i18n/i18n';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { SETTINGS_TABS } from '../../shared/settings-tabs';
import { annotationError } from '../../core/model/annotations';
import { Field } from '../../core/models/types';
import { ContainerDraft } from '../../core/model/container-draft';
import { containerArtifactMetadata } from '../../core/model/cedar-template';
import { TemplateService } from '../../core/services/template.service';

type Annotation = NonNullable<Field['annotations']>[number];

@Component({
  selector: 'app-annotations-editor',
  imports: [ArtifactNameDirective, FormsModule, IconComponent, TranslatePipe],
  templateUrl: './annotations-editor.component.html',
  styleUrl: './annotations-editor.component.scss',
})
export class AnnotationsEditorComponent {
  readonly field = input<Field>();
  readonly container = input<ContainerDraft>();
  readonly draft = signal<Annotation>({ name: '', kind: 'literal', value: '' });
  private readonly i18n = inject(CedLanguageService);
  readonly addError = signal<string | null>(null);
  readonly rows = signal<Annotation[]>([]);
  readonly error = computed(() => {
    const id = (this.field() ?? this.container())?.id;
    return id === undefined ? null : this.service.settingError(id, 'annotations');
  });
  private readonly service = inject(TemplateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** Whether the artifact's own definition is locked: it is published, or inside a published element. */
  readonly disabled = computed(() => {
    const id = this.field()?.id ?? this.container()?.id;
    return !!this.field()?.publishedDefinition || (id !== undefined && this.service.definitionLocked(id));
  });
  private loaded = '';
  private loadedOwner: number | undefined;

  constructor() {
    effect(() => {
      const owner = this.field() ?? this.container();
      if (owner?.id !== this.loadedOwner) {
        this.loadedOwner = owner?.id;
        this.draft.set({ name: '', kind: 'literal', value: '' });
        this.addError.set(null);
      }
      const field = this.field();
      const annotations =
        (field ? this.service.editingField(field).annotations : this.container()?.metadata?.annotations) ?? [];
      const signature = JSON.stringify([owner?.id, annotations]);
      if (signature === this.loaded) return;
      this.loaded = signature;
      this.rows.set(annotations.map((row) => ({ ...row })));
    });
  }

  editDraft(changes: Partial<Annotation>): void {
    if (this.disabled()) return;
    this.draft.update((draft) => ({ ...draft, ...changes }));
    this.addError.set(null);
  }
  add(): void {
    if (this.disabled()) return;
    const rows = [...this.rows(), { ...this.draft() }];
    const error = this.validate(rows);
    this.addError.set(error);
    if (error) return;
    if (this.save(rows)) {
      this.rows.set(rows);
      this.draft.set({ name: '', kind: 'literal', value: '' });
    }
  }
  remove(index: number): void {
    if (this.disabled()) return;
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
    this.save();
    afterNextRender(
      () => {
        const buttons = this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button.remove');
        const next = buttons[Math.min(index, buttons.length - 1)];
        (next ?? this.host.nativeElement.querySelector<HTMLElement>('.add-row input'))?.focus();
      },
      { injector: this.injector },
    );
  }
  /** Native focus scrolling can leave a partly visible action and its focus ring clipped. */
  revealKeyboardAction(event: FocusEvent): void {
    const button = event.target;
    if (button instanceof HTMLElement && button.matches(':focus-visible'))
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  private validate(rows: Annotation[]): string | null {
    const error = annotationError(rows);
    return error ? this.i18n.t(error.key, error.params) : null;
  }

  private save(rows = this.rows()): boolean {
    const owner = this.field() ?? this.container();
    if (!owner) return false;
    const inputError = this.validate(rows);
    let error = inputError;
    if (!error) {
      const annotations = rows.map((row) => ({ ...row }));
      if (this.field()) {
        error = this.service.updateFieldSettings(owner.id, { annotations });
      } else {
        const container = this.container()!;
        const metadata = container.metadata ?? {
          artifact: containerArtifactMetadata(container),
          language: null,
          instanceType: null,
          header: null,
          footer: null,
        };
        this.service.updateContainerDefinition(owner.id, { metadata: { ...metadata, annotations } });
      }
      if (!error) this.loaded = JSON.stringify([owner.id, annotations]);
    }
    // Typed field failures already belong to the coordinator. Only parser/row
    // failures need an explicit input error.
    if (inputError || !this.field())
      this.service.setSettingsError(owner.id, 'annotations', error, SETTINGS_TABS.annotations);
    return !error;
  }
}
