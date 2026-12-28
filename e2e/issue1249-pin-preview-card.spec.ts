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

/** Screenshot after the zoom buttons' icons arrived: they load from the Iconify CDN a moment after first paint. */
async function shot(page: Page, path: string) {
  const zoom = page.getByRole('button', { name: 'Zoom in' });
  if (await zoom.isVisible()) await zoom.locator('svg').waitFor({ timeout: 15_000 });
  // Map tiles load after a pan; wait so the capture has no grey holes.
  await page
    .waitForFunction(() => !document.querySelector('.leaflet-tile-loading'), undefined, {
      timeout: 20_000,
    })
    .catch(() => undefined);
  await page.waitForTimeout(300);
  await page.screenshot({ path });
}

/** Pins only: Leaflet gives keyboard-reachable markers role=button, the selection ring has none. */
const PIN = '.leaflet-marker-icon[role="button"]';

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
  const markers = page.locator(PIN);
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
    await expect(card.getByRole('img', { name: 'Silver seal – on-site verified' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/food');
    await page.waitForTimeout(400); // slide-up finished
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-en.png`);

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
    await tapPin(page, page.locator(PIN).nth(1));

    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card).not.toContainText(/null|undefined/);
    await expect(card.getByTestId('pin-card-seal')).toHaveCount(0); // no level, no seal column
    await page.waitForTimeout(400); // slide-up finished
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-bare.png`);
  });

  test('a place with every field and long text fits the card without clipping', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, FULL_NAME));
    const card = page.getByTestId('pin-preview-card');
    await expect(card.getByRole('img', { name: 'Gold seal – certificate verified' })).toBeVisible();
    await page.waitForTimeout(400);
    // The text column (last child of the open button) must fit; the clamped name inside it may overflow by design.
    const clipped = await card.evaluate((el) => {
      const column = el.querySelector('button > span:last-child') as HTMLElement;
      return column.scrollHeight > column.clientHeight + 1;
    });
    expect(clipped, 'a text column clips its content').toBe(false);
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-full.png`);
  });

  test('the photo sits in a thin frame, the seal is fixed and centred, chips align with the text, the card is sized to its content', async ({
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
    // Thin frame: 4 to 8px of card padding on every side of the photo, never a wide white gap.
    const startGap = rtl ? c.x + c.width - (p.x + p.width) : p.x - c.x;
    for (const gap of [p.y - c.y, c.y + c.height - (p.y + p.height), startGap]) {
      expect(gap).toBeGreaterThanOrEqual(4);
      expect(gap).toBeLessThanOrEqual(8);
    }
    // The seal is a fixed 64px medallion, centred on the name and address block.
    const seal = (await card.getByTestId('pin-card-seal').boundingBox()) as typeof c;
    const name = (await card.getByTestId('pin-card-name').boundingBox()) as typeof c;
    const address = (await card.getByTestId('pin-card-address').boundingBox()) as typeof c;
    expect(Math.abs(seal.height - 64)).toBeLessThanOrEqual(1);
    expect(Math.abs(seal.width - 64)).toBeLessThanOrEqual(1);
    const blockCentre = (name.y + address.y + address.height) / 2;
    expect(Math.abs(seal.y + seal.height / 2 - blockCentre)).toBeLessThanOrEqual(3);
    // The first chip's icon starts at the same edge as the name (right edge in RTL).
    const icon = (await page
      .getByTestId('pin-card-chips')
      .locator('[data-chip] svg')
      .first()
      .boundingBox()) as typeof c;
    expect(
      rtl ? Math.abs(icon.x + icon.width - (name.x + name.width)) : Math.abs(icon.x - name.x),
    ).toBeLessThanOrEqual(1);
    if (WIDTH >= 768) expect(c.width).toBeLessThanOrEqual(440);
    // Chips stay on one row, inside the card, with +N for what does not fit.
    const chips = page.getByTestId('pin-card-chips');
    // Everything shows, or the rest is in +N (a wide card at 700px fits all five).
    const shownChips = await chips.locator('[data-chip]').count();
    expect(shownChips === 5 || (await chips.getByText(/^\+\d+$/).count()) === 1).toBe(true);
    if (locale === 'ar') await expect(chips).toContainText('مملوك لمسلم'); // translated, not German
    expect(await chips.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-${locale}-full.png`);
  });

  test('there is no visible close button; the keyboard one appears on focus, closes the card and returns focus to the pin', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    const card = page.getByTestId('pin-preview-card');
    const close = card.getByRole('button', { name: 'Close' });
    const hidden = (await close.boundingBox()) as { width: number; height: number };
    expect(hidden.width).toBeLessThanOrEqual(2);
    // Keyboard: Enter on the focused pin would move focus in; here put focus on the open button, then Tab.
    await card.getByRole('button').first().focus();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    const shown = (await close.boundingBox()) as { width: number; height: number };
    expect(shown.width).toBeGreaterThanOrEqual(44);
    expect(shown.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Enter');
    await expect(card).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('leaflet-marker-icon');
  });

  test('opening or switching a card centres the pin in the map area above the card, with no zoom change and the card staying open', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, process.env.PIN_LOCALE ?? 'en');
    const zoomBefore = await page.evaluate(() => sessionStorage.getItem('uflow_map_view'));
    const check = async (pin: Locator) => {
      await tapPin(page, pin);
      await page.waitForTimeout(900); // pan animation 350ms plus settling
      const card = page.getByTestId('pin-preview-card');
      await expect(card).toBeVisible(); // the pan itself did not close it
      const cardTop = ((await card.boundingBox()) as { y: number }).y;
      const headerBottom = await page.evaluate(() =>
        Math.max(
          0,
          ...Array.from(document.querySelectorAll('header'))
            .map((h) => h.getBoundingClientRect().bottom)
            .filter((b) => b < 320),
        ),
      );
      const selected = page.locator('.leaflet-marker-icon[aria-pressed="true"]');
      const box = (await selected.boundingBox()) as {
        x: number;
        y: number;
        width: number;
        height: number;
      };
      const pinCentreY = box.y + box.height / 2;
      const bandCentre = headerBottom + (cardTop - headerBottom) / 2;
      const cardBox = (await card.boundingBox()) as { x: number; width: number };
      // On the card's centre line (the card is not centred in the map between 640 and 767 px).
      expect(
        Math.abs(box.x + box.width / 2 - (cardBox.x + cardBox.width / 2)),
        'horizontal centre on the card',
      ).toBeLessThanOrEqual(8);
      expect(
        Math.abs(pinCentreY - bandCentre),
        'vertical centre of the visible band',
      ).toBeLessThanOrEqual(8);
    };
    await check(pinNamed(page, 'Beispiel Grill'));
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-centred-first.png`);
    await check(page.locator(PIN).nth(1));
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-centred-after-switch.png`);
    expect(
      await page.evaluate(() => JSON.parse(sessionStorage.getItem('uflow_map_view') ?? '{}').zoom),
    ).toBe(JSON.parse(zoomBefore || '{"zoom":6}').zoom);
  });

  test('the zoom buttons show their + and - icons', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    if (WIDTH < 640) return; // the buttons only show from sm up
    for (const name of ['Zoom in', 'Zoom out']) {
      await expect(page.getByRole('button', { name }).locator('svg')).toBeVisible({
        timeout: 15_000,
      });
    }
  });

  test('the seal has the same size on a one-line and a two-line name', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    const heights: number[] = [];
    for (const pin of [pinNamed(page, 'Beispiel Grill'), pinNamed(page, FULL_NAME)]) {
      await tapPin(page, pin);
      await page.waitForTimeout(900);
      const seal = (await page.getByTestId('pin-card-seal').boundingBox()) as {
        width: number;
        height: number;
      };
      heights.push(seal.height, seal.width);
    }
    expect(heights.every((h) => Math.abs(h - 64) <= 1)).toBe(true);
  });

  test('a soft ring sits under the selected pin tip at every zoom, pulses once, and goes when the card closes', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    for (const zoom of [8, 12, 16]) {
      await page.addInitScript(
        (z) =>
          sessionStorage.setItem(
            'uflow_map_view',
            JSON.stringify({ lat: 52.52, lng: 13.405, zoom: z }),
          ),
        zoom,
      );
      await openMap(page, 'en');
      const pin = pinNamed(page, 'Beispiel Grill');
      await pin.click();
      await page.waitForTimeout(900);
      const ring = page.locator('.uflow-pin-ring-icon');
      await expect(ring).toHaveCount(1);
      const r = (await ring.boundingBox()) as {
        x: number;
        y: number;
        width: number;
        height: number;
      };
      const p = (await pin.boundingBox()) as typeof r;
      // The pin icon is 55x64 anchored at (26, 61): that point is the coordinate, the pin's tip.
      expect(Math.abs(r.x + r.width / 2 - (p.x + 26)), `zoom ${zoom} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(r.y + r.height / 2 - (p.y + 61)), `zoom ${zoom} y`).toBeLessThanOrEqual(1);
      expect(r.width).toBeGreaterThanOrEqual(36);
      expect(r.width).toBeLessThanOrEqual(44);
      // The pin keeps its normal size.
      expect(Math.abs(p.width - 55)).toBeLessThanOrEqual(1);
      expect(await pin.getAttribute('aria-pressed')).toBe('true');
      await page.keyboard.press('Escape');
      await expect(ring).toHaveCount(0);
      await expect(pin).not.toHaveAttribute('aria-pressed', 'true');
    }
  });

  test('the ring pulses only when motion is allowed', async ({ page }) => {
    test.setTimeout(240_000);
    const pulse = async () => {
      await openMap(page, 'en');
      await pinNamed(page, 'Beispiel Grill').click();
      return page
        .locator('.uflow-pin-ring-icon span')
        .evaluate((el) => getComputedStyle(el, '::after').animationName);
    };
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await pulse()).toBe('uflow-ring-pulse');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await pulse()).toBe('none');
  });

  test('the cuisine and address grey is readable: at least 4.5:1 on the white card', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    for (const id of ['pin-card-category', 'pin-card-address']) {
      const ratio = await card.getByTestId(id).evaluate((el) => {
        const [r, g, b] = (getComputedStyle(el).color.match(/\d+(\.\d+)?/g) ?? []).map(Number);
        const lin = (c: number) => {
          const v = c / 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        return 1.05 / (lum + 0.05); // text on white
      });
      expect(ratio, `${id} contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('/search map view (phone only) also shows the card, with no seal and no chips', async ({
    page,
    pageIssues,
  }) => {
    test.setTimeout(240_000);
    test.skip(WIDTH >= 768, '/search map mode is a phone layout');
    await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await page.route(/\/rest\/v1\/locations\?/, (route) => {
      const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
      return route.fulfill({ status: 200, headers, body: JSON.stringify(FIXTURE_ROWS) });
    });
    await page.goto('/search?section=food&view=map');
    await pinNamed(page, 'Beispiel Grill').click({ timeout: 150_000 });
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Beispiel Grill');
    await expect(card.getByTestId('pin-card-seal')).toHaveCount(0);
    await expect(card.getByTestId('pin-card-chips')).toHaveCount(0);
    await page.waitForTimeout(900);
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-search-page.png`);
    expect(pageIssues.consoleErrors, 'console errors').toEqual([]);
    await card.getByRole('button').first().click();
    await page.waitForURL((url) => url.pathname.startsWith('/p/'), { timeout: 150_000 });
  });

  test('keyboard: Tab to a pin, Enter opens the card with focus inside it, Escape puts focus back on the pin', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, process.env.PIN_LOCALE ?? 'en');
    // Real keys, no clicks: tab until a pin has focus.
    let onPin = false;
    for (let i = 0; i < 80 && !onPin; i++) {
      await page.keyboard.press('Tab');
      onPin = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return (
          !!el?.classList.contains('leaflet-marker-icon') && el.getAttribute('role') === 'button'
        );
      });
    }
    expect(onPin, 'a pin reached by Tab').toBe(true);
    const title = await page.evaluate(() => document.activeElement?.getAttribute('title'));
    await page.keyboard.press('Enter');
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('aria-label', title as string);
    await expect
      .poll(() =>
        page.evaluate(() => !!document.activeElement?.closest('[data-testid="pin-preview-card"]')),
      )
      .toBe(true);
    // Keyboard open: the focused button speaks for itself, so the live region stays silent.
    await expect(page.getByRole('status')).toHaveText('');
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('title')))
      .toBe(title);
  });

  test('keyboard: Space on a focused pin opens the card too', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await pinNamed(page, 'Beispiel Grill').focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('pin-preview-card')).toBeVisible();
  });

  test('the card opens the place page; another pin switches the card', async ({ page }) => {
    test.setTimeout(240_000);
    await openMap(page, 'en');
    await tapPin(page, pinNamed(page, 'Beispiel Grill'));
    const card = page.getByTestId('pin-preview-card');
    await expect(card).toHaveAttribute('aria-label', 'Beispiel Grill');

    await tapPin(page, page.locator(PIN).nth(1));
    await expect(card).toContainText('Ein sehr langer Restaurantname');

    await card.getByRole('button').first().click();
    await page.waitForURL((url) => url.pathname.startsWith('/p/'), { timeout: 150_000 });
  });

  test('the card leaves the zoom buttons uncovered and does not block panning', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openMap(page, process.env.PIN_LOCALE ?? 'en');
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
    // By icon, not by name: the names are translated.
    const zoom = page.locator('button').filter({ has: page.locator('svg.lucide-plus') });
    if (await zoom.isVisible()) {
      expect(await overlaps(zoom), 'card covers the zoom buttons').toBe(false);
    }
    const toggle = page
      .locator('button')
      .filter({ has: page.locator('svg.lucide-list, svg.lucide-map') });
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
    await expect(card.getByRole('img', { name: /ختم/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'إغلاق' })).toBeAttached();
    expect(await card.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    await page.waitForTimeout(400); // slide-up finished
    await shot(page, `${EVIDENCE}/1249-${WIDTH}x${HEIGHT}-ar.png`);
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
      await shot(page, `${EVIDENCE}/1249-seed-${WIDTH}x${HEIGHT}-${locale}-${label}.png`);
    });
  }

  test('capture right after switching pins (centring)', async ({ page }) => {
    test.setTimeout(240_000);
    const locale = process.env.PIN_LOCALE ?? 'en';
    await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
    await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
    await page.addInitScript(() =>
      sessionStorage.setItem(
        'uflow_map_view',
        JSON.stringify({ lat: 52.515, lng: 13.383, zoom: 14 }),
      ),
    );
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await page.goto('/food?view=map');
    await page
      .locator('.leaflet-marker-icon[title="Beirut Garden Grill"]')
      .click({ timeout: 150_000 });
    await page.waitForTimeout(800);
    await page.locator('.leaflet-marker-icon[title^="Familienrestaurant"]').click();
    await page.waitForTimeout(900);
    await shot(page, `${EVIDENCE}/1249-seed-${WIDTH}x${HEIGHT}-${locale}-after-switch.png`);
  });

  test('one-line and two-line name side by side (equal seal, aligned chips)', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const locale = process.env.PIN_LOCALE ?? 'en';
    await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
    await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
    await page.addInitScript(() =>
      sessionStorage.setItem(
        'uflow_map_view',
        JSON.stringify({ lat: 52.515, lng: 13.383, zoom: 14 }),
      ),
    );
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await page.goto('/food?view=map');
    const shots: string[] = [];
    for (const title of ['Beirut Garden Grill', 'Familienrestaurant Al-Madina']) {
      await page.locator(`.leaflet-marker-icon[title^="${title}"]`).click({ timeout: 150_000 });
      await page.waitForTimeout(1000);
      const card = page.getByTestId('pin-preview-card');
      await card.getByTestId('pin-card-seal').waitFor();
      shots.push((await card.screenshot()).toString('base64'));
    }
    // Compose the two card crops into one image so they can be compared at a glance.
    const sheet = await browser.newPage({ viewport: { width: WIDTH, height: 360 } });
    await sheet.setContent(
      `<body style="margin:0;padding:16px;background:#ddd;display:flex;flex-direction:column;gap:16px;align-items:center">${shots
        .map((b) => `<img src="data:image/png;base64,${b}">`)
        .join('')}</body>`,
    );
    await sheet.screenshot({
      path: `${EVIDENCE}/1249-seed-${WIDTH}x${HEIGHT}-${locale}-side-by-side.png`,
    });
    await sheet.close();
  });
});
