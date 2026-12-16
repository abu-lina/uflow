import { randomUUID } from 'node:crypto';

import type { Locator, Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { expect, resolveSupabaseEnv, test, TEST_EMAIL, TEST_PASSWORD } from './fixtures';

// #1113: the desktop header clipped nav items, Register and the section tabs at 768 and 1280px.
// Layout overflow only exists in a real browser, so this is an e2e spec, not a unit test.
// Two layout regimes: below xl the tabs sit on row 2, from xl (1280) everything is one row.
const WIDTHS = [768, 1279, 1280, 1440];
const LOCALES = ['en', 'de', 'ar', 'ur'];
const ADMIN_EMAIL = `e2e-1113-admin-${randomUUID()}@uflow.test`;

// The mobile discovery header (md:hidden) also holds a tablist; exclude it.
function desktopHeader(page: Page): Locator {
  return page
    .locator('header:not([data-testid="discovery-header"])')
    .filter({ has: page.getByRole('tablist', { name: 'Browse sections' }) });
}

async function openPage(page: Page, width: number, locale: string, path = '/food') {
  await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  return desktopHeader(page);
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator('input[type="email"]:visible').fill(email);
  await page.locator('input[type="password"]:visible').fill(TEST_PASSWORD);
  await page.locator('button[type="submit"]:visible').click();
  await expect(page.locator('[data-testid="profile-menu-trigger"]:visible')).toBeVisible({
    timeout: 20_000,
  });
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

  test('the header does not move when the signed-out auth skeleton resolves', async ({ page }) => {
    await page.addInitScript(() => {
      const snap = () => {
        const h = Array.from(document.querySelectorAll('header')).find(
          (el) => el.dataset.testid !== 'discovery-header' && el.querySelector('[role="tablist"]'),
        );
        const t = h?.querySelector('[role="tablist"]')?.getBoundingClientRect();
        if (!h?.querySelector('.animate-pulse') || !t) return;
        (window as unknown as { __skeleton: number[] }).__skeleton = [
          h.getBoundingClientRect().height,
          t.left,
          t.width,
        ];
      };
      new MutationObserver(snap).observe(document, { subtree: true, childList: true });
    });
    for (const width of [1279, 1280, 1440]) {
      const header = await openPage(page, width, 'de');
      await expect(header.locator('.animate-pulse')).toHaveCount(0);
      const [before, after] = await header.evaluate((h) => {
        const t = h.querySelector('[role="tablist"]')?.getBoundingClientRect() ?? new DOMRect();
        return [
          (window as unknown as { __skeleton?: number[] }).__skeleton,
          [h.getBoundingClientRect().height, t.left, t.width],
        ];
      });
      expect(before, `${width}px: skeleton was never rendered`).toBeDefined();
      after.forEach((v, i) =>
        expect(
          Math.abs(v - (before?.[i] ?? Number.NaN)),
          `${width}px [height, tabs left, tabs width][${i}]`,
        ).toBeLessThanOrEqual(1),
      );
    }
  });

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

  test('signed in, the header and the open avatar menu show in full at 768 and 1280px', async ({
    page,
  }) => {
    await login(page, TEST_EMAIL);
    const header = await openPage(page, 768, 'en');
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

  test('signed in as admin, the search bar status filter shows in full at 768 and 1280px', async ({
    page,
  }) => {
    // Creates a real auth user; local Supabase only, like e2e/issue548-halal-review.spec.ts.
    const { apiUrl, serviceRoleKey } = resolveSupabaseEnv();
    const admin = createClient(apiUrl, serviceRoleKey, { auth: { persistSession: false } });
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: TEST_PASSWORD,
      email_confirm: true,
    });
    if (createError) throw createError;
    const adminUserId = created.user.id;
    try {
      const { error: roleError } = await admin
        .from('users')
        .upsert(
          { user_id: adminUserId, email: ADMIN_EMAIL, role: 'admin' },
          { onConflict: 'user_id' },
        );
      if (roleError) throw roleError;

      await login(page, ADMIN_EMAIL);
      const header = await openPage(page, 768, 'en');
      const statusFilter = header.getByRole('tablist', {
        name: 'Filter providers by review status',
      });
      await expect(statusFilter.getByRole('tab').first()).toBeVisible();
      for (const width of [768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => clippedControls(header), { message: `${width}px` }).toEqual([]);
      }
    } finally {
      await admin.from('users').delete().eq('user_id', adminUserId);
      await admin.auth.admin.deleteUser(adminUserId);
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

  // One test per locale: stacked addInitScript calls on one page run in an undefined order.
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
