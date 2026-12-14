import type { Page } from '@playwright/test';

import { expect, test, TEST_EMAIL, TEST_PASSWORD } from './fixtures';

const PROFILE_MENU = '[data-testid="profile-menu-trigger"]';
const LOGOUT_BUTTON = '[data-testid="logout-button"]';
// :visible skips React's hidden streamed copy of the form (#1090); users never see it.
const EMAIL_INPUT = 'input[type="email"]:visible';
const PASSWORD_INPUT = 'input[type="password"]:visible';
const SUBMIT_BUTTON = 'button[type="submit"]:visible';

async function login(page: Page): Promise<void> {
  // 'load' (not the default commit) so hydration is complete before we click
  // submit; a pre-hydration click is dropped and the form never submits.
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator(EMAIL_INPUT).fill(TEST_EMAIL);
  await page.locator(PASSWORD_INPUT).fill(TEST_PASSWORD);
  await page.locator(SUBMIT_BUTTON).click();
  // The app redirects via a user-driven effect once auth state commits.
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
  await expect(page.locator(PROFILE_MENU)).toBeVisible({ timeout: 15_000 });
}

test.describe('authentication', () => {
  test('/login shows exactly one email input at every moment (#1090)', async ({ page }) => {
    // React streams the /login Suspense boundary as <div hidden id="S:N"> and
    // reveals it later through a batched timer ($RV). When hydration wins that
    // race, React client-renders the boundary and the hidden server copy stays
    // in the DOM until the timer fires. Slow CI runners hit this window; hold
    // it open for 1.5s so every run covers it. If React renames $RV this
    // becomes a plain load and the test still holds.
    await page.addInitScript(() => {
      const w = window as unknown as { __maxVisibleEmailInputs: number };
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeRaf = window.requestAnimationFrame.bind(window);
      const isReveal = (fn: unknown) => typeof fn === 'function' && fn.name.includes('$RV');
      window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
        nativeSetTimeout(fn, isReveal(fn) ? 1500 : ms, ...args)) as typeof window.setTimeout;
      window.requestAnimationFrame = (fn) =>
        isReveal(fn) ? nativeSetTimeout(fn, 1500) : nativeRaf(fn);

      w.__maxVisibleEmailInputs = 0;
      new MutationObserver(() => {
        const visible = Array.from(document.querySelectorAll('input[type="email"]')).filter(
          (el) => (el as HTMLElement).offsetParent !== null,
        ).length;
        w.__maxVisibleEmailInputs = Math.max(w.__maxVisibleEmailInputs, visible);
      }).observe(document, { childList: true, subtree: true });
    });

    await page.goto('/login', { waitUntil: 'load' });
    // The login() helper must find a single, fillable email input in this window.
    await page.locator(EMAIL_INPUT).fill(TEST_EMAIL);
    await page.waitForTimeout(2_000);

    const maxVisible = await page.evaluate(
      () => (window as unknown as { __maxVisibleEmailInputs: number }).__maxVisibleEmailInputs,
    );
    expect(maxVisible).toBe(1);
    await expect(page.locator(EMAIL_INPUT)).toHaveValue(TEST_EMAIL);
  });

  test('email/password login reaches an authenticated state', async ({ page, context }) => {
    await login(page);

    const cookieNames = (await context.cookies()).map((c) => c.name);
    expect(cookieNames.some((name) => name.startsWith('sb'))).toBe(true);
  });

  test('session survives a full page reload', async ({ page }) => {
    // Guards the @supabase/ssr cookie contract: a reload round-trips the
    // session through cookies, middleware and server rendering.
    await login(page);

    await page.reload();

    await expect(page.locator(PROFILE_MENU)).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname).not.toBe('/login');

    // Server-side leg: the dashboard layout resolves auth through
    // getUserFromCookie (SSR cookie read + sb-access-token fallback). An
    // authenticated non-admin lands on /food. An anonymous user is sent to
    // /login and then bounced to /profile by client-side auth, so assert the
    // landing page itself rather than "not /login".
    await page.goto('/dashboard/enrichment');
    await page.waitForURL((url) => url.pathname !== '/dashboard/enrichment', {
      timeout: 15_000,
    });
    expect(new URL(page.url()).pathname).toBe('/food');
  });

  test('logout clears the session', async ({ page }) => {
    await login(page);

    await page.locator(PROFILE_MENU).click();
    await page.locator(LOGOUT_BUTTON).click();

    await expect(page.locator(PROFILE_MENU)).not.toBeVisible({ timeout: 15_000 });

    // A protected route must not render authenticated content afterwards.
    await page.goto('/profile');
    await page.waitForURL('**/login**', { timeout: 15_000 });
  });
});
