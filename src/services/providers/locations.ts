import type { SupabaseClient } from '@supabase/supabase-js';

export type ProviderAddress = {
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  address_country?: string | null;
};

/**
 * #1019: copy the saved provider address onto its primary `locations` row, so
 * the detail header (which prefers the location) doesn't fall out of step.
 * Only keys present in `address` are written. Best-effort: the provider row is
 * already saved and the header falls back to it, so a failure is logged, not thrown.
 */
export async function syncPrimaryLocationAddress(
  client: SupabaseClient,
  providerId: string,
  address: ProviderAddress,
): Promise<void> {
  const update = Object.fromEntries(Object.entries(address).filter(([, v]) => v !== undefined));
  if (Object.keys(update).length === 0) return;

  const { error } = await client
    .from('locations')
    .update(update)
    .eq('provider_id', providerId)
    .eq('is_primary', true);
  if (error) console.error('syncPrimaryLocationAddress failed:', providerId, error);
}
