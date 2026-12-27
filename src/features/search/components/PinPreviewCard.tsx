'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { X } from 'lucide-react';
import { useLanguage } from '@/providers/LanguageProvider';
import { getFirstImageUrl, PLACEHOLDER_IMAGE } from '@/utils/imageUtils';
import { getOpenStatus } from '@/utils/openStatus';
import { FILTER_ITEMS } from './FilterSection';
import type { MapPin } from './SearchMap';

interface PinPreviewCardProps {
  pin: MapPin;
  onOpen: (href: string) => void;
  /** restoreFocus: true when closed from the keyboard, so focus goes back to the pin. */
  onClose: (restoreFocus: boolean) => void;
  /** Keyboard activation moves focus into the card; a pointer tap leaves focus alone. */
  focusOnOpen?: boolean;
}

// Individual seal artwork (2400x2400, centred); ProofTierCard uses the combined three-seal row instead.
const SEAL_SRC = {
  bronze: '/images/seals/seal-bronze.webp',
  silver: '/images/seals/seal-silver.webp',
  gold: '/images/seals/seal-gold.webp',
} as const;

const TIER_KEY = {
  bronze: 'map.tierBronze',
  silver: 'map.tierSilver',
  gold: 'map.tierGold',
} as const;

const CHIP_GAP_PX = 4;
const PLUS_CHIP_PX = 30;

const MIN_CUT_CHIP_PX = 44;

/**
 * How many chips fit one row, leaving room for "+N" when some are cut. When the next chip does not
 * fit whole but at least MIN_CUT_CHIP_PX is left, it is shown cut to that width, so the row is full.
 * Unmeasured (0 width) shows all.
 */
function chipsThatFit(
  widths: number[],
  available: number,
): { visible: number; cutWidth: number | null } {
  if (available <= 0) return { visible: widths.length, cutWidth: null };
  let used = 0;
  let fit = 0;
  for (let i = 0; i < widths.length; i++) {
    const next = used + widths[i] + (i > 0 ? CHIP_GAP_PX : 0);
    const reserve = i < widths.length - 1 ? CHIP_GAP_PX + PLUS_CHIP_PX : 0;
    if (next + reserve > available) {
      const room = available - used - (i > 0 ? CHIP_GAP_PX : 0) - reserve;
      return room >= MIN_CUT_CHIP_PX
        ? { visible: i + 1, cutWidth: room }
        : { visible: Math.max(1, fit), cutWidth: null };
    }
    used = next;
    fit = i + 1;
  }
  return { visible: fit, cutWidth: null };
}

function AmenityChips({ keys, t }: { keys: string[]; t: (key: string) => string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const joined = keys.join(',');
  // visible === null means "measuring": every chip is rendered once so it can be measured.
  const [fit, setFit] = useState<{
    joined: string;
    visible: number | null;
    cutWidth: number | null;
  }>({ joined, visible: null, cutWidth: null });
  const measuring = fit.joined !== joined || fit.visible === null;

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!measuring || !row) return;
    const widths = Array.from(row.querySelectorAll<HTMLElement>('[data-chip]')).map(
      (chip) => chip.offsetWidth,
    );
    setFit({ joined, ...chipsThatFit(widths, row.clientWidth) });
  }, [measuring, joined]);

  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setFit({ joined, visible: null, cutWidth: null }));
    observer.observe(row);
    return () => observer.disconnect();
  }, [joined]);

  const items = FILTER_ITEMS.filter((item) => keys.includes(item.key));
  const shown = measuring ? items : items.slice(0, fit.visible ?? items.length);
  const hidden = items.length - shown.length;

  return (
    <div ref={rowRef} className="flex gap-1 overflow-hidden" data-testid="pin-card-chips">
      {shown.map(({ key, titleKey, Icon }, index) => {
        const cut = !measuring && fit.cutWidth !== null && index === shown.length - 1;
        return (
          <span
            key={key}
            data-chip
            className={`bg-background-selection inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs text-content-heading ${cut ? 'min-w-0' : 'shrink-0'}`}
            style={cut ? { maxWidth: `${fit.cutWidth}px` } : undefined}
          >
            <Icon aria-hidden className="h-3 w-3 shrink-0 text-primary" />
            <span className={cut ? 'truncate' : undefined}>{t(titleKey)}</span>
          </span>
        );
      })}
      {hidden > 0 ? (
        <span className="bg-background-selection inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium text-content-heading">
          +{hidden}
        </span>
      ) : null}
    </div>
  );
}

