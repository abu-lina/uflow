import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { expect, test, resolveSupabaseEnv } from './fixtures';

/**
 * #1283 — a normal browsing session must stay well under the middleware /api limit.
 *
 * Walks the session from the acceptance criteria (map, search, three listings, sign in, dashboard, an edit
 * page) in one browser context, counts every request the browser sends to this app's /api, and asserts
 * none answered 429 and the count leaves at least 3x headroom under the limit. The measured count is
 * printed so the PR can quote it.
 *
 * Creates real auth users and listings, so it only runs against the local stack: `resolveSupabaseEnv()`
 * refuses any non-local Supabase URL.
 */

// The /api cap is a 600/min shared backstop until #1290 makes the key per visitor. This guards the session
// itself: 3x headroom under a per-visitor limit of 60, the value to lower to after #1290.
const PER_VISITOR_LIMIT = 60;

const RUN = randomUUID().slice(0, 8);
const ADMIN_EMAIL = `e2e-admin-1283-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;

test.describe('issue 1283 — /api call budget of a normal session', () => {
  let admin: SupabaseClient;
  let userId: string | undefined;
  const providerIds: string[] = [];

  test.beforeAll(async () => {
    const env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    for (let i = 1; i <= 3; i++) {
      const { data, error } = await admin
        .from('providers')
        .insert({
          provider_name: `E2E Budget ${i} ${RUN}`,
          listing_type: 'food',
          address_city: 'Berlin',
          show_address: true,
          review_status: 'approved',
        })
        .select('provider_id')
        .single();
      if (error) throw error;
      providerIds.push(data.provider_id);
    }
    const { data, error } = await admin.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    const { error: roleError } = await admin
      .from('users')
      .upsert({ user_id: userId, email: ADMIN_EMAIL, role: 'admin' }, { onConflict: 'user_id' });
    if (roleError) throw roleError;
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of providerIds) await admin.from('providers').delete().eq('provider_id', id);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  test('when I browse normally, I never get a 429 and stay under a third of a per-visitor /api limit', async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const origin = new URL(baseURL ?? 'http://127.0.0.1:3000').origin;
    const apiCalls: string[] = [];
    const tooMany: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.origin === origin && url.pathname.startsWith('/api/')) {
        apiCalls.push(`${req.method()} ${url.pathname}`);
      }
    });
    page.on('response', (res) => {
      if (res.status() === 429) tooMany.push(res.url());
    });

    // Map (the /food default view) and search.
    await page.goto('/food');
    await page.waitForLoadState('networkidle');
    const search = page
      .getByPlaceholder(/search|such/i)
      .filter({ visible: true })
      .first();
    await search.fill('Budget');
    await search.press('Enter');
    await page.waitForLoadState('networkidle');

    // Three listings.
    for (const id of providerIds) {
      await page.goto(`/p/${id}`);
      await page.waitForLoadState('networkidle');
    }

    // Sign in through the header dialog, the way a person does.
    await page.goto('/');
    await page
      .locator('header')
      .getByRole('button', { name: /^(login|anmelden)$/i })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await dialog.locator('input[type="password"]').fill(PASSWORD);
    await dialog.locator('button[type="submit"]').click();
    await expect(page.getByTestId('profile-menu-trigger')).toBeVisible({ timeout: 15_000 });

    // Dashboard and an edit page.
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');
    await page.goto(`/dashboard/providers/${providerIds[0]}/edit`);
    await page.waitForLoadState('networkidle');

    console.log(`[1283] /api calls in session: ${apiCalls.length}\n${apiCalls.join('\n')}`);
    expect(tooMany, 'no 429 in a normal session').toEqual([]);
    expect(apiCalls.length * 3).toBeLessThanOrEqual(PER_VISITOR_LIMIT);
  });
});
