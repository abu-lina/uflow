import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateProviderPayload } from '@/features/providers/services/create-provider.server';

const mockProviderInsert = vi.fn();
const mockProviderDeleteEq = vi.fn();
const mockProviderUpdate = vi.fn();
const mockProviderUpdateEq = vi.fn();
const mockBadgeTypeSelect = vi.fn();
const mockBadgeTypeIn = vi.fn();
const mockProviderBadgeInsert = vi.fn();
const mockProviderOffersDelete = vi.fn();
const mockProviderOffersEq = vi.fn();
const mockProviderOffersInsert = vi.fn();
const mockProviderNeedsDelete = vi.fn();
const mockProviderNeedsEq = vi.fn();
const mockProviderNeedsInsert = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: async (_fn: string, a: { p_city: string }) => ({ data: a.p_city, error: null }), // canonical_city stand-in (#1368)
    from: vi.fn((table: string) => {
      if (table === 'providers') {
        return {
          insert: (...args: unknown[]) => mockProviderInsert(...args),
          update: (...args: unknown[]) => mockProviderUpdate(...args),
          delete: () => ({ eq: (...args: unknown[]) => mockProviderDeleteEq(...args) }),
          // #606 duplicate scan reads providers before inserting.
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

      if (table === 'badge_types') {
        return {
          select: (...args: unknown[]) => mockBadgeTypeSelect(...args),
        };
      }

      if (table === 'provider_badges') {
        return {
          insert: (...args: unknown[]) => mockProviderBadgeInsert(...args),
        };
      }

      if (table === 'provider_offers') {
        return {
          delete: (...args: unknown[]) => mockProviderOffersDelete(...args),
          insert: (...args: unknown[]) => mockProviderOffersInsert(...args),
        };
      }

      if (table === 'provider_needs') {
        return {
          delete: (...args: unknown[]) => mockProviderNeedsDelete(...args),
          insert: (...args: unknown[]) => mockProviderNeedsInsert(...args),
        };
      }

      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
        upsert: vi.fn().mockResolvedValue({ error: null }),
        select: () => ({
          eq: () => ({
            single: vi.fn().mockResolvedValue({
              data: { applicable_section: 'food' },
              error: null,
            }),
          }),
        }),
      };
    }),
  }),
}));

import { createProviderOrServiceServer } from '@/features/providers/services/create-provider.server';

const baseFormData: CreateProviderPayload = {
  creationMode: 'owner',
  entityType: 'provider',
  title: 'Test Provider',
  category: 'cat-1',
  description: 'desc',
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
  no_alcohol: false,
  no_pork: false,
  no_gambling: false,
  verification_method: '',
  has_certificate: false,
  certificate_url: '',
};

const ownerActor = { userId: 'user-1', isOwner: true };

describe('createProviderOrService badge/boolean wiring (Plan 106)', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockProviderInsert.mockResolvedValue({ error: null });
    mockProviderDeleteEq.mockResolvedValue({ error: null });

    mockProviderUpdateEq.mockResolvedValue({ error: null });
    mockProviderUpdate.mockReturnValue({
      eq: (...args: unknown[]) => mockProviderUpdateEq(...args),
    });

    mockBadgeTypeIn.mockResolvedValue({
      data: [
        { id: 'bt-muslim', badge_key: 'MUSLIM_OWNED' },
        { id: 'bt-prayer', badge_key: 'PRAYER_FRIENDLY' },
        { id: 'bt-sadaqah', badge_key: 'SUPPORTS_SADAQAH' },
        { id: 'bt-parking', badge_key: 'HAS_PARKING' },
        { id: 'bt-solidarity', badge_key: 'ECONOMIC_SOLIDARITY' },
      ],
      error: null,
    });
    mockBadgeTypeSelect.mockReturnValue({
      in: (...args: unknown[]) => mockBadgeTypeIn(...args),
    });

    mockProviderBadgeInsert.mockResolvedValue({ error: null });

    mockProviderOffersEq.mockResolvedValue({ error: null });
    mockProviderOffersDelete.mockReturnValue({
      eq: (...args: unknown[]) => mockProviderOffersEq(...args),
    });
    mockProviderOffersInsert.mockResolvedValue({ error: null });

    mockProviderNeedsEq.mockResolvedValue({ error: null });
    mockProviderNeedsDelete.mockReturnValue({
      eq: (...args: unknown[]) => mockProviderNeedsEq(...args),
    });
    mockProviderNeedsInsert.mockResolvedValue({ error: null });
  });

  it('[post-fix PASSES] routes all attribute tags through badge system — no direct boolean injection', async () => {
    // FL-23: has_parking and economic_solidarity are no longer set directly in
    // the provider insert payload. They are routed through the badge system and
    // the sync_provider_badge_to_boolean trigger sets the boolean columns.
    await createProviderOrServiceServer({
      formData: {
        ...baseFormData,
        tags: ['muslim', 'parken', 'solidaritaet', 'gebet', 'spenden'],
      },
      actor: ownerActor,
    });

    expect(mockProviderInsert).toHaveBeenCalledTimes(1);

    const providerInsertPayload = mockProviderInsert.mock.calls[0][0][0];
    // Parking and solidarity are no longer set directly (FL-23 badge routing)
    expect(providerInsertPayload.has_parking).toBeUndefined();
    expect(providerInsertPayload.economic_solidarity).toBeUndefined();

    expect(mockProviderBadgeInsert).toHaveBeenCalledTimes(1);
    const badgeRows = mockProviderBadgeInsert.mock.calls[0][0];

    // All 5 attribute tags now go through the badge system
    expect(badgeRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ badge_type_id: 'bt-muslim', trust_level: 'SELF_DECLARED' }),
        expect.objectContaining({ badge_type_id: 'bt-prayer', trust_level: 'SELF_DECLARED' }),
        expect.objectContaining({ badge_type_id: 'bt-sadaqah', trust_level: 'SELF_DECLARED' }),
        expect.objectContaining({ badge_type_id: 'bt-parking', trust_level: 'SELF_DECLARED' }),
        expect.objectContaining({ badge_type_id: 'bt-solidarity', trust_level: 'SELF_DECLARED' }),
      ]),
    );
  });

  it('[post-fix PASSES] falls back to direct provider boolean update when badge insert fails', async () => {
    mockProviderBadgeInsert.mockResolvedValue({ error: { message: 'insert failed' } });

    await createProviderOrServiceServer({
      formData: {
        ...baseFormData,
        tags: ['muslim', 'gebet', 'spenden'],
      },
      actor: ownerActor,
    });

    expect(mockProviderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        muslim_owned: true,
        has_prayer_space: true,
        makes_donations: true,
      }),
    );
    expect(mockProviderUpdateEq).toHaveBeenCalledWith('provider_id', expect.any(String));
  });
});
