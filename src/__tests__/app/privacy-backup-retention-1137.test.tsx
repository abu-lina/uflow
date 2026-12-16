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

// Hand-written localized phrases, so a locale that falls back to English fails.
type Phrases = {
  retentionHeading: string;
  backupsLabel: string;
  encryptionLabel: string;
  deletedLabel: string;
  kept14Days: string;
  nuremberg: string;
  failedNight: string;
  keptSeparately: string;
  databaseBackups: string;
  photos: string;
  deletedWithin14Days: string;
  processorBackups: string;
  backupPurpose: string;
};

const PHRASES: Record<Locale, Phrases> = {
  en: {
    retentionHeading: 'How long we keep data',
    backupsLabel: 'Backups',
    encryptionLabel: 'Encryption',
    deletedLabel: 'Deleted data in backups',
    kept14Days: 'We normally keep each backup for 14 days',
    nuremberg: 'Nuremberg',
    failedNight: 'If a nightly backup fails, older backups are kept until the next successful run',
    keptSeparately: 'kept separately from the server and is never stored on it',
    databaseBackups: 'database backups are encrypted',
    photos: 'photo',
    deletedWithin14Days: 'normally after 14 days',
    processorBackups: 'our backups are stored on our server in Nuremberg, Germany',
    backupPurpose:
      'Keep backups so the service stays available and secure and can be restored after errors',
  },
  de: {
    retentionHeading: 'Wie lange wir Daten speichern',
    backupsLabel: 'Sicherungen',
    encryptionLabel: 'Verschlüsselung',
    deletedLabel: 'Gelöschte Daten in Sicherungen',
    kept14Days: 'Jede Sicherung bewahren wir in der Regel 14 Tage auf',
    nuremberg: 'Nürnberg',
    failedNight:
      'Schlägt eine nächtliche Sicherung fehl, bleiben ältere Sicherungen bis zum nächsten erfolgreichen Lauf erhalten',
    keptSeparately: 'getrennt vom Server aufbewahrt und nie auf ihm gespeichert',
    databaseBackups: 'Datenbanksicherungen werden verschlüsselt',
    photos: 'Foto',
    deletedWithin14Days: 'in der Regel nach 14 Tagen',
    processorBackups: 'Unsere Sicherungen liegen auf unserem Server in Nürnberg, Deutschland',
    backupPurpose:
      'Sicherungen anzulegen, damit der Dienst verfügbar und sicher bleibt und nach Fehlern wiederhergestellt werden kann',
  },
  ar: {
    retentionHeading: 'مدة الاحتفاظ بالبيانات',
    backupsLabel: 'النسخ الاحتياطية',
    encryptionLabel: 'التشفير',
    deletedLabel: 'البيانات المحذوفة في النسخ الاحتياطية',
    kept14Days: 'نحتفظ عادةً بكل نسخة احتياطية 14 يومًا',
    nuremberg: 'نورنبرغ',
    failedNight: 'إذا فشلت نسخة احتياطية ليلية، نحتفظ بالنسخ الأقدم حتى أول تشغيل ناجح تالٍ',
    keptSeparately: 'منفصلًا عن الخادم ولا يُخزَّن عليه أبدًا',
    databaseBackups: 'تُشفَّر النسخ الاحتياطية لقاعدة البيانات',
    photos: 'صور',
    deletedWithin14Days: 'عادةً بعد 14 يومًا',
    processorBackups: 'تُخزَّن نسخنا الاحتياطية على خادمنا في نورنبرغ، ألمانيا',
    backupPurpose: 'الاحتفاظ بنسخ احتياطية لتبقى الخدمة متاحة وآمنة ويمكن استعادتها بعد الأخطاء',
  },
  tr: {
    retentionHeading: 'Verileri ne kadar saklıyoruz',
    backupsLabel: 'Yedekler',
    encryptionLabel: 'Şifreleme',
    deletedLabel: 'Yedeklerdeki silinmiş veriler',
    kept14Days: 'Her yedeği genellikle 14 gün saklarız',
    nuremberg: 'Nürnberg',
    failedNight:
      'Gece yedeği başarısız olursa eski yedekler bir sonraki başarılı çalışmaya kadar tutulur',
    keptSeparately: 'sunucudan ayrı tutulur ve asla sunucuda saklanmaz',
    databaseBackups: 'Veritabanı yedekleri kaydedilmeden önce şifrelenir',
    photos: 'fotoğraf',
    deletedWithin14Days: 'genellikle 14 gün sonra',
    processorBackups: "Yedeklerimiz Almanya'nın Nürnberg kentindeki sunucumuzda saklanır",
    backupPurpose:
      'Hizmetin erişilebilir ve güvenli kalması ve hatalardan sonra geri yüklenebilmesi için yedek almak',
  },
  ur: {
    retentionHeading: 'ہم ڈیٹا کتنی دیر رکھتے ہیں',
    backupsLabel: 'بیک اپ',
    encryptionLabel: 'انکرپشن',
    deletedLabel: 'بیک اپ میں حذف شدہ ڈیٹا',
    kept14Days: 'ہر بیک اپ عام طور پر 14 دن رکھا جاتا ہے',
    nuremberg: 'نیورمبرگ',
    failedNight:
      'اگر رات کا بیک اپ ناکام ہو جائے تو پرانے بیک اپ اگلے کامیاب بیک اپ تک رکھے جاتے ہیں',
    keptSeparately: 'سرور سے الگ رکھی جاتی ہے اور کبھی سرور پر محفوظ نہیں کی جاتی',
    databaseBackups: 'ڈیٹا بیس کے بیک اپ محفوظ کرنے سے پہلے انکرپٹ کیے جاتے ہیں',
    photos: 'تصاویر',
    deletedWithin14Days: 'عام طور پر 14 دن بعد',
    processorBackups: 'ہمارے بیک اپ نیورمبرگ، جرمنی میں ہمارے سرور پر محفوظ ہوتے ہیں',
    backupPurpose: 'بیک اپ رکھنا تاکہ سروس دستیاب اور محفوظ رہے اور غلطیوں کے بعد بحال کی جا سکے',
  },
  ps: {
    retentionHeading: 'موږ معلومات څومره وخت ساتو',
    backupsLabel: 'بیک اپونه',
    encryptionLabel: 'رمزي کول',
    deletedLabel: 'په بیک اپونو کې ړنګ شوي معلومات',
    kept14Days: 'هر بیک اپ معمولاً 14 ورځې ساتو',
    nuremberg: 'نورنبرګ',
    failedNight: 'که د شپې بیک اپ ناکام شي، زاړه بیک اپونه تر بل بریالي بیک اپ پورې ساتل کېږي',
    keptSeparately: 'له سرور څخه جلا ساتل کېږي او هېڅکله پر سرور نه ساتل کېږي',
    databaseBackups: 'د ډیټابیس بیک اپونه له ساتلو مخکې رمزي کېږي',
    photos: 'انځور',
    deletedWithin14Days: 'معمولاً 14 ورځې وروسته',
    processorBackups: 'زموږ بیک اپونه په نورنبرګ، آلمان کې زموږ پر سرور ساتل کېږي',
    backupPurpose:
      'بیک اپونه ساتل، څو خدمت شتون ولري، خوندي پاتې شي او له تېروتنو وروسته بېرته راوګرځول شي',
  },
};

