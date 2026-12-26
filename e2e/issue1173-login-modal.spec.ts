import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Locator, Page } from '@playwright/test';

import { expect, resolveSupabaseEnv, test, TEST_EMAIL, TEST_PASSWORD } from './fixtures';

// #1173 / #1174: the login window is a dialog on the shared Modal, full screen on phones and a card from 768px.
// Layout only exists in a real browser. Logins here go through the real modal against the local Supabase, no mocks.
const NAME = 'E2E Login Modal 1173';
const PHONES = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
];
const DESKTOP = { width: 1280, height: 800 };

let admin: SupabaseClient | undefined;
let providerId: string | undefined;
// #1277: /p/<id> redirects to the readable address, so "back where I was" is that address.
let providerPath = '';

// This spec writes a provider row with the service role key: allow only a local Supabase.
function assertLocalSupabase(apiUrl: string): void {
  const url = new URL(apiUrl);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (!local || url.search || url.hash || url.username || url.password) {
    throw new Error(`Refusing to seed provider rows: ${apiUrl} is not a local Supabase.`);
  }
}

test.beforeAll(async () => {
  const env = resolveSupabaseEnv();
  assertLocalSupabase(env.apiUrl);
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
      // Gives the Values & amenities section a confirm control, which asks a signed-out visitor to log in.
      has_prayer_space: true,
    })
    .select('provider_id')
    .single();
  if (error) throw error;
  providerId = data.provider_id;
  // Migration 175 sets the address after the insert, so RETURNING cannot show it; read it back.
  const { data: row, error: readError } = await admin
    .from('providers')
    .select('listing_address')
    .eq('provider_id', providerId)
    .single();
  if (readError) throw readError;
  providerPath = `/p/${row.listing_address}`;
});

test.afterAll(async () => {
  if (!admin || !providerId) return;
  const { data, error } = await admin
    .from('providers')
    .delete()
    .eq('provider_id', providerId)
    .select('provider_id');
  if (error) throw error;
  expect(data?.length, 'seeded provider row deleted').toBe(1);
});

function loginDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: page.locator('input[type="password"]') });
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no layout box');
  return b;
}

// HalalTrustPopup auto-opens for the first 10 views and would sit over the page.
async function openProvider(page: Page, size: { width: number; height: number }) {
  await page.addInitScript(() => localStorage.setItem('uf_halal_popup_view_count', '10'));
  await page.setViewportSize(size);
  await page.goto(`/p/${providerId}`);
  // Phones render the name as a heading; the desktop pop-up shows it inside the shared Modal's content.
  await expect(
    page
      .getByRole('heading', { name: NAME })
      .or(page.getByTestId('modal-content').getByText(NAME))
      .first(),
  ).toBeVisible({ timeout: 20_000 });
}

// Signed out, the prayer-space check asks for a login.
// Language-independent: the confirm controls are the only buttons announcing a dialog (aria-haspopup).
async function openLoginFromConfirmControl(page: Page): Promise<Locator> {
  const control = page.locator('button[aria-haspopup="dialog"]').filter({ visible: true });
  const sections = page.locator('button[aria-expanded="false"]:has(h3)').filter({ visible: true });
  await expect(sections.first()).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 6 && (await control.count()) === 0; i += 1) {
    await sections.first().click();
  }
  await control.first().click();
  const dialog = loginDialog(page);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  return dialog;
}

async function logInThroughModal(dialog: Locator) {
  await dialog.locator('input[type="email"]').fill(TEST_EMAIL);
  await dialog.locator('input[type="password"]').fill(TEST_PASSWORD);
  await dialog.locator('button[type="submit"]').click();
}

for (const size of PHONES) {
  test(`when I am signed out on a ${size.width}px phone and need a login, the window fills the screen with full-width fields`, async ({
    page,
  }) => {
    await openProvider(page, size);
    const dialog = await openLoginFromConfirmControl(page);
    expect(new URL(page.url()).pathname).toBe(providerPath);

    const card = await box(dialog.getByTestId('auth-dialog-card'));
    expect(card.x).toBe(0);
    expect(card.y).toBe(0);
    expect(card.width).toBe(size.width);
    expect(card.height).toBe(size.height);

    // The bordered field box around each input spans the card minus its 24px side padding.
    for (const type of ['email', 'password']) {
      const field = dialog.locator(`input[type="${type}"]`).locator('xpath=../..');
      expect((await box(field)).width).toBe(size.width - 48);
    }
    const submit = await box(dialog.locator('button[type="submit"]'));
    expect(submit.y + submit.height).toBeLessThanOrEqual(size.height);
  });
}

