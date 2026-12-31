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

import { GET } from './route';

const LOCAL_SUPABASE = 'http://127.0.0.1:54321';
const ACCESS = 'local-access-token';
const REFRESH = 'local-refresh-token';
const USER_ID = '00000000-0000-4000-8000-000000001374';

function request(query = '?go=/dashboard', host = 'localhost:3374') {
  return new NextRequest(`http://${host}/dev-login${query}`, { headers: { host } });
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
  createUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  signInWithPassword.mockResolvedValue({
    data: {
      user: { id: USER_ID },
      session: { access_token: ACCESS, refresh_token: REFRESH },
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

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'http://localhost:3374/dashboard/providers/abc/edit/halal?tab=1',
    );
    expect(res.cookies.get('sb-access-token')?.value).toBe(ACCESS);
    expect(res.cookies.get('sb-refresh-token')?.value).toBe(REFRESH);
    expect(res.cookies.get('sb-access-token')?.httpOnly).toBe(true);
    expect(from).toHaveBeenCalledWith('users');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER_ID, role: 'admin' }),
      { onConflict: 'user_id' },
    );
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email_confirm: true, email: expect.stringMatching(/\.test$/) }),
    );
  });

  it('a stale browser session cannot re-sync over the new cookie (storage cleared)', async () => {
    const res = await GET(request());
    expect(res.headers.get('clear-site-data')).toBe('"storage"');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('when the local admin already exists, login still works (called twice, idempotent)', async () => {
    createUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'A user with this email address has already been registered' },
    });
    const first = await GET(request());
    const second = await GET(request());
    for (const res of [first, second]) {
      expect(res.status).toBe(307);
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
  ])('when the Host header is not localhost/127.0.0.1 (%s), it answers 404', async (host) => {
    expectNotFound(await GET(request('?go=/dashboard', host)));
  });

  it('accepts 127.0.0.1 as Host', async () => {
    const res = await GET(request('?go=/dashboard', '127.0.0.1:3374'));
    expect(res.headers.get('location')).toBe('http://127.0.0.1:3374/dashboard');
  });

  it.each([
    '?go=//evil.com',
    '?go=https://evil.com',
    '?go=/\\evil.com',
    '?go=%2F%2Fevil.com',
    '?go=/%09/evil.com',
    '?go=evil.com',
    '?go=',
    '',
  ])('when go is unsafe or missing (%s), I land on /dashboard, never off-site', async (query) => {
    const res = await GET(request(query));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3374/dashboard');
  });
});
