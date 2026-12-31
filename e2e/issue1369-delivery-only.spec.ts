import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv } from './fixtures';

/**
 * #1369 — a delivery-only virtual venue shows "Delivery only" on its list card and its place page,
 * never the import text, and has no map pin (#1323). A real street keeps its address.
 * Seeds its own rows through the service role; local stack only (`resolveSupabaseEnv()` refuses any
 * non-local Supabase URL). Screenshots go to .lane-evidence/ (git-ignored).
 */

const RUN = randomUUID().slice(0, 8);
const CITY = `E2Ecity${RUN}`;
const VIRTUAL_NAME = `Loco Chicken E2E ${RUN}`;
const REAL_NAME = `Fleischgut E2E ${RUN}`;
// Open sea west of Ireland: no other seeded listing is near.
const LAT = 53.1;
const LNG = -12.4;
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

function card(page: Page, name: string) {
  return page.locator('div[role="button"]').filter({ hasText: name }).first();
}

/** The phone place page opens a first-visit halal info dialog over the header; close it for the screenshot. */
async function closeHalalDialog(page: Page): Promise<void> {
  const dialog = page.locator('[role="dialog"][aria-modal="true"]:visible');
  if (await dialog.count()) {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
}

test.describe('issue 1369 — delivery-only label', () => {
  test.describe.configure({ mode: 'serial' });
  let admin: SupabaseClient;
  const providerIds: string[] = [];
  let virtualAddress = '';

  async function insertListing(name: string, street: string, coords: boolean): Promise<string> {
    const position = coords ? { location_latitude: LAT, location_longitude: LNG } : {};
    const { data, error } = await admin
      .from('providers')
      .insert({
        provider_name: name,
        listing_type: 'food',
        address_street: street,
        address_city: CITY,
        review_status: 'approved',
        ...position,
      })
      .select('provider_id, listing_address')
      .single();
    if (error) throw error;
    providerIds.push(data.provider_id);
    const { error: locError } = await admin.from('locations').insert({
      provider_id: data.provider_id,
      address_street: street,
      address_city: CITY,
      is_primary: true,
      ...position,
    });
    if (locError) throw locError;
    const { data: row } = await admin
      .from('providers')
      .select('listing_address')
      .eq('provider_id', data.provider_id)
      .single();
    return (row?.listing_address ?? data.provider_id) as string;
  }

  test.beforeAll(async () => {
    const env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    virtualAddress = await insertListing(VIRTUAL_NAME, 'This is a virtual venue', false);
    await insertListing(REAL_NAME, 'Karlstraße 10', true);
  });

  test.afterAll(async () => {
    if (!admin) return;
    for (const id of providerIds) await admin.from('providers').delete().eq('provider_id', id);
  });

  for (const size of WIDTHS) {
    test(`list card at ${size.width}px: the virtual venue is labelled, the real street is not`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.setViewportSize(size);
      await page.goto(`/food?location=${CITY}`);
      const virtualCard = card(page, VIRTUAL_NAME);
      const realCard = card(page, REAL_NAME);
      await expect(virtualCard).toBeVisible({ timeout: 150_000 });
      await expect(realCard).toBeVisible({ timeout: 150_000 });

      await expect(virtualCard.getByTestId('delivery-only')).toContainText('Delivery only');
      await expect(virtualCard.getByText(/virtual venue/i)).toHaveCount(0);
      await expect(realCard.getByTestId('delivery-only')).toHaveCount(0);
      await expect(realCard).toContainText('Karlstraße 10');

      await virtualCard.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.lane-evidence/1369-list-${size.width}.png` });
    });

    test(`place page at ${size.width}px: "Delivery only", no import text, no navigation button`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.setViewportSize(size);
      await page.goto(`/p/${virtualAddress}`);
      const label = page.getByTestId('delivery-only').locator('visible=true').first();
      await expect(label).toBeVisible({ timeout: 150_000 });
      await expect(label).toContainText('Delivery only');
      await expect(label).toContainText(CITY);
      await expect(page.getByText(/virtual venue/i).locator('visible=true')).toHaveCount(0);
      await expect(page.locator('[title="Tap address to navigate"]:visible')).toHaveCount(0);
      // Visible text, metadata (title, description, og:*) and JSON-LD. The hydration data still
      // carries address_street; it is not shown.
      expect(await page.locator('body').innerText()).not.toMatch(/virtual venue/i);
      expect(await page.locator('head').innerHTML()).not.toMatch(/virtual venue/i);
      for (const json of await page.locator('script[type="application/ld+json"]').allTextContents())
        expect(json).not.toMatch(/virtual venue/i);
      // Desktop: the place page is itself a modal dialog; the halal dialog is phone-only.
      if (size.width < 768) await closeHalalDialog(page);
      await page.screenshot({ path: `.lane-evidence/1369-place-${size.width}.png` });
    });
  }

  test('map: the delivery-only listing has no pin, the real one has one', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`/food?location=${CITY}&view=map`);
    const pins = page.locator('.leaflet-marker-icon[role="button"]');
    await expect(pins.first()).toBeAttached({ timeout: 150_000 });
    await page.waitForLoadState('networkidle');
    const labels = await pins.evaluateAll((els) =>
      els.map((el) => `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`),
    );
    expect(labels.some((l) => l.includes(REAL_NAME))).toBe(true);
    expect(labels.some((l) => l.includes(VIRTUAL_NAME))).toBe(false);
  });

  test('right-to-left (ar) list card and place page at 390px', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(WIDTHS[0]);
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'ar'));
    await page.goto(`/food?location=${CITY}`);
    const virtualCard = card(page, VIRTUAL_NAME);
    // Wait for the real Arabic string: the ar catalog loads lazily over the German fallback.
    await expect(virtualCard.getByTestId('delivery-only')).toContainText('توصيل فقط', {
      timeout: 150_000,
    });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await virtualCard.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '.lane-evidence/1369-list-390-ar.png' });

    await page.goto(`/p/${virtualAddress}`);
    const label = page.getByTestId('delivery-only').locator('visible=true').first();
    await expect(label).toContainText('توصيل فقط', { timeout: 150_000 });
    await closeHalalDialog(page);
    await page.screenshot({ path: '.lane-evidence/1369-place-390-ar.png' });
  });
});
