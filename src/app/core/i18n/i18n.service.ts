import { Injectable, signal } from '@angular/core';

import { TR_TRANSLATIONS } from './translations.tr';

export type AppLang = 'en' | 'tr';

const STORAGE_KEY = 'ims.lang';

/**
 * Signal-based runtime i18n service supporting English ('en') and
 * Turkish ('tr'). Persists choice to localStorage and keeps
 * `<html lang="...">` synchronized.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly lang = signal<AppLang>(this.restore());

  constructor() {
    this.syncDocumentLang(this.lang());
  }

  setLang(next: AppLang): void {
    this.lang.set(next);
    this.syncDocumentLang(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable
    }
  }

  toggle(): void {
    this.setLang(this.lang() === 'en' ? 'tr' : 'en');
  }

  t(key: string): string {
    if (this.lang() === 'en') return key;
    return TR_TRANSLATIONS[key] ?? key;
  }

  private restore(): AppLang {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'tr') return saved;
    } catch {
      // ignore
    }
    return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('tr')
      ? 'tr'
      : 'en';
  }

  private syncDocumentLang(lang: AppLang): void {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }
}
