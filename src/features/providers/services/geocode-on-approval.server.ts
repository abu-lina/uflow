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
import { pickTargetLocation, type SaveGeocodeResult } from '@/features/admin/utils/noMapPosition';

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
  // #1370: a location with coordinates that follows the listing takes its address with the new pin.
  moveLocationAddress = false,
): Promise<void> {
  const admin = getSupabaseAdmin();
  if (target) {
    const { error } = await admin
      .from('locations')
      .update({
        ...(moveLocationAddress ? pickAddress(address) : {}),
        location_latitude: coords.lat,
        location_longitude: coords.lon,
      })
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
) => keys.every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));

const isBlank = (a: AddressFields | null | undefined) =>
  !a || (!a.address_street && !a.address_zip && !a.address_city);

/**
 * After every admin save (#1370): bring the map position to the desired state, not only when this
 * save changed an address, so "try again" after a failure works with a plain re-save.
 * - A location address changed in this save (locations editor) is looked up on that location.
 * - Otherwise the target location (pickTargetLocation) follows the listing address when it has no
 *   coordinates, is the only location, or mirrored the listing address before this save; with no
 *   location, a primary one is created. It is looked up when it has no coordinates or its street,
 *   postcode or city differs from the listing's saved address. An in-sync location with
 *   coordinates, and a location with its own address and coordinates among several, are left alone.
 * - A following location without coordinates takes the listing address before the lookup, so a
 *   miss, an outage or a failed write never leaves the old street for approval to geocode. A
 *   location with coordinates keeps address and pin together until a lookup succeeds.
 * `before` is the pre-save read (null when the request sent no address or locations, or the read
 * failed). Null when nothing needed a lookup; 'failed' when a read, the geocoder or a write failed.
 * Never throws.
 * shortcut: a multi-location target with coordinates that mirrored the old listing address is only
 * matched in the save that changes it; after a failed lookup there, fix it in the locations editor.
 * shortcut: only the target location is looked up; geocode others when a listing needs several pins.
 */
export async function syncMapPosition(
  providerId: string,
  before: AddressSnapshot | null,
  request: { addressSent: boolean; locationsSent: boolean },
): Promise<SaveGeocodeResult | null> {
  const after = await readAddressSnapshot(providerId);
  if (!after) return request.addressSent || request.locationsSent ? 'failed' : null;
  // The form sends locations only when one changed; without the pre-save read we can't tell
  // whether an address among them changed, so say so instead of skipping silently.
  const unknownLocationChange = request.locationsSent && !before;

  const target = pickTargetLocation(after.locations);
  const targetBefore = before?.locations.find((l) => l.location_id === target?.location_id);
  const locationChanged = !!before && !!target && !sameAddress(target, targetBefore);

  try {
    if (locationChanged) {
      if (isBlank(target)) return null;
      const coords = hasEnoughAddress(target)
        ? await geocodeAddress(target, { beforeRequest: acquireNominatimSlot })
        : null;
      if (!coords) return 'not_found';
      await storeCoordinates(providerId, target, target, coords);
      return 'geocoded';
    }

    const listing = after.provider;
    const follows =
      !target ||
      !hasCoordinates(target) ||
      // The only location is the listing's place, so it follows even with its own street and pin.
      after.locations.length === 1 ||
      (!!before && sameAddress(targetBefore, before.provider, STREET_ZIP_CITY));
    const inSync =
      !!target && hasCoordinates(target) && sameAddress(target, listing, STREET_ZIP_CITY);
    // A cleared address (online business) has nothing to look up and nothing to warn about.
    if (!follows || inSync || isBlank(listing) || !listing) {
      return unknownLocationChange ? 'failed' : null;
    }

    if (target && !hasCoordinates(target) && !sameAddress(target, listing, STREET_ZIP_CITY)) {
      const { error } = await getSupabaseAdmin()
        .from('locations')
        .update(pickAddress(listing))
        .eq('location_id', target.location_id);
      if (error) throw error;
    }
    const coords = hasEnoughAddress(listing)
      ? await geocodeAddress(listing, { beforeRequest: acquireNominatimSlot })
      : null;
    if (!coords) {
      logger.warn('geocode_on_save_no_match', { providerId });
      return 'not_found';
    }
    // The address moves with the pin only where it was not copied above.
    await storeCoordinates(providerId, target, listing, coords, !!target && hasCoordinates(target));
    return 'geocoded';
  } catch (error) {
    logger.warn('geocode_on_save_failed', {
      providerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}
