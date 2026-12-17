/**
 * Issue #1121, review round 1. Real roles and real providerEdit; only the database is faked.
 * admin_update_provider (migration 139) writes 'online' when the extension payload has no
 * verification_method, so an extension edit that leaves the method out must carry the stored one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/getUserFromCookie', () => ({ getUserFromCookie: vi.fn() }));
vi.mock('@/services/admin/halal-gate', () => ({
  checkHalalAttestation: vi.fn(async () => ({ allAttested: true })),
}));
vi.mock('@/services/admin/providers', () => ({
  updateProviderReview: vi.fn(),
  REVIEW_RPC_UNAVAILABLE_MESSAGE: 'unavailable',
}));
vi.mock('@/lib/audit/adminAudit', () => ({
  logAdminAction: vi.fn(),
  getClientIp: vi.fn(() => '127.0.0.1'),
  getUserAgent: vi.fn(() => 'test-agent'),
}));
vi.mock('@/lib/logging/structuredLogger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  getRequestMetadata: vi.fn(() => ({})),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimiters: { adminReview: { perHour: vi.fn(() => true), perMinute: vi.fn(() => true) } },
  getClientIdentifier: vi.fn(() => 'user:test'),
}));

const rpc = vi.fn();
let dbRole: string;
let listingType: string;
let methods: Record<'food_providers' | 'store_providers', string | null>;
let extReadError: { message: string } | null;

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc,
    from: (table: string) => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      const row = () => {
        if (table === 'users') return { role: dbRole };
        if (table === 'providers') {
          return {
            listing_type: listingType,
            muslim_owned: false,
            food_providers: { verification_method: methods.food_providers },
            store_providers: { verification_method: methods.store_providers },
          };
        }
        return { verification_method: methods[table as keyof typeof methods] };
      };
      c.maybeSingle = async () =>
        table in methods && extReadError
          ? { data: null, error: extReadError }
          : { data: row(), error: null };
      c.single = async () => ({ data: row(), error: null });
      // getUserRole awaits the builder itself and reads rows.
      c.then = (resolve: (v: unknown) => void) => resolve({ data: [row()], error: null });
      return c;
    },
  }),
}));

import { PATCH } from '@/app/api/admin/edit-provider/route';
import { getUserFromCookie } from '@/lib/supabase/getUserFromCookie';

const providerId = '123e4567-e89b-12d3-a456-426614174000';
const edit = (fields: Record<string, unknown>) =>
  PATCH(
    new Request('http://localhost:3000/api/admin/edit-provider', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, ...fields }),
    }),
  );
const sentMethod = () => {
  const data = rpc.mock.calls[0][1].p_data as Record<string, Record<string, unknown>>;
  return (data.food_providers ?? data.store_providers)?.verification_method;
};

beforeEach(() => {
  vi.clearAllMocks();
  // JWT metadata claims admin on every request; only the users row may decide.
  vi.mocked(getUserFromCookie).mockResolvedValue({
    id: 'u1',
    user_metadata: { role: 'admin' },
  } as never);
  dbRole = 'moderator';
  listingType = 'food';
  methods = { food_providers: 'onsite', store_providers: 'onsite' };
  extReadError = null;
  rpc.mockResolvedValue({
    data: { provider_id: providerId, provider_name: 'P', review_status: 'approved' },
    error: null,
  });
});

describe('edit-provider keeps a stored verification method the request leaves out', () => {
  it.each(['food', 'store'])(
    'moderator edits an extension field on a %s listing: stored onsite is sent to the RPC',
    async (type) => {
      listingType = type;
      const res = await edit({ listingType: type, noAlcohol: true });
      expect(res.status).toBe(200);
      expect(sentMethod()).toBe('onsite');
    },
  );

  it('moderator sends a null method: stored onsite is sent to the RPC', async () => {
    const res = await edit({ listingType: 'food', noAlcohol: true, verificationMethod: null });
    expect(res.status).toBe(200);
    expect(sentMethod()).toBe('onsite');
  });

  it('admin who leaves the method out keeps the stored onsite', async () => {
    dbRole = 'admin';
    expect((await edit({ listingType: 'food', noAlcohol: true })).status).toBe(200);
    expect(sentMethod()).toBe('onsite');
  });

  it.each(['food', 'store'])(
    'a failing stored-method read on a %s listing returns 500 before the RPC',
    async (type) => {
      listingType = type;
      extReadError = { message: 'connection reset' };
      expect((await edit({ listingType: type, noAlcohol: true })).status).toBe(500);
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it('stored null with the method left out still gets the system default', async () => {
    methods.food_providers = null;
    expect((await edit({ listingType: 'food', noAlcohol: true })).status).toBe(200);
    expect(sentMethod()).toBeUndefined();
  });
});

describe('role comes from the public.users row, not JWT user_metadata', () => {
  it('JWT says admin, users row says moderator: changing the method is 403 and nothing is written', async () => {
    const res = await edit({ listingType: 'food', verificationMethod: 'online' });
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('users row says admin: the same change is written', async () => {
    dbRole = 'admin';
    const res = await edit({ listingType: 'food', verificationMethod: 'online' });
    expect(res.status).toBe(200);
    expect(sentMethod()).toBe('online');
  });
});
