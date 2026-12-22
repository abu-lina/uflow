import { expect, test } from './fixtures';
import { gotoSameOrigin } from './lane-check-path';

// #1225: a lane route that redirects to another origin fails the self-check. The other origin is the same
// local server under its other hostname (127.0.0.1 <-> localhost), so nothing leaves the machine.
test('a redirect to another origin fails the lane self-check navigation', async ({
  page,
  baseURL,
}) => {
  const other = new URL(baseURL!);
  other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  await page.route('**/lane-check-redirect', (r) =>
    r.fulfill({ status: 302, headers: { location: other.origin + '/' } }),
  );
  await page.route(`${other.origin}/**`, (r) => r.fulfill({ status: 200, body: 'other origin' }));

  await expect(gotoSameOrigin(page, '/lane-check-redirect', baseURL!)).rejects.toThrow(
    `which is not on ${new URL(baseURL!).origin}`,
  );
});
