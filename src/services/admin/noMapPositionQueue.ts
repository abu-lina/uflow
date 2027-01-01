import 'server-only';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  noMapPositionReason,
  pickTargetLocation,
  type MapPositionListing,
  type NoMapPositionReason,
} from '@/features/admin/utils/noMapPosition';

export interface NoMapPositionItem {
  providerId: string;
  providerName: string;
  listingType: string;
  city: string | null;
  reason: NoMapPositionReason;
}

type Row = Omit<MapPositionListing, 'locations'> & {
  provider_id: string;
  provider_name: string;
  listing_type: string;
  address_city: string | null;
  locations: (NonNullable<MapPositionListing['locations']>[number] & {
    location_id: string;
    created_at: string | null;
    address_city?: string | null;
  })[];
};

// PostgREST caps a response at 1000 rows.
const PAGE = 1000;

/** Approved listings (every section) with no map position, sorted by section, then city (#1370). */
export async function getNoMapPositionQueue(): Promise<NoMapPositionItem[]> {
  const supabase = getSupabaseAdmin();
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('providers')
      .select(
        'provider_id, provider_name, listing_type, review_status, address_street, address_city, locations(location_id, is_primary, created_at, address_street, address_city, location_latitude, location_longitude)',
      )
      .eq('review_status', 'approved')
      .order('provider_id')
      .range(from, from + PAGE - 1)
      .returns<Row[]>();
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }

  return rows
    .flatMap((row) => {
      const reason = noMapPositionReason(row);
      if (!reason) return [];
      const primary = pickTargetLocation(row.locations ?? []);
      return [
        {
          providerId: row.provider_id,
          providerName: row.provider_name,
          listingType: row.listing_type,
          city: row.address_city || primary?.address_city || null,
          reason,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.listingType.localeCompare(b.listingType) ||
        (a.city ?? '').localeCompare(b.city ?? '', 'de') ||
        a.providerName.localeCompare(b.providerName, 'de'),
    );
}
