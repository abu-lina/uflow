/**
 * scripts/discover-wolt.ts
 *
 * Sweeps all 83 German cities via the Wolt public consumer API, identifies
 * halal-tagged venues, deduplicates against existing providers, and imports
 * new ones as pending.
 *
 * Usage:
 *   npx tsx scripts/discover-wolt.ts --dry-run          # default, preview only
 *   npx tsx scripts/discover-wolt.ts --write            # insert new pending providers only
 *   npx tsx scripts/discover-wolt.ts --write --refresh-links  # also refresh links of existing providers
 *   npx tsx scripts/discover-wolt.ts --write --limit 5  # limit to first 5 cities
 *
 * Environment variables (from .env.local):
 *   NEXT_PUBLIC_SUPABASE_URL       (required)
 *   SUPABASE_SERVICE_ROLE_KEY      (required)
 */

import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { CITY_COORDS } from '../src/lib/enrichment/delivery-platform/city-coords';
import { StaticCityGeocoder } from '../src/lib/enrichment/delivery-platform/geocoder';
import { createWoltClient } from '../src/lib/enrichment/delivery-platform/wolt-client';
import type { WoltVenue } from '../src/lib/enrichment/delivery-platform/wolt-client';
import {
  allCitiesFailed,
  formatSummaryLine,
  loadExistingProviders,
  makeProviderKey,
  parseDiscoveryArgs,
  writeDiscovered,
} from '../src/lib/enrichment/delivery-platform/discovery';
import type { DiscoveredVenue } from '../src/lib/enrichment/delivery-platform/discovery';
import { createCanonicalCity } from '../src/lib/cities/canonical-city';

// ─── Env setup ────────────────────────────────────────────────────────────────

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing required environment variables.');
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL!, SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

// ─── Constants ────────────────────────────────────────────────────────────────

const IMPORT_BOT_UUID = '00000000-0000-0000-0000-000225000001';
const IMPORT_BOT_EMAIL = 'import-bot-wolt-discovery@system.internal';

// ─── CLI args ─────────────────────────────────────────────────────────────────

// --write inserts new pending providers only; --refresh-links also updates existing providers' links
const { isWrite, refreshLinks, limit } = parseDiscoveryArgs(process.argv.slice(2));
const isDryRun = !isWrite;

// ─── Types ────────────────────────────────────────────────────────────────────

interface CityResult {
  city: string;
  totalVenues: number;
  halalVenues: number;
  newVenues: number;
  existingVenues: number;
  errors: string[];
}

// ─── Import bot user setup ────────────────────────────────────────────────────

async function ensureImportBotUser(): Promise<boolean> {
  try {
    const { data: existing } = await supabase.auth.admin.getUserById(IMPORT_BOT_UUID);
    if (existing?.user) {
      console.log(`  Import-bot user exists (${IMPORT_BOT_UUID})`);
      return true;
    }
  } catch {
    // Not found, proceed to create
  }

  const { error } = await supabase.auth.admin.createUser({
    id: IMPORT_BOT_UUID,
    email: IMPORT_BOT_EMAIL,
    email_confirm: true,
    user_metadata: {
      display_name: 'Wolt Discovery Import Bot',
      system_user: true,
    },
  });

  if (error) {
    console.error(`  Failed to create import-bot user: ${error.message}`);
    return false;
  }

  console.log(`  Import-bot user created (${IMPORT_BOT_EMAIL})`);
  return true;
}

// ─── Halal detection ──────────────────────────────────────────────────────────

function isHalalVenue(venue: WoltVenue): boolean {
  const check = (value: unknown): boolean => {
    if (typeof value === 'string') {
      return value.toLowerCase().includes('halal');
    }
    return false;
  };

  // Check name
  if (check(venue.name)) return true;

  // Check short_description
  if (check(venue.short_description)) return true;

  // Check tags array
  if (Array.isArray(venue.tags)) {
    for (const tag of venue.tags) {
      if (check(tag)) return true;
    }
  }

  // Check description (alternate field name)
  if (check(venue['description'])) return true;

  // Check food_tags or cuisine (common Wolt API fields)
  const foodTags = venue['food_tags'];
  if (Array.isArray(foodTags)) {
    for (const tag of foodTags) {
      if (check(tag)) return true;
    }
  }

  return false;
}

