import { randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

import { expect, test, resolveSupabaseEnv, type SupabaseEnv } from './fixtures';

/**
 * #1122: the fixed PageHeader (title row) sat at top-0 on desktop and covered the global desktop
 * header; HeaderSpacer reserved only a phone-sized gap. From 768px the title row must sit directly
 * below the desktop header and the page content below the title row. Phones (375) stay unchanged.
 * Layout only exists in a real browser, so this is an e2e spec. Signed-in pages use a real admin
 * signed in through the login form (which writes the cookie via /api/auth/set), no mocks.
 * Creates real auth users, so it only runs against the local stack (`resolveSupabaseEnv()` refuses others).
 */

const WIDTHS = [768, 1024, 1280, 1440];
const LOCALES = ['de', 'ar'] as const;
const RUN = randomUUID().slice(0, 8);
const ADMIN_EMAIL = `e2e-admin-1122-${RUN}@uflow.test`;
const PASSWORD = `e2e-${randomUUID()}`;

let env: SupabaseEnv;
let admin: SupabaseClient;
let userId: string | undefined;
let serviceId: string | undefined;

const SIGNED_OUT = ['/signup', '/login', '/forgot-password'];
const signedIn = () => [
  '/profile/edit',
  '/profile/delete',
  `/profile/providers/${serviceId}/edit/images`,
  `/dashboard/community-services/${serviceId}/edit`,
  `/dashboard/community-services/${serviceId}/edit/images`,
];

// Signs in through the login form: the browser client needs its own session for the client-side
// auth checks on /profile/*, and the form writes the server cookie via /api/auth/set (#1103).
async function signIn(page: Page): Promise<void> {
  await page.goto('/login', { waitUntil: 'load' });
  await page.locator('input[type="email"]:visible').fill(ADMIN_EMAIL);
  await page.locator('input[type="password"]:visible').fill(PASSWORD);
  const authSet = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/set') && r.request().method() === 'POST',
    { timeout: 30_000 },
  );
  authSet.catch(() => {});
  await page.locator('button[type="submit"]:visible').click();
  expect((await authSet).ok(), 'cookie write via /api/auth/set').toBe(true);
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

// One locale per page: init scripts stack and run in an undefined order. Each test loads a page
// once and then only resizes: a production build prefetches every header and footer link, and a
// reload per width spends the per-test rate-limit bucket (100 page requests/min) and gets a 429.
async function open(page: Page, path: string, width: number, locale: string): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', locale);
  await expect(html).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  const title = page.locator('header:not([data-desktop-header]) h1').first();
  await expect(title).toBeVisible({ timeout: 60_000 });
  // ar loads lazily and shows German until it arrives, so wait for Arabic on the page. The ar
  // forgotPassword strings are still English; there, wait for the English title instead.
  if (locale === 'ar' && path === '/forgot-password') {
    await expect(title).toHaveText('Forgot password');
  } else if (locale === 'ar') {
    await expect.poll(() => page.evaluate(() => /[؀-ۿ]/.test(document.body.innerText))).toBe(true);
  }
  // The community-service edit page shows a spinner until the record loads.
  await expect(page.locator('.animate-spin')).toHaveCount(0, { timeout: 60_000 });
  if (width >= 768) {
    await expect(page.locator('header[data-desktop-header] .animate-pulse')).toHaveCount(0);
    // Header.tsx publishes its measured height from an effect, so this proves it hydrated.
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.documentElement.style.getPropertyValue('--desktop-header-height'),
        ),
      )
      .not.toBe('');
  }
  await page.evaluate(() => document.fonts.ready);
}

interface Boxes {
  globalBottom: number;
  titleTop: number;
  titleBottom: number;
  titleHeight: number;
  contentTop: number;
  content: string;
  contentStart: number;
}

