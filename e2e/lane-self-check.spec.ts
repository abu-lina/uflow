import { mkdirSync } from 'node:fs';

import { expect, test } from './fixtures';
import { gotoSameOrigin, laneCheckRoute } from './lane-check-path';

// #1193: the check a UI lane runs on its own work (`npm run lane:browser`). It runs on the desktop and
// the mobile project and loads one page. The screenshots in .lane-evidence/ are written only after every
// assertion passed, so a failing run cannot satisfy the gate in scripts/lane-browser-evidence.sh.
// Point LANE_CHECK_PATH at the changed route to check it instead of the home page.
const route = laneCheckRoute(process.env.LANE_CHECK_PATH);

test('the page loads without console errors, failed requests or sideways scrolling', async ({
  page,
  pageIssues,
  baseURL,
}, testInfo) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  test.setTimeout(120_000); // a cold dev-server route compiles on first load
  // Refuses other origins before, during and after load (#1225).
  const assertStillOnOrigin = await gotoSameOrigin(page, route, baseURL);
  await page.waitForLoadState('networkidle');

  expect(pageIssues.consoleErrors, 'console errors').toEqual([]);
  expect(pageIssues.failedRequests, 'failed requests').toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);

  mkdirSync('.lane-evidence', { recursive: true });
  const name = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop';

  // Last origin check right before the evidence is written: catches a delayed client-side redirect.
  assertStillOnOrigin();
  await page.screenshot({ path: `.lane-evidence/${name}.png`, fullPage: true });
});
