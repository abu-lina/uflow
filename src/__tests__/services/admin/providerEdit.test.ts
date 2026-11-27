import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockMaybeSingle = vi.fn();
const mockFrom = vi.fn(() => ({
  select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: mockRpc,
    from: mockFrom,
  }),
}));

import type { AdminProviderEditData } from '@/services/admin/providerEdit';

// Import the payload builder functions
import {
  buildBasicFieldsPayload,
  buildExtensionFieldsPayload,
  buildAmenitiesPayload,
  buildMenuPayload,
  buildDeliveryLinksPayload,
  buildSecondaryCategoriesPayload,
} from '@/services/admin/providerEdit';

describe('buildBasicFieldsPayload', () => {
  it('extracts basic provider fields to snake_case', () => {
    const data: Partial<AdminProviderEditData> = {
      providerName: 'Test Provider',
      providerDescription: 'A description',
      categoryId: 'cat-123',
      addressStreet: 'Main St 1',
      addressZip: '10115',
      addressCity: 'Berlin',
      addressCountry: 'Germany',
      contactEmail: 'test@example.com',
      contactPhone: '+4912345',
      socialWebsite: 'https://example.com',
      socialInstagram: '@test',
      providerImages: '{"urls":[]}',
    };

    const result = buildBasicFieldsPayload(data);

    expect(result).toEqual({
      provider_name: 'Test Provider',
      provider_description: 'A description',
      category_id: 'cat-123',
      listing_type: undefined,
      address_street: 'Main St 1',
      address_zip: '10115',
      address_city: 'Berlin',
      address_country: 'Germany',
      contact_email: 'test@example.com',
      contact_phone: '+4912345',
      social_website: 'https://example.com',
      social_instagram: '@test',
      provider_images: '{"urls":[]}',
      opening_hours: undefined,
    });
  });

  it('only includes defined fields', () => {
    const data: Partial<AdminProviderEditData> = {
      providerName: 'Only Name',
    };

    const result = buildBasicFieldsPayload(data);

    expect(result.provider_name).toBe('Only Name');
    expect(result.provider_description).toBeUndefined();
    expect(result.address_street).toBeUndefined();
  });

  it('includes listing_type when provided', () => {
    const result = buildBasicFieldsPayload({ listingType: 'food' });
    expect(result.listing_type).toBe('food');
  });

  it('includes opening_hours when provided', () => {
    const hours = { monday: { open: '09:00', close: '18:00' } };
    const result = buildBasicFieldsPayload({ openingHours: hours });
    expect(result.opening_hours).toEqual(hours);
  });

  it('[post-fix PASSES] buildBasicFieldsPayload includes showAddress', () => {
    const result = buildBasicFieldsPayload({ showAddress: false });
    expect(result.show_address).toBe(false);
  });

  it('[post-fix PASSES] buildBasicFieldsPayload includes showAddress set to true', () => {
    const result = buildBasicFieldsPayload({ showAddress: true });
    expect(result.show_address).toBe(true);
  });
});

describe('buildExtensionFieldsPayload', () => {
  it('builds food_providers payload', () => {
    const data: Partial<AdminProviderEditData> = {
      verificationMethod: 'online',
      hasCertificate: false,
      certificateUrl: 'https://example.com/cert.pdf',
      noAlcohol: true,
      noPork: false,
      noGambling: false,
    };

    const result = buildExtensionFieldsPayload(data, 'food');

    expect(result).toEqual({
      food_providers: {
        verification_method: 'online',
        has_certificate: false,
        certificate_url: 'https://example.com/cert.pdf',
        no_alcohol: true,
        no_pork: false,
        no_gambling: false,
      },
    });
  });

  it('builds store_providers payload', () => {
    const data: Partial<AdminProviderEditData> = {
      verificationMethod: 'onsite',
      hasCertificate: true,
      certificateUrl: null,
      noGambling: true,
    };

    const result = buildExtensionFieldsPayload(data, 'store');

    expect(result).toEqual({
      store_providers: {
        verification_method: 'onsite',
        has_certificate: true,
        certificate_url: null,
        no_gambling: true,
      },
    });
  });

  it('returns empty object when no extension fields are provided', () => {
    const result = buildExtensionFieldsPayload({}, 'food');
    expect(result).toEqual({});
  });

  it('returns empty object for unknown listing_type', () => {
    const result = buildExtensionFieldsPayload(
      { verificationMethod: 'online' },
      'ummah' as 'food' | 'store',
    );
    expect(result).toEqual({});
  });
});

