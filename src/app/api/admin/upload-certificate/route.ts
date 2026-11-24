import { NextResponse } from 'next/server';
import { isAdminOrModerator } from '@/lib/auth/roles';
import { logger, getRequestMetadata } from '@/lib/logging/structuredLogger';
import { getSupabaseAdmin } from '@/lib/supabase/admin';

// Extension per allowed type; object names never take the client's file name.
const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
const ALLOWED_MIME_TYPES = Object.keys(EXTENSION_BY_MIME);
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const user = await getUserFromCookie();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await request.formData();
    const providerId = formData.get('providerId') as string | null;
    const file = formData.get('file') as File | null;

    // #1021: provider-certificates takes no browser writes. With a providerId an admin or
    // moderator files a certificate for an existing provider; without one, a signed-in
    // submitter uploads under their own id before the provider exists.
    if (providerId !== null) {
      const hasAccess = await isAdminOrModerator(user.id);
      if (!hasAccess) {
        logger.warn('Forbidden access attempt to upload-certificate API', {
          userId: user.id,
          ...getRequestMetadata(request),
        });
        return NextResponse.json(
          { error: 'Forbidden - Admin or Moderator access required' },
          { status: 403 },
        );
      }

      if (!UUID_REGEX.test(providerId)) {
        return NextResponse.json({ error: 'Invalid provider ID format' }, { status: 400 });
      }
    }

    if (!file || file.size === 0) {
      return NextResponse.json({ error: 'File is required' }, { status: 400 });
    }

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: `Invalid file type. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}` },
        { status: 400 },
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File size exceeds 5MB limit' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const fileName = `${crypto.randomUUID()}.${EXTENSION_BY_MIME[file.type]}`;
    // Lower-case id: the certificate route and the admin write checks compare against it (#1044).
    const filePath = providerId
      ? `${providerId.toLowerCase()}/${fileName}`
      : `certificates/${user.id}-${fileName}`;

    const buffer = Buffer.from(await file.arrayBuffer());

    const { data, error } = await supabase.storage
      .from('provider-certificates')
      .upload(filePath, buffer, {
        contentType: file.type,
        upsert: false,
      });

    if (error) {
      throw new Error(`Failed to upload file: ${error.message}`);
    }

    const { data: urlData } = supabase.storage
      .from('provider-certificates')
      .getPublicUrl(data.path);

    return NextResponse.json({ url: urlData.publicUrl });
  } catch (error) {
    logger.error(
      'Error in upload-certificate API',
      error instanceof Error ? error : new Error(String(error)),
      {},
      { ...getRequestMetadata(request) },
    );

    const errorMessage =
      process.env.NODE_ENV === 'production'
        ? 'Failed to upload certificate'
        : error instanceof Error
          ? error.message
          : 'Unknown error';

    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
