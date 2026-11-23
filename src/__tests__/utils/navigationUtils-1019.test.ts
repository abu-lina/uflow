/**
 * #1019: the provider detail header shows `street, city`, falling back to the
 * provider address when the primary location row lacks a street.
 */
import { describe, it, expect } from 'vitest';

import { formatHeaderAddress, formatNavigationAddress } from '@/utils/navigationUtils';

const provider = {
  address_street: 'Ledergasse 11',
  address_zip: '73525',
  address_city: 'Schwäbisch Gmünd',
};

const loc = (over: Record<string, unknown> = {}) => ({
  address_street: null,
  address_zip: null,
  address_city: null,
  is_primary: true,
  ...over,
});

describe('#1019 formatHeaderAddress', () => {
  it('location row with city only: shows the provider street with the city', () => {
    expect(formatHeaderAddress(loc({ address_city: 'Schwäbisch Gmünd' }), provider)).toBe(
      'Ledergasse 11, Schwäbisch Gmünd',
    );
  });

  it('full location row: shows the location street and city, no ZIP', () => {
    expect(
      formatHeaderAddress(
        loc({ address_street: 'Templergraben 29', address_zip: '52062', address_city: 'Aachen' }),
        { address_street: 'Old Street 1', address_zip: '52062', address_city: 'Aachen' },
      ),
    ).toBe('Templergraben 29, Aachen');
  });

  it('no location row: shows the provider street and city', () => {
    expect(formatHeaderAddress(null, provider)).toBe('Ledergasse 11, Schwäbisch Gmünd');
  });

  it('missing city: shows the street alone, never "undefined"', () => {
    const out = formatHeaderAddress(null, {
      address_street: 'Ledergasse 11',
      address_zip: '73525',
      address_city: null,
    });
    expect(out).toBe('Ledergasse 11');
  });

  it('secondary location in another city: does not borrow the provider street', () => {
    expect(formatHeaderAddress(loc({ is_primary: false, address_city: 'Ulm' }), provider)).toBe(
      'Ulm',
    );
  });

  it('primary location in a different city: does not borrow the provider street', () => {
    expect(formatHeaderAddress(loc({ address_city: 'Ulm' }), provider)).toBe('Ulm');
  });
});

describe('#1019 empty selected location', () => {
  it('a location with neither street nor city shows the provider address', () => {
    expect(formatHeaderAddress(loc({ is_primary: false }), provider)).toBe(
      'Ledergasse 11, Schwäbisch Gmünd',
    );
  });
});

describe('#1019 city comparison', () => {
  it('city-only row whose city differs only by spaces and case still borrows the provider street', () => {
    expect(
      formatHeaderAddress(loc({ address_city: ' Schwäbisch Gmünd ' }), {
        ...provider,
        address_city: 'schwäbisch gmünd',
      }),
    ).toBe('Ledergasse 11, Schwäbisch Gmünd');
  });
});

describe('#1019 formatNavigationAddress', () => {
  it('keeps the provider ZIP for navigation when the city-only row falls back', () => {
    expect(formatNavigationAddress(loc({ address_city: 'Schwäbisch Gmünd' }), provider)).toBe(
      'Ledergasse 11, 73525 Schwäbisch Gmünd',
    );
  });
});
