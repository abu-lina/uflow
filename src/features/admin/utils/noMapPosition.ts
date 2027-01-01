import { isDeliveryOnlyListing } from '@/features/providers/virtualVenue';

export type NoMapPositionReason = 'no_street' | 'not_found';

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
export function addressFieldsToSend(form: AddressForm, stored: StoredAddress) {
  const value = (v: string) => (form.isOnlineBusiness ? null : v || null);
  const next = {
    addressStreet: value(form.street),
    addressZip: value(form.zipCode),
    addressCity: value(form.city),
    addressCountry: value(form.country),
  };
  const changed =
    next.addressStreet !== (stored.address_street ?? null) ||
    next.addressZip !== (stored.address_zip ?? null) ||
    next.addressCity !== (stored.address_city ?? null) ||
    next.addressCountry !== (stored.address_country ?? null);
  return changed ? next : {};
}
