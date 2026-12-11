import { IconComponent } from '../../shared/components/icon/icon.component';
import { TranslatePipe } from '@ngx-translate/core';
import { CedLanguageService } from '../../i18n/ced-language.service';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

import { TemplateService } from '../../core/services/template.service';
import {
  CEE_PREVIEW_TAG,
  CeePreviewElement,
  CeeTemplateObject,
  ceePreviewAvailable,
  createCeePreview,
} from '../../core/model/cee-preview';
import { JsonSourcePolicy } from '../../core/model/cedar-template';

/**
 * How long the template must stop changing before the preview is handed a new one.
 *
 * Rebuilding the form is cheaper than it was — the editor is kept and reassigned
 * rather than replaced — but it is still a form being built, and an author holding
 * a key down has no use for the twenty renders in between.
 */
const REBUILD_QUIET_MS = 200;

/** Renders the template through the host-loaded `<cedar-embeddable-editor>` component. */
@Component({
  selector: 'app-cee-preview',
  standalone: true,
  imports: [IconComponent, TranslatePipe],
  templateUrl: './cee-preview.component.html',
  styleUrls: ['./cee-preview.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CeePreviewComponent {
  readonly service = inject(TemplateService);
  readonly readOnly = signal(true);
  private editorReadOnly = true;
  private readonly language = inject(CedLanguageService).language;
  private editorLanguage = '';
  private editorEndpointsKey = '';

  /** Whether CEE is registered (reacting if the host defines the element after mount). */
  readonly editorAvailable = signal(ceePreviewAvailable());
  readonly previewError = signal<string | null>(null);

  private readonly mount = viewChild<ElementRef<HTMLDivElement>>('mount');

  private editor: CeePreviewElement | null = null;
  private revealTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // The preview follows the designer's selection, so the field being edited is the one
    // on screen beside it. One way only: the designer's selection does not follow the preview.
    effect(() => {
      this.service.selectedField();
      this.revealSelection();
    });
    const destroyRef = inject(DestroyRef);
    void customElements.whenDefined(CEE_PREVIEW_TAG).then(() => {
      if (!destroyRef.destroyed) this.editorAvailable.set(true);
    });
    destroyRef.onDestroy(() => clearTimeout(this.revealTimer));
    effect((onCleanup) => {
      const host = this.mount()?.nativeElement;
      this.service.document();
      const readOnly = this.service.access.readOnly() || this.readOnly();
      const language = this.language();
      const endpoints = this.service.fieldEditorConfig();
      if (host === undefined) {
        return;
      }

      const applyPreview = () => {
        const state = untracked(() => this.service.previewState());
        this.previewError.set(state.error);
        if (!state.artifact) {
          clearTimeout(this.revealTimer);
          host.replaceChildren();
          this.editor = null;
          return;
        }
        this.show(host, state.artifact, readOnly, language, endpoints);
      };

      // Permission changes replace an editable sibling immediately; do not leave a
      // writable form alive during the document-edit debounce window.
      if (this.editor && this.editorReadOnly !== readOnly) {
        applyPreview();
        return;
      }
      const timer = setTimeout(applyPreview, REBUILD_QUIET_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /**
   * Show this template, in the editor already on screen where there is one.
   *
   * CEE fixes a template only once an instance is loaded against it, and a preview
   * supplies none, so the same element renders each new template. Replacing the
   * element instead cost about a second of bootstrapping per edit — flat in the
   * size of the template, because almost all of it was starting an application —
   * and threw away the reader's scroll position and page along with it.
   *
   * The first template is assigned after the element is in the document, which is
   * the order CEE's own hosts use.
   */
  private show(
    host: HTMLDivElement,
    template: CeeTemplateObject,
    readOnly: boolean,
    language: string,
    endpoints: { terminologyBaseUrl?: string; bridgeBaseUrl?: string },
  ): void {
    const endpointsKey = JSON.stringify(endpoints);
    if (
      this.editor === null ||
      this.editorReadOnly !== readOnly ||
      this.editorLanguage !== language ||
      this.editorEndpointsKey !== endpointsKey
    ) {
      // CEE accepts configuration once; changing mode, language or endpoints requires a fresh instance.
      this.editor = createCeePreview(document, readOnly, language, endpoints);
      this.editorReadOnly = readOnly;
      this.editorLanguage = language;
      this.editorEndpointsKey = endpointsKey;
      host.replaceChildren(this.editor);
    }
    // The template is the memoized document every public output is copied from. CEE gets its own
    // copy, so an editor that normalizes its input in place cannot change what a host reads next.
    this.editor.templateObject = JsonSourcePolicy.clone(template);
    // A field just added reaches the preview only now, with the template that holds it.
    this.revealSelection();
  }

  /**
   * Scroll the preview to the selected field or element, leaving focus in the designer.
   *
   * On the next task, by which time CEE has rendered a template assigned in this one, and
   * once for a burst of changes.
   */
  private revealSelection(): void {
    clearTimeout(this.revealTimer);
    this.revealTimer = setTimeout(() => {
      const id = this.service.selectedField();
      const path = id === null ? null : this.service.previewPath(id);
      if (path !== null) void this.editor?.reveal?.({ path }, { focus: false });
    });
  }
}
