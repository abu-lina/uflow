import { expect, test } from './fixtures';
import { gotoSameOrigin } from './lane-check-path';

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
    r.fulfill({ status: 302, headers: { location: `${otherOrigin(baseURL)}/` } }),
  );

  await expect(gotoSameOrigin(page, '/lane-check-redirect', baseURL)).rejects.toThrow(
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
      body: `<script>setTimeout(() => { location.href = '${other}/'; }, 200)</script>`,
    }),
  );
  const offOrigin = page.waitForEvent('requestfailed', (req) => req.url().startsWith(other));

  const assertStillOnOrigin = await gotoSameOrigin(page, '/lane-check-delayed', baseURL);
  await offOrigin; // the browser aborted the request instead of sending it

  expect(() => assertStillOnOrigin()).toThrow(`is not on ${new URL(baseURL).origin}`);
});
