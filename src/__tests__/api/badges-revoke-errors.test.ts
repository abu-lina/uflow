// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { getUser, revokeConfirmation, checkRateLimit, callerClient, callerTokens } = vi.hoisted(
  () => ({
    callerTokens: [] as Array<string | undefined>,
    getUser: vi.fn(),
    callerClient: { who: 'caller' },
    revokeConfirmation: vi.fn(),
    checkRateLimit: vi.fn(),
  }),
);
// The SSR client cannot see this app's sb-access-token cookie: it is always anonymous (see server.ts).
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({
    who: 'anon',
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  }),
  createSupabaseCallerClient: async (token?: string) => (callerTokens.push(token), callerClient),
}));
vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getCallerSession: async () => {
    const user = await getUser();
    return user ? { user, accessToken: 'session-token' } : null;
  },
}));
vi.mock('@/services/badges', () => ({ revokeConfirmation }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...a: unknown[]) => checkRateLimit(...a),
  getClientIdentifier: () => 'id',
}));

import { POST } from '@/app/api/badges/[badgeId]/revoke/route';

const BADGE_ID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const call = (badgeId = BADGE_ID) =>
  POST(new NextRequest('http://localhost/api/badges/x/revoke', { method: 'POST' }), {
    params: Promise.resolve({ badgeId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  callerTokens.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // Withdrawing is never blocked by eligibility: this user is unverified and brand new.
  getUser.mockResolvedValue({
    id: 'u1',
    email_confirmed_at: null,
    created_at: new Date().toISOString(),
  });
  checkRateLimit.mockReturnValue(true);
});

describe('POST /api/badges/:id/revoke', () => {
  it('returns 401 UNAUTHENTICATED when signed out', async () => {
    getUser.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      data: null,
      error: { code: 'UNAUTHENTICATED', message: expect.any(String) },
    });
  });

  it('returns 429 RATE_LIMITED when over the limit', async () => {
    checkRateLimit.mockReturnValue(false);
    const res = await call();
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('RATE_LIMITED');
  });

  it('returns 500 UNKNOWN for an unexpected failure', async () => {
    revokeConfirmation.mockRejectedValue(new Error('boom'));
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('UNKNOWN');
  });

  it.each(['not-a-uuid', '1; drop table'])(
    'returns 400 BAD_REQUEST for %j without calling the service',
    async (id) => {
      const res = await call(id);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('BAD_REQUEST');
      expect(revokeConfirmation).not.toHaveBeenCalled();
    },
  );

  it('withdraws for an ineligible account and returns the new count', async () => {
    revokeConfirmation.mockResolvedValue({
      success: true,
      trust_level: 'SELF_DECLARED',
      confirmation_count: 4,
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({
      id: BADGE_ID,
      confirmed: false,
      confirmation_count: 4,
    });
  });

  it('deletes as the caller: the service gets the caller client, the user id and the session token was used', async () => {
    revokeConfirmation.mockResolvedValue({
      success: true,
      trust_level: 'SELF_DECLARED',
      confirmation_count: 0,
    });
    await call();
    // With the anonymous client RLS would delete nothing, silently.
    expect(revokeConfirmation).toHaveBeenCalledTimes(1);
    expect(revokeConfirmation).toHaveBeenCalledWith(BADGE_ID, 'u1', callerClient);
    expect(callerTokens).toEqual(['session-token']);
  });

  it('returns 404 NOT_CONFIRMED when there was nothing to remove', async () => {
    revokeConfirmation.mockRejectedValue({ code: 'NOT_CONFIRMED', message: 'x' });
    const res = await call();
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_CONFIRMED');
  });

  it.each(['PGRST301', 'PGRST303'])(
    'maps an expired token (%s) to 401 UNAUTHENTICATED',
    async (code) => {
      revokeConfirmation.mockRejectedValue({ code, message: 'JWT expired' });
      const res = await call();
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
    },
  );
});
