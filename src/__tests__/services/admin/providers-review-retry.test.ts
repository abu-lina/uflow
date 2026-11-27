import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({ rpc: mockRpc }),
}));

import { updateProviderReview } from '@/services/admin/providers';

// #1041: the commit-time halal check can deadlock against another writer of the food row; it fails closed,
// and the route turns CONFLICT: into a retryable 409.
describe('updateProviderReview: retryable transaction errors (#1041)', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['40P01', '40001'])('maps SQLSTATE %s to a CONFLICT: error', async (code) => {
    mockRpc.mockResolvedValue({ data: null, error: { code, message: 'deadlock detected' } });

    await expect(
      updateProviderReview(
        '123e4567-e89b-12d3-a456-426614174000',
        'approved',
        null,
        undefined,
        'admin-id',
      ),
    ).rejects.toThrow(/^CONFLICT: .*try again/i);
  });
});
