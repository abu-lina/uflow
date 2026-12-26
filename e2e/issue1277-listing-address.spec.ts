import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { APIRequestContext, Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * #1277 — readable listing addresses on the wire: the ID link redirects permanently to the address,
 * a hidden listing answers 404 with no redirect and no name, and only an admin can change an address.
 * The moderator and admin checks use real tokens against the real database (no mocked client), see the
 * TRAP "mocked identity hid an auth bug".
 *
 * Needs migration 175 on the target project. Creates real auth users, so it only runs against the local
 * stack: `resolveSupabaseEnv()` refuses any non-local Supabase URL.
 */

const RUN = randomUUID().slice(0, 8);
const MOD_EMAIL = `e2e-mod-1277-${RUN}@uflow.test`;
const ADMIN_EMAIL = `e2e-admin-1277-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;
const HIDDEN_NAME = `E2E Hidden Listing 1277 ${RUN}`;
const REJECTED_NAME = `E2E Rejected Listing 1277 ${RUN}`;

let env: SupabaseEnv;

async function signIn(page: Page, email: string): Promise<void> {
  const tokenRes = await page
    .context()
    .request.post(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
      headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
      data: { email, password: PASSWORD },
    });
  expect(tokenRes.ok(), `sign-in for ${email}`).toBe(true);
  const { access_token, refresh_token } = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const setRes = await page.context().request.post('/api/auth/set', {
    data: { access_token, refresh_token },
  });
  expect(setRes.ok(), 'cookie write via /api/auth/set').toBe(true);
}

function noFollow(request: APIRequestContext, path: string) {
  return request.get(path, { maxRedirects: 0 });
}

test.describe('issue 1277 — readable listing addresses', () => {
  // The last test changes the shared listing's address; run in order on one worker.
  test.describe.configure({ mode: 'serial' });
  let admin: SupabaseClient;
  const userIds: string[] = [];
  const providerIds: string[] = [];
  let approvedId: string;
  let approvedAddress: string;
  let hiddenId: string;
  let rejectedAddress: string;

  async function createUser(email: string, role: 'moderator' | 'admin'): Promise<void> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    userIds.push(data.user.id);
    // handle_new_user seeds role 'user'; promote via the service client.
    const { error: roleError } = await admin
      .from('users')
      .upsert({ user_id: data.user.id, email, role }, { onConflict: 'user_id' });
    if (roleError) throw roleError;
  }

  async function addressOf(id: string): Promise<string | null> {
    const { data, error } = await admin
      .from('providers')
      .select('listing_address')
      .eq('provider_id', id)
      .single();
    if (error) throw error;
    return data.listing_address as string | null;
  }

  test.beforeAll(async () => {
    env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Inserted as approved: migration 175 assigns the address (AFTER INSERT).
    const { data: approved, error } = await admin
      .from('providers')
      .insert({
        provider_name: `E2E Listing ${RUN}`,
        listing_type: 'food',
        address_city: 'Berlin',
        show_address: true,
        review_status: 'approved',
      })
      .select('provider_id')
      .single();
    if (error) throw error;
    approvedId = approved.provider_id;
    providerIds.push(approvedId);
    approvedAddress = (await addressOf(approvedId)) ?? '';
    expect(approvedAddress, 'migration 175 assigned an address').toMatch(/^e2e-listing-/);

    const { data: hidden, error: hiddenError } = await admin
      .from('providers')
      .insert({
        provider_name: HIDDEN_NAME,
        listing_type: 'food',
        address_city: 'Berlin',
        show_address: true,
        review_status: 'pending',
      })
      .select('provider_id')
      .single();
    if (hiddenError) throw hiddenError;
    hiddenId = hidden.provider_id;
    providerIds.push(hiddenId);

    // Approved (gets an address), then rejected: the realistic leak case for an address link.
    const { data: rejected, error: rejectedError } = await admin
      .from('providers')
      .insert({
        provider_name: REJECTED_NAME,
        listing_type: 'food',
        address_city: 'Berlin',
        show_address: true,
        review_status: 'approved',
      })
      .select('provider_id')
      .single();
    if (rejectedError) throw rejectedError;
    providerIds.push(rejected.provider_id);
    rejectedAddress = (await addressOf(rejected.provider_id)) ?? '';
    expect(rejectedAddress, 'migration 175 assigned an address').toMatch(/^e2e-rejected-/);
    const { error: rejectError } = await admin
      .from('providers')
      .update({ review_status: 'rejected' })
      .eq('provider_id', rejected.provider_id);
    if (rejectError) throw rejectError;

    await createUser(MOD_EMAIL, 'moderator');
    await createUser(ADMIN_EMAIL, 'admin');
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of providerIds) await admin.from('providers').delete().eq('provider_id', id);
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  test('an old ID link redirects permanently, in one hop, to the address, which answers 200', async ({
    request,
  }) => {
    for (const path of [`/p/${approvedId}`, `/providers/${approvedId}`]) {
      const res = await noFollow(request, path);
      expect(res.status(), path).toBe(308);
      expect(new URL(res.headers().location, 'http://x').pathname, path).toBe(
        `/p/${approvedAddress}`,
      );
    }
    const page = await noFollow(request, `/p/${approvedAddress}`);
    expect(page.status()).toBe(200);
    const html = await page.text();
    expect(html).toContain(`rel="canonical" href="`);
    expect(html).toContain(`/p/${approvedAddress}"`);
  });

  test('signed out, a hidden listing answers 404 with no redirect and no name', async ({
    request,
  }) => {
    for (const path of [
      `/p/${hiddenId}`,
      `/providers/${hiddenId}`,
      `/community-services/${hiddenId}`,
      `/p/${rejectedAddress}`,
      `/community-services/${rejectedAddress}`,
    ]) {
      const res = await noFollow(request, path);
      expect(res.status(), path).toBe(404);
      expect(res.headers().location, path).toBeUndefined();
      const body = await res.text();
      expect(body, path).not.toContain(HIDDEN_NAME);
      expect(body, path).not.toContain(REJECTED_NAME);
    }
  });

  test('a moderator (real token) is refused and the address stays the same', async ({ page }) => {
    await signIn(page, MOD_EMAIL);
    const res = await page.context().request.patch('/api/admin/listing-address', {
      data: { providerId: approvedId, listingAddress: `moderator-try-${RUN}` },
    });
    expect(res.status()).toBe(403);
    expect(await addressOf(approvedId)).toBe(approvedAddress);
  });

  test('an admin (real token) changes it; a used address is refused; the old one redirects', async ({
    page,
    request,
  }) => {
    await signIn(page, ADMIN_EMAIL);
    const next = `e2e-renamed-${RUN}`;
    const ok = await page.context().request.patch('/api/admin/listing-address', {
      data: { providerId: approvedId, listingAddress: next },
    });
    expect(ok.status()).toBe(200);
    expect(await addressOf(approvedId)).toBe(next);

    // Switching back to the earlier address is refused: it is reserved forever.
    const back = await page.context().request.patch('/api/admin/listing-address', {
      data: { providerId: approvedId, listingAddress: approvedAddress },
    });
    expect(back.status()).toBe(409);
    expect((await back.json()).code).toBe('23505');

    const old = await noFollow(request, `/p/${approvedAddress}`);
    expect(old.status()).toBe(308);
    expect(new URL(old.headers().location, 'http://x').pathname).toBe(`/p/${next}`);
    approvedAddress = next;
  });
});