/** Short slide-up on open only; a pin switch keeps the same element, so it does not replay. */
const SLIDE_UP_CSS = `@media (prefers-reduced-motion: no-preference) { .uflow-card-up { animation: uflow-card-up 180ms ease-out; } }
@keyframes uflow-card-up { from { transform: translateY(16px); opacity: 0; } to { transform: none; opacity: 1; } }`;

export function PinPreviewCard({ pin, onOpen, onClose, focusOnOpen }: PinPreviewCardProps) {
  const { t, language } = useLanguage();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const blockRef = useRef<HTMLSpanElement>(null);
  const [sealPx, setSealPx] = useState(48);
  const tierShown = pin.listing_type === 'food' ? pin.halal_tier : null;
  // The seal is as tall as the name + address block; measured, as the name can take 1 or 2 lines.
  useLayoutEffect(() => {
    const block = blockRef.current;
    if (!block || !tierShown) return;
    const update = () => block.offsetHeight > 0 && setSealPx(block.offsetHeight);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(block);
    return () => observer.disconnect();
  }, [tierShown, pin.providerId]);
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
        className="uflow-card-up pointer-events-auto relative w-full overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-black/5 md:w-[26.5rem]"
        data-testid="pin-preview-card"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose(true);
        }}
      >
        <button
          ref={openRef}
          className="flex min-h-32 w-full items-stretch gap-3 p-1.5 text-start transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-dark active:bg-neutral-100"
          type="button"
          onClick={() => onOpen(pin.href)}
        >
          {/* Thin frame: the button's 6px padding. Corners a step smaller than the card's. */}
          <span
            className="relative w-24 shrink-0 self-stretch overflow-hidden rounded-xl bg-neutral-200"
            data-testid="pin-card-photo"
          >
            <Image
              fill
              alt=""
              className="object-cover"
              sizes="96px"
              src={src}
              onError={() => setFailedSrc(photo)}
            />
          </span>
          <span className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 overflow-hidden py-1 pe-2">
            {category || openStatus.visible ? (
              <span className="flex items-center gap-1.5 text-xs">
                {category ? <span className="truncate text-content-muted">{category}</span> : null}
                {category && openStatus.visible ? (
                  // Dot centred on the line box by flex items-center; equal gap both sides, RTL-safe.
                  <span
                    aria-hidden
                    className="h-[3px] w-[3px] shrink-0 rounded-full bg-content-muted"
                    data-testid="pin-card-dot"
                  />
                ) : null}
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
            <span className="flex min-w-0 items-start gap-2">
              <span ref={blockRef} className="flex min-w-0 flex-1 flex-col gap-1">
                <span
                  className="line-clamp-2 font-inter-tight text-base font-bold leading-snug text-content-heading"
                  data-testid="pin-card-name"
                >
                  {pin.providerName}
                </span>
                {address ? (
                  <span
                    className="truncate text-xs text-content-muted"
                    data-testid="pin-card-address"
                  >
                    {address}
                  </span>
                ) : null}
              </span>
              {tier ? (
                // Seal medallion: as tall as the name + address block, top aligned with the name.
                <span
                  className="relative block shrink-0"
                  data-testid="pin-card-seal"
                  style={{ height: sealPx, width: sealPx }}
                >
                  <Image
                    fill
                    alt={t('map.halalCheck', { level: t(TIER_KEY[tier]) })}
                    className="scale-125 object-contain mix-blend-multiply"
                    sizes="64px"
                    src={SEAL_SRC[tier]}
                  />
                </span>
              ) : null}
            </span>
            {pin.amenities && pin.amenities.length > 0 ? (
              <AmenityChips keys={pin.amenities} t={t} />
            ) : null}
          </span>
        </button>
        {/* No visible close button (PO): closing is a map tap, another pin or Escape. This one is for
            keyboard and screen-reader users and shows only while it has keyboard focus. */}
        <button
          aria-label={t('map.previewClose')}
          className="sr-only rounded-full bg-white text-content-heading shadow-md focus-visible:not-sr-only focus-visible:absolute focus-visible:end-2 focus-visible:top-2 focus-visible:flex focus-visible:h-11 focus-visible:w-11 focus-visible:items-center focus-visible:justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-dark"
          type="button"
          onClick={(e) => onClose(e.detail === 0)}
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </section>
    </div>
  );
}
