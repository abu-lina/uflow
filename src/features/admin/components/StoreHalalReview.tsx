'use client';

import { useId, type ReactNode } from 'react';
import { Icon } from '@iconify/react';

import { useLanguage } from '@/providers/LanguageProvider';
import { normalizeWebsiteUrl } from '@/utils/navigationUtils';
import type { UnmetAnswers } from '@/features/admin/utils/storeHalal';

/** #1319: "Can't approve yet:" and each blocking store question with "No" or "Unanswered". */
export function StoreGateList({
  denied,
  unanswered,
  children,
}: UnmetAnswers & { children?: ReactNode }) {
  const { t } = useLanguage();
  const headingId = useId();
  const items = [
    ...denied.map((q) => ({ q, answerKey: 'halal.attestation.answer.no' })),
    ...unanswered.map((q) => ({ q, answerKey: 'adminStoreHalal.answer.unanswered' })),
  ];
  if (items.length === 0) return null;
  return (
    <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
      <p className="text-sm font-semibold text-red-800" id={headingId}>
        {t('adminStoreHalal.cantApprove')}
      </p>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-1">
        {items.map(({ q, answerKey }) => (
          <li key={q} className="flex gap-2 text-xs text-red-700">
            <span className="shrink-0 font-semibold">{t(answerKey)}</span>
            <span>{t(`adminStoreHalal.q.${q}`)}</span>
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

/** Owner-written: encode what could add ?cc=/&body= or another recipient, keep @ readable for mail apps. */
export const mailtoAddress = (email: string) =>
  email.trim().replace(/[%?&#,;\s]/g, (c) => encodeURIComponent(c));

/** Digits only, with a leading + kept, so a dialer gets a clean number. */
export const telNumber = (phone: string) =>
  (phone.trim().startsWith('+') ? '+' : '') + phone.replace(/\D/g, '');

interface StoreContacts {
  email: string | null;
  phone: string | null;
  website: string | null;
}

/** #1319: approved store with store_rules_checked_at NULL — ask the owner, record the answers. */
export function StoreNotCheckedBanner({ email, phone, website }: StoreContacts) {
  const { t } = useLanguage();
  const websiteHref = normalizeWebsiteUrl(website);
  const links = [
    email && {
      href: `mailto:${mailtoAddress(email)}`,
      label: email,
      icon: 'material-symbols:mail-outline',
    },
    phone && {
      href: `tel:${telNumber(phone)}`,
      label: phone,
      icon: 'material-symbols:call-outline',
    },
    websiteHref && {
      href: websiteHref,
      label: website as string,
      icon: 'material-symbols:language',
      external: true,
    },
  ].filter(Boolean) as { href: string; label: string; icon: string; external?: boolean }[];

  return (
    <section
      aria-label={t('adminStoreHalal.notChecked')}
      className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3"
    >
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden="true"
          className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600"
          icon="material-symbols:warning-outline"
        />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm font-semibold text-amber-900">{t('adminStoreHalal.notChecked')}</p>
          <p className="text-xs leading-relaxed text-amber-800">
            {t('adminStoreHalal.notCheckedBody')}
          </p>
          {links.length === 0 ? (
            <p className="text-xs text-amber-800">{t('adminStoreHalal.noContact')}</p>
          ) : (
            <ul className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-4">
              {links.map((link) => (
                <li key={link.href}>
                  <a
                    className="inline-flex min-h-11 items-center gap-2 break-words text-sm text-primary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    dir="ltr"
                    href={link.href}
                    {...(link.external ? { rel: 'noopener noreferrer', target: '_blank' } : {})}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 flex-shrink-0" icon={link.icon} />
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/** #1319: in the Halal certificate section: "uploaded · View" plus a note that it isn't needed. */
export function StoreCertificateUploaded({ providerId }: { providerId: string }) {
  const { t } = useLanguage();
  return (
    <div className="flex flex-col gap-1 px-3">
      <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-content-heading">
        <Icon
          aria-hidden="true"
          className="h-4 w-4 text-primary"
          icon="material-symbols:verified-outline"
        />
        <span>{t('adminStoreHalal.certificateUploaded')}</span>
        <span aria-hidden="true">·</span>
        <a
          className="text-primary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          href={`/api/providers/${providerId}/certificate`}
          rel="noopener noreferrer"
          target="_blank"
        >
          {t('adminStoreHalal.viewCertificate')}
        </a>
      </p>
      <p className="text-xs text-content-muted">{t('adminStoreHalal.certificateOptional')}</p>
    </div>
  );
}
