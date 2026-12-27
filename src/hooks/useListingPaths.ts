'use client';

import { useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listingPath } from '@/lib/listing-address';
import { fetchListingPaths } from '@/services/listingPaths';

/**
 * Links for a page of listings (#1278). Returns `(id, listingType?) => path`: the readable address once known,
 * the ID form until then or when the read fails (the ID still works via the route-guard redirect).
 * Resolved IDs are remembered, so when more results load only the new IDs are read and cards already on
 * screen keep their address link.
 * shortcut: one extra read per result page, move listing_address into the RPCs if this read shows up in latency.
 */
export function useListingPaths(
  ids: readonly (string | null | undefined)[],
): (id: string, listingType?: string | null) => string {
  const known = useRef(new Map<string, string | null>());
  const missing = Array.from(
    new Set(ids.filter((id): id is string => !!id && !known.current.has(id))),
  ).sort();
  const { data } = useQuery({
    queryKey: ['listing-paths', missing],
    enabled: missing.length > 0,
    staleTime: Infinity,
    queryFn: () => fetchListingPaths(missing),
  });
  // Idempotent merge, safe to repeat on re-render.
  data?.forEach((path, id) => known.current.set(id, path));
  return useCallback(
    (id: string, listingType?: string | null) =>
      data?.get(id) ?? known.current.get(id) ?? listingPath(listingType, id),
    [data],
  );
}
