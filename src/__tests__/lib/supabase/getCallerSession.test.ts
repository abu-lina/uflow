import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));

import { cookies as nextCookies } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getCallerSession } from '@/lib/supabase/getUserFromCookie';

const store = (values: Record<string, string | undefined>) =>
  ({ get: (name: string) => (values[name] ? { name, value: values[name] } : undefined) }) as never;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.mocked(createSupabaseServerClient).mockReturnValue({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('getCallerSession: the user and the token that authenticated them', () => {
  it('returns null without an access-token cookie', async () => {
    vi.mocked(nextCookies).mockResolvedValue(store({}));
    expect(await getCallerSession()).toBeNull();
  });

  it('returns the cookie token when it is still valid', async () => {
    vi.mocked(nextCookies).mockResolvedValue(store({ 'sb-access-token': 'cookie-token' }));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { id: 'u1', email: 'a@b.c' }));
    expect(await getCallerSession()).toEqual({
      user: expect.objectContaining({ id: 'u1' }),
      accessToken: 'cookie-token',
    });
  });

  it('returns the REFRESHED token when the cookie token had expired, so writes do not use the dead one', async () => {
    vi.mocked(nextCookies).mockResolvedValue(
      store({ 'sb-access-token': 'expired', 'sb-refresh-token': 'refresh' }),
    );
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { msg: 'expired' }))
      .mockResolvedValueOnce(json(200, { access_token: 'fresh-token', refresh_token: 'r2' }))
      .mockResolvedValueOnce(json(200, { id: 'u1', email: 'a@b.c' }));
    const session = await getCallerSession();
    expect(session?.accessToken).toBe('fresh-token');
    expect(session?.user.id).toBe('u1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('returns null when the token expired and the refresh failed', async () => {
    vi.mocked(nextCookies).mockResolvedValue(
      store({ 'sb-access-token': 'expired', 'sb-refresh-token': 'bad' }),
    );
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValueOnce(json(400, {}));
    expect(await getCallerSession()).toBeNull();
  });
});
