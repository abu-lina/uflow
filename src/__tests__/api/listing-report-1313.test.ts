// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Route-level checks only. The no-mock proof (real token, real row) is e2e/issue1313-report-listing.spec.ts.
const { state } = vi.hoisted(() => ({
  state: {
    session: null as null | { user: { id: string }; accessToken: string },
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown>; token: string | null }>,
    rpcResult: { data: 'ok', error: null } as { data: unknown; error: unknown },
    tokenUsed: null as string | null,
  },
}));

vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getCallerSession: async () => state.session,
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseCallerClient: async (token?: string | null) => {
    state.tokenUsed = token ?? null;
    return {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        state.rpcCalls.push({ fn, args, token: token ?? null });
        return state.rpcResult;
      },
    };
  },
  createSupabaseServerClient: () => {
    throw new Error('the anonymous SSR client must never be used for reports');
  },
}));

import { POST } from '@/app/api/listings/report/route';

const LISTING = '11111111-2222-4333-8444-555555555555';

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/listings/report', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

const valid = { listingType: 'provider', listingId: LISTING, reason: 'wrong_info', note: '' };

beforeEach(() => {
  state.session = { user: { id: 'user-1' }, accessToken: 'token-of-user-1' };
  state.rpcCalls = [];
  state.rpcResult = { data: 'ok', error: null };
  state.tokenUsed = null;
});

describe('#1313 POST /api/listings/report', () => {
  it("the route uses getCallerSession + createSupabaseCallerClient with the caller's token", async () => {
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(state.rpcCalls).toEqual([
      {
        fn: 'report_listing',
        args: {
          p_listing_type: 'provider',
          p_listing_id: LISTING,
          p_reason: 'wrong_info',
          p_note: null,
        },
        token: 'token-of-user-1',
      },
    ]);
  });

  it('signed out returns 401 and calls nothing', async () => {
    state.session = null;
    const res = await post(valid);
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('UNAUTHENTICATED');
    expect(state.rpcCalls).toEqual([]);
  });

  it.each([['yes'], [null], [{ status: 'ok' }], [true]])(
    'only exactly "ok" or "limit" from the database counts; %j is an error',
    async (data) => {
      state.rpcResult = { data, error: null };
      const res = await post(valid);
      expect(res.status).toBe(500);
      expect((await res.json()).code).toBe('UNKNOWN');
    },
  );

  it('6th report in 24 h: the route passes on "limit"', async () => {
    state.rpcResult = { data: 'limit', error: null };
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'limit' });
  });

  describe('input is validated at the route before the database', () => {
    it.each([
      ['listing type not in the allowlist', { ...valid, listingType: 'food' }],
      ['listing id not a uuid', { ...valid, listingId: 'not-a-uuid' }],
      ['reason not in the allowlist', { ...valid, reason: 'spam' }],
      ['note over 500 chars', { ...valid, note: 'x'.repeat(501) }],
      ['note not a string', { ...valid, note: 42 }],
      ['"Something else" with no note', { ...valid, reason: 'other', note: '' }],
      ['"Something else" with only spaces', { ...valid, reason: 'other', note: '  \n\t ' }],
      // Postgres text cannot hold NUL; refuse it here instead of a 500 from the database.
      ['note with a NUL byte', { ...valid, note: 'bad\u0000note' }],
      ['body is not an object', '"just a string"'],
      ['body is not JSON', '{nope'],
    ])('%s → 400, no call', async (_label, body) => {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('BAD_REQUEST');
      expect(state.rpcCalls).toEqual([]);
    });

    it('a note of exactly 500 chars is accepted and sent as typed', async () => {
      const note = 'y'.repeat(500);
      const res = await post({ ...valid, reason: 'other', note });
      expect(res.status).toBe(200);
      expect(state.rpcCalls[0].args.p_note).toBe(note);
    });

    it('community_service is an allowed listing type', async () => {
      const res = await post({ ...valid, listingType: 'community_service' });
      expect(res.status).toBe(200);
      expect(state.rpcCalls[0].args.p_listing_type).toBe('community_service');
    });
  });

  describe('database errors map to statuses', () => {
    it.each([
      ['P0002', 404, 'NOT_FOUND'],
      ['42501', 401, 'UNAUTHENTICATED'],
      ['22023', 400, 'BAD_REQUEST'],
      // An expired JWT, rejected by PostgREST: the user is asked to sign in again.
      ['PGRST301', 401, 'UNAUTHENTICATED'],
      // PostgREST v14 names an expired JWT PGRST303.
      ['PGRST303', 401, 'UNAUTHENTICATED'],
      // #1389: the account does not meet the badge rule (verified email, 7+ days, not banned).
      ['UF001', 403, 'INELIGIBLE_ACCOUNT'],
      ['XX000', 500, 'UNKNOWN'],
    ])('%s → %i %s', async (code, status, appCode) => {
      state.rpcResult = { data: null, error: { code, message: 'db said no' } };
      const res = await post(valid);
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(appCode);
      expect(JSON.stringify(body)).not.toContain('db said no');
    });
  });
});
