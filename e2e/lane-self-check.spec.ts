import { mkdirSync } from 'node:fs';

import { expect, test } from './fixtures';

// #1193: the check a UI lane runs on its own work (`npm run lane:browser`). It runs on the desktop and
// the mobile project, loads the page, and leaves one screenshot per project in .lane-evidence/ for the PR.
// Point LANE_CHECK_PATH at the changed route to check it instead of the home page.
const route = process.env.LANE_CHECK_PATH || '/';

test('the page loads without console errors, failed requests or sideways scrolling', async ({
  page,
}, testInfo) => {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  // Third-party hosts (e.g. api.iconify.design) are out of scope: the fixture's x-forwarded-for header
  // makes their CORS preflight fail in the test browser only, and Chrome reports that CORS error
  // against our own page, so it is dropped by its text.
  const fixtureCors = /CORS policy: Request header field x-forwarded-for/;
  const ownOrigin = new URL(testInfo.project.use.baseURL!).origin;
  const own = (url: string) => url.startsWith(ownOrigin);
  page.on(
    'console',
    (m) =>
      m.type() === 'error' &&
      own(m.location().url) &&
      !fixtureCors.test(m.text()) &&
      consoleErrors.push(m.text()),
  );
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  page.on('requestfailed', (r) => own(r.url()) && failedRequests.push(`${r.method()} ${r.url()}`));
  page.on(
    'response',
    (r) => own(r.url()) && r.status() >= 400 && failedRequests.push(`${r.status()} ${r.url()}`),
  );

  await page.goto(route);
  await page.waitForLoadState('networkidle');

  mkdirSync('.lane-evidence', { recursive: true });
  const name = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop';
  await page.screenshot({ path: `.lane-evidence/${name}.png`, fullPage: true });

  expect(consoleErrors, 'console errors').toEqual([]);
  expect(failedRequests, 'failed requests').toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
});
