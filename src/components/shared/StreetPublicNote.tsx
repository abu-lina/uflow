'use client';

import { useLanguage } from '@/providers/LanguageProvider';

/** #1330: addresses are always public; this note sits under every street field. */
export function StreetPublicNote({ className }: { className?: string }) {
  const { t } = useLanguage();
  return (
    <p className={className ?? 'px-3 text-xs text-content-muted'}>{t('common.streetPublicNote')}</p>
  );
}