// ─── Venue URL builder ────────────────────────────────────────────────────────

function buildWoltUrl(venueSlug: string): string {
  return `https://wolt.com/de/deu/venue/${venueSlug}`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`\nWolt Halal Discovery Pipeline`);
  console.log(`Mode: ${isDryRun ? 'DRY-RUN (preview only)' : 'WRITE (upsert new providers)'}`);
  if (limit) console.log(`City limit: ${limit}`);
  console.log('');

  // 1. Ensure import bot user
  if (isWrite) {
    const botReady = await ensureImportBotUser();
    if (!botReady) {
      console.error('Cannot proceed without import-bot user.');
      process.exit(1);
    }
  }

  // 2. Load existing providers for dedup
  console.log('  Loading existing providers for dedup...');
  const { dedupSet, keyToId } = await loadExistingProviders(supabase);
  const canonicalCity = createCanonicalCity(supabase);
  console.log(`  ${dedupSet.size} existing provider keys loaded\n`);

  // 3. Init Wolt client
  // 2s between requests + 5 retries with exponential backoff (up to ~31s)
  // to handle Wolt's rate limiting across 103 cities
  const geocoder = new StaticCityGeocoder();
  const woltClient = createWoltClient({ requestDelayMs: 2000, maxRetries: 5 }, geocoder);

  // 4. Iterate cities
  const cityEntries = Object.entries(CITY_COORDS);
  const citiesToProcess = limit ? cityEntries.slice(0, limit) : cityEntries;

  const allDiscovered: DiscoveredVenue[] = [];
  const cityResults: CityResult[] = [];
  const seenSlugs = new Set<string>();

  for (let i = 0; i < citiesToProcess.length; i++) {
    const [cityName, coords] = citiesToProcess[i];
    const cityResult: CityResult = {
      city: cityName,
      totalVenues: 0,
      halalVenues: 0,
      newVenues: 0,
      existingVenues: 0,
      errors: [],
    };

    console.log(
      `  [${i + 1}/${citiesToProcess.length}] ${cityName} (${coords.lat}, ${coords.lon})`,
    );

    let searchResult: Awaited<ReturnType<typeof woltClient.searchVenuesByLocation>>;
    try {
      searchResult = await woltClient.searchVenuesByLocation(coords.lat, coords.lon);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      cityResult.errors.push(message);
      console.log(`    Error: ${message}`);
      cityResults.push(cityResult);
      continue;
    }
    // Only the Wolt fetch counts as a city error. A canonical_city failure (#1368) escapes to main().catch
    // and exits 1, so the scheduled run goes red instead of silently dropping the city's venues.
    cityResult.totalVenues = searchResult.venues.length;

    // Filter for halal venues
    const halalVenues = searchResult.venues.filter(isHalalVenue);
    cityResult.halalVenues = halalVenues.length;

    for (const venue of halalVenues) {
      // Deduplicate across cities (same slug seen from neighboring city scans)
      if (seenSlugs.has(venue.slug)) continue;
      seenSlugs.add(venue.slug);

      // Extract coordinates
      let venueLat: number | null = null;
      let venueLon: number | null = null;
      if (venue.location?.coordinates && venue.location.coordinates.length >= 2) {
        // Wolt returns [lon, lat] (GeoJSON order)
        venueLon = venue.location.coordinates[0];
        venueLat = venue.location.coordinates[1];
      }

      // Use venue city if available, fall back to iteration city
      const venueCity = (venue.city as string) ?? cityName;

      // Check dedup against existing providers
      const dedupKey = makeProviderKey(venue.name, await canonicalCity(venueCity, 'DE'));
      const existingProviderId = keyToId.get(dedupKey) ?? null;
      const isNew = !dedupSet.has(dedupKey);

      if (isNew) {
        cityResult.newVenues++;
      } else {
        cityResult.existingVenues++;
      }

      allDiscovered.push({
        name: venue.name,
        slug: venue.slug,
        address: venue.address ?? null,
        city: venueCity,
        lat: venueLat,
        lon: venueLon,
        shortDescription: venue.short_description ?? null,
        online: venue.online ?? true,
        woltUrl: buildWoltUrl(venue.slug),
        isNew,
        existingProviderId,
      });
    }

    if (halalVenues.length > 0) {
      console.log(`    ${searchResult.venues.length} total, ${halalVenues.length} halal`);
    } else {
      console.log(`    ${searchResult.venues.length} total, 0 halal`);
    }

    cityResults.push(cityResult);
  }

  // 5. Split into new providers and existing (delivery link only)
  const newVenues = allDiscovered.filter((v) => v.isNew);
  const existingVenues = allDiscovered.filter((v) => !v.isNew);

  // found = unique halal venues, duplicates = already in providers (any review_status)
  const summary = (inserted: number) => ({
    found: allDiscovered.length,
    duplicates: existingVenues.length,
    inserted,
  });

  // 6. Report
  console.log(`\n${'='.repeat(60)}`);
  console.log('  Discovery Summary');
  console.log(`${'='.repeat(60)}`);
  console.log(`  Cities scanned       : ${citiesToProcess.length}`);
  console.log(`  Unique halal venues  : ${allDiscovered.length}`);
  console.log(`  New (to import)      : ${newVenues.length}`);
  console.log(`  Existing (link only) : ${existingVenues.length}`);

  // City breakdown for cities with halal results
  const citiesWithHalal = cityResults.filter((c) => c.halalVenues > 0);
  if (citiesWithHalal.length > 0) {
    console.log(`\n  Cities with halal venues (${citiesWithHalal.length}):`);
    for (const cr of citiesWithHalal.sort((a, b) => b.halalVenues - a.halalVenues)) {
      console.log(
        `    ${cr.city}: ${cr.halalVenues} halal (${cr.newVenues} new, ${cr.existingVenues} existing)`,
      );
    }
  }

  // Errors
  const citiesWithErrors = cityResults.filter((c) => c.errors.length > 0);
  if (citiesWithErrors.length > 0) {
    console.log(`\n  Cities with errors (${citiesWithErrors.length}):`);
    for (const cr of citiesWithErrors) {
      console.log(`    ${cr.city}: ${cr.errors.join(', ')}`);
    }
  }

  // A run where Wolt failed everywhere found nothing; do not report it as a green run.
  if (allCitiesFailed(cityResults)) {
    console.error('\n  Every city failed to fetch from Wolt. Exiting nonzero.');
    process.exit(1);
  }

  // Sample new venues
  if (newVenues.length > 0) {
    console.log(`\n  Sample new venues (first 10):`);
    for (const v of newVenues.slice(0, 10)) {
      console.log(`    ${v.name} (${v.city}) - ${v.woltUrl}`);
      if (v.shortDescription) {
        console.log(
          `      "${v.shortDescription.slice(0, 80)}${v.shortDescription.length > 80 ? '...' : ''}"`,
        );
      }
    }
  }

  console.log(`${'='.repeat(60)}`);

  // 7. Write if not dry-run
  if (isDryRun) {
    console.log(`\n  Dry-run complete. Use --write to upsert providers and delivery links.`);
    console.log(formatSummaryLine(summary(0)));
    return;
  }

  const { inserted, failures, failedLines } = await writeDiscovered(supabase, {
    newVenues,
    existingVenues,
    refreshLinks,
    botUserId: IMPORT_BOT_UUID,
  });

  console.log(`\n  Write complete.`);
  console.log(formatSummaryLine(summary(inserted)));
  console.log(`  Query imported records:`);
  console.log(
    `    SELECT * FROM providers WHERE import_source = 'wolt' AND user_created_id = '${IMPORT_BOT_UUID}';`,
  );

  if (failures > 0) {
    console.error(`\n  ${failures} write(s) failed. Exiting nonzero.`);
    if (failedLines.some((l) => l.startsWith('HALF-WRITTEN'))) {
      console.error(
        '  HALF-WRITTEN providers exist as pending without all their rows. Later runs treat them as existing and will not repair them; repair them by hand.',
      );
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
