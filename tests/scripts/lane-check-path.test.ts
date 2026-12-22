import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isSameOrigin, laneCheckRoute, ownUrl, sameOriginUrl } from '../../e2e/lane-check-path';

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
});

// e2e/fixtures.ts builds its own-origin collectors from this predicate (#1225).
describe('ownUrl', () => {
  it.each([
    ['http://127.0.0.1:3193/_next/x.js', true],
    ['http://127.0.0.1:31930/x', false],
    ['http://127.0.0.1:319/x', false],
    ['http://localhost:3193/x', false],
    ['http://127.0.0.1:3193@evil.test/x', false],
    ['https://127.0.0.1:3193/x', false],
    ['', false],
  ])('%s → %s', (url, expected) => {
    expect(ownUrl(BASE)(url)).toBe(expected);
  });

  it('treats a trailing-dot hostname as another origin', () => {
    expect(ownUrl('http://localhost:3193')('http://localhost.:3193/x')).toBe(false);
  });

  it('owns nothing when there is no baseURL', () => {
    expect(ownUrl(undefined)('http://127.0.0.1:3193/x')).toBe(false);
  });
});

// Comments are stripped first, so commented-out code cannot satisfy these.
describe('self-check wiring', () => {
  const code = (f: string) =>
    readFileSync(path.resolve(__dirname, '../../e2e', f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s\/\/ .*$/gm, '');

  it('the fixture collectors use ownUrl', () => {
    expect(code('fixtures.ts')).toMatch(/const own = ownUrl\(baseURL\)/);
  });

  it('the self-check spec navigates and screenshots only through the origin helpers', () => {
    const spec = code('lane-self-check.spec.ts');
    expect(spec).toMatch(/laneCheckRoute\(process\.env\.LANE_CHECK_PATH\)/);
    expect(spec).toMatch(/= await gotoSameOrigin\(/);
    expect(spec).toMatch(/await screenshotOnOrigin\(/);
    expect(spec).not.toMatch(/page\.(goto|screenshot)\(/);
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
