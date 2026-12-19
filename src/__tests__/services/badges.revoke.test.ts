import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));

import { revokeConfirmation } from '@/services/badges';

/** Minimal PostgREST-shaped fake: delete().eq().eq().select('id') resolves to the removed rows. */
function fakeClient(removed: Array<{ id: string }>) {
  const badgeRow = {
    id: 'b1',
    trust_level: 'SELF_DECLARED',
    confirmation_count: 1,
    badge_type: null,
  };
  return {
    from: (table: string) => {
      if (table === 'badge_confirmations') {
        const chain: Record<string, unknown> = {
          delete: () => chain,
          eq: () => chain,
          select: () => Promise.resolve({ data: removed, error: null }),
        };
        return chain;
      }
      const read: Record<string, unknown> = {
        select: () => read,
        eq: () => read,
        single: async () => ({ data: badgeRow, error: null }),
        maybeSingle: async () => ({ data: badgeRow, error: null }),
      };
      return read;
    },
  } as unknown as SupabaseClient;
}

describe('revokeConfirmation', () => {
  it('returns the new state when a row was removed', async () => {
    const result = await revokeConfirmation('b1', 'u1', fakeClient([{ id: 'c1' }]));
    expect(result.success).toBe(true);
  });

  it('fails with NOT_CONFIRMED when nothing was removed, never reporting success for a no-op', async () => {
    await expect(revokeConfirmation('b1', 'u1', fakeClient([]))).rejects.toMatchObject({
      code: 'NOT_CONFIRMED',
    });
  });
});
