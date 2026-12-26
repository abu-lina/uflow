/**
 * Readable listing addresses (#921): `/p/<address>` for restaurants and stores, `/community-services/<address>`
 * for community services. The database makes and guards them (migration 175); this module only checks shapes
 * and builds paths. Edge-safe: the middleware imports it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

/** Same rule as the providers_listing_address_format CHECK in migration 175. */
const ADDRESS_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LISTING_ADDRESS_MAX = 100;

/** UUID shape (any case). The single definition; route-guard's isProviderUuid is this. */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** A stored address: lowercase, the exact CHECK shape. */
export function isListingAddress(value: string): boolean {
  return value.length <= LISTING_ADDRESS_MAX && ADDRESS_RE.test(value) && !UUID_RE.test(value);
}

/**
 * A URL segment that may name an address: the address shape in any ASCII case (the RPC matches case-insensitively).
 * ASCII-only on purpose: String#toLowerCase folds e.g. the Kelvin sign to 'k', which must 404 without a lookup.
 */
export function isListingAddressKey(value: string): boolean {
  return /^[A-Za-z0-9-]*$/.test(value) && isListingAddress(value.toLowerCase());
}

/** Listing types the sitemap lists (PO decision 2026-12-26): restaurants and community services; stores and any
 *  other type stay out, whatever SECTION_META says. */
export const SITEMAP_LISTING_TYPES: readonly string[] = ['food', 'ummah'];

export function listingPrefix(listingType: string | null | undefined): string {
  return listingType === 'ummah' ? '/community-services/' : '/p/';
}

export function listingPath(listingType: string | null | undefined, address: string): string {
  return `${listingPrefix(listingType)}${address}`;
}

/** A page key (address or ID) -> the listing's ID. Approved listings only, like the middleware. */
export async function resolveListingId(
  client: SupabaseClient,
  key: string,
): Promise<string | null> {
  if (UUID_RE.test(key)) return key;
  if (!isListingAddressKey(key)) return null;
  const { data } = await client.rpc('resolve_listing_address', { p_key: key });
  return (data as { provider_id: string }[] | null)?.[0]?.provider_id ?? null;
}
