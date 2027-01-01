/**
 * #1370: saving a changed address looks up the map position at once. Live test on the local
 * Supabase stack: a real admin token, the real route, the real admin_update_provider RPC and the real
 * list API. Only the Nominatim request is stubbed; every other fetch goes out unchanged.
 *
 * Gate: runs when `supabase status` reports a local stack (127.0.0.1 / localhost), like the other
 * live suites; otherwise one test announces the skip.
 */
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function localStack(): { url: string; anon: string; service: string } | null {
  try {
    const s = JSON.parse(
      execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf-8', stdio: 'pipe' }),
    ) as Record<string, string | undefined>;
    const url = s.API_URL ?? '';
    const anon = s.ANON_KEY ?? s.PUBLISHABLE_KEY;
    const service = s.SERVICE_ROLE_KEY ?? s.SECRET_KEY;
    const host = new URL(url).hostname;
    if (!anon || !service || !['127.0.0.1', 'localhost'].includes(host)) return null;
    return { url, anon, service };
  } catch {
    return null;
  }
}

const STACK = localStack();
// Only read inside the gated suite, where STACK is set.
const S = STACK ?? { url: '', anon: '', service: '' };

// The route reads the caller from cookies; the value is a real access token from the local stack.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => Array.from(jar).map(([name, value]) => ({ name, value })),
    set: () => {},
  }),
}));
// Pacing only (1 request/s policy); the request itself is the stubbed edge below.
vi.mock('@/lib/geocoding/nominatim.server', () => ({ acquireNominatimSlot: async () => {} }));
// The route's pre-save read can be made to fail; the service's own reads stay real.
const preSaveRead = vi.hoisted(() => ({ fail: false }));
vi.mock('@/features/providers/services/geocode-on-approval.server', async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import('@/features/providers/services/geocode-on-approval.server')
    >();
  return {
    ...real,
    readAddressSnapshot: async (id: string) =>
      preSaveRead.fail ? null : real.readAddressSnapshot(id),
  };
});

const HIT = { lat: 48.3984, lon: 9.9916 };
type Answer = 'hit' | 'miss' | 'down';
const nominatimAnswers: Answer[] = [];
const nominatimStreets: (string | null)[] = [];
const realFetch = globalThis.fetch;

