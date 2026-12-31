import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// The Supabase boundary: service-role client from @/lib/supabase/admin (GoTrue + PostgREST).
const createUser = vi.fn();
const signInWithPassword = vi.fn();
const upsert = vi.fn();
const from = vi.fn(() => ({ upsert }));
vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({ auth: { admin: { createUser }, signInWithPassword }, from }),
}));

// The gate's own hashes are tested in local-demo-key.test.ts; here a stand-in key plays the local demo key.
const FAKE_LOCAL_KEY = 'stand-in-for-the-local-demo-key';
vi.mock('@/lib/auth/local-demo-key', () => ({
  isLocalDemoServiceKey: (key: string | undefined) => key === 'stand-in-for-the-local-demo-key',
}));

import { GET } from './route';

const LOCAL_SUPABASE = 'http://127.0.0.1:54321';
const ACCESS = 'local-access-token';
const REFRESH = 'local-refresh-token';
const USER_ID = '00000000-0000-4000-8000-000000001374';
const SESSION = {
  access_token: ACCESS,
  refresh_token: REFRESH,
  expires_at: 1767225600,
  token_type: 'bearer',
  user: { id: USER_ID },
};

function request(
  query = '?go=/dashboard',
  host = 'localhost:3374',
  extra: Record<string, string> = { 'x-forwarded-for': '127.0.0.1' },
) {
  // The URL must parse even when the Host header is hostile; the route reads the header.
  const base = URL.canParse(`http://${host}`) ? host : 'localhost:3374';
  return new NextRequest(`http://${base}/dev-login${query}`, { headers: { host, ...extra } });
}

// The landing page hands the session to the browser client, then replaces to the target.
async function landing(res: Response) {
  const html = await res.text();
  const lit = '("(?:[^"\\\\]|\\\\.)*")';
  const m = html.match(
    new RegExp(`localStorage\\.setItem\\(${lit}, ${lit}\\);location\\.replace\\(${lit}\\)`),
  );
  if (!m) throw new Error(`no landing script in: ${html}`);
  return {
    html,
    storageKey: JSON.parse(m[1]) as string,
    session: JSON.parse(JSON.parse(m[2]) as string) as Record<string, unknown>,
    target: JSON.parse(m[3]) as string,
  };
}

