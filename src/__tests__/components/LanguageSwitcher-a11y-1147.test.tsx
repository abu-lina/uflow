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
import { DesktopFooter } from '@/components/layout/DesktopFooter';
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
// Each item is the language in its own script, then the page-language name for screen
// readers when it differs. Typed out so a fallback catalogue cannot pass.
const NATIVE = ['English', 'Deutsch', 'Türkçe', 'العربية', 'اردو', 'پښتو'];
const EN_MENU = [
  'English',
  'Deutsch, German',
  'Türkçe, Turkish',
  'العربية, Arabic',
  'اردو, Urdu',
  'پښتو, Pashtu',
];
const AR_MENU = [
  'English, الإنجليزية',
  'Deutsch, الألمانية',
  'Türkçe, التركية',
  'العربية',
  'اردو, الأردية',
  'پښتو, البشتوية',
];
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
function trigger(): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>('button[aria-haspopup]');
  if (!el) throw new Error('no language switcher trigger');
  return el;
}
// RTL interpolation adds invisible bidi isolates around the name (#548).
const label = () => (trigger().getAttribute('aria-label') ?? '').replace(/[\u2066-\u2069]/g, '');
const items = () => screen.getAllByRole('menuitemradio');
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
});

describe('#1147 keyboard pattern', () => {
  it('opening the menu moves focus to the current language', async () => {
    await renderIn('en');
    openWithKeyboard();
    expect(focused()).toBe(screen.getByRole('menuitemradio', { name: 'English' }));
  });

  it('Down and Up move through the items and wrap at both ends', async () => {
    await renderIn('en');
    openWithKeyboard();
    key('ArrowDown');
    expect(focused()).toHaveAccessibleName('Deutsch, German');
    key('ArrowUp');
    key('ArrowUp');
    expect(focused()).toHaveAccessibleName('پښتو, Pashtu');
    key('ArrowDown');
    expect(focused()).toHaveAccessibleName('English');
  });

  it('Home and End jump to the first and last item', async () => {
    await renderIn('en');
    openWithKeyboard();
    key('End');
    expect(focused()).toHaveAccessibleName('پښتو, Pashtu');
    key('Home');
    expect(focused()).toHaveAccessibleName('English');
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

  it('a held Enter that repeats onto the menu does not pick or close it', async () => {
    await renderIn('en');
    openWithKeyboard();
    key('ArrowDown');
    fireEvent.keyDown(focused(), { key: 'Enter', repeat: true });

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByTestId('language').textContent).toBe('en');
  });

  it('the current language is the checked item, every other item is unchecked', async () => {
    await renderIn('ar');
    fireEvent.click(trigger());
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
    expect(screen.getByRole('menuitemradio', { checked: true })).toHaveAccessibleName('العربية');
  });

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

describe('#1147 menu items name each language in its own script', () => {
  it.each([
    ['en', EN_MENU],
    ['ar', AR_MENU],
  ] as const)(
    'in %s every item shows its own script and reads the page-language name too',
    async (lang, names) => {
      await renderIn(lang);
      fireEvent.click(trigger());

      expect(items().map((i) => i.querySelector('[lang]')?.textContent)).toEqual(NATIVE);
      expect(items().map((i) => i.querySelector('[lang]')?.getAttribute('lang'))).toEqual([
        'en',
        'de',
        'tr',
        'ar',
        'ur',
        'ps',
      ]);
      names.forEach((name, i) => expect(items()[i]).toHaveAccessibleName(name));
    },
  );
});

describe('#1147 footer placement (desktop)', () => {
  it.each(['en', 'ar'] as const)(
    'in %s the footer trigger shows a globe and the language in its own script, and the menu opens upward at the end edge',
    async (lang) => {
      await renderIn(lang, <LanguageSwitcher placement="footer" />);
      expect(trigger().textContent).toContain(lang === 'en' ? 'English' : 'العربية');
      expect(trigger().querySelector('[data-icon="lucide:globe"]')).not.toBeNull();
      expect(trigger().className).toMatch(/(^|\s)min-h-11(\s|$)/);
      // Looks like the neighbouring footer links: same grey and hover, no fill, no chevron.
      expect(trigger().className).toContain('text-text-secondary');
      expect(trigger().className).toContain('hover:text-primary-dark');
      expect(trigger().className).not.toMatch(/(^|\s)bg-/);
      expect(trigger().querySelector('[data-icon="lucide:chevron-down"]')).toBeNull();

      fireEvent.click(trigger());
      const menu = screen.getByRole('menu');
      expect(menu.className).toMatch(/(^|\s)bottom-full(\s|$)/);
      expect(menu.className).not.toMatch(/(^|\s)top-full(\s|$)/);
      expect(menu.className).toMatch(/(^|\s)end-0(\s|$)/);
    },
  );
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
      // The darker token: about 4.5:1 on the grey page, not 3.00:1.
      expect(el.className).toContain('focus-visible:ring-primary-dark');
    }
    // Items use an inset ring with no offset; an offset pushed it behind a white band.
    for (const item of items()) expect(item.className).not.toContain('ring-offset-2');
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
    for (let i = 0; i < 3; i++) key('ArrowDown'); // English → Deutsch → Türkçe → العربية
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
    expect(spinner?.getAttribute('class')).toContain('motion-reduce:animate-none');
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
    fireEvent.click(screen.getByRole('menuitemradio', { name: /, German$/ }));

    await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('de'));
    expect(trigger()).not.toHaveAttribute('aria-busy', 'true');
  });

  it('a later successful pick removes the failure message', async () => {
    const finish = await pickArabicSlowly();
    await finish(true);
    await waitFor(() => expect(toastError).toHaveBeenCalled());

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: /, Arabic$/ }));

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

describe('#1147 desktop footer carries the switcher', () => {
  it('DesktopFooter renders the footer switcher: globe, own-script name, upward menu', async () => {
    await renderIn('en', <DesktopFooter />);
    const footer = screen.getByRole('contentinfo');
    expect(footer.contains(trigger())).toBe(true);
    expect(trigger().querySelector('[data-icon="lucide:globe"]')).not.toBeNull();
    expect(trigger().querySelector('[lang="en"]')?.textContent).toBe('English');

    fireEvent.click(trigger());
    expect(screen.getByRole('menu').className).toMatch(/(^|\s)bottom-full(\s|$)/);
  });

  it('while busy the spinner takes the globe slot, so the trigger content does not grow', async () => {
    await renderIn('en', <LanguageSwitcher placement="footer" />);
    const before = trigger().children.length;
    stallNextLoad();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: /, Arabic$/ }));

    await waitFor(() => expect(trigger()).toHaveAttribute('aria-busy', 'true'));
    expect(trigger().children.length).toBe(before);
    expect(trigger().querySelector('[data-icon="lucide:globe"]')).toBeNull();
    expect(trigger().querySelector('.animate-spin')).not.toBeNull();
  });
});
