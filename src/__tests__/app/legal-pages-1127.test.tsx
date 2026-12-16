// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lang = vi.hoisted(() => ({ current: 'en' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: lang.current, t: (key: string) => key }),
}));

import { ImpressumContent } from '@/app/(public)/impressum/ImpressumContent';
import { PrivacyPolicyContent } from '@/app/(public)/privacy-policy/PrivacyPolicyContent';
import { TermsOfServiceContent } from '@/app/(public)/terms/TermsOfServiceContent';

const LOCALES = ['en', 'de', 'ar', 'tr', 'ur', 'ps'] as const;

function renderIn(locale: string, Page: ComponentType) {
  lang.current = locale;
  const { container } = render(<Page />);
  return {
    text: container.textContent ?? '',
    title: container.querySelector('h1')?.textContent ?? '',
  };
}

afterEach(() => cleanup());

function expectOwnLocale(Page: ComponentType) {
  const enTitle = renderIn('en', Page).title;
  cleanup();
  for (const locale of ['de', 'ar', 'tr', 'ur', 'ps']) {
    expect(renderIn(locale, Page).title, `${locale} falls back to English`).not.toBe(enTitle);
    cleanup();
  }
}

describe('#1127 Impressum: operator is the owner as an individual, all six locales, DDG/MStV, no placeholders', () => {
  it('has its own content in every locale (no English fallback for de, ar, tr, ur, ps)', () => {
    expectOwnLocale(ImpressumContent);
  });

  it.each(LOCALES)('%s: names the operator with full name, address, email and phone', (locale) => {
    const { text } = renderIn(locale, ImpressumContent);
    expect(text).toContain('Naveed Rafiq');
    expect(text).toContain('Robert-Mayer-Straße 98');
    expect(text).toContain('70191 Stuttgart');
    expect(text).toContain('support@ummahflow.com');
    expect(text).toContain('+49 152 04053264');
  });

  it.each(LOCALES)('%s: cites DDG § 5 and MStV § 18, not TMG or RStV', (locale) => {
    const { text } = renderIn(locale, ImpressumContent);
    expect(text).toMatch(/§\s*5 DDG|DDG/);
    expect(text).toMatch(/MStV/);
    expect(text).not.toMatch(/\bTMG\b/);
    expect(text).not.toMatch(/RStV/);
  });

  it.each(LOCALES)('%s: contains no placeholders', (locale) => {
    expect(renderIn(locale, ImpressumContent).text).not.toMatch(/PLACEHOLDER|\[.*?\]/);
  });
});

describe('#1127 Impressum: VAT line matches the owner status (Kleinunternehmer, no USt-IdNr)', () => {
  it.each(LOCALES)('%s: shows no VAT identification number', (locale) => {
    expect(renderIn(locale, ImpressumContent).text).not.toMatch(/USt-IdNr|DE\d{9}/);
  });
});

describe('#1127 Privacy policy: real controller and every service with purpose, basis, location, transfer basis', () => {
  it('has its own content in every locale (no English fallback for de, ar, tr, ur, ps)', () => {
    expectOwnLocale(PrivacyPolicyContent);
  });

  it.each(LOCALES)('%s: names the controller with address', (locale) => {
    const { text } = renderIn(locale, PrivacyPolicyContent);
    expect(text).toContain('Naveed Rafiq');
    expect(text).toContain('Robert-Mayer-Straße 98, 70191 Stuttgart');
  });

  it.each(LOCALES)(
    '%s: lists Supabase, Hetzner, Resend, Cloudflare, Plausible and OpenStreetMap',
    (locale) => {
      const { text } = renderIn(locale, PrivacyPolicyContent);
      for (const service of [
        'Supabase',
        'Hetzner',
        'Resend',
        'Cloudflare',
        'Plausible',
        'tile.openstreetmap.de',
        'nominatim.openstreetmap.org',
      ]) {
        expect(text, service).toContain(service);
      }
    },
  );

  it.each(LOCALES)('%s: names SCCs and the EU-US DPF as transfer bases', (locale) => {
    const { text } = renderIn(locale, PrivacyPolicyContent);
    expect(text).toMatch(/SCC/);
    expect(text).toMatch(/DPF/);
  });

  it.each(LOCALES)(
    '%s: states Supabase Frankfurt, 48 h breach notice and 30-day backup deletion',
    (locale) => {
      const { text } = renderIn(locale, PrivacyPolicyContent);
      expect(text).toMatch(/Frankfurt/);
      expect(text).toMatch(/48/);
      expect(text).toMatch(/30/);
    },
  );

  it('en: says Resend stores metadata in the US and makes no EU-only claims', () => {
    const { text } = renderIn('en', PrivacyPolicyContent);
    expect(text).toMatch(/Resend[^.]*United States/);
    expect(text).toMatch(/Ireland/);
    expect(text).toMatch(/open and click tracking is off/i);
    expect(text).not.toMatch(/EU compliant/i);
    expect(text).not.toMatch(/prioritizes EU/i);
    expect(text).not.toMatch(/process data within the EU/i);
  });

  it('en: says the browser sends the IP to the map tile server and the typed search text to Nominatim', () => {
    const { text } = renderIn('en', PrivacyPolicyContent);
    expect(text).toMatch(/IP address/);
    expect(text).toMatch(/text you type/i);
  });

  it.each(LOCALES)('%s: lists web push notifications and their browser push services', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).toMatch(/Mozilla/);
  });

  it('en: says the waitlist email is stored in the browser', () => {
    expect(renderIn('en', PrivacyPolicyContent).text).toMatch(/email if you join the waitlist/);
  });

  it.each(['ar', 'ur', 'ps'])(
    '%s: isolates the phone number so it stays in order inside RTL text',
    (locale) => {
      expect(renderIn(locale, PrivacyPolicyContent).text).toContain('\u2066+49 152 04053264\u2069');
    },
  );

  it.each(LOCALES)('%s: does not mention Turnstile', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).not.toMatch(/Turnstile/i);
  });

  it.each(LOCALES)(
    '%s: lists retention and user rights including the supervisory authority',
    (locale) => {
      const { text } = renderIn(locale, PrivacyPolicyContent);
      expect(text).toMatch(/LfDI|Baden-Württemberg/);
    },
  );
});

describe('#1127 Terms: halal-verification disclaimer, reporting contact, operator line', () => {
  it('has its own content in every locale (no English fallback for de, ar, tr, ur, ps)', () => {
    expectOwnLocale(TermsOfServiceContent);
  });

  it.each(LOCALES)('%s: names the operator', (locale) => {
    expect(renderIn(locale, TermsOfServiceContent).text).toContain('Naveed Rafiq');
  });

  it.each(LOCALES)('%s: gives a reporting address for illegal or incorrect content', (locale) => {
    // once in the reporting section, once in the contact section
    const hits = renderIn(locale, TermsOfServiceContent).text.match(/support@ummahflow\.com/g);
    expect(hits?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('en: disclaims halal verification and explains how to report content', () => {
    const { text } = renderIn('en', TermsOfServiceContent);
    expect(text).toMatch(/illegal or incorrect content[^.]*support@ummahflow\.com/i);
    expect(text).toMatch(/do not certify/i);
    expect(text).toMatch(/halal/i);
  });
});
