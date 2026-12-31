// @vitest-environment node
/**
 * #1368 review round 2: a failed canonical_city lookup must fail the Wolt discovery run (non-zero exit), not be
 * swallowed as one city's fetch error while the run reports green. Imports the real script with its Supabase
 * client, Wolt client and existing-provider loader replaced; the script runs main() on import.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn(async (_fn: string, args: { p_city: string }) =>
  args.p_city === 'Brokenstadt'
    ? { data: null, error: { message: 'connection reset' } }
    : { data: args.p_city, error: null },
);

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc }) }));

let call = 0;
vi.mock('@/lib/enrichment/delivery-platform/wolt-client', () => ({
  createWoltClient: () => ({
    searchVenuesByLocation: async () => {
      call++;
      // First city: a halal venue whose city lookup fails. Second city: a normal halal venue.
      return {
        venues: [
          call === 1
            ? { name: 'Halal Grill One', slug: 'one', city: 'Brokenstadt' }
            : { name: 'Halal Grill Two', slug: 'two', city: 'Berlin' },
        ],
      };
    },
  }),
}));

vi.mock('@/lib/enrichment/delivery-platform/discovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/enrichment/delivery-platform/discovery')>()),
  loadExistingProviders: async () => ({ dedupSet: new Set<string>(), keyToId: new Map() }),
}));

describe('discover-wolt city lookup failure', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exits non-zero when canonical_city fails, even if other cities succeed', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role-key';
    process.argv = ['node', 'discover-wolt.ts', '--limit', '2'];
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await import('../../../scripts/discover-wolt');

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1), { timeout: 3000 });
    expect(rpc).toHaveBeenCalledWith('canonical_city', { p_city: 'Brokenstadt', p_country: 'DE' });
  });
});
