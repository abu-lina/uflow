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
  /** Named in the body: "Have you experienced this at {provider} yourself?" */
  providerName: string;
  /** "Confirmed by visitors" or "Verified"; null for an unconfirmed item (nothing is said about it). */
  levelLabel: string | null;
  /** For example "3 confirmations"; null when nobody confirmed. */
  countLabel: string | null;
  /** The viewer already confirmed: offer removal instead. */
  isConfirmed: boolean;
  eligibility: EndorseEligibility;
  busy: boolean;
  /** Whether the viewer's own confirmations are known: the action must not be offered before they are. */
  status: 'ready' | 'loading' | 'error';
  onRetryLoad: () => void;
  errorCode: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

export function EndorseConfirmModal({
  isOpen,
  itemLabel,
  providerName,
  levelLabel,
  countLabel,
  isConfirmed,
  eligibility,
  busy,
  status,
  onRetryLoad,
  errorCode,
  onConfirm,
  onClose,
}: EndorseConfirmModalProps) {
  const { t } = useLanguage();
  const reasonId = useId();
  const alertRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const hadAlert = useRef(false);
  const refocusAction = useRef(false);

  // The server said this account or listing can never confirm: same as an unconfirmable account, the invitation goes.
  const refused = errorCode === 'OWNER_CANNOT_ENDORSE' || errorCode === 'INELIGIBLE_ACCOUNT';
  const blocked = !isConfirmed && (!eligibility.ok || refused);
  const title = t('badgeTrust.confirmControl', { item: itemLabel });
  const loadFailed = status === 'error';
  const showAlert = loadFailed || Boolean(errorCode);

  // The focused button stops being usable while busy; after a failure put focus where the news is, inside the modal.
  useEffect(() => {
    if (showAlert) (retryRef.current ?? alertRef.current)?.focus();
    // The alert went away (a retry is running or worked): its button is gone and focus would fall to <body>.
    else if (hadAlert.current) refocusAction.current = true;
    hadAlert.current = showAlert;
  }, [showAlert, errorCode]);
  // ...so hand focus to the action as soon as it is usable again (it stays disabled while the retry runs).
  useEffect(() => {
    const action = actionRef.current;
    if (!refocusAction.current || !action || action.disabled) return;
    if (document.activeElement && document.activeElement !== document.body) {
      refocusAction.current = false; // the user already moved focus somewhere in the dialog
      return;
    }
    action.focus();
    refocusAction.current = false;
  }, [status, showAlert, blocked]);
  const reasonKey =
    !eligibility.ok &&
    (eligibility.reason === 'EMAIL_NOT_VERIFIED' ? 'badgeTrust.needsEmail' : 'badgeTrust.needsAge');

  return (
    <Modal isOpen={isOpen} title={title} onClose={onClose}>
      <div className="mx-4 max-w-md rounded-2xl bg-white p-5 shadow-xl sm:mx-auto sm:p-6">
        <h2
          aria-hidden="true"
          className="font-inter-tight text-lg font-semibold text-content-heading"
        >
          {title}
        </h2>
        {/* Polite live region: the invitation turns into "You confirmed this. Remove it..." when the read arrives. */}
        <p aria-live="polite" className="mt-4 text-base text-content">
          {isConfirmed
            ? t('badgeTrust.confirmedBody')
            : blocked
              ? null
              : t('badgeTrust.confirmBody', { provider: providerName })}
        </p>
        {countLabel && <p className="mt-2 text-sm text-text-secondary">{countLabel}</p>}
        {levelLabel && <p className="mt-1 text-sm text-text-secondary">{levelLabel}</p>}
        {status === 'loading' && (
          <p className="mt-2 text-sm text-text-secondary" role="status">
            {t('badgeTrust.loadingConfirmations')}
          </p>
        )}
        {blocked && reasonKey && (
          <p className="mt-2 text-sm text-text-secondary" id={reasonId}>
            {t(reasonKey)}
          </p>
        )}
        {showAlert && (
          <div
            ref={alertRef}
            className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-danger-dark"
            role="alert"
            tabIndex={-1}
          >
            <span>
              {loadFailed
                ? t('badgeTrust.errConfirmationsLoad')
                : t(ERROR_KEYS[errorCode ?? ''] ?? 'badgeTrust.errGeneric')}
            </span>
            {(loadFailed || RETRYABLE.has(errorCode ?? '')) && (
              <Button
                ref={retryRef}
                className="min-h-11 px-2"
                size="text"
                type="button"
                variant="link"
                onClick={loadFailed ? onRetryLoad : onConfirm}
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
            {isConfirmed ? t('badgeTrust.closeAction') : t('common.cancel')}
          </Button>
          {/* aria-disabled, not disabled, while busy: a disabled button drops keyboard focus out of the modal. */}
          <Button
            ref={actionRef}
            aria-busy={busy}
            aria-describedby={blocked ? reasonId : undefined}
            aria-disabled={busy || undefined}
            className="w-full aria-disabled:opacity-50 sm:w-auto"
            disabled={blocked || status !== 'ready'}
            type="button"
            variant={isConfirmed ? 'destructive' : 'primary'}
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
