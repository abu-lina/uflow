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

type Phrases = {
  plausible: string;
  contactButtons: string;
  signupButtons: string;
  profileCompleted: string;
  pageItHappenedOn: string;
  city: string;
  unlinked: string;
  legalBasis: string;
};

// Hand-written per locale, so a locale that falls back to English fails.
const PHRASES: Record<Locale, Phrases> = {
  en: {
    plausible: 'Plausible (visitor statistics)',
    contactButtons: 'the call, website and Instagram buttons on a provider',
    signupButtons: 'the sign-up buttons on the start page',
    profileCompleted: 'how often a provider profile is completed',
    pageItHappenedOn: 'the page it happened on',
    city: "the provider's city",
    unlinked: 'None of this is linked to a person',
    legalBasis: 'Legal basis: Art. 6(1)(f) GDPR',
  },
  de: {
    plausible: 'Plausible (Besucherstatistik)',
    contactButtons: 'Anruf-, Website- und Instagram-Schaltfläche bei einem Anbieter',
    signupButtons: 'die Registrierungs-Schaltflächen auf der Startseite',
    profileCompleted: 'wie oft ein Anbieterprofil vervollständigt wird',
    pageItHappenedOn: 'mit der Seite erfasst, auf der sie stattfand',
    city: 'Stadt des Anbieters',
    unlinked: 'Nichts davon wird mit einer Person verknüpft',
    legalBasis: 'Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO',
  },
  ar: {
    plausible: 'Plausible (إحصاءات الزوار)',
    contactButtons: 'أزرار الاتصال والموقع الإلكتروني وإنستغرام لدى مزوّد الخدمة',
    signupButtons: 'أزرار التسجيل في الصفحة الرئيسية',
    profileCompleted: 'عدد مرات إكمال ملف مزوّد الخدمة',
    pageItHappenedOn: 'مع الصفحة التي حدث فيها',
    city: 'ومدينة المزوّد',
    unlinked: 'لا شيء من ذلك يُربط بشخص',
    legalBasis: 'الأساس القانوني: المادة 6(1)(f) من GDPR',
  },
  tr: {
    plausible: 'Plausible (ziyaretçi istatistikleri)',
    contactButtons: 'arama, web sitesi ve Instagram düğmeleri',
    signupButtons: 'başlangıç sayfasındaki kayıt düğmeleri',
    profileCompleted: 'bir sağlayıcı profilinin kaç kez tamamlandığını',
    pageItHappenedOn: 'gerçekleştiği sayfayla',
    city: 'sağlayıcının şehri',
    unlinked: 'Bunların hiçbiri bir kişiyle ilişkilendirilmez',
    legalBasis: 'Hukuki dayanak: GDPR Madde 6(1)(f)',
  },
  ur: {
    plausible: 'Plausible (وزیٹر کے اعداد و شمار)',
    contactButtons: 'کال، ویب سائٹ اور انسٹاگرام کے بٹن',
    signupButtons: 'سائن اپ کے بٹن',
    profileCompleted: 'پروفائل کتنی بار مکمل کیا گیا',
    pageItHappenedOn: 'اس صفحے کے ساتھ درج ہوتی ہے جہاں وہ ہوئی',
    city: 'فراہم کنندہ کے شہر',
    unlinked: 'ان میں سے کچھ بھی کسی شخص سے منسلک نہیں کیا جاتا',
    legalBasis: 'قانونی بنیاد: GDPR آرٹیکل 6(1)(f)',
  },
  ps: {
    plausible: 'Plausible (د لیدونکو احصایې)',
    contactButtons: 'د زنګ، ویب پاڼې او انسټاګرام تڼۍ',
    signupButtons: 'د نوم لیکنې تڼۍ',
    profileCompleted: 'د یو ورکوونکي پروفایل څو ځله بشپړ شوی',
    pageItHappenedOn: 'هغې پاڼې سره ثبتېږي چې پکې پېښه شوې',
    city: 'د ورکوونکي ښار',
    unlinked: 'له دې څخه هېڅ یو له کوم کس سره نه تړل کېږي',
    legalBasis: 'قانوني بنسټ: د GDPR 6(1)(f) ماده',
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

describe('#1236 Plausible entry names every anonymous count the site sends', () => {
  it.each(LOCALES)(
    '%s: the entry names the contact buttons, sign-up buttons and completed provider profiles',
    (locale) => {
      const bullet = plausibleBullet(locale);
      expect(bullet).not.toBe('');
      expect(bullet).toContain(PHRASES[locale].contactButtons);
      expect(bullet).toContain(PHRASES[locale].signupButtons);
      expect(bullet).toContain(PHRASES[locale].profileCompleted);
    },
  );

  it.each(LOCALES)('%s: the cookie, IP address and profile claims are unchanged', (locale) => {
    expect(plausibleBullet(locale)).toContain(UNCHANGED_CLAIMS[locale]);
  });

  it.each(LOCALES)(
    '%s: the entry says each count carries the page, the provider city, and is unlinked',
    (locale) => {
      const bullet = plausibleBullet(locale);
      expect(bullet).toContain(PHRASES[locale].pageItHappenedOn);
      expect(bullet).toContain(PHRASES[locale].city);
      expect(bullet).toContain(PHRASES[locale].unlinked);
    },
  );

  it.each(LOCALES)('%s: the legal-basis sentence is still in the Plausible entry', (locale) => {
    expect(plausibleBullet(locale)).toContain(PHRASES[locale].legalBasis);
  });

  it.each(LOCALES)('%s: names no Google and no provider id', (locale) => {
    const bullet = plausibleBullet(locale);
    expect(bullet).not.toMatch(/Google/i);
    expect(bullet).not.toMatch(/provider id|provider_id|Anbieter-ID/i);
  });

  it.each(['en', 'de'] as const)('%s: nothing calls the list exhaustive with "only"', (locale) => {
    expect(plausibleBullet(locale)).not.toMatch(
      /only counts|totals only|nur Besuche|nur anonyme|zählt nur/i,
    );
  });
});
