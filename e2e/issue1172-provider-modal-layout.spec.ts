import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Locator, Page } from '@playwright/test';

import {
  expect,
  resolveSupabaseEnv,
  test,
  TEST_EMAIL,
  TEST_PASSWORD,
  type SupabaseEnv,
} from './fixtures';

// #1172: on desktop the provider detail modal scrolled as a whole inside the shared Modal's
// max-h-[90vh] box, so its rounded corners and the action bar scrolled out of view.
// Layout only exists in a real browser, so this is an e2e spec, not a unit test.
// Two common laptop sizes; both are shorter than the old fixed 900px card plus the 10vh margin.
const DESKTOP = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];
const PROD_PROJECT_REF = 'rdtdtcfntopcxcigkqoq';
const NAME = 'E2E Modal Layout 1172';
// Login modal outer box is rounded-3xl (LoginModal.tsx).
const LOGIN_MODAL_RADIUS = '24px';

let env: SupabaseEnv;
let admin: SupabaseClient;
let providerId: string | undefined;
let pendingProviderId: string | undefined;

test.beforeAll(async () => {
  env = resolveSupabaseEnv();
  if (new URL(env.apiUrl).hostname.split('.')[0] === PROD_PROJECT_REF) {
    throw new Error('Refusing to seed a provider row on PROD.');
  }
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
      contact_phone: '+49 30 1234567',
      social_website: 'https://example.com',
      // Gives the right column enough content to overflow once Opening Hours is open.
      opening_hours: Object.fromEntries(
        ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [
          d,
          { open: '09:00', close: '22:00' },
        ]),
      ),
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  providerId = data.provider_id;

  // Pending listing created by the e2e user: its creator sees the review banner above the card.
  const { data: users, error: usersError } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (usersError) throw usersError;
  const creator = users.users.find((u) => u.email === TEST_EMAIL);
  if (!creator) throw new Error(`test user ${TEST_EMAIL} not found`);
  const { data: pending, error: pendingError } = await admin
    .from('providers')
    .insert({
      provider_name: `${NAME} pending`,
      listing_type: 'food',
      address_city: 'Berlin',
      show_address: true,
      review_status: 'pending',
      user_created_id: creator.id,
      provider_owner_id: null,
    })
    .select('provider_id')
    .single();
  if (pendingError) throw pendingError;
  pendingProviderId = pending.provider_id;
});

test.afterAll(async () => {
  if (admin && providerId) await admin.from('providers').delete().eq('provider_id', providerId);
  if (admin && pendingProviderId) {
    await admin.from('providers').delete().eq('provider_id', pendingProviderId);
  }
});

