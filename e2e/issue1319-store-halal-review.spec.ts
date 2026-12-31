import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * Issue 1319: the admin halal page and the provider edit page for stores, in a real browser against
 * the real database (migration 180: store questions, gate, store_rules_checked_at).
 *
 * CI starts a fresh local stack with every migration, so these always run there. A lane's shared
 * local stack may be older, and lanes never migrate it, so outside CI they skip when 180 is missing.
 *
 * "captures" writes screenshots of every AC case at 390 and 1280 px plus one Arabic (RTL) capture to
 * .lane-evidence/1319/. It only runs with CAPTURE_1319=1 (evidence for the PR, not a CI check).
 *
 * Creates real auth users and provider rows, so it only runs against the local stack:
 * resolveSupabaseEnv() refuses any non-local Supabase URL.
 */

const ADMIN_EMAIL = `e2e-1319-admin-${randomUUID()}@uflow.test`;
const ADMIN_PASSWORD = `e2e-1319-${randomUUID()}`;
const BASE = ['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco'];
const GROCERY = [...BASE, 'halal_meat_only', 'no_pork_products'];
const CLOTHING = [...BASE, 'modest_clothing'];
const COSMETICS = [...BASE, 'no_pork_alcohol_ingredients'];
const allYes = (qs: string[]) => Object.fromEntries(qs.map((q) => [q, true]));
const EVIDENCE = '.lane-evidence/1319';

let env: SupabaseEnv;
let admin: SupabaseClient;
let adminUserId: string;
let has180 = false;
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

async function categoryId(slug: string): Promise<string> {
  const { data, error } = await admin
    .from('categories')
    .select('category_id')
    .eq('slug', slug)
    .single();
  if (error) throw error;
  return data.category_id as string;
}

interface SeedOptions {
  answers?: Record<string, boolean | null> | null;
  approved?: boolean;
  certificate?: boolean;
  contacts?: boolean;
}

/** A store with its answers (null = no store_providers row). Approved stores pass the commit-time
 *  gate, then keep store_rules_checked_at NULL: an approved store not checked under the new rules. */
