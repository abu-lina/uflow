import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page, Response } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * #1278 — clicking a listing goes straight to its readable address: no 308 on the way. Pending listings keep
 * the ID form and still open for their admin. Seeds its own rows through the service role; local stack only
 * (`resolveSupabaseEnv()` refuses any non-local Supabase URL).
 */

const RUN = randomUUID().slice(0, 8);
const CITY = `E2Ecity${RUN}`;
const FOOD_NAME = `E2E Links Food ${RUN}`;
const CS_NAME = `E2E Links Tafel ${RUN}`;
const PENDING_NAME = `E2E Links Pending ${RUN}`;
const ADMIN_EMAIL = `e2e-admin-1278-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;
// Open sea west of Ireland: no other seeded listing is near, so near-me returns only ours.
const LAT = 53.1;
const LNG = -12.4;

let env: SupabaseEnv;

/** Every 3xx a listing route answered while `action` ran (document loads and router fetches alike). */
async function listingRedirectsDuring(page: Page, action: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const onResponse = (res: Response) => {
    const url = new URL(res.url());
    if (
      res.status() >= 300 &&
      res.status() < 400 &&
      /^\/(p|community-services|providers)\//.test(url.pathname)
    ) {
      seen.push(`${res.status()} ${url.pathname}`);
    }
  };
  page.on('response', onResponse);
  try {
    await action();
  } finally {
    page.off('response', onResponse);
  }
  return seen;
}

/** Real login form (the profile page reads the browser session, not only the cookie). Same steps as auth.spec. */
async function signIn(page: Page): Promise<void> {
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator('input[type="email"]:visible').fill(ADMIN_EMAIL);
  await page.locator('input[type="password"]:visible').fill(PASSWORD);
  const authSet = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/set') && r.request().method() === 'POST',
    { timeout: 30_000 },
  );
  authSet.catch(() => {});
  await page.locator('button[type="submit"]:visible').click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 30_000 });
  await expect(page.locator('[data-testid="profile-menu-trigger"]')).toBeVisible({
    timeout: 30_000,
  });
  expect((await authSet).ok(), 'session cookie written').toBe(true);
}

/** The click landed on a real listing page: never the not-found page, and the name when it is known. */
async function expectListingShown(page: Page, name?: string): Promise<void> {
  await expect(page).not.toHaveTitle(/not found/i, { timeout: 60_000 });
  await expect(page.getByText(/does not exist or has been removed/i)).toHaveCount(0);
  if (name) {
    await expect(page.getByText(name, { exact: true }).locator('visible=true').first()).toBeVisible(
      {
        timeout: 60_000,
      },
    );
  }
}

/** An expired JWT, as the sb-access-token cookie holds it until the browser writes the refreshed one. */
function expiredToken(): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) - 60;
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: randomUUID(), role: 'authenticated', exp })}.sig`;
}

