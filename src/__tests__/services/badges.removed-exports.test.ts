import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));

import * as badges from '@/services/badges';

// #1188: since migration 174 these would return only the viewer's own confirmation rows.
describe('#1188 unused badge confirmation readers', () => {
  it('both functions are deleted: getBadgeConfirmations', () => {
    expect(badges).not.toHaveProperty('getBadgeConfirmations');
  });

  it('both functions are deleted: getBadgeWithDetails', () => {
    expect(badges).not.toHaveProperty('getBadgeWithDetails');
  });
});
