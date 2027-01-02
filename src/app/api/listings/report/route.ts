import { NextRequest, NextResponse } from 'next/server';

import {
  REPORT_LISTING_TYPES,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  noteLength,
} from '@/constants/listingReports';
import { isUuid } from '@/lib/listing-address';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { getCallerSession } from '@/lib/supabase/getUserFromCookie';

const fail = (code: string, status: number) => NextResponse.json({ code }, { status });

// report_listing's documented error codes (migration 182), plus PostgREST's expired-token code.
const DB_ERRORS: Record<string, [string, number]> = {
  '42501': ['UNAUTHENTICATED', 401],
  '22023': ['BAD_REQUEST', 400],
  P0002: ['NOT_FOUND', 404],
  // PostgREST: the caller's JWT expired between the session check and the call (PGRST303 from v14).
  PGRST301: ['UNAUTHENTICATED', 401],
  PGRST303: ['UNAUTHENTICATED', 401],
  // #1389: the account does not meet the badge rule (verified email, 7+ days, not banned or deleted).
  UF001: ['INELIGIBLE_ACCOUNT', 403],
};

/**
 * POST /api/listings/report  { listingType, listingId, reason, note }
 * A signed-in user reports a listing. Returns { status: 'ok' | 'limit' }. The database function
 * report_listing repeats every check below; these only answer early and clearly.
 */
export async function POST(request: NextRequest) {
  // The session is the app's own sb-access-token cookie; the SSR client cannot see it (see supabase/server.ts).
  const session = await getCallerSession();
  if (!session) return fail('UNAUTHENTICATED', 401);

  const body: unknown = await request.json().catch(() => null);
  const { listingType, listingId, reason, note } =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  const sentNote = typeof note === 'string' && /\S/.test(note) ? note : null;
  if (
    !REPORT_LISTING_TYPES.includes(listingType as never) ||
    typeof listingId !== 'string' ||
    !isUuid(listingId) ||
    !REPORT_REASONS.includes(reason as never) ||
    (note != null && typeof note !== 'string') ||
    // Postgres text cannot hold NUL: refuse it here, not as a 500 from the database.
    (typeof note === 'string' && note.includes('\u0000')) ||
    noteLength(sentNote) > REPORT_NOTE_MAX ||
    (reason === 'other' && !sentNote)
  ) {
    return fail('BAD_REQUEST', 400);
  }

  try {
    const supabase = await createSupabaseCallerClient(session.accessToken);
    const { data, error } = await supabase.rpc('report_listing', {
      p_listing_type: listingType,
      p_listing_id: listingId,
      p_reason: reason,
      p_note: sentNote,
    });
    if (error) {
      const [code, status] = DB_ERRORS[(error as { code?: string }).code ?? ''] ?? ['UNKNOWN', 500];
      if (status === 500) console.error('[LISTING REPORT API] rpc error:', error);
      return fail(code, status);
    }
    // Only the two documented answers count; anything else is not a thank-you.
    if (data !== 'ok' && data !== 'limit') {
      console.error('[LISTING REPORT API] unexpected rpc result:', data);
      return fail('UNKNOWN', 500);
    }
    return NextResponse.json({ status: data });
  } catch (error) {
    console.error('[LISTING REPORT API] Error:', error);
    return fail('UNKNOWN', 500);
  }
}
