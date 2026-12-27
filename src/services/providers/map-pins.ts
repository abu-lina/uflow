import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SECTION } from '@/config/sectionFilters';
import type { Section } from '@/config/sectionFilters';
import {
  SEARCH_FILTER_KEY_TO_PROVIDER_COLUMN,
  type SearchFilterKey,
} from '@/features/search/constants/filterKeys';
import { getSupabaseClient } from './client';
import type { OpeningHours } from '@/types/openingHours';
import { parseTier, type HalalTier } from '@/features/search/discoveryQuery';
import { CHECK_EMBED, TIER_EMBED, TIER_OR_RULES } from './tierFilter';
import { filterItemsForSection } from '@/features/search/constants/filterItems';

/** Raw row shape returned by the locations+providers join query for map pins. */
export interface RawLocationRow {
  provider_id: string;
  location_latitude: number | null;
  location_longitude: number | null;
  /** The location row's own address: the one the pin stands on (a place can have several). */
  address_street?: string | null;
  address_city?: string | null;
  providers: RawProviderRow | RawProviderRow[] | null;
}

export interface RawProviderRow {
  provider_name?: string | null;
  opening_hours?: OpeningHours | null;
  provider_images?: string | { urls?: string[] } | null;
  listing_type?: Section | null;
  listing_address?: string | null;
  address_street?: string | null;
  review_status?: string | null;
  address_city?: string | null;
  category_id?: string | null;
  categories?: RawCategoryRow | RawCategoryRow[] | null;
  /** Values and amenities shown as chips on the map card (#1249); null counts as no. */
  muslim_owned?: boolean | null;
  makes_donations?: boolean | null;
  economic_solidarity?: boolean | null;
  has_parking?: boolean | null;
  has_prayer_space?: boolean | null;
  /** Halal check fields (food only); an object or a one-item array, as PostgREST returns it. */
  food_providers?: RawHalalCheckRow | RawHalalCheckRow[] | null;
}

export interface RawHalalCheckRow {
  verification_method?: 'online' | 'onsite' | null;
  has_certificate?: boolean | null;
  certificate_url?: string | null;
  no_alcohol?: boolean | null;
  no_pork?: boolean | null;
  no_gambling?: boolean | null;
}

export interface RawCategoryRow {
  name_de?: string | null;
  name_en?: string | null;
  category_images?: Record<string, unknown> | null;
}

/**
 * Hard cap on rows returned for the map. Without it PostgREST streams the
 * entire approved set, which was part of the main-thread stall in
 * Plan 261. Ordering keeps the truncation deterministic so pins do not
 * shuffle between loads once the cap is reached.
 *
 * Ceiling: beyond roughly this many markers Leaflet needs clustering, which
 * this cap does not provide — it only bounds the fetch.
 */
export const MAP_LOCATIONS_LIMIT = 1000;

/**
 * Fetch map pin locations for a provider section.
 * Returns raw location rows with joined provider data for map rendering.
 */
export interface MapLocationsOptions {
  section?: Section;
  city?: string | null;
  reviewStatus?: string | null;
  filters?: SearchFilterKey[];
  tier?: HalalTier;
}

/**
 * City and filters apply to the provider row, as in searchProviders, so the
 * pins for a section/city/filter scope are a subset of its list (#674).
 */
export async function getMapLocations(
  { section = DEFAULT_SECTION, city, reviewStatus, filters, tier }: MapLocationsOptions = {},
  client?: SupabaseClient,
): Promise<RawLocationRow[]> {
  const supabase = getSupabaseClient(client);
  // #982: tier applies to food only, as in searchProvidersAndCommunityServices.
  // parseTier drops values outside the allowlist, so they add no join.
  const minTier = section === 'food' ? parseTier(tier ?? null) : undefined;
  // #1249: food pins always carry the halal check fields for the preview card; a
  // tier filter swaps in the inner join, which also drops places below the tier.
  // Only the amenity columns this section shows (same rule as the Values & Amenities filter).
  const amenityColumns = filterItemsForSection(section)
    .map(({ key }) => `${SEARCH_FILTER_KEY_TO_PROVIDER_COLUMN[key as SearchFilterKey]}, `)
    .join('');
  const checkEmbed = minTier ? `, ${TIER_EMBED}` : section === 'food' ? `, ${CHECK_EMBED}` : '';

  // Typed as string: the select-type parser cannot read an interpolated embed.
  const select: string = `provider_id, location_latitude, location_longitude, address_street, address_city, providers!inner(provider_name, listing_type, listing_address, review_status, opening_hours, provider_images, address_street, address_city, category_id, ${amenityColumns}categories!providers_category_id_fkey(name_de, name_en, category_images)${checkEmbed})`;

  let query = supabase
    .from('locations')
    .select(select)
    .not('location_latitude', 'is', null)
    .not('location_longitude', 'is', null)
    .eq('providers.listing_type', section)
    .eq('providers.review_status', reviewStatus ?? 'approved');

  // PO rule (#1323): Food always shows its pin; other sections honour a hidden
  // address on either row (the edit forms write the provider flag). null is the
  // column default (shown), so only an explicit false hides it.
  if (section !== 'food') {
    query = query.not('show_address', 'is', false).not('providers.show_address', 'is', false);
  }

  if (city) {
    query = query.eq('providers.address_city', city);
  }

  for (const filterKey of filters ?? []) {
    query = query.eq(`providers.${SEARCH_FILTER_KEY_TO_PROVIDER_COLUMN[filterKey]}`, true);
  }

  // #982: same tier rules as searchProviders (#939), on the nested embed
  if (minTier === 'gold') {
    query = query
      .eq('providers.food_providers.has_certificate', true)
      // filter(), not not(): the typed not() recurses too deep on a nested path
      .filter('providers.food_providers.certificate_url', 'not.is', null);
  } else if (minTier) {
    query = query.or(TIER_OR_RULES[minTier], { referencedTable: 'providers.food_providers' });
  }

  const { data, error } = await query
    .order('provider_id', { ascending: true })
    .limit(MAP_LOCATIONS_LIMIT)
    .returns<RawLocationRow[]>();

  if (error) {
    throw new Error(error.message);
  }

  return Array.isArray(data) ? data : [];
}
