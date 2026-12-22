import { expect, test } from './fixtures';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { gotoSameOrigin, screenshotOnOrigin } from './lane-check-path';

// #1225: the lane self-check never stays on, or lands on, another origin. The other origin is the same
// local server under its other hostname (127.0.0.1 <-> localhost), so nothing leaves the machine.
function otherOrigin(baseURL: string) {
  const other = new URL(baseURL);
  other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  return other.origin;
}

test('a server redirect to another origin fails the lane self-check navigation', async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  await page.route('**/lane-check-redirect', (r) =>
    r.fulfill({ status: 302, headers: { location: `${otherOrigin(baseURL)}/robots.txt` } }),
  );

  await expect(gotoSameOrigin(page, '/lane-check-redirect', baseURL)).rejects.toThrow(
    `is not on ${new URL(baseURL).origin}`,
  );
});

test('a server redirect to an address that never answers fails fast, not on a timeout', async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  test.setTimeout(15_000);
  // 10.255.255.1 is unroutable: a browser waiting for its load event would hang until the timeout.
  await page.route('**/lane-check-blackhole', (r) =>
    r.fulfill({ status: 302, headers: { location: 'http://10.255.255.1/' } }),
  );

  await expect(gotoSameOrigin(page, '/lane-check-blackhole', baseURL)).rejects.toThrow(
    `is not on ${new URL(baseURL).origin}`,
  );
});

test('a delayed client-side redirect is blocked and fails the check before the screenshot', async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  const other = otherOrigin(baseURL);
  await page.route('**/lane-check-delayed', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<script>setTimeout(() => { location.href = '${other}/robots.txt'; }, 200)</script>`,
    }),
  );
  const offOrigin = page.waitForEvent('requestfailed', (req) => req.url().startsWith(other));

  const assertStillOnOrigin = await gotoSameOrigin(page, '/lane-check-delayed', baseURL);
  await offOrigin; // the browser aborted the request instead of sending it

  expect(() => assertStillOnOrigin()).toThrow(`is not on ${new URL(baseURL).origin}`);
  const png = path.join(mkdtempSync(path.join(tmpdir(), 'lane-check-')), 'desktop.png');
  await expect(screenshotOnOrigin(page, assertStillOnOrigin, png)).rejects.toThrow('is not on');
  expect(existsSync(png), 'no screenshot after leaving the origin').toBe(false);
});

test('screenshotOnOrigin writes the screenshot while the page is on the origin', async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  await page.route('**/lane-check-stay', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<p>here</p>' }),
  );
  const assertStillOnOrigin = await gotoSameOrigin(page, '/lane-check-stay', baseURL);
  const png = path.join(mkdtempSync(path.join(tmpdir(), 'lane-check-')), 'desktop.png');
  await screenshotOnOrigin(page, assertStillOnOrigin, png);
  expect(existsSync(png)).toBe(true);
});

// The fixture's collectors count only the lane's own origin, exactly: a port that merely starts with the
// lane port (3225 -> 32250) is someone else's.
test('pageIssues counts own-origin failures and ignores a prefix-sharing port', async ({
  page,
  pageIssues,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL is not set in playwright.config.ts');
  const prefixPort = new URL(baseURL);
  prefixPort.port = `${prefixPort.port}0`;
  await page.route('**/lane-check-own', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<img src="/lane-check-missing.png"><img src="${prefixPort.origin}/lane-check-other.png">`,
    }),
  );
  await page.route('**/lane-check-missing.png', (r) => r.fulfill({ status: 404 }));
  await page.route(`${prefixPort.origin}/**`, (r) => r.fulfill({ status: 404 }));

  await page.goto('/lane-check-own');
  await page.waitForLoadState('networkidle');

  expect(pageIssues.failedRequests).toEqual([
    `404 ${new URL(baseURL).origin}/lane-check-missing.png`,
  ]);
});