test('when I log in on a phone, I come back to where I was, signed in', async ({ page }) => {
  await openProvider(page, PHONES[1]);
  const dialog = await openLoginFromConfirmControl(page);
  await logInThroughModal(dialog);

  await expect(dialog).toBeHidden({ timeout: 15_000 });
  expect(new URL(page.url()).pathname).toBe(providerPath);
  // Signed in: the confirm dialog for the same item opens by itself.
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /^(confirm|bestätigen)$/i }),
  ).toBeVisible({
    timeout: 15_000,
  });
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name === 'sb-access-token')).toBe(true);
});

for (const width of [768, 1024]) {
  test(`at ${width}px the window is a card and the form column is wide enough for the placeholders`, async ({
    page,
  }) => {
    await openProvider(page, { width, height: 800 });
    const dialog = await openLoginFromConfirmControl(page);
    const card = await box(dialog.getByTestId('auth-dialog-card'));
    expect(card.x).toBeGreaterThan(0);
    expect(card.width).toBeLessThan(width);
    for (const input of [
      dialog.locator('input[type="email"]'),
      dialog.locator('input[type="password"]'),
    ]) {
      // The placeholder, drawn in the input's own font, fits inside the input.
      const fits = await input.evaluate((el: HTMLInputElement) => {
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.font = getComputedStyle(el).font;
        return ctx.measureText(el.placeholder).width <= el.clientWidth;
      });
      expect(fits).toBe(true);
    }
  });
}

test('when I open the login window on desktop, it looks as before: a 1142x694 rounded card, centred', async ({
  page,
}) => {
  await openProvider(page, DESKTOP);
  const dialog = await openLoginFromConfirmControl(page);
  const cardLocator = dialog.getByTestId('auth-dialog-card');
  const card = await box(cardLocator);
  expect(card.width).toBe(1142);
  expect(card.height).toBe(694);
  expect(Math.round(card.x)).toBe(Math.round((DESKTOP.width - 1142) / 2));
  await expect(cardLocator).toHaveCSS('border-top-left-radius', '24px');
});

test('on a 1366x768 laptop the whole 694px card is visible, nothing clipped', async ({ page }) => {
  await openProvider(page, { width: 1366, height: 768 });
  const dialog = await openLoginFromConfirmControl(page);
  const card = await box(dialog.getByTestId('auth-dialog-card'));
  expect(card.height).toBe(694);
  expect(card.y).toBeGreaterThanOrEqual(0);
  expect(card.y + card.height).toBeLessThanOrEqual(768);
  // Only the form column may scroll; the Modal content box around the card must not.
  const outerScrolls = await page
    .getByTestId('modal-content')
    .last()
    .evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(outerScrolls).toBe(false);
});

test('when I log in on desktop, I come back to where I was, signed in', async ({ page }) => {
  await openProvider(page, DESKTOP);
  const dialog = await openLoginFromConfirmControl(page);
  await logInThroughModal(dialog);
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  expect(new URL(page.url()).pathname).toBe(providerPath);
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /^(confirm|bestätigen)$/i }),
  ).toBeVisible({
    timeout: 15_000,
  });
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name === 'sb-access-token')).toBe(true);
});

test('when I open it over the provider pop-up and press Esc, only the login window closes', async ({
  page,
}) => {
  await openProvider(page, DESKTOP);
  const control = page.getByRole('button', { name: /prayer|gebet/i }).first();
  const dialog = await openLoginFromConfirmControl(page);
  await expect(dialog.locator('input[type="email"]')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('modal-content').getByText(NAME).first()).toBeVisible();
  await expect(control).toBeFocused();
});

for (const name of [/^(login|anmelden)$/i, /^(register|registrieren)$/i]) {
  test(`when I press Enter on the header ${name.source} button, a window opens with focus inside, Tab stays inside and Esc returns focus`, async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    const opener = page.locator('header').getByRole('button', { name });
    await opener.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
    // Forward past the last control wraps to the first...
    for (let i = 0; i < 15; i += 1) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    // ...and Shift+Tab from the first control wraps to the last.
    await dialog.locator('input[type="email"]').focus();
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside()).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
}

// Signed out, Save in the action bar asks for a login (review round 1).
async function pressSave(page: Page) {
  const byRole = page
    .getByRole('button', { name: /^(save|speichern)$/i })
    .filter({ visible: true });
  const byText = page.getByText(/^(save|speichern)$/i).filter({ visible: true });
  await ((await byRole.count()) ? byRole.first() : byText.first()).click();
}

