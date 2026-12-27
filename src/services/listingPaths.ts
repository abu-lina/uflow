import { supabase } from '@/lib/supabase/client';
import { listingHref } from '@/lib/listing-address';

type AddressRow = { provider_id: string; listing_type: string | null; listing_address: string };

/**
 * Address paths for these listing IDs in one read (#1278). Every requested ID gets an entry: its address path,
 * or null when it has none (not approved, no address). Returns null when the read fails.
 * RLS already limits rows to approved, own and admin; the approved filter keeps pending ones on their ID.
 */
export async function fetchListingPaths(
  ids: readonly string[],
): Promise<Map<string, string | null> | null> {
  const { data, error } = await supabase
    .from('providers')
    .select('provider_id, listing_type, listing_address')
    .in('provider_id', ids)
    .eq('review_status', 'approved')
    .not('listing_address', 'is', null);
  if (error) {
    console.error('[fetchListingPaths] address read failed', error);
    return null;
  }
  const paths = new Map<string, string | null>(ids.map((id) => [id, null]));
  for (const row of (data ?? []) as AddressRow[]) {
    paths.set(row.provider_id, listingHref({ ...row, review_status: 'approved' }));
  }
  return paths;
}
