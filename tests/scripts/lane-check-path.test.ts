import { describe, expect, it } from 'vitest';

import { sameOriginUrl } from '../../e2e/lane-check-path';

// #1225: LANE_CHECK_PATH must stay on the lane's own origin, before and after navigation.
const BASE = 'http://127.0.0.1:3193';

describe('lane self-check route', () => {
  it.each([['//example.com'], ['/\\evil.test'], ['https://x'], ['http://169.254.169.254/latest']])(
    'refuses LANE_CHECK_PATH=%s with a clear message',
    (route) => {
      expect(() => sameOriginUrl(route, BASE)).toThrow(
        /LANE_CHECK_PATH .*not on http:\/\/127\.0\.0\.1:3193/,
      );
    },
  );

  it.each([['/'], ['/providers?city=berlin'], ['/de/community-services']])(
    'accepts %s',
    (route) => {
      expect(sameOriginUrl(route, BASE).href).toBe(new URL(route, BASE).href);
    },
  );

  it('fails when the page ended up on another origin after a redirect', () => {
    expect(() => sameOriginUrl('https://example.com/landing', BASE)).toThrow(/not on/);
  });

  it('fails on a port that only shares a prefix with the lane port', () => {
    expect(() => sameOriginUrl('http://127.0.0.1:31930/', BASE)).toThrow(/not on/);
  });
});
