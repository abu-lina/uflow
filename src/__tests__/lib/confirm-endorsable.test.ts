// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import { confirmEndorsableBadge, EndorseUnavailable } from '@/lib/badges/confirm-endorsable';

// The route validates the key, but the function must not rely on that: it is the one that holds the service role.
describe('confirmEndorsableBadge allow-list (defence in depth)', () => {
  const untouched = () => {
    const from = vi.fn(() => {
      throw new Error('the database must not be touched for a key outside the allow-list');
    });
    return { client: { from } as unknown as SupabaseClient, from };
  };

  it.each([
    'MUSLIM_OWNED',
    'SUPPORTS_SADAQAH',
    'ECONOMIC_SOLIDARITY',
    'HALAL',
    '',
    'prayer_friendly',
  ])('rejects %j before any query, with either client', async (key) => {
    const admin = untouched();
    const user = untouched();
    await expect(
      confirmEndorsableBadge({
        providerId: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
        badgeKey: key as never,
        userId: 'u1',
        userClient: user.client,
        adminClient: admin.client,
      }),
    ).rejects.toBeInstanceOf(EndorseUnavailable);
    expect(admin.from).not.toHaveBeenCalled();
    expect(user.from).not.toHaveBeenCalled();
  });
});

describe('confirmEndorsableBadge allow-list, positive side', () => {
  it.each([
    'PRAYER_FRIENDLY',
    'HAS_PARKING',
    'FAMILY_FRIENDLY',
    'WOMEN_FRIENDLY',
    'CHILDREN_FRIENDLY',
  ])('lets %s through to the database', async (key) => {
    const from = vi.fn(() => {
      throw new Error('reached the database');
    });
    const client = { from } as unknown as SupabaseClient;
    await expect(
      confirmEndorsableBadge({
        providerId: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
        badgeKey: key as never,
        userId: 'u1',
        userClient: client,
        adminClient: client,
      }),
    ).rejects.toThrow('reached the database');
    expect(from).toHaveBeenCalled();
  });
});
