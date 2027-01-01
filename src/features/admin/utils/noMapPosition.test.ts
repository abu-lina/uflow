import { describe, expect, it } from 'vitest';

import {
  addressFieldsToSend,
  locationsToSend,
  noMapPositionReason,
  pickTargetLocation,
} from './noMapPosition';

const loc = (over: Record<string, unknown> = {}) => ({
  is_primary: true,
  address_street: 'Hauptstr. 1',
  location_latitude: null,
  location_longitude: null,
  ...over,
});

describe('#1370 no map position rule', () => {
  it('an approved listing with no location row and no street has reason "no street"', () => {
    expect(
      noMapPositionReason({ review_status: 'approved', address_street: null, locations: [] }),
    ).toBe('no_street');
  });

  it('an approved listing with a street but no coordinates has reason "street not found on the map"', () => {
    expect(
      noMapPositionReason({
        review_status: 'approved',
        address_street: 'Heidesraße 149',
        locations: [loc({ address_street: 'Heidesraße 149' })],
      }),
    ).toBe('not_found');
  });

  it('a street only on the location still counts as a street', () => {
    expect(
      noMapPositionReason({ review_status: 'approved', address_street: '  ', locations: [loc()] }),
    ).toBe('not_found');
  });

  it('a listing leaves the list once any location has both coordinates', () => {
    expect(
      noMapPositionReason({
        review_status: 'approved',
        address_street: null,
        locations: [
          loc({ is_primary: false }),
          loc({ location_latitude: 48.4, location_longitude: 9.99 }),
        ],
      }),
    ).toBeNull();
  });

  it('half a coordinate is no map position', () => {
    expect(
      noMapPositionReason({
        review_status: 'approved',
        address_street: 'Hauptstr. 1',
        locations: [loc({ location_latitude: 48.4 })],
      }),
    ).toBe('not_found');
  });

  it('delivery-only listings are excluded', () => {
    expect(
      noMapPositionReason({
        review_status: 'approved',
        address_street: 'Virtual Venue',
        locations: [],
      }),
    ).toBeNull();
    expect(
      noMapPositionReason({
        review_status: 'approved',
        address_street: null,
        locations: [loc({ address_street: 'virtual venue, Berlin' })],
      }),
    ).toBeNull();
  });

  it('only approved listings are on the list', () => {
    expect(
      noMapPositionReason({ review_status: 'pending', address_street: null, locations: [] }),
    ).toBeNull();
  });
});

describe('#1370 admin save sends address fields only when the address changed', () => {
  const stored = {
    address_street: 'Hauptstr. 5',
    address_zip: '89073',
    address_city: 'Ulm',
    address_country: 'DE',
  };
  const form = {
    street: 'Hauptstr. 5',
    zipCode: '89073',
    city: 'Ulm',
    country: 'DE',
    isOnlineBusiness: false,
  };

  it('an unchanged address sends no address fields', () => {
    expect(addressFieldsToSend(form, stored)).toEqual({});
  });

  it('empty form values match a stored null', () => {
    expect(addressFieldsToSend({ ...form, zipCode: '' }, { ...stored, address_zip: null })).toEqual(
      {},
    );
  });

  it('a changed street sends the whole address', () => {
    expect(addressFieldsToSend({ ...form, street: 'Hauptstr. 6' }, stored)).toEqual({
      addressStreet: 'Hauptstr. 6',
      addressZip: '89073',
      addressCity: 'Ulm',
      addressCountry: 'DE',
    });
  });

  it('a changed postcode or city counts as a change', () => {
    expect(addressFieldsToSend({ ...form, zipCode: '89075' }, stored)).toHaveProperty(
      'addressZip',
      '89075',
    );
    expect(addressFieldsToSend({ ...form, city: 'Neu-Ulm' }, stored)).toHaveProperty(
      'addressCity',
      'Neu-Ulm',
    );
  });

  it('empty strings, whitespace and null are the same; values are compared trimmed', () => {
    expect(addressFieldsToSend({ ...form, zipCode: '' }, { ...stored, address_zip: '' })).toEqual(
      {},
    );
    expect(
      addressFieldsToSend({ ...form, zipCode: '   ' }, { ...stored, address_zip: null }),
    ).toEqual({});
    expect(addressFieldsToSend({ ...form, street: ' Hauptstr. 5 ' }, stored)).toEqual({});
  });

  it('switching to online business clears the address', () => {
    expect(addressFieldsToSend({ ...form, isOnlineBusiness: true }, stored)).toEqual({
      addressStreet: null,
      addressZip: null,
      addressCity: null,
      addressCountry: null,
    });
  });
});

describe('#1370 the target location is picked in a fixed order', () => {
  const l = (location_id: string, is_primary: boolean, created_at: string | null) => ({
    location_id,
    is_primary,
    created_at,
  });

  it('the primary location wins', () => {
    expect(
      pickTargetLocation([l('a', false, '2026-01-01'), l('b', true, '2026-03-01')])?.location_id,
    ).toBe('b');
  });

  it('with no primary, the oldest by created_at, then location_id', () => {
    expect(
      pickTargetLocation([
        l('c', false, '2026-02-01'),
        l('b', false, '2026-01-01'),
        l('a', false, '2026-01-01'),
      ])?.location_id,
    ).toBe('a');
  });

  it('no locations gives none', () => {
    expect(pickTargetLocation([])).toBeUndefined();
  });
});

describe('#1370 admin save sends locations only when a location changed', () => {
  const stored = [
    {
      location_id: 'l1',
      location_name: null,
      address_street: 'Hauptstr. 5',
      address_zip: '89073',
      address_city: 'Ulm',
      address_country: 'DE',
      contact_phone: null,
      is_primary: true,
      location_latitude: 48.4,
      opening_hours: { mon: '9-17' },
    },
  ];
  const form = [
    {
      location_id: 'l1',
      location_name: '',
      address_street: 'Hauptstr. 5',
      address_zip: '89073',
      address_city: 'Ulm',
      address_country: 'DE',
      contact_phone: '',
      is_primary: true,
    },
  ];

  it('unchanged locations (empty string = null) are not sent', () => {
    expect(locationsToSend(form, stored)).toBeUndefined();
  });

  it('whitespace-only edits and empty strings vs null are no change', () => {
    expect(
      locationsToSend([{ ...form[0], address_street: ' Hauptstr. 5 ' }], stored),
    ).toBeUndefined();
    expect(
      locationsToSend([{ ...form[0], address_zip: '' }], [{ ...stored[0], address_zip: '' }]),
    ).toBeUndefined();
  });

  it('a changed street, phone, name or primary flag sends the locations', () => {
    expect(locationsToSend([{ ...form[0], address_street: 'Hauptstr. 6' }], stored)).toHaveLength(
      1,
    );
    expect(locationsToSend([{ ...form[0], contact_phone: '0731 1' }], stored)).toHaveLength(1);
    expect(locationsToSend([{ ...form[0], location_name: 'Filiale' }], stored)).toHaveLength(1);
    expect(locationsToSend([{ ...form[0], is_primary: false }], stored)).toHaveLength(1);
  });

  it('an added location sends the locations', () => {
    expect(locationsToSend([...form, { ...form[0], location_id: 'new' }], stored)).toHaveLength(2);
  });

  it('an empty list is never sent (the RPC never wipes locations), as before', () => {
    expect(locationsToSend([], stored)).toBeUndefined();
  });

  it('no locations in the form and none stored sends nothing', () => {
    expect(locationsToSend(undefined, [])).toBeUndefined();
    expect(locationsToSend([], [])).toBeUndefined();
  });
});
