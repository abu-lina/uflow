import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { confirmBadge } from '@/services/badges';
import { badgeError, badgeErrorFromThrown } from '@/lib/badges/route-errors';
import { getEndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';

/**
 * POST /api/badges/:badgeId/confirm
 * Confirm a badge (authenticated users only)
 * Rate limited: 50 confirmations per hour
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ badgeId: string }> },
) {
  try {
    // 1. Authentication check
    const supabase = createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return badgeError('UNAUTHENTICATED', 'Please log in first');
    }

    // Fast, friendly pre-check; the database trigger is the real guard.
    if (!getEndorseEligibility(user).ok) {
      return badgeError('INELIGIBLE_ACCOUNT', 'Your account cannot endorse badges yet');
    }

    // 2. Rate limiting (50 confirmations per hour)
    const identifier = getClientIdentifier(request, user.id);
    const isAllowed = checkRateLimit(identifier, 50, 60 * 60 * 1000, 'badge_confirm');

    if (!isAllowed) {
      return badgeError('RATE_LIMITED', 'Too many requests. Please try again later.');
    }

    // 3. Validate badge ID
    const { badgeId } = await params;

    if (!UUID_RE.test(badgeId ?? '')) {
      return badgeError('BAD_REQUEST', 'Badge ID must be a UUID');
    }

    // 4. Confirm badge (pass server client for proper authentication context)
    const result = await confirmBadge(badgeId, user.id, supabase);

    // 5. Return success response
    return NextResponse.json({
      data: {
        id: badgeId,
        trust_level: result.trust_level,
        confirmation_count: result.confirmation_count,
        confirmed: true,
        already_confirmed: result.already_confirmed,
      },
      error: null,
    });
  } catch (error) {
    console.error('[BADGE CONFIRM API] Error:', error);

    return badgeErrorFromThrown(error);
  }
}