describe('buildAmenitiesPayload', () => {
  it('extracts amenity booleans to snake_case', () => {
    const data: Partial<AdminProviderEditData> = {
      muslimOwned: true,
      hasPrayerSpace: false,
      familyFriendly: true,
      womenFriendly: false,
      childrenFriendly: true,
      makesDonations: false,
      hasParking: true,
      economicSolidarity: false,
    };

    const result = buildAmenitiesPayload(data);

    expect(result).toEqual({
      muslim_owned: true,
      has_prayer_space: false,
      family_friendly: true,
      women_friendly: false,
      children_friendly: true,
      makes_donations: false,
      has_parking: true,
      economic_solidarity: false,
    });
  });

  it('only includes defined amenity fields', () => {
    const result = buildAmenitiesPayload({ muslimOwned: true });
    expect(result.muslim_owned).toBe(true);
    expect(result.has_prayer_space).toBeUndefined();
  });

  it('returns empty object when no amenities are defined', () => {
    const result = buildAmenitiesPayload({});
    expect(result).toEqual({});
  });
});

describe('buildMenuPayload', () => {
  it('returns menu_items array when provided', () => {
    const data: Partial<AdminProviderEditData> = {
      menuItems: [
        {
          name_de: 'Döner',
          price_cents: 850,
          sort_order: 1,
          is_available: true,
          category: 'Hauptgerichte',
        },
      ],
    };
    const result = buildMenuPayload(data);
    expect(result).toEqual({
      menu_items: [
        {
          name_de: 'Döner',
          price_cents: 850,
          sort_order: 1,
          is_available: true,
          category: 'Hauptgerichte',
        },
      ],
    });
  });

  it('returns empty object when menuItems not provided', () => {
    const result = buildMenuPayload({});
    expect(result).toEqual({});
  });
});

describe('buildDeliveryLinksPayload', () => {
  it('returns delivery_links array when provided', () => {
    const data: Partial<AdminProviderEditData> = {
      deliveryLinks: [
        { platform: 'wolt', platform_url: 'https://wolt.com/venue/test', is_active: true },
      ],
    };
    const result = buildDeliveryLinksPayload(data);
    expect(result).toEqual({
      delivery_links: [
        {
          platform: 'wolt',
          platform_url: 'https://wolt.com/venue/test',
          platform_slug: undefined,
          is_active: true,
        },
      ],
    });
  });

  it('returns empty object when deliveryLinks not provided', () => {
    const result = buildDeliveryLinksPayload({});
    expect(result).toEqual({});
  });
});