function renderPolicy(locale: Locale) {
  lang.current = locale;
  const { container } = render(<PrivacyPolicyContent />);
  return { container, text: container.textContent ?? '' };
}

// The three backup bullets, read only from the list that follows the retention heading.
function backupBullets(locale: Locale) {
  const p = PHRASES[locale];
  const { container } = renderPolicy(locale);
  const heading = Array.from(container.querySelectorAll('h2')).find(
    (h) => h.textContent?.trim() === p.retentionHeading,
  );
  let list = heading?.nextElementSibling ?? null;
  while (list && list.tagName !== 'UL') list = list.nextElementSibling;
  const items = Array.from(list?.querySelectorAll('li') ?? []).map((li) => li.textContent ?? '');
  const byLabel = (label: string) => items.find((t) => t.startsWith(`${label}:`)) ?? '';
  return {
    backups: byLabel(p.backupsLabel),
    encryption: byLabel(p.encryptionLabel),
    deleted: byLabel(p.deletedLabel),
    allRetentionItems: items,
  };
}

function bulletText(locale: Locale) {
  const { backups, encryption, deleted } = backupBullets(locale);
  return [backups, encryption, deleted].join('\n');
}

afterEach(() => cleanup());

describe('#1137 Backup bullets sit in the retention section and state what the script does', () => {
  it.each(LOCALES)(
    '%s: the backup, encryption and deletion bullets sit under the retention heading',
    (locale) => {
      const b = backupBullets(locale);
      expect(b.backups).not.toBe('');
      expect(b.encryption).not.toBe('');
      expect(b.deleted).not.toBe('');
    },
  );

  it.each(LOCALES)('%s: backups are kept 14 days on the Hetzner server in Nuremberg', (locale) => {
    const p = PHRASES[locale];
    const { backups } = backupBullets(locale);
    expect(backups).toContain(p.kept14Days);
    expect(backups).toContain('Hetzner');
    expect(backups).toContain(p.nuremberg);
  });

  it.each(LOCALES)(
    '%s: a failed night keeps older backups until the next successful run',
    (locale) => {
      expect(backupBullets(locale).backups).toContain(PHRASES[locale].failedNight);
    },
  );

  it.each(LOCALES)(
    '%s: encryption is claimed for the database backups only, key kept separately from the server',
    (locale) => {
      const p = PHRASES[locale];
      const { encryption } = backupBullets(locale);
      expect(encryption).toContain(p.databaseBackups);
      expect(encryption).toContain(p.keptSeparately);
      expect(encryption).not.toContain(p.photos);
    },
  );

  it.each(LOCALES)('%s: deleted data leaves backups normally within 14 days', (locale) => {
    expect(backupBullets(locale).deleted).toContain(PHRASES[locale].deletedWithin14Days);
  });

  it.each(LOCALES)('%s: the Hetzner processor entry names the backups in Nuremberg', (locale) => {
    expect(renderPolicy(locale).text).toContain(PHRASES[locale].processorBackups);
  });

  it.each(LOCALES)('%s: the purposes list has the backup purpose', (locale) => {
    expect(renderPolicy(locale).text).toContain(PHRASES[locale].backupPurpose);
  });

  it.each(LOCALES.filter((l) => l !== 'en'))(
    '%s: the backup bullets are not English fallback',
    (locale) => {
      const { backups, encryption, deleted } = backupBullets('en');
      cleanup();
      const own = backupBullets(locale).allRetentionItems.join('\n');
      for (const bullet of [backups, encryption, deleted]) expect(own).not.toContain(bullet);
    },
  );
});

describe('#1137 Backup bullets claim nothing the script does not do', () => {
  it.each(LOCALES)('%s: no 30-day retention and no "offline" key claim', (locale) => {
    const all = bulletText(locale);
    expect(all).not.toMatch(/\b30\b/);
    expect(all).not.toMatch(/offline|çevrimdışı|دون اتصال|آف لائن|آفلاین/i);
  });

  // Tool and vendor names are Latin script; checking them in ar, ur and ps would be trivially true.
  it.each(['en', 'de', 'tr'] as const)(
    '%s: names no backup tool and no scraping provider',
    (locale) => {
      const all = bulletText(locale);
      expect(all).not.toMatch(/pg_dump|rclone|\bage\b|Apify|Supabase/i);
    },
  );
});
