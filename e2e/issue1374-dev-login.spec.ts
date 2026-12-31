// Plain Playwright, not ./fixtures: the fixtures forge x-forwarded-for per test, and /dev-login must see
// what Next itself puts there for a real local browser (the socket address).
import { expect, test } from '@playwright/test';

/**
 * Issue 1374: one-click local admin login for checking lanes on localhost.
 *
 * CI runs the suite against a production build (`npm run start`), where /dev-login must not exist.
 * Lanes run it against `npm run dev` on the local stack, where it signs in the local admin.
 * The Supabase URL is already forced local by resolveSupabaseEnv() in playwright.config.ts.
 */
const productionBuild = !!process.env.CI;

test.describe('issue 1374: /dev-login', () => {
  test('in a production build, /dev-login answers 404', async ({ request }) => {
    test.skip(!productionBuild, 'needs a production build; CI runs this');
    const res = await request.get('/dev-login?go=/dashboard', { maxRedirects: 0 });
    expect(res.status()).toBe(404);
    expect(res.headers()['set-cookie']).toBeUndefined();
  });

  test('on the local stack, the bare link lands on a real admin page logged in as admin', async ({
    page,
  }) => {
    test.skip(productionBuild, 'dev server only; a production build answers 404');
    // The landing page itself, not only its URL: /dashboard has no page and answered 404 (#1374).
    const landed = page.waitForResponse(
      (r) =>
        r.request().resourceType() === 'document' &&
        r.url().endsWith('/dashboard/providers/review'),
    );
    await page.goto('/dev-login');
    expect((await landed).status()).toBe(200);
    await expect(page).toHaveURL(/\/dashboard\/providers\/review$/);

    // The server reads the real cookie and the role from public.users.
    const role = await page.request.get('/api/admin/check-role');
    expect(role.status()).toBe(200);
    expect((await role.json()).databaseRole).toBe('admin');

    // The browser client holds the session too: the header shows the signed-in profile menu.
    await page.goto('/');
    await expect(page.getByTestId('profile-menu-trigger')).toBeVisible();
  });

  test('an off-site go lands on the provider review queue', async ({ page }) => {
    test.skip(productionBuild, 'dev server only; a production build answers 404');
    await page.goto('/dev-login?go=//example.com');
    await expect(page).toHaveURL(
      /^http:\/\/(127\.0\.0\.1|localhost):\d+\/dashboard\/providers\/review$/,
    );
  });
});
