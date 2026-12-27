import { supabase } from '@/lib/supabase/client';
import { listingHref } from '@/lib/listing-address';
import { logApp } from '@/lib/logger';

type AddressRow = { provider_id: string; listing_type: string | null; listing_address: string };

/** IDs per request: 100 UUIDs keep the PostgREST GET URL near 4 KB. */
const CHUNK = 100;

/**
 * Address paths for these listing IDs (#1278), one request per 100 IDs. Every requested ID gets an entry: its
 * address path, or null when it has none (not approved, no address). Throws when a read fails, so the caller
 * keeps ID links and nothing is cached as a result.
 * RLS already limits rows to approved, own and admin; the approved filter keeps pending ones on their ID.
 */
export async function fetchListingPaths(
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('providers')
        .select('provider_id, listing_type, listing_address')
        .in('provider_id', chunk)
        .eq('review_status', 'approved')
        .not('listing_address', 'is', null),
    ),
  );
  const paths = new Map<string, string | null>(ids.map((id) => [id, null]));
  for (const { data, error } of results) {
    if (error) {
      logApp('error', { event: 'listing_paths_read_failed', error: error.message });
      throw new Error(error.message);
    }
    for (const row of (data ?? []) as AddressRow[]) {
      paths.set(row.provider_id, listingHref({ ...row, review_status: 'approved' }));
    }
  }
  return paths;
}
