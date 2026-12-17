import type { Locator, Page } from '@playwright/test';

import { expect, test, TEST_EMAIL, TEST_PASSWORD } from './fixtures';

// #1113: the desktop header clipped nav items, Register and the section tabs at 768 and 1280px.
// Layout overflow only exists in a real browser, so this is an e2e spec, not a unit test.
// Two layout regimes: below xl the tabs sit on row 2, from xl (1280) everything is one row.
// Nothing here writes to Supabase: the admin case fakes the role read in the browser.
const WIDTHS = [768, 1279, 1280, 1440];
const LOCALES = ['en', 'de', 'ar', 'ur'];
const RTL_LOCALES = ['ar', 'ur', 'ps'];
// search.placeholder per locale. ar, ur and ps load lazily and fall back to German until they
// arrive, so waiting on lang alone can measure German text.
const PLACEHOLDER: Record<string, string> = {
  en: 'Search in your Ummah',
  de: 'In deiner Ummah suchen',
  ar: 'ابحث في أمتك',
  ur: 'اپنی امت میں تلاش کریں',
  ps: 'په خپل امت کې لټون وکړئ',
};

// The mobile discovery header (md:hidden) also holds a tablist; exclude it.
function desktopHeader(page: Page): Locator {
  return page
    .locator('header:not([data-testid="discovery-header"])')
    .filter({ has: page.getByRole('tablist', { name: 'Browse sections' }) });
}

// Init scripts stack and run in an undefined order, so each page gets exactly one locale.
const pageLocales = new WeakMap<Page, string>();
async function setLocale(page: Page, locale: string): Promise<void> {
  const current = pageLocales.get(page);
  if (current === locale) return;
  if (current) throw new Error(`page already uses ${current}; use one locale per test`);
  pageLocales.set(page, locale);
  await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
}

async function waitForLocale(page: Page, locale: string): Promise<void> {
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', locale);
  await expect(html).toHaveAttribute('dir', RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr');
  await expect(page.locator(`input[placeholder="${PLACEHOLDER[locale]}"]`).first()).toBeAttached();
}

async function openPage(page: Page, width: number, locale: string, path = '/food') {
  await setLocale(page, locale);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await waitForLocale(page, locale);
  return desktopHeader(page);
}

async function login(page: Page): Promise<void> {
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator('input[type="email"]:visible').fill(TEST_EMAIL);
  await page.locator('input[type="password"]:visible').fill(TEST_PASSWORD);
  // The server reads the session cookie that /api/auth/set writes after sign-in (#1103);
  // without it the next server render is signed out. Same wait as e2e/auth.spec.ts.
  const authSet = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/set') && r.request().method() === 'POST',
    { timeout: 20_000 },
  );
  authSet.catch(() => {});
  await page.locator('button[type="submit"]:visible').click();
  await expect(page.locator('[data-testid="profile-menu-trigger"]:visible')).toBeVisible({
    timeout: 20_000,
  });
  expect((await authSet).ok()).toBe(true);
}

