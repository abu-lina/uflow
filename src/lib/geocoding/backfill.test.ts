import { describe, it, expect, vi } from 'vitest';
import { backfillCoordinates } from './backfill';
import {
  recordingSupabase,
  hasFilter,
  projectSelect,
  type RecordedQuery,
} from '@/__tests__/helpers/recordingSupabase';

const addr = {
  address_street: 'Hauptstr. 1',
  address_zip: '09111',
  address_city: 'Chemnitz',
  address_country: 'DE',
};
const coords = { lat: 50.8, lon: 12.9 };

function setup(opts: { rowsAppearMeanwhile?: boolean } = {}) {
  const writes: RecordedQuery[] = [];
  const locationPages = [[{ location_id: 'l1', ...addr }], []];
  const providerPages = [
    [
      { provider_id: 'p1', ...addr },
      { provider_id: 'p2', ...addr },
    ],
    [],
  ];
  const supabase = recordingSupabase((q) => {
    if (q.action !== 'select') {
      writes.push(q);
      return {};
    }
    if (q.table === 'providers') return { data: providerPages.shift() ?? [] };
    if (hasFilter(q, 'in', 'provider_id')) return { data: [{ provider_id: 'p2' }] };
    if (hasFilter(q, 'eq', 'provider_id')) {
      return { data: opts.rowsAppearMeanwhile ? [{ location_id: 'x' }] : [] };
    }
    return { data: locationPages.shift() ?? [] };
  });
  return { supabase, writes };
}

describe('backfillCoordinates (#756 AC4)', () => {
  it('dry-run (default) geocodes but never writes', async () => {
    const { supabase, writes } = setup();
    const geocode = vi.fn().mockResolvedValue(coords);
    const summary = await backfillCoordinates({ supabase, geocode, apply: false });
    expect(writes).toHaveLength(0);
    expect(summary).toMatchObject({ updated: 2, failed: 0 });
  });

  it('--apply updates only rows still missing coordinates and inserts a primary row for row-less providers', async () => {
    const { supabase, writes } = setup();
    const geocode = vi.fn().mockResolvedValue(coords);
    await backfillCoordinates({ supabase, geocode, apply: true });
    const update = writes.find((w) => w.action === 'update');
    if (!update) throw new Error('expected an update');
    expect(update.values).toEqual({ location_latitude: 50.8, location_longitude: 12.9 });
    expect(hasFilter(update, 'or', 'location_latitude.is.null,location_longitude.is.null')).toBe(
      true,
    );
    const inserts = writes.filter((w) => w.action === 'insert');
    expect(inserts).toHaveLength(1); // p2 has a row, only p1 is row-less
    expect(inserts[0].values).toMatchObject({
      provider_id: 'p1',
      is_primary: true,
      location_latitude: 50.8,
    });
  });

  it('does not insert when a row appeared during the geocode call', async () => {
    const { supabase, writes } = setup({ rowsAppearMeanwhile: true });
    await backfillCoordinates({ supabase, geocode: async () => coords, apply: true });
    expect(writes.filter((w) => w.action === 'insert')).toHaveLength(0);
  });

  it('selects only location rows missing coordinates (never overwrites)', async () => {
    const seen: RecordedQuery[] = [];
    const supabase = recordingSupabase((q) => {
      seen.push(q);
      return { data: [] };
    });
    await backfillCoordinates({ supabase, geocode: async () => coords, apply: true });
    const first = seen.find((q) => q.table === 'locations');
    if (!first) throw new Error('expected a locations query');
    expect(hasFilter(first, 'or', 'location_latitude.is.null,location_longitude.is.null')).toBe(
      true,
    );
  });

  it('pages by keyset so more than one page is processed', async () => {
    let page = 0;
    const supabase = recordingSupabase((q) => {
      if (q.table === 'providers') return { data: [] };
      page += 1;
      return { data: page <= 2 ? [{ location_id: `l${page}`, ...addr }] : [] };
    });
    const summary = await backfillCoordinates({
      supabase,
      geocode: async () => coords,
      apply: false,
      pageSize: 1,
    });
    expect(summary.updated).toBe(2);
  });

  it("never filters with gt on an empty cursor (uuid columns reject '')", async () => {
    const seen: RecordedQuery[] = [];
    let page = 0;
    const supabase = recordingSupabase((q) => {
      seen.push(q);
      if (q.table === 'providers') return { data: [] };
      page += 1;
      return { data: page === 1 ? [{ location_id: 'l1', ...addr }] : [] };
    });
    await backfillCoordinates({ supabase, geocode: async () => coords, apply: false, pageSize: 1 });
    const gts = seen.flatMap((q) => q.filters.filter(([m]) => m === 'gt'));
    expect(gts.every(([, args]) => args[1] !== '')).toBe(true);
    const firstPage = seen.find((q) => q.table === 'locations');
    const firstProviders = seen.find((q) => q.table === 'providers');
    expect(firstPage && hasFilter(firstPage, 'gt')).toBe(false);
    expect(firstProviders && hasFilter(firstProviders, 'gt')).toBe(false);
    expect(gts).toHaveLength(1); // second locations page uses the real cursor 'l1'
  });
});