function stubNominatim() {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://nominatim.openstreetmap.org/')) return realFetch(input, init);
    nominatimStreets.push(new URL(url).searchParams.get('street'));
    const answer = nominatimAnswers.shift() ?? 'miss';
    if (answer === 'down') return new Response('{}', { status: 503 });
    const body = answer === 'hit' ? [{ lat: String(HIT.lat), lon: String(HIT.lon) }] : [];
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

let db: SupabaseClient;
const userIds: string[] = [];
const providerIds: string[] = [];
const PASSWORD = `e2e-1370-${randomUUID()}`;

// A fresh user per test keeps each under the per-admin rate limit (10 saves a minute).
async function signInAs(role: 'admin' | 'moderator'): Promise<void> {
  const email = `e2e-1370-${role}-${randomUUID().slice(0, 8)}@uflow.test`;
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  userIds.push(data.user.id);
  const { error: roleError } = await db
    .from('users')
    .upsert({ user_id: data.user.id, email, role }, { onConflict: 'user_id' });
  if (roleError) throw roleError;
  const res = await realFetch(`${S.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: S.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const { access_token } = (await res.json()) as { access_token: string };
  jar.clear();
  jar.set('sb-access-token', access_token);
}

type Loc = {
  location_id?: string;
  is_primary: boolean;
  address_street: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  location_latitude?: number | null;
  location_longitude?: number | null;
  created_at?: string;
};

async function seed(provider: Record<string, unknown>, locations: Loc[] = []): Promise<string> {
  const { data, error } = await db
    .from('providers')
    .insert({
      provider_name: `E2E 1370 live ${randomUUID().slice(0, 8)}`,
      listing_type: 'ummah',
      review_status: 'approved',
      address_country: 'DE',
      ...provider,
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  const id = data.provider_id as string;
  providerIds.push(id);
  for (const loc of locations) {
    const { error: locError } = await db
      .from('locations')
      .insert({ provider_id: id, address_city: 'Ulm', ...loc });
    if (locError) throw locError;
  }
  return id;
}

const locationsOf = async (id: string) => {
  const { data } = await db
    .from('locations')
    .select(
      'location_id, is_primary, address_street, address_zip, address_city, location_latitude, location_longitude, created_at',
    )
    .eq('provider_id', id)
    .order('created_at');
  return (data ?? []) as Required<Loc>[];
};

async function save(id: string, fields: Record<string, unknown>) {
  const { PATCH } = await import('@/app/api/admin/edit-provider/route');
  const res = await PATCH(
    new Request('http://localhost:3000/api/admin/edit-provider', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: id, ...fields }),
    }),
  );
  return {
    status: res.status,
    data: ((await res.json()) as { data: Record<string, unknown> }).data,
  };
}

async function onNoPositionList(id: string): Promise<boolean> {
  const { GET } = await import('@/app/api/admin/no-map-position/route');
  const res = await GET(new Request('http://localhost:3000/api/admin/no-map-position'));
  const json = (await res.json()) as { data: { providerId: string }[] };
  return json.data.some((row) => row.providerId === id);
}

it.runIf(!STACK)('#1370 live geocode-on-save tests skipped: no local Supabase stack', () => {
  expect(STACK).toBeNull();
  // #1384: the CI step sets this, so a stack the gate cannot find fails instead of passing as a skip.
  expect(
    process.env.REQUIRE_LIVE_STACK,
    'REQUIRE_LIVE_STACK set but no local stack',
  ).toBeUndefined();
});

describe.skipIf(!STACK)('#1370 geocode on address save (real route and RPC)', () => {
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]) {
      saved[key] = process.env[key];
    }
    process.env.NEXT_PUBLIC_SUPABASE_URL = S.url;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = S.anon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = S.service;
    db = createClient(S.url, S.service, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    stubNominatim();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    for (const id of providerIds) {
      await db.from('locations').delete().eq('provider_id', id);
      await db.from('providers').delete().eq('provider_id', id);
    }
    for (const id of userIds) await db.auth.admin.deleteUser(id);
    for (const [key, value] of Object.entries(saved)) process.env[key] = value;
  });

  const reset = () => {
    nominatimAnswers.length = 0;
    nominatimStreets.length = 0;
    preSaveRead.fail = false;
  };

  it('(a) an unknown street says "not found"; the corrected street is then looked up, pinned and leaves the list', async () => {
    reset();
    await signInAs('admin');
    const typo = 'Heidesraße 149';
    const id = await seed({ address_street: typo, address_city: 'Ulm' }, [
      { is_primary: true, address_street: typo },
    ]);
    expect(await onNoPositionList(id)).toBe(true);

    nominatimAnswers.push('miss');
    const first = await save(id, { addressStreet: 'Heidesrasse 149x', addressCity: 'Ulm' });
    expect(first.status).toBe(200);
    expect(first.data.mapPosition).toBe('not_found');
    // No coordinates yet, so the location follows what the admin just saved.
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Heidesrasse 149x',
      location_latitude: null,
    });

    nominatimAnswers.push('hit');
    const second = await save(id, { addressStreet: 'Heidestraße 149', addressCity: 'Ulm' });
    expect(second.data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Heidesrasse 149x', 'Heidestraße 149']);
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Heidestraße 149',
      location_latitude: HIT.lat,
      location_longitude: HIT.lon,
    });
    expect(await onNoPositionList(id)).toBe(false);
  });

  it('(b) a primary location without coordinates and a different street takes the new listing address and is looked up', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5 89073 Ulm', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Q4, 6-8' },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, {
      addressStreet: 'Hauptstr. 5',
      addressZip: '89073',
      addressCity: 'Ulm',
    });
    expect(res.data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Hauptstr. 5']);
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Hauptstr. 5',
      address_zip: '89073',
      location_latitude: HIT.lat,
    });
  });

  it('(b) a primary location without coordinates and an empty street takes the new listing address and is looked up', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: null, address_city: 'Ulm' }, [
      { is_primary: true, address_street: null },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, {
      addressStreet: 'Münsterplatz 1',
      addressZip: '89073',
      addressCity: 'Ulm',
    });
    expect(res.data.mapPosition).toBe('geocoded');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Münsterplatz 1',
      location_latitude: HIT.lat,
    });
  });

  it('(c) a location with coordinates and its own address is never overwritten by a listing address change', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Bahnhofstr. 9',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
      { is_primary: false, address_street: 'Olgastr. 3' },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, { addressStreet: 'Neue Str. 1', addressCity: 'Ulm' });
    expect(res.status).toBe(200);
    // The pinless second location is retried with its own street; the listing's is never used.
    expect(nominatimStreets).toEqual(['Olgastr. 3']);
    const [primary] = (await locationsOf(id)).filter((l) => l.is_primary);
    expect(primary).toMatchObject({
      address_street: 'Bahnhofstr. 9',
      location_latitude: 1.5,
      location_longitude: 2.5,
    });
  });

  it('a listing address change on a pinned listing that fails the lookup clears the pin: the listing is on the list and a plain re-save retries', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    nominatimAnswers.push('miss');
    expect(
      (await save(id, { addressStreet: 'Nowhere 1', addressCity: 'Ulm' })).data.mapPosition,
    ).toBe('not_found');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Nowhere 1',
      location_latitude: null,
      location_longitude: null,
    });
    expect(await onNoPositionList(id)).toBe(true);

    nominatimAnswers.push('hit');
    expect((await save(id, { providerName: 'E2E 1370 retry' })).data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Nowhere 1', 'Nowhere 1']);
    expect(await onNoPositionList(id)).toBe(false);
  });

  it('with no primary location, the oldest location (created_at) gets the position', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: null, address_city: 'Ulm' }, [
      { is_primary: false, address_street: null, created_at: '2026-01-02T00:00:00Z' },
      { is_primary: false, address_street: null, created_at: '2026-01-01T00:00:00Z' },
    ]);
    nominatimAnswers.push('hit');
    await save(id, { addressStreet: 'Münsterplatz 1', addressZip: '89073', addressCity: 'Ulm' });
    const [oldest, newer] = await locationsOf(id);
    expect(oldest.created_at.startsWith('2026-01-01')).toBe(true);
    expect(oldest.location_latitude).toBe(HIT.lat);
    expect(newer.location_latitude).toBeNull();
  });

  it('a listing with no location gets a primary location with the found position', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: null, address_city: 'Ulm' });
    nominatimAnswers.push('hit');
    await save(id, { addressStreet: 'Münsterplatz 1', addressZip: '89073', addressCity: 'Ulm' });
    expect(await locationsOf(id)).toEqual([
      expect.objectContaining({
        is_primary: true,
        address_street: 'Münsterplatz 1',
        location_latitude: HIT.lat,
      }),
    ]);
  });

  it('a changed street on the location itself (locations editor) is looked up on that location', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Hauptstr. 5' },
    ]);
    const [loc] = await locationsOf(id);
    nominatimAnswers.push('hit');
    const res = await save(id, {
      locations: [
        { location_id: loc.location_id, is_primary: true, address_street: 'Münsterplatz 1' },
      ],
    });
    expect(res.data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Münsterplatz 1']);
  });

  it('(C) an in-sync listing with coordinates: an unchanged save or re-sent locations never geocode', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const [loc] = await locationsOf(id);
    const a = await save(id, { providerName: 'E2E 1370 renamed' });
    const b = await save(id, {
      locations: [
        { location_id: loc.location_id, is_primary: true, address_street: 'Hauptstr. 5' },
      ],
    });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.data.mapPosition, b.data.mapPosition]).toEqual([undefined, undefined]);
    expect(nominatimStreets).toEqual([]);
  });

  it('a geocoder outage on a listing address change says "could not be saved"; the pin is cleared and the location has the new street', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    nominatimAnswers.push('down');
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBe('failed');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Münsterplatz 1',
      location_latitude: null,
    });
  });

  it('clearing the address (online business) looks nothing up and reports nothing', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' });
    const res = await save(id, {
      addressStreet: null,
      addressZip: null,
      addressCity: null,
      addressCountry: null,
    });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
  });

  it('(C) an in-sync listing with coordinates and a failed pre-save read: no lookup, no warning', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    preSaveRead.fail = true;
    const res = await save(id, { providerName: 'E2E 1370 renamed', addressStreet: 'Hauptstr. 5' });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
  });

  it('(F) changed locations sent with a failed pre-save read say "could not be saved"', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
      {
        is_primary: false,
        address_street: 'Olgastr. 3',
        location_latitude: 3.5,
        location_longitude: 4.5,
      },
    ]);
    const locs = await locationsOf(id);
    const [primary, second] = [locs.find((l) => l.is_primary), locs.find((l) => !l.is_primary)];
    if (!primary || !second) throw new Error('seed: two locations expected');
    preSaveRead.fail = true;
    const res = await save(id, {
      locations: [
        ...locs
          .filter((l) => l.is_primary)
          .map((l) => ({ location_id: l.location_id, is_primary: true })),
        { location_id: second.location_id, is_primary: false, address_street: 'Olgastr. 4' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBe('failed');
  });

  it('a failed pre-save read never looks up the old street of a pinless location, and warns', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Alte Str. 1', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Alte Str. 1' },
    ]);
    preSaveRead.fail = true;
    nominatimAnswers.push('hit');
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBe('failed');
    expect(nominatimStreets).toEqual([]);
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Alte Str. 1',
      location_latitude: null,
    });
  });

  it('a listing with no location and a failed pre-save read is not looked up and warns', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' });
    preSaveRead.fail = true;
    nominatimAnswers.push('hit');
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBe('failed');
    expect(nominatimStreets).toEqual([]);
  });

  it('(A) after "could not be saved", a plain re-save with no edits looks up again and pins the listing', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    nominatimAnswers.push('down');
    const first = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(first.data.mapPosition).toBe('failed');

    nominatimAnswers.push('hit');
    const retry = await save(id, { providerName: 'E2E 1370 retry' });
    expect(retry.data.mapPosition).toBe('geocoded');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Münsterplatz 1',
      location_latitude: HIT.lat,
      location_longitude: HIT.lon,
    });
    const again = await save(id, { providerName: 'E2E 1370 retry 2' });
    expect(again.data.mapPosition).toBeUndefined();
  });

  it('a single location with a pin and a textually different street is not touched by an unrelated save', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstraße 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, { providerName: 'E2E 1370 unrelated' });
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Hauptstraße 5',
      location_latitude: 1.5,
      location_longitude: 2.5,
    });
  });

  it('a locations-editor edit of a pinned single location clears its pin and looks up the edited address; an unrelated save then leaves it alone', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const [loc] = await locationsOf(id);
    nominatimAnswers.push('hit', 'hit');
    const edit = await save(id, {
      locations: [{ location_id: loc.location_id, is_primary: true, address_street: 'Olgastr. 3' }],
    });
    expect(edit.data.mapPosition).toBe('geocoded');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Olgastr. 3',
      location_latitude: HIT.lat,
    });
    const unrelated = await save(id, { providerName: 'E2E 1370 unrelated' });
    expect(unrelated.data.mapPosition).toBeUndefined();
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Olgastr. 3',
      location_latitude: HIT.lat,
    });
    expect(nominatimStreets).toEqual(['Olgastr. 3']);
  });

  it('a locations-editor edit that misses leaves that location pinless (old pin cleared)', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const [loc] = await locationsOf(id);
    nominatimAnswers.push('miss');
    const res = await save(id, {
      locations: [{ location_id: loc.location_id, is_primary: true, address_street: 'Nowhere 9' }],
    });
    expect(res.data.mapPosition).toBe('not_found');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Nowhere 9',
      location_latitude: null,
    });
    expect(await onNoPositionList(id)).toBe(true);
  });

  it('a locations-editor edit of a second pinned location re-pins that location only', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
      {
        is_primary: false,
        address_street: 'Olgastr. 3',
        location_latitude: 3.5,
        location_longitude: 4.5,
      },
    ]);
    const locs = await locationsOf(id);
    const second = locs.find((l) => !l.is_primary);
    if (!second) throw new Error('seed: second location expected');
    nominatimAnswers.push('hit');
    const res = await save(id, {
      locations: [
        ...locs
          .filter((l) => l.is_primary)
          .map((l) => ({ location_id: l.location_id, is_primary: true })),
        { location_id: second.location_id, is_primary: false, address_street: 'Olgastr. 9' },
      ],
    });
    expect(res.data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Olgastr. 9']);
    const after = await locationsOf(id);
    expect(after.find((l) => l.is_primary)).toMatchObject({ location_latitude: 1.5 });
    expect(after.find((l) => !l.is_primary)).toMatchObject({
      address_street: 'Olgastr. 9',
      location_latitude: HIT.lat,
    });
  });

  it('listing and primary location address changed in one save: the old pin is cleared and the edited location address is looked up', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const [loc] = await locationsOf(id);
    nominatimAnswers.push('hit');
    const res = await save(id, {
      addressStreet: 'Münsterplatz 1',
      addressCity: 'Ulm',
      locations: [{ location_id: loc.location_id, is_primary: true, address_street: 'Olgastr. 3' }],
    });
    expect(res.data.mapPosition).toBe('geocoded');
    expect(nominatimStreets).toEqual(['Olgastr. 3']);
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Olgastr. 3',
      location_latitude: HIT.lat,
    });
  });

  it('(G) a listing with only a city never blanks the street of a pinless location on an unrelated save', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: null, address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Alte Str. 1' },
    ]);
    await save(id, { providerName: 'E2E 1370 unrelated' });
    expect((await locationsOf(id))[0]).toMatchObject({ address_street: 'Alte Str. 1' });
  });

  it('(G) changing the listing to a city-only address neither copies it nor clears the pin', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    await save(id, { addressStreet: null, addressCity: 'Ulm' });
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Hauptstr. 5',
      location_latitude: 1.5,
    });
    expect(nominatimStreets).toEqual([]);
  });

  it('(H) an images-only save (images page) runs no lookup', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Münsterplatz 1', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Münsterplatz 1' },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, { providerImages: JSON.stringify({ urls: [] }) });
    expect(res.status).toBe(200);
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
  });

  it('a changed listing address with a failed pre-save read says "could not be saved" and leaves the pin alone', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    preSaveRead.fail = true;
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.data.mapPosition).toBe('failed');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Hauptstr. 5',
      location_latitude: 1.5,
    });
  });

  it('(D) a plain re-save never touches a location with its own address and coordinates among several', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Bahnhofstr. 9',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
      {
        is_primary: false,
        address_street: 'Olgastr. 3',
        location_latitude: 3.5,
        location_longitude: 4.5,
      },
    ]);
    const res = await save(id, { providerName: 'E2E 1370 multi' });
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
    expect((await locationsOf(id)).find((l) => l.is_primary)).toMatchObject({
      address_street: 'Bahnhofstr. 9',
      location_latitude: 1.5,
    });
  });

  it('a listing with an address and no location is looked up on a plain re-save', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Münsterplatz 1', address_city: 'Ulm' });
    nominatimAnswers.push('hit');
    const res = await save(id, { providerName: 'E2E 1370 no location' });
    expect(res.data.mapPosition).toBe('geocoded');
    expect(await onNoPositionList(id)).toBe(false);
  });

  it('(E) geocoder down: the location takes the new address without coordinates, and approval then geocodes the new address', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Alte Str. 1', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Alte Str. 1' },
    ]);
    nominatimAnswers.push('down');
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.data.mapPosition).toBe('failed');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Münsterplatz 1',
      location_latitude: null,
    });

    const { ensureProviderCoordinates } =
      await import('@/features/providers/services/geocode-on-approval.server');
    nominatimAnswers.push('hit');
    expect(await ensureProviderCoordinates(id)).toBe('geocoded');
    expect(nominatimStreets.at(-1)).toBe('Münsterplatz 1');
  });

  it('the only location follows the listing: its own street and pin are replaced when a new address is found', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Bahnhofstr. 9',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    nominatimAnswers.push('hit');
    const res = await save(id, { addressStreet: 'Münsterplatz 1', addressCity: 'Ulm' });
    expect(res.data.mapPosition).toBe('geocoded');
    expect((await locationsOf(id))[0]).toMatchObject({
      address_street: 'Münsterplatz 1',
      location_latitude: HIT.lat,
      location_longitude: HIT.lon,
    });
  });

  it('(I1) empty-string postcode rows (JoinHalal) and a plain rename: the null the old form sent is no change', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_zip: '', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        address_zip: '',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const res = await save(id, {
      providerName: 'E2E 1370 renamed',
      addressStreet: 'Hauptstr. 5',
      addressZip: null,
      addressCity: 'Ulm',
      addressCountry: 'DE',
    });
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
    expect((await locationsOf(id))[0]).toMatchObject({ address_zip: '', location_latitude: 1.5 });
  });

  it('(I1) a whitespace-only street edit is no change and leaves the pin', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
    ]);
    const res = await save(id, { addressStreet: '  Hauptstr. 5  ', addressCity: 'Ulm' });
    expect(res.data.mapPosition).toBeUndefined();
    expect(nominatimStreets).toEqual([]);
    expect((await locationsOf(id))[0]).toMatchObject({
      location_latitude: 1.5,
      location_longitude: 2.5,
    });
  });

  it('more than 50 locations in one save are refused with 400', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' });
    const locations = Array.from({ length: 51 }, (_, i) => ({
      location_id: randomUUID(),
      is_primary: i === 0,
      address_street: `Str. ${i}`,
    }));
    const res = await save(id, { locations });
    expect(res.status).toBe(400);
    expect(await locationsOf(id)).toEqual([]);
  });

  it('a second location left pinless by a missed lookup is retried by a plain re-save', async () => {
    reset();
    await signInAs('admin');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      {
        is_primary: true,
        address_street: 'Hauptstr. 5',
        location_latitude: 1.5,
        location_longitude: 2.5,
      },
      {
        is_primary: false,
        address_street: 'Olgastr. 3',
        location_latitude: 3.5,
        location_longitude: 4.5,
      },
    ]);
    const locs = await locationsOf(id);
    const second = locs.find((l) => !l.is_primary);
    const primary = locs.find((l) => l.is_primary);
    if (!second || !primary) throw new Error('seed: two locations expected');
    nominatimAnswers.push('miss');
    const edit = await save(id, {
      locations: [
        { location_id: primary.location_id, is_primary: true },
        { location_id: second.location_id, is_primary: false, address_street: 'Olgastr. 9' },
      ],
    });
    expect(edit.data.mapPosition).toBe('not_found');
    expect((await locationsOf(id)).find((l) => !l.is_primary)).toMatchObject({
      location_latitude: null,
    });

    nominatimAnswers.push('hit');
    const retry = await save(id, { providerName: 'E2E 1370 retry second' });
    expect(retry.data.mapPosition).toBe('geocoded');
    const after = await locationsOf(id);
    expect(after.find((l) => !l.is_primary)).toMatchObject({
      address_street: 'Olgastr. 9',
      location_latitude: HIT.lat,
    });
    expect(after.find((l) => l.is_primary)).toMatchObject({ location_latitude: 1.5 });
  });

  it('at most 5 lookups run per save; the remaining pinless locations are looked up on the next save', async () => {
    reset();
    await signInAs('admin');
    const id = await seed(
      { address_street: 'Hauptstr. 5', address_city: 'Ulm' },
      Array.from({ length: 7 }, (_, i) => ({
        is_primary: i === 0,
        address_street: `Str. ${i + 1}`,
      })),
    );
    nominatimAnswers.push(...Array.from({ length: 7 }, () => 'hit' as const));
    await save(id, { providerName: 'E2E 1370 cap 1' });
    expect(nominatimStreets).toHaveLength(5);
    expect((await locationsOf(id)).filter((l) => l.location_latitude === null)).toHaveLength(2);

    await save(id, { providerName: 'E2E 1370 cap 2' });
    expect(nominatimStreets).toHaveLength(7);
    expect((await locationsOf(id)).filter((l) => l.location_latitude === null)).toHaveLength(0);
  });

  it('a moderator cannot set coordinates through the save', async () => {
    reset();
    await signInAs('moderator');
    const id = await seed({ address_street: 'Hauptstr. 5', address_city: 'Ulm' }, [
      { is_primary: true, address_street: 'Hauptstr. 5' },
    ]);
    const [loc] = await locationsOf(id);
    const res = await save(id, {
      locations: [
        {
          location_id: loc.location_id,
          is_primary: true,
          address_street: 'Hauptstr. 5',
          location_latitude: 10,
          location_longitude: 20,
        },
      ],
    });
    expect(res.status).toBe(200);
    expect((await locationsOf(id))[0]).toMatchObject({
      location_latitude: null,
      location_longitude: null,
    });
  });
});
