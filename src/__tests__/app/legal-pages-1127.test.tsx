// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LEGAL_ADDRESS_LINE, LEGAL_OPERATOR } from '@/config/legalOperator';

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
type Locale = (typeof LOCALES)[number];
const { name, street, city, email, phone } = LEGAL_OPERATOR;

function renderIn(locale: string, Page: ComponentType) {
  lang.current = locale;
  const { container } = render(<Page />);
  return { container, text: container.textContent ?? '' };
}

afterEach(() => cleanup());

// Every English heading, paragraph and list item of 40+ characters must be absent
// from the other locales, so a locale that falls back to English body text fails.
function expectNoEnglishBody(Page: ComponentType) {
  const { container } = renderIn('en', Page);
  const enBlocks = Array.from(container.querySelectorAll('h2, p, li'))
    .map((el) => el.textContent?.trim() ?? '')
    .filter((t) => t.length >= 40);
  cleanup();
  expect(enBlocks.length).toBeGreaterThanOrEqual(3);
  for (const locale of LOCALES.filter((l) => l !== 'en')) {
    const { text } = renderIn(locale, Page);
    for (const block of enBlocks) {
      expect(text, `${locale} contains English text: ${block}`).not.toContain(block);
    }
    cleanup();
  }
}

const IMPRESSUM_LAW: Record<Locale, { ddg: string; mstv: string }> = {
  en: { ddg: '§ 5 DDG', mstv: '§ 18 (2) MStV' },
  de: { ddg: 'Angaben gemäß § 5 DDG', mstv: 'nach § 18 Abs. 2 MStV' },
  ar: { ddg: '(§ 5 DDG)', mstv: '(§ 18 Abs. 2 MStV)' },
  tr: { ddg: '(§ 5 DDG)', mstv: '§ 18 Abs. 2 MStV uyarınca' },
  ur: { ddg: '(§ 5 DDG)', mstv: '(§ 18 Abs. 2 MStV)' },
  ps: { ddg: '(§ 5 DDG)', mstv: '(§ 18 Abs. 2 MStV)' },
};

