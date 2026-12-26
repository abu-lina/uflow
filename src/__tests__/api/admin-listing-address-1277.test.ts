// @vitest-environment node
/**
 * #1277 AC10 (server side) — PATCH /api/admin/listing-address. Only admins change a listing's address.
 * The real-token proof (a real moderator JWT against the real database) is e2e/issue1277-listing-address.spec.ts;
 * these tests pin the route's own decisions and the error contract the dashboard field reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const UUID = '11111111-2222-3333-4444-555555555555';

const h = vi.hoisted(() => ({
  session: null as null | { user: { id: string }; accessToken: string },
  role: 'admin' as string,
  dbResult: { data: null as unknown, error: null as null | { code: string; message: string } },
  writes: [] as { payload: unknown; token: string | null | undefined; filters: unknown[] }[],
  audit: [] as unknown[],
  logged: [] as unknown[],
  oldAddress: 'old-name-stuttgart' as string | null,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getCallerSession: async () => h.session,
  getUserFromCookie: async () => h.session?.user ?? null,
}));
vi.mock('@/lib/auth/roles', () => ({
  isAdmin: async () => h.role === 'admin',
  isAdminOrModerator: async () => h.role === 'admin' || h.role === 'moderator',
  getUserRole: async () => h.role,
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseCallerClient: async (token?: string | null) => ({
    from: () => {
      const write = { payload: null as unknown, token, filters: [] as unknown[] };
      const api = {
        update: (p: unknown) => ((write.payload = p), api),
        eq: (...a: unknown[]) => (write.filters.push(['eq', ...a]), api),
        not: (...a: unknown[]) => (write.filters.push(['not', ...a]), api),
        select: () => api,
        // A read (no update payload) answers the current address; a write records itself.
        maybeSingle: async () => ({ data: { listing_address: h.oldAddress }, error: null }),
        single: async () => (h.writes.push(write), h.dbResult),
      };
      return api;
    },
  }),
}));
vi.mock('@/lib/logging/structuredLogger', () => ({
  logger: { error: (...a: unknown[]) => void h.logged.push(a), warn: vi.fn(), info: vi.fn() },
  getRequestMetadata: () => ({}),
}));
vi.mock('@/lib/audit/adminAudit', () => ({
  logAdminAction: async (...a: unknown[]) => void h.audit.push(a),
  getClientIp: () => '127.0.0.1',
  getUserAgent: () => 'vitest',
}));

async function patch(body: unknown) {
  const { PATCH } = await import('@/app/api/admin/listing-address/route');
  return PATCH(
    new Request('http://localhost/api/admin/listing-address', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('#1277 PATCH /api/admin/listing-address', () => {
  beforeEach(() => {
    vi.resetModules();
    h.session = { user: { id: 'admin-1' }, accessToken: 'admin-jwt' };
    h.role = 'admin';
    h.dbResult = {
      data: { listing_address: 'new-name-stuttgart', listing_type: 'food' },
      error: null,
    };
    h.writes = [];
    h.audit = [];
    h.logged = [];
    h.oldAddress = 'old-name-stuttgart';
  });

  it('an admin changes the address, written with their own token, and it is audited', async () => {
    const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { listing_address: 'new-name-stuttgart', listing_type: 'food' },
    });
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0].payload).toEqual({ listing_address: 'new-name-stuttgart' });
    expect(h.writes[0].token).toBe('admin-jwt');
    expect(h.audit).toHaveLength(1);
  });

  it('the audit entry records the old and the new address', async () => {
    await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(h.audit[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: 'old-name-stuttgart', to: 'new-name-stuttgart' }),
      ]),
    );
  });

  it('an unexpected database error is logged on the server and never echoed to the client', async () => {
    h.dbResult = { data: null, error: { code: 'XX000', message: 'secret internal detail' } };
    const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret internal detail');
    expect(JSON.stringify(h.logged)).toContain('secret internal detail');
  });

  it('signed out: 401 and no write', async () => {
    h.session = null;
    const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(401);
    expect(h.writes).toHaveLength(0);
  });

  it.each(['moderator', 'owner', 'user'])(
    'a %s gets 403 (code 42501) before any database write',
    async (role) => {
      h.role = role;
      const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('42501');
      expect(h.writes).toHaveLength(0);
    },
  );

  it.each([
    ['upper case', 'New-Name'],
    ['a space', 'new name'],
    ['an ID shape', UUID],
    ['101 characters', 'a'.repeat(101)],
    ['empty', ''],
  ])('an address with %s is refused with 400 (code 23514) and no write', async (_l, value) => {
    const res = await patch({ providerId: UUID, listingAddress: value });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('23514');
    expect(h.writes).toHaveLength(0);
  });

  it('a bad provider id is refused with 400 and no write', async () => {
    const res = await patch({ providerId: 'not-a-uuid', listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(400);
    expect(h.writes).toHaveLength(0);
  });

  it.each([
    ['23505', 409],
    ['23514', 400],
    ['42501', 403],
  ])('database refusal %s comes back as %i with the same code', async (code, status) => {
    h.dbResult = { data: null, error: { code, message: 'refused' } };
    const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
  });

  it('a listing without an address (not approved yet) is not given one: 404', async () => {
    h.dbResult = { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    const res = await patch({ providerId: UUID, listingAddress: 'new-name-stuttgart' });
    expect(res.status).toBe(404);
    expect(h.writes[0].filters).toContainEqual(['not', 'listing_address', 'is', null]);
  });
});
