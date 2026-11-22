/**
 * #1019: saving a provider keeps its primary `locations` row in step with
 * `providers.address_*`.
 */
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { syncPrimaryLocationAddress } from '@/services/providers/locations';

function fakeClient(result: { error: unknown } = { error: null }) {
  const calls: { table?: string; update?: unknown; eq: Array<[string, unknown]> } = { eq: [] };
  const chain = {
    eq: vi.fn((col: string, val: unknown) => {
      calls.eq.push([col, val]);
      return calls.eq.length >= 2 ? Promise.resolve(result) : chain;
    }),
  };
  const client = {
    from: vi.fn((table: string) => {
      calls.table = table;
      return {
        update: vi.fn((payload: unknown) => {
          calls.update = payload;
          return chain;
        }),
      };
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('#1019 syncPrimaryLocationAddress', () => {
  const providerId = '4a5ab260-a9c9-4bdc-93f7-149af0529b1c';

  it('saving a provider copies its address onto the primary location row', async () => {
    const { client, calls } = fakeClient();
    await syncPrimaryLocationAddress(client, providerId, {
      address_street: 'Ledergasse 11',
      address_zip: '73525',
      address_city: 'Schwäbisch Gmünd',
      address_country: 'DE',
    });
    expect(calls.table).toBe('locations');
    expect(calls.update).toEqual({
      address_street: 'Ledergasse 11',
      address_zip: '73525',
      address_city: 'Schwäbisch Gmünd',
      address_country: 'DE',
    });
    expect(calls.eq).toEqual([
      ['provider_id', providerId],
      ['is_primary', true],
    ]);
  });

  it('only writes the address fields that were saved', async () => {
    const { client, calls } = fakeClient();
    await syncPrimaryLocationAddress(client, providerId, { address_city: 'Ulm' });
    expect(calls.update).toEqual({ address_city: 'Ulm' });
  });

  it('does nothing when no address field was saved', async () => {
    const { client } = fakeClient();
    await syncPrimaryLocationAddress(client, providerId, {});
    expect(client.from).not.toHaveBeenCalled();
  });

  it('a failed location update is logged, not thrown, so the save still succeeds', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient({ error: { message: 'denied' } });
    await expect(
      syncPrimaryLocationAddress(client, providerId, { address_city: 'Ulm' }),
    ).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
