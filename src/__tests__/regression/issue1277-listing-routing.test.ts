// @vitest-environment node
/**
 * #1277 — readable listing addresses, routing. The middleware decides, before any byte is written:
 * serve the address, redirect (308, one hop) to the current address, or answer 404.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SUPABASE_URL = 'https://mock-supabase-url.com';
const ANON_KEY = 'sb_publishable_mock_anon_key_for_tests';
const UUID = '11111111-2222-3333-4444-555555555555';

type Row = { provider_id: string; listing_address: string; listing_type: string };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** resolve_listing_address answers from `rows` (key -> row); the anon providers select finds nothing. */
function stubResolve(rows: Record<string, Row>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/rest/v1/rpc/resolve_listing_address')) {
      const { p_key } = JSON.parse(String(init?.body)) as { p_key: string };
      const row = rows[p_key.toLowerCase()];
      return jsonResponse(row ? [row] : []);
    }
    if (url.includes('/rest/v1/providers')) return jsonResponse([]);
    if (url.includes('/rest/v1/rpc/provider_route_visibility')) return jsonResponse('hidden');
    throw new Error(`unexpected fetch: ${url}`);
  });
}

const FOOD: Row = {
  provider_id: UUID,
  listing_address: 'antep-sofrasi-stuttgart',
  listing_type: 'food',
};
const UMMAH: Row = {
  provider_id: '99999999-2222-3333-4444-555555555555',
  listing_address: 'tafel-stuttgart',
  listing_type: 'ummah',
};

async function runMiddleware(pathname: string, cookie?: string) {
  const { middleware } = await import('@/middleware');
  const { NextRequest } = await import('next/server');
  const req = new NextRequest(new URL(`http://localhost:3000${pathname}`), {
    headers: {
      'user-agent': 'vitest',
      'x-forwarded-for': `10.77.0.${Math.floor(Math.random() * 200)}`,
      ...(cookie ? { cookie } : {}),
    },
  });
  return middleware(req);
}

