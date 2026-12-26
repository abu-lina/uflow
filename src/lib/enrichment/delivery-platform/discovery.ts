import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeName } from './provider-matcher';

export interface DiscoveredVenue {
  name: string;
  slug: string;
  address: string | null;
  city: string;
  lat: number | null;
  lon: number | null;
  shortDescription: string | null;
  online: boolean;
  woltUrl: string;
  isNew: boolean;
  existingProviderId: string | null;
}

interface ExistingProviderRow {
  provider_id: string;
  provider_name: string;
  address_city: string | null;
}

/** Supabase upsert batch size */
const BATCH_SIZE = 50;
const PAGE_SIZE = 1000;

export function makeProviderKey(name: string, city: string | null): string {
  return `${normalizeName(name)}|${(city ?? '').toLowerCase().trim()}`;
}

/**
 * Loads every existing provider, whatever its review_status (approved, pending, rejected),
 * so a provider the owner rejected is not inserted again. Throws on error: a partial list
 * in write mode would re-insert known providers.
 */
export async function loadExistingProviders(client: SupabaseClient): Promise<{
  dedupSet: Set<string>;
  keyToId: Map<string, string>;
}> {
  const dedupSet = new Set<string>();
  const keyToId = new Map<string, string>();
  let offset = 0;

  while (true) {
    const { data, error } = await client
      .from('providers')
      .select('provider_id, provider_name, address_city')
      .order('provider_id')
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw new Error(`Could not load existing providers: ${error.message}`);
    if (!data || data.length === 0) break;

    for (const row of data as ExistingProviderRow[]) {
      const key = makeProviderKey(row.provider_name ?? '', row.address_city);
      dedupSet.add(key);
      keyToId.set(key, row.provider_id);
    }
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return { dedupSet, keyToId };
}

/** New discovered providers always land as pending; nothing is public until moderation approves. */
export function toPendingProviderRecord(v: DiscoveredVenue, botUserId: string) {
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

/** True when there were cities to scan and the Wolt fetch failed for every one of them. */
export function allCitiesFailed(results: { errors: string[] }[]): boolean {
  return results.length > 0 && results.every((r) => r.errors.length > 0);
}

/**
 * CLI flags. --write only inserts new pending providers; refreshing the Wolt link of providers
 * that already exist needs an explicit --refresh-links (and --write).
 */
export function parseDiscoveryArgs(argv: string[]): {
  isWrite: boolean;
  refreshLinks: boolean;
  limit: number | undefined;
} {
  const isWrite = argv.includes('--write');
  const limitIdx = argv.indexOf('--limit');
  const limitArg = limitIdx >= 0 ? argv[limitIdx + 1] : undefined;
  return {
    isWrite,
    refreshLinks: isWrite && argv.includes('--refresh-links'),
    limit: limitArg ? parseInt(limitArg, 10) : undefined,
  };
}

/**
 * Writes discovered venues. New venues go in as pending providers with a food_providers row,
 * a delivery link and a primary location. Providers that already exist are left untouched
 * unless refreshLinks is set, which refreshes their Wolt delivery link.
 * `failures` counts every failed write so the caller can exit nonzero. `failedLines` holds one
 * line per failure; a line starting with HALF-WRITTEN names a provider that was inserted but
 * is missing a related row. Later runs see it as existing and will not repair it, so the owner
 * repairs it by hand. Nothing is deleted automatically.
 */
export async function writeDiscovered(
  client: SupabaseClient,
  opts: {
    newVenues: DiscoveredVenue[];
    existingVenues: DiscoveredVenue[];
    refreshLinks: boolean;
    botUserId: string;
  },
): Promise<{ inserted: number; failures: number; failedLines: string[] }> {
  const { newVenues, existingVenues, refreshLinks, botUserId } = opts;
  let inserted = 0;
  const failedLines: string[] = [];
  const fail = (message: string) => {
    failedLines.push(message);
    console.error(`    ${message}`);
  };
  const halfWritten = (providerId: string, table: string, message: string) =>
    fail(`HALF-WRITTEN provider_id=${providerId} table=${table}: ${message}`);

  if (newVenues.length > 0) {
    console.log(`\n  Inserting ${newVenues.length} new providers...`);
  }

  for (let i = 0; i < newVenues.length; i += BATCH_SIZE) {
    const batch = newVenues.slice(i, i + BATCH_SIZE);
    const records = batch.map((v) => toPendingProviderRecord(v, botUserId));

    const { data, error } = await client
      .from('providers')
      .upsert(records, { onConflict: 'import_source,import_source_id', ignoreDuplicates: true })
      .select('provider_id, import_source_id');

    if (error) {
      fail(`Batch ${Math.floor(i / BATCH_SIZE) + 1} failed: ${error.message}`);
      continue;
    }

    inserted += data?.length ?? 0;
    if (!data || data.length === 0) continue;

    // Index-independent mapping from the slug the insert returned
    const slugToVenue = new Map(batch.map((v) => [v.slug, v]));

    const { error: foodError } = await client.from('food_providers').upsert(
      data.map((row) => ({ provider_id: row.provider_id, no_alcohol: false, no_pork: false })),
      { onConflict: 'provider_id' },
    );
    if (foodError) {
      for (const row of data) halfWritten(row.provider_id, 'food_providers', foodError.message);
    }

    const deliveryLinks = data
      .map((row) => {
        const venue = slugToVenue.get(row.import_source_id);
        if (!venue) return null;
        return {
          provider_id: row.provider_id,
          platform: 'wolt' as const,
          platform_url: venue.woltUrl,
          platform_slug: row.import_source_id,
          is_active: venue.online,
          last_verified_at: new Date().toISOString(),
        };
      })
      .filter((link): link is NonNullable<typeof link> => link !== null);

    if (deliveryLinks.length > 0) {
      const { error: linkError } = await client
        .from('provider_delivery_links')
        .upsert(deliveryLinks, { onConflict: 'provider_id,platform', ignoreDuplicates: false });
      if (linkError) {
        for (const link of deliveryLinks) {
          halfWritten(link.provider_id, 'provider_delivery_links', linkError.message);
        }
      }
    }

    // Primary location rows for newly inserted providers (the UI reads from locations)
    for (const row of data) {
      const venue = slugToVenue.get(row.import_source_id);
      if (!venue) continue;

      const { data: existingLoc, error: lookupError } = await client
        .from('locations')
        .select('location_id')
        .eq('provider_id', row.provider_id)
        .eq('is_primary', true)
        .limit(1)
        .maybeSingle();
      if (lookupError) {
        halfWritten(row.provider_id, 'locations', `lookup failed: ${lookupError.message}`);
        continue;
      }
      if (existingLoc) continue;

      const { error: locError } = await client.from('locations').insert({
        provider_id: row.provider_id,
        address_street: venue.address || null,
        address_city: venue.city,
        address_country: 'DE',
        location_latitude: venue.lat,
        location_longitude: venue.lon,
        is_primary: true,
        show_address: true,
      });
      if (locError) halfWritten(row.provider_id, 'locations', locError.message);
    }
  }

  if (newVenues.length > 0)
    console.log(`  Inserted: ${inserted}, Failed writes: ${failedLines.length}`);

  // Only with --refresh-links: refresh the Wolt link of providers that already exist.
  if (refreshLinks && existingVenues.length > 0) {
    console.log(`\n  Upserting delivery links for ${existingVenues.length} existing providers...`);

    for (let i = 0; i < existingVenues.length; i += BATCH_SIZE) {
      const links = existingVenues.slice(i, i + BATCH_SIZE).flatMap((v) =>
        v.existingProviderId
          ? [
              {
                provider_id: v.existingProviderId,
                platform: 'wolt' as const,
                platform_url: v.woltUrl,
                platform_slug: v.slug,
                is_active: v.online,
                last_verified_at: new Date().toISOString(),
              },
            ]
          : [],
      );
      if (links.length === 0) continue;

      const { error } = await client
        .from('provider_delivery_links')
        .upsert(links, { onConflict: 'provider_id,platform', ignoreDuplicates: false });
      if (error) fail(`Delivery link batch failed: ${error.message}`);
    }
  }

  return { inserted, failures: failedLines.length, failedLines };
}
