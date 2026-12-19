// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/components/layout/PageHeader', () => ({
  // Renders the right slot too: the switcher lives in the page's top bar (#1147).
  PageHeader: ({
    title,
    customContent,
    rightContent,
  }: {
    title: string;
    customContent?: React.ReactNode;
    rightContent?: React.ReactNode;
  }) => (
    <header>
      {customContent ?? <h1>{title}</h1>}
      {rightContent}
    </header>
  ),
}));

import { ImpressumContent } from '@/app/(public)/impressum/ImpressumContent';
import { PrivacyPolicyContent } from '@/app/(public)/privacy-policy/PrivacyPolicyContent';
import { TermsOfServiceContent } from '@/app/(public)/terms/TermsOfServiceContent';
import { LanguageProvider } from '@/providers/LanguageProvider';

// Titles are typed out here, not read from the page files, so a page that falls back
// to English or German cannot pass.
const PAGES: { route: string; Page: ComponentType; en: string; ar: string }[] = [
  { route: '/impressum', Page: ImpressumContent, en: 'Legal Notice', ar: 'البيانات القانونية' },
  {
    route: '/privacy-policy',
    Page: PrivacyPolicyContent,
    en: 'Privacy Policy',
    ar: 'سياسة الخصوصية',
  },
  { route: '/terms', Page: TermsOfServiceContent, en: 'Terms of Service', ar: 'شروط الخدمة' },
];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('preferred-language', 'en');
});
afterEach(() => cleanup());

function trigger(): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>('button[aria-haspopup="true"]');
  if (!el) throw new Error('no language switcher trigger');
  return el;
}

describe.each(PAGES)('#1133 $route', ({ Page, en, ar }) => {
  const renderPage = () =>
    render(
      <LanguageProvider>
        <Page />
      </LanguageProvider>,
    );

  it('shows the language switcher', async () => {
    renderPage();
    await screen.findByRole('heading', { name: en });
    expect(trigger().closest('header')).not.toBeNull();
  });

  it('switching to Arabic shows the page in real Arabic, not a fallback', async () => {
    renderPage();
    await screen.findByRole('heading', { name: en });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: /, Arabic$/ }));

    // ar is a lazy catalogue: wait for the real Arabic title, never assert on the fallback.
    expect(await screen.findByRole('heading', { name: ar })).toBeTruthy();
    expect(document.body.textContent).toMatch(/آخر تحديث/);
    expect(document.body.textContent).not.toMatch(/Last updated|Zuletzt aktualisiert/);
    expect(localStorage.getItem('preferred-language')).toBe('ar');
  });
});

describe('#1147 /terms German phone title', () => {
  it('the phone top bar reads AGB, the full title stays for desktop and as the abbreviation title', async () => {
    localStorage.setItem('preferred-language', 'de');
    render(
      <LanguageProvider>
        <TermsOfServiceContent />
      </LanguageProvider>,
    );
    const abbr = await screen.findByText('AGB');
    expect(abbr.tagName).toBe('ABBR');
    expect(abbr).toHaveAttribute('title', 'Allgemeine Geschäftsbedingungen');
    expect(abbr.className).toContain('md:hidden');
    const full = screen.getByText('Allgemeine Geschäftsbedingungen');
    expect(full.className).toContain('hidden md:inline');
    expect(abbr.closest('h1')).toBe(full.closest('h1'));
  });

  it('English keeps its full title on phones', async () => {
    render(
      <LanguageProvider>
        <TermsOfServiceContent />
      </LanguageProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Terms of Service' })).toBeTruthy();
    expect(screen.queryByText('AGB')).toBeNull();
  });
});
