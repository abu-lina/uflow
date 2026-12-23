// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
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

import { PrivacyPolicyContent } from '@/app/(public)/privacy-policy/PrivacyPolicyContent';

const LOCALES = ['en', 'de', 'ar', 'tr', 'ur', 'ps'] as const;
type Locale = (typeof LOCALES)[number];

// Hand-written per locale, so a locale that falls back to English fails.
const PHRASES: Record<
  Locale,
  { plausible: string; clicks: string; city: string; unlinked: string }
> = {
  en: {
    plausible: 'Plausible (visitor statistics)',
    clicks: 'how often the call, website and Instagram buttons on a provider are pressed',
    city: "the provider's city",
    unlinked: 'None of this is linked to a person',
  },
  de: {
    plausible: 'Plausible (Besucherstatistik)',
    clicks:
      'wie oft die Schaltflächen für Anruf, Website und Instagram bei einem Anbieter gedrückt werden',
    city: 'Stadt des Anbieters',
    unlinked: 'Nichts davon wird mit einer Person verknüpft',
  },
  ar: {
    plausible: 'Plausible (إحصاءات الزوار)',
    clicks: 'عدد مرات الضغط على أزرار الاتصال والموقع الإلكتروني وإنستغرام',
    city: 'مدينة المزوّد',
    unlinked: 'لا شيء من ذلك يُربط بشخص',
  },
  tr: {
    plausible: 'Plausible (ziyaretçi istatistikleri)',
    clicks: 'arama, web sitesi ve Instagram düğmelerine kaç kez basıldığını',
    city: 'sağlayıcının şehri',
    unlinked: 'Bunların hiçbiri bir kişiyle ilişkilendirilmez',
  },
  ur: {
    plausible: 'Plausible (وزیٹر کے اعداد و شمار)',
    clicks: 'کال، ویب سائٹ اور انسٹاگرام کے بٹن کتنی بار دبائے گئے',
    city: 'فراہم کنندہ کے شہر',
    unlinked: 'ان میں سے کچھ بھی کسی شخص سے منسلک نہیں کیا جاتا',
  },
  ps: {
    plausible: 'Plausible (د لیدونکو احصایې)',
    clicks: 'د زنګ، ویب پاڼې او انسټاګرام تڼۍ څو ځله فشار شوي',
    city: 'د ورکوونکي ښار',
    unlinked: 'له دې څخه هېڅ یو له کوم کس سره نه تړل کېږي',
  },
};

// The cookie, IP and profile claims that must stay as they were.
const UNCHANGED_CLAIMS: Record<Locale, string> = {
  en: 'Plausible sets no cookies, stores no IP addresses and builds no user profiles',
  de: 'Plausible setzt keine Cookies, speichert keine IP-Adressen und bildet keine Nutzerprofile',
  ar: 'لا يضع Plausible ملفات تعريف ارتباط، ولا يخزن عناوين IP، ولا ينشئ ملفات تعريف للمستخدمين',
  tr: 'Plausible çerez kullanmaz, IP adresi saklamaz ve kullanıcı profili oluşturmaz',
  ur: 'Plausible کوئی کوکیز نہیں لگاتا، IP ایڈریس محفوظ نہیں کرتا اور صارف پروفائل نہیں بناتا',
  ps: 'Plausible هېڅ کوکیز نه ږدي، IP پتې نه ساتي او د کاروونکو پروفایلونه نه جوړوي',
};

function plausibleBullet(locale: Locale) {
  lang.current = locale;
  const { container } = render(<PrivacyPolicyContent />);
  const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent ?? '');
  return items.find((t) => t.includes(PHRASES[locale].plausible)) ?? '';
}

afterEach(() => cleanup());

describe('#1236 Plausible entry names the anonymous count of contact-button clicks', () => {
  it.each(LOCALES)(
    '%s: the Plausible entry mentions anonymous counts of contact-button clicks',
    (locale) => {
      const bullet = plausibleBullet(locale);
      expect(bullet).not.toBe('');
      expect(bullet).toContain(PHRASES[locale].clicks);
    },
  );

  it.each(LOCALES)('%s: the cookie, IP address and profile claims are unchanged', (locale) => {
    expect(plausibleBullet(locale)).toContain(UNCHANGED_CLAIMS[locale]);
  });

  it.each(LOCALES)(
    '%s: the entry says what is recorded (button type, provider city) and that it is unlinked',
    (locale) => {
      const bullet = plausibleBullet(locale);
      expect(bullet).toContain(PHRASES[locale].city);
      expect(bullet).toContain(PHRASES[locale].unlinked);
    },
  );

  it.each(LOCALES)(
    '%s: the entry no longer claims it only counts visits, and names no Google',
    (locale) => {
      const bullet = plausibleBullet(locale);
      expect(bullet).not.toMatch(
        /only counts visits in total|nur Besuche insgesamt|totals only|nur anonyme|Google/i,
      );
      expect(bullet).not.toMatch(/provider id|provider_id|Anbieter-ID/i);
    },
  );
});
