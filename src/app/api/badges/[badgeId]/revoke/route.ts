import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { getCallerSession } from '@/lib/supabase/getUserFromCookie';
import { revokeConfirmation } from '@/services/badges';
import { badgeError, badgeErrorFromThrown } from '@/lib/badges/route-errors';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';

/**
 * POST /api/badges/:badgeId/revoke
 * Revoke a badge confirmation (authenticated users only)
 * Rate limited: 50 revocations per hour
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ badgeId: string }> },
) {
  try {
    // 1. Authentication check. The session is the app's own sb-access-token cookie; the SSR client cannot see it.
    const session = await getCallerSession();
    if (!session) return badgeError('UNAUTHENTICATED', 'Please log in first');
    const { user } = session;

    // 2. Rate limiting (50 revocations per hour)
    const identifier = getClientIdentifier(request, user.id);
    const isAllowed = checkRateLimit(identifier, 50, 60 * 60 * 1000, 'badge_revoke');

    if (!isAllowed) {
      return badgeError('RATE_LIMITED', 'Too many requests. Please try again later.');
    }

    // 3. Validate badge ID
    const { badgeId } = await params;

    if (!UUID_RE.test(badgeId ?? '')) {
      return badgeError('BAD_REQUEST', 'Badge ID must be a UUID');
    }

    // 4. Revoke confirmation (pass server client for proper authentication context)
    // As the caller: with the anonymous client RLS would delete nothing.
    const result = await revokeConfirmation(
      badgeId,
      user.id,
      await createSupabaseCallerClient(session.accessToken),
    );

    // 5. Return success response
    return NextResponse.json({
      data: {
        id: badgeId,
        success: result.success,
        trust_level: result.trust_level,
        confirmation_count: result.confirmation_count,
        confirmed: false,
      },
      error: null,
    });
  } catch (error) {
    console.error('[BADGE REVOKE API] Error:', error);

    return badgeErrorFromThrown(error);
  }
}
