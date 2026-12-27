'use client';

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { listingHref, listingPath } from '@/lib/listing-address';

type AddressRow = { provider_id: string; listing_type: string | null; listing_address: string };

/**
 * Links for a page of listings (#1278). Returns `(id, listingType?) => path`: the readable address once the
 * batched read returns, the ID form until then or when it fails (the ID still works via the route-guard redirect).
 * shortcut: one extra read per result page, move listing_address into the RPCs if this read shows up in latency.
 */
export function useListingPaths(
  ids: readonly (string | null | undefined)[],
): (id: string, listingType?: string | null) => string {
  const unique = Array.from(new Set(ids.filter((id): id is string => !!id))).sort();
  const { data } = useQuery({
    queryKey: ['listing-paths', unique],
    enabled: unique.length > 0,
    staleTime: Infinity,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('providers')
        .select('provider_id, listing_type, listing_address')
        .in('provider_id', unique)
        .eq('review_status', 'approved')
        .not('listing_address', 'is', null);
      if (error) {
        console.error('[useListingPaths] address read failed', error);
        return new Map<string, string>();
      }
      return new Map(
        ((rows ?? []) as AddressRow[]).map((r) => [
          r.provider_id,
          listingHref({ ...r, review_status: 'approved' }),
        ]),
      );
    },
  });
  return useCallback(
    (id: string, listingType?: string | null) => data?.get(id) ?? listingPath(listingType, id),
    [data],
  );
}
