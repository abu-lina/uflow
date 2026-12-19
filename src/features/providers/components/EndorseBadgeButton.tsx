'use client';

import { useCallback, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { BadgeApiError, useConfirmBadge, useRevokeBadge } from '@/hooks/useBadges';
import type { EndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { useLanguage } from '@/providers/LanguageProvider';

export interface EndorsementResult {
  confirmed: boolean;
  confirmation_count: number;
  trust_level: string;
}

interface EndorseBadgeButtonProps {
  badgeId: string;
  /** Localised badge name, used in the accessible label. */
  badgeName: string;
  isConfirmed: boolean;
  isOwner: boolean;
  isSignedIn: boolean;
  eligibility: EndorseEligibility;
  onLoginRequired: () => void;
  /** Called only after the server confirmed the change, so a failure leaves nothing to undo. */
  onChange: (result: EndorsementResult) => void;
}

const ERROR_KEYS: Record<string, string> = {
  OWNER_CANNOT_ENDORSE: 'badgeTrust.errOwner',
  RATE_LIMITED: 'badgeTrust.errRateLimited',
  UNAUTHENTICATED: 'badgeTrust.errSession',
  INELIGIBLE_ACCOUNT: 'badgeTrust.errIneligible',
};

/** A retry can only succeed for these; owner and ineligible errors are permanent. */
const RETRYABLE = new Set([
  'RATE_LIMITED',
  'UNAUTHENTICATED',
  'UNKNOWN',
  'BAD_REQUEST',
  'BADGE_NOT_FOUND',
]);

/**
 * Confirm or withdraw an endorsement of a badge through /api/badges/:id/(confirm|revoke).
 * Hidden for the listing owner. Never shows who else confirmed (privacy).
 */
export function EndorseBadgeButton({
  badgeId,
  badgeName,
  isConfirmed,
  isOwner,
  isSignedIn,
  eligibility,
  onLoginRequired,
  onChange,
}: EndorseBadgeButtonProps) {
  const { t } = useLanguage();
  const { confirmBadge } = useConfirmBadge();
  const { revokeBadge } = useRevokeBadge();
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const inFlight = useRef(false);
  const reasonId = useId();

  const run = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErrorCode(null);
    try {
      const data = await (isConfirmed ? revokeBadge(badgeId) : confirmBadge(badgeId));
      onChange({
        confirmed: Boolean(data.confirmed),
        confirmation_count: data.confirmation_count,
        trust_level: data.trust_level,
      });
    } catch (error) {
      const code = error instanceof BadgeApiError ? error.code : 'UNKNOWN';
      setErrorCode(code);
      if (code === 'UNAUTHENTICATED') onLoginRequired();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [badgeId, confirmBadge, revokeBadge, isConfirmed, onChange, onLoginRequired]);

  if (isOwner) return null;

  const handleClick = () => {
    if (!isSignedIn) return onLoginRequired();
    void run();
  };

  // Withdrawing stays possible for an account that is no longer (or not yet) eligible.
  const blocked = isSignedIn && !isConfirmed && !eligibility.ok;
  const reasonKey = !eligibility.ok
    ? eligibility.reason === 'EMAIL_NOT_VERIFIED'
      ? 'badgeTrust.needsEmail'
      : 'badgeTrust.needsAge'
    : null;

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button
        aria-busy={busy}
        aria-describedby={blocked ? reasonId : undefined}
        aria-label={t(isConfirmed ? 'badgeTrust.ariaWithdraw' : 'badgeTrust.ariaConfirm', {
          badge: badgeName,
        })}
        aria-pressed={isConfirmed}
        className="min-h-11"
        disabled={blocked || busy}
        icon={isConfirmed ? <Check aria-hidden="true" className="size-4" /> : undefined}
        loading={busy}
        loadingText={t('badgeTrust.saving')}
        size="md"
        type="button"
        variant={isConfirmed ? 'secondary' : 'outline'}
        onClick={handleClick}
      >
        {t(isConfirmed ? 'badgeTrust.confirmed' : 'badgeTrust.confirm')}
      </Button>
      {blocked && reasonKey && (
        <p className="text-sm text-content-muted" id={reasonId}>
          {t(reasonKey)}
        </p>
      )}
      {errorCode && (
        <div className="flex items-center gap-2 text-sm text-danger" role="alert">
          <span>{t(ERROR_KEYS[errorCode] ?? 'badgeTrust.errGeneric')}</span>
          {RETRYABLE.has(errorCode) && (
            <Button size="text" type="button" variant="link" onClick={() => void run()}>
              {t('badgeTrust.retry')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
