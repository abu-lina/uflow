import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

import { isEndorsableKey, type EndorsableBadgeKey } from '@/lib/badges/endorsable';

/** The provider or badge type is not open to confirmation (missing, not approved, item not ticked). */
export class EndorseUnavailable extends Error {}

export interface EndorseResult {
  id: string;
  trust_level: string;
  confirmation_count: number;
}

interface Args {
  providerId: string;
  badgeKey: EndorsableBadgeKey;
  userId: string;
  /** The signed-in user's client: the confirmation is inserted with it so RLS and the eligibility trigger apply. */
  userClient: SupabaseClient;
  /** Service role: only reads gating facts and creates the empty (self-declared) badge row. */
  adminClient: SupabaseClient;
}

/**
 * Confirm one of the five endorsable amenities. The provider_badges row does not exist until the first
 * confirmation, so find-or-create it first. The unique partial index (provider_id, badge_type_id) makes the
 * create race-safe: the loser of two first confirmations gets 23505 and reads the winner's row (ON CONFLICT cannot
 * name that partial index through PostgREST).
 */
export async function confirmEndorsableBadge({
  providerId,
  badgeKey,
  userId,
  userClient,
  adminClient,
}: Args): Promise<EndorseResult> {
  // The route checks this too; this function holds the service role, so it does not trust its caller.
  if (!isEndorsableKey(badgeKey)) throw new EndorseUnavailable();

  // The badge type says which providers boolean it mirrors; the allow-list of keys is the only rule kept in code.
  const { data: type, error: typeError } = await adminClient
    .from('badge_types')
    .select('id, provider_column_name')
    .eq('badge_key', badgeKey)
    .eq('is_active', true)
    .maybeSingle<{ id: string; provider_column_name: string | null }>();
  if (typeError) throw typeError;
  const column = type?.provider_column_name;
  // The column name goes into a select list, so it must be a plain identifier even though it comes from our table.
  if (!type || !column || !/^[a-z][a-z0-9_]*$/.test(column)) throw new EndorseUnavailable();

  const { data: provider, error: providerError } = await adminClient
    .from('providers')
    .select(`review_status, provider_owner_id, user_created_id, ${column}`)
    .eq('provider_id', providerId)
    .maybeSingle<Record<string, unknown>>();
  if (providerError) throw providerError;
  if (!provider || provider.review_status !== 'approved' || provider[column] !== true) {
    throw new EndorseUnavailable();
  }

  // Same two columns the database treats as the owner. Checked here too so a refused owner does not leave an
  // empty badge row behind; the insert trigger (42501) stays the real guard.
  if (provider.provider_owner_id === userId || provider.user_created_id === userId) {
    throw Object.assign(new Error('Owners cannot endorse their own listing'), { code: '42501' });
  }

  const findBadge = async () => {
    const { data, error } = await adminClient
      .from('provider_badges')
      .select('id')
      .eq('provider_id', providerId)
      .eq('badge_type_id', type.id)
      .maybeSingle<{ id: string }>();
    if (error) throw error;
    return data;
  };

  let badge = await findBadge();
  if (!badge) {
    const { data: created, error: createError } = await adminClient
      .from('provider_badges')
      .insert({
        provider_id: providerId,
        badge_type_id: type.id,
        trust_level: 'SELF_DECLARED',
        confirmation_count: 0,
      })
      .select('id')
      .single<{ id: string }>();
    if (createError) {
      if (createError.code !== '23505') throw createError;
      badge = await findBadge();
      if (!badge) throw createError;
    } else {
      badge = created;
    }
  }

  const { error: insertError } = await userClient
    .from('badge_confirmations')
    .insert({ provider_badge_id: badge.id, user_id: userId });
  // 23505: this user already confirmed; report the current state instead of failing.
  if (insertError && insertError.code !== '23505') throw insertError;

  const { data: current, error: readError } = await userClient
    .from('provider_badges')
    .select('id, trust_level, confirmation_count')
    .eq('id', badge.id)
    .single<EndorseResult>();
  if (readError) throw readError;
  return current;
}
