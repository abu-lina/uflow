import { describe, it, expect } from 'vitest';
import { isDeliveryOnlyListing, isVirtualVenueStreet } from './virtualVenue';

describe('#953 virtual venue (delivery only) rule', () => {
  it('matches "virtual venue" in any street, in any case', () => {
    expect(isVirtualVenueStreet('Virtual Venue 12')).toBe(true);
    expect(isVirtualVenueStreet(null, 'delivery virtual venue')).toBe(true);
  });
  it('does not match real streets or empty values', () => {
    expect(isVirtualVenueStreet('Hauptstr. 1', null, undefined)).toBe(false);
    expect(isVirtualVenueStreet()).toBe(false);
  });
});

describe('#1369 listing-level delivery-only decision', () => {
  const marker = 'This is a virtual venue';
  it('uses the provider street or the primary location street', () => {
    expect(isDeliveryOnlyListing({ address_street: marker })).toBe(true);
    expect(
      isDeliveryOnlyListing({
        address_street: null,
        locations: [
          { is_primary: false, address_street: 'Hauptstr. 1' },
          { is_primary: true, address_street: marker },
        ],
      }),
    ).toBe(true);
  });
  it('a real street without coordinates is not delivery only', () => {
    expect(isDeliveryOnlyListing({ address_street: 'Karlstraße 10', locations: [] })).toBe(false);
  });
});
