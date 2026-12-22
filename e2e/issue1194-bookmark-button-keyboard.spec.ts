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
test.use(devices['Pixel 7']);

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
    // count() first: evaluate() would wait for a button that does not exist (the old div).
    if (
      (await target.count()) > 0 &&
      (await target.evaluate((el) => el === document.activeElement))
    )
      return;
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

test('Enter saves and Space unsaves after logging in, focus stays on the button', async ({
  page,
}) => {
  await openProvider(page);
  await tabTo(page, /^save$/i);
  await page.keyboard.press('Enter');

  // Log in through the modal Save opened: the client session is what the Save handler reads.
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="email"]').fill(TEST_EMAIL);
  await dialog.locator('input[type="password"]').fill(TEST_PASSWORD);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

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
