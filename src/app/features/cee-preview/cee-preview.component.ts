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

/**
 * How long the template must stop changing before the preview is handed a new one.
 *
 * Rebuilding the form is cheaper than it was — the editor is kept and reassigned
 * rather than replaced — but it is still a form being built, and an author holding
 * a key down has no use for the twenty renders in between.
 */
const REBUILD_QUIET_MS = 200;

/**
 * The template as CEE renders it.
 *
 * What was here was the designer's own approximation of a form, drawn from the
 * same field list the cards are drawn from, which meant an author previewing a
 * template saw this component's idea of CEDAR rather than the renderer that will
 * show the form to whoever fills it in. The two had already drifted.
 */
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
      const state = this.service.previewState();
      const readOnly = this.service.access.readOnly() || this.readOnly();
      const language = this.language();
      const endpoints = this.service.fieldEditorConfig();
      if (host === undefined) {
        return;
      }

      if (!state.artifact) {
        clearTimeout(this.revealTimer);
        host.replaceChildren();
        this.editor = null;
        return;
      }
      const template = state.artifact;
      // Permission changes replace an editable sibling immediately; do not leave a
      // writable form alive during the document-edit debounce window.
      if (this.editor && this.editorReadOnly !== readOnly) {
        this.show(host, template, readOnly, language, endpoints);
        return;
      }
      const timer = setTimeout(() => this.show(host, template, readOnly, language, endpoints), REBUILD_QUIET_MS);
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
    this.editor.templateObject = template;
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
