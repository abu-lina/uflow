import { describe, expect, it } from 'vitest';

import { restoreLocationsDraft } from './locationsDraft';

const server = (over: Record<string, unknown> = {}) => ({
  location_id: 'l1',
  location_name: null,
  address_street: 'Neue Str. 2',
  address_zip: '89073',
  address_city: 'Ulm',
  address_country: 'DE',
  contact_phone: null,
  is_primary: true,
  location_latitude: 48.4,
  ...over,
});
const form = (over: Record<string, unknown> = {}) => ({
  location_id: 'l1',
  location_name: '',
  address_street: 'Alte Str. 1',
  address_zip: '89073',
  address_city: 'Ulm',
  address_country: 'DE',
  contact_phone: '',
  is_primary: true,
  ...over,
});
const draft = (locations: unknown[], baseline: unknown[] = [form()]) =>
  JSON.stringify({ baseline, locations });

describe('#1370 locations draft restore against the server-loaded baseline', () => {
  it('a draft in the old array format is ignored (the server wins)', () => {
    expect(restoreLocationsDraft([server()], JSON.stringify([form()]))).toBeNull();
  });

  it('an untouched draft never sends an old address back: server values win', () => {
    const merged = restoreLocationsDraft([server()], draft([form()]));
    expect(merged?.[0]).toMatchObject({ address_street: 'Neue Str. 2' });
  });

  it('only fields edited in the draft apply; other fields keep the current server value', () => {
    const merged = restoreLocationsDraft([server()], draft([form({ contact_phone: '0731 1' })]));
    expect(merged?.[0]).toMatchObject({ address_street: 'Neue Str. 2', contact_phone: '0731 1' });
  });

  it('an edited street applies', () => {
    const merged = restoreLocationsDraft(
      [server()],
      draft([form({ address_street: 'Olgastr. 3' })]),
    );
    expect(merged?.[0]).toMatchObject({ address_street: 'Olgastr. 3' });
  });

  it('a whitespace-only change is no edit', () => {
    const merged = restoreLocationsDraft(
      [server()],
      draft([form({ address_street: ' Alte Str. 1 ' })]),
    );
    expect(merged?.[0]).toMatchObject({ address_street: 'Neue Str. 2' });
  });

  it('a location added in the draft is kept; one removed in the draft is dropped', () => {
    const added = form({ location_id: 'new', is_primary: false, address_street: 'Olgastr. 3' });
    expect(
      restoreLocationsDraft([server()], draft([form(), added]))?.map((l) => l.location_id),
    ).toEqual(['l1', 'new']);
    expect(restoreLocationsDraft([server()], draft([]))).toEqual([]);
  });

  it('a location added on the server after the draft was taken is kept', () => {
    const merged = restoreLocationsDraft(
      [server(), server({ location_id: 'l2', is_primary: false })],
      draft([form()]),
    );
    expect(merged?.map((l) => l.location_id)).toEqual(['l1', 'l2']);
  });

  it('unreadable drafts are ignored', () => {
    expect(restoreLocationsDraft([server()], 'not json')).toBeNull();
    expect(restoreLocationsDraft([server()], JSON.stringify({ locations: [form()] }))).toBeNull();
  });
});
