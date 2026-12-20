'use client';

import { useEffect, useId, useRef } from 'react';

import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { EndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { useLanguage } from '@/providers/LanguageProvider';

/** A retry can only succeed for these; the rest are permanent for this account or item. */
const RETRYABLE = new Set(['RATE_LIMITED', 'UNKNOWN']);
// PROVIDER_NOT_AVAILABLE and BADGE_NOT_FOUND (a race with an admin edit) use the generic text and no retry: a retry cannot help.

const ERROR_KEYS: Record<string, string> = {
  OWNER_CANNOT_ENDORSE: 'badgeTrust.errOwner',
  RATE_LIMITED: 'badgeTrust.errRateLimited',
  UNAUTHENTICATED: 'badgeTrust.errSession',
  INELIGIBLE_ACCOUNT: 'badgeTrust.errIneligible',
};

interface EndorseConfirmModalProps {
  isOpen: boolean;
  itemLabel: string;
  /** Text for the current level, for example "Self-declared". */
  levelLabel: string;
  /** The viewer already confirmed: offer removal instead. */
  isConfirmed: boolean;
  eligibility: EndorseEligibility;
  busy: boolean;
  errorCode: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

export function EndorseConfirmModal({
  isOpen,
  itemLabel,
  levelLabel,
  isConfirmed,
  eligibility,
  busy,
  errorCode,
  onConfirm,
  onClose,
}: EndorseConfirmModalProps) {
  const { t } = useLanguage();
  const reasonId = useId();
  const alertRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);

  // The focused button stops being usable while busy; after a failure put focus where the news is, inside the modal.
  useEffect(() => {
    if (errorCode) (retryRef.current ?? alertRef.current)?.focus();
  }, [errorCode]);
  const blocked = !isConfirmed && !eligibility.ok;
  const reasonKey =
    !eligibility.ok &&
    (eligibility.reason === 'EMAIL_NOT_VERIFIED' ? 'badgeTrust.needsEmail' : 'badgeTrust.needsAge');

  return (
    <Modal isOpen={isOpen} title={itemLabel} onClose={onClose}>
      <div className="mx-4 max-w-md rounded-2xl bg-white p-5 shadow-xl sm:mx-auto sm:p-6">
        <h2
          aria-hidden="true"
          className="font-inter-tight text-lg font-semibold text-content-heading"
        >
          {itemLabel}
        </h2>
        <p className="mt-1 text-sm text-text-secondary">{levelLabel}</p>
        <p className="mt-4 text-base text-content">
          {isConfirmed ? t('badgeTrust.confirmed') : t('badgeTrust.confirmQuestion')}
        </p>
        {blocked && reasonKey && (
          <p className="mt-2 text-sm text-text-secondary" id={reasonId}>
            {t(reasonKey)}
          </p>
        )}
        {errorCode && (
          <div
            ref={alertRef}
            className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-danger-dark"
            role="alert"
            tabIndex={-1}
          >
            <span>{t(ERROR_KEYS[errorCode] ?? 'badgeTrust.errGeneric')}</span>
            {RETRYABLE.has(errorCode) && (
              <Button
                ref={retryRef}
                className="min-h-11 px-2"
                size="text"
                type="button"
                variant="link"
                onClick={onConfirm}
              >
                {t('badgeTrust.retry')}
              </Button>
            )}
          </div>
        )}
        {/* DOM order is the drawn order: Cancel, then Confirm (stacked on a phone, side by side from sm). */}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            aria-disabled={busy || undefined}
            className="w-full aria-disabled:opacity-50 sm:w-auto"
            type="button"
            variant="cancel"
            onClick={onClose}
          >
            {t('common.cancel')}
          </Button>
          {/* aria-disabled, not disabled, while busy: a disabled button drops keyboard focus out of the modal. */}
          <Button
            aria-busy={busy}
            aria-describedby={blocked ? reasonId : undefined}
            aria-disabled={busy || undefined}
            className={`w-full aria-disabled:opacity-50 sm:w-auto ${isConfirmed ? 'bg-danger-dark' : ''}`}
            disabled={blocked}
            type="button"
            variant={isConfirmed ? 'danger' : 'primary'}
            onClick={busy ? undefined : onConfirm}
          >
            {busy
              ? t('badgeTrust.saving')
              : t(isConfirmed ? 'badgeTrust.removeConfirmation' : 'badgeTrust.confirmAction')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