// Same cookie contract as e2e/issue547-pending-provider.spec.ts: token from the auth API,
// written through /api/auth/set so the server render is signed in.
async function signIn(page: Page): Promise<void> {
  const tokenRes = await page
    .context()
    .request.post(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
      headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
  expect(tokenRes.ok(), 'sign-in').toBe(true);
  const { access_token, refresh_token } = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const setRes = await page.context().request.post('/api/auth/set', {
    data: { access_token, refresh_token },
  });
  expect(setRes.ok(), 'cookie write via /api/auth/set').toBe(true);
}

// HalalTrustPopup auto-opens for the first 10 views and would sit over the modal.
async function openModal(
  page: Page,
  size: { width: number; height: number },
  id = providerId,
  name = NAME,
) {
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize(size);
  await page.goto(`/p/${id}`);
  const content = page.getByTestId('modal-content');
  await expect(content.getByText(name).first()).toBeVisible({ timeout: 20_000 });
  return content;
}

// The sections are an accordion; Opening Hours is the tallest one for the seeded row, which makes
// the right column taller than the card, the case the PO reported.
async function openOpeningHours(content: Locator) {
  await content.getByRole('button', { name: /opening hours|öffnungszeiten/i }).click();
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no layout box');
  return b;
}

// Save is the bar's first button and starts expanded, so it has a name before anything is clicked.
function actionBar(content: Locator): Locator {
  return content
    .getByRole('button', { name: /^(save|saved|speichern|gespeichert)$/i })
    .locator('..');
}

// The right column is the scroll container the close button lives in.
function rightColumnScrollTop(content: Locator): Promise<number> {
  return content.getByRole('button', { name: /close|schließen/i }).evaluate((el) => {
    let node: HTMLElement | null = el.parentElement;
    while (node && getComputedStyle(node).overflowY !== 'auto') node = node.parentElement;
    return node?.scrollTop ?? -1;
  });
}

for (const size of DESKTOP) {
  test.describe(`desktop ${size.width}x${size.height}`, () => {
    test('when I open a provider, the modal has rounded corners that match the other modals', async ({
      page,
    }) => {
      const content = await openModal(page, size);
      const card = content.locator('> *').first();
      await expect(card).toHaveCSS('border-top-left-radius', LOGIN_MODAL_RADIUS);
      await expect(card).toHaveCSS('border-bottom-right-radius', LOGIN_MODAL_RADIUS);
      // All four corners on screen: the card fits the viewport instead of being cut by the scroll box.
      const cardBox = await box(card);
      expect(cardBox.y).toBeGreaterThanOrEqual(0);
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(size.height);
    });

    test('when I scroll inside the modal, only the right-hand column scrolls; the title and the image stay in place', async ({
      page,
    }) => {
      const content = await openModal(page, size);
      await openOpeningHours(content);
      const title = content.getByText(NAME).first();
      const image = content.getByTestId('image-container');
      const titleBefore = await title.boundingBox();
      const imageBefore = await image.boundingBox();

      const modal = await box(content);
      await page.mouse.move(modal.x + modal.width * 0.8, modal.y + modal.height / 2);
      await page.mouse.wheel(0, 2000);

      await expect.poll(() => rightColumnScrollTop(content)).toBeGreaterThan(0);
      // The Modal's own scroll box has nothing to scroll, wherever the wheel lands.
      expect(await content.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
      await page.mouse.move(modal.x + modal.width * 0.2, modal.y + modal.height / 2);
      await page.mouse.wheel(0, 2000);
      expect(await content.evaluate((el) => el.scrollTop)).toBe(0);
      expect(await title.boundingBox()).toEqual(titleBefore);
      expect(await image.boundingBox()).toEqual(imageBefore);
    });

    test('when I scroll to the end, the action bar is fully visible and not cut off', async ({
      page,
    }) => {
      const content = await openModal(page, size);
      await openOpeningHours(content);
      const modal = await box(content);
      await page.mouse.move(modal.x + modal.width * 0.8, modal.y + modal.height / 2);
      await page.mouse.wheel(0, 5000);

      const bar = actionBar(content);
      const save = bar.locator('button').first();
      await expect.poll(() => rightColumnScrollTop(content)).toBeGreaterThan(0);
      const b = await box(bar);
      expect(b.y).toBeGreaterThanOrEqual(modal.y);
      expect(b.y + b.height).toBeLessThanOrEqual(Math.min(modal.y + modal.height, size.height));
      // Not covered by anything: the hit test at the Save button centre lands on it.
      const onTop = await save.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit !== null && (hit === el || el.contains(hit));
      });
      expect(onTop).toBe(true);
    });
  });
}

// Admins also get the screening panel above the card, an unbounded list of flags. It must not
// squeeze the details to nothing or clip itself. A tall block appended to the creator's review
// banner stands in for a long panel (the panel itself needs an admin account and seeded flags).
test('with a long review banner, the banner scrolls itself and the details still fit', async ({
  page,
}) => {
  await signIn(page);
  const size = { width: 1280, height: 800 };
  const content = await openModal(page, size, pendingProviderId, `${NAME} pending`);
  const card = content.locator('> *').first();
  const bannerBox = card.locator('> *').first();
  await bannerBox.evaluate((el) => {
    const tall = document.createElement('div');
    tall.style.height = '2000px';
    el.appendChild(tall);
  });

  const cardBox = await box(card);
  const banner = await box(bannerBox);
  expect(banner.height).toBeLessThanOrEqual(cardBox.height * 0.4 + 1);
  expect(await bannerBox.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect((await box(content.getByTestId('image-container'))).height).toBeGreaterThan(150);
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(size.height);
  expect(await content.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
});

test('when I open the same provider on a phone, the layout is unchanged (full page, no modal)', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/p/${providerId}`);
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('modal-content')).toHaveCount(0);
});
