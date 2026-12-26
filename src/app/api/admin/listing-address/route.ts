import { NextResponse } from 'next/server';
import { z } from 'zod';

import { isAdmin } from '@/lib/auth/roles';
import { logAdminAction, getClientIp, getUserAgent } from '@/lib/audit/adminAudit';
import { isListingAddress } from '@/lib/listing-address';
import { isProviderUuid } from '@/lib/route-guard';
import { getCallerSession } from '@/lib/supabase/getUserFromCookie';
import { createSupabaseCallerClient } from '@/lib/supabase/server';

const bodySchema = z.object({
  providerId: z.string().refine(isProviderUuid),
  listingAddress: z.string(),
});

/** Postgres refusals from migration 175, passed to the dashboard field as `code` (fixed text, no DB detail). */
const DB_REFUSALS: Record<string, [number, string]> = {
  '23505': [409, 'This address is in use or was used before'],
  '23514': [400, 'Use only lowercase letters, numbers and hyphens (max 100)'],
  '42501': [403, 'Only admins can change the address'],
};

function refuse(status: number, error: string, code?: string) {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
}

/**
 * PATCH /api/admin/listing-address  { providerId, listingAddress }
 * Change an approved listing's readable address (#1277). Admins only: moderators and owners are refused here,
 * before the database. The write runs with the admin's own token, so the 175 guard (admin-only, every address
 * reserved forever) checks it a second time.
 */
export async function PATCH(request: Request) {
  const session = await getCallerSession();
  if (!session) return refuse(401, 'Unauthorized');
  if (!(await isAdmin(session.user.id))) {
    return refuse(403, 'Only admins can change the address', '42501');
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, 'Invalid request body');
  const { providerId, listingAddress } = parsed.data;
  if (!isListingAddress(listingAddress)) {
    return refuse(400, 'Use only lowercase letters, numbers and hyphens (max 100)', '23514');
  }

  const supabase = await createSupabaseCallerClient(session.accessToken);
  const { data, error } = await supabase
    .from('providers')
    .update({ listing_address: listingAddress })
    .eq('provider_id', providerId)
    // Only a listing that already has one: an address is first given at approval, never here.
    .not('listing_address', 'is', null)
    .select('listing_address, listing_type')
    .single();

  if (error) {
    if (error.code === 'PGRST116') return refuse(404, 'Listing not found or has no address yet');
    const refusal = DB_REFUSALS[error.code];
    if (refusal) return refuse(refusal[0], refusal[1], error.code);
    return refuse(500, "Couldn't save the address");
  }

  await logAdminAction(
    session.user.id,
    'listing_address_change',
    'provider',
    providerId,
    { listingAddress },
    { ipAddress: getClientIp(request), userAgent: getUserAgent(request) },
  );

  return NextResponse.json({ data });
}
