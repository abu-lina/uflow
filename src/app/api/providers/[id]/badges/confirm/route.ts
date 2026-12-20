import { NextRequest, NextResponse } from 'next/server';

import { getEndorseEligibility, type EndorseUser } from '@/lib/badges/endorse-eligibility';
import { isEndorsableKey } from '@/lib/badges/endorsable';
import { confirmEndorsableBadge } from '@/lib/badges/confirm-endorsable';
import { badgeError, badgeErrorFromThrown } from '@/lib/badges/route-errors';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { getCallerSession } from '@/lib/supabase/getUserFromCookie';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/providers/:id/badges/confirm  { badgeKey }
 * Confirm one of the five endorsable amenities of a provider (signed-in users). Creates the badge row on the
 * first confirmation. Rate limited: 50 per hour.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    // The session is the app's own sb-access-token cookie; the SSR client cannot see it (see supabase/server.ts).
    const session = await getCallerSession();
    if (!session) return badgeError('UNAUTHENTICATED', 'Please log in first');
    const { user } = session;

    // Fast, friendly pre-check; the database trigger is the real guard.
    if (!getEndorseEligibility(user as EndorseUser).ok) {
      return badgeError('INELIGIBLE_ACCOUNT', 'Your account cannot endorse badges yet');
    }

    if (
      !checkRateLimit(getClientIdentifier(request, user.id), 50, 60 * 60 * 1000, 'badge_confirm')
    ) {
      return badgeError('RATE_LIMITED', 'Too many requests. Please try again later.');
    }

    const { id } = await params;
    const body: unknown = await request.json().catch(() => null);
    const badgeKey =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { badgeKey?: unknown }).badgeKey
        : undefined;
    if (!UUID_RE.test(id) || !isEndorsableKey(badgeKey)) {
      return badgeError(
        'BAD_REQUEST',
        'A provider id and one of the endorsable badge keys are required',
      );
    }

    const result = await confirmEndorsableBadge({
      providerId: id,
      badgeKey,
      userId: user.id,
      // The user's own token, so RLS and the eligibility trigger decide as them.
      userClient: await createSupabaseCallerClient(session.accessToken),
      adminClient: getSupabaseAdmin(),
    });

    return NextResponse.json({
      data: {
        id: result.id,
        trust_level: result.trust_level,
        confirmed: true,
        confirmation_count: result.confirmation_count,
      },
      error: null,
    });
  } catch (error) {
    console.error('[PROVIDER BADGE CONFIRM API] Error:', error);
    return badgeErrorFromThrown(error);
  }
}
