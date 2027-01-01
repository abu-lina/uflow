/**
 * Unit tests for provider-related Zod schemas in adminSchemas.ts
 *
 * Covers: providerEditUpdateSchema — new fields for Plan 145
 */

import { describe, it, expect } from 'vitest';

import { providerEditUpdateSchema } from '@/lib/validations/adminSchemas';

const VALID_UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('providerEditUpdateSchema — Plan 145 new fields', () => {
  const base = { providerId: VALID_UUID };

  it('accepts a payload with all new optional fields', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      openingHours: {
        monday: { open: '09:00', close: '18:00' },
        tuesday: null,
      },
      verificationMethod: 'online',
      hasCertificate: false,
      certificateUrl: null,
      noAlcohol: true,
      noPork: false,
      noGambling: false,
      muslimOwned: true,
      hasPrayerSpace: false,
      familyFriendly: true,
      womenFriendly: false,
      childrenFriendly: true,
      makesDonations: false,
      hasParking: true,
      economicSolidarity: false,
      menuItems: [
        {
          name_de: 'Döner Teller',
          price_cents: 850,
          category: 'Hauptgerichte',
          sort_order: 1,
          is_available: true,
        },
      ],
      deliveryLinks: [
        {
          platform: 'wolt',
          platform_url: 'https://wolt.com/venue/test',
          is_active: true,
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('accepts a minimal payload (providerId only)', () => {
    const result = providerEditUpdateSchema.safeParse(base);
    expect(result.success).toBe(true);
  });

  it('accepts openingHours as arbitrary JSONB', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      openingHours: { custom: 'value' },
    });
    expect(result.success).toBe(true);
  });

  it('accepts null for nullable fields', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      verificationMethod: null,
      certificateUrl: null,
      openingHours: null,
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid verificationMethod', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      verificationMethod: 'gold',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid deliveryLink platform', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      deliveryLinks: [{ platform: 'deliveroo', platform_url: 'https://x.com', is_active: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects deliveryLink with invalid URL', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      deliveryLinks: [{ platform: 'wolt', platform_url: 'not-a-url', is_active: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects menuItem with empty name_de', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      menuItems: [{ name_de: '', price_cents: 500, sort_order: 0, is_available: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects menuItem with negative price_cents', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      menuItems: [{ name_de: 'Item', price_cents: -1, sort_order: 0, is_available: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects certificateUrl exceeding 2000 characters', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      certificateUrl: 'https://x.com/' + 'a'.repeat(2000),
    });
    expect(result.success).toBe(false);
  });

  it('restricts listingType to food, store, or null', () => {
    const food = providerEditUpdateSchema.safeParse({ ...base, listingType: 'food' });
    expect(food.success).toBe(true);

    const store = providerEditUpdateSchema.safeParse({ ...base, listingType: 'store' });
    expect(store.success).toBe(true);

    const nullType = providerEditUpdateSchema.safeParse({ ...base, listingType: null });
    expect(nullType.success).toBe(true);

    const invalid = providerEditUpdateSchema.safeParse({ ...base, listingType: 'invalid_type' });
    expect(invalid.success).toBe(false);
  });
});

describe('providerEditUpdateSchema — secondaryCategoryIds (#254)', () => {
  const base = { providerId: '123e4567-e89b-12d3-a456-426614174000' };
  // zod's uuid() checks version/variant nibbles — use well-formed ids.
  const uuids = (n: number) =>
    Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-0000000000c${i + 1}`);

  it('accepts up to 4 secondary category ids', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      secondaryCategoryIds: uuids(4),
    });
    expect(result.success).toBe(true);
  });

  it('rejects a 5th secondary — mirrors the junction cap (primary + 4)', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      secondaryCategoryIds: uuids(5),
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-uuid entries', () => {
    const result = providerEditUpdateSchema.safeParse({
      ...base,
      secondaryCategoryIds: ['not-a-uuid'],
    });
    expect(result.success).toBe(false);
  });

  it('is optional — absent key stays absent (junction untouched)', () => {
    const result = providerEditUpdateSchema.safeParse({ ...base, providerName: 'X' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.secondaryCategoryIds).toBeUndefined();
    }
  });
});

describe('providerEditUpdateSchema locations cap (#1370)', () => {
  const loc = (i: number) => ({ location_id: `loc-${i}`, is_primary: i === 0 });
  const id = '123e4567-e89b-12d3-a456-426614174000';

  it('accepts 50 locations', () => {
    const locations = Array.from({ length: 50 }, (_, i) => loc(i));
    expect(providerEditUpdateSchema.safeParse({ providerId: id, locations }).success).toBe(true);
  });

  it('refuses more than 50 locations', () => {
    const locations = Array.from({ length: 51 }, (_, i) => loc(i));
    expect(providerEditUpdateSchema.safeParse({ providerId: id, locations }).success).toBe(false);
  });
});
