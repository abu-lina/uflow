import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * #1313 — "Report this listing" on provider and community-service pages.
 * The route checks use a real user token against the real database (no mocked client), see the TRAP
 * "mocked identity hid an auth bug". Needs migration 182. Creates real auth users, so it only runs
 * against the local stack: `resolveSupabaseEnv()` refuses any non-local Supabase URL.
 */

const RUN = randomUUID().slice(0, 8);
const EMAIL = `e2e-report-1313-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;

let env: SupabaseEnv;
let admin: SupabaseClient;
let userId: string;
let providerId: string;
let serviceId: string;

async function setLanguage(page: Page, lang: string): Promise<void> {
  // One init script per page (TRAP: locale test passes on the fallback language).
  // The halal info popup opens by itself on a phone listing visit and covers the page; mark it as seen.
  await page.addInitScript((l) => {
    localStorage.setItem('preferred-language', l);
    localStorage.setItem('uf_halal_popup_view_count', '10');
  }, lang);
}

async function signIn(page: Page): Promise<void> {
  const tokenRes = await page
    .context()
    .request.post(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
      headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
      data: { email: EMAIL, password: PASSWORD },
    });
  expect(tokenRes.ok(), 'password sign-in').toBe(true);
  const { access_token, refresh_token } = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const setRes = await page.context().request.post('/api/auth/set', {
    data: { access_token, refresh_token },
  });
  expect(setRes.ok(), 'cookie write via /api/auth/set').toBe(true);
}

/** Through the real login form, as a user does: the page's auth state comes from the browser session. */
async function logInViaForm(page: Page): Promise<void> {
  await page.locator('input[type="email"]:visible').fill(EMAIL);
  await page.locator('input[type="password"]:visible').fill(PASSWORD);
  await page.locator('button[type="submit"]:visible').click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
}

/** Open the login page with a return path, log in, land on that page. */
async function logInTo(page: Page, path: string): Promise<void> {
  // 'load' so hydration is complete before the submit click (e2e/auth.spec.ts).
  await page.goto(`/login?returnUrl=${encodeURIComponent(path)}`, { waitUntil: 'load' });
  await logInViaForm(page);
}

async function reportsFor(
  listingId: string,
): Promise<Array<{ reason: string; note: string | null }>> {
  const { data, error } = await admin
    .from('listing_reports')
    .select('reason, note')
    .eq('provider_id', listingId)
    .eq('reporter_user_id', userId);
  if (error) throw error;
  return data as Array<{ reason: string; note: string | null }>;
}

async function insertListing(name: string, listingType: 'food' | 'ummah'): Promise<string> {
  const { data, error } = await admin
    .from('providers')
    .insert({
      provider_name: name,
      listing_type: listingType,
      address_city: 'Berlin',
      review_status: 'approved',
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  return data.provider_id as string;
}

test.describe('issue 1313 — report this listing', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    providerId = await insertListing(`E2E Report Bakery ${RUN}`, 'food');
    serviceId = await insertListing(`E2E Report Mosque ${RUN}`, 'ummah');
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of [providerId, serviceId]) {
      if (!id) continue;
      await admin.from('listing_reports').delete().eq('provider_id', id);
      await admin.from('providers').delete().eq('provider_id', id);
    }
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  test('route, no mock: a real token creates a row; signed out is 401; an unknown listing is 404 with no row', async ({
    page,
    request,
  }) => {
    const body = { listingType: 'provider', listingId: providerId, reason: 'wrong_info', note: '' };

    const anon = await request.post('/api/listings/report', { data: body });
    expect(anon.status()).toBe(401);
    expect(await reportsFor(providerId)).toEqual([]);

    await signIn(page);
    const ok = await page.context().request.post('/api/listings/report', { data: body });
    expect(ok.status()).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });
    expect(await reportsFor(providerId)).toEqual([{ reason: 'wrong_info', note: null }]);

    const ghost = randomUUID();
    const missing = await page
      .context()
      .request.post('/api/listings/report', { data: { ...body, listingId: ghost } });
    expect(missing.status()).toBe(404);
    const { count } = await admin
      .from('listing_reports')
      .select('id', { count: 'exact', head: true })
      .eq('provider_id', ghost);
    expect(count).toBe(0);
  });

  test('desktop, keyboard only: open, choose a reason with the arrows, type a note, send; focus returns', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInTo(page, `/p/${providerId}`);

    const trigger = page.getByRole('button', { name: 'Report this listing' });
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await expect(dialog).toBeVisible();
    const first = dialog.getByRole('radio', { name: 'Alcohol sold' });
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(dialog.getByRole('radio', { name: 'Pork sold' })).toBeChecked();
    // The chosen reason is filled in brand teal (primary-dark, about 4.9:1 on white), not the forms plugin's blue.
    await expect(dialog.getByRole('radio', { name: 'Pork sold' })).toHaveCSS(
      'background-color',
      /^rgb\(7[34], 120, 120\)$/,
    );

    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('textbox', { name: /Note/ })).toBeFocused();
    await page.keyboard.type('Pork on the menu');
    await page.keyboard.press('Tab'); // Cancel
    await page.keyboard.press('Tab'); // Send report
    await expect(dialog.getByRole('button', { name: 'Send report' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByText('Thanks, our team will review it.')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await reportsFor(providerId)).toContainEqual({
      reason: 'halal_pork',
      note: 'Pork on the menu',
    });
  });

  test('duplicate: the same listing + reason again shows the same thank-you and adds no row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInTo(page, `/p/${providerId}`);
    const before = (await reportsFor(providerId)).length;

    await page.getByRole('button', { name: 'Report this listing' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Pork sold' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();

    await expect(page.getByText('Thanks, our team will review it.')).toBeVisible();
    expect((await reportsFor(providerId)).length).toBe(before);
  });

  test('signed out: "Sign in to report" goes to login and back to the same page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await page.goto(`/p/${providerId}`);
    const listingPath = new URL(page.url()).pathname;

    await page.getByRole('link', { name: 'Sign in to report' }).click();
    await page.waitForURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe(listingPath);

    // Logging in brings me back to the same listing, now with the report control.
    await page.waitForLoadState('load');
    await logInViaForm(page);
    await expect(page).toHaveURL((url) => url.pathname === listingPath);
    await expect(page.getByRole('button', { name: 'Report this listing' })).toBeVisible();
  });

  test('phone, Arabic, community service: the sheet sends a report in my language', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setLanguage(page, 'ar');
    await logInTo(page, `/community-services/${serviceId}`);

    // A real Arabic string, not the German fallback.
    const trigger = page.getByRole('button', { name: 'الإبلاغ عن هذا الإدراج' });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'الإبلاغ عن هذا الإدراج' });
    await dialog.getByRole('radio', { name: 'معلومات خاطئة أو قديمة' }).check();
    const send = dialog.getByRole('button', { name: 'إرسال البلاغ' });
    await expect(send).toBeInViewport();
    await send.click();

    await expect(page.getByText('شكرًا، سيراجعه فريقنا.')).toBeVisible();
    expect(await reportsFor(serviceId)).toEqual([{ reason: 'wrong_info', note: null }]);
  });
  test('6th report in 24 h: I see "please try again tomorrow" and no row is created', async ({
    page,
  }) => {
    // Top up to exactly 5 reports in the last 24 h, then send a 6th through the form.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await admin
      .from('listing_reports')
      .select('id', { count: 'exact', head: true })
      .eq('reporter_user_id', userId)
      .gte('created_at', since);
    if (error) throw error;
    const filler = [
      'fake_or_scam',
      'haram_or_offensive',
      'halal_alcohol',
      'wrong_info',
      'halal_pork',
    ];
    const have = new Set((await reportsFor(providerId)).map((r) => r.reason));
    const rows = filler
      .filter((reason) => !have.has(reason))
      .slice(0, 5 - (count ?? 0))
      .map((reason) => ({ provider_id: providerId, reporter_user_id: userId, reason }));
    if (rows.length) {
      const { error: insertError } = await admin.from('listing_reports').insert(rows);
      if (insertError) throw insertError;
    }
    const before = await reportsFor(providerId);

    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInTo(page, `/p/${providerId}`);
    await page.getByRole('button', { name: 'Report this listing' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Gambling' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();

    await expect(dialog.getByRole('alert')).toContainText('Please try again tomorrow.');
    await expect(dialog.getByRole('radio', { name: 'Gambling' })).toBeChecked();
    expect(await reportsFor(providerId)).toEqual(before);
  });
});
