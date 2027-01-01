import { NextResponse } from 'next/server';
import { isAdminOrModerator } from '@/lib/auth/roles';
import { logAdminAction, getClientIp, getUserAgent } from '@/lib/audit/adminAudit';
import { logger, getRequestMetadata } from '@/lib/logging/structuredLogger';
import { providerEditUpdateSchema } from '@/lib/validations/adminSchemas';
import { updateProviderFields } from '@/services/admin/providerEdit';
import { checkHalalAttestation } from '@/services/admin/halal-gate';
import { updateProviderReview, REVIEW_RPC_UNAVAILABLE_MESSAGE } from '@/services/admin/providers';
import { rateLimiters, getClientIdentifier } from '@/lib/rate-limit';
import { adminOnlyChanges } from '@/services/admin/trust-fields';
import {
  geocodeChangedAddress,
  readAddressSnapshot,
  sentLocationsChangeAddress,
} from '@/features/providers/services/geocode-on-approval.server';

/**
 * PATCH /api/admin/edit-provider
 *
 * Update provider fields as admin/moderator.
 * Only admins and moderators can access this endpoint.
 */
export async function PATCH(request: Request) {
  try {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const user = await getUserFromCookie();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const hasAccess = await isAdminOrModerator(user.id);
    if (!hasAccess) {
      logger.warn('Forbidden access attempt to edit-provider API', {
        userId: user.id,
        ...getRequestMetadata(request),
      });
      return NextResponse.json(
        { error: 'Forbidden - Admin or Moderator access required' },
        { status: 403 },
      );
    }

    // Rate limiting — reuse the admin review limiter
    const identifier = getClientIdentifier(request, user.id);
    const isRateLimited =
      !rateLimiters.adminReview.perHour(identifier) ||
      !rateLimiters.adminReview.perMinute(identifier);
    if (isRateLimited) {
      logger.warn('Rate limit exceeded for edit-provider API', {
        userId: user.id,
        identifier,
        ...getRequestMetadata(request),
      });
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 },
      );
    }

    // Guard against oversized payloads
    const contentLength = request.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > 1024 * 1024) {
      return NextResponse.json({ error: 'Request too large' }, { status: 413 });
    }

    const body = await request.json();
    let validatedData;
    try {
      validatedData = providerEditUpdateSchema.parse(body);
    } catch (validationError) {
      if (validationError instanceof Error) {
        logger.warn(
          'Invalid request body for edit-provider',
          { body, error: validationError.message },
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

    const { providerId, ...editFields } = validatedData;

    // admin_update_provider never writes a null method, so a null is not a change here.
    const blocked = await adminOnlyChanges(user.id, providerId, {
      ...editFields,
      verificationMethod: editFields.verificationMethod ?? undefined,
    });
    if (blocked.length > 0) {
      return NextResponse.json(
        { error: `Forbidden - only admins can change: ${blocked.join(', ')}` },
        { status: 403 },
      );
    }

    // Snapshot attestation state BEFORE the edit so we can detect changes
    const halalFieldsEdited =
      editFields.noAlcohol !== undefined ||
      editFields.noPork !== undefined ||
      editFields.noGambling !== undefined;

    let attestationBefore: Awaited<ReturnType<typeof checkHalalAttestation>> | null = null;
    if (halalFieldsEdited) {
      attestationBefore = await checkHalalAttestation(providerId);
    }

    // #1370: decide "did an address change?" first; only then is the map position looked up. The
    // client sends the listing address only when it changed. Locations are re-sent on every save, so
    // they count only when a sent address differs from the stored one (which needs the pre-save read).
    const listingAddressSent =
      editFields.addressStreet !== undefined ||
      editFields.addressZip !== undefined ||
      editFields.addressCity !== undefined ||
      editFields.addressCountry !== undefined;
    const addressBefore =
      listingAddressSent || editFields.locations !== undefined
        ? await readAddressSnapshot(providerId)
        : null;
    const addressChanged =
      listingAddressSent ||
      (addressBefore !== null && sentLocationsChangeAddress(addressBefore, editFields.locations));

    const updatedProvider = await updateProviderFields(providerId, editFields, user.id);
    const mapPosition = addressChanged
      ? await geocodeChangedAddress(providerId, addressBefore)
      : null;

    // Halal attestation gate: flag for revision when attestation becomes incomplete
    if (halalFieldsEdited) {
      const attestationAfter = await checkHalalAttestation(providerId);

      // Only act when the attestation state actually changed. #1319: stores are flagged by the
      // database (migration 180 change-to-no trigger and commit-time re-check), with its own
      // review_feedback; a second write here would overwrite that text.
      if (
        attestationAfter.sourceTable !== 'store_providers' &&
        attestationBefore &&
        attestationBefore.allAttested !== attestationAfter.allAttested
      ) {
        if (!attestationAfter.allAttested) {
          // Attestation broke: needs_revision, same status as the DB guard trigger and the confirm path.
          // For an approved food provider the guard trigger (migration 162) already flipped it inside
          // admin_update_provider; this second write stays for the reviewer stamp and the audit entry only.
          // updated_at still matches: the trigger and the RPC both use now() (transaction time).
          // The acting admin is the reviewer here too (AC 7) — the trigger clears reviewed_by, and a NULL
          // reviewed_by on a decided row loses who made the call.
          const feedback = `Halal-Attestierung unvollständig: ${attestationAfter.missingLabels.join(', ')}`;
          await updateProviderReview(
            providerId,
            'needs_revision',
            feedback,
            updatedProvider.updated_at as string | undefined,
            user.id,
          );
          updatedProvider.review_status = 'needs_revision';

          // Audit the forced status change
          await logAdminAction(
            user.id,
            'provider_review_needs_revision',
            'provider',
            providerId,
            {
              reviewStatus: 'needs_revision',
              reviewFeedback: feedback,
              providerName: updatedProvider.provider_name,
              trigger: 'halal_gate_auto',
            },
            {
              ipAddress: getClientIp(request),
              userAgent: getUserAgent(request),
            },
          );
        }
        // Attestation completed: don't auto-approve. Admin must approve
        // explicitly via review-provider to avoid resurrecting providers flagged for revision.
      }
    }

    // Audit log for the edit itself
    await logAdminAction(
      user.id,
      'provider_edit',
      'provider',
      providerId,
      {
        editedFields: Object.keys(editFields),
        providerName: updatedProvider.provider_name,
        // #1319: the committed status, so a database flag (store re-check) shows in the audit.
        reviewStatus: updatedProvider.review_status,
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
        updated_at: updatedProvider.updated_at,
        ...(mapPosition ? { mapPosition } : {}),
      },
    });
  } catch (error) {
    // Deploy-ordering guard (#548): the halal flip above calls
    // admin_review_provider, which migration 138 creates. Fail loudly with a
    // logged diagnosis and a safe client message if the code ships first.
    if (error instanceof Error && error.message.startsWith('MISCONFIGURED:')) {
      logger.error(
        'edit-provider halal flip unavailable: admin_review_provider RPC missing, migration 138 not applied',
        error,
        {},
        getRequestMetadata(request),
      );
      return NextResponse.json({ error: REVIEW_RPC_UNAVAILABLE_MESSAGE }, { status: 500 });
    }

    // Provider missing — checkHalalAttestation raises NOT_FOUND: for a
    // nonexistent id (#548). Same contract as review-provider.
    if (error instanceof Error && error.message.startsWith('NOT_FOUND:')) {
      return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
    }

    // #1044: certificateUrl points at a file that doesn't belong to this provider. The halal page
    // toasts `error`, so pass on the service's admin-facing message.
    if (error instanceof Error && error.message.startsWith('INVALID_MEDIA_URL:')) {
      const message = error.message.slice('INVALID_MEDIA_URL:'.length).trim();
      return NextResponse.json({ error: message }, { status: 400 });
    }

    // The DB halal gate (#1041) rejected an approval below the bar; same 422 text as review-provider.
    if (error instanceof Error && error.message.startsWith('HALAL_GATE:')) {
      return NextResponse.json(
        {
          error: `Cannot approve: halal attestation incomplete. ${error.message
            .slice('HALAL_GATE:'.length)
            .trim()}`,
        },
        { status: 422 },
      );
    }

    // Handle concurrency conflict
    if (error instanceof Error && error.message.startsWith('CONFLICT:')) {
      return NextResponse.json(
        { error: 'This provider was modified by another reviewer. Please refresh and try again.' },
        { status: 409 },
      );
    }

    let userId: string | undefined;
    try {
      const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
      const currentUser = await getUserFromCookie();
      userId = currentUser?.id;
    } catch {
      // User not available for logging
    }

    logger.error(
      'Error in edit-provider API',
      error instanceof Error ? error : new Error(String(error)),
      {},
      { ...getRequestMetadata(request), userId },
    );

    const errorMessage =
      process.env.NODE_ENV === 'production'
        ? 'Failed to update provider'
        : error instanceof Error
          ? error.message
          : 'Unknown error';

    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
