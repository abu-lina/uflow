import { describe, it, expect } from 'vitest';
import { toMapPin } from './useMapDiscovery';
import type { RawLocationRow } from '@/services/providers';

function row(provider: Record<string, unknown>): RawLocationRow {
  return {
    provider_id: 'p1',
    location_latitude: 52.5,
    location_longitude: 13.4,
    providers: { provider_name: 'Test', listing_type: 'food', ...provider },
  } as RawLocationRow;
}

describe('#1249 toMapPin carries the preview card data', () => {
  it('keeps the street address', () => {
    expect(toMapPin(row({ address_street: 'Hauptstr. 1' }))?.address_street).toBe('Hauptstr. 1');
  });

  it('gives a food place with an onsite check and an attestation the silver level', () => {
    const pin = toMapPin(
      row({ food_providers: { verification_method: 'onsite', no_pork: true, no_alcohol: true } }),
    );
    expect(pin?.halal_tier).toBe('silver');
  });

  it('gives gold only with a certificate on file', () => {
    const pin = toMapPin(
      row({
        food_providers: {
          verification_method: 'online',
          has_certificate: true,
          certificate_url: 'https://example.com/cert.pdf',
        },
      }),
    );
    expect(pin?.halal_tier).toBe('gold');
  });

  it('reads the embed when PostgREST returns it as a one-item array', () => {
    const pin = toMapPin(
      row({ food_providers: [{ verification_method: 'online', no_pork: true }] }),
    );
    expect(pin?.halal_tier).toBe('bronze');
  });

  it('has no level without a check, and none outside food', () => {
    expect(toMapPin(row({ food_providers: null }))?.halal_tier).toBeNull();
    expect(
      toMapPin(
        row({
          listing_type: 'ummah',
          food_providers: { verification_method: 'onsite', no_pork: true },
        }),
      )?.halal_tier,
    ).toBeNull();
  });

  it('lists the amenities a place has, in the filter order, with their filter keys', () => {
    const pin = toMapPin(row({ has_prayer_space: true, muslim_owned: true, has_parking: false }));
    expect(pin?.amenities).toEqual(['muslim', 'gebet']);
  });

  it('has an empty list when no amenity is set or the values are null', () => {
    expect(toMapPin(row({}))?.amenities).toEqual([]);
    expect(toMapPin(row({ muslim_owned: null }))?.amenities).toEqual([]);
  });

  it('leaves out Muslim Owned for stores, as the filter does, and lists nothing for ummah', () => {
    const flags = { muslim_owned: true, makes_donations: true };
    expect(toMapPin(row({ listing_type: 'store', ...flags }))?.amenities).toEqual(['spenden']);
    expect(toMapPin(row({ listing_type: 'ummah', ...flags }))?.amenities).toEqual([]);
  });

  describe('address of the location the pin stands on', () => {
    const at = (location: Record<string, unknown>, provider: Record<string, unknown>) =>
      toMapPin({ ...row(provider), ...location } as RawLocationRow);

    it('prefers the location street and city over the provider ones', () => {
      const pin = at(
        { address_street: 'Zweigstr. 2', address_city: 'Hamburg' },
        { address_street: 'Hauptstr. 1', address_city: 'Berlin' },
      );
      expect(pin?.address_street).toBe('Zweigstr. 2');
      expect(pin?.address_city).toBe('Hamburg');
    });

    it('falls back to the provider street and city when the location has none', () => {
      const pin = at(
        { address_street: null, address_city: null },
        { address_street: 'Hauptstr. 1', address_city: 'Berlin' },
      );
      expect(pin?.address_street).toBe('Hauptstr. 1');
      expect(pin?.address_city).toBe('Berlin');
    });

    // ProviderCard's rule: the location's address counts when it has a city; otherwise the provider's.
    it("uses the location's address when it has a city but no street (as ProviderCard does)", () => {
      const pin = at(
        { address_street: null, address_city: 'Hamburg' },
        { address_street: 'Hauptstr. 1', address_city: 'Berlin' },
      );
      expect(pin?.address_street).toBeNull();
      expect(pin?.address_city).toBe('Hamburg');
    });

    it("uses the provider's whole address when the location has a street but no city, never a mix", () => {
      const pin = at(
        { address_street: 'Zweigstr. 2', address_city: null },
        { address_street: 'Hauptstr. 1', address_city: 'Berlin' },
      );
      expect(pin?.address_street).toBe('Hauptstr. 1');
      expect(pin?.address_city).toBe('Berlin');
    });

    it('flags a delivery-only place when either street says virtual venue', () => {
      expect(
        at({ address_street: 'Virtual Venue 1' }, { address_street: 'Hauptstr. 1' })?.virtual_venue,
      ).toBe(true);
      expect(at({ address_street: null }, { address_street: 'virtual venue' })?.virtual_venue).toBe(
        true,
      );
      expect(at({ address_street: 'A 1' }, { address_street: 'B 2' })?.virtual_venue).toBe(false);
    });
  });

  describe('seal tier from the trimmed halal check fields ', () => {
    const tier = (food: Record<string, unknown>) =>
      toMapPin(row({ food_providers: food }))?.halal_tier;
    const attested = { no_alcohol: true, no_pork: true, no_gambling: true };

    it('gold needs the certificate flag and a path on file', () => {
      expect(
        tier({
          ...attested,
          verification_method: 'online',
          has_certificate: true,
          certificate_url: 'https://example.com/cert.pdf',
        }),
      ).toBe('gold');
      expect(
        tier({
          ...attested,
          verification_method: 'onsite',
          has_certificate: true,
          certificate_url: 'https://example.com/cert.pdf',
        }),
      ).toBe('gold');
    });

    it('a bare certificate flag with no path on file is not gold (upload failed, legacy row)', () => {
      expect(
        tier({
          ...attested,
          verification_method: 'onsite',
          has_certificate: true,
          certificate_url: null,
        }),
      ).toBe('silver');
      expect(
        tier({
          ...attested,
          verification_method: 'online',
          has_certificate: true,
          certificate_url: null,
        }),
      ).toBe('bronze');
    });

    it('a path without the flag is not gold either', () => {
      expect(
        tier({
          ...attested,
          verification_method: 'online',
          has_certificate: false,
          certificate_url: 'https://example.com/cert.pdf',
        }),
      ).toBe('bronze');
    });

    it('silver is an onsite check with an attestation, bronze an online one, none without', () => {
      expect(
        tier({
          no_pork: true,
          verification_method: 'onsite',
          has_certificate: false,
          certificate_url: null,
        }),
      ).toBe('silver');
      expect(
        tier({
          no_pork: true,
          verification_method: 'online',
          has_certificate: false,
          certificate_url: null,
        }),
      ).toBe('bronze');
      expect(
        tier({ verification_method: 'onsite', has_certificate: false, certificate_url: null }),
      ).toBeNull();
    });
  });
});
