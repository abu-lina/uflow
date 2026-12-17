/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
const toastDismiss = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, dismiss: toastDismiss } }));

// Real catalogues behind a spy, so a test can stall or fail one load (same setup as #1146).
type Translations = typeof import('@/translations');
const real = vi.hoisted(() => ({ module: null as unknown as Translations }));
vi.mock('@/translations', async (importActual) => ({
  ...(await importActual<Translations>()),
  getTranslations: (lang: Language) => real.module.getTranslations(lang),
  loadTranslations: vi.fn((lang: Language) => real.module.loadTranslations(lang)),
}));

import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { LegalLanguageBar } from '@/components/shared/LegalLanguageBar';
import { LanguageProvider, useLanguage } from '@/providers/LanguageProvider';
import { loadTranslations, type Language } from '@/translations';

const loadSpy = vi.mocked(loadTranslations);

// Typed out, not read from the catalogues, so a German fallback cannot pass.
const LABEL_IN: Record<Language, string> = {
  en: 'Language: English (EN)',
  de: 'Sprache: Deutsch (DE)',
  ar: 'اللغة: العربية (AR)',
  tr: 'Dil: Türkçe (TR)',
  ur: 'زبان: اردو (UR)',
  ps: 'ژبه: پښتو (PS)',
};
// Menu order in English (sorted by name): Arabic, English, German, Pashtu, Turkish, Urdu.
const EN_MENU = ['Arabic', 'English', 'German', 'Pashtu', 'Turkish', 'Urdu'];
const LOAD_FAILED_EN = 'This language could not be loaded. Please try again.';

beforeEach(async () => {
  vi.resetModules();
  real.module = await vi.importActual<Translations>('@/translations');
  loadSpy.mockReset();
  loadSpy.mockImplementation((lang: Language) => real.module.loadTranslations(lang));
  toastError.mockReset();
  toastDismiss.mockReset();
  localStorage.clear();
  document.documentElement.dir = 'ltr';
  document.documentElement.lang = 'de';
});
afterEach(() => cleanup());

function Probe() {
  const { language } = useLanguage();
  return <output data-testid="language">{language}</output>;
}

async function renderIn(lang: Language, ui: React.ReactNode = <LanguageSwitcher />) {
  localStorage.setItem('preferred-language', lang);
  render(
    <LanguageProvider>
      {ui}
      <Probe />
    </LanguageProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('language').textContent).toBe(lang));
}

// The only control with a popup; found by role so a wrong label cannot hide it.
const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup]')!;
// RTL interpolation adds invisible bidi isolates around the name (#548).
const label = () =>
  trigger()
    .getAttribute('aria-label')!
    .replace(/[\u2066-\u2069]/g, '');
const items = () => screen.getAllByRole('menuitem');
const focused = () => document.activeElement as HTMLElement;
const key = (k: string) => fireEvent.keyDown(focused(), { key: k });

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
  return async (reject?: boolean) => {
    await act(async () => {
      finish(reject);
      await new Promise((r) => setTimeout(r, 20));
    });
  };
}

function openWithKeyboard() {
  trigger().focus();
  fireEvent.click(trigger());
}

describe('#1147 menu opens inside the viewport in Arabic, Urdu and Pashto', () => {
  it.each(['ar', 'ur', 'ps'] as const)(
    'in %s the menu aligns to the trigger end edge with logical properties',
    async (lang) => {
      await renderIn(lang);
      fireEvent.click(trigger());
      const menu = screen.getByRole('menu');

      // end-0 is inset-inline-end: in RTL that pins the menu's left edge to the trigger's
      // left edge, so a switcher on the start (right) side opens towards the page centre.
      expect(menu.closest('[dir]')).toHaveAttribute('dir', 'rtl');
      expect(menu.className).toMatch(/(^|\s)end-0(\s|$)/);
      expect(menu.className).not.toMatch(/(^|\s)(left|right)-0(\s|$)/);
      for (const item of items()) expect(item.className).not.toContain('text-left');
    },
  );

  it('the legal pages bar needs no RTL override of the menu', async () => {
    await renderIn('ar', <LegalLanguageBar />);
    const wrapperClasses = trigger().parentElement!.className;
    expect(wrapperClasses).not.toContain('[role=menu]');
  });
});

