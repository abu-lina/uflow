import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { devices, type Page } from '@playwright/test';

import {
  expect,
  resolveSupabaseEnv,
  test,
  TEST_EMAIL,
  TEST_PASSWORD,
  type SupabaseEnv,
} from './fixtures';

// #1194: on the phone provider page Save was a div with onClick: not reachable with Tab, no button
// role, Enter/Space did nothing. Phone width without the lane-only `mobile` project, so CI runs it.
const { defaultBrowserType: _ignored, ...pixel7 } = devices['Pixel 7'];
test.use(pixel7);

const NAME = 'E2E Bookmark Keyboard 1194';

let env: SupabaseEnv;
let admin: SupabaseClient | undefined;
let providerId: string | undefined;

test.beforeAll(async () => {
  env = resolveSupabaseEnv();
  admin = createClient(env.apiUrl, env.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin
    .from('providers')
    .insert({
      provider_name: NAME,
      listing_type: 'food',
      address_city: 'Berlin',
      show_address: true,
      review_status: 'approved',
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  providerId = data.provider_id;
});

// Runs after a beforeAll failure too; fails loudly if the seeded row stays.
test.afterAll(async () => {
  if (!admin || !providerId) return;
  const { data, error } = await admin
    .from('providers')
    .delete()
    .eq('provider_id', providerId)
    .select('provider_id');
  if (error) throw error;
  expect(data?.length, 'seeded provider row deleted').toBe(1);
});

// Same cookie contract as e2e/issue1172-provider-modal-layout.spec.ts.
async function signIn(page: Page): Promise<void> {
  const res = await fetch(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
  });
  if (!res.ok) throw new Error(`sign-in for ${TEST_EMAIL} failed: ${res.status}`);
  const { access_token, refresh_token } = (await res.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const setRes = await page.context().request.post('/api/auth/set', {
    data: { access_token, refresh_token },
  });
  expect(setRes.ok(), 'cookie write via /api/auth/set').toBe(true);
}

async function openProvider(page: Page) {
  // HalalTrustPopup auto-opens for the first 10 views and would take focus.
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.goto(`/p/${providerId}`);
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
}

async function tabTo(page: Page, name: RegExp) {
  const target = page.getByRole('button', { name, exact: true });
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Tab never reached the button named ${name}`);
}

test('Tab reaches Save and it is announced as a button named Save', async ({ page }) => {
  await openProvider(page);
  await tabTo(page, /^save$/i);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
});

test('Enter opens the login like a tap when signed out', async ({ page }) => {
  await openProvider(page);
  await tabTo(page, /^save$/i);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('Enter saves and Space unsaves when signed in, focus stays on the button', async ({
  page,
}) => {
  await signIn(page);
  await openProvider(page);
  await tabTo(page, /^save$/i);

  await page.keyboard.press('Enter');
  const saved = page.getByRole('button', { name: 'Saved', exact: true });
  await expect(saved).toBeVisible({ timeout: 10_000 });
  await expect(saved).toBeFocused();

  await page.keyboard.press('Space');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeVisible({ timeout: 10_000 });
  await expect(save).toBeFocused();
});