// Holds back the JS chunks so the server-rendered header stays on screen, measures it once fonts
// have loaded, then lets the app hydrate and measures again.
// Next's vendored React (19.x canary, not package.json's 18.3.1) reveals streamed Suspense
// content on the next animation frame, so the server render can show a fallback for a frame or
// longer. Holding frames until the release measures that state every time instead of only on
// slow runners (#1141).
const framesHeld = new WeakSet<Page>();
async function measureAcrossHydration(page: Page, width: number) {
  let releaseChunks = () => {};
  const gate = new Promise<void>((resolve) => (releaseChunks = resolve));
  await page.route('**/_next/static/chunks/**', async (route) => {
    await gate;
    await route.continue();
  });
  // Init scripts run on every later navigation too, so one hold per page.
  if (framesHeld.has(page)) throw new Error('measureAcrossHydration runs once per page');
  framesHeld.add(page);
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    const held = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    window.requestAnimationFrame = (cb) => (held.set(nextId, cb), nextId++);
    window.cancelAnimationFrame = (id) => void held.delete(id);
    Object.assign(window, {
      __releaseFrames: () => {
        window.requestAnimationFrame = raf;
        window.cancelAnimationFrame = caf;
        held.forEach((cb) => raf(cb));
        held.clear();
      },
    });
  });
  const release = async () => {
    await page.evaluate(() => (window as unknown as { __releaseFrames(): void }).__releaseFrames());
    releaseChunks();
  };
  // de is the server-rendered language, so the text is the same before and after hydration.
  await setLocale(page, 'de');
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/food', { waitUntil: 'domcontentloaded' });
  const header = desktopHeader(page);
  const snapshot = () =>
    header.evaluate(async (h) => {
      await document.fonts.ready;
      const tabs = h.querySelector('[role="tablist"]')?.getBoundingClientRect() ?? new DOMRect();
      const about = h.querySelector<HTMLElement>('a[href="/about"]');
      return {
        height: h.getBoundingClientRect().height,
        tabsLeft: tabs.left,
        tabsWidth: tabs.width,
        aboutShown: !!about && about.offsetParent !== null,
        skeleton: !!h.querySelector('.animate-pulse'),
      };
    });
  const before = await snapshot();
  await release();
  // Header.tsx publishes its measured height from an effect, so this proves it hydrated.
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--desktop-header-height'),
      ),
    )
    .not.toBe('');
  await waitForLocale(page, 'de');
  await expect(header.locator('.animate-pulse')).toHaveCount(0);
  return { before, after: await snapshot() };
}

// Every control and header row in `root` must sit inside the viewport, not overflow its own box
// and not be covered by a neighbour (the tab bar used to sit on top of the About link).
async function clippedControls(root: Locator): Promise<string[]> {
  await expect(root.locator('.animate-pulse')).toHaveCount(0);
  // Label widths change when web fonts swap in; measure after they settle.
  await root.page().evaluate(() => document.fonts.ready);
  return root.locator('a, button, [role="tab"], nav > div > *').evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const outside = r.left < -1 || r.right > window.innerWidth + 1;
        const overflow = el.scrollWidth > el.clientWidth + 1;
        const label = el.querySelector('span')?.getBoundingClientRect();
        const labelOverflow = !!label && (label.left < r.left - 1 || label.right > r.right + 1);
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const covered = !hit || !el.contains(hit);
        return outside || overflow || labelOverflow || covered;
      })
      .map((el) =>
        (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30),
      ),
  );
}

// Page text must not be covered by any fixed header (desktop header or a page title row), and the
// first text must sit at least 16px below the desktop header.
async function pageTextProblems(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  return desktopHeader(page).evaluate((desk) => {
    const headerBottom = desk.getBoundingClientRect().bottom;
    const texts = Array.from(
      document.querySelectorAll('main h1, main h2, main h3, main p, main label, h1'),
    )
      .filter((el) => (el as HTMLElement).offsetParent !== null && !desk.contains(el))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.top < window.innerHeight;
      });
    const problems = texts
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          r.left + Math.min(10, r.width / 2),
          r.top + r.height / 2,
        );
        const cover = hit?.closest('header');
        return !!cover && !cover.contains(el);
      })
      .map((el) => `covered: ${(el.textContent || el.tagName).trim().slice(0, 30)}`);
    const first = texts.map((el) => el.getBoundingClientRect().top).sort((a, b) => a - b)[0];
    if (first !== undefined && first < headerBottom + 16) {
      problems.push(`gap below header ${Math.round(first - headerBottom)}px`);
    }
    return problems;
  });
}