function expectNotFound(res: Response) {
  expect(res.status).toBe(404);
  expect(res.headers.get('location')).toBeNull();
  expect(res.headers.get('set-cookie')).toBeNull();
  expect(createUser).not.toHaveBeenCalled();
  expect(signInWithPassword).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', LOCAL_SUPABASE);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', FAKE_LOCAL_KEY);
  createUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  signInWithPassword.mockResolvedValue({
    data: {
      user: { id: USER_ID },
      session: SESSION,
    },
    error: null,
  });
  upsert.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('GET /dev-login (#1374)', () => {
  it('on the local stack I land on the go path logged in as the local admin (real cookie, role in public.users)', async () => {
    const res = await GET(request('?go=/dashboard/providers/abc/edit/halal?tab=1'));

    expect(res.status).toBe(200);
    expect((await landing(res)).target).toBe(
      'http://localhost:3374/dashboard/providers/abc/edit/halal?tab=1',
    );
    expect(res.cookies.get('sb-access-token')?.value).toBe(ACCESS);
    expect(res.cookies.get('sb-refresh-token')?.value).toBe(REFRESH);
    expect(res.cookies.get('sb-access-token')?.httpOnly).toBe(true);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(from).toHaveBeenCalledWith('users');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER_ID, role: 'admin' }),
      { onConflict: 'user_id' },
    );
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email_confirm: true, email: expect.stringMatching(/\.test$/) }),
    );
  });

  it('the browser client gets the same session, replacing any stale one (header and saves work)', async () => {
    const { storageKey, session } = await landing(await GET(request()));
    // supabase-js default key for http://127.0.0.1:54321
    expect(storageKey).toBe('sb-127-auth-token');
    expect(session).toEqual(SESSION);
  });

  it('a go path cannot break out of the landing script', async () => {
    const { html, target } = await landing(
      await GET(request('?go=/x%3C/script%3E%3Cscript%3Ealert(1)%3C/script%3E')),
    );
    expect(html).not.toMatch(/<\/script><script>alert/);
    expect(new URL(target).origin).toBe('http://localhost:3374');
  });

  it('when the local admin already exists, login still works (called twice, idempotent)', async () => {
    createUser.mockResolvedValue({
      data: { user: null },
      error: {
        code: 'email_exists',
        message: 'A user with this email address has already been registered',
      },
    });
    const first = await GET(request());
    const second = await GET(request());
    for (const res of [first, second]) {
      expect(res.status).toBe(200);
      expect(res.cookies.get('sb-access-token')?.value).toBe(ACCESS);
    }
  });

  it('when the admin role cannot be written, no cookie is set', async () => {
    upsert.mockResolvedValue({ error: { message: 'boom' } });
    const res = await GET(request());
    expect(res.status).toBe(500);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each([
    'https://abcdefghijklmnop.supabase.co',
    'http://localhost.evil.com:54321',
    'http://127.0.0.1:54321@uat.example.com',
    'http://user@127.0.0.1:54321',
    'http://127.0.0.1:54321/?host=prod',
    'http://127.0.0.1:54321#x',
    'https://127.0.0.1:54321',
    '',
  ])(
    'when the dev server points at a remote or look-alike Supabase (%s), it answers 404',
    async (url) => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
      expectNotFound(await GET(request()));
    },
  );

  it.each([
    ['a remote project JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJzdXBhYmFzZSJ9.sig'],
    ['a remote secret key', 'sb_secret_someRemoteProjectKey0000000000'],
    ['a malformed key', 'not-a-key'],
    ['no key', ''],
  ])(
    'when the service key is not the local demo key (%s, e.g. a tunnelled remote DB), it answers 404',
    async (_label, key) => {
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', key);
      expectNotFound(await GET(request()));
    },
  );

  it('a trailing slash on the local Supabase URL still logs in', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', `${LOCAL_SUPABASE}/`);
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect((await landing(res)).storageKey).toBe('sb-127-auth-token');
  });

  it.each(['production', 'test'])('when NODE_ENV is %s, it answers 404', async (env) => {
    vi.stubEnv('NODE_ENV', env);
    expectNotFound(await GET(request()));
  });

  it.each([
    'uat.ummahflow.com',
    'localhost.evil.com',
    'evil.com',
    '127.0.0.1.nip.io:3374',
    '10.0.0.5:3374',
    'localhost:99999',
  ])('when the Host header is not localhost/127.0.0.1 (%s), it answers 404', async (host) => {
    expectNotFound(await GET(request('?go=/dashboard', host)));
  });

  it('accepts 127.0.0.1 as Host', async () => {
    const res = await GET(request('?go=/dashboard', '127.0.0.1:3374'));
    expect((await landing(res)).target).toBe('http://127.0.0.1:3374/dashboard');
  });

  it.each([
    [{}],
    [{ 'x-forwarded-for': '192.168.178.20' }],
    [{ 'x-forwarded-for': '203.0.113.7, 127.0.0.1' }],
    [{ 'x-forwarded-for': '127.0.0.1', forwarded: 'for=203.0.113.7' }],
  ])(
    'when the caller is not this machine (LAN or tunnel, Host spoofed to localhost: %o), it answers 404',
    async (headers) => {
      expectNotFound(await GET(request('?go=/dashboard', 'localhost:3374', headers)));
    },
  );

  it.each(['::1', '::ffff:127.0.0.1'])('accepts a loopback caller %s', async (ip) => {
    const res = await GET(request('?go=/dashboard', 'localhost:3374', { 'x-forwarded-for': ip }));
    expect(res.status).toBe(200);
  });

  it('a link clicked on another site (GitHub, web chat) still logs in', async () => {
    const res = await GET(
      request('?go=/dashboard', 'localhost:3374', {
        'x-forwarded-for': '127.0.0.1',
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(res.status).toBe(200);
  });

  it.each([
    '?go=//evil.com',
    '?go=https://evil.com',
    '?go=/\\evil.com',
    '?go=/%5Cevil.com',
    '?go=%2F%2Fevil.com',
    '?go=/%09/evil.com',
    '?go=evil.com',
    '?go=',
    '',
  ])(
    'when go is unsafe or missing (%s), I land on the provider review queue (a real admin page), never off-site',
    async (query) => {
      expect((await landing(await GET(request(query)))).target).toBe(
        'http://localhost:3374/dashboard/providers/review',
      );
    },
  );
});