describe('#1127 Impressum: operator is the owner as an individual, all six locales, DDG/MStV, no placeholders', () => {
  it('has its own body text in every locale (no English fallback)', () => {
    expectNoEnglishBody(ImpressumContent);
  });

  it.each(LOCALES)('%s: names the operator with full name, address, email and phone', (locale) => {
    const { text } = renderIn(locale, ImpressumContent);
    for (const value of [name, street, city, email, phone]) expect(text).toContain(value);
  });

  it.each(LOCALES)('%s: cites DDG § 5 and MStV § 18, not TMG or RStV', (locale) => {
    const { text } = renderIn(locale, ImpressumContent);
    expect(text).toContain(IMPRESSUM_LAW[locale].ddg);
    expect(text).toContain(IMPRESSUM_LAW[locale].mstv);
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

const PRIVACY: Record<
  Locale,
  { frankfurt: string; breach: string; resendUs: string; nominatim: string; forbidden: string[] }
> = {
  en: {
    frankfurt: 'stored in the EU (Frankfurt, Germany)',
    breach: 'about a data breach within 48 hours',
    resendUs: 'Resend stores email metadata, logs and API records in the United States',
    nominatim: 'your browser sends your IP address and the text you type to this server',
    forbidden: ['EU compliant', 'prioritizes EU'],
  },
  de: {
    frankfurt: 'in der EU gespeichert (Frankfurt, Deutschland)',
    breach: 'Datenpanne innerhalb von 48 Stunden',
    resendUs: 'Resend speichert E-Mail-Metadaten, Protokolle und API-Daten in den USA',
    nominatim: 'sendet Ihr Browser Ihre IP-Adresse und den eingegebenen Text an diesen Server',
    forbidden: ['DSGVO-konform', 'priorisiert EU'],
  },
  ar: {
    frankfurt: 'في الاتحاد الأوروبي (Frankfurt، ألمانيا)',
    breach: 'بأي خرق للبيانات خلال 48 ساعة',
    resendUs: 'Resend تخزن بيانات الرسائل الوصفية والسجلات وسجلات API في الولايات المتحدة',
    nominatim: 'يرسل متصفحك عنوان IP الخاص بك والنص الذي تكتبه إلى هذا الخادم',
    forbidden: ['متوافق مع GDPR', 'يُفضل مراكز بيانات'],
  },
  tr: {
    frankfurt: "AB'de saklanır (Frankfurt, Almanya)",
    breach: 'veri ihlalini bize 48 saat içinde',
    resendUs: "Resend e-posta meta verilerini, kayıtları ve API kayıtlarını ABD'de saklar",
    nominatim: 'tarayıcınız IP adresinizi ve yazdığınız metni bu sunucuya gönderir',
    forbidden: ['GDPR uyumlu', 'önceliklendirir'],
  },
  ur: {
    frankfurt: 'یورپی یونین میں (Frankfurt، جرمنی)',
    breach: 'ہمیں 48 گھنٹوں کے اندر',
    resendUs: 'Resend ای میل میٹا ڈیٹا، لاگز اور API ریکارڈز امریکہ میں محفوظ کرتی ہے',
    nominatim: 'آپ کا براؤزر آپ کا IP ایڈریس اور آپ کا لکھا ہوا متن اس سرور کو بھیجتا ہے',
    forbidden: ['GDPR کے مطابق', 'ڈیٹا سینٹرز کو ترجیح'],
  },
  ps: {
    frankfurt: 'په اروپايي اتحادیه کې (Frankfurt، آلمان)',
    breach: 'موږ ته په 48 ساعتونو کې',
    resendUs: 'Resend د برېښنالیک میټاډیټا، لاګونه او د API ریکارډونه په امریکا کې ساتي',
    nominatim: 'ستاسو براوزر ستاسو IP پته او هغه متن چې تاسو یې لیکئ دې سرور ته لېږي',
    forbidden: ['له GDPR سره سم', 'ډیټا مرکزونو ته لومړیتوب'],
  },
};

describe('#1127 Privacy policy: real controller and every service with purpose, basis, location, transfer basis', () => {
  it('has its own body text in every locale (no English fallback)', () => {
    expectNoEnglishBody(PrivacyPolicyContent);
  });

  it.each(LOCALES)('%s: names the controller with address', (locale) => {
    const { text } = renderIn(locale, PrivacyPolicyContent);
    expect(text).toContain(name);
    expect(text).toContain(LEGAL_ADDRESS_LINE);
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
    expect(text).toContain('(SCC');
    expect(text).toContain('(DPF)');
  });

  it.each(LOCALES)(
    '%s: states Supabase stores data in Frankfurt with a 48 h breach notice',
    (locale) => {
      const { text } = renderIn(locale, PrivacyPolicyContent);
      expect(text).toContain(PRIVACY[locale].frankfurt);
      expect(text).toContain(PRIVACY[locale].breach);
    },
  );

  it.each(LOCALES)('%s: says Resend stores email metadata in the US', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).toContain(PRIVACY[locale].resendUs);
  });

  it.each(LOCALES)('%s: makes no "EU compliant" or "prioritizes EU" claims', (locale) => {
    const { text } = renderIn(locale, PrivacyPolicyContent);
    expect(text).not.toMatch(/EU compliant|GDPR compliant|prioritizes EU/i);
    for (const phrase of PRIVACY[locale].forbidden) expect(text).not.toContain(phrase);
  });

  it.each(LOCALES)('%s: says the browser sends the IP and typed text to Nominatim', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).toContain(PRIVACY[locale].nominatim);
  });

  it('en: says open and click tracking is off', () => {
    expect(renderIn('en', PrivacyPolicyContent).text).toMatch(/open and click tracking is off/i);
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
      expect(renderIn(locale, PrivacyPolicyContent).text).toContain(`\u2066${phone}\u2069`);
    },
  );

  it.each(LOCALES)('%s: does not mention Turnstile', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).not.toMatch(/Turnstile/i);
  });

  it.each(LOCALES)('%s: names the supervisory authority', (locale) => {
    expect(renderIn(locale, PrivacyPolicyContent).text).toContain('LfDI Baden-Württemberg');
  });
});

describe('#1127 Terms: halal-verification disclaimer, reporting contact, operator line', () => {
  it('has its own body text in every locale (no English fallback)', () => {
    expectNoEnglishBody(TermsOfServiceContent);
  });

  it.each(LOCALES)('%s: names the operator', (locale) => {
    expect(renderIn(locale, TermsOfServiceContent).text).toContain(name);
  });

  it.each(LOCALES)('%s: gives a reporting address for illegal or incorrect content', (locale) => {
    // once in the reporting section, once in the contact section
    const hits = renderIn(locale, TermsOfServiceContent).text.split(email).length - 1;
    expect(hits).toBeGreaterThanOrEqual(2);
  });

  it('en: disclaims halal verification and explains how to report content', () => {
    const { text } = renderIn('en', TermsOfServiceContent);
    expect(text).toMatch(/illegal or incorrect content[^.]*support@ummahflow\.com/i);
    expect(text).toMatch(/do not certify/i);
    expect(text).toMatch(/halal/i);
  });
});