test.describe('header and section tabs do not clip (#1113)', () => {
  for (const locale of LOCALES) {
    test(`every header nav item, the Register button and all section tabs show full text at 768-1440px (${locale})`, async ({
      page,
    }) => {
      const header = await openPage(page, WIDTHS[0], locale);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => clippedControls(header), { message: `${width}px` }).toEqual([]);
      }
    });
  }

  test('at 375px the layout is unchanged: desktop header hidden, mobile tabs unclipped', async ({
    page,
  }) => {
    const header = await openPage(page, 375, 'en');
    await expect(header).toBeHidden();
    expect(
      await clippedControls(page.getByTestId('discovery-header').getByRole('tablist')),
    ).toEqual([]);
  });

  test('the CSS default for --desktop-header-height matches the rendered header, so first paint is right', async ({
    page,
  }) => {
    const header = await openPage(page, WIDTHS[0], 'de');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expect(header.locator('.animate-pulse')).toHaveCount(0);
      const { measured, fallback } = await header.evaluate((el) => {
        const root = document.documentElement;
        const inline = root.style.getPropertyValue('--desktop-header-height');
        root.style.removeProperty('--desktop-header-height');
        const css = getComputedStyle(root).getPropertyValue('--desktop-header-height');
        root.style.setProperty('--desktop-header-height', inline);
        return { measured: el.getBoundingClientRect().height, fallback: parseFloat(css) };
      });
      expect(
        Math.abs(measured - fallback),
        `${width}px: measured ${measured}, CSS default ${fallback}`,
      ).toBeLessThanOrEqual(2);
    }
  });

  for (const width of [1279, 1280]) {
    test(`signed out, the header does not move when the auth skeleton resolves at ${width}px`, async ({
      page,
    }) => {
      const { before, after } = await measureAcrossHydration(page, width);
      expect(before.skeleton, 'the server render shows the auth skeleton').toBe(true);
      expect(after).toEqual({ ...before, skeleton: false });
    });

    test(`signed in, the header does not move when auth resolves at ${width}px`, async ({
      page,
    }) => {
      await login(page);
      const { before, after } = await measureAcrossHydration(page, width);
      expect(after).toEqual(before);
      expect(before.aboutShown, 'About is hidden for signed-in users').toBe(false);
    });
  }

  test('at 1024px keyboard focus goes logo, About, the three tabs, then Create, Login, Register', async ({
    page,
  }) => {
    const header = await openPage(page, 1024, 'en');
    await expect(header.locator('.animate-pulse')).toHaveCount(0);
    await header.getByRole('link', { name: 'Zur Startseite' }).focus();
    const order: string[] = [];
    for (let i = 0; i < 8; i++) {
      order.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          return (el?.getAttribute('aria-label') || el?.textContent || '').trim();
        }),
      );
      await page.keyboard.press('Tab');
    }
    expect(order).toEqual([
      'Zur Startseite',
      'About',
      'Food',
      'Ummah',
      'Stores',
      'Create',
      'Login',
      'Register',
    ]);
  });

  test('in ar the header mirrors: logo on the right, auth on the left, tabs on row 2 below xl', async ({
    page,
  }) => {
    const header = await openPage(page, 1279, 'ar');
    await expect(header.locator('.animate-pulse')).toHaveCount(0);
    const box = async (l: Locator) => {
      const b = await l.boundingBox();
      if (!b) throw new Error('element has no box');
      return b;
    };
    const logo = header.getByRole('link', { name: 'Zur Startseite' });
    const register = header.locator('nav > div').first().getByRole('button').last();
    const tabs = header.getByRole('tablist', { name: 'Browse sections' });
    expect((await box(logo)).x).toBeGreaterThan((await box(register)).x);
    expect((await box(tabs)).y).toBeGreaterThan((await box(logo)).y + (await box(logo)).height);

    await page.setViewportSize({ width: 1280, height: 900 });
    expect((await box(logo)).x).toBeGreaterThan((await box(tabs)).x + (await box(tabs)).width);
    expect((await box(register)).x + (await box(register)).width).toBeLessThan((await box(tabs)).x);
  });

  for (const locale of ['en', 'ar']) {
    test(`signed in, the header and the open avatar menu show in full at 768 and 1280px (${locale})`, async ({
      page,
    }) => {
      await login(page);
      const header = await openPage(page, 768, locale);
      for (const width of [768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => clippedControls(header), { message: `${width}px` }).toEqual([]);
        await header.getByTestId('profile-menu-trigger').click();
        // The open menu overlays the tabs by design; check only its own items.
        const menu = header.getByTestId('logout-button').locator('..');
        await expect
          .poll(() => clippedControls(menu), { message: `${width}px menu open` })
          .toEqual([]);
        await header.getByTestId('profile-menu-trigger').click();
      }
    });
  }

  test('signed in as admin, the search bar status filter shows in full at 768 and 1280px', async ({
    page,
  }) => {
    // Fakes only the browser's role read (AuthProvider); nothing is written and the server still
    // treats the smoke user as a normal user.
    await page.route('**/rest/v1/users?*', async (route) => {
      if (!route.request().url().includes('select=role')) return route.continue();
      const single = (route.request().headers()['accept'] ?? '').includes('vnd.pgrst.object');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(single ? { role: 'admin' } : [{ role: 'admin' }]),
      });
    });
    await login(page);
    const header = await openPage(page, 768, 'en');
    const statusFilter = header.getByRole('tablist', {
      name: 'Filter providers by review status',
    });
    await expect(statusFilter.getByRole('tab').first()).toBeVisible();
    for (const width of [768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => clippedControls(header), { message: `${width}px` }).toEqual([]);
    }
  });
});

