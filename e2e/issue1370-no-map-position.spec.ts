import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * Issue 1370: admins see approved listings with no map position, with the reason, instead of
 * finding them by accident. Real auth users and real rows on the local stack only
 * (`resolveSupabaseEnv()` refuses any non-local Supabase URL).
 */

const RUN = randomUUID().slice(0, 8);
const ADMIN_EMAIL = `e2e-1370-admin-${RUN}@uflow.test`;
const USER_EMAIL = `e2e-1370-user-${RUN}@uflow.test`;
const PASSWORD = `e2e-1370-${randomUUID()}`;
const name = (label: string) => `E2E 1370 ${label} ${RUN}`;

let env: SupabaseEnv;
let admin: SupabaseClient;
const userIds: string[] = [];
const providerIds: Record<string, string> = {};

// Real session tokens through /api/auth/set, plus non-Secure copies (see issue548 for why).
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
  const url = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
  await page.context().addCookies([
    { name: 'sb-access-token', value: access_token, url, httpOnly: true, sameSite: 'Lax' },
    { name: 'sb-refresh-token', value: refresh_token, url, httpOnly: true, sameSite: 'Lax' },
  ]);
}

async function createUser(email: string, role: 'admin' | 'user'): Promise<void> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  userIds.push(data.user.id);
  if (role === 'admin') {
    const { error: roleError } = await admin
      .from('users')
      .upsert({ user_id: data.user.id, email, role: 'admin' }, { onConflict: 'user_id' });
    if (roleError) throw roleError;
  }
}

async function seed(
  key: string,
  provider: Record<string, unknown>,
  location?: Record<string, unknown>,
): Promise<void> {
  const { data, error } = await admin
    .from('providers')
    .insert({
      provider_name: name(key),
      listing_type: 'ummah',
      review_status: 'approved',
      ...provider,
    })
    .select('provider_id')
    .single();
  if (error) throw new Error(`seed ${key}: ${error.message}`);
  providerIds[key] = data.provider_id as string;
  if (location) {
    const { error: locError } = await admin
      .from('locations')
      .insert({ provider_id: data.provider_id, is_primary: true, ...location });
    if (locError) throw new Error(`seed ${key} location: ${locError.message}`);
  }
}

