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
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  page.on('requestfailed', (r) => failedRequests.push(`${r.method()} ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && failedRequests.push(`${r.status()} ${r.url()}`));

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
