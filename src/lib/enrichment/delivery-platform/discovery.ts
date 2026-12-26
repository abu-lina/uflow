import { normalizeName } from './provider-matcher';

export interface DiscoveredVenueRecord {
  name: string;
  slug: string;
  address: string | null;
  city: string;
  lat: number | null;
  lon: number | null;
  shortDescription: string | null;
  woltUrl: string;
}

export interface ExistingProviderRow {
  provider_id: string;
  provider_name: string;
  address_city: string | null;
  // Any review_status counts: a rejected provider must not come back (#1253).
  review_status?: string | null;
}

export function makeProviderKey(name: string, city: string | null): string {
  return `${normalizeName(name)}|${(city ?? '').toLowerCase().trim()}`;
}

/** Dedup set plus a key -> provider_id map, built from rows of every review_status. */
export function buildExistingIndex(rows: ExistingProviderRow[]): {
  dedupSet: Set<string>;
  keyToId: Map<string, string>;
} {
  const dedupSet = new Set<string>();
  const keyToId = new Map<string, string>();
  for (const row of rows) {
    const key = makeProviderKey(row.provider_name ?? '', row.address_city);
    dedupSet.add(key);
    keyToId.set(key, row.provider_id);
  }
  return { dedupSet, keyToId };
}

/** New discovered providers always land as pending; nothing is public until moderation approves. */
export function toPendingProviderRecord(v: DiscoveredVenueRecord, botUserId: string) {
  return {
    provider_name: v.name,
    provider_description: v.shortDescription || null,
    address_street: v.address || null,
    address_city: v.city,
    address_country: 'DE',
    location_latitude: v.lat,
    location_longitude: v.lon,
    review_status: 'pending',
    import_source: 'wolt',
    import_source_id: v.slug,
    import_source_url: v.woltUrl,
    listing_type: 'food',
    user_created_id: botUserId,
    provider_owner_id: null,
    show_address: true,
    enrichment_eligible: true,
  };
}

export function formatSummaryLine(c: {
  found: number;
  duplicates: number;
  inserted: number;
}): string {
  return `DISCOVERY_SUMMARY found=${c.found} duplicates=${c.duplicates} inserted=${c.inserted}`;
}
