// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown>;
const { db, log, auth, rate } = vi.hoisted(() => ({
  db: {
    providers: [] as Row[],
    badge_types: [] as Row[],
    provider_badges: [] as Row[],
    badge_confirmations: [] as Row[],
    // Test switches
    raceOnce: false,
    confirmationError: null as null | { code: string; message: string },
  },
  log: [] as string[],
  auth: { user: null as null | Row },
  rate: { allowed: true },
}));

function client(name: 'user' | 'admin' | 'anon') {
  return {
    // The SSR client cannot see this app's sb-access-token cookie, so it is always anonymous (see server.ts).
    auth: {
      getUser: async () => ({ data: { user: name === 'anon' ? null : auth.user }, error: null }),
    },
    from(table: 'providers' | 'badge_types' | 'provider_badges' | 'badge_confirmations') {
      let op = 'select';
      let payload: Row = {};
      const filters: Array<[string, unknown]> = [];
      const rows = () => db[table].filter((r) => filters.every(([c, v]) => r[c] === v));
      const exec = (): { data: unknown; error: unknown } => {
        log.push(`${name}:${table}:${op}`);
        if (op === 'insert') {
          if (table === 'badge_confirmations' && db.confirmationError) {
            return { data: null, error: db.confirmationError };
          }
          if (table === 'provider_badges' && db.raceOnce) {
            db.raceOnce = false;
            db.provider_badges.push({
              id: 'badge-race',
              trust_level: 'SELF_DECLARED',
              confirmation_count: 0,
              ...payload,
            });
          }
          const key =
            table === 'provider_badges'
              ? ['provider_id', 'badge_type_id']
              : ['provider_badge_id', 'user_id'];
          if (db[table].some((r) => key.every((k) => r[k] === payload[k]))) {
            return { data: null, error: { code: '23505', message: 'duplicate key' } };
          }
          const row = {
            id: `${table}-${db[table].length + 1}`,
            trust_level: 'SELF_DECLARED',
            confirmation_count: 0,
            ...payload,
          };
          db[table].push(row);
          if (table === 'badge_confirmations') {
            const badge = db.provider_badges.find((b) => b.id === payload.provider_badge_id);
            // Like the real foreign key: a confirmation for a badge that does not exist is rejected.
            if (!badge)
              return { data: null, error: { code: '23503', message: 'foreign key violation' } };
            badge.confirmation_count = (badge.confirmation_count as number) + 1;
            if ((badge.confirmation_count as number) >= 5)
              badge.trust_level = 'COMMUNITY_CONFIRMED';
          }
          return { data: row, error: null };
        }
        return { data: rows(), error: null };
      };
      const api = {
        select: () => api,
        insert: (p: Row) => ((op = 'insert'), (payload = p), api),
        eq: (c: string, v: unknown) => (filters.push([c, v]), api),
        maybeSingle: async () => ({ data: (exec().data as Row[])[0] ?? null, error: null }),
        single: async () => {
          const r = exec();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        then: (res: (v: unknown) => unknown) => Promise.resolve(exec()).then(res),
      };
      return api;
    },
  };
}
const { callerClientFor } = vi.hoisted(() => ({ callerClientFor: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => client('anon'),
  createSupabaseCallerClient: async (token?: string) => (callerClientFor(token), client('user')),
}));
// The token that authenticated the user (the refreshed one after an expiry), not the raw cookie.
vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getCallerSession: async () =>
    auth.user ? { user: auth.user, accessToken: 'session-token' } : null,
}));
vi.mock('@/lib/supabase/admin', () => ({ getSupabaseAdmin: () => client('admin') }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => rate.allowed,
  getClientIdentifier: () => 'id',
}));

import { POST } from '@/app/api/providers/[id]/badges/confirm/route';