describe('backfill provider-address fallback (#1323)', () => {
  const shop = {
    address_street: 'Ledergasse 11',
    address_zip: null,
    address_city: 'Schwäbisch Gmünd',
    address_country: 'DE',
  };
  /** Location row with only a city on it, like Ali Baba's on prod. */
  const thin = (over: Record<string, unknown> = {}) => ({
    location_id: 'l1',
    is_primary: true,
    address_street: null,
    address_zip: null,
    address_city: 'Schwäbisch Gmünd',
    address_country: null,
    providers: { listing_type: 'food', review_status: 'approved', ...shop },
    ...over,
  });

  /** Pass 1 returns `rows` once, trimmed to the columns the query selects. */
  async function run(rows: Record<string, unknown>[], apply = false) {
    const pages = [rows, []];
    const writes: RecordedQuery[] = [];
    const lines: string[] = [];
    const supabase = recordingSupabase((q) => {
      if (q.action !== 'select') {
        writes.push(q);
        return {};
      }
      if (q.table === 'providers') return { data: [] };
      const select = String(q.filters.find(([m]) => m === 'select')?.[1][0]);
      return { data: (pages.shift() ?? []).map((r) => projectSelect(select, r)) };
    });
    const geocode = vi.fn().mockResolvedValue(coords);
    const summary = await backfillCoordinates({
      supabase,
      geocode,
      apply,
      log: (l) => lines.push(l),
    });
    return { geocode, summary, writes, lines };
  }

  it("geocodes a city-only primary location from the provider's address", async () => {
    const { geocode, summary, writes } = await run([thin()], true);
    expect(geocode).toHaveBeenCalledWith(
      expect.objectContaining({
        address_street: 'Ledergasse 11',
        address_city: 'Schwäbisch Gmünd',
      }),
    );
    expect(summary).toMatchObject({ updated: 1, skipped: 0 });
    const update = writes.find((w) => w.action === 'update');
    expect(update && hasFilter(update, 'eq', 'location_id', 'l1')).toBe(true);
  });

  it('marks every row that used the provider address in the dry-run output', async () => {
    const { lines } = await run([thin()]);
    expect(lines.some((l) => l.startsWith('WOULD l1') && l.includes('via provider address'))).toBe(
      true,
    );
  });

  it('matches cities trimmed and case-insensitive', async () => {
    const { summary } = await run([thin({ address_city: '  schwäbisch gmünd ' })]);
    expect(summary).toMatchObject({ updated: 1, skipped: 0 });
  });

  it("skips, with the reason and the location's own address, when the provider is in another city", async () => {
    const { geocode, summary, lines } = await run([thin({ address_city: 'Aalen' })]);
    expect(geocode).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ updated: 0, skipped: 1 });
    const skip = lines.find((l) => l.startsWith('SKIP  l1'));
    expect(skip).toContain('Aalen');
    expect(skip).toContain('another city');
  });

  it('skips a primary location with no city, saying so', async () => {
    const { geocode, summary, lines } = await run([thin({ address_city: null })]);
    expect(geocode).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ updated: 0, skipped: 1 });
    expect(lines.find((l) => l.startsWith('SKIP  l1'))).toContain('no city');
  });

  it("never gives a branch location the provider's address", async () => {
    const { geocode, summary } = await run([thin({ is_primary: false })]);
    expect(geocode).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ updated: 0, skipped: 1 });
  });

  it("a location with is_primary null does not borrow the provider's address", async () => {
    const { geocode, summary } = await run([thin({ is_primary: null })]);
    expect(geocode).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ updated: 0, skipped: 1 });
  });

  it('a primary location with its own address keeps it', async () => {
    const { geocode, lines } = await run([thin({ address_street: 'Bocksgasse 2' })]);
    expect(geocode).toHaveBeenCalledWith(
      expect.objectContaining({ address_street: 'Bocksgasse 2' }),
    );
    expect(lines.some((l) => l.includes('via provider address'))).toBe(false);
  });

  it('dry run stays the default and never writes', async () => {
    const { writes } = await run([thin()]);
    expect(writes).toHaveLength(0);
  });

  it('a failed update counts as failed and the run carries on', async () => {
    const pages = [[thin(), thin({ location_id: 'l2' })], []];
    const supabase = recordingSupabase((q) => {
      if (q.action === 'update') {
        return hasFilter(q, 'eq', 'location_id', 'l1') ? { error: { message: 'boom' } } : {};
      }
      if (q.table === 'providers') return { data: [] };
      const select = String(q.filters.find(([m]) => m === 'select')?.[1][0]);
      return { data: (pages.shift() ?? []).map((r) => projectSelect(select, r)) };
    });
    const summary = await backfillCoordinates({
      supabase,
      geocode: async () => coords,
      apply: true,
    });
    expect(summary).toMatchObject({ updated: 1, failed: 1 });
  });
});
