import { describe, it, expect } from 'vitest';
import { isVirtualVenueStreet } from './virtualVenue';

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
