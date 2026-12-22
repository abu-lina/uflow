import { mkdirSync } from 'node:fs';

import { expect, test } from './fixtures';
import { sameOriginUrl } from './lane-check-path';

// #1193: the check a UI lane runs on its own work (`npm run lane:browser`). It runs on the desktop and
// the mobile project and loads one page. The screenshots in .lane-evidence/ are written only after every
// assertion passed, so a failing run cannot satisfy the gate in scripts/lane-browser-evidence.sh.
// Point LANE_CHECK_PATH at the changed route to check it instead of the home page.
const route = process.env.LANE_CHECK_PATH || '/';

test('the page loads without console errors, failed requests or sideways scrolling', async ({
  page,
  pageIssues,
  baseURL,
}, testInfo) => {
  test.setTimeout(120_000); // a cold dev-server route compiles on first load
  await page.goto(sameOriginUrl(route, baseURL!).href);
  await page.waitForLoadState('networkidle');
  sameOriginUrl(page.url(), baseURL!); // a redirect off the lane's origin fails the check (#1225)

  expect(pageIssues.consoleErrors, 'console errors').toEqual([]);
  expect(pageIssues.failedRequests, 'failed requests').toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);

  mkdirSync('.lane-evidence', { recursive: true });
  const name = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop';
  await page.screenshot({ path: `.lane-evidence/${name}.png`, fullPage: true });
});
