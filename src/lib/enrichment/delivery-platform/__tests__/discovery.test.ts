import { describe, expect, it } from 'vitest';
import {
  buildExistingIndex,
  formatSummaryLine,
  makeProviderKey,
  toPendingProviderRecord,
} from '../discovery';

const venue = {
  name: 'Halal Grill',
  slug: 'halal-grill-berlin',
  address: 'Hauptstr. 1',
  city: 'Berlin',
  lat: 52.5,
  lon: 13.4,
  shortDescription: 'Halal kebab',
  online: true,
  woltUrl: 'https://wolt.com/de/deu/venue/halal-grill-berlin',
};
const BOT = '00000000-0000-0000-0000-000225000001';

describe('#1253 discovery: every new provider is pending', () => {
  it('when Discovery writes, the provider record has review_status = pending', () => {
    const record = toPendingProviderRecord(venue, BOT);
    expect(record.review_status).toBe('pending');
    expect(record.import_source).toBe('wolt');
    expect(record.import_source_id).toBe('halal-grill-berlin');
    expect(record.user_created_id).toBe(BOT);
  });
});

describe('#1253 discovery: existing providers are not inserted again', () => {
  it.each(['approved', 'pending', 'rejected'])(
    'a provider that already exists as %s counts as a duplicate',
    (review_status) => {
      const { dedupSet, keyToId } = buildExistingIndex([
        {
          provider_id: 'p1',
          provider_name: 'Halal Grill',
          address_city: 'Berlin',
          review_status,
        },
      ]);
      const key = makeProviderKey(venue.name, venue.city);
      expect(dedupSet.has(key)).toBe(true);
      expect(keyToId.get(key)).toBe('p1');
    },
  );

  it('a provider with a different name or city is new', () => {
    const { dedupSet } = buildExistingIndex([
      { provider_id: 'p1', provider_name: 'Other Place', address_city: 'Berlin' },
    ]);
    expect(dedupSet.has(makeProviderKey(venue.name, venue.city))).toBe(false);
    expect(dedupSet.has(makeProviderKey(venue.name, 'Hamburg'))).toBe(false);
  });
});

describe('#1253 discovery: step summary numbers', () => {
  it('prints found, duplicates and inserted-as-pending counts on one parseable line', () => {
    expect(formatSummaryLine({ found: 90, duplicates: 85, inserted: 5 })).toBe(
      'DISCOVERY_SUMMARY found=90 duplicates=85 inserted=5',
    );
  });
});
