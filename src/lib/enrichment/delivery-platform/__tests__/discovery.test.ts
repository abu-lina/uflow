import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  allCitiesFailed,
  formatSummaryLine,
  loadExistingProviders,
  makeProviderKey,
  parseDiscoveryArgs,
  toPendingProviderRecord,
  writeDiscovered,
} from '../discovery';
import type { DiscoveredVenue } from '../discovery';

const BOT = '00000000-0000-0000-0000-000225000001';

const venue = (over: Partial<DiscoveredVenue> = {}): DiscoveredVenue => ({
  name: 'Halal Grill',
  slug: 'halal-grill-berlin',
  address: 'Hauptstr. 1',
  city: 'Berlin',
  lat: 52.5,
  lon: 13.4,
  shortDescription: 'Halal kebab',
  online: true,
  woltUrl: 'https://wolt.com/de/deu/venue/halal-grill-berlin',
  isNew: true,
  existingProviderId: null,
  ...over,
});

interface Call {
  table: string;
  op: string;
  rows?: unknown;
}

/**
 * Minimal stand-in for the Supabase client. It only supports the calls discovery makes
 * (select/order/range, upsert, insert, eq/limit/maybeSingle). Any filter on the providers
 * query throws: eq throws for that table and neq/in/not/etc. do not exist, so a review_status
 * filter on the loader makes its test fail.
 */