// The title row is the fixed <header> holding the page's h1; content is the first visible text or
// control outside every header.
function measure(page: Page): Promise<Boxes> {
  return page.evaluate(() => {
    const shown = (el: Element) => el.getClientRects().length > 0 && el.checkVisibility();
    const desk = document.querySelector('header[data-desktop-header]');
    const deskRect = desk && shown(desk) ? desk.getBoundingClientRect() : null;
    const title = Array.from(document.querySelectorAll('header:not([data-desktop-header])')).find(
      (h) => shown(h) && h.querySelector('h1'),
    );
    if (!title) throw new Error('no page title row');
    const t = title.getBoundingClientRect();
    const content = Array.from(
      document.querySelectorAll('h1, h2, h3, p, label, input, textarea, button, [role="alert"]'),
    )
      .filter((el) => shown(el) && !el.closest('header, footer, [aria-hidden="true"]'))
      .map((el) => ({ el, top: el.getBoundingClientRect().top }))
      .filter(({ top }) => top < window.innerHeight)
      .sort((a, b) => a.top - b.top)[0];
    if (!content) throw new Error('no page content');
    // Where the content area starts, independent of text and fonts: the HeaderSpacer after the
    // title row, or the top padding of the <main> that follows it on pages without a spacer.
    const next = title.nextElementSibling;
    let contentStart: number;
    if (next?.matches('div[role="presentation"][aria-hidden="true"]')) {
      contentStart = next.getBoundingClientRect().bottom;
    } else if (next?.tagName === 'MAIN') {
      contentStart =
        next.getBoundingClientRect().top + parseFloat(getComputedStyle(next).paddingTop);
    } else {
      throw new Error(`no spacer or main after the title row: ${next?.outerHTML.slice(0, 80)}`);
    }
    return {
      // A slid-away header has a negative bottom; the title row then pins to 0.
      globalBottom: deskRect ? Math.max(0, deskRect.bottom) : 0,
      titleTop: t.top,
      titleBottom: t.bottom,
      titleHeight: t.height,
      contentTop: content.top,
      content: (content.el.textContent || content.el.tagName).trim().slice(0, 30),
      contentStart,
    };
  });
}

// Returns the problems, so expect.poll can wait for transitions to finish.
async function layoutProblems(page: Page): Promise<string[]> {
  const b = await measure(page);
  const problems: string[] = [];
  if (Math.abs(b.titleTop - b.globalBottom) > 0.5) {
    problems.push(`title row top ${b.titleTop} != desktop header bottom ${b.globalBottom}`);
  }
  if (b.titleBottom > b.contentTop + 0.5) {
    problems.push(`title row bottom ${b.titleBottom} covers "${b.content}" at ${b.contentTop}`);
  }
  return problems;
}