const PID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const OLD = '2020-01-01T00:00:00Z';
const post = (body: unknown, id = PID, raw?: string) =>
  POST(
    new NextRequest(`http://localhost/api/providers/${id}/badges/confirm`, {
      method: 'POST',
      body: raw ?? JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  log.length = 0;
  db.raceOnce = false;
  db.confirmationError = null;
  rate.allowed = true;
  auth.user = { id: 'u1', email_confirmed_at: OLD, created_at: OLD };
  db.providers = [
    {
      provider_id: PID,
      review_status: 'approved',
      has_prayer_space: true,
      muslim_owned: true,
      has_parking: false,
    },
  ];
  db.badge_types = [
    {
      id: 'bt-prayer',
      badge_key: 'PRAYER_FRIENDLY',
      provider_column_name: 'has_prayer_space',
      is_active: true,
    },
    {
      id: 'bt-muslim',
      badge_key: 'MUSLIM_OWNED',
      provider_column_name: 'muslim_owned',
      is_active: true,
    },
    {
      id: 'bt-parking',
      badge_key: 'HAS_PARKING',
      provider_column_name: 'has_parking',
      is_active: true,
    },
  ];
  db.provider_badges = [];
  db.badge_confirmations = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/providers/:id/badges/confirm', () => {
  it('lazily creates the badge row on the first confirmation, then confirms as the user', async () => {
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      confirmed: true,
      confirmation_count: 1,
      trust_level: 'SELF_DECLARED',
    });
    expect(data.id).toBe(db.provider_badges[0].id);
    expect(db.provider_badges).toHaveLength(1);
    expect(db.badge_confirmations).toEqual([
      expect.objectContaining({ user_id: 'u1', provider_badge_id: data.id }),
    ]);
  });

  it('inserts the confirmation with the user client only, so RLS and the eligibility trigger apply', async () => {
    await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(log).toContain('user:badge_confirmations:insert');
    expect(log.filter((l) => l.startsWith('admin:badge_confirmations'))).toEqual([]);
  });

  it('reuses an existing badge row instead of creating another', async () => {
    db.provider_badges = [
      {
        id: 'b-existing',
        provider_id: PID,
        badge_type_id: 'bt-prayer',
        trust_level: 'SELF_DECLARED',
        confirmation_count: 2,
      },
    ];
    const { data } = await (await post({ badgeKey: 'PRAYER_FRIENDLY' })).json();
    expect(data).toMatchObject({ id: 'b-existing', confirmation_count: 3 });
    expect(db.provider_badges).toHaveLength(1);
  });

  it('survives two first confirmations at once: the loser of the unique index reads the winner’s row', async () => {
    db.raceOnce = true;
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(200);
    expect(db.provider_badges).toHaveLength(1);
    expect((await res.json()).data.id).toBe('badge-race');
  });

  it('is idempotent when the user already confirmed (23505 on the confirmation)', async () => {
    await post({ badgeKey: 'PRAYER_FRIENDLY' });
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({ confirmed: true, confirmation_count: 1 });
  });

  it('reports the shield level once the fifth confirmation lands', async () => {
    db.provider_badges = [
      {
        id: 'b5',
        provider_id: PID,
        badge_type_id: 'bt-prayer',
        trust_level: 'SELF_DECLARED',
        confirmation_count: 4,
      },
    ];
    const { data } = await (await post({ badgeKey: 'PRAYER_FRIENDLY' })).json();
    expect(data).toMatchObject({ confirmation_count: 5, trust_level: 'COMMUNITY_CONFIRMED' });
  });

  it.each([
    ['a non-endorsable key', { badgeKey: 'MUSLIM_OWNED' }],
    ['an unknown key', { badgeKey: 'HALAL' }],
    ['a null key', { badgeKey: null }],
    ['an absent key', {}],
    ['a numeric key', { badgeKey: 7 }],
    ['an array body', []],
    ['a null body', null],
  ])('returns 400 BAD_REQUEST for %s and creates nothing', async (_n, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('BAD_REQUEST');
    expect(db.provider_badges).toHaveLength(0);
  });

  it('returns 400 for a body that is not JSON and for a non-UUID provider id', async () => {
    expect((await post(null, PID, '{not json')).status).toBe(400);
    expect((await post({ badgeKey: 'PRAYER_FRIENDLY' }, 'nope')).status).toBe(400);
  });

  it.each([
    [
      'the provider boolean is false',
      () => {
        db.providers[0].has_prayer_space = false;
      },
    ],
    [
      'the provider boolean is null',
      () => {
        db.providers[0].has_prayer_space = null;
      },
    ],
    [
      'the provider is not approved',
      () => {
        db.providers[0].review_status = 'pending';
      },
    ],
    [
      'the provider does not exist',
      () => {
        db.providers = [];
      },
    ],
  ])('returns 404 PROVIDER_NOT_AVAILABLE and creates nothing when %s', async (_n, arrange) => {
    arrange();
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('PROVIDER_NOT_AVAILABLE');
    expect(db.provider_badges).toHaveLength(0);
  });

  it('returns 401 when signed out, 429 when rate limited, 403 for an ineligible account, creating nothing', async () => {
    auth.user = null;
    expect((await post({ badgeKey: 'PRAYER_FRIENDLY' })).status).toBe(401);
    auth.user = { id: 'u1', email_confirmed_at: null, created_at: OLD };
    const ineligible = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(ineligible.status).toBe(403);
    expect((await ineligible.json()).error.code).toBe('INELIGIBLE_ACCOUNT');
    auth.user = { id: 'u1', email_confirmed_at: OLD, created_at: OLD };
    rate.allowed = false;
    expect((await post({ badgeKey: 'PRAYER_FRIENDLY' })).status).toBe(429);
    expect(db.provider_badges).toHaveLength(0);
  });

  it.each([
    ['42501', 'OWNER_CANNOT_ENDORSE'],
    ['UF001', 'INELIGIBLE_ACCOUNT'],
  ])('maps the database error %s from the insert trigger to %s', async (code, mapped) => {
    db.confirmationError = { code, message: 'x' };
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe(mapped);
  });

  it.each([
    ['provider_owner_id', 'owner'],
    ['user_created_id', 'creator'],
  ])(
    'rejects the listing %s with OWNER_CANNOT_ENDORSE before creating any badge row',
    async (field) => {
      db.providers[0][field] = 'u1';
      const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe('OWNER_CANNOT_ENDORSE');
      expect(db.provider_badges).toHaveLength(0);
      expect(log.filter((l) => l.endsWith('provider_badges:insert'))).toEqual([]);
    },
  );

  it('does not treat null owner columns as the caller', async () => {
    db.providers[0].provider_owner_id = null;
    db.providers[0].user_created_id = null;
    expect((await post({ badgeKey: 'PRAYER_FRIENDLY' })).status).toBe(200);
  });

  it.each([
    ['PGRST301', 'JWT expired'],
    ['PGRST303', 'JWT expired'],
  ])('maps an expired token from PostgREST (%s) to 401 UNAUTHENTICATED', async (code, message) => {
    db.confirmationError = { code, message };
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('writes with the token that authenticated the user, which can be a refreshed one', async () => {
    await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(callerClientFor).toHaveBeenCalledWith('session-token');
  });

  it('reads the provider boolean from badge_types.provider_column_name, not from a copy in code', async () => {
    // Point the prayer badge type at a different column: now has_parking (false on this provider) decides.
    db.badge_types[0].provider_column_name = 'has_parking';
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(404);
    expect(db.provider_badges).toHaveLength(0);
  });

  it.each([
    ['no mapped column', null],
    ['an empty column name', ''],
    ['a column name that is not a plain identifier', 'has_parking, provider_owner_id'],
  ])('returns 404 PROVIDER_NOT_AVAILABLE when the badge type has %s', async (_n, column) => {
    db.badge_types[0].provider_column_name = column;
    const res = await post({ badgeKey: 'PRAYER_FRIENDLY' });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('PROVIDER_NOT_AVAILABLE');
    expect(db.provider_badges).toHaveLength(0);
  });
});
