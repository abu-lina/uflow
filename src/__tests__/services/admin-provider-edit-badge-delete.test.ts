import { describe, it, expect, vi, beforeEach } from 'vitest';

type Call = { table: string; op: string; args: unknown[][] };
const { calls, rpc, results } = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; args: unknown[][] }>,
  rpc: vi.fn(),
  results: { badgeTypes: null as unknown, del: null as unknown },
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: (...a: unknown[]) => {
      calls.push({ table: '(rpc)', op: 'rpc', args: [a] });
      return rpc(...a);
    },
    from: (table: string) => {
      const call: Call = { table, op: 'select', args: [] };
      calls.push(call);
      const c: Record<string, unknown> = {
        select: (...a: unknown[]) => (call.args.push(['select', ...a]), c),
        delete: () => ((call.op = 'delete'), c),
        eq: (...a: unknown[]) => (call.args.push(['eq', ...a]), c),
        in: (...a: unknown[]) => (call.args.push(['in', ...a]), c),
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (v: unknown) => unknown) => {
          if (table !== 'badge_types') return resolve(results.del);
          // Like the real query: only the requested badge keys come back.
          const wanted = (call.args.find((a) => a[0] === 'in' && a[1] === 'badge_key')?.[2] ??
            []) as string[];
          const all = results.badgeTypes as { data: Array<{ badge_key: string }>; error: null };
          return resolve({ ...all, data: all.data.filter((r) => wanted.includes(r.badge_key)) });
        },
      };
      return c;
    },
  }),
}));

import { updateProviderFields, type AdminProviderEditData } from '@/services/admin/providerEdit';

const edit = (over: Partial<AdminProviderEditData>) =>
  ({ listingType: 'store', ...over }) as AdminProviderEditData;
const deletes = () => calls.filter((c) => c.table === 'provider_badges' && c.op === 'delete');

beforeEach(() => {
  calls.length = 0;
  rpc.mockResolvedValue({ data: { provider_id: 'p1' }, error: null });
  results.badgeTypes = {
    data: [
      { id: 'bt-prayer', badge_key: 'PRAYER_FRIENDLY' },
      { id: 'bt-parking', badge_key: 'HAS_PARKING' },
    ],
    error: null,
  };
  results.del = { error: null };
});

describe('admin edit unticks an endorsable amenity (#1152)', () => {
  it('deletes that provider’s badge row for the unticked item, after the RPC', async () => {
    await updateProviderFields('p1', edit({ hasPrayerSpace: false }), 'admin');
    expect(deletes()).toHaveLength(1);
    const args = deletes()[0].args;
    expect(args).toContainEqual(['eq', 'provider_id', 'p1']);
    expect(args).toContainEqual(['in', 'badge_type_id', ['bt-prayer']]);
    expect(calls.findIndex((c) => c.op === 'rpc')).toBeLessThan(
      calls.findIndex((c) => c.op === 'delete'),
    );
  });

  it('removes several unticked items in one delete', async () => {
    await updateProviderFields('p1', edit({ hasPrayerSpace: false, hasParking: false }), 'admin');
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0].args).toContainEqual(['in', 'badge_type_id', ['bt-prayer', 'bt-parking']]);
  });

  it.each([
    ['ticked', { hasPrayerSpace: true }],
    ['absent', {}],
    ['undefined', { hasPrayerSpace: undefined }],
    [
      'a non-endorsable item unticked',
      { muslimOwned: false, makesDonations: false, economicSolidarity: false },
    ],
  ])('deletes nothing when the item is %s', async (_n, over) => {
    await updateProviderFields('p1', edit(over as Partial<AdminProviderEditData>), 'admin');
    expect(deletes()).toHaveLength(0);
  });

  it('does not delete when the RPC fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'XX', message: 'boom' } });
    await expect(
      updateProviderFields('p1', edit({ hasPrayerSpace: false }), 'admin'),
    ).rejects.toThrow();
    expect(deletes()).toHaveLength(0);
  });

  it('throws when the badge delete fails, so the admin can save again', async () => {
    results.del = { error: { message: 'db down' } };
    await expect(
      updateProviderFields('p1', edit({ hasPrayerSpace: false }), 'admin'),
    ).rejects.toThrow(/badge/i);
  });
});
