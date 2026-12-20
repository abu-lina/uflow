export const MIN_ACCOUNT_AGE_DAYS = 7;

export type EndorseEligibility =
  { ok: true } | { ok: false; reason: 'EMAIL_NOT_VERIFIED' | 'ACCOUNT_TOO_NEW' };

export interface EndorseUser {
  email_confirmed_at?: string | null;
  created_at?: string | null;
}

/**
 * Friendly pre-check for the endorse button and route. The badge_confirmations insert trigger is the real
 * guard; anything unknown here counts as ineligible so the UI never promises more than the database allows.
 */
export function getEndorseEligibility(
  user: EndorseUser | null | undefined,
  now: number = Date.now(),
): EndorseEligibility {
  if (!user?.email_confirmed_at) return { ok: false, reason: 'EMAIL_NOT_VERIFIED' };
  const createdAt = Date.parse(user.created_at ?? '');
  if (Number.isNaN(createdAt) || now - createdAt < MIN_ACCOUNT_AGE_DAYS * 86_400_000) {
    return { ok: false, reason: 'ACCOUNT_TOO_NEW' };
  }
  return { ok: true };
}
