/**
 * #1278 blocker: the sb-access-token cookie can still hold an expired token (the browser refreshes the session
 * and writes the cookie back later). Sent as-is, Postgres rejects it, so /p/<address> resolved to nothing and
 * showed "Provider not found". An expired or unreadable token must query as anon instead.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { cookieValue, mockCreateClient, mockCreateServerClient } = vi.hoisted(() => ({
  cookieValue: { current: undefined as string | undefined },
  mockCreateClient: vi.fn(() => ({ kind: 'caller' })),
  mockCreateServerClient: vi.fn(() => ({ kind: 'anon' })),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'sb-access-token' && cookieValue.current
        ? { value: cookieValue.current }
        : undefined,
  }),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mockCreateServerClient }));

import { createSupabaseCallerClient } from '@/lib/supabase/server';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (exp: number) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp })}.sig`;
const nowSec = () => Math.floor(Date.now() / 1000);

beforeEach(() => {
  vi.clearAllMocks();
  cookieValue.current = undefined;
});

describe('createSupabaseCallerClient with the sb-access-token cookie', () => {
  it('an expired cookie token queries as anon, not with the dead token', async () => {
    cookieValue.current = jwt(nowSec() - 60);
    await expect(createSupabaseCallerClient()).resolves.toEqual({ kind: 'anon' });
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('an unreadable cookie token queries as anon', async () => {
    cookieValue.current = 'not-a-jwt';
    await expect(createSupabaseCallerClient()).resolves.toEqual({ kind: 'anon' });
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('a live cookie token still queries as the caller (owners and admins see their pending listing)', async () => {
    const token = jwt(nowSec() + 3600);
    cookieValue.current = token;
    await expect(createSupabaseCallerClient()).resolves.toEqual({ kind: 'caller' });
    const options = (
      mockCreateClient.mock.calls[0] as unknown as [
        string,
        string,
        { accessToken: () => Promise<string> },
      ]
    )[2];
    await expect(options.accessToken()).resolves.toBe(token);
  });

  it('a token passed in by a write route (already verified) is used as is, even in its last seconds', async () => {
    const verified = jwt(nowSec() + 2); // inside isJWTExpired's 5 s skew buffer
    cookieValue.current = jwt(nowSec() - 60);
    await expect(createSupabaseCallerClient(verified)).resolves.toEqual({ kind: 'caller' });
    const options = (
      mockCreateClient.mock.calls[0] as unknown as [
        string,
        string,
        { accessToken: () => Promise<string> },
      ]
    )[2];
    await expect(options.accessToken()).resolves.toBe(verified);
  });

  it('no cookie queries as anon', async () => {
    await expect(createSupabaseCallerClient()).resolves.toEqual({ kind: 'anon' });
  });
});
