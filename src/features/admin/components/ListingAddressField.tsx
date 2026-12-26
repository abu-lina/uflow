'use client';

import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { isListingAddress, listingPath, listingPrefix } from '@/lib/listing-address';
import { useLanguage } from '@/providers/LanguageProvider';

interface ListingAddressFieldProps {
  /** From the admin GET route (server-side role check): true only for admins. */
  canEdit: boolean;
  providerId: string;
  listingType: string | null | undefined;
  listingAddress: string | null | undefined;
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

  if (!canEdit) return null;

  const prefix = listingPrefix(listingType);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;

  if (!current) {
    return (
      <div>
        <p className="mb-1 block text-sm font-medium text-gray-700">{t('listingAddress.label')}</p>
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

  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor={id}>
        {t('listingAddress.label')}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <span className="text-xs text-gray-500 sm:text-sm" dir="ltr">
          {prefix}
        </span>
        <input
          ref={inputRef}
          aria-describedby={error ? `${helpId} ${errorId}` : helpId}
          aria-invalid={error ? true : undefined}
          autoCapitalize="none"
          autoComplete="off"
          className="w-full min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          dir="ltr"
          id={id}
          maxLength={100}
          readOnly={busy}
          spellCheck={false}
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
        />
        <Button
          ref={triggerRef}
          className="w-full shrink-0 sm:w-auto"
          disabled={busy || unchanged}
          size="md"
          type="button"
          onClick={requestChange}
        >
          {busy && (
            <span
              aria-hidden="true"
              className="me-2 inline-block h-4 w-4 rounded-full border-2 border-white border-t-transparent align-[-2px] motion-safe:animate-spin"
            />
          )}
          {t('listingAddress.change')}
        </Button>
      </div>
      <p className="mt-1 text-xs text-gray-500" id={helpId}>
        {t('listingAddress.help')}
      </p>
      {error && (
        <p className="mt-1 text-sm text-red-600" id={errorId} role="alert">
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
            {t('listingAddress.confirmBody', {
              next: `${prefix}${next}`,
              current: `${prefix}${current}`,
            })}
          </p>
          <div className="mt-4 flex gap-2">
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
