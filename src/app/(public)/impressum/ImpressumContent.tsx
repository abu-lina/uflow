'use client';

import { PageHeader } from '@/components/layout/PageHeader';
import { ScrollablePageLayout } from '@/components/layout/ScrollablePageLayout';
import { PageContent } from '@/components/layout/PageContent';
import { ContentSection } from '@/components/layout/ContentSection';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { useLanguage } from '@/providers/LanguageProvider';
import { cn } from '@/lib/utils';
import { useBackOrFallback } from '@/hooks/useBackOrFallback';
import { LEGAL_ADDRESS_LINE, LEGAL_OPERATOR } from '@/config/legalOperator';
import { ltrFor } from '@/utils/bidi';

export function ImpressumContent() {
  const goBack = useBackOrFallback('/');
  const { language } = useLanguage();

  const { name, street, city, email, phone } = LEGAL_OPERATOR;
  const ltr = ltrFor(language);

  // Impressum labels per language; operator values come from LEGAL_OPERATOR.
  const content: Record<string, Record<string, string>> = {
    en: {
      title: 'Legal Notice',
      lastUpdated: 'Last updated: December 2026',
      operator: 'Information according to § 5 DDG (German Digital Services Act)',
      name: 'Name',
      address: 'Address',
      country: 'Germany',
      contact: 'Contact',
      email: 'Email',
      phone: 'Phone',
      responsible: 'Responsible for content',
      responsibleText: 'Responsible for content according to § 18 (2) MStV:',
    },
    de: {
      title: 'Impressum',
      lastUpdated: 'Zuletzt aktualisiert: Dezember 2026',
      operator: 'Angaben gemäß § 5 DDG',
      name: 'Name',
      address: 'Adresse',
      country: 'Deutschland',
      contact: 'Kontakt',
      email: 'E-Mail',
      phone: 'Telefon',
      responsible: 'Verantwortlich für den Inhalt',
      responsibleText: 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV:',
    },
    ar: {
      title: 'البيانات القانونية',
      lastUpdated: 'آخر تحديث: ديسمبر 2026',
      operator: 'المعلومات وفقًا للمادة 5 من قانون الخدمات الرقمية الألماني (§ 5 DDG)',
      name: 'الاسم',
      address: 'العنوان',
      country: 'ألمانيا',
      contact: 'جهة الاتصال',
      email: 'البريد الإلكتروني',
      phone: 'الهاتف',
      responsible: 'المسؤول عن المحتوى',
      responsibleText:
        'المسؤول عن المحتوى وفقًا للمادة 18 فقرة 2 من معاهدة الإعلام الألمانية (§ 18 Abs. 2 MStV):',
    },
    tr: {
      title: 'Yasal Bildirim',
      lastUpdated: 'Son güncelleme: Aralık 2026',
      operator: 'Alman Dijital Hizmetler Yasası (§ 5 DDG) uyarınca bilgiler',
      name: 'İsim',
      address: 'Adres',
      country: 'Almanya',
      contact: 'İletişim',
      email: 'E-posta',
      phone: 'Telefon',
      responsible: 'İçerikten sorumlu',
      responsibleText: '§ 18 Abs. 2 MStV uyarınca içerikten sorumlu:',
    },
    ur: {
      title: 'قانونی معلومات',
      lastUpdated: 'آخری تازہ کاری: دسمبر 2026',
      operator: 'جرمن ڈیجیٹل سروسز ایکٹ کی دفعہ 5 (§ 5 DDG) کے مطابق معلومات',
      name: 'نام',
      address: 'پتہ',
      country: 'جرمنی',
      contact: 'رابطہ',
      email: 'ای میل',
      phone: 'فون',
      responsible: 'مواد کا ذمہ دار',
      responsibleText:
        'جرمن میڈیا معاہدے کی دفعہ 18 (2) (§ 18 Abs. 2 MStV) کے مطابق مواد کا ذمہ دار:',
    },
    ps: {
      title: 'حقوقي معلومات',
      lastUpdated: 'وروستی تازه کول: دسمبر 2026',
      operator: 'د آلمان د ډیجیټل خدماتو قانون د 5مې مادې (§ 5 DDG) سره سم معلومات',
      name: 'نوم',
      address: 'پته',
      country: 'آلمان',
      contact: 'اړیکه',
      email: 'برېښنالیک',
      phone: 'تلیفون',
      responsible: 'د منځپانګې مسؤل',
      responsibleText:
        'د آلمان د رسنیو تړون د 18مې مادې 2 بند (§ 18 Abs. 2 MStV) سره سم د منځپانګې مسؤل:',
    },
  };

  const langContent = content[language] || content.en;

  return (
    <ScrollablePageLayout>
      {/* Phone only: on desktop it is in the footer (DesktopFooter, #1147). */}
      <PageHeader
        className={cn(
          'md:top-[var(--desktop-header-offset)] md:z-[100] md:transition-[top] md:duration-300 [&>div]:md:max-w-full [&>div]:md:px-0',
        )}
        rightContent={<LanguageSwitcher className="ms-3 md:hidden" />}
        title={langContent.title}
        variant="back-and-title"
        onBack={goBack}
      />

      {/* md:pt-20 clears the PageHeader title row (24px + 48px + 8px) pinned under the desktop header. */}
      <PageContent
        className={cn('sm:mx-auto sm:max-w-[640px] sm:px-6 md:px-8 md:pt-20')}
        maxWidth="full"
        paddingBottom="pb-12"
        paddingX="px-6 sm:px-0"
      >
        <ContentSection>
          <div className="prose prose-sm max-w-none">
            <p className="mb-6 text-sm text-content-muted">{langContent.lastUpdated}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.operator}
            </h2>

            <div className="mb-6 space-y-4">
              <div>
                <p className="mb-1 text-base font-semibold text-content-heading">
                  {langContent.name}
                </p>
                <p className="text-base leading-6 text-content">{name}</p>
              </div>

              <div>
                <p className="mb-1 text-base font-semibold text-content-heading">
                  {langContent.address}
                </p>
                <p className="whitespace-pre-line text-base leading-6 text-content">
                  {`${ltr(street)}\n${ltr(city)}\n${langContent.country}`}
                </p>
              </div>

              <div>
                <p className="mb-2 text-base font-semibold text-content-heading">
                  {langContent.contact}
                </p>
                <div className="space-y-2">
                  <p className="text-base leading-6 text-content">
                    <span className="font-medium">{langContent.email}:</span>{' '}
                    <a
                      className="text-primary underline hover:text-primary-dark"
                      dir="ltr"
                      href={`mailto:${email}`}
                    >
                      {email}
                    </a>
                  </p>
                  <p className="text-base leading-6 text-content">
                    <span className="font-medium">{langContent.phone}:</span>{' '}
                    <a
                      className="text-primary underline hover:text-primary-dark"
                      dir="ltr"
                      href={`tel:${phone.replace(/\s/g, '')}`}
                    >
                      {phone}
                    </a>
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-1 text-base font-semibold text-content-heading">
                  {langContent.responsible}
                </p>
                <p className="text-base leading-6 text-content">
                  {langContent.responsibleText} <span className="font-medium">{name}</span>,{' '}
                  {ltr(LEGAL_ADDRESS_LINE)}
                </p>
              </div>
            </div>
          </div>
        </ContentSection>
      </PageContent>
    </ScrollablePageLayout>
  );
}
