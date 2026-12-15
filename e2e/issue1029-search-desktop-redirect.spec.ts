import { expect, test } from './fixtures';

// #1029: /search is mobile-only markup. At 768px and wider it hands off to the results page.
const mobileHeading = /^(Search|Suchen)$/;

test.describe('/search desktop redirect (#1029)', () => {
  for (const width of [375, 767]) {
    test(`at ${width}px I stay on /search and see the mobile page`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/search');

      await expect(page.getByRole('heading', { name: mobileHeading })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/search');
    });
  }

  test('at 768px /search lands on /food', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 800 });
    await page.goto('/search');

    await page.waitForURL((url) => url.pathname === '/food');
  });

  // Ummah is inactive (SECTION_META), so like the mobile Search button it resolves to Food.
  test('at 1280px q and city carry over to the results page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/search?section=ummah&q=pizza&city=Berlin');

    await page.waitForURL((url) => url.pathname === '/food/berlin');
    expect(new URL(page.url()).searchParams.get('q')).toBe('pizza');
  });

  test('at 1280px back after the redirect does not return to /search', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/about');
    await page.goto('/search');
    await page.waitForURL((url) => url.pathname === '/food');

    await page.goBack();

    await page.waitForURL((url) => url.pathname === '/about');
  });

  test('loading at 375px then widening to 1280px redirects to the results page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/search?q=pizza');
    await expect(page.getByRole('heading', { name: mobileHeading })).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });

    await page.waitForURL((url) => url.pathname === '/food');
    expect(new URL(page.url()).searchParams.get('q')).toBe('pizza');
  });
});