test.describe('page title row clears the desktop header (#1122)', () => {
  test.beforeAll(async () => {
    env = resolveSupabaseEnv();
    admin = createClient(env.apiUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await admin.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    const { error: roleError } = await admin
      .from('users')
      .upsert({ user_id: userId, email: ADMIN_EMAIL, role: 'admin' }, { onConflict: 'user_id' });
    if (roleError) throw roleError;
    const { data: cs, error: csError } = await admin
      .from('providers')
      .insert({
        provider_name: `E2E Community Service 1122 ${RUN}`,
        provider_description: 'Help with shopping',
        listing_type: 'ummah',
        address_city: 'Berlin',
        review_status: 'pending',
      })
      .select('provider_id')
      .single();
    if (csError) throw csError;
    serviceId = cs.provider_id;
  });

  test.afterAll(async () => {
    if (!admin) return;
    if (serviceId) await admin.from('providers').delete().eq('provider_id', serviceId);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  for (const locale of LOCALES) {
    for (const signed of ['signed out', 'signed in'] as const) {
      test(`${signed}, the desktop header is fully visible and the title row sits below it at 768-1440px (${locale})`, async ({
        page,
      }) => {
        test.setTimeout(240_000); // cold dev-server routes compile on first load
        await page.addInitScript(
          (lang) => localStorage.setItem('preferred-language', lang),
          locale,
        );
        if (signed === 'signed in') await signIn(page);
        const paths = signed === 'signed in' ? signedIn() : SIGNED_OUT;
        for (const path of paths) {
          await open(page, path, WIDTHS[0], locale);
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 900 });
            await expect
              .poll(() => layoutProblems(page), { message: `${path} ${width}px` })
              .toEqual([]);
          }
        }
      });
    }
  }

  // Not in the ACs: other pages that render the same PageHeader without the create-flow desktop
  // layout, so the shared fix moves their title row too.
  for (const signed of ['signed out', 'signed in'] as const) {
    test(`${signed}, other pages with the shared title row clear the desktop header at 768-1440px (de)`, async ({
      page,
    }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => localStorage.setItem('preferred-language', 'de'));
      if (signed === 'signed in') await signIn(page);
      const paths =
        signed === 'signed in'
          ? [
              // /profile hides its title row from md, so it is not listed.
              '/dashboard/halal-review',
              '/dashboard/enrichment',
              '/create-quick',
              '/create-quick/submitted',
            ]
          : ['/reset-password'];
      for (const path of paths) {
        await open(page, path, WIDTHS[0], 'de');
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await expect
            .poll(() => layoutProblems(page), { message: `${path} ${width}px` })
            .toEqual([]);
        }
      }
    });
  }

  test('the community-service "not found" message and its button show below the title row at 768-1440px', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'de'));
    await signIn(page);
    await open(page, `/dashboard/community-services/${randomUUID()}/edit`, WIDTHS[0], 'de');
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => layoutProblems(page), { message: `${width}px` }).toEqual([]);
    }
  });

  test('the back button is not covered, comes after the desktop header and before the form in tab order, and shows a focus ring', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'de'));
    await signIn(page);
    // Tab order is the same at every width (DOM order), so walk it once at 1024 from a fresh load.
    await open(page, '/profile/edit', 1024, 'de');
    const back = page.locator('header:not([data-desktop-header]) button[aria-label]').first();
    const order: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const where = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return 'none';
        if (el.closest('header[data-desktop-header]')) return 'desktop-header';
        if (el.closest('header')) return 'back';
        if (el.closest('form')) return 'form';
        return 'other';
      });
      order.push(where);
      if (where === 'back') {
        const ring = await back.evaluate((b) => {
          const s = getComputedStyle(b);
          return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
        });
        expect(ring, 'focus ring on back').toBe(true);
      }
      if (where === 'form') break;
    }
    const firstBack = order.indexOf('back');
    expect(order.indexOf('desktop-header'), `${order}`).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('desktop-header'), `${order}`).toBeLessThan(firstBack);
    expect(firstBack, `${order}`).toBeLessThan(order.indexOf('form'));

    for (const width of [768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(
          () =>
            back.evaluate((b) => {
              const r = b.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return !!hit && b.contains(hit);
            }),
          { message: `${width}px back button not covered` },
        )
        .toBe(true);
    }
  });

  test('at 1024px the title row follows the desktop header when it hides on scroll and comes back', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('preferred-language', 'de'));
    await signIn(page);
    await open(page, '/profile/edit', 1024, 'de');
    await page.evaluate(() => {
      const spacer = document.createElement('div');
      spacer.style.height = '3000px';
      spacer.style.flex = 'none';
      spacer.setAttribute('aria-hidden', 'true');
      const form = document.querySelector('form');
      if (!form) throw new Error('no form');
      form.appendChild(spacer);
    });
    const desk = page.locator('header[data-desktop-header]');
    const wheel = async (deltaY: number) => {
      // Over the form, clear of the fixed desktop footer at the bottom.
      await page.mouse.move(512, 500);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, deltaY / 4);
    };
    await wheel(800);
    await expect
      .poll(() => desk.evaluate((h) => h.getBoundingClientRect().bottom), {
        message: 'desktop header slid away',
      })
      .toBeLessThanOrEqual(1);
    // Scrolled content passes under the title row by design, so only the row's position counts.
    const titleUnderHeader = async () => {
      const b = await measure(page);
      return Math.abs(b.titleTop - b.globalBottom) <= 0.5
        ? []
        : [`title row top ${b.titleTop} != desktop header bottom ${b.globalBottom}`];
    };
    await expect.poll(titleUnderHeader).toEqual([]);
    await wheel(-200);
    await expect
      .poll(() => desk.evaluate((h) => h.getBoundingClientRect().top), {
        message: 'desktop header back',
      })
      .toBeGreaterThanOrEqual(0);
    await expect.poll(titleUnderHeader).toEqual([]);

    // The image edit pages scroll inside their own <main>. When the desktop header slides away, no
    // blank band may open between the title row and the scrolling content: the band between the
    // row's bottom and the top edge of that <main> (where visible content starts) stays at its
    // resting size, +1px. With HeaderSpacer outside the scroller it grew to ~328px at 1024.
    for (const path of [
      `/profile/providers/${serviceId}/edit/images`,
      `/dashboard/community-services/${serviceId}/edit/images`,
    ]) {
      await open(page, path, 1024, 'de');
      const gap = () =>
        page.evaluate(() => {
          const title = Array.from(
            document.querySelectorAll('header:not([data-desktop-header])'),
          ).find((h) => h.querySelector('h1'));
          // The page's own scroller: the <main> next to the title row, not the app layout's <main>.
          const main = title?.parentElement?.querySelector(':scope > main');
          if (!title || !main) throw new Error('no title row or page main');
          // Blank band between the row and the scroller's visible top; 0 when content meets the row.
          return Math.max(
            0,
            main.getBoundingClientRect().top - title.getBoundingClientRect().bottom,
          );
        });
      const resting = await gap();
      await page.evaluate(() => {
        const title = Array.from(
          document.querySelectorAll('header:not([data-desktop-header])'),
        ).find((h) => h.querySelector('h1'));
        const main = title?.parentElement?.querySelector(':scope > main');
        if (!main) throw new Error('no page main');
        const spacer = document.createElement('div');
        spacer.style.height = '3000px';
        spacer.style.flex = 'none'; // a flex child would shrink to fit and nothing would scroll
        spacer.setAttribute('aria-hidden', 'true');
        main.appendChild(spacer);
      });
      // Wheel over the page's own <main>, below the title row and clear of the footer.
      const mainBox = await page.evaluate(() => {
        const title = Array.from(
          document.querySelectorAll('header:not([data-desktop-header])'),
        ).find((h) => h.querySelector('h1'));
        const r = title?.parentElement?.querySelector(':scope > main')?.getBoundingClientRect();
        if (!title || !r) throw new Error('no page main');
        // Below the title row: the fixed headers sit over the top of a full-height <main>.
        const below = Math.max(r.top, title.getBoundingClientRect().bottom) + 40;
        return { x: r.left + r.width / 2, y: Math.min(below, r.bottom - 10) };
      });
      await page.mouse.move(mainBox.x, mainBox.y);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 200);
      await expect
        .poll(() => desk.evaluate((h) => h.getBoundingClientRect().bottom), {
          message: `${path}: desktop header slid away`,
        })
        .toBeLessThanOrEqual(1);
      await expect.poll(titleUnderHeader, { message: path }).toEqual([]);
      await expect
        .poll(gap, { message: `${path}: gap after scroll (resting ${resting}px)` })
        .toBeLessThanOrEqual(resting + 1);
    }
  });

  // Measured on main before the fix, in de and ar; phones must not move. All font-independent:
  // the title row's top and height, and where the content area starts relative to the title row's
  // bottom (HeaderSpacer bottom, or the <main> top padding on the community-service edit page,
  // which starts 1px above the row's bottom on main too). Values snap to 0.5px for sub-pixel noise.
  const PHONE_BASELINE: Record<
    string,
    { titleTop: number; titleHeight: number; contentOffset: number }
  > = Object.fromEntries(
    [
      ['/signup', 15],
      ['/login', 15],
      ['/forgot-password', 15],
      ['/profile/edit', 15],
      ['/profile/delete', 15],
      ['/profile/providers/:id/edit/images', 15],
      ['/dashboard/community-services/:id/edit', -1],
      ['/dashboard/community-services/:id/edit/images', 15],
    ].map(([path, contentOffset]) => [
      path,
      { titleTop: 0, titleHeight: 65, contentOffset: contentOffset as number },
    ]),
  );
  const snap = (n: number) => Math.round(n * 2) / 2;
  for (const locale of LOCALES) {
    for (const signed of ['signed out', 'signed in'] as const) {
      test(`${signed}, at 375px the title row and content are where they were before (${locale})`, async ({
        page,
      }) => {
        test.setTimeout(240_000);
        await page.addInitScript(
          (lang) => localStorage.setItem('preferred-language', lang),
          locale,
        );
        if (signed === 'signed in') await signIn(page);
        const paths = signed === 'signed in' ? signedIn() : SIGNED_OUT;
        const got: Record<string, unknown> = {};
        const want: Record<string, unknown> = {};
        for (const path of paths) {
          await open(page, path, 375, locale);
          const b = await measure(page);
          // The seeded id differs per run; key by the route shape.
          const route = path.replace(String(serviceId), ':id');
          const key = `${locale} ${route}`;
          got[key] = {
            titleTop: snap(b.titleTop),
            titleHeight: snap(b.titleHeight),
            contentOffset: snap(b.contentStart - b.titleBottom),
          };
          want[key] = PHONE_BASELINE[route];
        }
        expect(got).toEqual(want);
      });
    }
  }
});
