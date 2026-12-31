import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { setSessionCookies } from '@/lib/auth/session-cookies';

/**
 * GET /dev-login?go=<path> (#1374): one-click login as a local test admin, for checking a lane on
 * localhost. Answers 404 unless the dev server runs against the local Supabase and the request
 * itself is addressed to localhost. In a production build NODE_ENV is inlined, so this is dead code.
 *
 * The user lives only in the local stack's GoTrue; it is created here on first call, never by a
 * migration. These credentials are local-only and worthless anywhere else.
 */
const DEV_ADMIN_EMAIL = 'dev-admin@uflow.test';
const DEV_ADMIN_PASSWORD = 'local-dev-admin-only';
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
const LOCAL_HOST_HEADER = /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;
const DEFAULT_GO = '/dashboard';

// Exact origin match on the raw string, so userinfo, path, query or fragment tricks fail (#1007).
function isLocalSupabaseUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname) && raw === url.origin;
  } catch {
    return false;
  }
}

// One leading slash, then no slash or backslash; no whitespace (the URL parser
// strips tabs and newlines, so "/\t/evil.com" would become "//evil.com").
function safeGoPath(go: string | null): string {
  if (!go || !/^\/(?![/\\])/.test(go) || /[\\\s]/.test(go)) return DEFAULT_GO;
  return go;
}

const notFound = () => new NextResponse(null, { status: 404 });

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== 'development') return notFound();
  if (!isLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)) return notFound();
  const host = req.headers.get('host') ?? '';
  if (!LOCAL_HOST_HEADER.test(host)) return notFound();

  const admin = getSupabaseAdmin();
  const { error: createError } = await admin.auth.admin.createUser({
    email: DEV_ADMIN_EMAIL,
    password: DEV_ADMIN_PASSWORD,
    email_confirm: true,
  });
  if (
    createError &&
    !/already (been )?registered|already exists|duplicate/i.test(createError.message)
  ) {
    return NextResponse.json(
      { error: `create local admin: ${createError.message}` },
      { status: 500 },
    );
  }

  // A separate client: signing in stores the user's session on the client that did it.
  const { data, error: signInError } = await getSupabaseAdmin().auth.signInWithPassword({
    email: DEV_ADMIN_EMAIL,
    password: DEV_ADMIN_PASSWORD,
  });
  if (signInError || !data.session) {
    return NextResponse.json(
      { error: `sign in local admin: ${signInError?.message ?? 'no session'}` },
      { status: 500 },
    );
  }

  const { error: roleError } = await admin
    .from('users')
    .upsert(
      { user_id: data.user.id, email: DEV_ADMIN_EMAIL, role: 'admin' },
      { onConflict: 'user_id' },
    );
  if (roleError) {
    return NextResponse.json({ error: `set admin role: ${roleError.message}` }, { status: 500 });
  }

  // The checked Host, not req.url: NextURL rewrites 127.0.0.1 to localhost, another cookie jar.
  const origin = `http://${host}`;
  const target = new URL(safeGoPath(req.nextUrl.searchParams.get('go')), origin);
  const res = NextResponse.redirect(
    target.origin === origin ? target : new URL(DEFAULT_GO, origin),
  );
  setSessionCookies(res, data.session.access_token, data.session.refresh_token);
  // Drops a stale localStorage session, which AuthSyncer would otherwise post over this cookie.
  res.headers.set('Clear-Site-Data', '"storage"');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
