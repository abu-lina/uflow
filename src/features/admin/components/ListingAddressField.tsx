'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import {
  LISTING_ADDRESS_MAX,
  isListingAddress,
  listingPath,
  listingPrefix,
} from '@/lib/listing-address';
import { useLanguage } from '@/providers/LanguageProvider';

interface ListingAddressFieldProps {
  /** From the admin GET route (server-side role check): true only for admins. */
  canEdit: boolean;
  providerId: string;
  listingType: string | null | undefined;
  listingAddress: string | null | undefined;
  /** 'card' matches the provider edit form (white card, small label inside); 'stacked' is the plain form style. */
  variant?: 'card' | 'stacked';
  /** Called with the saved address, so the page's own links can follow it (#1278). */
  onSaved?: (listingAddress: string) => void;
}

/** Refusal codes from PATCH /api/admin/listing-address (Postgres codes from migration 175). */
const ERROR_KEYS: Record<string, string> = {
  '23505': 'listingAddress.errorTaken',
  '23514': 'listingAddress.errorFormat',
  '42501': 'listingAddress.errorForbidden',
};

/**
 * "Web address" control on the dashboard edit pages (#1277, foreman design brief 2026-12-26).
 * Admins only (decided on the server); everyone else gets nothing. Saves on its own button after a confirm, because an address
 * once used is reserved forever. The server route and the database guard stay the authority.
 */
