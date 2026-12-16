import { registerLocaleData } from '@angular/common';
import localeHu from '@angular/common/locales/hu';
import { Injectable, computed, signal } from '@angular/core';
import {
  CedLanguage,
  DEFAULT_LANGUAGE,
  LOCALES,
  MessageParams,
  Translate,
  describeError,
  normalizeLanguage,
  translateIn,
} from './messages';

/*
 * Angular carries only `en-US` locale data by default. The Hungarian locale is
 * registered under the identifier `LOCALES.hu` names, which is the locale `locale`
 * reports while the designer speaks Hungarian.
 */
registerLocaleData(localeHu, LOCALES.hu);

/**
 * The language one designer speaks, and the means of rendering text in it.
 *
 * Provided by each element, so the language belongs to
 * the element rather than to the page. The root instance serves code rendered outside an
 * element, which is the development host page and the unit tests.
 *
 * `language` is a signal, and `t` reads it. A computed value or a template that renders
 * text through `t` is therefore recomputed when the host changes the language, just as
 * text rendered through the translate pipe is.
 */
@Injectable({ providedIn: 'root' })
export class CedLanguageService {
  private readonly current = signal<CedLanguage>(DEFAULT_LANGUAGE);

  /** The active language. */
  readonly language = this.current.asReadonly();

  /** The Angular locale dates and numbers are formatted in. */
  readonly locale = computed(() => LOCALES[this.current()]);

  /** Switch language. A value other than a supported code selects English. */
  setLanguage(value: unknown): void {
    this.current.set(normalizeLanguage(value));
  }

  /** A key rendered in the active language. */
  readonly t: Translate = Object.assign(
    (key: string, params?: MessageParams): string => translateIn(this.current(), key, params),
    { language: (): CedLanguage => this.current() },
  );

  /** A caught error as the text an author reads, in the active language. */
  describe(error: unknown): string {
    return describeError(error, this.t);
  }
}
