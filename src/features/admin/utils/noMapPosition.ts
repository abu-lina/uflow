import { isDeliveryOnlyListing } from '@/features/providers/virtualVenue';

export type NoMapPositionReason = 'no_street' | 'not_found';

/** What an admin save did about the map position (#1370); absent when nothing needed a lookup. */
export type SaveGeocodeResult = 'geocoded' | 'not_found' | 'failed';

type OrderedLocation = {
  location_id: string;
  is_primary?: boolean | null;
  created_at?: string | null;
};

/**
 * The one location that gets a looked-up position and stands for the listing (#1370): the primary,
 * else the oldest by created_at, then location_id, so it never depends on the database's row order.
 */
export function pickTargetLocation<T extends OrderedLocation>(
  locations: readonly T[],
): T | undefined {
  return [...locations].sort(
    (a, b) =>
      Number(!!b.is_primary) - Number(!!a.is_primary) ||
      (a.created_at ?? '').localeCompare(b.created_at ?? '') ||
      a.location_id.localeCompare(b.location_id),
  )[0];
}

type MapLocation = {
  is_primary?: boolean | null;
  address_street?: string | null;
  location_latitude?: number | null;
  location_longitude?: number | null;
};

export type MapPositionListing = {
  review_status?: string | null;
  address_street?: string | null;
  locations?: MapLocation[] | null;
};

/**
 * Why an approved listing has no pin (#1370), or null when it has one or needs none. The map reads
 * only locations with both coordinates (map-pins.ts); delivery-only listings have no place to pin.
 */
export function noMapPositionReason(listing: MapPositionListing): NoMapPositionReason | null {
  if (listing.review_status !== 'approved' || isDeliveryOnlyListing(listing)) return null;
  const locations = listing.locations ?? [];
  if (locations.some((l) => l.location_latitude != null && l.location_longitude != null)) {
    return null;
  }
  const hasStreet = [listing.address_street, ...locations.map((l) => l.address_street)].some(
    (street) => street?.trim(),
  );
  return hasStreet ? 'not_found' : 'no_street';
}

type AddressForm = {
  street: string;
  zipCode: string;
  city: string;
  country: string;
  isOnlineBusiness?: boolean;
};

type StoredAddress = {
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  address_country?: string | null;
};

/** The admin save sends the address only when it changed, so an unchanged save never geocodes (#1370). */
/**
 * One normaliser for address values on the client and the server (#1370): '', whitespace-only and
 * null are the same value (imports store ''), and strings compare trimmed.
 */
export const normAddressValue = (v: unknown) => (typeof v === 'string' ? v.trim() : v) || null;

export function addressFieldsToSend(form: AddressForm, stored: StoredAddress) {
  const value = (v: string | undefined) => (form.isOnlineBusiness ? null : v?.trim() || null);
  const next = {
    addressStreet: value(form.street),
    addressZip: value(form.zipCode),
    addressCity: value(form.city),
    addressCountry: value(form.country),
  };
  const changed =
    next.addressStreet !== normAddressValue(stored.address_street) ||
    next.addressZip !== normAddressValue(stored.address_zip) ||
    next.addressCity !== normAddressValue(stored.address_city) ||
    next.addressCountry !== normAddressValue(stored.address_country);
  return changed ? next : {};
}

// The location fields the admin save can write (locationSchema in adminSchemas.ts).
const LOCATION_FIELDS = [
  'location_id',
  'location_name',
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
  'contact_phone',
  'is_primary',
] as const;
type SendableLocation = Partial<Record<(typeof LOCATION_FIELDS)[number], unknown>>;

const sameLocation = (a: SendableLocation, b: SendableLocation) =>
  LOCATION_FIELDS.every((key) => normAddressValue(a[key]) === normAddressValue(b[key]));

/**
 * The locations an admin save sends: only when one changed (#1370), so the route can tell a real
 * location edit from a re-send. An empty list is never sent; the RPC never wipes locations.
 */
export function locationsToSend<T extends SendableLocation>(
  form: T[] | undefined,
  stored: readonly SendableLocation[],
): T[] | undefined {
  if (!form || form.length === 0) return undefined;
  const unchanged =
    form.length === stored.length &&
    form.every((loc) => {
      const match = stored.find((s) => s.location_id === loc.location_id);
      return !!match && sameLocation(loc, match);
    });
  return unchanged ? undefined : form;
}