describe('updateProviderFields — RPC integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  it('calls admin_update_provider RPC with correct payload', async () => {
    mockRpc.mockResolvedValue({ data: { provider_id: 'test-id' }, error: null });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    const result = await updateProviderFields(
      '123e4567-e89b-12d3-a456-426614174000',
      { providerName: 'Test', listingType: 'food' },
      'admin-user-id',
    );

    expect(mockRpc).toHaveBeenCalledWith('admin_update_provider', {
      p_provider_id: '123e4567-e89b-12d3-a456-426614174000',
      p_data: expect.objectContaining({
        providers: expect.objectContaining({
          provider_name: 'Test',
          listing_type: 'food',
        }),
      }),
    });
    expect(result).toEqual({ provider_id: 'test-id' });
  });

  it('throws error when RPC returns an error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'RPC failed' } });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await expect(
      updateProviderFields('test-id', { providerName: 'Test' }, 'admin-id'),
    ).rejects.toThrow('RPC failed');
  });

  it('keeps the HALAL_GATE: prefix when the halal gate rejects the save (#1041)', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'HALAL_GATE: denied=[no_pork], unanswered=[no_gambling]' },
    });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await expect(
      updateProviderFields('test-id', { providerName: 'Test' }, 'admin-id'),
    ).rejects.toThrow(/^HALAL_GATE: denied=\[no_pork\], unanswered=\[no_gambling\]$/);
  });

  it('does not treat another DB error that echoes HALAL_GATE: as a gate error (#1041)', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'syntax error near HALAL_GATE: denied=[x], unanswered=[] and more' },
    });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await expect(
      updateProviderFields('test-id', { providerName: 'Test' }, 'admin-id'),
    ).rejects.toThrow(/^Failed to update provider: /);
  });

  it('returns the committed status when a type change to food was flagged after the RPC (#1041)', async () => {
    // The deferred DB flag runs at commit, after the RPC built its return row.
    mockRpc.mockResolvedValue({
      data: { provider_id: 'p1', review_status: 'approved', review_feedback: null },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue({
      data: {
        review_status: 'needs_revision',
        review_feedback: 'Halal-Attestierung unvollständig: Kein Alkohol',
      },
      error: null,
    });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    const result = await updateProviderFields('p1', { listingType: 'food' }, 'admin-id');

    expect(result.review_status).toBe('needs_revision');
    expect(result.review_feedback).toBe('Halal-Attestierung unvollständig: Kein Alkohol');
  });

  it.each([
    ['the read errors', { data: null, error: { message: 'boom' } }],
    ['no row comes back', { data: null, error: null }],
    ['the row has no columns', { data: {}, error: null }],
  ])('keeps the RPC status when %s on the re-read (#1041)', async (_label, readResult) => {
    mockRpc.mockResolvedValue({
      data: { provider_id: 'p1', review_status: 'approved', review_feedback: 'ok' },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue(readResult);

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    const result = await updateProviderFields('p1', { listingType: 'food' }, 'admin-id');

    expect(result.review_status).toBe('approved');
    expect(result.review_feedback).toBe('ok');
  });

  it.each(['40P01', '40001'])(
    'maps SQLSTATE %s to a retryable CONFLICT: error (#1041)',
    async (code) => {
      mockRpc.mockResolvedValue({ data: null, error: { code, message: 'deadlock detected' } });

      const { updateProviderFields } = await import('@/services/admin/providerEdit');

      await expect(
        updateProviderFields('test-id', { providerName: 'Test' }, 'admin-id'),
      ).rejects.toThrow(/^CONFLICT: .*try again/i);
    },
  );

  it('does not re-read the status when the listing type is not food (#1041)', async () => {
    mockRpc.mockResolvedValue({
      data: { provider_id: 'p1', review_status: 'approved' },
      error: null,
    });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    const result = await updateProviderFields('p1', { providerName: 'Test' }, 'admin-id');

    expect(mockFrom).not.toHaveBeenCalled();
    expect(result.review_status).toBe('approved');
  });

  it('merges basic fields, extensions, amenities, menu, and delivery into one payload', async () => {
    mockRpc.mockResolvedValue({ data: { provider_id: 'test-id' }, error: null });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await updateProviderFields(
      '123e4567-e89b-12d3-a456-426614174000',
      {
        providerName: 'Test Provider',
        listingType: 'food',
        muslimOwned: true,
        verificationMethod: 'online',
        menuItems: [{ name_de: 'Item', price_cents: 500, sort_order: 0, is_available: true }],
        deliveryLinks: [{ platform: 'wolt', platform_url: 'https://wolt.com', is_active: true }],
      },
      'admin-id',
    );

    const callArg = mockRpc.mock.calls[0][1];
    expect(callArg.p_data.providers.provider_name).toBe('Test Provider');
    expect(callArg.p_data.providers.muslim_owned).toBe(true);
    expect(callArg.p_data.food_providers.verification_method).toBe('online');
    expect(callArg.p_data.menu_items).toHaveLength(1);
    expect(callArg.p_data.delivery_links).toHaveLength(1);
  });
});

// #254: secondary categories are a replace-list — key presence decides.
describe('buildSecondaryCategoriesPayload', () => {
  beforeEach(() => {
    mockRpc.mockReset();
  });

  it('maps secondaryCategoryIds to secondary_category_ids', () => {
    const result = buildSecondaryCategoriesPayload({
      secondaryCategoryIds: ['cat-1', 'cat-2'],
    });
    expect(result).toEqual({ secondary_category_ids: ['cat-1', 'cat-2'] });
  });

  it('an empty list still produces the key (clears all secondaries)', () => {
    const result = buildSecondaryCategoriesPayload({ secondaryCategoryIds: [] });
    expect(result).toEqual({ secondary_category_ids: [] });
  });

  it('undefined omits the key entirely (junction untouched)', () => {
    const result = buildSecondaryCategoriesPayload({});
    expect(result).toEqual({});
  });

  it('updateProviderFields forwards the key into the RPC payload', async () => {
    mockRpc.mockResolvedValue({ data: { provider_id: 'p1' }, error: null });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await updateProviderFields(
      '123e4567-e89b-12d3-a456-426614174000',
      { providerName: 'X', secondaryCategoryIds: ['cat-b', 'cat-c'] },
      'admin-id',
    );

    const callArg = mockRpc.mock.calls[0][1];
    expect(callArg.p_data.secondary_category_ids).toEqual(['cat-b', 'cat-c']);
  });

  it('updateProviderFields omits the key when secondaryCategoryIds is undefined', async () => {
    mockRpc.mockResolvedValue({ data: { provider_id: 'p1' }, error: null });

    const { updateProviderFields } = await import('@/services/admin/providerEdit');

    await updateProviderFields(
      '123e4567-e89b-12d3-a456-426614174000',
      { providerName: 'X' },
      'admin-id',
    );

    const callArg = mockRpc.mock.calls[0][1];
    expect('secondary_category_ids' in callArg.p_data).toBe(false);
  });
});