for (const size of [DESKTOP, PHONES[1]]) {
  test(`when I am signed out and press Save at ${size.width}px, the login window opens over the provider and Esc closes only it`, async ({
    page,
  }) => {
    await openProvider(page, size);
    // Wait for hydration: the Save handler only exists once React has attached.
    await page.waitForLoadState('networkidle');
    await pressSave(page);
    const dialog = loginDialog(page);
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname).toBe(providerPath);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(providerPath);
    await expect(page.getByText(NAME).filter({ visible: true }).first()).toBeVisible();
  });
}

test('on a 375x360 phone (keyboard open), the submit button can be scrolled into view and pressed', async ({
  page,
}) => {
  await openProvider(page, { width: 375, height: 360 });
  const dialog = await openLoginFromConfirmControl(page);
  const card = await box(dialog.getByTestId('auth-dialog-card'));
  expect(card.height).toBe(360);
  const submit = dialog.locator('button[type="submit"]');
  await submit.scrollIntoViewIfNeeded();
  const b = await box(submit);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(360);
  // Empty fields: the browser blocks the submit and points at the email field, proving the press landed.
  await submit.click();
  await expect(dialog.locator('input[type="email"]')).toBeFocused();
});

test('when I enter a wrong password, I see the error inline and can try again', async ({
  page,
}) => {
  await openProvider(page, DESKTOP);
  const dialog = await openLoginFromConfirmControl(page);
  await dialog.locator('input[type="email"]').fill(TEST_EMAIL);
  await dialog.locator('input[type="password"]').fill('definitely-wrong-password');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 15_000 });
  await expect(dialog.locator('button[type="submit"]')).toBeEnabled();

  await logInThroughModal(dialog);
  await expect(dialog).toBeHidden({ timeout: 15_000 });
});

test('when the network fails, I see a network error (not wrong credentials) and a retry signs me in', async ({
  page,
}) => {
  await openProvider(page, DESKTOP);
  const dialog = await openLoginFromConfirmControl(page);
  let failed = false;
  await page.route('**/api/check-email-exists', async (route) => {
    if (failed) return route.continue();
    failed = true;
    return route.abort('internetdisconnected');
  });
  await logInThroughModal(dialog);
  const alert = dialog.getByRole('alert');
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await expect(alert).toContainText(/connection|verbindung/i);
  await expect(alert).not.toContainText(/invalid|ungültig/i);

  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
});

for (const lang of ['ar', 'de']) {
  test(`at 375px in ${lang} the window fits: no sideways scroll, submit in view`, async ({
    page,
  }) => {
    await page.addInitScript((l) => localStorage.setItem('preferred-language', l), lang);
    await openProvider(page, PHONES[1]);
    const dialog = await openLoginFromConfirmControl(page);
    const card = dialog.getByTestId('auth-dialog-card');
    const overflow = await card.evaluate((el) => {
      const scroller = el.querySelector('[data-auth-scroll]') as HTMLElement;
      return {
        card: el.scrollWidth - el.clientWidth,
        scroller: scroller.scrollWidth - scroller.clientWidth,
      };
    });
    expect(overflow).toEqual({ card: 0, scroller: 0 });
    const submit = await box(dialog.locator('button[type="submit"]'));
    console.log(`[${lang} 375] submit y=${submit.y} bottom=${submit.y + submit.height}`);
    expect(submit.y + submit.height).toBeLessThanOrEqual(PHONES[1].height);
  });
}

// Sign-up opens only from the header (desktop widths); resize after opening to measure the smaller layouts.
test('the sign-up window fits at 1280, 768 and 375: no sideways scroll, submit reachable', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await page
    .locator('header')
    .getByRole('button', { name: /^(register|registrieren)$/i })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  for (const size of [DESKTOP, { width: 768, height: 800 }, PHONES[1]]) {
    await page.setViewportSize(size);
    const card = dialog.getByTestId('auth-dialog-card');
    const c = await box(card);
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const submit = dialog.locator('button[type="submit"]');
    await submit.scrollIntoViewIfNeeded();
    const s = await box(submit);
    console.log(
      `[signup ${size.width}] card ${c.width}x${c.height} submit bottom=${s.y + s.height}`,
    );
    expect(s.y + s.height).toBeLessThanOrEqual(size.height);
  }
});

test('after a real login from the header, focus lands on the profile menu, not the page body', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await page
    .locator('header')
    .getByRole('button', { name: /^(login|anmelden)$/i })
    .click();
  const dialog = loginDialog(page);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await logInThroughModal(dialog);
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId('profile-menu-trigger')).toBeFocused({ timeout: 15_000 });
});
