/**
 * #1121: muslim_owned and verification_method are admin-only (owner decision, 2026-12-17).
 * The admin routes accept moderators and write as the service role, which the DB guard
 * (migration 167) cannot see, so both routes run this one rule before writing.
 */
import { getUserRole } from '@/lib/auth/roles';
import { getSupabaseAdmin } from '@/lib/supabase/admin';

export interface TrustFieldsSent {
  muslimOwned?: boolean;
  verificationMethod?: 'online' | 'onsite' | null;
  /** The listing type the request sets; verification_method is written to that type's table. */
  listingType?: string | null;
}

type Ext = { verification_method: string | null } | null;

/**
 * Returns readable names of the admin-only fields this user would change; empty means the write may go ahead.
 * Unchanged re-sends pass, and so does the system default 'online' over a stored null.
 * Throws NOT_FOUND: for a missing provider (both routes map it to 404).
 */
export async function adminOnlyChanges(
  userId: string,
  providerId: string,
  sent: TrustFieldsSent,
): Promise<string[]> {
  if (sent.muslimOwned === undefined && sent.verificationMethod === undefined) return [];
  // Role from public.users, never JWT metadata.
  if ((await getUserRole(userId)) === 'admin') return [];

  const { data, error } = await getSupabaseAdmin()
    .from('providers')
    .select(
      'listing_type, muslim_owned, food_providers(verification_method), store_providers(verification_method)',
    )
    .eq('provider_id', providerId)
    .maybeSingle<{
      listing_type: string | null;
      muslim_owned: boolean | null;
      food_providers: Ext | Ext[];
      store_providers: Ext | Ext[];
    }>();
  if (error) throw new Error(`Failed to load provider: ${error.message}`);
  if (!data) throw new Error('NOT_FOUND: Provider not found');

  const changed: string[] = [];
  // The forms send `muslim_owned ?? false`, so a stored null reads as false.
  if (sent.muslimOwned !== undefined && sent.muslimOwned !== (data.muslim_owned ?? false)) {
    changed.push('Muslim-owned');
  }
  const type = sent.listingType !== undefined ? sent.listingType : data.listing_type;
  // Only food and store listings have a verification_method; for other types nothing is written.
  if (sent.verificationMethod !== undefined && (type === 'food' || type === 'store')) {
    const ext = type === 'food' ? data.food_providers : data.store_providers;
    const stored = [ext].flat()[0]?.verification_method ?? null;
    const isDefault = stored === null && sent.verificationMethod === 'online';
    if (sent.verificationMethod !== stored && !isDefault) changed.push('verification method');
  }
  return changed;
}
