import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, runLocalPsql, type SupabaseEnv } from './fixtures';

/**
 * #1313 — "Report this listing" on provider and community-service pages.
 * The route checks use a real user token against the real database (no mocked client), see the TRAP
 * "mocked identity hid an auth bug". Needs migrations 182 and 183 (reporters need the badge rule: a
 * confirmed email and an account at least 7 days old, so the main test user is aged with psql). Creates real auth users, so it only runs
 * against the local stack: `resolveSupabaseEnv()` refuses any non-local Supabase URL.
 */

const RUN = randomUUID().slice(0, 8);
const EMAIL = `e2e-report-1313-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;
// A brand-new account: #1389 refuses its reports (UF001).
const NEW_EMAIL = `e2e-report-new-1313-${RUN}@uflow.test`;
// Its own eligible account, so the daily-limit test does not depend on the other tests' reports.
const LIMIT_EMAIL = `e2e-report-limit-1313-${RUN}@uflow.test`;

let env: SupabaseEnv;
let admin: SupabaseClient;
let userId: string;
let newUserId: string;
let limitUserId: string;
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

/**
 * Set an account's age in days: 8 meets the #1389 reporter rule, 0 is brand new. auth.users is not reachable
 * through the API, so this is one psql UPDATE on the local database (runLocalPsql refuses any other host).
 */
function ageUser(id: string, days: 0 | 8): void {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`not a user id: ${id}`);
  runLocalPsql(
    `UPDATE auth.users SET created_at = now() - interval '${days} days' WHERE id = '${id}'`,
  );
}

/** Through the real login form, as a user does: the page's auth state comes from the browser session. */
async function logInViaForm(page: Page, email = EMAIL): Promise<void> {
  await page.locator('input[type="email"]:visible').fill(email);
  await page.locator('input[type="password"]:visible').fill(PASSWORD);
  await page.locator('button[type="submit"]:visible').click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
}

/** Open the login page with a return path, log in, land on that page. */
async function logInTo(page: Page, path: string, email = EMAIL): Promise<void> {
  // 'load' so hydration is complete before the submit click (e2e/auth.spec.ts).
  await page.goto(`/login?returnUrl=${encodeURIComponent(path)}`, { waitUntil: 'load' });
  await logInViaForm(page, email);
}

/**
 * Log the main (eligible) user in through the form, then make the account 8 days old again. The login form's
 * email pre-check (/api/check-email-exists) did not find a backdated account on the shared local stack
 * (2400+ users), so the account is briefly brand new while it logs in; reports are checked at send time.
 */
async function logInEligible(page: Page, path: string, id = userId, email = EMAIL): Promise<void> {
  ageUser(id, 0);
  try {
    await logInTo(page, path, email);
  } finally {
    ageUser(id, 8);
  }
}

async function reportsFor(
  listingId: string,
  reporter = userId,
): Promise<Array<{ reason: string; note: string | null }>> {
  const { data, error } = await admin
    .from('listing_reports')
    .select('reason, note')
    .eq('provider_id', listingId)
    .eq('reporter_user_id', reporter);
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
    ageUser(userId, 8);
    const fresh = await admin.auth.admin.createUser({
      email: NEW_EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
    if (fresh.error) throw fresh.error;
    newUserId = fresh.data.user.id;
    const limited = await admin.auth.admin.createUser({
      email: LIMIT_EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
    if (limited.error) throw limited.error;
    limitUserId = limited.data.user.id;
    ageUser(limitUserId, 8);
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
    if (newUserId) await admin.auth.admin.deleteUser(newUserId);
    if (limitUserId) await admin.auth.admin.deleteUser(limitUserId);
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
    await logInEligible(page, `/p/${providerId}`);

    const trigger = page.getByRole('button', { name: 'Report this listing' });
    // The trigger hugs its text: empty space beside it must not open the form.
    expect((await trigger.boundingBox())?.width ?? 999).toBeLessThan(240);
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await expect(dialog).toBeVisible();
    const first = dialog.getByRole('radio', { name: 'Alcohol sold' });
    // PO 2027-01-02: compact rows (about 36 px, text-sm); the whole row is the click target.
    const row = dialog.locator('label').filter({
      has: page.getByRole('radio', { name: 'Alcohol sold' }),
    });
    const rowBox = await row.boundingBox();
    expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(34);
    expect(rowBox?.height ?? 99).toBeLessThanOrEqual(38);
    // text-sm, the same size as the form's other small labels (the Note label).
    const size = (el: Element) => getComputedStyle(el).fontSize;
    expect(await row.evaluate(size)).toBe(
      await dialog.locator('label', { hasText: 'Note' }).evaluate(size),
    );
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
    await logInEligible(page, `/p/${providerId}`);
    // A reason no other test uses, sent twice here: the test stands alone.
    const scamRows = async () =>
      (await reportsFor(providerId)).filter((r) => r.reason === 'fake_or_scam').length;
    expect(await scamRows()).toBe(0);

    for (let send = 1; send <= 2; send++) {
      await page.getByRole('button', { name: 'Report this listing' }).click();
      const dialog = page.getByRole('dialog', { name: 'Report this listing' });
      await dialog.getByRole('radio', { name: 'Fake listing or scam' }).check();
      await dialog.getByRole('button', { name: 'Send report' }).click();
      await expect(page.getByText('Thanks, our team will review it.').first()).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(await scamRows()).toBe(1);
    }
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
    ageUser(userId, 0); // see logInEligible
    try {
      await logInViaForm(page);
    } finally {
      ageUser(userId, 8);
    }
    await expect(page).toHaveURL((url) => url.pathname === listingPath);
    await expect(page.getByRole('button', { name: 'Report this listing' })).toBeVisible();
  });

  test('phone, Arabic, community service: the sheet sends a report in my language', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setLanguage(page, 'ar');
    await logInEligible(page, `/community-services/${serviceId}`);

    // A real Arabic string, not the German fallback.
    const trigger = page.getByRole('button', { name: 'الإبلاغ عن هذا الإدراج' });
    await expect(trigger).toBeVisible();
    expect((await trigger.boundingBox())?.width ?? 999).toBeLessThan(240);
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'الإبلاغ عن هذا الإدراج' });
    await dialog.getByRole('radio', { name: 'معلومات خاطئة أو قديمة' }).check();
    const send = dialog.getByRole('button', { name: 'إرسال البلاغ' });
    await expect(send).toBeInViewport();
    // PO item 12: on a phone Cancel and Send sit side by side, equal width (house footer); RTL mirrors it.
    const cancelBox = await dialog.getByRole('button', { name: 'إلغاء' }).boundingBox();
    const sendBox = await send.boundingBox();
    expect(Math.abs((cancelBox?.y ?? 0) - (sendBox?.y ?? 999))).toBeLessThanOrEqual(1);
    expect(Math.abs((cancelBox?.width ?? 0) - (sendBox?.width ?? 999))).toBeLessThanOrEqual(1);
    expect(cancelBox?.x ?? 0).toBeGreaterThan(sendBox?.x ?? 0);
    await send.click();

    await expect(page.getByText('شكرًا، سيراجعه فريقنا.')).toBeVisible();
    expect(await reportsFor(serviceId)).toEqual([{ reason: 'wrong_info', note: null }]);
  });
  test('6th report in 24 h: I see "please try again tomorrow" and no row is created', async ({
    page,
  }) => {
    // Its own eligible account with exactly 5 reports in the last 24 h, then a 6th through the form.
    const rows = [
      'fake_or_scam',
      'haram_or_offensive',
      'halal_alcohol',
      'wrong_info',
      'halal_pork',
    ].map((reason) => ({ provider_id: providerId, reporter_user_id: limitUserId, reason }));
    const { error: insertError } = await admin.from('listing_reports').insert(rows);
    if (insertError) throw insertError;
    const before = await reportsFor(providerId, limitUserId);
    expect(before).toHaveLength(5);

    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInEligible(page, `/p/${providerId}`, limitUserId, LIMIT_EMAIL);
    await page.getByRole('button', { name: 'Report this listing' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Gambling' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();

    await expect(dialog.getByRole('alert')).toContainText('Please try again tomorrow.');
    await expect(dialog.getByRole('radio', { name: 'Gambling' })).toBeChecked();
    expect(await reportsFor(providerId, limitUserId)).toEqual(before);
  });
  test('a brand-new account is refused: I see when I can report, no thank-you, and no row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInTo(page, `/p/${providerId}`, NEW_EMAIL);
    await page.getByRole('button', { name: 'Report this listing' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Gambling' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();

    await expect(dialog.getByRole('alert')).toContainText(
      'You can report listings once your email is confirmed and your account is at least 7 days old.',
    );
    await expect(page.getByText('Thanks, our team will review it.')).toHaveCount(0);
    const { count, error } = await admin
      .from('listing_reports')
      .select('id', { count: 'exact', head: true })
      .eq('reporter_user_id', newUserId);
    if (error) throw error;
    expect(count).toBe(0);
  });
  test('focused links and buttons stay readable: Sign in (401) and Try again are primary-dark; no Send after 401', async ({
    page,
  }) => {
    const PRIMARY_DARK = /^rgb\(7[34], 120, 120\)$/;
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await logInEligible(page, `/p/${providerId}`);
    // Faked answers: this test is about how the states look, not about the route.
    let reply = { status: 401, json: { code: 'UNAUTHENTICATED' } };
    await page.route('**/api/listings/report', (r) => r.fulfill(reply));

    await page.getByRole('button', { name: 'Report this listing' }).click();
    let dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Gambling' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();
    const signIn = dialog.getByRole('link', { name: 'Sign in' });
    await expect(signIn).toBeFocused();
    // globals.css a:focus paints links primary-light (~1.5:1 on the banner); this link must not follow it.
    await expect(signIn).toHaveCSS('color', PRIMARY_DARK);
    await expect(dialog.getByRole('button', { name: 'Send report' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    reply = { status: 500, json: { code: 'UNKNOWN' } };
    await page.getByRole('button', { name: 'Report this listing' }).click();
    dialog = page.getByRole('dialog', { name: 'Report this listing' });
    await dialog.getByRole('radio', { name: 'Gambling' }).check();
    await dialog.getByRole('button', { name: 'Send report' }).click();
    const retry = dialog.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeFocused();
    await expect(retry).toHaveCSS('color', PRIMARY_DARK);
    const size = (el: Element) => getComputedStyle(el).fontSize;
    expect(await retry.evaluate(size)).toBe(
      await dialog.locator('p', { hasText: "Couldn't send" }).evaluate(size),
    );
  });

  test('signed out: the "Sign in to report" link keeps its colour when focused', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setLanguage(page, 'en');
    await page.goto(`/p/${providerId}`);
    const link = page.getByRole('link', { name: 'Sign in to report' });
    await expect(link).toBeVisible();
    const color = (el: Element) => getComputedStyle(el).color;
    const before = await link.evaluate(color);
    await link.focus();
    await expect(link).toBeFocused();
    // Links fade colour over 200 ms (globals.css); read after the transition, or the old colour passes.
    await page.waitForTimeout(400);
    expect(await link.evaluate(color)).toBe(before);
  });
});
