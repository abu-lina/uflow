/**
 * Import text marks delivery-only kitchens; the owner chose this match (#953).
 * Pass every street that could carry the marker (the location's and the provider's).
 */
export function isVirtualVenueStreet(...streets: Array<string | null | undefined>): boolean {
  return streets.some((street) => street?.toLowerCase().includes('virtual venue'));
}

type ListingStreets = {
  address_street?: string | null;
  locations?: Array<{ is_primary?: boolean | null; address_street?: string | null }> | null;
};

/** Delivery only for a whole listing: the provider's street or its primary location's, as on the card (#1369). */
export function isDeliveryOnlyListing({ address_street, locations }: ListingStreets): boolean {
  const primary = locations?.find((l) => l.is_primary) ?? locations?.[0];
  return isVirtualVenueStreet(address_street, primary?.address_street);
}