async function seedStore(slug: string, opts: SeedOptions = {}): Promise<string> {
  const { data, error } = await admin
    .from('providers')
    .insert({
      provider_name: `E2E Store 1319 ${slug} ${randomUUID().slice(0, 6)}`,
      listing_type: 'store',
      category_id: await categoryId(slug),
      address_city: 'Berlin',
      review_status: 'pending',
      ...(opts.contacts === false
        ? {}
        : {
            contact_email: 'shop@example.com',
            contact_phone: '+49 30 1234567',
            social_website: 'https://shop.example.com',
          }),
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  const id = data.provider_id as string;
  seededProviderIds.push(id);
  if (opts.answers !== null) {
    const { error: extError } = await admin.from('store_providers').insert({
      provider_id: id,
      verification_method: 'online',
      has_certificate: opts.certificate === true,
      certificate_url: opts.certificate ? 'https://cdn.example.com/1319-cert.pdf' : null,
      ...(opts.answers ?? {}),
    });
    if (extError) throw extError;
  }
  if (opts.approved) {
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

const halalApprove = (page: Page) =>
  page.getByRole('button', { name: /^(Genehmigen|Approve)$/ }).first();
const gateList = (page: Page) =>
  page.getByRole('list', { name: /^(Can't approve yet:|Noch nicht freigebbar:)$/ });

async function confirmApprove(page: Page) {
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(Genehmigen und veröffentlichen|Approve and publish)$/ })
    .click();
}

test.beforeAll(async () => {
  env = resolveSupabaseEnv();
  admin = createClient(env.apiUrl, env.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: probe } = await admin.rpc('store_halal_questions', { p_category_id: null });
  has180 = !probe;
  if (!has180) return;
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

test.beforeEach(() => {
  test.skip(!has180 && !process.env.CI, 'local stack has no migration 180; CI runs this');
  expect(has180, 'migration 180 must exist in CI').toBe(true);
});

test.afterAll(async () => {
  if (!admin) return;
  for (const id of seededProviderIds) await admin.from('providers').delete().eq('provider_id', id);
  if (adminUserId) await admin.auth.admin.deleteUser(adminUserId);
});

test.describe('issue 1319: real database (migration 180)', () => {
  test('a pending clothing store with modest clothing unanswered: approve disabled, one blocking question', async ({
    page,
  }) => {
    const id = await seedStore('clothing-fashion', {
      answers: { ...allYes(BASE), modest_clothing: null },
    });
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit/halal`);

    await expect(page.getByRole('radiogroup')).toHaveCount(CLOTHING.length);
    await expect(halalApprove(page)).toBeDisabled();
    await expect(gateList(page).getByRole('listitem')).toHaveCount(1);
    await expect(gateList(page)).toContainText('We sell no indecent clothing');
  });

  test('/edit: a store with a "no" answer has approve disabled and names the question', async ({
    page,
  }) => {
    const id = await seedStore('groceries', { answers: { ...allYes(GROCERY), no_riba: false } });
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit`);

    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(gateList(page).getByRole('listitem')).toHaveCount(1);
    await expect(gateList(page)).toContainText('We offer no interest-based credit or financing.');
  });

  for (const width of [390, 1280]) {
    test(`/edit at ${width} px: Approve and Reject sit in the bottom bar above Save, full width, on screen after scrolling`, async ({
      page,
    }) => {
      const id = await seedStore('groceries', { answers: allYes(GROCERY) });
      await page.setViewportSize({ width, height: 800 });
      await signIn(page);
      await page.goto(`/dashboard/providers/${id}/edit`);
      const approve = page.getByRole('button', { name: 'Approve', exact: true });
      const reject = page.getByRole('button', { name: 'Reject', exact: true });
      const save = page.getByRole('button', { name: 'Save changes' });
      await expect(approve).toBeEnabled();

      // Scroll the element that really scrolls the form (the first scrollable ancestor of the
      // form), then check the bar is still on screen and on top.
      const scrolled = await page
        .locator('form')
        .first()
        .evaluate((form) => {
          let el: HTMLElement | null = form.parentElement;
          while (
            el &&
            !(
              el.scrollHeight > el.clientHeight + 1 &&
              /(auto|scroll)/.test(getComputedStyle(el).overflowY)
            )
          ) {
            el = el.parentElement;
          }
          const scroller = el ?? (document.scrollingElement as HTMLElement);
          scroller.scrollTop = 400;
          return scroller.scrollTop;
        });
      expect(scrolled).toBeGreaterThan(0);
      for (const button of [approve, reject]) {
        await expect
          .poll(async () =>
            button.evaluate((el) => {
              const box = el.getBoundingClientRect();
              const hit = document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              );
              if (box.bottom > window.innerHeight) return 'below the viewport';
              return hit && el.contains(hit) ? 'visible' : `covered by ${hit?.tagName}`;
            }),
          )
          .toBe('visible');
      }
      const [a, r, s] = await Promise.all([approve, reject, save].map((b) => b.boundingBox()));
      if (!a || !r || !s) throw new Error('missing button box');
      expect(a.y + a.height, 'Approve sits above Save').toBeLessThanOrEqual(s.y);
      expect(Math.round(a.y), 'Approve and Reject share one row').toBe(Math.round(r.y));
      expect(a.height, 'same 48 px buttons as the halal page').toBeGreaterThanOrEqual(47);
      // The old top strip (sticky) is gone.
      expect(await page.locator('.sticky').count()).toBe(0);
    });
  }

  test('the server still refuses with HALAL_GATE: the moderator sees the named question, the store stays pending', async ({
    page,
  }) => {
    const id = await seedStore('groceries', { answers: allYes(GROCERY) });
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit/halal`);
    await expect(halalApprove(page)).toBeEnabled();

    // Someone else records a "no" after this page loaded: the database refuses the approval.
    const { error } = await admin
      .from('store_providers')
      .update({ no_pork_products: false })
      .eq('provider_id', id);
    if (error) throw error;
    await halalApprove(page).click();
    await confirmApprove(page);

    await expect(gateList(page)).toContainText('We sell no pork products.');
    expect((await storeState(id)).status).toBe('pending');
  });

  test('an approved store not checked under the new rules shows the flag; approving with all yes clears it and it stays approved', async ({
    page,
  }) => {
    const id = await seedStore('groceries', { answers: allYes(GROCERY), approved: true });
    expect(await storeState(id)).toEqual({ status: 'approved', checkedAt: null });
    await signIn(page);
    await page.goto(`/dashboard/providers/${id}/edit/halal`);

    await expect(page.getByRole('link', { name: 'shop@example.com' })).toHaveAttribute(
      'href',
      'mailto:shop@example.com',
    );
    await expect(halalApprove(page)).toBeEnabled();
    await halalApprove(page).click();
    await confirmApprove(page);

    await expect.poll(async () => (await storeState(id)).checkedAt).not.toBeNull();
    expect((await storeState(id)).status).toBe('approved');

    await page.goto(`/dashboard/providers/${id}/edit/halal`);
    await expect(page.getByRole('radiogroup')).toHaveCount(GROCERY.length);
    await expect(page.getByRole('link', { name: 'shop@example.com' })).toHaveCount(0);
    await expect(halalApprove(page)).toBeDisabled();
  });

  test('after a save that changes the category, the stored status comes back: re-checked to needs_revision at commit', async ({
    page,
  }) => {
    // Approved as a grocery store; clothing asks modest_clothing, which is unanswered.
    const id = await seedStore('groceries', { answers: allYes(GROCERY), approved: true });
    await signIn(page);

    const res = await page.request.patch('/api/admin/edit-provider', {
      data: {
        providerId: id,
        listingType: 'store',
        categoryId: await categoryId('clothing-fashion'),
      },
    });
    expect(res.status()).toBe(200);
    expect((await res.json()).data.review_status).toBe('needs_revision');
    expect((await storeState(id)).status).toBe('needs_revision');
  });
});

test.describe('issue 1319: captures (CAPTURE_1319=1)', () => {
  test.skip(!process.env.CAPTURE_1319, 'evidence captures run on request only');

  for (const width of [390, 1280]) {
    test(`every AC case at ${width} px`, async ({ page }) => {
      test.setTimeout(240_000);
      mkdirSync(EVIDENCE, { recursive: true });
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      // Headless Chromium can keep a stale frame on pages that scroll inside <main>; scrolling the
      // target into view forces a fresh paint (docs/ai/learnings/1319.md).
      const shot = async (name: string, target = page.getByRole('radiogroup').first()) => {
        await target.scrollIntoViewIfNeeded().catch(() => {});
        await page.screenshot({ path: `${EVIDENCE}/${name}-${width}.png` });
      };
      const open = async (id: string, edit = false) => {
        await page.goto(`/dashboard/providers/${id}/edit${edit ? '' : '/halal'}`);
        await page.waitForLoadState('networkidle');
      };

      const grocery = await seedStore('groceries', {
        answers: { ...allYes(GROCERY), no_riba: false, halal_meat_only: null },
      });
      await open(grocery);
      await expect(gateList(page)).toBeVisible();
      await shot('ac1-ac2-grocery-blocked-halal');
      await shot('ac2-grocery-blocked-list-halal', gateList(page));
      await open(grocery, true);
      await expect(gateList(page)).toBeVisible();
      await shot('ac2-grocery-blocked-edit', gateList(page));

      const clothing = await seedStore('clothing-fashion', { answers: allYes(CLOTHING) });
      await open(clothing);
      await expect(halalApprove(page)).toBeEnabled();
      await shot('ac1-ac2-clothing-all-yes-halal');

      const other = await seedStore('electronics', { answers: null });
      await open(other);
      await expect(page.getByRole('radiogroup')).toHaveCount(BASE.length);
      await shot('empty-other-category-no-row-halal');

      const flagged = await seedStore('groceries', { answers: allYes(GROCERY), approved: true });
      const contact = page.getByRole('link', { name: 'shop@example.com' });
      await open(flagged);
      await expect(contact).toBeVisible();
      await shot('ac4-not-checked-halal', contact);
      await open(flagged, true);
      await expect(contact).toBeVisible();
      await shot('ac4-not-checked-edit', contact);
      await open(flagged);
      await halalApprove(page).click();
      await confirmApprove(page);
      await expect.poll(async () => (await storeState(flagged)).checkedAt).not.toBeNull();
      await open(flagged);
      await expect(contact).toHaveCount(0);
      await shot('ac5-after-approve-halal');

      const noContacts = await seedStore('groceries', {
        answers: allYes(GROCERY),
        approved: true,
        contacts: false,
      });
      await open(noContacts);
      const none = page.getByText('No contact details on file');
      await expect(none).toBeVisible();
      await shot('ac4-not-checked-no-contacts-halal', none);

      const certified = await seedStore('cosmetics-care', {
        answers: { ...allYes(COSMETICS), no_pork_alcohol_ingredients: null },
        certificate: true,
      });
      // In the halal page's Halal certificate section; /edit no longer shows a certificate badge.
      const uploaded = page.getByText('Halal certificate uploaded');
      await open(certified);
      await expect(uploaded).toBeVisible();
      await shot('ac6-certificate-halal', uploaded);
      await open(certified, true);
      await expect(page.getByRole('link', { name: 'Open Halal check' })).toBeVisible();
      await expect(uploaded).toHaveCount(0);
      await shot(
        'ac2-cosmetics-blocked-edit',
        page.getByRole('link', { name: 'Open Halal check' }),
      );
    });
  }

  test('Arabic (RTL): a blocked grocery store, 390 px', async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'ar'));
    await page.setViewportSize({ width: 390, height: 900 });
    await signIn(page);
    const id = await seedStore('groceries', {
      answers: { ...allYes(GROCERY), halal_meat_only: null },
    });
    await page.goto(`/dashboard/providers/${id}/edit/halal`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    // A real Arabic string, not a German or English fallback.
    await expect(page.getByText('لا نقدم أي قروض أو تمويل قائم على الفائدة.')).toBeVisible();
    await expect(page.getByText('لا يمكن الموافقة بعد:')).toBeVisible();
    await page.getByRole('radiogroup').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${EVIDENCE}/rtl-ar-grocery-blocked-halal-390.png` });
  });
});
