import { NextResponse } from 'next/server';
import { getUserFromCookie } from '@/lib/supabase/getUserFromCookie';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit, getClientIdentifier } from '@/lib/rate-limit';
import { getAllTrustedImageUrls, type ProviderImages } from '@/utils/imageUtils';
import { parseStoragePublicUrl } from '@/utils/storageUrl';

function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  // x-forwarded-host can be a comma-separated chain; the first entry is the client-facing host.
  const host =
    request.headers.get('x-forwarded-host')?.split(',')[0].trim() ?? request.headers.get('host');
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

type CertificateRow = { certificate_url: string | null } | null;
type OwnedProvider = {
  provider_images: ProviderImages;
  food_providers: CertificateRow | CertificateRow[];
  store_providers: CertificateRow | CertificateRow[];
};
type UploadedFile = { bucket_id: string; name: string };

const UPLOADED_PAGE_SIZE = 1000;
const STORAGE_REMOVE_BATCH = 1000;

/**
 * Object paths per bucket for files on the user's providers that the user uploaded.
 * Stored URLs give the paths (upload code uses several layouts); the uploader check stops a
 * provider row that points at someone else's file from getting that file removed.
 */
function removablePaths(
  providers: OwnedProvider[],
  uploaded: UploadedFile[],
): Record<string, string[]> {
  const mine = new Set(uploaded.map((f) => `${f.bucket_id}/${f.name}`));
  const urls = providers.flatMap((p) => [
    ...getAllTrustedImageUrls(p.provider_images),
    ...[p.food_providers, p.store_providers].flat().map((c) => c?.certificate_url),
  ]);
  const byBucket: Record<string, string[]> = {};
  for (const url of urls) {
    const file = url ? parseStoragePublicUrl(url) : null;
    if (file && mine.has(`${file.bucket}/${file.path}`)) {
      (byBucket[file.bucket] ??= []).push(file.path);
    }
  }
  return byBucket;
}

/**
 * DELETE /api/user/delete-account
 *
 * Permanently deletes the signed-in user's account. The user id comes from the
 * session only. Owned providers (provider_owner_id), bookmarks and the users row
 * cascade from auth.users; their Storage files are removed first (#1005).
 */
export async function DELETE(request: Request) {
  if (isCrossOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const user = await getUserFromCookie();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!checkRateLimit(getClientIdentifier(request, user.id), 3, 60 * 60 * 1000, 'account-delete')) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  try {
    const admin = getSupabaseAdmin();

    // Best-effort audit row, as the old RPC wrote. Written before the delete, so a failed
    // delete leaves a "requested" row. Migration 004 gives user_id an ON DELETE SET NULL FK;
    // where it is absent (085's column comment says no FK) the pseudonymous UUID stays.
    const { error: logError } = await admin
      .from('deletion_logs')
      .insert({ user_id: user.id, reason: 'User requested account deletion' });
    if (logError) {
      console.error('[DELETE ACCOUNT] Failed to write deletion log:', logError);
    }

    // Storage objects don't cascade with the rows, so remove the files the user uploaded first.
    // A failure keeps the account so the user can retry; remove() skips already-missing paths.
    const { data: providers, error: providersError } = await admin
      .from('providers')
      .select('provider_images, food_providers(certificate_url), store_providers(certificate_url)')
      .eq('provider_owner_id', user.id);
    if (providersError) {
      console.error('[DELETE ACCOUNT] Failed to read owned providers:', providersError);
      return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
    }

    // The API caps rows per response (possibly below our page size), so page in a stable order,
    // advancing by the rows received, until a page comes back empty.
    const uploaded: UploadedFile[] = [];
    for (;;) {
      const from = uploaded.length;
      const { data: page, error: uploadedError } = await admin
        .rpc('user_uploaded_provider_files', { p_user_id: user.id })
        .order('bucket_id')
        .order('name')
        .range(from, from + UPLOADED_PAGE_SIZE - 1);
      if (uploadedError) {
        console.error('[DELETE ACCOUNT] Failed to list uploaded files:', uploadedError);
        return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
      }
      if (!page?.length) break;
      uploaded.push(...page);
    }

    // Buckets (and batches) are removed one after another, not atomically: if a later one fails, files
    // already removed stay gone, the account stays and its listings show broken images until
    // the user retries. Accepted for now (#1020).
    for (const [bucket, paths] of Object.entries(removablePaths(providers ?? [], uploaded))) {
      // Storage's bulk delete takes at most 1000 paths per call.
      for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH) {
        const batch = paths.slice(i, i + STORAGE_REMOVE_BATCH);
        const { error: removeError } = await admin.storage.from(bucket).remove(batch);
        if (removeError) {
          console.error(`[DELETE ACCOUNT] Failed to remove files from ${bucket}:`, removeError);
          return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
        }
      }
    }

    const { error: authError } = await admin.auth.admin.deleteUser(user.id);
    if (authError) {
      console.error('[DELETE ACCOUNT] Failed to delete auth user:', authError);
      return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
    }
  } catch (error) {
    console.error('[DELETE ACCOUNT] Unexpected error:', error);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }

  const res = NextResponse.json({ success: true });
  res.cookies.set('sb-access-token', '', { httpOnly: true, path: '/', maxAge: 0 });
  res.cookies.set('sb-refresh-token', '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
}