describe('#1147 keyboard pattern', () => {
  it('opening the menu moves focus to the current language', async () => {
    await renderIn('en');
    openWithKeyboard();
    expect(focused()).toBe(screen.getByRole('menuitem', { name: 'English' }));
  });

  it('Down and Up move through the items and wrap at both ends', async () => {
    await renderIn('en');
    openWithKeyboard();
    expect(items().map((i) => i.getAttribute('aria-label'))).toEqual(EN_MENU);

    key('ArrowDown');
    expect(focused()).toHaveAccessibleName('German');
    key('ArrowUp');
    key('ArrowUp');
    expect(focused()).toHaveAccessibleName('Arabic');
    key('ArrowUp');
    expect(focused()).toHaveAccessibleName('Urdu');
    key('ArrowDown');
    expect(focused()).toHaveAccessibleName('Arabic');
  });

  it('Home and End jump to the first and last item', async () => {
    await renderIn('en');
    openWithKeyboard();
    key('End');
    expect(focused()).toHaveAccessibleName('Urdu');
    key('Home');
    expect(focused()).toHaveAccessibleName('Arabic');
  });

  it.each(['Enter', ' '])(
    'picking with %j closes the menu and keeps focus on the trigger',
    async (k) => {
      await renderIn('en');
      openWithKeyboard();
      key('ArrowDown'); // German, an eager catalogue
      const item = focused();
      fireEvent.keyDown(item, { key: k });
      fireEvent.keyUp(item, { key: k });

      await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('de'));
      expect(screen.queryByRole('menu')).toBeNull();
      expect(focused()).toBe(trigger());
    },
  );

  it.each(['Escape', 'Tab'])('%s closes the menu and returns focus to the trigger', async (k) => {
    await renderIn('en');
    openWithKeyboard();
    key('ArrowDown');
    key(k);

    expect(screen.queryByRole('menu')).toBeNull();
    expect(focused()).toBe(trigger());
    expect(screen.getByTestId('language').textContent).toBe('en');
  });
});

describe('#1147 trigger label names the current language', () => {
  it.each(Object.entries(LABEL_IN) as [Language, string][])(
    'in %s the trigger reads %j and never offers the active language',
    async (lang, expected) => {
      await renderIn(lang);
      expect(label()).toBe(expected);
    },
  );
});

describe('#1147 focus ring', () => {
  it('the trigger and every menu item use the design system focus ring', async () => {
    await renderIn('en');
    fireEvent.click(trigger());
    for (const el of [trigger(), ...items()]) {
      expect(el.className).toContain('focus-visible:ring-2');
      expect(el.className).toContain('focus-visible:ring-primary');
    }
  });

  it('the trigger is at least 44 px high', async () => {
    await renderIn('en');
    expect(trigger().className).toMatch(/(^|\s)min-h-11(\s|$)/);
  });
});

describe('#1147 busy state follows the real catalogue load', () => {
  async function pickArabicSlowly() {
    await renderIn('en');
    const finish = stallNextLoad();
    openWithKeyboard();
    fireEvent.keyDown(focused(), { key: 'Home' }); // Arabic
    fireEvent.keyDown(focused(), { key: 'Enter' });
    return finish;
  }

  it('while the catalogue loads the trigger is busy, focused, enabled and spins', async () => {
    await pickArabicSlowly();
    // Past the old 300 ms timer: only the real load may keep it busy.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });

    expect(trigger()).toHaveAttribute('aria-busy', 'true');
    expect(trigger()).not.toBeDisabled();
    expect(focused()).toBe(trigger());
    const spinner = trigger().querySelector('.animate-spin');
    expect(spinner).not.toBeNull();
    expect(spinner!.getAttribute('class')).toContain('motion-reduce:animate-none');
  });

  it('busy ends as soon as the catalogue has loaded, with focus still on the trigger', async () => {
    const finish = await pickArabicSlowly();
    await finish();

    await waitFor(() => expect(label()).toBe(LABEL_IN.ar));
    expect(trigger()).not.toHaveAttribute('aria-busy', 'true');
    expect(focused()).toBe(trigger());
  });

  it('a failed load shows the #1146 message, keeps English and keeps focus', async () => {
    const finish = await pickArabicSlowly();
    await finish(true);

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(LOAD_FAILED_EN, expect.anything()));
    expect(label()).toBe(LABEL_IN.en);
    expect(trigger()).not.toHaveAttribute('aria-busy', 'true');
    expect(focused()).toBe(trigger());
  });

  it('a load that never settles does not lock the switcher: picking German still works', async () => {
    await pickArabicSlowly(); // never finished

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitem', { name: 'German' }));

    await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('de'));
    expect(trigger()).not.toHaveAttribute('aria-busy', 'true');
  });

  it('a later successful pick removes the failure message', async () => {
    const finish = await pickArabicSlowly();
    await finish(true);
    await waitFor(() => expect(toastError).toHaveBeenCalled());

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Arabic' }));

    await waitFor(() => expect(label()).toBe(LABEL_IN.ar));
    expect(toastDismiss).toHaveBeenCalledWith('language-load-failed');
  });
});

describe('#1147 unused variants are gone', () => {
  it('the switcher takes no variant prop', () => {
    // @ts-expect-error variant was removed in #1147
    const el = <LanguageSwitcher variant="compact" />;
    expect(el).toBeTruthy();
  });
});
