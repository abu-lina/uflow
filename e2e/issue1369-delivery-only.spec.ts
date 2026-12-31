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

// The fixture's synthetic x-forwarded-for header makes iconify's CORS preflight fail in the test browser
// only, so no icon rendered and the evidence hid the chip's real width. Serve iconify from Node without it.
async function loadIcons(page: Page): Promise<void> {
  await page.route(
    /^https:\/\/api\.(iconify\.design|simplesvg\.com|unisvg\.com)\//,
    async (route) => {
      const res = await fetch(route.request().url());
      await route.fulfill({
        status: res.status,
        contentType: res.headers.get('content-type') ?? 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: Buffer.from(await res.arrayBuffer()),
      });
    },
  );
}

const LIST_CASES = [
  { width: 390, locale: 'en', label: 'Delivery only' },
  { width: 390, locale: 'de', label: 'Nur Lieferung' },
  { width: 390, locale: 'tr', label: 'Yalnızca teslimat' },
  { width: 1280, locale: 'en', label: 'Delivery only' },
];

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
    for (const id of providerIds) {
      const { error } = await admin.from('providers').delete().eq('provider_id', id);
      if (error) throw error;
    }
  });

  for (const c of LIST_CASES) {
    test(`list card at ${c.width}px (${c.locale}): full label with icon, same card height as a real street`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await loadIcons(page);
      await page.addInitScript(
        (lang) => localStorage.setItem('preferred-language', lang),
        c.locale,
      );
      await page.setViewportSize({ width: c.width, height: c.width < 768 ? 844 : 900 });
      await page.goto(`/food?location=${CITY}`);
      const virtualCard = card(page, VIRTUAL_NAME);
      const realCard = card(page, REAL_NAME);
      const label = virtualCard.getByTestId('delivery-only');
      // The real translation, not the German fallback (lazy catalogs), and the icon rendered.
      await expect(label).toContainText(c.label, { timeout: 150_000 });
      await expect(label.locator('svg')).toBeVisible({ timeout: 30_000 });
      await expect(virtualCard.getByText(/virtual venue/i)).toHaveCount(0);
      await expect(realCard.getByTestId('delivery-only')).toHaveCount(0);
      await expect(realCard).toContainText('Karlstraße 10');

      // scrollWidth/clientWidth round to whole pixels and miss a sub-pixel squeeze that still shows "…".
      // Lay out an unconstrained clone in the same font and compare its width with the visible box.
      const text = label.locator(`span[title="${c.label}"]`);
      // Measure with the web font in place: the fallback font is narrower and hid the squeeze.
      await page.evaluate(() => document.fonts.ready);
      const { textWidth, boxWidth } = await text.evaluate((el) => {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;width:auto;max-width:none;font:${getComputedStyle(el).font}`;
        document.body.appendChild(clone);
        const textWidth = clone.getBoundingClientRect().width;
        clone.remove();
        return { textWidth, boxWidth: el.getBoundingClientRect().width };
      });
      expect(textWidth, 'label text is not truncated').toBeLessThanOrEqual(boxWidth + 0.005);

      const body = (cardEl: typeof virtualCard) =>
        cardEl.locator('.rounded-b-3xl.bg-white').first();
      const [virtualBox, realBox] = await Promise.all([
        body(virtualCard).boundingBox(),
        body(realCard).boundingBox(),
      ]);
      expect(virtualBox?.height, 'card body height').toBeCloseTo(realBox?.height ?? 0, 0);

      await virtualCard.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `.lane-evidence/1369-list-${c.width}${c.locale === 'en' ? '' : `-${c.locale}`}.png`,
      });
    });
  }

  for (const size of WIDTHS) {
    test(`place page at ${size.width}px: "Delivery only", no import text, no navigation button`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await loadIcons(page);
      await page.setViewportSize(size);
      await page.goto(`/p/${virtualAddress}`);
      const label = page.getByTestId('delivery-only').locator('visible=true').first();
      await expect(label).toBeVisible({ timeout: 150_000 });
      await expect(label).toContainText('Delivery only');
      await expect(label).toContainText(CITY);
      await expect(label.locator('svg')).toBeVisible({ timeout: 30_000 });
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
    await loadIcons(page);
    await page.setViewportSize(WIDTHS[0]);
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'ar'));
    await page.goto(`/food?location=${CITY}`);
    const virtualCard = card(page, VIRTUAL_NAME);
    // Wait for the real Arabic string: the ar catalog loads lazily over the German fallback.
    await expect(virtualCard.getByTestId('delivery-only')).toContainText('توصيل فقط', {
      timeout: 150_000,
    });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(virtualCard.getByTestId('delivery-only').locator('svg')).toBeVisible();
    await virtualCard.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '.lane-evidence/1369-list-390-ar.png' });

    await page.goto(`/p/${virtualAddress}`);
    const label = page.getByTestId('delivery-only').locator('visible=true').first();
    await expect(label).toContainText('توصيل فقط', { timeout: 150_000 });
    await expect(label.locator('svg')).toBeVisible({ timeout: 30_000 });
    await closeHalalDialog(page);
    await page.screenshot({ path: '.lane-evidence/1369-place-390-ar.png' });
  });
});
