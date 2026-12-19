import { describe, it, expect } from 'vitest';
import { getEndorseEligibility, MIN_ACCOUNT_AGE_DAYS } from '@/lib/badges/endorse-eligibility';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

describe('getEndorseEligibility (friendly pre-check; the database trigger is the real guard)', () => {
  it('requires 7 days', () => expect(MIN_ACCOUNT_AGE_DAYS).toBe(7));

  it('accepts a verified account that is exactly 7 days old', () => {
    expect(
      getEndorseEligibility({ email_confirmed_at: daysAgo(7), created_at: daysAgo(7) }, NOW),
    ).toEqual({ ok: true });
  });

  it('rejects an account a minute short of 7 days with ACCOUNT_TOO_NEW', () => {
    const created = new Date(NOW - 7 * 86_400_000 + 60_000).toISOString();
    expect(
      getEndorseEligibility({ email_confirmed_at: created, created_at: created }, NOW),
    ).toEqual({
      ok: false,
      reason: 'ACCOUNT_TOO_NEW',
    });
  });

  it('rejects an unverified email with EMAIL_NOT_VERIFIED, before checking age', () => {
    expect(
      getEndorseEligibility({ email_confirmed_at: null, created_at: daysAgo(30) }, NOW),
    ).toEqual({ ok: false, reason: 'EMAIL_NOT_VERIFIED' });
  });

  it.each([
    ['null user', null],
    ['absent fields', {}],
    ['null created_at', { email_confirmed_at: daysAgo(30), created_at: null }],
    ['unparseable created_at', { email_confirmed_at: daysAgo(30), created_at: 'garbage' }],
  ])('treats %s as ineligible, never as eligible', (_n, user) => {
    expect(getEndorseEligibility(user, NOW).ok).toBe(false);
  });
});
