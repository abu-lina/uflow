import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * Issue 1319: the admin halal page for stores, in a real browser.
 *
 * "real database" needs migration 180 (store questions, gate, store_rules_checked_at). CI starts a
 * fresh local stack with every migration, so it always runs there; a lane's shared local stack may
 * be older, and lanes never migrate it, so outside CI those tests skip when 180 is missing.
 * "screens" stubs only GET /api/admin/providers/[id] so the layout can be checked at 390 and 1280 px
 * on any local stack; it writes screenshots to .lane-evidence/1319-*.png.
 *
 * Creates real auth users and provider rows, so it only runs against the local stack:
 * resolveSupabaseEnv() refuses any non-local Supabase URL.
 */

const ADMIN_EMAIL = `e2e-1319-admin-${randomUUID()}@uflow.test`;
const ADMIN_PASSWORD = `e2e-1319-${randomUUID()}`;
const BASE = ['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco'];
const GROCERY = [...BASE, 'halal_meat_only', 'no_pork_products'];
const CLOTHING = [...BASE, 'modest_clothing'];
const allYes = (qs: string[]) => Object.fromEntries(qs.map((q) => [q, true]));

let env: SupabaseEnv;
let admin: SupabaseClient;
let adminUserId: string;
const seededProviderIds: string[] = [];

// Same cookie contract as issue548-halal-review.spec.ts.
async function signIn(page: Page): Promise<void> {
  const tokenRes = await page
    .context()
    .request.post(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
      headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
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
  const url = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
  await page.context().addCookies([
    { name: 'sb-access-token', value: access_token, url, httpOnly: true, sameSite: 'Lax' },
    { name: 'sb-refresh-token', value: refresh_token, url, httpOnly: true, sameSite: 'Lax' },
  ]);
}

test.beforeAll(async () => {
  env = resolveSupabaseEnv();
  admin = createClient(env.apiUrl, env.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  adminUserId = data.user.id;
  const { error: roleError } = await admin
    .from('users')
    .upsert({ user_id: adminUserId, email: ADMIN_EMAIL, role: 'admin' }, { onConflict: 'user_id' });
  if (roleError) throw roleError;
});

test.afterAll(async () => {
  if (!admin) return;
  for (const id of seededProviderIds) await admin.from('providers').delete().eq('provider_id', id);
  if (adminUserId) await admin.auth.admin.deleteUser(adminUserId);
});

const approveButton = (page: Page) => page.getByRole('button', { name: /^(Genehmigen|Approve)$/ });

test.describe('issue 1319: real database (migration 180)', () => {
  test.beforeAll(async () => {
    const { error } = await admin.rpc('store_halal_questions', { p_category_id: null });
    const has180 = !error;
    test.skip(!has180 && !process.env.CI, 'local stack has no migration 180; CI runs this');
    expect(has180, 'migration 180 must exist in CI').toBe(true);
  });

  async function categoryId(slug: string): Promise<string> {
    const { data, error } = await admin
      .from('categories')
      .select('category_id')
      .eq('slug', slug)
      .single();
    if (error) throw error;
    return data.category_id as string;
  }

  /** A store with its answers; approved stores pass the commit-time gate, then keep checked_at NULL. */
  async function seedStore(
    slug: string,
    answers: Record<string, boolean | null>,
    approved: boolean,
  ) {
    const { data, error } = await admin
      .from('providers')
      .insert({
        provider_name: `E2E Store 1319 ${randomUUID().slice(0, 8)}`,
        listing_type: 'store',
        category_id: await categoryId(slug),
        address_city: 'Berlin',
        contact_email: 'shop@example.com',
        review_status: 'pending',
      })
      .select('provider_id')
      .single();
    if (error) throw error;
    const id = data.provider_id as string;
    seededProviderIds.push(id);
    const { error: extError } = await admin.from('store_providers').insert({
      provider_id: id,
      verification_method: 'online',
      has_certificate: false,
      ...answers,
    });
    if (extError) throw extError;
    if (approved) {
      const { error: upError } = await admin
        .from('providers')
        .update({ review_status: 'approved' })
        .eq('provider_id', id);
      if (upError) throw upError;
    }
    return id;
  }

  async function storeState(id: string) {
    const [{ data: p }, { data: sp }] = await Promise.all([
      admin.from('providers').select('review_status').eq('provider_id', id).single(),
      admin.from('store_providers').select('store_rules_checked_at').eq('provider_id', id).single(),
    ]);
    return { status: p?.review_status, checkedAt: sp?.store_rules_checked_at };
  }

  test('a pending clothing store with modest clothing unanswered: approve disabled, one blocking question', async ({
    page,
  }) => {
    const id = await seedStore(
      'clothing-fashion',
      { ...allYes(BASE), modest_clothing: null },
      false,
    );
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit/halal`);

    await expect(page.getByRole('radiogroup')).toHaveCount(CLOTHING.length);
    await expect(approveButton(page)).toBeDisabled();
    await expect(
      page
        .getByRole('list')
        .filter({ has: page.getByRole('listitem') })
        .last()
        .getByRole('listitem'),
    ).toHaveCount(1);
  });

  test('an approved store not checked under the new rules shows the flag; approving with all yes clears it and it stays approved', async ({
    page,
  }) => {
    const id = await seedStore('groceries', allYes(GROCERY), true);
    expect(await storeState(id)).toEqual({ status: 'approved', checkedAt: null });
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit/halal`);

    await expect(page.getByRole('link', { name: 'shop@example.com' })).toHaveAttribute(
      'href',
      'mailto:shop@example.com',
    );
    await expect(approveButton(page)).toBeEnabled();
    await approveButton(page).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^(Genehmigen und veröffentlichen|Approve and publish)$/ })
      .click();

    await expect.poll(async () => (await storeState(id)).checkedAt).not.toBeNull();
    expect((await storeState(id)).status).toBe('approved');

    await page.goto(`/dashboard/providers/${id}/edit/halal`);
    await expect(page.getByRole('radiogroup')).toHaveCount(GROCERY.length);
    await expect(page.getByRole('link', { name: 'shop@example.com' })).toHaveCount(0);
    await expect(approveButton(page)).toBeDisabled();
  });
});

