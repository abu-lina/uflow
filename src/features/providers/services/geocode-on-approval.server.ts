import 'server-only';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  buildPrimaryLocationRow,
  geocodeAddress,
  hasEnoughAddress,
  type AddressFields,
} from '@/lib/geocoding/nominatim';
import { acquireNominatimSlot } from '@/lib/geocoding/nominatim.server';
import { logger } from '@/lib/logging/structuredLogger';
import {
  normAddressValue,
  pickTargetLocation,
  type SaveGeocodeResult,
} from '@/features/admin/utils/noMapPosition';

/**
 * Give a freshly approved provider map coordinates (#756). The map reads only
 * `locations` rows with latitude and longitude, so a provider without them is
 * list-only. Best effort: this never throws, because approval must not fail
 * on a geocoder problem.
 */

export type EnsureCoordinatesResult = 'has_coordinates' | 'geocoded' | 'no_address' | 'failed';

interface LocationRow extends AddressFields {
  location_id: string;
  is_primary: boolean | null;
  location_latitude: number | null;
  location_longitude: number | null;
  created_at?: string | null;
}

const ADDRESS_COLUMNS = 'address_street, address_zip, address_city, address_country';
const LOCATION_COLUMNS = `location_id, is_primary, ${ADDRESS_COLUMNS}, location_latitude, location_longitude, created_at`;

const hasCoordinates = (l: LocationRow) =>
  l.location_latitude != null && l.location_longitude != null;

