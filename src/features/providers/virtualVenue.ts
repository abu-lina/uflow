/**
 * Import text marks delivery-only kitchens; the owner chose this match (#953).
 * Pass every street that could carry the marker (the location's and the provider's).
 */
export function isVirtualVenueStreet(...streets: Array<string | null | undefined>): boolean {
  return streets.some((street) => street?.toLowerCase().includes('virtual venue'));
}
