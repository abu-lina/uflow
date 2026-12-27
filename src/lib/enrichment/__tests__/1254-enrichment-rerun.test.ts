import { describe, it, expect } from 'vitest';
import { buildAutoApplyPayload } from '../auto-apply-payload';
import {
  buildEnrichmentCandidates,
  hasStoredMenu,
  isUnchanged,
  joinHalalSnapshot,
  missingDeliveryLinks,
  type JoinHalalProviderRow,
} from '../joinhalal-enricher';
import { summaryRow } from '../run-summary';

const URL = 'https://www.joinhalal.de/restaurant/example';

// Shape of a provider row right after a successful run: coordinates live on the
// primary location (where admin_update_provider writes them), not on providers.
const storedRow: JoinHalalProviderRow = {
  provider_id: 'prov-1',
  contact_phone: '+49 30 1234567',
  social_website: 'https://example.com',
  social_instagram: null,
  address_street: 'Musterstraße 1',
  address_zip: '10115',
  address_city: 'Berlin',
  address_country: 'DE',
  provider_description: 'Grill',
  opening_hours: null,
  location_latitude: null,
  location_longitude: null,
  category_id: null,
  locations: [
    { location_id: 'loc-2', location_latitude: 1, location_longitude: 2, is_primary: false },
    { location_id: 'loc-1', location_latitude: 52.5, location_longitude: 13.4, is_primary: true },
  ],
};

describe('#1254 AC2: a second run leaves matching providers Unchanged', () => {
  it('a provider whose stored values match the page gets no candidates', () => {
    const parsed = {
      contact_phone: '+49 30 1234567',
      social_website: 'https://example.com',
      provider_description: 'Grill',
      location_latitude: 52.5,
      location_longitude: 13.4,
    };

    expect(
      buildEnrichmentCandidates(joinHalalSnapshot(storedRow), parsed, 'joinhalal', URL),
    ).toEqual([]);
  });

  it('coordinates are compared against the primary location', () => {
    const snapshot = joinHalalSnapshot(storedRow);
    expect(snapshot.location_latitude).toBe(52.5);
    expect(snapshot.location_longitude).toBe(13.4);
  });

  it('a provider without a primary location still gets the coordinates proposed', () => {
    const snapshot = joinHalalSnapshot({ ...storedRow, locations: [] });
    const candidates = buildEnrichmentCandidates(
      snapshot,
      { location_latitude: 52.5 },
      'joinhalal',
      URL,
    );
    expect(candidates.map((c) => c.field_name)).toEqual(['location_latitude']);
  });

  it('offers_ids is never reported as auto-applied, because nothing can write it', () => {
    const output = buildAutoApplyPayload({
      providerId: 'prov-1',
      current: { offers_ids: null },
      proposed: [
        {
          provider_id: 'prov-1',
          source: 'joinhalal',
          source_url: URL,
          field_name: 'offers_ids',
          current_value: null,
          proposed_value: ['offer-1'],
        },
      ],
    });

    expect(output.appliedFields).toEqual([]);
    expect(output.rpcPayload).toEqual({});
  });

  it('delivery links whose platform is already stored are not written again', () => {
    const found = [
      { platform: 'wolt', platform_url: 'https://wolt.com/a', platform_slug: 'a' },
      { platform: 'lieferando', platform_url: 'https://lieferando.de/b', platform_slug: 'b' },
    ];

    expect(missingDeliveryLinks(found, [{ platform: 'wolt' }, { platform: 'lieferando' }])).toEqual(
      [],
    );
    expect(missingDeliveryLinks(found, [{ platform: 'wolt' }])).toEqual([found[1]]);
    expect(missingDeliveryLinks(found, null)).toEqual(found);
  });
});

describe('#1254 AC2: only a provider with nothing written and nothing failed is Unchanged', () => {
  it('no changes and no failed write: Unchanged', () => {
    expect(isUnchanged([], false)).toBe(true);
  });

  it('a field, menu or link write that failed is never counted as Unchanged', () => {
    expect(isUnchanged([], true)).toBe(false);
  });

  it('a written change is not Unchanged', () => {
    expect(isUnchanged(['2 delivery link(s) auto-applied'], false)).toBe(false);
  });
});

describe('#1254 AC2: an existing menu is never overwritten', () => {
  it('a missing food_menu embed counts as having a menu (fail safe)', () => {
    expect(hasStoredMenu(undefined)).toBe(true);
    expect(hasStoredMenu(null)).toBe(true);
  });

  it('a stored menu with 3 items counts as having a menu', () => {
    expect(hasStoredMenu([{ count: 3 }])).toBe(true);
  });

  it('a count of 0 means no menu, so the page menu may be written', () => {
    expect(hasStoredMenu([{ count: 0 }])).toBe(false);
  });
});

describe('#1254 AC4: the step summary shows processed, unchanged, rows written and failed', () => {
  it('renders one markdown table row per source', () => {
    expect(
      summaryRow({ source: 'joinhalal', processed: 912, unchanged: 900, written: 12, failed: 3 }),
    ).toBe('| joinhalal | 912 | 900 | 12 | 3 |\n');
  });
});
