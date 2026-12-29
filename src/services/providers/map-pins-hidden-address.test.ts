import { describe, it, expect } from 'vitest';
import { recordingSupabase, runRecordedSelect } from '@/__tests__/helpers/recordingSupabase';
import { getMapLocations } from './map-pins';

type Section = 'food' | 'store' | 'ummah';

/** One approved location with coordinates. Rows may still carry an old show_address value until the column is dropped. */
function row(id: string, section: Section, staleHideFlag?: boolean) {
  return {
    provider_id: id,
    location_latitude: 48.8,
    location_longitude: 9.8,
    show_address: staleHideFlag,
    providers: {
      provider_name: id,
      listing_type: section,
      review_status: 'approved',
      show_address: staleHideFlag,
    },
  };
}

async function pinIds(section: Section, rows: ReturnType<typeof row>[]) {
  const client = recordingSupabase((q) => ({ data: runRecordedSelect(q, rows) }));
  const result = await getMapLocations({ section }, client);
  return result.map((r) => r.provider_id);
}

describe('map pins ignore the old hide-address flag (#1330)', () => {
  it.each(['food', 'store', 'ummah'] as const)(
    'a %s listing with coordinates gets a pin, even if an old hide flag is still on the row',
    async (section) => {
      const ids = await pinIds(section, [row('shown', section), row('old-hidden', section, false)]);
      expect(ids).toEqual(['shown', 'old-hidden']);
    },
  );
});
