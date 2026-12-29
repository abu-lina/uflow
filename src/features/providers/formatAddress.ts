/**
 * The ProviderCard address rule, in one place: street, zip and city are joined from what exists,
 * and without a city there is no address at all (an empty string). Callers fall back to the next
 * address (the provider's) or a label when it is empty.
 */
export function formatAddress(
  street?: string | null,
  zip?: string | null,
  city?: string | null,
): string {
  if (street && zip && city) return `${street}, ${zip} ${city}`;
  if (street && city) return `${street}, ${city}`;
  if (zip && city) return `${zip} ${city}`;
  if (city) return city;
  return '';
}
