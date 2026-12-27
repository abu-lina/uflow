import { mkdirSync } from 'node:fs';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// #1249: a pin tap shows a preview card at the bottom of the map; the card opens the place. The pin
// query is answered with made-up rows, so the check does not depend on what the local database holds.
// Run it at phone and desktop width: PIN_VIEWPORT=390x844 or 1440x900 (default 1440x900).
const [WIDTH, HEIGHT] = (process.env.PIN_VIEWPORT ?? '1440x900').split('x').map(Number);
const RTL_LOCALES = ['ar', 'ur', 'ps'];
const EVIDENCE = '.lane-evidence';

const FULL_NAME = 'Vollständiges Restaurant mit einem wirklich sehr langen Namen für zwei Zeilen';
const ALL_DAY = { open: '00:00', close: '23:59' };
const OPEN_ALL_WEEK = Object.fromEntries(
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [
    d,
    ALL_DAY,
  ]),
);

const FIXTURE_ROWS = [
  {
    provider_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    location_latitude: 52.52,
    location_longitude: 13.405,
    providers: {
      provider_name: 'Beispiel Grill',
      listing_type: 'food',
      listing_address: 'beispiel-grill-berlin',
      review_status: 'approved',
      opening_hours: OPEN_ALL_WEEK,
      provider_images: null,
      address_street: 'Beispielstr. 1',
      address_city: 'Berlin',
      category_id: null,
      categories: { name_de: 'Libanesisch', name_en: 'Lebanese', category_images: null },
      food_providers: {
        verification_method: 'onsite',
        has_certificate: false,
        certificate_url: null,
        no_alcohol: true,
        no_pork: true,
        no_gambling: false,
      },
    },
  },
  {
    provider_id: 'aaaaaaaa-0000-4000-8000-000000000002',
    location_latitude: 53.55,
    location_longitude: 9.99,
    providers: {
      provider_name:
        'Ein sehr langer Restaurantname mit Spezialitäten aus vielen Ländern und noch mehr Text',
      listing_type: 'food',
      listing_address: null,
      review_status: 'approved',
      opening_hours: null,
      provider_images: null,
      address_street: null,
      address_city: null,
      category_id: null,
      categories: null,
      food_providers: null,
    },
  },
  {
    provider_id: 'aaaaaaaa-0000-4000-8000-000000000003',
    location_latitude: 48.14,
    location_longitude: 11.58,
    providers: {
      provider_name:
        'Vollständiges Restaurant mit einem wirklich sehr langen Namen für zwei Zeilen',
      listing_type: 'food',
      listing_address: 'vollstaendig-muenchen',
      review_status: 'approved',
      opening_hours: OPEN_ALL_WEEK,
      provider_images: null,
      address_street: 'Eine sehr lange Beispielstraße mit Hausnummer 123 a',
      address_city: 'München',
      muslim_owned: true,
      makes_donations: true,
      economic_solidarity: true,
      has_parking: true,
      has_prayer_space: true,
      category_id: null,
      categories: { name_de: 'Orientalisch', name_en: 'Oriental', category_images: null },
      food_providers: {
        verification_method: 'online',
        has_certificate: true,
        certificate_url: 'https://example.com/cert.pdf',
        no_alcohol: true,
        no_pork: true,
        no_gambling: true,
      },
    },
  },
];

async function openMap(page: Page, locale: string) {
  await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.route(/\/rest\/v1\/locations\?/, (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'content-type': 'application/json',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({ status: 200, headers, body: JSON.stringify(FIXTURE_ROWS) });
  });
  await page.goto('/food?view=map');
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute(
    'dir',
    RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr',
  );
  const markers = page.locator('.leaflet-marker-icon');
  await expect(markers).toHaveCount(3, { timeout: 150_000 });
  return markers;
}

/** The pin whose card name matches; markers carry the place name as title. */
function pinNamed(page: Page, name: string): Locator {
  return page.locator(`.leaflet-marker-icon[title="${name}"]`);
}

async function tapPin(page: Page, pin: Locator) {
  await pin.click();
}

