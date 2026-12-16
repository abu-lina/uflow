// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

import { ImpressumContent } from '@/app/(public)/impressum/ImpressumContent';
import { PrivacyPolicyContent } from '@/app/(public)/privacy-policy/PrivacyPolicyContent';
import { TermsOfServiceContent } from '@/app/(public)/terms/TermsOfServiceContent';
import { LanguageProvider } from '@/providers/LanguageProvider';

// Titles and "last updated" lines are typed out here, not read from the page files,
// so a page that falls back to English or German cannot pass.
const PAGES: { route: string; Page: ComponentType; en: string; de: string; ar: string }[] = [
  {
    route: '/impressum',
    Page: ImpressumContent,
    en: 'Legal Notice',
    de: 'Impressum',
    ar: 'البيانات القانونية',
  },
  {
    route: '/privacy-policy',
    Page: PrivacyPolicyContent,
    en: 'Privacy Policy',
    de: 'Datenschutzerklärung',
    ar: 'سياسة الخصوصية',
  },
  {
    route: '/terms',
    Page: TermsOfServiceContent,
    en: 'Terms of Service',
    de: 'Allgemeine Geschäftsbedingungen',
    ar: 'شروط الخدمة',
  },
];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('preferred-language', 'en');
});
afterEach(() => cleanup());

const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="true"]');

describe('#1133 legal pages show the existing language switcher', () => {
  describe.each(PAGES)('$route', ({ Page, en, de, ar }) => {
    it('shows the language switcher, labelled for screen readers', async () => {
      render(
        <LanguageProvider>
          <Page />
        </LanguageProvider>,
      );
      expect(await screen.findByRole('heading', { name: en })).toBeTruthy();
      expect(trigger()).not.toBeNull();
      expect(trigger()?.getAttribute('aria-label')).toBe('Switch to English');
    });

    it('switching to Arabic shows that page in Arabic, not a fallback, and saves the choice', async () => {
      render(
        <LanguageProvider>
          <Page />
        </LanguageProvider>,
      );
      await screen.findByRole('heading', { name: en });
      fireEvent.click(trigger()!);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Arabic' }));

      // ar is a lazy catalogue: wait for the real Arabic title, never assert on the fallback.
      expect(await screen.findByRole('heading', { name: ar })).toBeTruthy();
      expect(document.body.textContent).toMatch(/آخر تحديث/);
      expect(document.body.textContent).not.toMatch(/Last updated|Zuletzt aktualisiert/);
      expect(localStorage.getItem('preferred-language')).toBe('ar');
      expect(document.documentElement.dir).toBe('rtl');
    });

    it('switching to German shows that page in German', async () => {
      render(
        <LanguageProvider>
          <Page />
        </LanguageProvider>,
      );
      await screen.findByRole('heading', { name: en });
      fireEvent.click(trigger()!);
      fireEvent.click(screen.getByRole('menuitem', { name: 'German' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: de })).toBeTruthy());
      expect(localStorage.getItem('preferred-language')).toBe('de');
    });

    it('opens with the saved language (persisted choice applies on the next visit)', async () => {
      localStorage.setItem('preferred-language', 'de');
      render(
        <LanguageProvider>
          <Page />
        </LanguageProvider>,
      );
      expect(await screen.findByRole('heading', { name: de })).toBeTruthy();
      expect(trigger()).not.toBeNull();
    });
  });

  it('uses one switcher per page, not one per section', async () => {
    render(
      <LanguageProvider>
        <PrivacyPolicyContent />
      </LanguageProvider>,
    );
    await screen.findByRole('heading', { name: 'Privacy Policy' });
    expect(document.querySelectorAll('button[aria-haspopup="true"]')).toHaveLength(1);
  });
});
