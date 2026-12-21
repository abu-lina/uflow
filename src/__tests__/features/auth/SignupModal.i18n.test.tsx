// @vitest-environment jsdom
/** #1185: every text in the sign-up window comes from the active locale, never hard-coded German. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ar } from '@/translations/ar';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ps } from '@/translations/ps';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';

const BUNDLES = { en, de, ar, tr, ur, ps } as const;
type Locale = keyof typeof BUNDLES;

const mocks = vi.hoisted(() => ({ locale: 'en' as string, signUp: vi.fn() }));

vi.mock('@/lib/auth', () => ({ signUpWithLanguage: mocks.signUp }));
vi.mock('@/components/ui/Logo', () => ({ Logo: () => null }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: mocks.locale,
    // A missing key returns the key itself, so an untranslated string fails the assertions.
    t: (key: string) =>
      (key
        .split('.')
        .reduce<unknown>(
          (acc, k) => (acc as Record<string, unknown> | undefined)?.[k],
          BUNDLES[mocks.locale as Locale],
        ) as string | undefined) ?? key,
  }),
}));

import { SignupModal } from '@/features/auth/components/SignupModal';

// German copy that used to be hard-coded in SignupModal.
const GERMAN_LITERALS = [
  'Willkommen bei Ummah Flow',
  'Entdecke muslimische Angebote',
  'Email eingeben',
  'Passwort',
  'Mindestens 8 Zeichen',
  'Passwort wiederholen',
  'Registrieren',
  'Bereits ein Konto',
  'Passwörter stimmen nicht überein',
  'Ein Fehler ist aufgetreten',
  'Ein unerwarteter Fehler',
];

const NON_GERMAN = (Object.keys(BUNDLES) as Locale[]).filter((l) => l !== 'de');

function renderModal(locale: Locale) {
  mocks.locale = locale;
  render(<SignupModal onClose={vi.fn()} onSwitchMode={vi.fn()} />);
  return screen.getByRole('dialog');
}

function fill(dialog: HTMLElement, password: string, confirm: string) {
  const [pw, pwConfirm] = Array.from(dialog.querySelectorAll('input[autocomplete="new-password"]'));
  fireEvent.change(dialog.querySelector('input[type="email"]') as HTMLInputElement, {
    target: { value: 'user@example.com' },
  });
  fireEvent.change(pw, { target: { value: password } });
  fireEvent.change(pwConfirm, { target: { value: confirm } });
}

function submit(dialog: HTMLElement) {
  fireEvent.click(dialog.querySelector('input[type="checkbox"]') as HTMLInputElement);
  fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
}

function visibleCopy(dialog: HTMLElement) {
  const placeholders = Array.from(dialog.querySelectorAll('input'))
    .map((i) => i.placeholder)
    .join(' ');
  return `${dialog.textContent} ${placeholders}`;
}

describe('sign-up window language (#1185)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe.each(Object.keys(BUNDLES) as Locale[])('when the language is %s', (locale) => {
    const s = BUNDLES[locale].signup;

    it('shows the heading, fields, button and log-in link in that language', () => {
      const dialog = renderModal(locale);

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(s.welcomeTitle);
      expect(dialog).toHaveTextContent(s.welcomeDescription);
      for (const label of [s.emailLabel, s.passwordLabel, s.confirmPasswordLabel]) {
        expect(screen.getByText(label, { selector: 'label' })).toBeInTheDocument();
      }
      expect(screen.getByPlaceholderText(s.emailPlaceholder)).toBeInTheDocument();
      expect(screen.getByPlaceholderText(s.passwordPlaceholder)).toBeInTheDocument();
      expect(screen.getByPlaceholderText(s.confirmPasswordPlaceholder)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: s.signupButton })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: s.haveAccount })).toBeInTheDocument();
    });

    it('shows the password-mismatch error in that language', async () => {
      const dialog = renderModal(locale);
      fill(dialog, 'secret123', 'other123');
      submit(dialog);

      expect(await screen.findByRole('alert')).toHaveTextContent(s.passwordsMismatch);
    });

    it('shows a sign-up error from the server in that language, never the raw server text', async () => {
      mocks.signUp.mockResolvedValue({
        data: null,
        error: { message: 'raw server text', code: 'EMAIL_ALREADY_REGISTERED' },
      });
      const dialog = renderModal(locale);
      fill(dialog, 'secret123', 'secret123');
      submit(dialog);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(s.emailAlreadyRegistered);
      expect(alert).not.toHaveTextContent('raw server text');
    });

    it('shows the unexpected-error message in that language', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mocks.signUp.mockRejectedValue(new Error('boom'));
      const dialog = renderModal(locale);
      fill(dialog, 'secret123', 'secret123');
      submit(dialog);

      expect(await screen.findByRole('alert')).toHaveTextContent(s.unexpectedError);
    });

    it('shows the loading button text in that language', async () => {
      mocks.signUp.mockReturnValue(new Promise(() => {}));
      const dialog = renderModal(locale);
      fill(dialog, 'secret123', 'secret123');
      submit(dialog);

      await waitFor(() =>
        expect(dialog.querySelector('button[type="submit"]')).toHaveTextContent(
          s.signupButtonLoading,
        ),
      );
    });
  });

  it.each(['ar', 'tr', 'ur', 'ps'] as const)(
    'has its own sign-up heading in %s, not the English one',
    (locale) => {
      expect(BUNDLES[locale].signup.welcomeTitle).not.toBe(en.signup.welcomeTitle);
    },
  );

  it.each(NON_GERMAN)('shows no German text when the language is %s', async (locale) => {
    mocks.signUp.mockReturnValue(new Promise(() => {}));
    const dialog = renderModal(locale);
    expect(GERMAN_LITERALS.filter((g) => visibleCopy(dialog).includes(g))).toEqual([]);

    fill(dialog, 'secret123', 'secret123');
    submit(dialog);
    await waitFor(() => expect(dialog.querySelector('button[type="submit"]')).toBeDisabled());
    expect(GERMAN_LITERALS.filter((g) => visibleCopy(dialog).includes(g))).toEqual([]);
  });
});
