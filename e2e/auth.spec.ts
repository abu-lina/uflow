import type { Page } from '@playwright/test';

import { expect, test, TEST_EMAIL, TEST_PASSWORD } from './fixtures';

const PROFILE_MENU = '[data-testid="profile-menu-trigger"]';
const LOGOUT_BUTTON = '[data-testid="logout-button"]';
// :visible skips React's hidden streamed copy of the form (#1090); users never see it.
const EMAIL_INPUT = 'input[type="email"]:visible';

async function login(page: Page): Promise<void> {
  // 'load' (not the default commit) so hydration is complete before we click
  // submit; a pre-hydration click is dropped and the form never submits.
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator(EMAIL_INPUT).fill(TEST_EMAIL);
  await page.locator('input[type="password"]:visible').fill(TEST_PASSWORD);
  // AuthSyncer writes the session cookie via this POST after the profile menu
  // renders (#1103), so listen before submit and await it last.
  const authSet = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/set') && r.request().method() === 'POST',
    { timeout: 15_000 },
  );
  // Keeps an early failure below from also surfacing as an unhandled rejection.
  authSet.catch(() => {});
  await page.locator('button[type="submit"]:visible').click();
  // The app redirects via a user-driven effect once auth state commits.
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
  await expect(page.locator(PROFILE_MENU)).toBeVisible({ timeout: 15_000 });
  expect((await authSet).ok()).toBe(true);
}

test.describe('authentication', () => {
  test('/login shows exactly one email input at every moment (#1090)', async ({ page }) => {
    // Next's vendored React streams the /login Suspense boundary as
    // <div hidden id="S:N"> and reveals it later through a batched timer ($RV).
    // When a provider update during hydration wins that race, React
    // client-renders the boundary and the hidden server copy stays in the DOM
    // until the timer fires. Slow CI runners hit this window; hold it open for
    // 1.5s so every run covers it.
    //
    // Two guards, two jobs:
    // - fill() through EMAIL_INPUT is the regression guard for the e2e flake:
    //   without :visible it fails with the CI strict mode violation whenever
    //   the hidden copy is present (4/20 and 3/10 locally with the window held open).
    // - maxVisible === 1 is AC3, the user-facing claim: a person never sees two
    //   email inputs. The hidden copy cannot trip it; only a visible duplicate
    //   (say, a future layout rendering two forms) would.
    await page.addInitScript(() => {
      const w = window as unknown as { __maxVisibleEmailInputs: number; __revealsHeld: number };
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeRaf = window.requestAnimationFrame.bind(window);
      const holdReveal = (fn: unknown) => {
        const isReveal = typeof fn === 'function' && fn.name.includes('$RV');
        if (isReveal) w.__revealsHeld += 1;
        return isReveal;
      };
      // React's inline $RC picks requestAnimationFrame before its first-paint
      // timestamp ($RT) exists and setTimeout after it. Locally it was rAF 20/20;
      // a chunk that arrives later, as on a slow runner, takes setTimeout. Hold both.
      window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
        nativeSetTimeout(fn, holdReveal(fn) ? 1500 : ms, ...args)) as typeof window.setTimeout;
      window.requestAnimationFrame = (fn) =>
        holdReveal(fn) ? nativeSetTimeout(fn, 1500) : nativeRaf(fn);

      w.__maxVisibleEmailInputs = 0;
      w.__revealsHeld = 0;
      new MutationObserver(() => {
        const visible = Array.from(document.querySelectorAll('input[type="email"]')).filter((el) =>
          el.checkVisibility(),
        ).length;
        w.__maxVisibleEmailInputs = Math.max(w.__maxVisibleEmailInputs, visible);
      }).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'style', 'class'],
      });
    });

    await page.goto('/login', { waitUntil: 'load' });
    // The login() helper must find a single, fillable email input in this window.
    await page.locator(EMAIL_INPUT).fill(TEST_EMAIL);

    // 0 means React no longer reveals through $RV and this test covers nothing; revisit it.
    await expect
      .poll(
        () => page.evaluate(() => (window as unknown as { __revealsHeld: number }).__revealsHeld),
        { message: 'React reveal timer ($RV) was not intercepted', timeout: 10_000 },
      )
      .toBeGreaterThan(0);
    // The reveal has run once the hidden streamed copy is gone.
    await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'), null, {
      timeout: 10_000,
    });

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
