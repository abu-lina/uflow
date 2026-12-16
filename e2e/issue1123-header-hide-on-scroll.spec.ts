import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// #1123: between 768 and 1279px the desktop header hides on scroll down and returns on scroll up.
// Pages scroll inside <main> (/food) or an inner div (/terms), never the window, so this needs a
// real browser and real wheel scrolling.
const PATHS = ['/food', '/terms'];
const RTL_LOCALES = ['ar', 'ur', 'ps'];

function desktopHeader(page: Page): Locator {
  return page
    .locator('header:not([data-testid="discovery-header"])')
    .filter({ has: page.getByRole('tablist', { name: 'Browse sections' }) });
}

async function openPage(page: Page, path: string, width: number, locale = 'en') {
  await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
  await page.setViewportSize({ width, height: 700 });
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute(
    'dir',
    RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr',
  );
  const header = desktopHeader(page);
  await expect(header).toBeVisible();
  await expect(header.locator('.animate-pulse')).toHaveCount(0);
  // Header.tsx publishes its height from an effect, so this proves it hydrated.
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--desktop-header-height'),
      ),
    )
    .not.toBe('');
  // React reveals streamed page content a frame or more after the header hydrates; a spacer added
  // before that is thrown away (#1141). Hidden S: divs are streamed segments not yet revealed.
  await expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);
  // CI's database can leave /food empty ("No results found"), so pad the innermost <main> to
  // make every page scroll regardless of seed data.
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    // /food's <main> comes from a client-rendered boundary (ProvidersContent, fallback null) that
    // can mount after this runs. The spacer then sits in the outer flex-column <main> and would
    // shrink to fit; that <main> scrolls instead, which the header listens to as well (#1141).
    spacer.style.flex = 'none';
    spacer.setAttribute('aria-hidden', 'true');
    Array.from(document.querySelectorAll('main')).at(-1)?.appendChild(spacer);
  });
  return header;
}

// Wheel over the page content, below the header, so the page's own scroller moves.
async function wheel(page: Page, deltaY: number, x?: number) {
  const { width, height } = page.viewportSize() ?? { width: 768, height: 700 };
  await page.mouse.move(x ?? width / 2, height - 150);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, deltaY / 4);
}

const bottom = (header: Locator) => header.evaluate((h) => h.getBoundingClientRect().bottom);
const top = (header: Locator) => header.evaluate((h) => h.getBoundingClientRect().top);

async function expectHidden(header: Locator) {
  await expect
    .poll(() => bottom(header), { message: 'header slid out of view' })
    .toBeLessThanOrEqual(1);
}

async function expectShown(header: Locator) {
  await expect.poll(() => top(header), { message: 'header fully shown' }).toBeGreaterThanOrEqual(0);
  expect(await top(header)).toBeLessThanOrEqual(1);
}

