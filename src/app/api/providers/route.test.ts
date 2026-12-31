// @vitest-environment node
/**
 * Plan 263 — POST /api/providers
 *
 * Moves provider/service creation writes behind a server route using the
 * service-role client. Verifies actor derivation (session, not body),
 * payload allowlisting, storage-URL validation, rate limiting, and orphan
 * cleanup when a required child write fails.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

let POST: typeof import('@/app/api/providers/route').POST;

vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(() => true),
  getClientIdentifier: vi.fn(() => 'ip:127.0.0.1'),
}));

const STORAGE_ORIGIN = 'https://test.supabase.co';
const CATEGORY_UUID = '20c10efe-404b-4a39-bb81-5089a0332d78';

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:3000/api/providers', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

function validBody(over: Record<string, unknown> = {}) {
  return {
    creationMode: 'recommendation',
    entityType: 'provider',
    title: 'Test Restaurant',
    category: CATEGORY_UUID,
    description: '',
    isOnlineBusiness: false,
    street: 'Main 1',
    zip: '12345',
    city: 'Berlin',
    country: 'DE',
    latitude: null,
    longitude: null,
    website: '',
    instagram: '',
    phone: '',
    email: '',
    offers_ids: [],
    needs_ids: [],
    selectedCommunityServiceIds: [],
    tags: [],
    socialCategory: '',
    socialTitle: '',
    socialDescription: '',
    no_alcohol: true,
    no_pork: true,
    no_gambling: true,
    verification_method: 'online',
    has_certificate: false,
    certificate_url: '',
    imageUrls: [`${STORAGE_ORIGIN}/storage/v1/object/public/provider-images/providers/x.png`],
    ...over,
  };
}

interface AdminMocks {
  providerInsert: ReturnType<typeof vi.fn>;
  providerDeleteEq: ReturnType<typeof vi.fn>;
  locationInsert: ReturnType<typeof vi.fn>;
  engagementInsert: ReturnType<typeof vi.fn>;
}

function makeAdminClient(
  over: {
    failLocations?: boolean;
    failDelete?: boolean;
    failEngagements?: boolean;
    section?: 'food' | 'store' | 'ummah';
  } = {},
): {
  client: unknown;
  mocks: AdminMocks;
} {
  const providerInsert = vi.fn().mockResolvedValue({ error: null });
  const providerDeleteEq = vi
    .fn()
    .mockResolvedValue(over.failDelete ? { error: { message: 'delete denied' } } : { error: null });
  const locationInsert = vi
    .fn()
    .mockResolvedValue(
      over.failLocations ? { error: { message: 'row-level security violation' } } : { error: null },
    );
  const engagementInsert = vi
    .fn()
    .mockResolvedValue(
      over.failEngagements ? { error: { message: 'insert denied' } } : { error: null },
    );

  const client = {
    rpc: async (_fn: string, a: { p_city: string }) => ({ data: a.p_city, error: null }), // canonical_city stand-in (#1368)
    from: vi.fn((table: string) => {
      if (table === 'providers') {
        return {
          insert: (...args: unknown[]) => providerInsert(...args),
          update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
          delete: () => ({ eq: (...args: unknown[]) => providerDeleteEq(...args) }),
          select: () => ({
            // #606 R1 scan chain: .not().in().gt().order().limit() — empty
            // first page ends the keyset loop immediately.
            not: () => ({
              in: () => ({
                gt: () => ({
                  order: () => ({ limit: async () => ({ data: [], error: null }) }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'categories') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { applicable_section: over.section ?? 'food' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'cities') {
        return { select: async () => ({ data: [], error: null }) };
      }
      if (table === 'locations') {
        return { insert: (...args: unknown[]) => locationInsert(...args) };
      }
      if (table === 'food_providers' || table === 'store_providers') {
        return { upsert: vi.fn().mockResolvedValue({ error: null }) };
      }
      if (table === 'provider_offers' || table === 'provider_needs') {
        return {
          delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      if (table === 'badge_types') {
        return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      }
      if (table === 'provider_badges') {
        return { insert: vi.fn().mockResolvedValue({ error: null }) };
      }
      if (table === 'provider_engagements') {
        return { insert: (...args: unknown[]) => engagementInsert(...args) };
      }
      return { insert: vi.fn().mockResolvedValue({ error: null }) };
    }),
  };

  return { client, mocks: { providerInsert, providerDeleteEq, locationInsert, engagementInsert } };
}

function mockSession(userId: string | null) {
  return userId ? { id: userId, email: 'user@example.com' } : null;
}

describe('/api/providers POST', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STORAGE_ORIGIN);
    ({ POST } = await import('@/app/api/providers/route'));
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns 401 with no session and attempts no write', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession(null) as never);
    const { client, mocks } = makeAdminClient();
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const response = await POST(makeRequest(validBody()));

    expect(response.status).toBe(401);
    expect(mocks.providerInsert).not.toHaveBeenCalled();
    // The admin client is never even resolved for anonymous callers.
    expect(vi.mocked(getSupabaseAdmin)).not.toHaveBeenCalled();
  });

  it('authenticated owner submission sets provider_owner_id to the session user', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient();
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const response = await POST(makeRequest(validBody({ creationMode: 'owner' })));

    expect(response.status).toBe(200);
    const payload = mocks.providerInsert.mock.calls[0][0][0];
    expect(payload.user_created_id).toBe('user-1');
    expect(payload.provider_owner_id).toBe('user-1');
  });

  it.each([true, false])(
    '#1330: a draft saved before the hide-address switch was removed (showAddress: %s) still submits, and the flag reaches no insert',
    async (showAddress) => {
      const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
      const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

      vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
      const { client, mocks } = makeAdminClient();
      vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

      const response = await POST(makeRequest(validBody({ creationMode: 'owner', showAddress })));

      expect(response.status).toBe(200);
      const written = JSON.stringify([
        mocks.providerInsert.mock.calls,
        mocks.locationInsert.mock.calls,
      ]);
      expect(written).not.toMatch(/show_?[aA]ddress/);
    },
  );

  it('#1038: an owner POST for a store category without offers is rejected with OFFERS_REQUIRED', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient({ section: 'store' });
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const response = await POST(makeRequest(validBody({ creationMode: 'owner', offers_ids: [] })));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'OFFERS_REQUIRED', field: 'offers_ids' });
    expect(mocks.providerInsert).not.toHaveBeenCalled();
  });

  it('authenticated recommendation sets user_created_id but null provider_owner_id', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient();
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const response = await POST(makeRequest(validBody({ creationMode: 'recommendation' })));

    expect(response.status).toBe(200);
    const payload = mocks.providerInsert.mock.calls[0][0][0];
    expect(payload.user_created_id).toBe('user-1');
    expect(payload.provider_owner_id).toBeNull();
  });

  it('links selected community services via provider_engagements through the admin client', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient();
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const serviceId = '9f3a1c2e-7b4d-4e5f-9a6b-0c1d2e3f4a5b';
    const response = await POST(
      makeRequest(validBody({ selectedCommunityServiceIds: [serviceId] })),
    );

    expect(response.status).toBe(200);
    const insertedId = mocks.providerInsert.mock.calls[0][0][0].provider_id;
    expect(mocks.engagementInsert).toHaveBeenCalledWith({
      initiating_provider_id: insertedId,
      engaged_provider_id: serviceId,
    });
  });

  it('does not fail the submission when a provider_engagements insert fails', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient({ failEngagements: true });
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const serviceId = '9f3a1c2e-7b4d-4e5f-9a6b-0c1d2e3f4a5b';
    const response = await POST(
      makeRequest(validBody({ selectedCommunityServiceIds: [serviceId] })),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.provider_id).toBeTruthy();
    // The engagement insert was attempted and failed, but the provider stays.
    expect(mocks.engagementInsert).toHaveBeenCalled();
    expect(mocks.providerDeleteEq).not.toHaveBeenCalled();
  });

  it('rejects a body carrying server-owned columns', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    for (const key of ['provider_id', 'user_created_id', 'provider_owner_id', 'review_status']) {
      const response = await POST(makeRequest(validBody({ [key]: 'spoofed' })));
      expect(response.status, `${key} should be rejected`).toBe(400);
    }
  });

  it('rejects imageUrls that do not point at our Supabase storage', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(
      makeRequest(validBody({ imageUrls: ['https://evil.example.com/x.png'] })),
    );
    expect(response.status).toBe(400);
  });

  it('rejects a certificate_url that does not point at our Supabase storage', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(
      makeRequest(validBody({ certificate_url: 'https://evil.example.com/cert.pdf' })),
    );
    expect(response.status).toBe(400);
  });

  it("rejects a certificate_url that points at another user's certificate (#1031)", async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(
      makeRequest(
        validBody({
          has_certificate: true,
          certificate_url: `${STORAGE_ORIGIN}/storage/v1/object/public/provider-certificates/certificates/victim-x.pdf`,
        }),
      ),
    );
    expect(response.status).toBe(400);
  });

  it('rejects a certificate_url outside provider-certificates (#1031)', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(
      makeRequest(
        validBody({
          certificate_url: `${STORAGE_ORIGIN}/storage/v1/object/public/provider-images/certificates/user-1-x.pdf`,
        }),
      ),
    );
    expect(response.status).toBe(400);
  });

  it('accepts my own uploaded certificate (#1031)', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(
      makeRequest(
        validBody({
          has_certificate: true,
          certificate_url: `${STORAGE_ORIGIN}/storage/v1/object/public/provider-certificates/certificates/user-1-x.pdf`,
        }),
      ),
    );
    expect(response.status).not.toBe(400);
  });

  it('returns 400 for a missing title', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const body = validBody();
    delete (body as Record<string, unknown>).title;
    const response = await POST(makeRequest(body));
    expect(response.status).toBe(400);
  });

  it('returns 400 for a non-uuid category', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);

    const response = await POST(makeRequest(validBody({ category: 'not-a-uuid' })));
    expect(response.status).toBe(400);
  });

  it('returns 429 when rate limited', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { checkRateLimit } = await import('@/lib/rate-limit');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    vi.mocked(checkRateLimit).mockReturnValueOnce(false);

    const response = await POST(makeRequest(validBody()));
    expect(response.status).toBe(429);
  });

  it('deletes the provider row when a required child write fails (no orphans)', async () => {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin');

    vi.mocked(getUserFromCookie).mockResolvedValue(mockSession('user-1') as never);
    const { client, mocks } = makeAdminClient({ failLocations: true });
    vi.mocked(getSupabaseAdmin).mockReturnValue(client as never);

    const response = await POST(makeRequest(validBody()));

    expect(response.status).toBe(500);
    const insertedId = mocks.providerInsert.mock.calls[0][0][0].provider_id;
    expect(mocks.providerDeleteEq).toHaveBeenCalledWith('provider_id', insertedId);
  });
});
