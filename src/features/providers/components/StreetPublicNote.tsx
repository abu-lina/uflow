'use client';

import { useLanguage } from '@/providers/LanguageProvider';

/**
 * #1330: addresses are always public; this note sits under every street field.
 * Point the street input at it with `aria-describedby={id}`.
 */
export function StreetPublicNote({ id }: { id: string }) {
  const { t } = useLanguage();
  return (
    <p className="px-3 text-xs text-gray-500 rtl:text-sm" id={id}>
      {t('common.streetPublicNote')}
    </p>
  );
}