test.describe('pages clear the desktop header (#1113)', () => {
  for (const path of ['/terms', '/privacy-policy', '/impressum', '/saved']) {
    test(`${path} shows its content below the header at 768-1440px`, async ({ page }) => {
      for (const width of WIDTHS) {
        await openPage(page, width, 'en', path);
        expect(await pageTextProblems(page), `${width}px`).toEqual([]);
      }
    });
  }

  // One test per locale: a page keeps one locale (see setLocale).
  for (const locale of ['de', 'ar', 'ur', 'ps']) {
    test(`legal page titles stay on one line and clear the first paragraph (${locale})`, async ({
      page,
    }) => {
      for (const path of ['/terms', '/privacy-policy', '/impressum']) {
        await openPage(page, 768, locale, path);
        expect(await pageTextProblems(page), `${locale} ${path}`).toEqual([]);
        const lines = await page
          .locator('header h1:visible')
          .first()
          .evaluate(
            (h) => h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight),
          );
        expect(lines, `${locale} ${path} title lines`).toBeLessThan(1.5);
      }
    });
  }

  test('signed in, the /saved title sits below the header and clears the logo at 768-1440px (de)', async ({
    page,
  }) => {
    await login(page);
    await openPage(page, 768, 'de', '/saved');
    const title = page.locator('h1', { hasText: 'Gespeichert' });
    const logo = desktopHeader(page).getByRole('link', { name: 'Zur Startseite' });
    for (const width of [768, 900, 1024, 1279, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(
          async () => {
            const [t, l, headerBottom] = await Promise.all([
              title.boundingBox(),
              logo.boundingBox(),
              desktopHeader(page).evaluate((h) => h.getBoundingClientRect().bottom),
            ]);
            if (!t || !l) return 'missing title or logo';
            if (t.y < headerBottom)
              return `title top ${Math.round(t.y)} above header bottom ${Math.round(headerBottom)}`;
            return pageTextProblems(page);
          },
          { message: `${width}px` },
        )
        .toEqual([]);
    }
  });

  test('/saved signed out keeps 16px clear of the header and the footer at 1024x600', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    await openPage(page, 1024, 'en', '/saved');
    await page.setViewportSize({ width: 1024, height: 600 });
    expect(await pageTextProblems(page)).toEqual([]);
    const gap = await page.evaluate(() => {
      const footer = Array.from(document.querySelectorAll('footer')).find(
        (f) => (f as HTMLElement).offsetParent !== null,
      );
      const links = Array.from(document.querySelectorAll('main a, main button')).filter(
        (el) => (el as HTMLElement).offsetParent !== null,
      );
      // Short viewports scroll; judge the gap at the end of the scroll, where the user reads it.
      for (let el = links.at(-1)?.parentElement; el; el = el.parentElement) {
        el.scrollTop = el.scrollHeight;
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      const last = links.map((el) => el.getBoundingClientRect().bottom).sort((a, b) => b - a)[0];
      return footer && last !== undefined ? footer.getBoundingClientRect().top - last : -1;
    });
    expect(gap).toBeGreaterThanOrEqual(16);
  });
});