function fakeClient(
  opts: {
    providers?: { provider_id: string; provider_name: string; address_city: string | null }[];
    failTables?: string[];
    failRead?: boolean;
    failLocationLookup?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const orders: [string, string][] = [];
  const client = {
    from(table: string) {
      let op = 'select';
      let rows: unknown;
      let range: [number, number] = [0, Infinity];
      const result = () => {
        if (opts.failTables?.includes(table) && op !== 'select') {
          return { data: null, error: { message: `${table} write failed` } };
        }
        if (op === 'select' && table === 'providers') {
          if (opts.failRead) return { data: null, error: { message: 'read failed' } };
          return { data: (opts.providers ?? []).slice(range[0], range[1] + 1), error: null };
        }
        if (op === 'upsert' && table === 'providers') {
          const data = (rows as { import_source_id: string }[]).map((r) => ({
            provider_id: `new-${r.import_source_id}`,
            import_source_id: r.import_source_id,
          }));
          return { data, error: null };
        }
        return { data: null, error: null };
      };
      const b = {
        select: () => b,
        order: (column: string) => {
          orders.push([table, column]);
          return b;
        },
        range: (from: number, to: number) => {
          range = [from, to];
          return b;
        },
        upsert: (r: unknown) => {
          op = 'upsert';
          rows = r;
          calls.push({ table, op, rows: r });
          return b;
        },
        insert: (r: unknown) => {
          op = 'insert';
          rows = r;
          calls.push({ table, op, rows: r });
          return b;
        },
        eq: () => {
          if (table === 'providers') throw new Error('the providers loader must not filter');
          return b;
        },
        limit: () => b,
        maybeSingle: () =>
          Promise.resolve({
            data: null,
            error: opts.failLocationLookup ? { message: 'lookup failed' } : null,
          }),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
          Promise.resolve(result()).then(res, rej),
      };
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, calls, orders };
}

describe('#1253 discovery: every new provider is pending', () => {
  it('when Discovery writes, the provider record has review_status = pending', () => {
    const record = toPendingProviderRecord(venue(), BOT);
    expect(record.review_status).toBe('pending');
    expect(record.import_source).toBe('wolt');
    expect(record.import_source_id).toBe('halal-grill-berlin');
    expect(record.user_created_id).toBe(BOT);
  });
});

describe('#1253 discovery: existing providers are not inserted again', () => {
  it('loads every provider with no review_status filter, so rejected ones count as existing', async () => {
    // approved, pending and rejected rows all come back; the loader has no way to filter them
    const { client, orders } = fakeClient({
      providers: [
        { provider_id: 'a', provider_name: 'Approved Place', address_city: 'Berlin' },
        { provider_id: 'p', provider_name: 'Pending Place', address_city: 'Berlin' },
        { provider_id: 'r', provider_name: 'Rejected Place', address_city: 'Berlin' },
      ],
    });
    const { dedupSet, keyToId } = await loadExistingProviders(client);
    // a stable order is what makes paging safe
    expect(orders).toContainEqual(['providers', 'provider_id']);
    for (const [id, name] of [
      ['a', 'Approved Place'],
      ['p', 'Pending Place'],
      ['r', 'Rejected Place'],
    ]) {
      expect(dedupSet.has(makeProviderKey(name, 'Berlin'))).toBe(true);
      expect(keyToId.get(makeProviderKey(name, 'Berlin'))).toBe(id);
    }
  });

  it('a provider with a different name or city is new', async () => {
    const { client } = fakeClient({
      providers: [{ provider_id: 'p1', provider_name: 'Other Place', address_city: 'Berlin' }],
    });
    const { dedupSet } = await loadExistingProviders(client);
    expect(dedupSet.has(makeProviderKey('Halal Grill', 'Berlin'))).toBe(false);
    expect(dedupSet.has(makeProviderKey('Other Place', 'Hamburg'))).toBe(false);
  });

  it('stops with an error when the list cannot load, so nothing is inserted from a partial list', async () => {
    const { client } = fakeClient({ failRead: true });
    await expect(loadExistingProviders(client)).rejects.toThrow(
      /Could not load existing providers/,
    );
  });

  it('pages past 1000 providers', async () => {
    const providers = Array.from({ length: 2500 }, (_, i) => ({
      provider_id: `id-${i}`,
      provider_name: `Place ${i}`,
      address_city: 'Berlin',
    }));
    const { client } = fakeClient({ providers });
    const { dedupSet } = await loadExistingProviders(client);
    expect(dedupSet.size).toBe(2500);
  });
});

describe('#1253 discovery: a write run only inserts unless links are refreshed explicitly', () => {
  const existing = venue({
    slug: 'old-place',
    name: 'Old Place',
    isNew: false,
    existingProviderId: 'approved-1',
  });

  it('default write: no write touches the existing provider, new pending providers still insert', async () => {
    const { client, calls } = fakeClient();
    const result = await writeDiscovered(client, {
      newVenues: [venue()],
      existingVenues: [existing],
      refreshLinks: false,
      botUserId: BOT,
    });
    expect(result.inserted).toBe(1);
    expect(JSON.stringify(calls)).not.toContain('approved-1');
  });

  it('with refreshLinks the existing provider link is updated', async () => {
    const { client, calls } = fakeClient();
    await writeDiscovered(client, {
      newVenues: [],
      existingVenues: [existing],
      refreshLinks: true,
      botUserId: BOT,
    });
    expect(JSON.stringify(calls)).toContain('approved-1');
  });
});

describe('#1253 discovery: no silent green', () => {
  it('a clean write reports zero failures', async () => {
    const { client } = fakeClient();
    const result = await writeDiscovered(client, {
      newVenues: [venue()],
      existingVenues: [],
      refreshLinks: false,
      botUserId: BOT,
    });
    expect(result.failures).toBe(0);
  });

  it.each(['providers', 'food_providers', 'provider_delivery_links', 'locations'])(
    'a failed %s write counts as a failure',
    async (table) => {
      const { client } = fakeClient({ failTables: [table] });
      const result = await writeDiscovered(client, {
        newVenues: [venue()],
        existingVenues: [],
        refreshLinks: false,
        botUserId: BOT,
      });
      expect(result.failures).toBeGreaterThan(0);
    },
  );

  it('a failed existing-provider link update counts as a failure in a manual run', async () => {
    const { client } = fakeClient({ failTables: ['provider_delivery_links'] });
    const result = await writeDiscovered(client, {
      newVenues: [],
      existingVenues: [venue({ isNew: false, existingProviderId: 'approved-1' })],
      refreshLinks: true,
      botUserId: BOT,
    });
    expect(result.failures).toBeGreaterThan(0);
  });

  it('every city failing is a failed run; one good city is not', () => {
    expect(allCitiesFailed([{ errors: ['x'] }, { errors: ['y'] }])).toBe(true);
    expect(allCitiesFailed([{ errors: ['x'] }, { errors: [] }])).toBe(false);
    expect(allCitiesFailed([])).toBe(false);
  });
});

describe('#1253 discovery: --write is insert-only unless --refresh-links is passed', () => {
  it('--write alone does not refresh links', () => {
    expect(parseDiscoveryArgs(['--write'])).toMatchObject({ isWrite: true, refreshLinks: false });
  });

  it('--write --refresh-links refreshes links', () => {
    expect(parseDiscoveryArgs(['--write', '--refresh-links'])).toMatchObject({
      isWrite: true,
      refreshLinks: true,
    });
  });

  it('a run without --write is a dry run even with --refresh-links', () => {
    expect(parseDiscoveryArgs(['--dry-run', '--refresh-links'])).toMatchObject({
      isWrite: false,
      refreshLinks: false,
    });
  });

  it('reads the city limit', () => {
    expect(parseDiscoveryArgs(['--write', '--limit', '5']).limit).toBe(5);
    expect(parseDiscoveryArgs(['--write']).limit).toBeUndefined();
  });
});

describe('#1253 discovery: a half-written provider is named so the owner can repair it', () => {
  it.each([
    ['food_providers', 'food_providers'],
    ['provider_delivery_links', 'provider_delivery_links'],
    ['locations', 'locations'],
  ])('a failed %s write names the provider_id and the table', async (table, expected) => {
    const { client } = fakeClient({ failTables: [table] });
    const result = await writeDiscovered(client, {
      newVenues: [venue()],
      existingVenues: [],
      refreshLinks: false,
      botUserId: BOT,
    });
    const line = result.failedLines.find((l) => l.includes(expected));
    expect(line).toContain('provider_id=new-halal-grill-berlin');
  });
});

describe('#1253 discovery: a failed location lookup is a failure', () => {
  it('counts it and does not insert a location it could not check', async () => {
    const { client, calls } = fakeClient({ failLocationLookup: true });
    const result = await writeDiscovered(client, {
      newVenues: [venue()],
      existingVenues: [],
      refreshLinks: false,
      botUserId: BOT,
    });
    expect(result.failures).toBeGreaterThan(0);
    expect(calls.some((c) => c.table === 'locations' && c.op === 'insert')).toBe(false);
    expect(result.failedLines.join('\n')).toContain('provider_id=new-halal-grill-berlin');
  });
});

describe('#1253 discovery: step summary numbers', () => {
  it('prints found, duplicates and inserted-as-pending counts on one parseable line', () => {
    expect(formatSummaryLine({ found: 90, duplicates: 85, inserted: 5 })).toBe(
      'DISCOVERY_SUMMARY found=90 duplicates=85 inserted=5',
    );
  });
});
