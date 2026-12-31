'use client';

import { Icon } from '@iconify/react';

import { useLanguage } from '@/providers/LanguageProvider';

/** Stands in for the address of a delivery-only venue (#953, #1369); plain text, not a control. */
export function DeliveryOnlyLabel({
  city,
  cityClassName = 'font-inter text-xs font-normal text-uFlowText2 sm:text-sm',
}: {
  city?: string | null;
  cityClassName?: string;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex w-full min-w-0 items-center gap-2" data-testid="delivery-only">
      {/* Never squeezed (even a sub-pixel shows "…"); capped at the row so only a label wider than the card truncates. */}
      <span className="inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-[7.2px] border border-border bg-background/70 px-2 font-inter-tight text-xs font-medium text-content sm:text-sm">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" icon="mdi:moped-outline" />
        <span className="min-w-0 truncate" title={t('providers.deliveryOnly')}>
          {t('providers.deliveryOnly')}
        </span>
      </span>
      {city && (
        <span className={`min-w-0 truncate ${cityClassName}`} title={city}>
          {city}
        </span>
      )}
    </div>
  );
}
