// @vitest-environment node
/**
 * #1002 — DELETE /api/user/delete-account
 *
 * Account deletion runs on the server with the service-role client. The user id
 * comes from the session only.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { DELETE } from '@/app/api/user/delete-account/route';
import { getUserFromCookie } from '@/lib/supabase/getUserFromCookie';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit } from '@/lib/rate-limit';

vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(() => true),
  getClientIdentifier: vi.fn(() => 'user:test'),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';

const STORAGE = 'https://ci-build-test.supabase.co/storage/v1/object/public';

function mockAdmin({
  logError = false,
  deleteError = false,
  providers = [] as unknown[],
  providersError = false,
  removeError = false,
  uploaded = [] as { bucket_id: string; name: string }[],
  uploadedError = false,
  providersFailPageFrom = Infinity, // owned-providers reads starting at or after this offset fail
  removeFailsOnCall = Infinity, // 1-based remove() call that fails
  ignoreRange = false, // server returns the first page for every range
  nullDataFrom = Infinity, // reads at or after this offset return data: null with no error
} = {}) {
  const calls: string[] = [];
  const insert = vi.fn(async () => {
    calls.push('deletion_logs');
    return { error: logError ? { message: 'insert failed' } : null };
  });
  const deleteUser = vi.fn(async () => {
    calls.push('deleteUser');
    return { error: deleteError ? { message: 'auth failed' } : null };
  });
  // Mimics PostgREST: rows come back only through order().range(), capped at the server max rows.
  const MAX_ROWS = 500; // below the route's page size: a project can lower max rows
  function pagedQuery<T>(rows: T[], failed: boolean, failPageFrom = Infinity) {
    const range = vi.fn(async (start: number, end: number) => {
      const from = ignoreRange ? 0 : start;
      if (failed || start >= failPageFrom) return { data: null, error: { message: 'read failed' } };
      if (start >= nullDataFrom) return { data: null, error: null };
      return { data: rows.slice(from, Math.min(end + 1, from + MAX_ROWS)), error: null };
    });
    const query = { order: vi.fn(() => query), range };
    return query;
  }
  const providersQuery = pagedQuery(
    providers.map((p, i) => ({ provider_id: `provider-${i}`, ...(p as object) })),
    providersError,
    providersFailPageFrom,
  );
  const eq = vi.fn(() => providersQuery);
  const select = vi.fn(() => ({ eq }));
  const rpcQuery = pagedQuery(uploaded, uploadedError);
  const rpc = vi.fn(() => rpcQuery);
  const from = vi.fn((table: string) => (table === 'providers' ? { select } : { insert }));
  const removed: Record<string, string[]> = {};
  let removeCalls = 0;
  const storageFrom = vi.fn((bucket: string) => ({
    remove: vi.fn(async (paths: string[]) => {
      calls.push(`remove:${bucket}`);
      // Storage's bulk delete rejects more than 1000 paths per call.
      removeCalls += 1;
      if (removeError || paths.length > 1000 || removeCalls === removeFailsOnCall)
        return { data: null, error: { message: 'remove failed' } };
      (removed[bucket] ??= []).push(...paths);
      return { data: [], error: null };
    }),
  }));
  vi.mocked(getSupabaseAdmin).mockReturnValue({
    from,
    rpc,
    storage: { from: storageFrom },
    auth: { admin: { deleteUser } },
  } as never);
  return {
    calls,
    from,
    insert,
    deleteUser,
    eq,
    rpc,
    removed,
    storageFrom,
    providersQuery,
    rpcQuery,
  };
}

function makeRequest({ origin, body }: { origin?: string; body?: string } = {}) {
  const headers: Record<string, string> = { host: 'localhost:3000' };
  if (origin) headers.origin = origin;
  return new NextRequest('http://localhost:3000/api/user/delete-account', {
    method: 'DELETE',
    body,
    headers,
  });
}

function signedIn() {
  vi.mocked(getUserFromCookie).mockResolvedValue({ id: USER_ID } as never);
}

describe('DELETE /api/user/delete-account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ci-build-test.supabase.co');
    vi.mocked(checkRateLimit).mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('returns 401 and deletes nothing without a session', async () => {
    vi.mocked(getUserFromCookie).mockResolvedValue(null);
    const { calls } = mockAdmin();

    const res = await DELETE(makeRequest());

    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('returns 403 and deletes nothing for a cross-origin request', async () => {
    signedIn();
    const { calls } = mockAdmin();

    const res = await DELETE(makeRequest({ origin: 'https://example.com' }));

    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('accepts a same-origin request behind a proxy chain in x-forwarded-host', async () => {
    signedIn();
    const { deleteUser } = mockAdmin();
    const req = new NextRequest('http://internal:3000/api/user/delete-account', {
      method: 'DELETE',
      headers: {
        host: 'internal:3000',
        origin: 'https://ummahflow.com',
        'x-forwarded-host': 'ummahflow.com, internal:3000',
      },
    });

    const res = await DELETE(req);

    expect(res.status).toBe(200);
    expect(deleteUser).toHaveBeenCalledWith(USER_ID);
  });

  it('returns 429 and deletes nothing when rate limited', async () => {
    signedIn();
    vi.mocked(checkRateLimit).mockReturnValue(false);
    const { calls } = mockAdmin();

    const res = await DELETE(makeRequest());

    expect(res.status).toBe(429);
    expect(calls).toEqual([]);
  });

  it('returns a JSON 500 when the admin client is not configured', async () => {
    signedIn();
    vi.mocked(getSupabaseAdmin).mockImplementation(() => {
      throw new Error('Missing Supabase environment variables for admin client');
    });

    const res = await DELETE(makeRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to delete account' });
  });

  it("deletes the signed-in user's auth user, logs it first and clears the session cookies", async () => {
    signedIn();
    const { calls, from, insert, deleteUser } = mockAdmin();

    const res = await DELETE(makeRequest({ origin: 'http://localhost:3000' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(calls).toEqual(['deletion_logs', 'deleteUser']);
    expect(from).toHaveBeenCalledWith('deletion_logs');
    expect(insert).toHaveBeenCalledWith({
      user_id: USER_ID,
      reason: 'User requested account deletion',
    });
    expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    expect(res.cookies.get('sb-access-token')?.value).toBe('');
    expect(res.cookies.get('sb-refresh-token')?.value).toBe('');
  });

  it('ignores a malformed body and still deletes only the session user', async () => {
    signedIn();
    const { deleteUser } = mockAdmin();

    const res = await DELETE(makeRequest({ body: '{not json' }));

    expect(res.status).toBe(200);
    expect(deleteUser).toHaveBeenCalledWith(USER_ID);
  });

  it('still deletes the account when the audit row cannot be written', async () => {
    signedIn();
    const { deleteUser } = mockAdmin({ logError: true });

    const res = await DELETE(makeRequest());

    expect(res.status).toBe(200);
    expect(deleteUser).toHaveBeenCalledWith(USER_ID);
  });

  it('returns 500 and keeps the session cookies when removing the auth user fails', async () => {
    signedIn();
    mockAdmin({ deleteError: true });

    const res = await DELETE(makeRequest());

    expect(res.status).toBe(500);
    expect(res.cookies.get('sb-access-token')).toBeUndefined();
  });

  describe('#1005 Storage cleanup', () => {
    it('removes files I uploaded for providers I own from Storage before the auth user is deleted', async () => {
      signedIn();
      const { calls, eq, rpc, removed } = mockAdmin({
        uploaded: [
          { bucket_id: 'provider-images', name: `providers/${USER_ID}-1-a.jpg` },
          { bucket_id: 'provider-images', name: 'providers/2-b.png' },
          { bucket_id: 'provider-certificates', name: 'certificates/c.pdf' },
          { bucket_id: 'provider-certificates', name: 'pid/uuid-cert.pdf' },
        ],
        providers: [
          {
            provider_images: JSON.stringify({
              urls: [
                `${STORAGE}/provider-images/providers/${USER_ID}-1-a.jpg`,
                `${STORAGE}/provider-images/providers/2-b.png`,
                'https://lh3.googleusercontent.com/not-ours.jpg',
              ],
            }),
            food_providers: {
              certificate_url: `${STORAGE}/provider-certificates/certificates/c.pdf`,
            },
            store_providers: null,
          },
          {
            provider_images: null,
            food_providers: null,
            store_providers: [
              { certificate_url: `${STORAGE}/provider-certificates/pid/uuid-cert.pdf` },
            ],
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(eq).toHaveBeenCalledWith('provider_owner_id', USER_ID);
      expect(rpc).toHaveBeenCalledWith('user_uploaded_provider_files', { p_user_id: USER_ID });
      expect(removed).toEqual({
        'provider-images': [`providers/${USER_ID}-1-a.jpg`, 'providers/2-b.png'],
        'provider-certificates': ['certificates/c.pdf', 'pid/uuid-cert.pdf'],
      });
      expect(calls.indexOf('deleteUser')).toBeGreaterThan(calls.indexOf('remove:provider-images'));
      expect(calls.indexOf('deleteUser')).toBeGreaterThan(
        calls.indexOf('remove:provider-certificates'),
      );
    });

    it('shows an error and does not delete the account when file removal fails', async () => {
      signedIn();
      const { deleteUser } = mockAdmin({
        removeError: true,
        uploaded: [{ bucket_id: 'provider-images', name: 'providers/x.jpg' }],
        providers: [
          {
            provider_images: JSON.stringify({
              urls: [`${STORAGE}/provider-images/providers/x.jpg`],
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Failed to delete account' });
      expect(deleteUser).not.toHaveBeenCalled();
      expect(res.cookies.get('sb-access-token')).toBeUndefined();
    });

    it('removes only files the user uploaded, never files on their providers uploaded by someone else', async () => {
      signedIn();
      const { removed, deleteUser } = mockAdmin({
        uploaded: [{ bucket_id: 'provider-images', name: 'providers/mine.jpg' }],
        providers: [
          {
            provider_images: JSON.stringify({
              urls: [
                `${STORAGE}/provider-images/providers/mine.jpg`,
                `${STORAGE}/provider-images/providers/someone-elses.jpg`,
              ],
            }),
            food_providers: {
              certificate_url: `${STORAGE}/provider-certificates/certificates/admin.pdf`,
            },
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(removed).toEqual({ 'provider-images': ['providers/mine.jpg'] });
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    });

    it("removes my uploaded certificates that no provider links to, never another user's (#1021)", async () => {
      const OTHER_ID = '22222222-2222-4222-8222-222222222222';
      signedIn();
      const { removed, deleteUser } = mockAdmin({
        // The server route stores certificates without an owner, named certificates/<uid>-*.
        uploaded: [
          { bucket_id: 'provider-certificates', name: `certificates/${USER_ID}-never-linked.pdf` },
          { bucket_id: 'provider-certificates', name: `certificates/${OTHER_ID}-theirs.pdf` },
          { bucket_id: 'provider-certificates', name: `${USER_ID}/not-my-prefix.pdf` },
        ],
        providers: [],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(removed).toEqual({
        'provider-certificates': [`certificates/${USER_ID}-never-linked.pdf`],
      });
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    });

    it('does not delete the account when the uploaded files cannot be looked up', async () => {
      signedIn();
      const { deleteUser, storageFrom } = mockAdmin({
        uploadedError: true,
        providers: [
          {
            provider_images: JSON.stringify({
              urls: [`${STORAGE}/provider-images/providers/x.jpg`],
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(storageFrom).not.toHaveBeenCalled();
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('skips a stored URL that cannot be decoded and still deletes the account', async () => {
      signedIn();
      const { removed, deleteUser } = mockAdmin({
        uploaded: [{ bucket_id: 'provider-images', name: 'providers/ok.jpg' }],
        providers: [
          {
            provider_images: JSON.stringify({
              urls: [
                `${STORAGE}/provider-images/providers/bad%E0%A4%A.jpg`,
                `${STORAGE}/provider-images/providers/ok.jpg`,
              ],
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(removed).toEqual({ 'provider-images': ['providers/ok.jpg'] });
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    });

    it('does not delete the account when the owned providers cannot be read', async () => {
      signedIn();
      const { deleteUser } = mockAdmin({ providersError: true });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('removes every uploaded file when the user has more than one page of them', async () => {
      signedIn();
      const names = Array.from({ length: 2500 }, (_, i) => `providers/f${i}.jpg`);
      const { removed, deleteUser } = mockAdmin({
        uploaded: names.map((name) => ({ bucket_id: 'provider-images', name })),
        providers: [
          {
            provider_images: JSON.stringify({
              urls: names.map((n) => `${STORAGE}/provider-images/${n}`),
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(removed['provider-images']).toEqual(names);
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    });

    it('removes files on every owned provider when the user owns more than one page of them', async () => {
      signedIn();
      const names = Array.from({ length: 1200 }, (_, i) => `certificates/c${i}.pdf`);
      const { removed, deleteUser, providersQuery } = mockAdmin({
        uploaded: names.map((name) => ({ bucket_id: 'provider-certificates', name })),
        providers: names.map((n) => ({
          provider_images: null,
          food_providers: { certificate_url: `${STORAGE}/provider-certificates/${n}` },
          store_providers: null,
        })),
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(removed['provider-certificates']).toEqual(names);
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
      // providers has no id column since migration 010; provider_id is the primary key.
      expect(providersQuery.order).toHaveBeenCalledWith('provider_id');
    });

    it('does not delete the account when a later page of owned providers fails', async () => {
      signedIn();
      const names = Array.from({ length: 1200 }, (_, i) => `providers/f${i}.jpg`);
      const { deleteUser, storageFrom } = mockAdmin({
        providersFailPageFrom: 500,
        uploaded: names.map((name) => ({ bucket_id: 'provider-images', name })),
        providers: names.map((n) => ({
          provider_images: JSON.stringify({ urls: [`${STORAGE}/provider-images/${n}`] }),
          food_providers: null,
          store_providers: null,
        })),
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(storageFrom).not.toHaveBeenCalled();
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('does not delete the account when a page comes back with no data and no error', async () => {
      signedIn();
      const names = Array.from({ length: 1200 }, (_, i) => `providers/f${i}.jpg`);
      const { deleteUser, storageFrom } = mockAdmin({
        nullDataFrom: 500,
        uploaded: names.map((name) => ({ bucket_id: 'provider-images', name })),
        providers: [
          {
            provider_images: JSON.stringify({
              urls: names.map((n) => `${STORAGE}/provider-images/${n}`),
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(storageFrom).not.toHaveBeenCalled();
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('does not delete the account when paging never reaches an empty page', async () => {
      signedIn();
      const { deleteUser, providersQuery } = mockAdmin({
        ignoreRange: true,
        uploaded: [{ bucket_id: 'provider-images', name: 'providers/x.jpg' }],
        providers: [{ provider_images: null, food_providers: null, store_providers: null }],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(deleteUser).not.toHaveBeenCalled();
      // Stops as soon as a page repeats the previous one, instead of piling up rows.
      expect(providersQuery.range).toHaveBeenCalledTimes(2);
    });

    it('keeps the account, with earlier batches already removed, when a later batch of file removals fails', async () => {
      signedIn();
      const names = Array.from({ length: 1500 }, (_, i) => `providers/f${i}.jpg`);
      const { deleteUser, removed } = mockAdmin({
        removeFailsOnCall: 2,
        uploaded: names.map((name) => ({ bucket_id: 'provider-images', name })),
        providers: [
          {
            provider_images: JSON.stringify({
              urls: names.map((n) => `${STORAGE}/provider-images/${n}`),
            }),
            food_providers: null,
            store_providers: null,
          },
        ],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(500);
      expect(removed['provider-images']).toEqual(names.slice(0, 1000));
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('still deletes a user with no files and calls no Storage removal', async () => {
      signedIn();
      const { deleteUser, storageFrom } = mockAdmin({
        providers: [{ provider_images: null, food_providers: null, store_providers: null }],
      });

      const res = await DELETE(makeRequest());

      expect(res.status).toBe(200);
      expect(storageFrom).not.toHaveBeenCalled();
      expect(deleteUser).toHaveBeenCalledWith(USER_ID);
    });
  });
});
