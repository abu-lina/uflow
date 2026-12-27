import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * #1285: the admin community-service edit page loads the name and description, saves edits under the
 * field names the server accepts, and shows the action buttons in the UI language (English here).
 * A real admin token against the real local database, no mocked client.
 * Creates real auth users, so it only runs against the local stack (`resolveSupabaseEnv()` refuses others).
 */

const RUN = randomUUID().slice(0, 8);
const ADMIN_EMAIL = `e2e-admin-1285-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;
const NAME = `E2E Community Service 1285 ${RUN}`;
const DESCRIPTION = 'Help with shopping';

let env: SupabaseEnv;

async function signIn(page: Page): Promise<void> {
  const tokenRes = await page
    .context()
    .request.post(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
      headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
      data: { email: ADMIN_EMAIL, password: PASSWORD },
    });
  expect(tokenRes.ok(), 'admin sign-in').toBe(true);
  const { access_token, refresh_token } = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const setRes = await page.context().request.post('/api/auth/set', {
    data: { access_token, refresh_token },
  });
  expect(setRes.ok(), 'cookie write via /api/auth/set').toBe(true);
}

test.describe('issue 1285: community-service edit page', () => {
  let admin: SupabaseClient;
  let userId: string | undefined;
  let serviceId: string | undefined;

  test.beforeAll(async () => {
    env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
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

    const { data: cs, error: csError } = await admin
      .from('providers')
      .insert({
        provider_name: NAME,
        provider_description: DESCRIPTION,
        listing_type: 'ummah',
        address_city: 'Berlin',
        review_status: 'pending',
      })
      .select('provider_id')
      .single();
    if (csError) throw csError;
    serviceId = cs.provider_id;
  });

  test.afterAll(async () => {
    if (!admin) return;
    if (serviceId) await admin.from('providers').delete().eq('provider_id', serviceId);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  test('an admin sees name and description, English actions, and saved edits show on reopen', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000); // a cold dev-server route compiles on first load
    await signIn(page);
    await page.goto(`/dashboard/community-services/${serviceId}/edit`);

    const nameInput = page.getByLabel(/^Name/);
    await expect(nameInput).toHaveValue(NAME, { timeout: 60_000 });
    await expect(page.getByLabel('Description')).toHaveValue(DESCRIPTION);
    for (const label of ['Save', 'Approve', 'Request revision', 'Reject']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: testInfo.outputPath('desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('mobile.png') });

    await nameInput.fill(`${NAME} edited`);
    await page.getByLabel('Description').fill('Help with shopping, edited');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(async () => {
        const { data } = await admin
          .from('providers')
          .select('provider_name, provider_description')
          .eq('provider_id', String(serviceId))
          .single();
        return data;
      })
      .toEqual({
        provider_name: `${NAME} edited`,
        provider_description: 'Help with shopping, edited',
      });

    // Reopening the edit page shows the saved values.
    await page.goto(`/dashboard/community-services/${serviceId}/edit`);
    await expect(page.getByLabel(/^Name/)).toHaveValue(`${NAME} edited`, { timeout: 60_000 });
    await expect(page.getByLabel('Description')).toHaveValue('Help with shopping, edited');
  });
});
