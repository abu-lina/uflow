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
  // #1370: the location follows the listing, so it takes the new address with its position.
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

/** The provider's and its locations' addresses, read before an admin save (#1370). Null on a read error. */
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

type SentLocation = Partial<AddressFields> & { location_id: string };

/**
 * Whether the locations an admin save sends change any stored address (#1370). Mirrors
 * admin_update_provider: an empty or missing address field keeps the stored value, and a location id
 * not stored yet is a new location.
 */
export function sentLocationsChangeAddress(
  before: AddressSnapshot,
  sent: readonly SentLocation[] | undefined,
): boolean {
  return (sent ?? []).some((loc) => {
    const stored = before.locations.find((l) => l.location_id === loc.location_id);
    if (!stored) return ADDRESS_KEYS.some((key) => !!loc[key]);
    return ADDRESS_KEYS.some((key) => !!loc[key] && loc[key] !== stored[key]);
  });
}

/**
 * After an admin save (#1370): when the street, postcode, city or country changed, look the map
 * position up at once.
 * - A changed location address is looked up on that location.
 * - A changed listing address is looked up on the target location (pickTargetLocation) when it
 *   follows the listing: it has no coordinates, it is the only location, or it mirrored the old
 *   listing address. With no location, a primary one is created. A location with coordinates and
 *   its own address among several keeps its pin.
 * - A following location without coordinates takes the saved address even when the lookup misses,
 *   so the next corrected save is looked up too. A miss never touches coordinates. (A geocoder
 *   outage writes nothing; the location still has no coordinates, so it follows on the next save.)
 * Null when there is nothing to look up; 'failed' when a read, the geocoder or a write failed.
 * Never throws.
 * shortcut: only the target location is looked up; geocode others when a listing needs several pins.
 */
export async function geocodeChangedAddress(
  providerId: string,
  before: AddressSnapshot | null,
): Promise<SaveGeocodeResult | null> {
  if (!before) return 'failed';
  const after = await readAddressSnapshot(providerId);
  if (!after) return 'failed';

  const target = pickTargetLocation(after.locations);
  const targetBefore = before.locations.find((l) => l.location_id === target?.location_id);
  const locationChanged = !!target && !sameAddress(target, targetBefore);
  if (!locationChanged && sameAddress(after.provider, before.provider)) return null;

  const follows =
    !locationChanged &&
    (!target ||
      !hasCoordinates(target) ||
      // The only location is the listing's place, so it follows even with its own street and pin.
      after.locations.length === 1 ||
      sameAddress(targetBefore, before.provider, STREET_ZIP_CITY));
  if (!locationChanged && !follows) return null;

  const address = locationChanged ? target : after.provider;
  // A cleared address (switched to online business) has nothing to look up and nothing to warn about.
  if (!address || (!address.address_street && !address.address_zip && !address.address_city)) {
    return null;
  }
  try {
    const coords = hasEnoughAddress(address)
      ? await geocodeAddress(address, { beforeRequest: acquireNominatimSlot })
      : null;
    if (!coords) {
      // A following location without coordinates still takes the saved address, so the next
      // corrected save is looked up too (a found address is written with its position below).
      if (follows && target && !hasCoordinates(target)) {
        const { error } = await getSupabaseAdmin()
          .from('locations')
          .update(pickAddress(address))
          .eq('location_id', target.location_id);
        if (error) throw error;
      }
      logger.warn('geocode_on_save_no_match', { providerId });
      return 'not_found';
    }
    await storeCoordinates(providerId, target, address, coords, follows);
    return 'geocoded';
  } catch (error) {
    logger.warn('geocode_on_save_failed', {
      providerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}