export function ListingAddressField({
  canEdit,
  providerId,
  listingType,
  listingAddress,
  variant = 'stacked',
  onSaved,
}: ListingAddressFieldProps) {
  const { t } = useLanguage();
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState(listingAddress ?? null);
  const [value, setValue] = useState(listingAddress ?? '');
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // The page has a sticky Save bar; an error shown right under the input can land behind it. Bring it into view.
  useEffect(() => {
    if (!error) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    errorRef.current?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [error]);

  if (!canEdit) return null;

  const prefix = listingPrefix(listingType);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;

  if (!current) {
    return (
      <div>
        <p className={variant === 'card' ? LABEL_CARD : LABEL_STACKED}>
          {t('listingAddress.label')}
        </p>
        <p className="text-sm text-gray-500">{t('listingAddress.noAddress')}</p>
      </div>
    );
  }

  const next = value.trim();
  const unchanged = next === '' || next === current;

  function closeDialog() {
    setConfirming(false);
    triggerRef.current?.focus();
  }

  function requestChange() {
    if (!isListingAddress(next)) {
      setError(t('listingAddress.errorFormat'));
      return;
    }
    setError(null);
    setConfirming(true);
  }

  async function save() {
    setConfirming(false);
    setBusy(true);
    let saved: string | null = null;
    try {
      const res = await fetch('/api/admin/listing-address', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, listingAddress: next }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        data?: { listing_address?: string };
      };
      if (!res.ok) {
        setError(t(ERROR_KEYS[body.code ?? ''] ?? 'listingAddress.errorGeneric'));
        return;
      }
      saved = body.data?.listing_address ?? next;
      setCurrent(saved);
      setValue(saved);
      onSaved?.(saved);
      toast.success(t('listingAddress.success'));
    } catch {
      setError(t('listingAddress.errorGeneric'));
    } finally {
      setBusy(false);
      // After a change the button is disabled (value = current) and cannot hold focus; the input can.
      // Re-enabled controls only take focus after the re-render, hence the next frame.
      requestAnimationFrame(() => (saved ? inputRef.current : triggerRef.current)?.focus());
    }
  }

  const input = (
    <input
      ref={inputRef}
      aria-describedby={error ? `${helpId} ${errorId}` : helpId}
      aria-invalid={error ? true : undefined}
      autoCapitalize="none"
      autoComplete="off"
      className={variant === 'card' ? INPUT_CARD : INPUT_STACKED}
      dir="ltr"
      id={id}
      maxLength={LISTING_ADDRESS_MAX}
      readOnly={busy}
      spellCheck={false}
      type="text"
      value={value}
      onChange={(e) => {
        setValue(e.target.value);
        setError(null);
      }}
      onKeyDown={(e) => {
        // Inside the provider form, Enter would submit the whole form; here it means "Change address".
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (busy || unchanged) return;
        // The house Modal returns focus to whatever opened it; make that the button, as for a click.
        // A bad value only shows the inline error, so focus stays in the input for the fix.
        if (isListingAddress(next)) triggerRef.current?.focus();
        requestChange();
      }}
    />
  );

  return (
    <div>
      {variant === 'stacked' && (
        <label className={LABEL_STACKED} htmlFor={id}>
          {t('listingAddress.label')}
        </label>
      )}
      {/* Phone: input, help, button. From sm: input and button on one row, help under the input. */}
      <div className="grid gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto]">
        {variant === 'card' ? (
          <div className="flex h-[54px] flex-col justify-center gap-1 rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm focus-within:border-primary has-[[aria-invalid=true]]:border-danger-dark has-[input:read-only]:bg-gray-50">
            <label className={LABEL_CARD} htmlFor={id}>
              {t('listingAddress.label')}
            </label>
            <div className="flex items-baseline gap-0.5" dir="ltr">
              <span className="text-[15px] leading-[18px] text-[#999999]">{prefix}</span>
              {input}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <span className="text-xs text-gray-500 sm:text-sm" dir="ltr">
              {prefix}
            </span>
            {input}
          </div>
        )}
        {/* Arabic script is unreadable at 12px; text-sm in rtl. */}
        <p className="text-xs text-gray-500 rtl:text-sm" id={helpId}>
          {t('listingAddress.help')}
        </p>
        <Button
          ref={triggerRef}
          aria-busy={busy || undefined}
          className={`mt-1 w-full sm:col-start-2 sm:row-start-1 sm:mt-0 sm:w-auto ${
            variant === 'card' ? 'h-[54px] rounded-2xl' : ''
          }`}
          disabled={busy || unchanged}
          // 'md' pins 40px (!important), the stacked input's height; the card needs the card's 54px.
          size={variant === 'card' ? 'default' : 'md'}
          type="button"
          onClick={requestChange}
        >
          {/* Spinner and label share one grid cell: the idle label stays centred, the width never changes, and the
              label stays the accessible name while busy (opacity, not visibility). */}
          <span className="inline-grid place-items-center">
            <span className={`[grid-area:1/1] ${busy ? 'opacity-0' : ''}`}>
              {t('listingAddress.change')}
            </span>
            <span
              aria-hidden="true"
              className={`h-4 w-4 rounded-full border-2 border-white border-t-transparent [grid-area:1/1] ${
                busy ? 'motion-safe:animate-spin' : 'invisible'
              }`}
            />
          </span>
        </Button>
      </div>
      {error && (
        <p ref={errorRef} className="mt-1 text-sm text-danger-dark" id={errorId} role="alert">
          {error}
        </p>
      )}
      <a
        className="mt-1 inline-block py-1 text-sm text-primary underline-offset-4 hover:underline"
        href={listingPath(listingType, current)}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t('listingAddress.openPage')}
      </a>

      {/* House modal: focus trap, scroll lock, Escape, focus back to the trigger on close. */}
      <Modal
        contentClassName="relative z-10 mx-4 w-full max-w-sm"
        isOpen={confirming}
        title={t('listingAddress.confirmTitle')}
        onClose={closeDialog}
      >
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <h2 aria-hidden="true" className="mb-3 text-base font-semibold text-gray-900">
            {t('listingAddress.confirmTitle')}
          </h2>
          <p className="text-sm text-gray-700">
            {withPaths(
              t('listingAddress.confirmBody', { next: SLOT_NEXT, current: SLOT_CURRENT }),
              {
                [SLOT_NEXT]: `${prefix}${next}`,
                [SLOT_CURRENT]: `${prefix}${current}`,
              },
            )}
          </p>
          {/* Phone: stacked, confirm on top; from sm side by side. */}
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
            <Button fullWidth size="md" type="button" variant="cancel" onClick={closeDialog}>
              {t('common.cancel')}
            </Button>
            <Button fullWidth size="md" type="button" onClick={save}>
              {t('listingAddress.change')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const LABEL_STACKED = 'mb-1 block text-sm font-medium text-gray-700';
const LABEL_CARD = 'text-xs font-normal leading-[15px] text-[#999999]';
const INPUT_STACKED =
  'h-10 w-full min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary read-only:bg-gray-50 read-only:text-gray-500 aria-[invalid=true]:border-danger-dark';
const INPUT_CARD =
  'min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none read-only:text-gray-500 focus:outline-none focus:ring-0';

// Placeholders for the two paths in the confirm text, swapped for isolated LTR runs after translation.
const SLOT_NEXT = '\uE000next\uE000';
const SLOT_CURRENT = '\uE000current\uE000';

/**
 * Renders translated text with each path as its own left-to-right isolate (<bdi>), so Arabic, Urdu and Pashto
 * sentences don't reorder the slashes and hyphens. Short paths never break; a very long one wraps only where it must.
 */
function withPaths(text: string, paths: Record<string, string>) {
  return text.split(/(\uE000\w+\uE000)/).map((part, i) =>
    Object.hasOwn(paths, part) ? (
      <bdi
        key={i}
        className={paths[part].length <= 40 ? 'whitespace-nowrap' : '[overflow-wrap:anywhere]'}
        dir="ltr"
      >
        {paths[part]}
      </bdi>
    ) : (
      part
    ),
  );
}
