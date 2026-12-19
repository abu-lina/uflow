/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, dismiss: vi.fn() } }));

// Real catalogues behind a spy, so a test can make one load fail or stall. The calls go
// to a fresh copy of the real module per test: vi.resetModules() does not reset mocked
// modules, and the real module caches every catalogue it has loaded.
type Translations = typeof import('@/translations');
const real = vi.hoisted(() => ({ module: null as unknown as Translations }));
vi.mock('@/translations', async (importActual) => ({
  ...(await importActual<Translations>()),
  getTranslations: (lang: Language) => real.module.getTranslations(lang),
  loadTranslations: vi.fn((lang: Language) => real.module.loadTranslations(lang)),
}));

import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { LanguageProvider, useLanguage } from '@/providers/LanguageProvider';
import { loadTranslations, type Language } from '@/translations';

const loadSpy = vi.mocked(loadTranslations);

// Typed out, not read from the catalogues, so a German fallback cannot pass.
const GERMAN_IN = {
  en: 'German',
  de: 'Deutsch',
  ar: 'الألمانية',
  tr: 'Almanca',
  ur: 'جرمن',
  ps: 'الماني',
};
const LOAD_FAILED_EN = 'This language could not be loaded. Please try again.';
const LOAD_FAILED_AR = 'تعذّر تحميل هذه اللغة. يرجى المحاولة مرة أخرى.';
const TOAST_OPTIONS = { id: 'language-load-failed' };

beforeEach(async () => {
  vi.resetModules();
  real.module = await vi.importActual<Translations>('@/translations');
  // mockReset drops unused mockImplementationOnce entries, then restore the real loader.
  loadSpy.mockReset();
  loadSpy.mockImplementation((lang: Language) => real.module.loadTranslations(lang));
  toastError.mockReset();
  localStorage.clear();
  document.documentElement.dir = 'ltr';
  document.documentElement.lang = 'de';
});
afterEach(() => cleanup());

function Probe() {
  const { language, setLanguage, isLoading, failedLanguage, t } = useLanguage();
  return (
    <>
      <output data-testid="loading">{String(isLoading)}</output>
      <output data-testid="failed">{failedLanguage ?? ''}</output>
      <output data-testid="visible">{t('language.german')}</output>
      <output data-testid="language">{language}</output>
      <button type="button" onClick={() => setLanguage('ar')}>
        pick-ar
      </button>
      <button type="button" onClick={() => setLanguage('tr')}>
        pick-tr
      </button>
    </>
  );
}

function renderApp() {
  return render(
    <LanguageProvider>
      <LanguageSwitcher />
      <Probe />
    </LanguageProvider>,
  );
}

// The closed switcher trigger is the only button with aria-expanded="false".
const trigger = () => screen.getByRole('button', { expanded: false });
const visible = () => screen.getByTestId('visible').textContent;

async function startInEnglish() {
  localStorage.setItem('preferred-language', 'en');
  renderApp();
  await waitFor(() => expect(visible()).toBe(GERMAN_IN.en));
}

async function pickFromSwitcher(name: string) {
  await waitFor(() => expect(trigger()).not.toBeDisabled());
  fireEvent.click(trigger());
  // #1147: items read '<own script>, <page language>' (just the name when they match).
  fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`(^|, )${name}$`) }));
}

function failNextLoad() {
  loadSpy.mockImplementationOnce(() => Promise.reject(new Error('chunk failed')));
}

// The next load waits until the returned function is called; reject=true makes it fail.
function stallNextLoad() {
  let finish!: (reject?: boolean) => void;
  loadSpy.mockImplementationOnce(
    (lang) =>
      new Promise<void>((resolve, rejectLoad) => {
        finish = (reject = false) =>
          reject
            ? rejectLoad(new Error('chunk failed'))
            : void real.module.loadTranslations(lang).then(resolve);
      }),
  );
  return (reject?: boolean) => finish(reject);
}

