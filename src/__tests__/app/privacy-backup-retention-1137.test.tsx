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

function policyText(locale: Locale) {
  lang.current = locale;
  return render(<PrivacyPolicyContent />).container.textContent ?? '';
}

afterEach(() => cleanup());

// Localized phrases, written out by hand so a locale that falls back to English fails.
const PHRASES: Record<
  Locale,
  {
    nightly: string;
    kept14Days: string;
    germany: string;
    encrypted: string;
    keyOffline: string;
    liveAtOnce: string;
    deletedFromBackups: string;
    removedPhotos: string;
  }
> = {
  en: {
    nightly:
      'every night we back up the database and the photos of listed businesses and initiatives',
    kept14Days: 'We normally keep each backup for 14 days',
    germany: 'our own server at Hetzner in Nuremberg, Germany',
    encrypted: 'database backups are encrypted before they are saved',
    keyOffline: 'kept offline, not on the server',
    liveAtOnce: 'it leaves the live database at once',
    deletedFromBackups:
      'It disappears from backups once the last backup that contains it is deleted, normally after 14 days',
    removedPhotos:
      'Photos removed from the service normally stay in the backup for 14 more days after removal',
  },
  de: {
    nightly:
      'Jede Nacht sichern wir die Datenbank und die Fotos der eingetragenen Betriebe und Initiativen',
    kept14Days: 'Jede Sicherung bewahren wir in der Regel 14 Tage auf',
    germany: 'unserem eigenen Server bei Hetzner in Nürnberg, Deutschland',
    encrypted: 'Datenbanksicherungen werden verschlüsselt, bevor sie gespeichert werden',
    keyOffline: 'offline aufbewahrt, nicht auf dem Server',
    liveAtOnce: 'werden diese sofort aus der Live-Datenbank entfernt',
    deletedFromBackups:
      'Aus den Sicherungen verschwinden diese, sobald die letzte Sicherung gelöscht ist',
    removedPhotos: 'bleiben in der Regel noch 14 Tage nach dem Entfernen in der Sicherung',
  },
  ar: {
    nightly: 'كل ليلة ننسخ قاعدة البيانات وصور الأنشطة والمبادرات المدرجة',
    kept14Days: 'نحتفظ عادةً بكل نسخة احتياطية 14 يومًا',
    germany: 'خادمنا الخاص لدى Hetzner في نورنبرغ، ألمانيا',
    encrypted: 'تُشفَّر النسخ الاحتياطية لقاعدة البيانات قبل حفظها',
    keyOffline: 'دون اتصال بالإنترنت، وليس على الخادم',
    liveAtOnce: 'تُزال فورًا من قاعدة البيانات الحية',
    deletedFromBackups: 'تختفي من النسخ الاحتياطية عند حذف آخر نسخة تحتويها',
    removedPhotos: 'تبقى عادةً في النسخة الاحتياطية 14 يومًا أخرى بعد إزالتها',
  },
  tr: {
    nightly: 'Her gece veritabanını ve listelenen işletme ve girişimlerin fotoğraflarını',
    kept14Days: 'Her yedeği genellikle 14 gün saklar',
    germany: "Almanya'nın Nürnberg kentinde, Hetzner'deki kendi sunucumuza",
    encrypted: 'Veritabanı yedekleri kaydedilmeden önce şifrelenir',
    keyOffline: 'sunucuda değil, çevrimdışı saklanır',
    liveAtOnce: 'canlı veritabanından hemen kaldırılır',
    deletedFromBackups: 'onları içeren son yedek silindiğinde',
    removedPhotos: 'kaldırıldıktan sonra genellikle 14 gün daha yedekte kalır',
  },
  ur: {
    nightly: 'ہم ہر رات ڈیٹا بیس اور درج کاروباروں اور اقدامات کی تصاویر',
    kept14Days: 'ہر بیک اپ عام طور پر 14 دن رکھا جاتا ہے',
    germany: 'جرمنی کے شہر نیورمبرگ میں Hetzner پر اپنے سرور',
    encrypted: 'ڈیٹا بیس کے بیک اپ محفوظ کرنے سے پہلے انکرپٹ کیے جاتے ہیں',
    keyOffline: 'آف لائن رکھی جاتی ہے، سرور پر نہیں',
    liveAtOnce: 'لائیو ڈیٹا بیس سے فوراً ہٹا دیا جاتا ہے',
    deletedFromBackups: 'بیک اپ سے اس وقت ختم ہو جاتا ہے جب اسے رکھنے والا آخری بیک اپ حذف ہو جائے',
    removedPhotos: 'عام طور پر مزید 14 دن بیک اپ میں رہتی ہیں',
  },
  ps: {
    nightly: 'هره شپه موږ ډیټابیس او د لیست شویو کاروبارونو او نوښتونو انځورونه',
    kept14Days: 'هر بیک اپ معمولاً 14 ورځې ساتو',
    germany: 'په آلمان کې د نورنبرګ ښار کې د Hetzner پر خپل سرور',
    encrypted: 'د ډیټابیس بیک اپونه له ساتلو مخکې رمزي کېږي',
    keyOffline: 'آفلاین ساتل کېږي، نه پر سرور',
    liveAtOnce: 'سمدستي له ژوندي ډیټابیس څخه لرې کېږي',
    deletedFromBackups: 'له بیک اپونو څخه هغه وخت ورکېږي',
    removedPhotos: 'معمولاً نور 14 ورځې په بیک اپ کې پاتې کېږي',
  },
};

describe('#1137 Privacy policy states the nightly encrypted backup, 14-day retention, location and deletion from backups', () => {
  it.each(LOCALES)('%s: says data is backed up nightly in encrypted form', (locale) => {
    const text = policyText(locale);
    expect(text).toContain(PHRASES[locale].nightly);
    expect(text).toContain(PHRASES[locale].encrypted);
  });

  it.each(LOCALES)(
    '%s: says the key to read backups is kept offline, not on the server',
    (locale) => {
      expect(policyText(locale)).toContain(PHRASES[locale].keyOffline);
    },
  );

  it.each(LOCALES)('%s: says backups are kept 14 days', (locale) => {
    expect(policyText(locale)).toContain(PHRASES[locale].kept14Days);
  });

  it.each(LOCALES)(
    "%s: says backups are stored on the operator's own server in Germany",
    (locale) => {
      expect(policyText(locale)).toContain(PHRASES[locale].germany);
    },
  );

  it.each(LOCALES)(
    '%s: says deleted data disappears from backups within the retention period',
    (locale) => {
      expect(policyText(locale)).toContain(PHRASES[locale].deletedFromBackups);
      expect(policyText(locale)).toContain(PHRASES[locale].liveAtOnce);
    },
  );

  it.each(LOCALES)(
    '%s: says removed photos stay 14 days in the backup before final removal',
    (locale) => {
      expect(policyText(locale)).toContain(PHRASES[locale].removedPhotos);
    },
  );
});

describe('#1137 Wording claims nothing the backup script does not do', () => {
  it.each(LOCALES)(
    '%s: names no backup tool, no scraping provider and no 30-day retention',
    (locale) => {
      const text = policyText(locale);
      expect(text).not.toMatch(/pg_dump|rclone|\bage\b|Apify/i);
      expect(text).not.toMatch(/\b30\b/);
    },
  );

  it('en: does not claim the image copy is encrypted', () => {
    expect(policyText('en')).not.toMatch(/photos are encrypted|encrypted photos/i);
  });
});
