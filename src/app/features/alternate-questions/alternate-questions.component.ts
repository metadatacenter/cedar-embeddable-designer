import { isBlank, trimInputPadding } from '../../core/model/cedar-model/text-policy';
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
import { ContainerDraft } from '../../core/model/container-draft';
import { Field } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'app-alternate-questions',
  imports: [FormsModule, IconComponent, TranslatePipe],
  templateUrl: './alternate-questions.component.html',
  styleUrl: './alternate-questions.component.scss',
})
export class AlternateQuestionsComponent {
  readonly field = input<Field>();
  readonly container = input<ContainerDraft>();
  /**
   * The prefix of this editor's keys: an element has alternate names, a field alternate
   * questions, and each has its own sentences rather than one noun substituted into them.
   */
  readonly keys = computed(() => (this.container() ? 'alternates.names.' : 'alternates.questions.'));
  private readonly i18n = inject(CedLanguageService);
  readonly question = signal('');
  readonly error = signal<string | null>(null);
  readonly questions = computed(() => this.field()?.alternateLabels ?? this.container()?.alternateLabels ?? []);
  private readonly service = inject(TemplateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** Whether the artifact's own definition is locked: it is published, or inside a published element. */
  readonly disabled = computed(() => {
    const id = this.field()?.id ?? this.container()?.id;
    return !!this.field()?.publishedDefinition || (id !== undefined && this.service.definitionLocked(id));
  });
  private owner: number | undefined;

  constructor() {
    effect(() => {
      const owner = this.field()?.id ?? this.container()?.id;
      if (this.owner !== owner) {
        this.owner = owner;
        this.question.set('');
        this.error.set(null);
      }
    });
  }
  edit(value: string): void {
    if (this.disabled()) return;
    this.question.set(value);
    this.error.set(null);
  }
  add(): void {
    if (this.disabled()) return;
    const question = trimInputPadding(this.question());
    if (isBlank(question)) {
      this.error.set(this.i18n.t(this.keys() + 'blank'));
      return;
    }
    if (this.questions().some((existing) => existing === question)) {
      this.error.set(this.i18n.t(this.keys() + 'unique'));
      return;
    }
    const error = this.save([...this.questions(), question]);
    this.error.set(error);
    if (!error) this.question.set('');
  }
  private save(alternateLabels: string[]): string | null {
    const field = this.field();
    if (field) return this.service.updateFieldSettings(field.id, { alternateLabels });
    const container = this.container();
    if (container?.kind === 'element') this.service.updateContainerDefinition(container.id, { alternateLabels });
    return null;
  }
  remove(index: number): void {
    if (this.disabled()) return;
    this.error.set(this.save(this.questions().filter((_, i) => i !== index)));
    afterNextRender(
      () => {
        const buttons = this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button.remove');
        const next = buttons[Math.min(index, buttons.length - 1)];
        (next ?? this.host.nativeElement.querySelector<HTMLElement>('.add-row input'))?.focus();
      },
      { injector: this.injector },
    );
  }
}
