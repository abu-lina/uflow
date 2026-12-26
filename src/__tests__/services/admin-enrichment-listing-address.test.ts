/**
 * #1276: the enrichment approve route writes providers as service role, so the database guard on
 * listing_address does not apply there. Approving a candidate for listing_address must be refused and write nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ADMIN_CONTROLLED_FIELDS, isAdminField } from '@/lib/enrichment/enrichment-fields';

const mockFrom = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: (...args: unknown[]) => mockFrom(...args),
  }),
}));

import { approveCandidate } from '@/services/admin/enrichment';

describe('enrichment approve refuses listing_address (#1276)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('listing_address is on the admin-controlled denylist', () => {
    expect(ADMIN_CONTROLLED_FIELDS).toContain('listing_address');
    expect(isAdminField('listing_address')).toBe(true);
  });

  it('approving a candidate with field_name listing_address is refused and writes nothing', async () => {
    const candidateChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          id: 'cand-1276',
          provider_id: 'prov-1276',
          field_name: 'listing_address',
          proposed_value: 'chosen-address',
          current_value: 'tafel-stuttgart',
          status: 'pending',
          enrichment_type: 'field',
        },
        error: null,
      }),
    };
    // Unowned provider: the ownership guard lets the request through to the field check.
    const providerChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { provider_owner_id: null }, error: null }),
    };
    const otherChain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis() };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'enrichment_candidates') return candidateChain;
      if (table === 'providers') return providerChain;
      return otherChain;
    });

    const result = await approveCandidate('cand-1276', 'mod-1276');

    expect(result.success).toBe(false);
    expect(result.error).toContain('admin-controlled field: listing_address');
    expect(providerChain.update).not.toHaveBeenCalled();
    expect(candidateChain.update).not.toHaveBeenCalled();
    expect(otherChain.update).not.toHaveBeenCalled();
  });
});
