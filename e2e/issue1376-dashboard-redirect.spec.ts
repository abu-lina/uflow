// Plain Playwright, not ./fixtures: the signed-in tests use /dev-login, which must see the real
// socket address in x-forwarded-for (see issue1374-dev-login.spec.ts).
import { expect, test } from '@playwright/test';

/**
 * Issue 1376: /dashboard had no page and answered 404. It now redirects to the provider review
 * queue; the dashboard layout still decides who may see it.
 */
const productionBuild = !!process.env.CI;

test.describe('issue 1376: /dashboard', () => {
  test('when I open /dashboard signed out, I land on the login page, not a 404', async ({
    page,
  }) => {
    // The root loading.tsx streams the response, so the redirect arrives in the page (200), not
    // as a 307; check where the browser ends up.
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

  test('when I click back on the review page, I land on an existing page', async ({ page }) => {
    test.skip(productionBuild, '/dev-login exists only on the dev server');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dev-login');
    await expect(page).toHaveURL(/\/dashboard\/providers\/review$/);
    await page
      .getByRole('button', { name: /back|zurück/i })
      .first()
      .click();
    // Destination content, not just a changed URL: the home page rendered, not a not-found page.
    await expect(page).toHaveURL(/^http:\/\/[^/]+\/$/);
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.getByText(/404|not found|nicht gefunden/i)).toHaveCount(0);
  });
});
