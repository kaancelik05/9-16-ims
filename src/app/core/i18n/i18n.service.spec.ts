import { TestBed } from '@angular/core/testing';
import { I18nService } from './i18n.service';

describe('I18nService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  it('switches between EN and TR and persists selection', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.setLang('en');
    expect(i18n.t('Dashboard')).toBe('Dashboard');
    expect(document.documentElement.lang).toBe('en');

    i18n.setLang('tr');
    expect(i18n.t('Dashboard')).toBe('Kontrol Paneli');
    expect(i18n.t('Influencers')).toBe('İnfluencerlar');
    expect(localStorage.getItem('ims.lang')).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
  });

  it('falls back to original key when translation is missing', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.setLang('tr');
    expect(i18n.t('Untranslated Key')).toBe('Untranslated Key');
  });
});
