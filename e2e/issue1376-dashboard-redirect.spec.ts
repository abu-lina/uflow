// Plain Playwright, not ./fixtures: the signed-in tests use /dev-login, which must see the real
// socket address in x-forwarded-for (see issue1374-dev-login.spec.ts).
import { expect, test } from '@playwright/test';

/**
 * Issue 1376: /dashboard had no page and answered 404. It now redirects to the provider review
 * queue; the dashboard layout still decides who may see it.
 */
const productionBuild = !!process.env.CI;

test.describe('issue 1376: /dashboard', () => {
  test('when I open /dashboard directly, the server answers one 307 to the review queue', async ({
    request,
  }) => {
    // One real hop, no rendered /dashboard shell: a streamed in-page redirect loaded two documents and
    // doubled the link prefetches, which pushed the #1283 session over the page rate limit.
    const res = await request.get('/dashboard', { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers().location).toMatch(/^(https?:\/\/[^/]+)?\/dashboard\/providers\/review$/);
  });

  test('when I open /dashboard signed out, I land on the login page, not a 404', async ({
    page,
  }) => {
    const res = await page.goto('/dashboard');
    expect(res?.status()).not.toBe(404);
    await expect(page).toHaveURL(/\/login(\?|$)/);
  });

  test('when I open /dashboard as an admin, I land on the review queue', async ({ page }) => {
    test.skip(productionBuild, '/dev-login exists only on the dev server');
    await page.goto('/dev-login?go=/food');
    const landed = page.waitForResponse(
      (r) =>
        r.request().resourceType() === 'document' &&
        r.url().endsWith('/dashboard/providers/review'),
    );
    await page.goto('/dashboard');
    expect((await landed).status()).toBe(200);
    await expect(page).toHaveURL(/\/dashboard\/providers\/review$/);
  });

  test('when I click back on the review page, I land on /food', async ({ page }) => {
    test.skip(productionBuild, '/dev-login exists only on the dev server');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dev-login');
    await expect(page).toHaveURL(/\/dashboard\/providers\/review$/);
    await page
      .getByRole('button', { name: /back|zurück/i })
      .first()
      .click();
    // Destination content, not just a changed URL: the /food page's mobile discovery header.
    await expect(page).toHaveURL(/^http:\/\/[^/]+\/food(\?|$)/);
    await expect(page.getByTestId('discovery-header')).toBeVisible();
  });
});
