import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// #1314: signed-out phone visitors choose the language on /login. Placement and RTL layout only
// exist in a real browser, so this is an e2e spec. Nothing here writes to Supabase.
const RTL_LOCALES = ['ar', 'ur', 'ps'];
const NATIVE: Record<string, string> = {
  en: 'English',
  de: 'Deutsch',
  tr: 'Türkçe',
  ar: 'العربية',
  ur: 'اردو',
  ps: 'پښتو',
};
// login.loginButton per locale. ar, ur and ps load lazily and fall back to German until they
// arrive, so the lang attribute alone can measure German text.
const LOGIN_BUTTON: Record<string, string> = {
  en: 'Login',
  de: 'Anmelden',
  tr: 'Giriş Yap',
  ar: 'تسجيل الدخول',
  ur: 'لاگ ان',
  ps: 'ننوتل',
};
// search.placeholder per locale, shown on /food.
const SEARCH_PLACEHOLDER: Record<string, string> = {
  en: 'Search in your Ummah',
  de: 'In deiner Ummah suchen',
  tr: 'Ümmetinde ara',
  ar: 'ابحث في أمتك',
  ur: 'اپنی امت میں تلاش کریں',
  ps: 'په خپل امت کې لټون وکړئ',
};

async function expectLocale(page: Page, locale: string): Promise<void> {
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', locale);
  await expect(html).toHaveAttribute('dir', RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr');
}

async function expectLoginIn(page: Page, locale: string): Promise<void> {
  await expectLocale(page, locale);
  await expect(
    page.locator('button[type="submit"]:visible', { hasText: LOGIN_BUTTON[locale] }),
  ).toBeVisible();
}

// The login page's own title row; the desktop header is a different <header>.
function loginHeader(page: Page): Locator {
  return page.locator('header').filter({ has: page.locator('h1') });
}

function switcher(page: Page): Locator {
  return loginHeader(page).locator('button[aria-haspopup]');
}

// Sets the starting language once; a later pick or reload keeps what the page stored.
async function startIn(page: Page, locale: string, width = 390, height = 844): Promise<void> {
  await page.addInitScript((lang) => {
    if (!localStorage.getItem('preferred-language'))
      localStorage.setItem('preferred-language', lang);
  }, locale);
  await page.setViewportSize({ width, height });
  await page.goto('/login');
  await expectLoginIn(page, locale);
}

async function pick(page: Page, locale: string): Promise<void> {
  await switcher(page).click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^${NATIVE[locale]}`) }).click();
}

test.describe('sign-in language choice on phones (#1314)', () => {
  test('at 390px signed out, /login shows a language choice without scrolling', async ({
    page,
  }) => {
    await startIn(page, 'en');
    await expect(switcher(page)).toBeVisible();
    await expect(switcher(page)).toBeInViewport({ ratio: 1 });
    const box = await switcher(page).boundingBox();
    expect(
      box && box.width >= 44 && box.height >= 44,
      `44px target, got ${JSON.stringify(box)}`,
    ).toBe(true);
  });

  for (const locale of Object.keys(NATIVE)) {
    test(`picking ${locale} switches the page without a reload, survives a reload and /food, and sits on the end side clear of the header`, async ({
      page,
    }) => {
      await startIn(page, locale === 'en' ? 'de' : 'en');
      await page.evaluate(() => Object.assign(window, { __noReload: true }));

      await pick(page, locale);
      await expectLoginIn(page, locale);
      expect(await page.evaluate(() => (window as { __noReload?: boolean }).__noReload)).toBe(true);
      expect(await page.evaluate(() => localStorage.getItem('preferred-language'))).toBe(locale);

      // End side: right half in LTR, left half in RTL; not covering the title or the logo.
      const layout = await switcher(page).evaluate((btn) => {
        const header = btn.closest('header')!;
        const r = btn.getBoundingClientRect();
        const h1 = header.querySelector('h1')!;
        const range = document.createRange();
        range.selectNodeContents(h1);
        const title = range.getBoundingClientRect();
        const logo = header.querySelector('img')?.getBoundingClientRect();
        const overlaps = (o?: DOMRect) =>
          !!o && r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          center: r.left + r.width / 2,
          half: window.innerWidth / 2,
          overTitle: overlaps(title),
          overLogo: overlaps(logo),
          covered: !hit || !btn.contains(hit),
        };
      });
      if (RTL_LOCALES.includes(locale)) expect(layout.center).toBeLessThan(layout.half);
      else expect(layout.center).toBeGreaterThan(layout.half);
      expect(layout).toMatchObject({ overTitle: false, overLogo: false, covered: false });

      await page.reload();
      await expectLoginIn(page, locale);

      await page.goto('/food');
      await expectLocale(page, locale);
      await expect(
        page.locator(`input[placeholder="${SEARCH_PLACEHOLDER[locale]}"]`).first(),
      ).toBeAttached();
    });
  }

  for (const width of [768, 1024]) {
    test(`at ${width}px the login page adds no language choice`, async ({ page }) => {
      await startIn(page, 'en', width, 768);
      await expect(loginHeader(page).first()).toBeAttached();
      // A regression guard: passes on main too, since main has no switcher at any width.
      await expect(switcher(page)).toBeHidden();
    });
  }
});
