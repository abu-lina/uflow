// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { getUser, confirmBadge, revokeConfirmation, checkRateLimit } = vi.hoisted(() => ({
  getUser: vi.fn(),
  confirmBadge: vi.fn(),
  revokeConfirmation: vi.fn(),
  checkRateLimit: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({ auth: { getUser } }),
}));
vi.mock('@/services/badges', () => ({ confirmBadge, revokeConfirmation }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...a: unknown[]) => checkRateLimit(...a),
  getClientIdentifier: () => 'id',
}));

import { POST as confirmPOST } from '@/app/api/badges/[badgeId]/confirm/route';
import { POST as revokePOST } from '@/app/api/badges/[badgeId]/revoke/route';

type RouteHandler = (
  req: NextRequest,
  ctx: { params: Promise<{ badgeId: string }> },
) => Promise<Response>;

const BADGE_ID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';

const call = (post: RouteHandler, badgeId = BADGE_ID) =>
  post(new NextRequest('http://localhost/api/badges/b1/x', { method: 'POST' }), {
    params: Promise.resolve({ badgeId }),
  });

const ELIGIBLE_USER = {
  id: 'u1',
  email_confirmed_at: '2020-01-01T00:00:00Z',
  created_at: '2020-01-01T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getUser.mockResolvedValue({ data: { user: ELIGIBLE_USER }, error: null });
  checkRateLimit.mockReturnValue(true);
});

// PostgREST errors are plain objects, not Error instances.
const pgError = (code: string, message: string) => ({ code, message });

describe.each([
  ['confirm', confirmPOST, confirmBadge],
  ['revoke', revokePOST, revokeConfirmation],
] as const)('POST /api/badges/:id/%s error shape', (_name, post, service) => {
  it('returns 401 UNAUTHENTICATED when signed out', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await call(post);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      data: null,
      error: { code: 'UNAUTHENTICATED', message: expect.any(String) },
    });
  });

  it('returns 429 RATE_LIMITED when over the limit', async () => {
    checkRateLimit.mockReturnValue(false);
    const res = await call(post);
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('RATE_LIMITED');
  });

  it('returns 500 UNKNOWN for an unexpected failure', async () => {
    service.mockRejectedValue(new Error('boom'));
    const res = await call(post);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      data: null,
      error: { code: 'UNKNOWN', message: expect.any(String) },
    });
  });
});

describe('POST /api/badges/:id/confirm database errors', () => {
  it('maps SQLSTATE 42501 (owner endorsing own listing) to 403 OWNER_CANNOT_ENDORSE', async () => {
    confirmBadge.mockRejectedValue(
      pgError('42501', 'You cannot endorse a badge on your own listing'),
    );
    const res = await call(confirmPOST);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('OWNER_CANNOT_ENDORSE');
  });

  it('maps the ineligible-account SQLSTATE UF001 to 403 INELIGIBLE_ACCOUNT', async () => {
    confirmBadge.mockRejectedValue(pgError('UF001', 'Account not eligible to endorse'));
    const res = await call(confirmPOST);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('INELIGIBLE_ACCOUNT');
  });

  it('maps a missing badge (23503 foreign key) to 404 BADGE_NOT_FOUND', async () => {
    confirmBadge.mockRejectedValue(pgError('23503', 'violates foreign key constraint'));
    const res = await call(confirmPOST);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('BADGE_NOT_FOUND');
  });

  it('returns the same data shape on success', async () => {
    confirmBadge.mockResolvedValue({
      success: true,
      trust_level: 'COMMUNITY_CONFIRMED',
      already_confirmed: false,
    });
    const res = await call(confirmPOST);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: {
        id: BADGE_ID,
        trust_level: 'COMMUNITY_CONFIRMED',
        confirmed: true,
        already_confirmed: false,
      },
      error: null,
    });
  });
});

describe('badge routes report the new count', () => {
  it('confirm returns confirmation_count from the service', async () => {
    confirmBadge.mockResolvedValue({
      success: true,
      trust_level: 'COMMUNITY_CONFIRMED',
      already_confirmed: false,
      confirmation_count: 5,
    });
    const body = await (await call(confirmPOST)).json();
    expect(body.data.confirmation_count).toBe(5);
  });

  it('revoke returns confirmation_count from the service', async () => {
    revokeConfirmation.mockResolvedValue({
      success: true,
      trust_level: 'SELF_DECLARED',
      confirmation_count: 4,
    });
    const body = await (await call(revokePOST)).json();
    expect(body.data.confirmation_count).toBe(4);
  });
});

describe('POST /api/badges/:id/confirm pre-check', () => {
  it('returns 403 INELIGIBLE_ACCOUNT for an unverified email without calling the service', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...ELIGIBLE_USER, email_confirmed_at: null } },
      error: null,
    });
    const res = await call(confirmPOST);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('INELIGIBLE_ACCOUNT');
    expect(confirmBadge).not.toHaveBeenCalled();
  });

  it('does not block revoke for an ineligible account (withdrawing is always allowed)', async () => {
    getUser.mockResolvedValue({
      data: { user: { ...ELIGIBLE_USER, email_confirmed_at: null } },
      error: null,
    });
    revokeConfirmation.mockResolvedValue({
      success: true,
      trust_level: 'SELF_DECLARED',
      confirmation_count: 0,
    });
    expect((await call(revokePOST)).status).toBe(200);
  });
});

describe.each([
  ['confirm', confirmPOST, confirmBadge],
  ['revoke', revokePOST, revokeConfirmation],
] as const)('POST /api/badges/:id/%s badge id validation', (_n, post, service) => {
  it.each(['not-a-uuid', '   ', '1; drop table'])(
    'returns 400 BAD_REQUEST for %j without calling the service',
    async (id) => {
      const res = await call(post, id);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('BAD_REQUEST');
      expect(service).not.toHaveBeenCalled();
    },
  );
});
