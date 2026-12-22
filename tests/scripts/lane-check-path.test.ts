import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isSameOrigin, laneCheckRoute, sameOriginUrl } from '../../e2e/lane-check-path';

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

// The fixture's own-origin collectors use the same rule (one rule, one place).
describe('isSameOrigin', () => {
  it.each([
    ['http://127.0.0.1:3193/x', true],
    ['http://127.0.0.1:31930/x', false],
    ['http://localhost:3193/x', false],
    ['', false],
    ['about:blank', false],
  ])('%s → %s', (url, expected) => {
    expect(isSameOrigin(url, BASE)).toBe(expected);
  });

  it('the fixture collectors and the self-check spec go through the shared helpers', () => {
    const read = (f: string) => readFileSync(path.resolve(__dirname, '../../e2e', f), 'utf8');
    expect(read('fixtures.ts')).toMatch(/isSameOrigin\(/);
    const spec = read('lane-self-check.spec.ts');
    expect(spec).toMatch(/laneCheckRoute\(process\.env\.LANE_CHECK_PATH\)/);
    expect(spec).toMatch(/= await gotoSameOrigin\(/);
    // A delayed client-side redirect is caught right before the screenshot.
    expect(spec).toMatch(/assertStillOnOrigin\(\);\s*await page\.screenshot\(/);
  });
});

describe('LANE_CHECK_PATH value', () => {
  it('checks the home page when unset', () => {
    expect(laneCheckRoute(undefined)).toBe('/');
  });

  it.each([[''], ['   '], ['\t']])(
    'refuses an empty or blank value %j with a clear message',
    (v) => {
      expect(() => laneCheckRoute(v)).toThrow(/LANE_CHECK_PATH is set but empty/);
    },
  );

  it('passes a path through', () => {
    expect(laneCheckRoute('/providers')).toBe('/providers');
  });
});
