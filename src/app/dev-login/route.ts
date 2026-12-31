import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { setSessionCookies } from '@/lib/auth/session-cookies';
import { isLocalDemoServiceKey } from '@/lib/auth/local-demo-key';

/**
 * GET /dev-login?go=<path> (#1374): one-click login as a local test admin, for checking a lane on
 * localhost. Answers 404 unless the dev server runs against the local Supabase and the request
 * comes from this machine to localhost. In a production build NODE_ENV is inlined: dead code.
 *
 * The user lives only in the local stack's GoTrue; it is created here on first call, never by a
 * migration. These credentials are local-only and worthless anywhere else.
 */
const DEV_ADMIN_EMAIL = 'dev-admin@uflow.test';
const DEV_ADMIN_PASSWORD = 'local-dev-admin-only';
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
const LOCAL_HOST_HEADER = /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;
// The provider review queue is the admin landing; /dashboard redirects there (#1376).
const DEFAULT_GO = '/dashboard/providers/review';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// JSON as a JS literal inside <script>: no "<" means no "</script>" breakout.
const js = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

// Exact origin match on the raw string (one trailing slash allowed), so userinfo, path, query or
// fragment tricks fail (#1007).
function isLocalSupabaseUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'http:' &&
      LOCAL_HOSTS.includes(url.hostname) &&
      (raw === url.origin || raw === `${url.origin}/`)
    );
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

// One server log line per refusal, so a lane can see which check stopped a real browser. Header values
// only, never tokens or keys. The NODE_ENV refusal logs nothing: that is every production request.
function refuse(req: NextRequest, check: string) {
  console.warn(
    `[dev-login] 404: ${check} failed (host=${req.headers.get('host')} x-forwarded-for=${req.headers.get('x-forwarded-for')} forwarded=${req.headers.get('forwarded')} sec-fetch-site=${req.headers.get('sec-fetch-site')})`,
  );
  return notFound();
}

const notFound = () => new NextResponse(null, { status: 404 });

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== 'development') return notFound();
  if (!isLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL))
    return refuse(req, 'local Supabase URL');
  // A remote DB tunnelled to localhost passes the URL check; its service key never passes this one.
  if (!isLocalDemoServiceKey(process.env.SUPABASE_SERVICE_ROLE_KEY))
    return refuse(req, 'local demo service key');
  const host = req.headers.get('host') ?? '';
  // canParse rejects an out-of-range port like localhost:99999, which the regex lets through.
  if (!LOCAL_HOST_HEADER.test(host) || !URL.canParse(`http://${host}`))
    return refuse(req, 'local Host');
  // Next fills x-forwarded-for with the socket address when the client sent none, so a tunnel
  // (ngrok adds its own) or a LAN caller shows up here.
  // shortcut: a LAN client can forge both headers; the prize is a local test admin on local data,
  // whose Supabase is LAN-reachable with public demo keys anyway. Upgrade if dev ever binds publicly.
  if (!LOOPBACK.has(req.headers.get('x-forwarded-for') ?? '') || req.headers.has('forwarded')) {
    return refuse(req, 'loopback caller');
  }
  // Sec-Fetch-Site is not checked on purpose: the PO clicks these links on GitHub (cross-site).
  // Accepted: any site can send the browser here and swap its local session to the test admin.

  const admin = getSupabaseAdmin();
  const { error: createError } = await admin.auth.admin.createUser({
    email: DEV_ADMIN_EMAIL,
    password: DEV_ADMIN_PASSWORD,
    email_confirm: true,
  });
  if (createError && createError.code !== 'email_exists') {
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
  const href = target.origin === origin ? target.href : new URL(DEFAULT_GO, origin).href;

  // The browser client keeps its session in localStorage, not in the httpOnly cookie. Without it the
  // header shows signed-out and client saves run as anon; a stale one would be re-posted over the
  // cookie by AuthSyncer. Key mirrors supabase-js's default (sb-<first host label>-auth-token).
  const storageKey = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL as string).hostname.split('.')[0]}-auth-token`;
  const html = `<!doctype html><meta charset="utf-8"><title>Signing in</title><script>localStorage.setItem(${js(storageKey)}, ${js(JSON.stringify(data.session))});location.replace(${js(href)})</script>`;
  const res = new NextResponse(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  setSessionCookies(res, data.session.access_token, data.session.refresh_token);
  return res;
}
