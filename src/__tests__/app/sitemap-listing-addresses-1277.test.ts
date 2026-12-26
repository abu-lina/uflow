// @vitest-environment node
/** #1277 AC8 — /sitemap.xml lists every approved restaurant and community service at its readable address. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const SITE_URL = 'https://ummahflow.com';
const calls: { table: string; filters: [string, unknown][] }[] = [];
let providerRows: Record<string, unknown>[] = [];

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({
    from: (table: string) => {
      const call = { table, filters: [] as [string, unknown][] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      const result = () => {
        // Honour the filters like PostgREST would, so a query without the approved filter shows hidden rows.
        const rows = table === 'providers' ? providerRows : [];
        return Promise.resolve({
          data: rows.filter((r) => call.filters.every(([col, val]) => r[col] === val)),
          error: null,
        });
      };
      chain.select = () => chain;
      chain.eq = (col: string, val: unknown) => {
        call.filters.push([col, val]);
        return chain;
      };
      chain.in = () => chain;
      chain.then = (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
        result().then(ok, fail);
      return chain;
    },
  }),
}));

describe('#1277 AC8 — sitemap uses readable listing addresses', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE_URL);
    calls.length = 0;
    providerRows = [
      {
        provider_id: '11111111-2222-3333-4444-555555555555',
        listing_type: 'food',
        review_status: 'approved',
        listing_address: 'antep-sofrasi-stuttgart',
        address_city: 'Stuttgart',
        category_id: null,
      },
      {
        provider_id: '99999999-2222-3333-4444-555555555555',
        listing_type: 'ummah',
        review_status: 'approved',
        listing_address: 'tafel-stuttgart',
        address_city: 'Stuttgart',
        category_id: null,
      },
      {
        provider_id: '77777777-2222-3333-4444-555555555555',
        listing_type: 'food',
        review_status: 'pending',
        listing_address: null,
        address_city: 'Stuttgart',
        category_id: null,
      },
      {
        provider_id: '55555555-2222-3333-4444-555555555555',
        listing_type: 'store',
        review_status: 'approved',
        listing_address: 'some-shop-stuttgart',
        address_city: 'Stuttgart',
        category_id: null,
      },
      {
        provider_id: '66666666-2222-3333-4444-555555555555',
        listing_type: 'food',
        review_status: 'rejected',
        listing_address: 'old-rejected-place-stuttgart',
        address_city: 'Stuttgart',
        category_id: null,
      },
    ];
  });

  async function urls(): Promise<string[]> {
    const { default: sitemap } = await import('@/app/sitemap');
    return (await sitemap()).map((e) => e.url);
  }

  it('lists the approved restaurant at /p/<address>', async () => {
    expect(await urls()).toContain(`${SITE_URL}/p/antep-sofrasi-stuttgart`);
  });

  it('lists the approved community service at /community-services/<address>', async () => {
    expect(await urls()).toContain(`${SITE_URL}/community-services/tafel-stuttgart`);
  });

  it('leaves out stores and any other listing type (PO decision: food and community services only)', async () => {
    expect((await urls()).some((u) => u.includes('some-shop'))).toBe(false);
  });

  it('lists no ID addresses and no hidden listings', async () => {
    const all = await urls();
    expect(all.some((u) => /[0-9a-f]{8}-[0-9a-f]{4}-/.test(u))).toBe(false);
    expect(all.some((u) => u.includes('old-rejected-place'))).toBe(false);
    expect(all.filter((u) => u.includes('/p/') || u.includes('/community-services/'))).toHaveLength(
      2,
    );
  });
});
