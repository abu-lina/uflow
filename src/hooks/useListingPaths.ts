'use client';

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listingPath } from '@/lib/listing-address';
import { fetchListingPaths } from '@/services/listingPaths';

const KEY = 'listing-paths';

/**
 * Links for a result set of listings (#1278). Returns `(id, listingType?) => path`: the readable address once
 * known, the ID form until then or when the read fails (the ID still works via the route-guard redirect).
 * Addresses already in the query cache are reused, so when more results load only the new IDs are read and
 * cards already on screen keep their address link. A failed read is not cached; the next mount reads again.
 * shortcut: one extra read per result page, move listing_address into the RPCs if this read shows up in latency.
 */
export function useListingPaths(
  ids: readonly (string | null | undefined)[],
): (id: string, listingType?: string | null) => string {
  const queryClient = useQueryClient();
  const unique = Array.from(new Set(ids.filter((id): id is string => !!id))).sort();

  const known = new Map<string, string | null>();
  for (const [, paths] of queryClient.getQueriesData<Map<string, string | null>>({
    queryKey: [KEY],
  })) {
    paths?.forEach((path, id) => known.set(id, path));
  }
  const missing = unique.filter((id) => !known.has(id));

  const { data } = useQuery({
    queryKey: [KEY, missing],
    enabled: missing.length > 0,
    staleTime: Infinity,
    // Kept after the last observer goes: found addresses are reused instead of read again.
    gcTime: Infinity,
    retry: false,
    queryFn: () => fetchListingPaths(missing),
  });
  data?.forEach((path, id) => known.set(id, path));

  // Stable while the resolved paths for these IDs stay the same.
  const entriesKey = JSON.stringify(unique.map((id) => [id, known.get(id) ?? null]));
  const paths = useMemo(
    () => new Map<string, string | null>(JSON.parse(entriesKey) as [string, string | null][]),
    [entriesKey],
  );
  return useCallback(
    (id: string, listingType?: string | null) => paths.get(id) ?? listingPath(listingType, id),
    [paths],
  );
}
