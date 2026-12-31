import { NextResponse, after } from 'next/server';
import { isAdminOrModerator } from '@/lib/auth/roles';
import { logAdminAction, getClientIp, getUserAgent } from '@/lib/audit/adminAudit';
import { logger, getRequestMetadata } from '@/lib/logging/structuredLogger';
import { providerReviewUpdateSchema } from '@/lib/validations/adminSchemas';
import { updateProviderReview, REVIEW_RPC_UNAVAILABLE_MESSAGE } from '@/services/admin/providers';
import {
  checkHalalAttestation,
  classifyAttestation,
  getHalalAttestationValues,
  type HalalAttestationCheckResult,
  type HalalAttestationValueMap,
} from '@/services/admin/halal-gate';
import { ensureProviderCoordinates } from '@/features/providers/services/geocode-on-approval.server';
import { rateLimiters, getClientIdentifier } from '@/lib/rate-limit';
import { adminOnlyChanges } from '@/services/admin/trust-fields';
import { parseHalalGate } from '@/features/admin/utils/storeHalal';

/**
 * PATCH /api/admin/review-provider
 *
 * Update provider review status and feedback.
 * Only admins and moderators can access this endpoint.
 *
 * Plan 059/062: Rejection requires a non-empty feedback reason.
 * Approval and needs_revision do not require feedback.
 *
 * Request body:
 * {
 *   providerId: string (required)
 *   reviewStatus: 'approved' | 'rejected' | 'needs_revision' (required)
 *   reviewFeedback?: string (required for 'rejected', optional otherwise, max 5000 chars)
 * }
 */
