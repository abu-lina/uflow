'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Icon } from '@iconify/react';
import { useLanguage } from '@/providers/LanguageProvider';
import { mdiStar } from '@/lib/icons';
import { getFirstImageUrl, PLACEHOLDER_IMAGE } from '@/utils/imageUtils';
import { getOpenStatus } from '@/utils/openStatus';
import type { MapPin } from './SearchMap';

interface PinPreviewCardProps {
  pin: MapPin;
  onOpen: (href: string) => void;
  /** restoreFocus: true when closed from the keyboard, so focus goes back to the pin. */
  onClose: (restoreFocus: boolean) => void;
  /** Keyboard activation moves focus into the card; a pointer tap leaves focus alone. */
  focusOnOpen?: boolean;
}

const TIER_COLOR = {
  bronze: 'text-amber-700',
  silver: 'text-neutral-400',
  gold: 'text-amber-400',
} as const;

const TIER_KEY = {
  bronze: 'map.tierBronze',
  silver: 'map.tierSilver',
  gold: 'map.tierGold',
} as const;

/** Short slide-up on open only; a pin switch keeps the same element, so it does not replay. */
const SLIDE_UP_CSS = `@media (prefers-reduced-motion: no-preference) { .uflow-card-up { animation: uflow-card-up 180ms ease-out; } }
@keyframes uflow-card-up { from { transform: translateY(16px); opacity: 0; } to { transform: none; opacity: 1; } }`;

export function PinPreviewCard({ pin, onOpen, onClose, focusOnOpen }: PinPreviewCardProps) {
  const { t, language } = useLanguage();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnOpen) openRef.current?.focus();
  }, [focusOnOpen, pin.providerId]);

  const photo = getFirstImageUrl(pin.provider_images ?? null);
  const src = failedSrc === photo ? PLACEHOLDER_IMAGE : photo;

  const category = pin.category
    ? language === 'de'
      ? pin.category.name_de || pin.category.name_en
      : pin.category.name_en || pin.category.name_de
    : null;
  const openStatus = getOpenStatus(pin.opening_hours ?? null);
  const address = [pin.address_street, pin.address_city].filter(Boolean).join(', ');
  const tier = pin.listing_type === 'food' ? pin.halal_tier : null;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-[1000] flex justify-center px-[max(0.75rem,env(safe-area-inset-left))] sm:ps-16 md:ps-[max(0.75rem,env(safe-area-inset-left))]"
      // Same offset as the List/Map toggle, plus its height and a gap, so the card sits above it.
      style={{ bottom: 'calc(64px + 4rem + max(12px, env(safe-area-inset-bottom)))' }}
    >
      <style>{SLIDE_UP_CSS}</style>
      <section
        aria-label={pin.providerName}
        className="uflow-card-up pointer-events-auto relative h-32 w-full rounded-2xl bg-white shadow-lg ring-1 ring-black/5 md:max-w-md"
        data-testid="pin-preview-card"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose(true);
        }}
      >
        <button
          ref={openRef}
          className="flex h-full w-full items-center gap-3 rounded-2xl p-3 pe-14 text-start transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-dark active:scale-[0.99] active:bg-neutral-100"
          type="button"
          onClick={() => onOpen(pin.href)}
        >
          <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-neutral-200">
            <Image
              fill
              alt=""
              className="object-cover"
              sizes="80px"
              src={src}
              onError={() => setFailedSrc(photo)}
            />
          </span>
          <span className="flex h-24 min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden">
            {category || openStatus.visible ? (
              <span className="flex items-center gap-1.5 text-xs">
                {category ? <span className="truncate text-content-muted">{category}</span> : null}
                {openStatus.visible ? (
                  <span
                    className={`shrink-0 font-medium ${openStatus.isOpen ? 'text-green-700' : 'text-neutral-500'}`}
                  >
                    {openStatus.isOpen
                      ? t('providerDetail.openStatus.open')
                      : t('providerDetail.openStatus.closed')}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="line-clamp-2 font-inter-tight text-sm font-semibold leading-tight text-content-heading">
              {pin.providerName}
            </span>
            {address ? (
              <span className="truncate text-xs text-content-muted">{address}</span>
            ) : null}
            {tier ? (
              <span className="flex items-center gap-1 text-xs font-medium text-content-heading">
                <Icon className={TIER_COLOR[tier]} height={12} icon={mdiStar} width={12} />
                {t('map.halalCheck', { level: t(TIER_KEY[tier]) })}
              </span>
            ) : null}
          </span>
        </button>
        <button
          aria-label={t('map.previewClose')}
          className="absolute bottom-1 end-1 flex h-11 w-11 items-center justify-center rounded-full text-content-heading transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-dark focus-visible:ring-offset-2 active:bg-neutral-300 md:bottom-auto md:top-1"
          type="button"
          onClick={(e) => onClose(e.detail === 0)}
        >
          <Icon height={20} icon="material-symbols:close-rounded" width={20} />
        </button>
      </section>
    </div>
  );
}
