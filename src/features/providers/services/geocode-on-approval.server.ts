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
}

const ADDRESS_COLUMNS = 'address_street, address_zip, address_city, address_country';

export async function ensureProviderCoordinates(
  providerId: string,
): Promise<EnsureCoordinatesResult> {
  try {
    const admin = getSupabaseAdmin();

    const { data: locData, error: locError } = await admin
      .from('locations')
      .select(`location_id, is_primary, ${ADDRESS_COLUMNS}, location_latitude, location_longitude`)
      .eq('provider_id', providerId);
    if (locError) throw locError;
    const locations = (locData ?? []) as LocationRow[];

    if (locations.some((l) => l.location_latitude != null && l.location_longitude != null)) {
      return 'has_coordinates';
    }

    const target = locations.find((l) => l.is_primary) ?? locations[0];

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

/** The provider's and its locations' addresses, read before an admin save (#1370). Null on a read error. */
export async function readAddressSnapshot(providerId: string): Promise<AddressSnapshot | null> {
  try {
    const admin = getSupabaseAdmin();
    const [loc, prov] = await Promise.all([
      admin
        .from('locations')
        .select(
          `location_id, is_primary, ${ADDRESS_COLUMNS}, location_latitude, location_longitude`,
        )
        .eq('provider_id', providerId),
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

const sameAddress = (a: AddressFields | null | undefined, b: AddressFields | null | undefined) =>
  (['address_street', 'address_zip', 'address_city', 'address_country'] as const).every(
    (key) => (a?.[key] ?? null) === (b?.[key] ?? null),
  );

/**
 * After an admin save (#1370): when the street, postcode, city or country changed, look the map
 * position up at once and store it on the primary location (or a new one). The address changed in
 * this save wins: the location's own, else the provider's. Null when nothing changed. Never throws;
 * a miss or an error keeps the stored coordinates.
 * shortcut: only the primary (or first) location is looked up; geocode others when a listing needs several pins.
 */
export async function geocodeChangedAddress(
  providerId: string,
  before: AddressSnapshot | null,
): Promise<'geocoded' | 'not_found' | null> {
  if (!before) return null;
  const after = await readAddressSnapshot(providerId);
  if (!after) return null;

  const target = after.locations.find((l) => l.is_primary) ?? after.locations[0];
  const targetBefore = before.locations.find((l) => l.location_id === target?.location_id);
  const locationChanged = !!target && !sameAddress(target, targetBefore);
  if (!locationChanged && sameAddress(after.provider, before.provider)) return null;

  const address = locationChanged ? target : after.provider;
  try {
    const coords =
      address && hasEnoughAddress(address)
        ? await geocodeAddress(address, { beforeRequest: acquireNominatimSlot })
        : null;
    if (!coords || !address) {
      logger.warn('geocode_on_save_no_match', { providerId });
      return 'not_found';
    }
    await storeCoordinates(providerId, target, address, coords);
    return 'geocoded';
  } catch (error) {
    logger.warn('geocode_on_save_failed', {
      providerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'not_found';
  }
}