export async function PATCH(request: Request) {
  try {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const user = await getUserFromCookie();

    // Check authentication
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check authorization - only admin and moderator can review providers
    const hasAccess = await isAdminOrModerator(user.id);
    if (!hasAccess) {
      logger.warn('Forbidden access attempt to review-provider API', {
        userId: user.id,
        ...getRequestMetadata(request),
      });
      return NextResponse.json(
        { error: 'Forbidden - Admin or Moderator access required' },
        { status: 403 },
      );
    }

    // Rate limiting - 20 reviews per hour, 5 per minute per user
    const identifier = getClientIdentifier(request, user.id);
    const isRateLimited =
      !rateLimiters.adminReview.perHour(identifier) ||
      !rateLimiters.adminReview.perMinute(identifier);
    if (isRateLimited) {
      logger.warn('Rate limit exceeded for review-provider API', {
        userId: user.id,
        identifier,
        ...getRequestMetadata(request),
      });
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 },
      );
    }

    // Check request size (max 1MB)
    const contentLength = request.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > 1024 * 1024) {
      return NextResponse.json({ error: 'Request too large' }, { status: 413 });
    }

    // Parse and validate request body
    const body = await request.json();
    let validatedData;
    try {
      validatedData = providerReviewUpdateSchema.parse(body);
    } catch (validationError) {
      if (validationError instanceof Error) {
        logger.warn(
          'Invalid request body',
          {
            // Log only known keys — never log raw body (log injection / sensitive bleed risk)
            providerId: typeof body?.providerId === 'string' ? body.providerId : '[invalid]',
            reviewStatus: typeof body?.reviewStatus === 'string' ? body.reviewStatus : '[invalid]',
            error: validationError.message,
          },
          { ...getRequestMetadata(request), userId: user.id },
        );
      }
      return NextResponse.json(
        {
          error: 'Invalid request body',
          details: validationError instanceof Error ? validationError.message : 'Validation failed',
        },
        { status: 400 },
      );
    }

    const blocked = await adminOnlyChanges(user.id, validatedData.providerId, {
      verificationMethod: validatedData.halal?.verificationMethod,
    });
    if (blocked.length > 0) {
      return NextResponse.json(
        { error: `Forbidden - only admins can change: ${blocked.join(', ')}` },
        { status: 403 },
      );
    }

    // Halal attestation gate: block approval when attestations are incomplete
    if (validatedData.reviewStatus === 'approved') {
      let attestation:
        HalalAttestationCheckResult | Omit<HalalAttestationCheckResult, 'sourceTable'>;
      if (validatedData.halal) {
        // #548: 0 of the stored rows pass the gate today (import defaults),
        // so the gate must run on the answers the admin just submitted,
        // overlaid on the stored row key by key — an explicit null ("not
        // sure") wins over the stored value.
        const stored = await getHalalAttestationValues(validatedData.providerId);
        // #1319: a store's questions depend on its main category; admin_review_provider writes the
        // submitted answers and checks the store rule in one transaction, and its HALAL_GATE
        // refusal is mapped to the same 422 below.
        if (!stored.sourceTable || stored.sourceTable === 'store_providers') {
          attestation = {
            allAttested: true,
            missing: [],
            missingLabels: [],
            denied: [],
            deniedLabels: [],
            unanswered: [],
            unansweredLabels: [],
          };
        } else {
          const merged: HalalAttestationValueMap = { ...(stored.values ?? {}) };
          const submitted = validatedData.halal;
          if ('noAlcohol' in submitted) merged.no_alcohol = submitted.noAlcohol;
          if ('noPork' in submitted) merged.no_pork = submitted.noPork;
          if ('noGambling' in submitted) merged.no_gambling = submitted.noGambling;
          attestation = classifyAttestation(merged);
        }
      } else {
        attestation = await checkHalalAttestation(validatedData.providerId);
      }
      if (!attestation.allAttested) {
        // Distinguish "submitter said no" from "not answered" so reviewers can
        // triage differently (#415). The denied/unanswered field names let the
        // UI render the verdict in the admin's locale (#548).
        const detailParts: string[] = [];
        if (attestation.deniedLabels.length > 0) {
          detailParts.push(`Declared non-compliant: ${attestation.deniedLabels.join(', ')}`);
        }
        if (attestation.unansweredLabels.length > 0) {
          detailParts.push(`Not answered: ${attestation.unansweredLabels.join(', ')}`);
        }
        return NextResponse.json(
          {
            error: `Cannot approve: halal attestation incomplete. ${detailParts.join('. ')}`,
            denied: attestation.denied,
            unanswered: attestation.unanswered,
          },
          { status: 422 },
        );
      }
    }

    // Update provider review using service layer
    // Sanitization is handled by the service (single boundary).
    // The submitted halal answers travel in the same request so the review
    // endpoint remains the only status write path (#548).
    const updatedProvider = await updateProviderReview(
      validatedData.providerId,
      validatedData.reviewStatus,
      validatedData.reviewFeedback ?? null,
      validatedData.expectedUpdatedAt,
      user.id,
      validatedData.halal,
    );

    // #756: approved providers need coordinates to appear on the map. Best
    // effort; the helper logs its own failures and approval stays successful.
    if (validatedData.reviewStatus === 'approved') {
      const providerId = validatedData.providerId;
      try {
        // after(): a slow geocoder must not delay the approval response.
        after(() => ensureProviderCoordinates(providerId));
      } catch (geocodeError) {
        logger.warn('geocode_on_approval_threw', {
          providerId: validatedData.providerId,
          error: geocodeError instanceof Error ? geocodeError.message : String(geocodeError),
        });
      }
    }

    // Log admin action for audit
    await logAdminAction(
      user.id,
      `provider_review_${validatedData.reviewStatus}`,
      'provider',
      validatedData.providerId,
      {
        reviewStatus: validatedData.reviewStatus,
        reviewFeedback: validatedData.reviewFeedback || null,
        providerName: updatedProvider.provider_name,
      },
      {
        ipAddress: getClientIp(request),
        userAgent: getUserAgent(request),
      },
    );

    return NextResponse.json({
      data: {
        provider_id: updatedProvider.provider_id,
        provider_name: updatedProvider.provider_name,
        review_status: updatedProvider.review_status,
        review_feedback: updatedProvider.review_feedback,
      },
    });
  } catch (error) {
    // Deploy-ordering guard (#548): migration 138 creates the RPC that is now
    // the only review write path. If this code ships ahead of it, fail loudly:
    // log the diagnosis server-side and return a safe client message, never a
    // raw PostgREST error.
    if (error instanceof Error && error.message.startsWith('MISCONFIGURED:')) {
      logger.error(
        'review-provider unavailable: admin_review_provider RPC missing, migration 138 not applied',
        error,
        {},
        getRequestMetadata(request),
      );
      return NextResponse.json({ error: REVIEW_RPC_UNAVAILABLE_MESSAGE }, { status: 500 });
    }

    // Provider missing — the pre-flight and the RPC both raise NOT_FOUND:
    // before any write. Kept distinct from CONFLICT: so a nonexistent id is a
    // 404, not a concurrency conflict (#548 review).
    if (error instanceof Error && error.message.startsWith('NOT_FOUND:')) {
      return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
    }

    // #1044: the halal certificateUrl points at a file that doesn't belong to this provider. The
    // halal page toasts `error`, so pass on the service's admin-facing message.
    if (error instanceof Error && error.message.startsWith('INVALID_MEDIA_URL:')) {
      const message = error.message.slice('INVALID_MEDIA_URL:'.length).trim();
      return NextResponse.json({ error: message }, { status: 400 });
    }

    // The RPC re-asserts the reviewer role inside the transaction
    // (defence in depth — the function runs as service_role, bypassing
    // RLS). Reaching this means the earlier check was bypassed.
    if (error instanceof Error && error.message.startsWith('FORBIDDEN:')) {
      return NextResponse.json(
        { error: 'Forbidden - Admin or Moderator access required' },
        { status: 403 },
      );
    }

    // Handle concurrency conflict
    if (error instanceof Error && error.message.startsWith('CONFLICT:')) {
      return NextResponse.json(
        { error: 'This provider was modified by another reviewer. Please refresh and try again.' },
        { status: 409 },
      );
    }

    // The RPC re-asserts the halal gate inside the transaction (defence in
    // depth / race with another writer); surface it as the same 422 shape.
    if (error instanceof Error && error.message.startsWith('HALAL_GATE:')) {
      return NextResponse.json(
        {
          error: `Cannot approve: halal attestation incomplete. ${error.message
            .slice('HALAL_GATE:'.length)
            .trim()}`,
          // #1319: the question names, so the screen lists them instead of a generic error.
          ...(parseHalalGate(error.message) ?? { denied: [], unanswered: [] }),
        },
        { status: 422 },
      );
    }

    // Get user for logging if available
    let userId: string | undefined;
    try {
      const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
      const currentUser = await getUserFromCookie();
      userId = currentUser?.id;
    } catch {
      // User not available for logging
    }

    logger.error(
      'Error in review-provider API',
      error instanceof Error ? error : new Error(String(error)),
      {},
      { ...getRequestMetadata(request), userId },
    );

    // Sanitize error message in production
    const errorMessage =
      process.env.NODE_ENV === 'production'
        ? 'Failed to review provider'
        : error instanceof Error
          ? error.message
          : 'Unknown error';

    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
