import { describe, it, expect } from 'vitest';
import { recordingSupabase, runRecordedSelect } from '@/__tests__/helpers/recordingSupabase';
import { getMapLocations } from './map-pins';

type Section = 'food' | 'store' | 'ummah';

/** One approved location with coordinates; flags default to shown. */
function row(
  id: string,
  section: Section,
  flags: { location?: boolean | null; provider?: boolean | null } = {},
) {
  return {
    provider_id: id,
    location_latitude: 48.8,
    location_longitude: 9.8,
    show_address: flags.location ?? true,
    providers: {
      provider_name: id,
      listing_type: section,
      review_status: 'approved',
      show_address: flags.provider ?? true,
    },
  };
}

async function pinIds(section: Section, rows: ReturnType<typeof row>[]) {
  const client = recordingSupabase((q) => ({ data: runRecordedSelect(q, rows) }));
  const result = await getMapLocations({ section }, client);
  return result.map((r) => r.provider_id);
}

describe('map pins and the hide-address setting (#1323)', () => {
  it('a hidden Food listing still gets a pin, whichever flag hides it', async () => {
    const ids = await pinIds('food', [
      row('loc-hidden', 'food', { location: false }),
      row('provider-hidden', 'food', { provider: false }),
    ]);
    expect(ids).toEqual(['loc-hidden', 'provider-hidden']);
  });

  it.each(['store', 'ummah'] as const)(
    'a %s listing hidden on the location row gets no pin',
    async (section) => {
      const ids = await pinIds(section, [
        row('shown', section),
        row('hidden', section, { location: false }),
      ]);
      expect(ids).toEqual(['shown']);
    },
  );

  it.each(['store', 'ummah'] as const)(
    'a %s listing hidden on the provider row (what the edit form writes) gets no pin',
    async (section) => {
      const ids = await pinIds(section, [
        row('shown', section),
        row('hidden', section, { provider: false }),
      ]);
      expect(ids).toEqual(['shown']);
    },
  );

  it('a null hide flag means shown (the column default)', async () => {
    const ids = await pinIds('store', [
      row('null-flags', 'store', { location: null, provider: null }),
    ]);
    expect(ids).toEqual(['null-flags']);
  });
});
