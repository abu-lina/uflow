import { expect, test } from './fixtures';
import { gotoSameOrigin } from './lane-check-path';

// #1225: a lane route that redirects to another origin fails the self-check. page.route fakes both hops,
// so nothing leaves the machine.
test('a redirect to another origin fails the lane self-check navigation', async ({
  page,
  baseURL,
}) => {
  await page.route('**/lane-check-redirect', (r) =>
    r.fulfill({ status: 302, headers: { location: 'http://example.test/landing' } }),
  );
  await page.route('http://example.test/**', (r) => r.fulfill({ status: 200, body: 'elsewhere' }));

  await expect(gotoSameOrigin(page, '/lane-check-redirect', baseURL!)).rejects.toThrow(
    /not on http:\/\/(127\.0\.0\.1|localhost):\d+/,
  );
});
