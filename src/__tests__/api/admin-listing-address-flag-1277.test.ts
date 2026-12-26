// @vitest-environment node
/**
 * #1277 design brief: the Web address field is for admins only, "checked on the server". The admin GET routes
 * that feed both edit pages say whether the caller may change the address; the page does not guess from
 * client auth state.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const UUID = '11111111-2222-3333-4444-555555555555';
const h = vi.hoisted(() => ({ role: 'admin' }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: async () => ({ id: 'u1' }),
}));
vi.mock('@/lib/auth/roles', () => ({
  isAdmin: async () => h.role === 'admin',
  isAdminOrModerator: async () => h.role === 'admin' || h.role === 'moderator',
}));
vi.mock('@/services/admin/providers', () => ({
  getProviderForAdmin: async () => ({ provider_id: UUID, listing_address: 'a-berlin' }),
  deleteProvider: vi.fn(),
}));
vi.mock('@/services/admin/pendingHalalCandidates', () => ({
  hasPendingHalalCandidates: async () => false,
}));
vi.mock('@/services/admin/communityServiceEdit', () => ({
  getCommunityServiceForAdmin: async () => ({ provider_id: UUID, listing_address: 'b-berlin' }),
}));

const params = { params: Promise.resolve({ id: UUID }) };

describe('#1277 admin GET routes say whether the caller may change the address', () => {
  beforeEach(() => vi.resetModules());

  it.each([
    ['admin', true],
    ['moderator', false],
  ])('provider edit data: a %s gets canEditListingAddress=%s', async (role, expected) => {
    h.role = role;
    const { GET } = await import('@/app/api/admin/providers/[id]/route');
    const res = await GET(new Request('http://localhost'), params);
    expect((await res.json()).canEditListingAddress).toBe(expected);
  });

  it.each([
    ['admin', true],
    ['moderator', false],
  ])('community-service edit data: a %s gets canEditListingAddress=%s', async (role, expected) => {
    h.role = role;
    const { GET } = await import('@/app/api/admin/community-services/[id]/route');
    const res = await GET(new Request('http://localhost'), params);
    expect((await res.json()).canEditListingAddress).toBe(expected);
  });
});
