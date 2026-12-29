import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// #1314: signed-out phone visitors choose the language on /login. Placement and RTL layout only
// exist in a real browser, so this is an e2e spec. Nothing here writes to Supabase.
const RTL_LOCALES = ['ar', 'ur', 'ps'];
const NATIVE_NAME: Record<string, string> = {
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

// Visible only: React's hidden streamed copy (div#S:0, #1343) also holds a login header.
function switcher(page: Page): Locator {
  return loginHeader(page).locator('button[aria-haspopup]:visible');
}

// Settled: exactly one visible switcher, and it names `locale`.
async function expectSettledSwitcher(page: Page, locale: string): Promise<void> {
  await expect(switcher(page)).toHaveCount(1);
  await expect(switcher(page)).toHaveAttribute('aria-label', new RegExp(NATIVE_NAME[locale]));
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
  // Phones only: from md the login header has no switcher to settle.
  if (width < 768) await expectSettledSwitcher(page, locale);
}

async function pick(page: Page, locale: string): Promise<void> {
  await switcher(page).click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^${NATIVE_NAME[locale]}`) }).click();
}

// Starts in another language, marks the window, then picks `locale` from the switcher.
async function startAndPick(page: Page, locale: string): Promise<void> {
  await startIn(page, locale === 'en' ? 'de' : 'en');
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  await pick(page, locale);
  await expectLoginIn(page, locale);
  await expectSettledSwitcher(page, locale);
}

test.describe('sign-in language choice on phones (#1314)', () => {
  // #1343: the server streams the login content into a hidden <div id="S:0"> in the default
  // language (de). React's $RC reveal script removes it on a throttle: up to 300 ms after $RT
  // (its first-frame time). On a loaded CI runner the client re-renders in the saved language
  // before that, so two login headers sit in the DOM for a moment. Pinning $RT 3 s ahead (React's
  // own writes ignored) holds that hidden copy on every run, so CI's worst case is the normal case.
  // shortcut: $RT is a React streaming internal; if React renames it this hold silently stops,
  // re-check the red (old switcher locator must fail) after a React or Next upgrade.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const heldUntil = performance.now() + 3000;
      Object.defineProperty(window, '$RT', { get: () => heldUntil, set: () => {} });
    });
  });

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

  test('the choice works by keyboard: Tab reaches it, Enter opens, Escape closes', async ({
    page,
  }) => {
    await startIn(page, 'en');
    // Tab from the top of the page until the switcher has focus; it is in the first header row.
    for (
      let i = 0;
      i < 10 && !(await switcher(page).evaluate((b) => b === document.activeElement));
      i++
    ) {
      await page.keyboard.press('Tab');
    }
    await expect(switcher(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(switcher(page)).toBeFocused();
  });

  for (const locale of Object.keys(NATIVE_NAME)) {
    test(`picking ${locale} switches the page immediately, without a reload`, async ({ page }) => {
      await startAndPick(page, locale);
      expect(await page.evaluate(() => (window as { __noReload?: boolean }).__noReload)).toBe(true);
    });

    test(`after picking ${locale}, a reload and /food still show ${locale}`, async ({ page }) => {
      await startAndPick(page, locale);
      expect(await page.evaluate(() => localStorage.getItem('preferred-language'))).toBe(locale);
      await page.reload();
      await expectLoginIn(page, locale);
      await page.goto('/food');
      await expectLocale(page, locale);
      await expect(
        page.locator(`input[placeholder="${SEARCH_PLACEHOLDER[locale]}"]`).first(),
      ).toBeAttached();
    });

    test(`in ${locale} the choice sits on the end side without overlapping the page header`, async ({
      page,
    }) => {
      await startAndPick(page, locale);
      // 320px too: the narrowest phone, where a long ur or ps title has the least room.
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        // End side: right half in LTR, left half in RTL; not covering the title or the logo.
        const layout = await switcher(page).evaluate((btn, rtl) => {
          const header = btn.closest('header')!;
          const r = btn.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(header.querySelector('h1')!);
          const title = range.getBoundingClientRect();
          const logo = header.querySelector('img')?.getBoundingClientRect();
          const overlaps = (o?: DOMRect) =>
            !!o && r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top;
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return {
            endSide: rtl ? r.right < window.innerWidth / 2 : r.left > window.innerWidth / 2,
            overTitle: overlaps(title),
            overLogo: overlaps(logo),
            covered: !hit || !btn.contains(hit),
            inView: r.left >= 0 && r.right <= window.innerWidth,
          };
        }, RTL_LOCALES.includes(locale));
        expect(layout, `${width}px`).toEqual({
          endSide: true,
          overTitle: false,
          overLogo: false,
          covered: false,
          inView: true,
        });
      }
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
