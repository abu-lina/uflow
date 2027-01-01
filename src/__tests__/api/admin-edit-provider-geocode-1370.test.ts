/**
 * #1370: saving a changed address looks up the map position at once (same geocoder as approval).
 * Only the network edge (Nominatim, via fetch) and the database are faked; the route and the
 * geocoding service are real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  provider: {} as Record<string, unknown>,
  locations: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: vi.fn(async () => ({ id: 'admin-1' })),
}));
vi.mock('@/lib/auth/roles', () => ({ isAdminOrModerator: vi.fn(async () => true) }));
vi.mock('@/services/admin/trust-fields', () => ({ adminOnlyChanges: vi.fn(async () => []) }));
vi.mock('@/services/admin/halal-gate', () => ({ checkHalalAttestation: vi.fn() }));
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
vi.mock('@/lib/geocoding/nominatim.server', () => ({ acquireNominatimSlot: async () => {} }));

// The save itself (admin_update_provider): applies the sent address keys, like the RPC does.
vi.mock('@/services/admin/providerEdit', () => ({
  updateProviderFields: vi.fn(async (_id: string, edit: Record<string, unknown>) => {
    const map: Record<string, string> = {
      addressStreet: 'address_street',
      addressZip: 'address_zip',
      addressCity: 'address_city',
      addressCountry: 'address_country',
    };
    for (const [key, column] of Object.entries(map)) {
      if (edit[key] !== undefined) db.provider[column] = edit[key];
    }
    for (const sent of (edit.locations as Row[] | undefined) ?? []) {
      const stored = db.locations.find((l) => l.location_id === sent.location_id);
      if (stored) Object.assign(stored, { address_street: sent.address_street });
    }
    return { provider_id: _id, provider_name: 'Fleischgut', review_status: 'approved' };
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === 'locations'
            ? Promise.resolve({ data: db.locations.map((l) => ({ ...l })), error: null })
            : { maybeSingle: async () => ({ data: { ...db.provider }, error: null }) },
      }),
      update: (values: Row) => ({
        eq: async (_col: string, id: string) => {
          Object.assign(db.locations.find((l) => l.location_id === id) ?? {}, values);
          return { error: null };
        },
      }),
      insert: async (row: Row) => {
        db.inserted.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { PATCH } from '@/app/api/admin/edit-provider/route';

const providerId = '123e4567-e89b-12d3-a456-426614174000';
const save = async (fields: Record<string, unknown>) => {
  const res = await PATCH(
    new Request('http://localhost:3000/api/admin/edit-provider', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, ...fields }),
    }),
  );
  return { status: res.status, json: (await res.json()) as { data: Record<string, unknown> } };
};

const nominatim = vi.fn();
const hit = { ok: true, status: 200, json: async () => [{ lat: '48.3984', lon: '9.9916' }] };
const miss = { ok: true, status: 200, json: async () => [] };
const bad = {
  address_street: 'Hauptstr. 5 89073 Ulm',
  address_zip: null,
  address_city: 'Ulm',
  address_country: 'DE',
};

beforeEach(() => {
  db.provider = { ...bad };
  db.locations = [
    {
      location_id: 'loc-1',
      is_primary: true,
      ...bad,
      location_latitude: null,
      location_longitude: null,
    },
  ];
  db.inserted = [];
  nominatim.mockReset();
  vi.stubGlobal('fetch', nominatim);
});

const nominatimStreet = () =>
  new URL(String(nominatim.mock.calls[0][0])).searchParams.get('street');

describe('#1370 geocode on address save', () => {
  it('when an admin saves a changed street, the map position is looked up at once and stored on that location', async () => {
    nominatim.mockResolvedValue(hit);
    const { status, json } = await save({ addressStreet: 'Hauptstr. 5', addressZip: '89073' });
    expect(status).toBe(200);
    expect(nominatim).toHaveBeenCalledTimes(1);
    expect(String(nominatim.mock.calls[0][0])).toContain('nominatim.openstreetmap.org');
    expect(nominatimStreet()).toBe('Hauptstr. 5');
    expect(db.locations[0]).toMatchObject({
      location_latitude: 48.3984,
      location_longitude: 9.9916,
    });
    expect(json.data.mapPosition).toBe('geocoded');
  });

  it('a changed street on the location itself (locations editor) is looked up too', async () => {
    nominatim.mockResolvedValue(hit);
    await save({
      locations: [{ location_id: 'loc-1', is_primary: true, address_street: 'Hauptstr. 5' }],
    });
    expect(nominatimStreet()).toBe('Hauptstr. 5');
    expect(db.locations[0].location_latitude).toBe(48.3984);
  });

  it('a listing with no location row gets a primary location with the found position', async () => {
    db.locations = [];
    nominatim.mockResolvedValue(hit);
    await save({ addressStreet: 'Hauptstr. 5', addressZip: '89073' });
    expect(db.inserted).toEqual([
      expect.objectContaining({
        provider_id: providerId,
        address_street: 'Hauptstr. 5',
        is_primary: true,
        location_latitude: 48.3984,
      }),
    ]);
  });

  it('saving without an address change does not geocode', async () => {
    const { status, json } = await save({ providerName: 'Fleischgut Celik' });
    expect(status).toBe(200);
    expect(nominatim).not.toHaveBeenCalled();
    expect(json.data.mapPosition).toBeUndefined();
  });

  it('re-sending the stored locations unchanged does not geocode', async () => {
    await save({
      locations: [{ location_id: 'loc-1', is_primary: true, address_street: bad.address_street }],
    });
    expect(nominatim).not.toHaveBeenCalled();
  });

  it('when the changed address cannot be found, the save still succeeds and existing coordinates are kept', async () => {
    db.locations[0].location_latitude = 1.5;
    db.locations[0].location_longitude = 2.5;
    nominatim.mockResolvedValue(miss);
    const { status, json } = await save({ addressStreet: 'Nowhere 1' });
    expect(status).toBe(200);
    expect(json.data.mapPosition).toBe('not_found');
    expect(db.locations[0]).toMatchObject({ location_latitude: 1.5, location_longitude: 2.5 });
  });

  it('clearing the address (online business) looks nothing up and shows no warning', async () => {
    db.locations = [];
    const { status, json } = await save({
      addressStreet: null,
      addressZip: null,
      addressCity: null,
      addressCountry: null,
    });
    expect(status).toBe(200);
    expect(nominatim).not.toHaveBeenCalled();
    expect(json.data.mapPosition).toBeUndefined();
  });

  it('a location that mirrored the old listing address moves to the new address with its position', async () => {
    nominatim.mockResolvedValue(hit);
    await save({ addressStreet: 'Hauptstr. 5', addressZip: '89073' });
    expect(db.locations[0]).toMatchObject({
      address_street: 'Hauptstr. 5',
      address_zip: '89073',
      location_latitude: 48.3984,
    });
  });

  it('a location with its own address keeps its pin when only the listing address changes', async () => {
    Object.assign(db.locations[0], {
      address_street: 'Bahnhofstr. 9',
      location_latitude: 1.5,
      location_longitude: 2.5,
    });
    const { json } = await save({ addressStreet: 'Hauptstr. 5' });
    expect(nominatim).not.toHaveBeenCalled();
    expect(db.locations[0]).toMatchObject({
      address_street: 'Bahnhofstr. 9',
      location_latitude: 1.5,
      location_longitude: 2.5,
    });
    expect(json.data.mapPosition).toBeUndefined();
  });

  it('a geocoder error does not fail the save', async () => {
    nominatim.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
    const { status, json } = await save({ addressStreet: 'Hauptstr. 5' });
    expect(status).toBe(200);
    expect(json.data.mapPosition).toBe('not_found');
    expect(db.locations[0].location_latitude).toBeNull();
  });
});
