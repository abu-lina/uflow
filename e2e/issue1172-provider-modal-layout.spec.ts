import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Locator, Page } from '@playwright/test';

import { expect, resolveSupabaseEnv, test } from './fixtures';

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

let admin: SupabaseClient;
let providerId: string | undefined;

test.beforeAll(async () => {
  const env = resolveSupabaseEnv();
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
});

test.afterAll(async () => {
  if (admin && providerId) await admin.from('providers').delete().eq('provider_id', providerId);
});

// HalalTrustPopup auto-opens for the first 10 views and would sit over the modal.
async function openModal(page: Page, size: { width: number; height: number }) {
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize(size);
  await page.goto(`/p/${providerId}`);
  const content = page.getByTestId('modal-content');
  await expect(content.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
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

test('when I open the same provider on a phone, the layout is unchanged (full page, no modal)', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/p/${providerId}`);
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('modal-content')).toHaveCount(0);
});