test.describe('#1249 pin preview card', () => {
  test.beforeAll(() => mkdirSync(EVIDENCE, { recursive: true }));

  test('a pin tap shows the card and keeps the user on the map; Escape closes it and focus returns to the pin', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    const pin = pinNamed(page, 'Beispiel Grill');
    await tapPin(page, pin);

    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Beispiel Grill');
    await expect(card).toContainText('Beispielstr. 1, Berlin');
    await expect(card.getByRole('img', { name: 'Halal Check: Silver' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/food');
    await page.waitForTimeout(400); // slide-up finished
    await page.screenshot({ path: `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-en.png` });

    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('leaflet-marker-icon');
  });

  test('a place with no address, hours, photo or level still shows a complete card; long names are cut', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, page.locator('.leaflet-marker-icon').nth(1));

    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card).not.toContainText(/null|undefined/);
    await expect(card.getByTestId('pin-card-seal')).toHaveCount(0); // no level, no seal column
    await page.waitForTimeout(400); // slide-up finished
    await page.screenshot({ path: `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-bare.png` });
  });

  test('a place with every field and long text fits the card without clipping', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, FULL_NAME));
    const card = page.getByTestId('pin-preview-card');
    await expect(card.getByRole('img', { name: 'Halal Check: Gold' })).toBeVisible();
    await page.waitForTimeout(400);
    // The text column (last child of the open button) must fit; the clamped name inside it may overflow by design.
    const clipped = await card.evaluate((el) => {
      const column = el.querySelector('button > span:last-child') as HTMLElement;
      return column.scrollHeight > column.clientHeight + 1;
    });
    expect(clipped, 'a text column clips its content').toBe(false);
    await page.screenshot({ path: `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-full.png` });
  });

  test('the photo fills the card edge to edge and the card is sized to its content', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const locale = process.env.PIN_LOCALE ?? 'en';
    await openMap(page, locale);
    await tapPin(page, pinNamed(page, FULL_NAME));
    const card = page.getByTestId('pin-preview-card');
    await expect(card.getByTestId('pin-card-seal')).toBeVisible();
    await page.waitForTimeout(400);
    const c = (await card.boundingBox()) as { x: number; y: number; width: number; height: number };
    const p = (await page.getByTestId('pin-card-photo').boundingBox()) as typeof c;
    const rtl = RTL_LOCALES.includes(locale);
    // Flush: top, bottom and the start edge touch the card; no white frame (1px for the card ring).
    expect(Math.abs(p.y - c.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(p.y + p.height - (c.y + c.height))).toBeLessThanOrEqual(1);
    expect(
      rtl ? Math.abs(p.x + p.width - (c.x + c.width)) : Math.abs(p.x - c.x),
    ).toBeLessThanOrEqual(1);
    if (WIDTH >= 768) expect(c.width).toBeLessThanOrEqual(440);
    // Chips stay on one row, inside the card, with +N for what does not fit.
    const chips = page.getByTestId('pin-card-chips');
    await expect(chips).toContainText('+');
    expect(await chips.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-${locale}-full.png` });
  });

  test('the card opens the place page; another pin switches the card', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toHaveAttribute('aria-label', 'Beispiel Grill');

    await tapPin(page, page.locator('.leaflet-marker-icon').nth(1));
    await expect(card).toContainText('Ein sehr langer Restaurantname');

    await card.getByRole('button').first().click();
    await page.waitForURL((url) => url.pathname.startsWith('/p/'), { timeout: 150_000 });
  });

  test('the card leaves the zoom buttons uncovered and does not block panning', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    await page.waitForTimeout(400); // the slide-up moves the box while it runs
    const cardBox = await page.getByTestId('pin-preview-card').boundingBox();
    const overlaps = async (control: Locator) => {
      const c = await control.boundingBox();
      return (
        !!cardBox &&
        !!c &&
        c.x < cardBox.x + cardBox.width &&
        c.x + c.width > cardBox.x &&
        c.y < cardBox.y + cardBox.height &&
        c.y + c.height > cardBox.y
      );
    };
    const zoom = page.getByRole('button', { name: 'Zoom in' });
    if (await zoom.isVisible()) {
      expect(await overlaps(zoom), 'card covers the zoom buttons').toBe(false);
    }
    const toggle = page.getByRole('button', { name: 'Switch to list view' });
    await expect(toggle).toBeVisible();
    expect(await overlaps(toggle), 'card covers the List toggle').toBe(false);
    // Outside the card, the card's row lets pointer events through to the map.
    const wrapperPointerEvents = await page
      .getByTestId('pin-preview-card')
      .evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).pointerEvents);
    expect(wrapperPointerEvents).toBe('none');
  });

  test('in Arabic the card is right-to-left and translated', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'ar');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card.getByRole('img', { name: /فحص الحلال/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'إغلاق' })).toBeVisible();
    expect(await card.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    await page.waitForTimeout(400); // slide-up finished
    await page.screenshot({ path: `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-ar.png` });
  });
});

// Review screenshots from the three places seeded in the LOCAL database for the PO check
// (listing_address 'seed1249-*'). Skipped unless PIN_SEEDED=1; it reads real rows, no interception.
test.describe('#1249 seeded places (local database)', () => {
  test.skip(process.env.PIN_SEEDED !== '1', 'needs the local seed for #1249');
  const names = [
    ['full', 'Beirut Garden Grill'],
    ['long', 'Familienrestaurant Al-Madina mit Spezialitäten aus dem ganzen Nahen Osten'],
    ['store', 'Bismillah Bio Markt'],
  ] as const;

  for (const [label, name] of names) {
    test(`card for ${label}`, async ({ page }) => {
      test.setTimeout(240_000);
      const locale = process.env.PIN_LOCALE ?? 'en';
      await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
      await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
      // Open on the seeded streets so the three pins do not stack.
      await page.addInitScript(() =>
        sessionStorage.setItem(
          'uflow_map_view',
          JSON.stringify({ lat: 52.515, lng: 13.383, zoom: 14 }),
        ),
      );
      if (label === 'store') {
        // Stores are not an active section yet, so the page never asks for them: ask the local
        // database for the seeded store through the same request the food map makes.
        await page.route(/\/rest\/v1\/locations\?/, async (route) => {
          const url = route
            .request()
            .url()
            .replace('providers.listing_type=eq.food', 'providers.listing_type=eq.store');
          await route.fulfill({ response: await route.fetch({ url }) });
        });
      }
      await page.goto('/food?view=map');
      await page.locator(`.leaflet-marker-icon[title="${name}"]`).click({ timeout: 150_000 });
      await expect(page.getByTestId('pin-preview-card')).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({
        path: `${EVIDENCE}/1249-seed-${WIDTH}x${HEIGHT}-${locale}-${label}.png`,
      });
    });
  }
});