test.describe('issue 1319: screens at 390 and 1280 px', () => {
  const FAKE_ID = '00000000-0000-4000-8000-000000001319';

  function stubProvider(page: Page, row: Record<string, unknown>, questions: string[]) {
    return page.route(`**/api/admin/providers/${FAKE_ID}`, (route) =>
      route.fulfill({
        json: {
          data: {
            provider_id: FAKE_ID,
            provider_name: 'Corner Market',
            listing_type: 'store',
            updated_at: '2026-12-31T10:00:00Z',
            contact_email: 'shop@example.com',
            contact_phone: '+49 30 1234567',
            social_website: 'https://shop.example.com',
            food_providers: null,
            ...row,
          },
          storeHalalQuestions: questions,
        },
      }),
    );
  }

  for (const width of [390, 1280]) {
    test(`pending grocery store with unmet answers, and an approved unchecked store, at ${width} px`, async ({
      page,
    }) => {
      mkdirSync('.lane-evidence', { recursive: true });
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);

      await stubProvider(
        page,
        {
          review_status: 'pending',
          store_providers: {
            ...allYes(GROCERY),
            no_riba: false,
            halal_meat_only: null,
            has_certificate: true,
            certificate_url: 'https://cdn.example.com/cert.pdf',
          },
        },
        GROCERY,
      );
      await page.goto(`/dashboard/providers/${FAKE_ID}/edit/halal`);
      await expect(page.getByRole('radiogroup')).toHaveCount(GROCERY.length);
      await expect(approveButton(page)).toBeDisabled();
      await page.getByRole('radiogroup').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.lane-evidence/1319-blocked-${width}.png` });
      // Keyboard: answering the open questions with the keyboard enables approve.
      for (const q of [0, 4]) {
        const yes = page.getByRole('radiogroup').nth(q).getByRole('radio').first();
        await yes.focus();
        await page.keyboard.press('Enter');
        await expect(yes).toHaveAttribute('aria-checked', 'true');
      }
      await expect(approveButton(page)).toBeEnabled();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
      // Scrolls the answered questions and the enabled approve button into one frame.
      await page.getByRole('radiogroup').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.lane-evidence/1319-pending-${width}.png` });

      await page.unroute(`**/api/admin/providers/${FAKE_ID}`);
      await stubProvider(page, { review_status: 'approved', store_providers: null }, BASE);
      await page.goto(`/dashboard/providers/${FAKE_ID}/edit/halal`);
      await expect(page.getByRole('link', { name: 'shop@example.com' })).toBeVisible();
      await page.getByRole('link', { name: 'shop@example.com' }).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `.lane-evidence/1319-not-checked-${width}.png`,
        fullPage: true,
      });
    });
  }
});
