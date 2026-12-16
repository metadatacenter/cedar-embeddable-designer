import { Pipe, PipeTransform, Provider, inject } from '@angular/core';
import { CedLanguageService } from './ced-language.service';
import { CedLanguage, MessageParams } from './messages';

/** Keep the language local to each designer, including when two share a page. */
export function provideCedTranslations(): Provider[] {
  return [CedLanguageService];
}

/** Read the language signal even when the template's key is constant. */
@Pipe({ name: 'translate', pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(CedLanguageService);
  private language?: CedLanguage;
  private key?: string;
  private text = '';

  transform(key: string, params?: MessageParams): string {
    // Cache static labels only. Interpolated values may change in place.
    if (params) return this.i18n.t(key, params);
    const language = this.i18n.language();
    if (language !== this.language || key !== this.key) {
      this.language = language;
      this.key = key;
      this.text = this.i18n.t(key);
    }
    return this.text;
  }
}