describe('#1277 listing routing', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
    vi.doMock('@/lib/middleware-utils', () => ({
      shouldRedirectToWaitlist: vi.fn(async () => false),
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('AC1: /p/<address> of an approved restaurant is served (200, no redirect)', async () => {
    vi.stubGlobal('fetch', stubResolve({ 'antep-sofrasi-stuttgart': FOOD }));
    const res = await runMiddleware('/p/antep-sofrasi-stuttgart');
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('AC2: /community-services/<address> of an approved community service is served', async () => {
    vi.stubGlobal('fetch', stubResolve({ 'tafel-stuttgart': UMMAH }));
    const res = await runMiddleware('/community-services/tafel-stuttgart');
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it.each([
    [`/p/${UUID}`, '/p/antep-sofrasi-stuttgart'],
    [`/providers/${UUID}`, '/p/antep-sofrasi-stuttgart'],
    [`/community-services/${UMMAH.provider_id}`, '/community-services/tafel-stuttgart'],
  ])('AC3: old ID link %s redirects permanently, in one hop, to %s', async (from, to) => {
    vi.stubGlobal('fetch', stubResolve({ [UUID]: FOOD, [UMMAH.provider_id]: UMMAH }));
    const res = await runMiddleware(from);
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? 'http://none/').pathname).toBe(to);
  });

  it('AC3: the query string survives the redirect', async () => {
    vi.stubGlobal('fetch', stubResolve({ [UUID]: FOOD }));
    const res = await runMiddleware(`/p/${UUID}?ref=share`);
    const location = new URL(res.headers.get('location') ?? 'http://none/');
    expect(location.pathname).toBe('/p/antep-sofrasi-stuttgart');
    expect(location.search).toBe('?ref=share');
  });

  it('AC3: next.config.js no longer redirects /providers/:id to /p/:id (that was a second hop)', async () => {
    const config = (await import('../../../next.config.js')).default as {
      redirects: () => Promise<{ source: string }[]>;
    };
    const sources = (await config.redirects()).map((r) => r.source);
    expect(sources).not.toContain('/providers/:id');
  });

  it('AC4: an older address goes straight to the current one', async () => {
    vi.stubGlobal(
      'fetch',
      stubResolve({ 'antep-stuttgart': FOOD, 'antep-sofrasi-stuttgart': FOOD }),
    );
    const res = await runMiddleware('/p/antep-stuttgart');
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? 'http://none/').pathname).toBe(
      '/p/antep-sofrasi-stuttgart',
    );
  });

  it('AC5: a restaurant address under /community-services/ is sent to /p/', async () => {
    vi.stubGlobal('fetch', stubResolve({ 'antep-sofrasi-stuttgart': FOOD }));
    const res = await runMiddleware('/community-services/antep-sofrasi-stuttgart');
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? 'http://none/').pathname).toBe(
      '/p/antep-sofrasi-stuttgart',
    );
  });

  it('AC5: a community service address under /p/ is sent to /community-services/', async () => {
    vi.stubGlobal('fetch', stubResolve({ 'tafel-stuttgart': UMMAH }));
    const res = await runMiddleware('/p/tafel-stuttgart');
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? 'http://none/').pathname).toBe(
      '/community-services/tafel-stuttgart',
    );
  });

  it.each([`/p/${UUID}`, `/providers/${UUID}`, `/community-services/${UUID}`, '/p/hidden-name'])(
    'AC6: signed out, the hidden listing %s answers 404 with no redirect',
    async (path) => {
      vi.stubGlobal('fetch', stubResolve({}));
      const res = await runMiddleware(path);
      expect(res.status).toBe(404);
      expect(res.headers.get('location')).toBeNull();
    },
  );

  it.each([
    '/p/x.json',
    '/p/%2E%2E%2Fa',
    `/p/${'a'.repeat(500)}`,
    '/p/%00',
    '/p/%E0%A4%A',
    // Kelvin sign: String#toLowerCase folds it to 'k', so a naive shape check would let it reach the database.
    '/p/antep-%E2%84%AAebab',
    '/community-services/x.json',
    '/providers/%00',
  ])('AC7: junk %s answers 404 without a database lookup', async (path) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await runMiddleware(path);
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails open when the lookup cannot be made: a Supabase blip never 404s a working address', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'down' }, 503)),
    );
    const res = await runMiddleware('/p/antep-sofrasi-stuttgart');
    expect(res.status).toBe(200);
  });

  it('every address redirect carries a short Cache-Control, so a browser does not remember it forever', async () => {
    vi.stubGlobal('fetch', stubResolve({ [UUID]: FOOD }));
    const res = await runMiddleware(`/p/${UUID}`);
    expect(res.status).toBe(308);
    expect(res.headers.get('cache-control')).toBe('max-age=3600');
  });

  it('lookup fails for an ID: the #547 check still gives a hidden listing a real 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('resolve_listing_address')) return jsonResponse({ message: 'down' }, 503);
        if (url.includes('/rest/v1/providers')) return jsonResponse([]); // anon sees approved rows only
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const res = await runMiddleware(`/p/${UUID}`);
    expect(res.status).toBe(404);
    expect(res.headers.get('location')).toBeNull();
  });

  it('lookup fails: /providers/<id> still redirects to /p/<id> (replaces the next.config.js rule)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'down' }, 503)),
    );
    const res = await runMiddleware(`/providers/${UUID}`);
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? 'http://none/').pathname).toBe(`/p/${UUID}`);
  });

  it('/food routes keep their 404 guard (unknown city)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('/rest/v1/cities')) return jsonResponse([{ city_name: 'Berlin' }]);
        if (url.includes('/rest/v1/providers')) return jsonResponse([]);
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    expect((await runMiddleware('/food/notarealcity')).status).toBe(404);
    expect((await runMiddleware('/food/berlin')).status).toBe(200);
  });

  it('resolves as anon: a caller token never reaches resolve_listing_address', async () => {
    const fetchSpy = stubResolve({ 'antep-sofrasi-stuttgart': FOOD });
    vi.stubGlobal('fetch', fetchSpy);
    await runMiddleware('/p/antep-sofrasi-stuttgart', 'sb-access-token=session-jwt');
    const call = fetchSpy.mock.calls.find(([u]) => String(u).includes('resolve_listing_address'));
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe(`Bearer ${ANON_KEY}`);
  });
});
