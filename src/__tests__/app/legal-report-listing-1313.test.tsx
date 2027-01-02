// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LEGAL_OPERATOR } from '@/config/legalOperator';
import { ar } from '@/translations/ar';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ps } from '@/translations/ps';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';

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
import { TermsOfServiceContent } from '@/app/(public)/terms/TermsOfServiceContent';

const LOCALES = ['en', 'de', 'ar', 'tr', 'ur', 'ps'] as const;
type Locale = (typeof LOCALES)[number];
const BUTTON: Record<Locale, string> = {
  en: en.reportListing.trigger,
  de: de.reportListing.trigger,
  ar: ar.reportListing.trigger,
  tr: tr.reportListing.trigger,
  ur: ur.reportListing.trigger,
  ps: ps.reportListing.trigger,
};

// Hand-written per locale: who can report, what is stored, why, and when it is deleted.
const PRIVACY: Record<Locale, string[]> = {
  en: [
    'if you are signed in, you can report a listing',
    'your account, the listing, the reason and your note',
    'to moderate listings',
    '6 months after the report is closed',
  ],
  de: [
    'Wenn Sie angemeldet sind, können Sie einen Eintrag melden',
    'Ihr Konto, den Eintrag, den Grund und Ihre Notiz',
    'zur Moderation von Einträgen',
    '6 Monate nachdem die Meldung abgeschlossen wurde',
  ],
  ar: [
    'إذا كنت مسجلاً الدخول، يمكنك الإبلاغ عن إدراج',
    'حسابك والإدراج والسبب وملاحظتك',
    'للإشراف على الإدراجات',
    'بعد 6 أشهر من إغلاق البلاغ',
  ],
  tr: [
    'Giriş yaptıysanız bir ilanı bildirebilirsiniz',
    'hesabınızı, ilanı, nedeni ve notunuzu',
    'ilanları denetlemek için',
    'bildirim kapatıldıktan 6 ay sonra',
  ],
  ur: [
    'اگر آپ سائن اِن ہیں تو آپ کسی لسٹنگ کی رپورٹ کر سکتے ہیں',
    'آپ کا اکاؤنٹ، لسٹنگ، وجہ اور آپ کا نوٹ',
    'لسٹنگز کی نگرانی کے لیے',
    'رپورٹ بند ہونے کے 6 ماہ بعد',
  ],
  ps: [
    'که تاسو ننوتي یاست، کولی شئ د یوه لیست راپور ورکړئ',
    'ستاسو حساب، لیست، دلیل او یادښت',
    'د لیستونو د څارنې لپاره',
    'د راپور له تړل کېدو 6 میاشتې وروسته',
  ],
};

function textIn(locale: Locale, Page: ComponentType) {
  lang.current = locale;
  const { container } = render(<Page />);
  return container.textContent ?? '';
}

afterEach(() => cleanup());

describe('#1313 legal pages mention "Report this listing"', () => {
  it.each(LOCALES)(
    'privacy policy (%s): who can report, what we store, why, and when it is deleted',
    (locale) => {
      const text = textIn(locale, PrivacyPolicyContent);
      for (const phrase of PRIVACY[locale]) expect(text).toContain(phrase);
    },
  );

  it.each(LOCALES)(
    'terms (%s): name the button and keep the email address for everyone',
    (locale) => {
      const text = textIn(locale, TermsOfServiceContent);
      expect(text).toContain(BUTTON[locale]);
      expect(text).toContain(LEGAL_OPERATOR.email);
    },
  );
});