test.describe('issue 1370: no map position list', () => {
  test.beforeAll(async () => {
    env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await createUser(ADMIN_EMAIL, 'admin');
    await createUser(USER_EMAIL, 'user');

    await seed('NoStreet', { address_street: null, address_city: 'Berlin' });
    await seed(
      'BadStreet',
      { address_street: 'Heidesraße 149', address_city: 'Aachen' },
      { address_street: 'Heidesraße 149', address_city: 'Aachen' },
    );
    await seed(
      'OnMap',
      { address_street: 'Hauptstr. 1', address_city: 'Ulm' },
      {
        address_street: 'Hauptstr. 1',
        address_city: 'Ulm',
        location_latitude: 48.4,
        location_longitude: 9.99,
      },
    );
    await seed('Delivery', { address_street: 'Virtual Venue', address_city: 'Berlin' });
    await seed('Pending', {
      address_street: null,
      address_city: 'Berlin',
      review_status: 'pending',
    });
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of Object.values(providerIds)) {
      await admin.from('locations').delete().eq('provider_id', id);
      await admin.from('providers').delete().eq('provider_id', id);
    }
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  test('when an admin opens the list, they see every approved listing with no map position, with its reason', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, ADMIN_EMAIL);
    await page.goto('/dashboard/providers/no-position');

    const noStreet = page.getByRole('row', { name: new RegExp(name('NoStreet')) });
    await expect(noStreet).toBeVisible();
    await expect(noStreet).toContainText('No street');
    const badStreet = page.getByRole('row', { name: new RegExp(name('BadStreet')) });
    await expect(badStreet).toContainText('Street not found on the map');
    await expect(badStreet).toContainText('Aachen');

    for (const hidden of ['OnMap', 'Delivery', 'Pending']) {
      await expect(page.getByText(name(hidden))).toHaveCount(0);
    }
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/No map position \(\d+\)/);
  });

  test('when I click a row Edit link, I land on that listing admin edit page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, ADMIN_EMAIL);
    await page.goto('/dashboard/providers/no-position');
    await page
      .getByRole('row', { name: new RegExp(name('BadStreet')) })
      .getByRole('link', { name: /edit/i })
      .click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/providers/${providerIds.BadStreet}/edit$`));
  });

  test('on mobile, each listing is one stacked row that links to Edit, with no horizontal scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ADMIN_EMAIL);
    await page.goto('/dashboard/providers/no-position');
    const row = page.getByRole('link', { name: new RegExp(name('NoStreet')) });
    await expect(row).toBeVisible();
    await expect(row).toContainText('No street');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/providers/${providerIds.NoStreet}/edit$`));
  });

  test('when a listing has no map position, its admin edit page shows a badge with the reason', async ({
    page,
  }) => {
    await signIn(page, ADMIN_EMAIL);
    await page.goto(`/dashboard/providers/${providerIds.BadStreet}/edit`);
    const badge = page.getByTestId('no-map-position-badge');
    await expect(badge).toContainText('No map position');
    await expect(badge).toContainText('Street not found on the map');
    // One sentence for screen readers: 'No map position: Street not found on the map'.
    await expect(badge).toHaveText(/No map position:\s*Street not found on the map/);

    await page.goto(`/dashboard/providers/${providerIds.OnMap}/edit`);
    // Rendered only after the provider loaded, so the badge check below is not vacuous.
    await expect(page.getByRole('button', { name: /delete provider/i })).toBeVisible();
    await expect(page.getByTestId('no-map-position-badge')).toHaveCount(0);
  });

  test('while saving, Save says Saving... and Approve and Reject are disabled until the save finishes', async ({
    page,
  }) => {
    await signIn(page, ADMIN_EMAIL);
    await page.goto(`/dashboard/providers/${providerIds.NoStreet}/edit`);
    await expect(page.getByTestId('no-map-position-badge')).toBeVisible();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/admin/edit-provider', async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });
    const save = page.getByRole('button', { name: /save changes/i });
    await save.click();
    await expect(save).toBeDisabled();
    await expect(save).toContainText('Saving...');
    await expect(page.getByRole('button', { name: /approve/i })).toBeDisabled();
    await expect(page.getByRole('button', { name: /reject/i })).toBeDisabled();
    release();
    await expect(save).toBeEnabled();
    await expect(page.getByRole('button', { name: /approve/i })).toBeEnabled();
    await expect(page.getByRole('button', { name: /reject/i })).toBeEnabled();
  });

  test('(I2) a stale address draft the admin did not touch cannot change the address or clear the pin', async ({
    page,
  }) => {
    await seed(
      'Drafted',
      { address_street: 'Neue Str. 2', address_city: 'Ulm' },
      {
        address_street: 'Neue Str. 2',
        address_city: 'Ulm',
        location_latitude: 48.4,
        location_longitude: 9.99,
      },
    );
    const id = providerIds.Drafted;
    await signIn(page, ADMIN_EMAIL);
    // A draft from an earlier, abandoned session: the old address, untouched (same as its baseline).
    await page.addInitScript(([key, draft]) => localStorage.setItem(key, draft), [
      `admin_edit_inline_${id}`,
      JSON.stringify({
        providerName: name('Drafted'),
        street: 'Alte Str. 1',
        zipCode: '',
        city: 'Ulm',
        country: 'DE',
        baseline: { street: 'Alte Str. 1', zipCode: '', city: 'Ulm', country: 'DE' },
      }),
    ] as const);
    await page.goto(`/dashboard/providers/${id}/edit`);
    await expect(page.getByRole('button', { name: /delete provider/i })).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().includes('/api/admin/edit-provider'));
    await page.getByRole('button', { name: /save changes/i }).click();
    expect((await saved).status()).toBe(200);

    const { data: provider } = await admin
      .from('providers')
      .select('address_street')
      .eq('provider_id', id)
      .single();
    expect(provider?.address_street).toBe('Neue Str. 2');
    const { data: locations } = await admin
      .from('locations')
      .select('address_street, location_latitude')
      .eq('provider_id', id);
    expect(locations?.[0]).toMatchObject({
      address_street: 'Neue Str. 2',
      location_latitude: 48.4,
    });
  });

  test('(4) a merely opened Locations editor cannot send an old address back or clear the pin', async ({
    page,
  }) => {
    await seed(
      'LocDraft',
      { address_street: 'Alte Str. 1', address_city: 'Ulm' },
      {
        address_street: 'Alte Str. 1',
        address_city: 'Ulm',
        location_latitude: 48.1,
        location_longitude: 9.1,
      },
    );
    const id = providerIds.LocDraft;
    await signIn(page, ADMIN_EMAIL);
    // Open the Locations editor and leave without changing anything.
    await page.goto(`/dashboard/providers/${id}/edit/locations`);
    await expect(page.locator('input[value="Alte Str. 1"]').first()).toBeVisible();

    // Meanwhile the address changes elsewhere (another admin), pin included.
    await admin.from('providers').update({ address_street: 'Neue Str. 2' }).eq('provider_id', id);
    await admin
      .from('locations')
      .update({ address_street: 'Neue Str. 2', location_latitude: 48.4, location_longitude: 9.9 })
      .eq('provider_id', id);

    // An unrelated edit-page save.
    await page.goto(`/dashboard/providers/${id}/edit`);
    await expect(page.getByRole('button', { name: /delete provider/i })).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().includes('/api/admin/edit-provider'));
    await page.getByRole('button', { name: /save changes/i }).click();
    expect((await saved).status()).toBe(200);

    const { data: locations } = await admin
      .from('locations')
      .select('address_street, location_latitude, location_longitude')
      .eq('provider_id', id);
    expect(locations?.[0]).toMatchObject({
      address_street: 'Neue Str. 2',
      location_latitude: 48.4,
      location_longitude: 9.9,
    });
  });

  test('Locations editor: edit one address and add a third location, then save: all three exist and untouched pins stay', async ({
    page,
  }) => {
    await seed('TwoLocs', { address_street: 'Hauptstr. 5', address_city: 'Ulm' });
    const id = providerIds.TwoLocs;
    const { error: locError } = await admin.from('locations').insert([
      {
        provider_id: id,
        is_primary: true,
        address_street: 'Hauptstr. 5',
        address_city: 'Ulm',
        location_latitude: 48.1,
        location_longitude: 9.1,
      },
      {
        provider_id: id,
        is_primary: false,
        address_street: 'Olgastr. 3',
        address_city: 'Ulm',
        location_latitude: 48.2,
        location_longitude: 9.2,
      },
    ]);
    if (locError) throw locError;

    await signIn(page, ADMIN_EMAIL);
    await page.goto(`/dashboard/providers/${id}/edit`);
    await expect(page.getByRole('button', { name: /delete provider/i })).toBeVisible();
    await page.goto(`/dashboard/providers/${id}/edit/locations`);
    const streets = page.getByPlaceholder('Street');
    await expect(streets).toHaveCount(2);
    // `next dev` runs the editor's load effect twice (StrictMode); let both loads land before typing.
    await page.waitForLoadState('networkidle');
    await streets.nth(1).fill('Olgastr. 9');
    await page.getByRole('button', { name: 'Add location' }).click();
    await expect(streets).toHaveCount(3);
    await streets.nth(2).fill('Münsterplatz 1');
    await page.getByPlaceholder('City').nth(2).fill('Ulm');
    await expect(streets.nth(1)).toHaveValue('Olgastr. 9');
    await page
      .getByRole('button', { name: /^save$/i })
      .last()
      .click();

    await page.goto(`/dashboard/providers/${id}/edit`);
    await expect(page.getByRole('button', { name: /delete provider/i })).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().includes('/api/admin/edit-provider'));
    await page.getByRole('button', { name: /save changes/i }).click();
    expect((await saved).status()).toBe(200);

    const { data } = await admin
      .from('locations')
      .select('address_street, location_latitude, location_longitude, is_primary')
      .eq('provider_id', id)
      .order('created_at');
    const rows = data ?? [];
    console.log('locations after save:', JSON.stringify(rows));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.address_street).sort()).toEqual([
      'Hauptstr. 5',
      'Münsterplatz 1',
      'Olgastr. 9',
    ]);
    expect(rows.find((r) => r.address_street === 'Hauptstr. 5')).toMatchObject({
      location_latitude: 48.1,
      location_longitude: 9.1,
    });
  });

  test('when the list fails to load, Retry re-fetches without a reload', async ({ page }) => {
    await signIn(page, ADMIN_EMAIL);
    let fail = true;
    await page.route('**/api/admin/no-map-position', (route) =>
      fail ? route.fulfill({ status: 500, body: '{}' }) : route.continue(),
    );
    await page.goto('/dashboard/providers/no-position');
    await expect(page.getByRole('alert').filter({ hasText: /could not load/i })).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: /try again/i }).click();
    await expect(page.getByRole('row', { name: new RegExp(name('NoStreet')) })).toBeVisible();
  });

  test('when every listing has a map position, the page says so', async ({ page }) => {
    await signIn(page, ADMIN_EMAIL);
    await page.route('**/api/admin/no-map-position', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }),
    );
    await page.goto('/dashboard/providers/no-position');
    await expect(page.getByText('Every approved listing has a map position.')).toBeVisible();
  });

  test('the review page links to the list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, ADMIN_EMAIL);
    await page.goto('/dashboard/providers/review');
    await page.getByRole('link', { name: /no map position/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/providers\/no-position$/);
  });

  test('a signed-out visitor is sent away by the dashboard layout', async ({ page }) => {
    await page.goto('/dashboard/providers/no-position');
    await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 20_000 });
  });

  test('a normal user is sent away by the dashboard layout and the API refuses them', async ({
    page,
  }) => {
    await signIn(page, USER_EMAIL);
    await page.goto('/dashboard/providers/no-position');
    // The redirect target may compile on first hit under `next dev`; the destination is what counts.
    await expect(page).toHaveURL(/\/food(\?|$)/, { timeout: 20_000 });
    const api = await page.context().request.get('/api/admin/no-map-position');
    expect(api.status()).toBe(403);
  });
});
