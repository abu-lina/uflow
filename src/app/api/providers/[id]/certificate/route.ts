import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { parseStoragePublicUrl } from '@/utils/storageUrl';

const BUCKET = 'provider-certificates';
const SIGNED_URL_TTL_SECONDS = 60;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/providers/[id]/certificate
 *
 * #1031: certificates are public proof of halal, but the bucket stays private (no listing, no
 * guessable public URLs). Anyone may open the certificate of a provider they can see: the row is
 * read as the caller, so food_providers RLS hides non-approved providers from strangers, then the
 * admin client signs a short-lived URL and redirects to it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checkRateLimit(getClientIdentifier(request), 30, 60 * 1000, 'provider-certificate')) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID_REGEX.test(id)) return notFound();

  const supabase = await createSupabaseCallerClient();
  const { data, error: readError } = await supabase
    .from('food_providers')
    .select('has_certificate, certificate_url')
    .eq('provider_id', id)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: 'Failed to load certificate' }, { status: 500 });
  }

  // Same rule as gold (computeSealTier): the flag and a stored file.
  const object =
    data?.has_certificate && data.certificate_url
      ? parseStoragePublicUrl(data.certificate_url)
      : null;
  if (object?.bucket !== BUCKET) return notFound();

  const { data: signed, error } = await getSupabaseAdmin()
    .storage.from(BUCKET)
    .createSignedUrl(object.path, SIGNED_URL_TTL_SECONDS);
  if (error || !signed) return notFound();

  const response = NextResponse.redirect(signed.signedUrl, 302);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function notFound() {
  return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
}