async function settle() {
  // Let the rejected import and any follow-up renders run.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('#1146 lazy language catalogue fails to load', () => {
  it('a failed pick keeps the previous language, switcher and html lang/dir', async () => {
    await startInEnglish();
    failNextLoad();
    await pickFromSwitcher('Arabic');
    await settle();

    expect(visible()).toBe(GERMAN_IN.en);
    expect(screen.getByTestId('language').textContent).toBe('en');
    expect(trigger().textContent).toContain('EN');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('a failed pick shows a toast in the language already in use', async () => {
    await startInEnglish();
    failNextLoad();
    await pickFromSwitcher('Arabic');

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(LOAD_FAILED_EN, TOAST_OPTIONS));
  });

  it('a failed pick saves nothing, so a reload gets the previous language', async () => {
    await startInEnglish();
    failNextLoad();
    await pickFromSwitcher('Arabic');
    await settle();

    expect(localStorage.getItem('preferred-language')).toBe('en');
  });

  it('picking the same language again retries and applies it when the load succeeds', async () => {
    await startInEnglish();
    failNextLoad();
    await pickFromSwitcher('Arabic');
    await waitFor(() => expect(toastError).toHaveBeenCalled());

    await pickFromSwitcher('Arabic');

    await waitFor(() => expect(visible()).toBe(GERMAN_IN.ar));
    expect(loadSpy).toHaveBeenCalledTimes(2);
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('a successful load applies the new language, dir, lang and saved preference', async () => {
    await startInEnglish();
    await pickFromSwitcher('Urdu');

    await waitFor(() => expect(visible()).toBe(GERMAN_IN.ur));
    expect(screen.getByTestId('language').textContent).toBe('ur');
    expect(trigger().textContent).toContain('UR');
    expect(document.documentElement.lang).toBe('ur');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('preferred-language')).toBe('ur');
  });

  it('a saved lazy language that fails on page load shows German and keeps the saved preference', async () => {
    localStorage.setItem('preferred-language', 'tr');
    failNextLoad();
    renderApp();
    await settle();

    expect(visible()).toBe(GERMAN_IN.de);
    expect(trigger().textContent).toContain('DE');
    expect(document.documentElement.lang).toBe('de');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('preferred-language')).toBe('tr');
  });

  it('picking Arabic then Turkish quickly applies Turkish even if Arabic loads later', async () => {
    await startInEnglish();
    let finishArabic!: () => void;
    loadSpy.mockImplementationOnce(
      (lang) =>
        new Promise<void>((resolve) => {
          finishArabic = () => void real.module.loadTranslations(lang).then(resolve);
        }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'pick-ar' }));
    fireEvent.click(screen.getByRole('button', { name: 'pick-tr' }));
    await waitFor(() => expect(visible()).toBe(GERMAN_IN.tr));

    await act(async () => {
      finishArabic();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(visible()).toBe(GERMAN_IN.tr);
    expect(screen.getByTestId('language').textContent).toBe('tr');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('preferred-language')).toBe('tr');
  });

  it('picking German while a saved lazy language fails on page load saves German', async () => {
    localStorage.setItem('preferred-language', 'tr');
    failNextLoad();
    renderApp();
    await settle();

    await pickFromSwitcher('Deutsch');
    await settle();

    expect(visible()).toBe(GERMAN_IN.de);
    expect(localStorage.getItem('preferred-language')).toBe('de');
  });

  it('picking German while a saved lazy language is still loading keeps German', async () => {
    localStorage.setItem('preferred-language', 'tr');
    let finishTurkish!: () => void;
    loadSpy.mockImplementationOnce(
      (lang) =>
        new Promise<void>((resolve) => {
          finishTurkish = () => void real.module.loadTranslations(lang).then(resolve);
        }),
    );
    renderApp();

    await pickFromSwitcher('Deutsch');
    await act(async () => {
      finishTurkish();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(visible()).toBe(GERMAN_IN.de);
    expect(localStorage.getItem('preferred-language')).toBe('de');
  });
  it('a failed pick while another language is showing toasts in that language', async () => {
    localStorage.setItem('preferred-language', 'ar');
    renderApp();
    await waitFor(() => expect(visible()).toBe(GERMAN_IN.ar));
    failNextLoad();

    fireEvent.click(screen.getByRole('button', { name: 'pick-tr' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(LOAD_FAILED_AR, TOAST_OPTIONS));
  });

  it('repeated failed picks reuse one toast id so toasts do not stack', async () => {
    await startInEnglish();
    failNextLoad();
    await pickFromSwitcher('Arabic');
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    failNextLoad();
    await pickFromSwitcher('Arabic');
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));

    expect(toastError.mock.calls[0][1]).toEqual(TOAST_OPTIONS);
    expect(toastError.mock.calls[1][1]).toEqual(TOAST_OPTIONS);
  });

  it('a storage error after a successful load applies the language without a failure toast', async () => {
    await startInEnglish();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    try {
      await pickFromSwitcher('Urdu');
      await waitFor(() => expect(visible()).toBe(GERMAN_IN.ur));
      await settle();

      expect(toastError).not.toHaveBeenCalled();
      expect(screen.getByTestId('failed').textContent).toBe('');
    } finally {
      setItem.mockRestore();
    }
  });

  it('a detected lazy language that fails shows German and saves nothing', async () => {
    vi.stubGlobal('navigator', { ...navigator, languages: ['tr-TR'], language: 'tr-TR' });
    try {
      failNextLoad();
      renderApp();
      await settle();

      expect(visible()).toBe(GERMAN_IN.de);
      expect(localStorage.getItem('preferred-language')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a detected lazy language is saved once it has loaded', async () => {
    vi.stubGlobal('navigator', { ...navigator, languages: ['tr-TR'], language: 'tr-TR' });
    try {
      renderApp();
      await waitFor(() => expect(visible()).toBe(GERMAN_IN.tr));

      expect(localStorage.getItem('preferred-language')).toBe('tr');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('unmounting mid-load ignores the late result', async () => {
    await startInEnglish();
    const finish = stallNextLoad();
    await pickFromSwitcher('Arabic');
    cleanup();

    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(localStorage.getItem('preferred-language')).toBe('en');
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe('#1146 switcher loading state', () => {
  const spinner = () => trigger().querySelector('.animate-spin');

  async function startLoadingArabic() {
    localStorage.setItem('preferred-language', 'en');
    renderApp();
    await waitFor(() => expect(visible()).toBe(GERMAN_IN.en));
    const finish = stallNextLoad();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: /, Arabic$/ }));
    // Past the 300 ms isChanging timer, so only the provider's real loading flag is left.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
    return finish;
  }

  // #1147: busy, not disabled, so keyboard focus stays on the trigger.
  it('the trigger is busy and shows the spinner while a lazy load is pending', async () => {
    await startLoadingArabic();

    expect(screen.getByTestId('loading').textContent).toBe('true');
    expect(trigger()).not.toBeDisabled();
    expect(trigger()).toHaveAttribute('aria-busy', 'true');
    expect(spinner()).not.toBeNull();
    expect(trigger().textContent).toContain('EN');
  });

  it('the trigger is no longer busy after the load succeeds', async () => {
    const finish = await startLoadingArabic();
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 20));
    });

    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(trigger()).not.toBeDisabled();
    expect(trigger()).not.toHaveAttribute('aria-busy', 'true');
    expect(spinner()).toBeNull();
    expect(trigger().textContent).toContain('AR');
  });

  it('the trigger is no longer busy after the load fails', async () => {
    const finish = await startLoadingArabic();
    await act(async () => {
      finish(true);
      await new Promise((r) => setTimeout(r, 20));
    });

    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(trigger()).not.toBeDisabled();
    expect(spinner()).toBeNull();
    expect(trigger().textContent).toContain('EN');
  });
});
