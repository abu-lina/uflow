import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// #1113: the desktop header clipped nav items, Register and the section tabs at 768 and 1280px.
// Layout overflow only exists in a real browser, so this is an e2e spec, not a unit test.

async function openPage(
  page: Page,
  width: number,
  locale: string,
  path = '/food',
): Promise<Locator> {
  await page.addInitScript((lang) => localStorage.setItem('preferred-language', lang), locale);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  // The mobile discovery header (md:hidden) also holds a tablist; exclude it.
  return page
    .locator('header:not([data-testid="discovery-header"])')
    .filter({ has: page.getByRole('tablist') });
}

// Every link, button and tab in the header must sit inside the viewport, not overflow its own box
// and not be covered by a neighbour (the tab bar used to sit on top of the About link).
async function clippedControls(header: Locator): Promise<string[]> {
  await expect(header.locator('.animate-pulse')).toHaveCount(0);
  // Label widths change when web fonts swap in; measure after they settle.
  await header.page().evaluate(() => document.fonts.ready);
  return header.locator('a, button, [role="tab"]').evaluateAll((els) =>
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
      .map((el) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim()),
  );
}

test.describe('header and section tabs do not clip (#1113)', () => {
  for (const locale of ['en', 'de', 'ar', 'ur', 'tr', 'ps']) {
    test(`at 1280px every header nav item and the Register button show full text (${locale})`, async ({
      page,
    }) => {
      const header = await openPage(page, 1280, locale);
      expect(await clippedControls(header)).toEqual([]);
    });

    test(`at 768px all section tabs show full text (${locale})`, async ({ page }) => {
      const header = await openPage(page, 768, locale);
      expect(await clippedControls(header)).toEqual([]);
    });

    for (const width of [1024, 1440]) {
      test(`at ${width}px no header control is clipped (${locale})`, async ({ page }) => {
        const header = await openPage(page, width, locale);
        expect(await clippedControls(header)).toEqual([]);
      });
    }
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
});

// The taller header below xl must not hide page content on pages that used a hardcoded offset.
test.describe('pages clear the desktop header (#1113)', () => {
  for (const path of ['/terms', '/privacy-policy', '/impressum', '/saved']) {
    for (const width of [768, 1024, 1279, 1280, 1440]) {
      test(`at ${width}px ${path} shows its content below the header`, async ({ page }) => {
        const header = await openPage(page, width, 'en', path);
        expect(await clippedControls(header)).toEqual([]);
        const hidden = await header.evaluate((desk) =>
          Array.from(document.querySelectorAll('main h1, main h2, main h3, main p, main label, h1'))
            .filter((el) => (el as HTMLElement).offsetParent !== null && !desk.contains(el))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              if (r.bottom < 0 || r.top > window.innerHeight) return false;
              const hit = document.elementFromPoint(
                r.left + Math.min(10, r.width / 2),
                r.top + r.height / 2,
              );
              return !!hit && desk.contains(hit);
            })
            .map((el) => (el.textContent || el.tagName).trim().slice(0, 30)),
        );
        expect(hidden).toEqual([]);
      });
    }
  }
});