export async function ensureProviderCoordinates(
  providerId: string,
): Promise<EnsureCoordinatesResult> {
  try {
    const admin = getSupabaseAdmin();

    const { data: locData, error: locError } = await admin
      .from('locations')
      .select(LOCATION_COLUMNS)
      .eq('provider_id', providerId);
    if (locError) throw locError;
    const locations = (locData ?? []) as LocationRow[];

    if (locations.some(hasCoordinates)) {
      return 'has_coordinates';
    }

    const target = pickTargetLocation(locations);

    let address: AddressFields | null = target && hasEnoughAddress(target) ? target : null;
    if (!address) {
      const { data: provider, error: provError } = await admin
        .from('providers')
        .select(ADDRESS_COLUMNS)
        .eq('provider_id', providerId)
        .maybeSingle();
      if (provError) throw provError;
      address = (provider as AddressFields | null) ?? null;
    }

    if (!address || !hasEnoughAddress(address)) {
      logger.warn('geocode_on_approval_no_address', { providerId });
      return 'no_address';
    }

    const coords = await geocodeAddress(address, { beforeRequest: acquireNominatimSlot });
    if (!coords) {
      logger.warn('geocode_on_approval_no_match', { providerId });
      return 'failed';
    }

    await storeCoordinates(providerId, target, address, coords);
    return 'geocoded';
  } catch (error) {
    logger.warn('geocode_on_approval_failed', {
      providerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}

async function storeCoordinates(
  providerId: string,
  target: LocationRow | undefined,
  address: AddressFields,
  coords: { lat: number; lon: number },
): Promise<void> {
  const admin = getSupabaseAdmin();
  if (target) {
    const { error } = await admin
      .from('locations')
      .update({ location_latitude: coords.lat, location_longitude: coords.lon })
      .eq('location_id', target.location_id);
    if (error) throw error;
    return;
  }
  const { error } = await admin
    .from('locations')
    .insert(buildPrimaryLocationRow(providerId, address, coords));
  if (error?.code === '23505') {
    // A primary row appeared since the read (create flow, admin edit):
    // fill its coordinates instead of failing, unless it already has them.
    const { error: raceError } = await admin
      .from('locations')
      .update({ location_latitude: coords.lat, location_longitude: coords.lon })
      .eq('provider_id', providerId)
      .eq('is_primary', true)
      .is('location_latitude', null);
    if (raceError) throw raceError;
  } else if (error) {
    throw error;
  }
}

export interface AddressSnapshot {
  provider: AddressFields | null;
  locations: LocationRow[];
}

/** The provider's and its locations' addresses (#1370), read before and after an admin save. Null on a read error. */
export async function readAddressSnapshot(providerId: string): Promise<AddressSnapshot | null> {
  try {
    const admin = getSupabaseAdmin();
    const [loc, prov] = await Promise.all([
      admin.from('locations').select(LOCATION_COLUMNS).eq('provider_id', providerId),
      admin.from('providers').select(ADDRESS_COLUMNS).eq('provider_id', providerId).maybeSingle(),
    ]);
    if (loc.error) throw loc.error;
    if (prov.error) throw prov.error;
    return {
      locations: (loc.data ?? []) as LocationRow[],
      provider: (prov.data as AddressFields | null) ?? null,
    };
  } catch (error) {
    logger.warn('geocode_on_save_read_failed', {
      providerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Geocoder calls one admin save may make (#1370); Nominatim allows one per second. */
const MAX_LOOKUPS_PER_SAVE = 5;

const ADDRESS_KEYS = ['address_street', 'address_zip', 'address_city', 'address_country'] as const;
// Country is left out when comparing a location with the listing: a new location row defaults it to
// 'DE' while the listing may hold null.
const STREET_ZIP_CITY = ['address_street', 'address_zip', 'address_city'] as const;

// A null listing country leaves the location's country as it is.
const pickAddress = (a: AddressFields): Partial<AddressFields> => ({
  address_street: a.address_street,
  address_zip: a.address_zip,
  address_city: a.address_city,
  ...(a.address_country ? { address_country: a.address_country } : {}),
});

const sameAddress = (
  a: AddressFields | null | undefined,
  b: AddressFields | null | undefined,
  keys: readonly (typeof ADDRESS_KEYS)[number][] = ADDRESS_KEYS,
) => keys.every((key) => normAddressValue(a?.[key]) === normAddressValue(b?.[key]));

const isBlank = (a: AddressFields | null | undefined) =>
  !a || (!a.address_street && !a.address_zip && !a.address_city);

/**
 * After an admin save (#1370), owner rule: only an address change ever touches a pin.
 * - A location whose address changed in this save (locations editor, or a new location) has its
 *   coordinates cleared and its new address looked up.
 * - This save changed the listing address (to one with a street and a city): the mirror target
 *   (the only location, or the target that matched the old listing address), unless its own address
 *   was edited in this save, takes the new address, its coordinates are cleared, then the lookup
 *   runs. With no location, a found address creates a primary one.
 * - Every other location without coordinates and with a street and a city is looked up with its
 *   own address (a listing with no location: with the listing address), so "try again" works. A
 *   pin is never looked up, moved or overwritten by a save that changed no address.
 * A miss or an outage leaves a location pinless: the listing is on the No map position list, a
 * plain re-save retries and approval geocodes the new street.
 * `before` is the pre-save read: null when the request sent no address or locations, or when the
 * read failed. After a failed read nothing is looked up (we can't tell what changed); the save warns
 * when it sent locations, or a listing address the target does not show.
 * At most MAX_LOOKUPS_PER_SAVE lookups run per save; the rest stay pinless until a later save.
 * Null when nothing needed a lookup; 'failed' when a read, the geocoder or a write failed;
 * 'not_found' when any lookup missed. Never throws.
 */
export async function syncMapPosition(
  providerId: string,
  before: AddressSnapshot | null,
  request: { addressSent: boolean; locationsSent: boolean },
): Promise<SaveGeocodeResult | null> {
  const after = await readAddressSnapshot(providerId);
  if (!after) return request.addressSent || request.locationsSent ? 'failed' : null;

  const listing = after.provider;
  const target = pickTargetLocation(after.locations);

  if (!before && (request.addressSent || request.locationsSent)) {
    const unknownChange =
      request.locationsSent || !target || !sameAddress(target, listing, STREET_ZIP_CITY);
    return unknownChange ? 'failed' : null;
  }

  const locationBefore = (l: LocationRow) =>
    before?.locations.find((b) => b.location_id === l.location_id);
  const edited = before
    ? after.locations.filter((l) => !isBlank(l) && !sameAddress(l, locationBefore(l)))
    : [];
  const listingChanged = !!before && !sameAddress(before.provider, listing);
  const targetEdited = !!target && edited.includes(target);
  const mirrorTarget =
    !target ||
    after.locations.length === 1 ||
    (!!before && sameAddress(locationBefore(target), before.provider, STREET_ZIP_CITY));
  // Never blank a location's street or postcode with a listing address that lacks them.
  const copyable = !!listing?.address_street?.trim() && !!listing.address_city?.trim();

  const results: SaveGeocodeResult[] = [];
  // At most MAX_LOOKUPS_PER_SAVE geocoder calls per save; a location over the budget is left
  // pinless (its pin is still cleared when its address changed) and is looked up on a later save.
  let lookups = 0;
  const lookUpWithinBudget = (location: LocationRow | undefined, address: AddressFields) => {
    if (lookups >= MAX_LOOKUPS_PER_SAVE) return Promise.resolve(null);
    lookups += 1;
    return lookUp(providerId, location, address);
  };
  const attempt = async (run: () => Promise<SaveGeocodeResult | null>) => {
    try {
      const result = await run();
      if (result) results.push(result);
    } catch (error) {
      logger.warn('geocode_on_save_failed', {
        providerId,
        error: error instanceof Error ? error.message : String(error),
      });
      results.push('failed');
    }
  };

  for (const location of edited) {
    await attempt(async () => {
      await clearPin(location.location_id);
      return lookUpWithinBudget(location, location);
    });
  }

  const handled = new Set(edited.map((l) => l.location_id));
  if (listingChanged && mirrorTarget && !targetEdited && copyable && listing) {
    if (target) handled.add(target.location_id);
    await attempt(async () => {
      if (target) await clearPin(target.location_id, listing);
      return lookUpWithinBudget(target, listing);
    });
  } else if (!target && !isBlank(listing) && listing) {
    await attempt(() => lookUpWithinBudget(undefined, listing));
  }

  // Every other location without a pin and with a street and a city is retried, so "try again"
  // works for any location, not only the target.
  for (const location of after.locations) {
    if (handled.has(location.location_id) || hasCoordinates(location)) continue;
    if (!location.address_street?.trim() || !location.address_city?.trim()) continue;
    if (lookups >= MAX_LOOKUPS_PER_SAVE) break;
    await attempt(() => lookUpWithinBudget(location, location));
  }

  if (results.includes('failed')) return 'failed';
  if (results.includes('not_found')) return 'not_found';
  return results.length > 0 ? 'geocoded' : null;
}

/** Clears a location's coordinates, optionally writing a new address with it; throws on error. */
async function clearPin(locationId: string, address?: AddressFields): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from('locations')
    .update({
      ...(address ? pickAddress(address) : {}),
      location_latitude: null,
      location_longitude: null,
    })
    .eq('location_id', locationId);
  if (error) throw error;
}

/** One lookup for syncMapPosition; throws on a geocoder or write error. */
async function lookUp(
  providerId: string,
  target: LocationRow | undefined,
  address: AddressFields,
): Promise<SaveGeocodeResult> {
  const coords = hasEnoughAddress(address)
    ? await geocodeAddress(address, { beforeRequest: acquireNominatimSlot })
    : null;
  if (!coords) {
    logger.warn('geocode_on_save_no_match', { providerId });
    return 'not_found';
  }
  await storeCoordinates(providerId, target, address, coords);
  return 'geocoded';
}