test.describe('issue 1278 — listing links use the readable address', () => {
  test.describe.configure({ mode: 'serial' });
  let admin: SupabaseClient;
  const providerIds: string[] = [];
  const userIds: string[] = [];
  let foodAddress: string;
  let csAddress: string;
  let pendingId: string;
  let adminId: string;

  async function insertListing(
    name: string,
    listingType: 'food' | 'ummah',
    status: string,
    createdBy: string | null = null,
  ) {
    const { data, error } = await admin
      .from('providers')
      .insert({
        provider_name: name,
        listing_type: listingType,
        address_city: CITY,
        location_latitude: LAT,
        location_longitude: LNG,
        show_address: true,
        review_status: status,
        user_created_id: createdBy,
      })
      .select('provider_id')
      .single();
    if (error) throw error;
    providerIds.push(data.provider_id);
    const { error: locError } = await admin.from('locations').insert({
      provider_id: data.provider_id,
      address_city: CITY,
      location_latitude: LAT,
      location_longitude: LNG,
      is_primary: true,
    });
    if (locError) throw locError;
    const { data: row } = await admin
      .from('providers')
      .select('listing_address')
      .eq('provider_id', data.provider_id)
      .single();
    return { id: data.provider_id as string, address: (row?.listing_address ?? '') as string };
  }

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
    userIds.push(data.user.id);
    const { error: roleError } = await admin
      .from('users')
      .upsert(
        { user_id: data.user.id, email: ADMIN_EMAIL, role: 'admin' },
        { onConflict: 'user_id' },
      );
    if (roleError) throw roleError;
    adminId = data.user.id;
    foodAddress = (await insertListing(FOOD_NAME, 'food', 'approved')).address;
    const cs = await insertListing(CS_NAME, 'ummah', 'approved', adminId);
    csAddress = cs.address;
    const { error: bookmarkError } = await admin
      .from('bookmarks')
      .insert({ user_id: adminId, provider_id: cs.id });
    if (bookmarkError) throw bookmarkError;
    pendingId = (await insertListing(PENDING_NAME, 'food', 'pending')).id;
    expect(foodAddress, 'migration 175 assigned an address').toMatch(/^e2e-links-food-/);
    expect(csAddress, 'migration 175 assigned an address').toMatch(/^e2e-links-tafel-/);
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of providerIds) await admin.from('providers').delete().eq('provider_id', id);
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  test('search grid: a click goes straight to /p/<address>', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`/food?location=${CITY}&q=${encodeURIComponent(FOOD_NAME)}`);
    const card = page.locator('div[role="button"]').filter({ hasText: FOOD_NAME }).first();
    await expect(card).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    const redirects = await listingRedirectsDuring(page, async () => {
      await card.click();
      await page.waitForURL(`**/p/${foodAddress}`, { timeout: 150_000 });
    });
    expect(redirects).toEqual([]);
    await expectListingShown(page, FOOD_NAME);
  });

  test('with an expired token cookie, a click still opens the listing (not "Provider not found")', async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    await context.addCookies([
      { name: 'sb-access-token', value: expiredToken(), url: baseURL ?? '' },
    ]);
    await page.goto(`/food?location=${CITY}&q=${encodeURIComponent(FOOD_NAME)}`);
    const card = page.locator('div[role="button"]').filter({ hasText: FOOD_NAME }).first();
    await expect(card).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    await card.click();
    await page.waitForURL(`**/p/${foodAddress}`, { timeout: 150_000 });
    await expectListingShown(page, FOOD_NAME);
  });

  test('profile saved list: a community service goes straight to /community-services/<address>', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signIn(page);
    await page.goto('/profile');
    const card = page.getByText(CS_NAME, { exact: true }).locator('visible=true').first();
    await expect(card).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    const redirects = await listingRedirectsDuring(page, async () => {
      await card.click();
      await page.waitForURL(`**/community-services/${csAddress}`, { timeout: 150_000 });
    });
    expect(redirects).toEqual([]);
    await expectListingShown(page, CS_NAME);
  });

  test('map pin: pin, then card, goes straight to /p/<address>', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`/food?location=${CITY}&view=map`);
    // Pins only (role=button); the selection ring is also a marker.
    const markers = page.locator('.leaflet-marker-icon[role="button"]');
    await expect(markers.first()).toBeAttached({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    // Which pins exist and where the map opens depends on the data, so the first marker can be off-screen:
    // click the first one a user can actually see.
    const inView = () =>
      markers.evaluateAll((els) =>
        els.findIndex((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.width > 0 &&
            r.top >= 0 &&
            r.left >= 0 &&
            r.bottom <= innerHeight &&
            r.right <= innerWidth
          );
        }),
      );
    await expect.poll(inView, { timeout: 30_000 }).toBeGreaterThanOrEqual(0);
    const pin = markers.nth(await inView());
    const redirects = await listingRedirectsDuring(page, async () => {
      await pin.click();
      // #1249: a pin tap shows the preview card first; the card opens the page.
      await page.getByTestId('pin-preview-card').getByRole('button').first().click();
      // Other approved listings with a location may share the map, so the first pin can be any of them;
      // every approved listing has an address, and the click must land on it (not an ID) with no 3xx.
      await page.waitForURL((url) => /^\/p\/[a-z0-9]+(-[a-z0-9]+)*$/.test(url.pathname), {
        timeout: 150_000,
      });
      expect(page.url()).not.toMatch(/\/p\/[0-9a-f]{8}-[0-9a-f]{4}-/);
    });
    expect(redirects).toEqual([]);
    await expectListingShown(page);
  });

  test('near me: a click goes straight to /p/<address>', async ({ page, context }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: LAT, longitude: LNG });
    await page.goto('/food?near_me=1');
    const card = page.locator('div[role="button"]').filter({ hasText: FOOD_NAME }).first();
    await expect(card).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    const redirects = await listingRedirectsDuring(page, async () => {
      await card.click();
      await page.waitForURL(`**/p/${foodAddress}`, { timeout: 150_000 });
    });
    expect(redirects).toEqual([]);
    await expectListingShown(page, FOOD_NAME);
  });

  test('share button copies the full address URL', async ({ page, context, baseURL }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // Force the clipboard path: headless Chromium may expose navigator.share.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    });
    await page.goto(`/p/${foodAddress}`);
    // The share button is icon-only with no accessible name (pre-existing); it sits right after Save.
    const share = page
      .getByRole('button', { name: /^(Save|Speichern)$/ })
      .first()
      .locator('xpath=following-sibling::button[1]');
    await expect(share).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    await share.click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 15_000 })
      .toBe(`${new URL(baseURL ?? '').origin}/p/${foodAddress}`);
  });

  test('a pending listing keeps the ID link and opens for its admin', async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page);

    await page.goto(`/food?location=${CITY}&status=pending`);
    const card = page.locator('div[role="button"]').filter({ hasText: PENDING_NAME }).first();
    await expect(card).toBeVisible({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    const redirects = await listingRedirectsDuring(page, async () => {
      await card.click();
      await page.waitForURL(`**/p/${pendingId}`, { timeout: 150_000 });
    });
    expect(redirects).toEqual([]);
    await expect(
      page.getByText(PENDING_NAME, { exact: true }).locator('visible=true').first(),
    ).toBeVisible({
      timeout: 60_000,
    });
    await expect(
      page
        .getByText(/pending review|wird geprüft/i)
        .locator('visible=true')
        .first(),
    ).toBeVisible();
  });
});
