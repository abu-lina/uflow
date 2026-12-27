import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/roles', () => ({
  isAdminOrModerator: vi.fn(async () => false),
}));

// Hostile route guards: every path is a listing 404 or a soft 404. An /api request must never reach them.
vi.mock('@/lib/route-guard', () => ({
  routeListing: vi.fn(async () => ({ kind: 'notFound' })),
  shouldServeFoodNotFound: vi.fn(async () => true),
}));

import { config, middleware } from '@/middleware';
import { routeListing, shouldServeFoodNotFound } from '@/lib/route-guard';

/**
 * #1283 — the middleware /api limiter never ran because `config.matcher` excluded /api.
 *
 * The limiter store is module-level and shared across tests, so every test uses its own synthetic IP.
 */

// The middleware /api limit. A measured normal session (map, search, three listings, sign in, dashboard,
// an edit page) sends 6 /api requests (e2e/issue1283-api-call-budget.spec.ts), so 60 is 10x headroom and
// 2x the strictest per-minute per-route limiter (30/min: foursquare search, provider certificate).
const API_LIMIT = 60;
const PAGE_LIMIT = 100;

async function drive(pathname: string, ip: string, method = 'GET') {
  return middleware(
    new NextRequest(`http://localhost${pathname}`, { method, headers: { 'x-real-ip': ip } }),
  );
}

async function statusesFor(pathname: string, ip: string, count: number): Promise<number[]> {
  const statuses: number[] = [];
  for (let i = 0; i < count; i++) statuses.push((await drive(pathname, ip)).status);
  return statuses;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('#1283 — middleware runs for /api', () => {
  it.each(['/api/admin/listing-address', '/api/providers/search', '/api/auth/login'])(
    'the matcher includes %s',
    (path) => {
      expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(true);
    },
  );

  it.each(['/_next/static/chunks/main.js', '/_next/image', '/favicon.ico'])(
    'the matcher still skips %s',
    (path) => {
      expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(false);
    },
  );
});

describe('#1283 — when I send more than the API limit from one IP within a minute, I get 429 with Retry-After', () => {
  it('request 61 to an /api route answers 429 with a Retry-After of at most 60 seconds', async () => {
    const ip = '203.0.113.1';
    const statuses = await statusesFor('/api/admin/listing-address', ip, API_LIMIT);
    expect(statuses.filter((s) => s === 429)).toEqual([]);

    const blocked = await drive('/api/admin/listing-address', ip, 'PATCH');
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get('Retry-After'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('the budget is shared across /api routes for one IP, and another IP is not affected', async () => {
    const ip = '203.0.113.2';
    for (let i = 0; i < API_LIMIT / 2; i++) {
      await drive('/api/providers/search', ip);
      await drive('/api/admin/providers/abc', ip);
    }
    expect((await drive('/api/cities', ip)).status).toBe(429);
    expect((await drive('/api/cities', '203.0.113.3')).status).not.toBe(429);
  });

  it('a spoofed x-forwarded-for does not move the /api bucket when x-real-ip is set', async () => {
    const ip = '203.0.113.4';
    await statusesFor('/api/cities', ip, API_LIMIT);
    const spoofed = await middleware(
      new NextRequest('http://localhost/api/cities', {
        headers: { 'x-real-ip': ip, 'x-forwarded-for': '6.6.6.6' },
      }),
    );
    expect(spoofed.status).toBe(429);
  });
});

describe('#1283 — when I open a normal page, nothing changes about its rate limit', () => {
  it('a page still allows 100 per minute, and /api calls do not spend the page budget', async () => {
    vi.stubEnv('NEXT_PUBLIC_FEATURE_ISAPPLAUNCHED', 'true');
    const ip = '203.0.113.10';
    await statusesFor('/api/cities', ip, API_LIMIT + 5);
    const statuses = await statusesFor('/food', ip, PAGE_LIMIT + 1);
    expect(statuses.slice(0, PAGE_LIMIT).filter((s) => s === 429)).toEqual([]);
    expect(statuses[PAGE_LIMIT]).toBe(429);
  });

  it('page requests do not spend the /api budget', async () => {
    vi.stubEnv('NEXT_PUBLIC_FEATURE_ISAPPLAUNCHED', 'true');
    const ip = '203.0.113.11';
    await statusesFor('/food', ip, PAGE_LIMIT + 5);
    expect((await drive('/api/cities', ip)).status).not.toBe(429);
  });
});

describe('#1283 — /api requests skip the waitlist redirect, the listing 404 guard and #1277 routing', () => {
  it.each([
    ['launched', 'true'],
    ['waitlist mode', 'false'],
  ])(
    'in %s an /api request is passed through, never redirected or a page 404',
    async (_m, flag) => {
      vi.stubEnv('NEXT_PUBLIC_FEATURE_ISAPPLAUNCHED', flag);
      vi.mocked(routeListing).mockClear();
      vi.mocked(shouldServeFoodNotFound).mockClear();
      for (const path of ['/api/providers', '/api/admin/listing-address', '/api/food/berlin']) {
        const res = await drive(path, '203.0.113.20');
        expect(res.status, path).toBe(200);
        expect(res.headers.get('location'), path).toBeNull();
        expect(res.headers.get('x-middleware-next'), path).toBe('1');
      }
      expect(routeListing).not.toHaveBeenCalled();
      expect(shouldServeFoodNotFound).not.toHaveBeenCalled();
    },
  );
});

describe('#1283 — routes with their own limiter keep working', () => {
  // The strictest per-minute route limiters (src/app/api/places/foursquare/search, providers/[id]/certificate)
  // allow 30 per minute per IP. The middleware must let all 30 through so the route's own rule decides.
  it.each([
    ['/api/places/foursquare/search', '203.0.113.40'],
    ['/api/providers/abc/certificate', '203.0.113.41'],
  ])('30 requests a minute to %s all pass the middleware', async (path, ip) => {
    const statuses = await statusesFor(path, ip, 30);
    expect(statuses.filter((s) => s === 429)).toEqual([]);
  });
});

describe('#1283 — /api/health is exempt', () => {
  it('deploy checks and monitors can call /api/health well past the limit', async () => {
    const statuses = await statusesFor('/api/health', '203.0.113.30', API_LIMIT * 3);
    expect(statuses.filter((s) => s === 429)).toEqual([]);
  });

  it('health calls do not spend the /api budget', async () => {
    const ip = '203.0.113.31';
    await statusesFor('/api/health', ip, API_LIMIT * 2);
    expect((await drive('/api/cities', ip)).status).not.toBe(429);
  });
});