test.describe('desktop header hides on scroll between 768 and 1279px (#1123)', () => {
  for (const path of PATHS) {
    test(`when I scroll down at 768x700 on ${path}, the header slides away; scrolling up brings it back in full`, async ({
      page,
    }) => {
      const header = await openPage(page, path, 768);
      await wheel(page, 600);
      await expectHidden(header);
      await wheel(page, -200);
      await expectShown(header);
      const clipped = await header.locator('a, button, [role="tab"]').evaluateAll((els) =>
        els
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => (el.textContent || '').trim()),
      );
      expect(clipped).toEqual([]);
    });
  }

  test('when I Tab into the header while it is hidden, it appears', async ({ page }) => {
    const header = await openPage(page, '/terms', 768);
    await wheel(page, 600);
    await expectHidden(header);
    // A real Tab press, so the focused control matches :focus-visible.
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Tab');
      if (await header.evaluate((h) => h.contains(document.activeElement))) break;
    }
    expect(await header.evaluate((h) => h.contains(document.activeElement))).toBe(true);
    await expectShown(header);
  });

  test('while a search bar dropdown is open, the header stays shown when I scroll', async ({
    page,
  }) => {
    const header = await openPage(page, '/food', 768);
    const trigger = header.locator('button[aria-expanded]').first();
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await wheel(page, 600, (page.viewportSize()?.width ?? 768) - 40);
    await page.waitForTimeout(500);
    await expectShown(header);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  test('after I click a header control with the mouse, scrolling down still hides it', async ({
    page,
  }) => {
    const header = await openPage(page, '/food', 768);
    await header.getByRole('tab').nth(1).click();
    await header.getByRole('tab').first().click();
    await wheel(page, 600);
    await expectHidden(header);
  });

  test('on /terms the pinned title row moves up with the header and back down under it', async ({
    page,
  }) => {
    const header = await openPage(page, '/terms', 768);
    const titleRow = page.locator('header', { has: page.locator('h1:visible') }).last();
    const rowTop = () => titleRow.evaluate((h) => h.getBoundingClientRect().top);
    await wheel(page, 600);
    await expectHidden(header);
    await expect.poll(rowTop).toBeLessThanOrEqual(1);
    await wheel(page, -200);
    await expectShown(header);
    await expect
      .poll(async () => Math.abs((await rowTop()) - (await bottom(header))))
      .toBeLessThanOrEqual(1);
  });

  test('the /terms title row always sits on the header edge: hidden, shown, kept open by focus', async ({
    page,
  }) => {
    const header = await openPage(page, '/terms', 768);
    const titleRow = page.locator('header', { has: page.locator('h1:visible') }).last();
    // The row sits at the header's visible bottom edge, or at 0 while the header is hidden.
    const gap = async () => {
      const [row, edge] = await Promise.all([
        titleRow.evaluate((h) => h.getBoundingClientRect().top),
        bottom(header),
      ]);
      return Math.abs(row - Math.max(edge, 0));
    };
    await wheel(page, 600);
    await expectHidden(header);
    await expect.poll(gap, { message: 'hidden' }).toBeLessThanOrEqual(1);
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Tab');
      if (await header.evaluate((h) => h.contains(document.activeElement))) break;
    }
    await expectShown(header);
    await expect.poll(gap, { message: 'kept open by keyboard focus' }).toBeLessThanOrEqual(1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expectHidden(header);
    await expect.poll(gap, { message: 'hidden again after blur' }).toBeLessThanOrEqual(1);
    await wheel(page, -200);
    await expectShown(header);
    await expect.poll(gap, { message: 'shown' }).toBeLessThanOrEqual(1);
  });

  test('a hidden header leaves no shadow line at the top of the page', async ({ page }) => {
    const header = await openPage(page, '/terms', 768);
    const shadow = () => header.evaluate((h) => getComputedStyle(h).boxShadow);
    expect(await shadow()).not.toBe('none');
    await wheel(page, 600);
    await expectHidden(header);
    await expect.poll(shadow).toBe('none');
  });

  test('at 1279px the header also hides on scroll down', async ({ page }) => {
    const header = await openPage(page, '/food', 1279);
    await wheel(page, 600);
    await expectHidden(header);
  });

  for (const path of PATHS) {
    test(`at 1280px on ${path} the header stays visible while I scroll`, async ({ page }) => {
      const header = await openPage(page, path, 1280);
      await wheel(page, 600);
      await page.waitForTimeout(500);
      await expectShown(header);
    });
  }

  test('at 375px the desktop header is not shown', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await page.goto('/food');
    await expect(desktopHeader(page)).toBeHidden();
  });

  test('under reduced motion the header does not slide but still hides and shows', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const header = await openPage(page, '/terms', 768);
    // globals.css cuts every transition to 0.01ms under reduced motion.
    const durations = await header.evaluate((h) =>
      getComputedStyle(h).transitionDuration.split(',').map(parseFloat),
    );
    expect(Math.max(...durations)).toBeLessThan(0.05);
    await wheel(page, 600);
    await expectHidden(header);
    await wheel(page, -200);
    await expectShown(header);
  });

  test('in Arabic at 768px the header hides and returns with no horizontal shift', async ({
    page,
  }) => {
    const header = await openPage(page, '/terms', 768, 'ar');
    const left = () => header.evaluate((h) => h.getBoundingClientRect().left);
    const before = await left();
    await wheel(page, 600);
    await expectHidden(header);
    expect(await left()).toBe(before);
    await wheel(page, -200);
    await expectShown(header);
    expect(await left()).toBe(before);
  });
});
