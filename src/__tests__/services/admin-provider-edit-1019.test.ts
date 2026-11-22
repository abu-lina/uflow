/**
 * #1019: an admin save keeps the primary location in step with the provider
 * address, unless the save carries its own locations list.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockSync = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({ rpc: mockRpc }),
}));

vi.mock('@/services/providers/locations', () => ({
  syncPrimaryLocationAddress: (...args: unknown[]) => mockSync(...args),
}));

import { updateProviderFields } from '@/services/admin/providerEdit';

const providerId = '4a5ab260-a9c9-4bdc-93f7-149af0529b1c';

describe('#1019 admin save syncs the primary location address', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockResolvedValue({ data: { provider_id: providerId }, error: null });
    mockSync.mockResolvedValue(undefined);
  });

  it('saving an address copies it onto the primary location', async () => {
    await updateProviderFields(
      providerId,
      { addressStreet: 'Ledergasse 11', addressZip: '73525', addressCity: 'Schwäbisch Gmünd' },
      'admin',
    );
    expect(mockSync).toHaveBeenCalledWith(expect.anything(), providerId, {
      address_street: 'Ledergasse 11',
      address_zip: '73525',
      address_city: 'Schwäbisch Gmünd',
    });
  });

  it('a save with its own locations list leaves the locations to the RPC', async () => {
    await updateProviderFields(
      providerId,
      { addressCity: 'Ulm', locations: [{ address_city: 'Ulm', is_primary: true }] },
      'admin',
    );
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('a failed RPC never touches the locations', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(
      updateProviderFields(providerId, { addressCity: 'Ulm' }, 'admin'),
    ).rejects.toThrow();
    expect(mockSync).not.toHaveBeenCalled();
  });
});
