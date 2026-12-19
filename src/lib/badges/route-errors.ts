import 'server-only';
import { NextResponse } from 'next/server';

import { EndorseUnavailable } from '@/lib/badges/confirm-endorsable';

export type BadgeErrorCode =
  | 'UNAUTHENTICATED'
  | 'RATE_LIMITED'
  | 'BAD_REQUEST'
  | 'OWNER_CANNOT_ENDORSE'
  | 'INELIGIBLE_ACCOUNT'
  | 'BADGE_NOT_FOUND'
  | 'PROVIDER_NOT_AVAILABLE'
  | 'UNKNOWN';

const STATUS: Record<BadgeErrorCode, number> = {
  UNAUTHENTICATED: 401,
  RATE_LIMITED: 429,
  BAD_REQUEST: 400,
  OWNER_CANNOT_ENDORSE: 403,
  INELIGIBLE_ACCOUNT: 403,
  BADGE_NOT_FOUND: 404,
  PROVIDER_NOT_AVAILABLE: 404,
  UNKNOWN: 500,
};

/** SQLSTATE raised by the badge_confirmations insert trigger for an ineligible account (migration 171). */
const INELIGIBLE_SQLSTATE = 'UF001';

export function badgeError(code: BadgeErrorCode, message: string) {
  return NextResponse.json({ data: null, error: { code, message } }, { status: STATUS[code] });
}

/** PostgREST errors are plain objects with a `code`, not Error instances. */
export function badgeErrorFromThrown(error: unknown) {
  if (error instanceof EndorseUnavailable) {
    return badgeError('PROVIDER_NOT_AVAILABLE', 'This item cannot be confirmed');
  }
  const sqlstate = (error as { code?: unknown } | null)?.code;
  if (sqlstate === '42501')
    return badgeError('OWNER_CANNOT_ENDORSE', 'You cannot endorse a badge on your own listing');
  if (sqlstate === INELIGIBLE_SQLSTATE)
    return badgeError('INELIGIBLE_ACCOUNT', 'Your account cannot endorse badges yet');
  if (sqlstate === '23503') return badgeError('BADGE_NOT_FOUND', 'Badge not found');
  if (error instanceof Error && error.message.includes('not found'))
    return badgeError('BADGE_NOT_FOUND', 'Badge not found');
  return badgeError('UNKNOWN', 'Something went wrong. Please try again.');
}
