// #1319: the store halal rule is read from the database, never re-implemented in the app.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockProvider = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: mockRpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mockProvider, single: mockProvider }) }),
    }),
  }),
}));

import { checkHalalAttestation, getStoreHalalQuestions } from '@/services/admin/halal-gate';
import { updateProviderReview } from '@/services/admin/providers';
import { updateProviderFields } from '@/services/admin/providerEdit';

const ID = '123e4567-e89b-12d3-a456-426614174000';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('store halal rule from the database', () => {
  it('a store is judged by store_halal_unmet_answers; no copied question labels', async () => {
    mockProvider.mockResolvedValue({ data: { listing_type: 'store' }, error: null });
    mockRpc.mockResolvedValue({
      data: { denied: ['halal_meat_only'], unanswered: ['no_riba'] },
      error: null,
    });

    const result = await checkHalalAttestation(ID);

    expect(mockRpc).toHaveBeenCalledWith('store_halal_unmet_answers', { p_provider_id: ID });
    expect(result).toMatchObject({
      allAttested: false,
      denied: ['halal_meat_only'],
      unanswered: ['no_riba'],
      missing: ['halal_meat_only', 'no_riba'],
      // The database owns the wording (store_halal_unmet_feedback); the app keeps no copy.
      missingLabels: ['halal_meat_only', 'no_riba'],
      sourceTable: 'store_providers',
    });
  });

  it('a store with every applicable answer yes passes', async () => {
    mockProvider.mockResolvedValue({ data: { listing_type: 'store' }, error: null });
    mockRpc.mockResolvedValue({ data: { denied: [], unanswered: [] }, error: null });

    expect((await checkHalalAttestation(ID)).allAttested).toBe(true);
  });

  it('a failed rule lookup throws instead of passing the store', async () => {
    mockProvider.mockResolvedValue({ data: { listing_type: 'store' }, error: null });
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(checkHalalAttestation(ID)).rejects.toThrow();
  });

  it('getStoreHalalQuestions returns the list from store_halal_questions', async () => {
    mockRpc.mockResolvedValue({ data: ['no_riba', 'modest_clothing'], error: null });

    expect(await getStoreHalalQuestions('cat-1')).toEqual(['no_riba', 'modest_clothing']);
    expect(mockRpc).toHaveBeenCalledWith('store_halal_questions', { p_category_id: 'cat-1' });
  });
});

describe('updateProviderReview passes store answers to admin_review_provider', () => {
  it('spreads only the given store keys into p_halal, null kept as null', async () => {
    mockRpc.mockResolvedValue({ data: { provider_id: ID }, error: null });

    await updateProviderReview(ID, 'approved', null, undefined, 'admin-id', {
      storeAnswers: { no_riba: true, modest_clothing: null },
    });

    expect(mockRpc.mock.calls[0][1].p_halal).toEqual({ no_riba: true, modest_clothing: null });
  });
});

describe('admin save of a store shows the committed status', () => {
  it('re-reads the provider after a store save: a category change re-checked to needs_revision at commit', async () => {
    // admin_update_provider built its row before the commit-time re-check (migration 180) ran.
    mockRpc.mockResolvedValue({
      data: { provider_id: ID, review_status: 'approved' },
      error: null,
    });
    mockProvider.mockResolvedValue({
      data: {
        review_status: 'needs_revision',
        review_feedback: 'Halal-Attestierung unvollständig',
      },
      error: null,
    });

    const result = await updateProviderFields(
      ID,
      { listingType: 'store', categoryId: '223e4567-e89b-12d3-a456-426614174001' },
      'admin-id',
    );

    expect(result.review_status).toBe('needs_revision');
  });
});
