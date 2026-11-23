import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { parseStoragePublicUrl } from '@/utils/storageUrl';

const BUCKET = 'provider-certificates';
const SIGNED_URL_TTL_SECONDS = 60;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

type Certificate = { has_certificate: boolean | null; certificate_url: string | null } | null;
type CertificateRow = {
  user_created_id: string | null;
  food_providers: Certificate | Certificate[];
  store_providers: Certificate | Certificate[];
};

/**
 * GET /api/providers/[id]/certificate
 *
 * #1031: certificates are public proof of halal, but the bucket stays private (no listing, no
 * guessable public URLs). Anyone may open the certificate of a provider they can see: visibility
 * is read as the caller (providers RLS, as on /p/[id]); the admin client then reads the row, checks
 * the stored file belongs to this provider and signs a short-lived URL.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // shortcut: in-memory per process; move to a shared store with more than one instance, or if
  // nginx stops overwriting x-forwarded-for.
  if (!checkRateLimit(getClientIdentifier(request), 30, 60 * 1000, 'provider-certificate')) {
    return json('Too many requests', 429);
  }

  const id = (await params).id.toLowerCase();
  if (!UUID_REGEX.test(id)) return json('Certificate not found', 404);

  const caller = await createSupabaseCallerClient();
  const visible = await caller
    .from('providers')
    .select('provider_id')
    .eq('provider_id', id)
    .maybeSingle();
  if (visible.error) return json('Failed to load certificate', 500);
  if (!visible.data) return json('Certificate not found', 404);

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('providers')
    .select(
      'user_created_id, food_providers(has_certificate, certificate_url), store_providers(has_certificate, certificate_url)',
    )
    .eq('provider_id', id)
    .maybeSingle<CertificateRow>();
  if (error) return json('Failed to load certificate', 500);

  // Same rule as gold (computeSealTier): the flag and a stored file.
  const certificate = [data?.food_providers, data?.store_providers]
    .flat()
    .find((c) => c?.has_certificate && c.certificate_url);
  const object = certificate?.certificate_url
    ? parseStoragePublicUrl(certificate.certificate_url)
    : null;
  if (object?.bucket !== BUCKET || !belongsToProvider(object.path, id, data?.user_created_id)) {
    return json('Certificate not found', 404);
  }

  const { data: signed, error: signError } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(object.path, SIGNED_URL_TTL_SECONDS);
  if (signError || !signed) return json('Certificate not found', 404);

  const response = NextResponse.redirect(signed.signedUrl, 302);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

/**
 * certificate_url is owner-writable, so only sign files uploaded for this provider: admin uploads
 * (`<providerId>/…`, legacy `certificates/<providerId>-…`) or the submitter's own upload
 * (`certificates/<user_created_id>-…`). Ids are fixed-length UUIDs, so prefixes can't collide.
 */
function belongsToProvider(path: string, providerId: string, creatorId?: string | null) {
  return (
    path.startsWith(`${providerId}/`) ||
    path.startsWith(`certificates/${providerId}-`) ||
    (!!creatorId && path.startsWith(`certificates/${creatorId}-`))
  );
}

function json(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}
