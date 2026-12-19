'use client';

import { useId } from 'react';

import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { EndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { useLanguage } from '@/providers/LanguageProvider';

/** A retry can only succeed for these; the rest are permanent for this account or item. */
const RETRYABLE = new Set(['RATE_LIMITED', 'UNKNOWN']);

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
        <p className="mt-1 text-sm text-content-muted">{levelLabel}</p>
        <p className="mt-4 text-base text-content">
          {isConfirmed ? t('badgeTrust.confirmed') : t('badgeTrust.confirmQuestion')}
        </p>
        {blocked && reasonKey && (
          <p className="mt-2 text-sm text-content-muted" id={reasonId}>
            {t(reasonKey)}
          </p>
        )}
        {errorCode && (
          <div
            className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-danger"
            role="alert"
          >
            <span>{t(ERROR_KEYS[errorCode] ?? 'badgeTrust.errGeneric')}</span>
            {RETRYABLE.has(errorCode) && (
              <Button size="text" type="button" variant="link" onClick={onConfirm}>
                {t('badgeTrust.retry')}
              </Button>
            )}
          </div>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            className="w-full sm:w-auto"
            disabled={busy}
            type="button"
            variant="cancel"
            onClick={onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            aria-busy={busy}
            aria-describedby={blocked ? reasonId : undefined}
            className="w-full sm:w-auto"
            disabled={blocked}
            loading={busy}
            loadingText={t('badgeTrust.saving')}
            type="button"
            variant={isConfirmed ? 'danger' : 'primary'}
            onClick={onConfirm}
          >
            {t(isConfirmed ? 'badgeTrust.removeConfirmation' : 'badgeTrust.confirmAction')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
