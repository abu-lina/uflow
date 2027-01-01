/**
 * Issue #1121: muslim_owned and verification_method are admin-only. Both admin routes accept
 * moderators and write as the service role, so the routes must reject a moderator who changes
 * either value, and still accept unchanged re-sends and system defaults.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/supabase/getUserFromCookie', () => ({ getUserFromCookie: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ isAdminOrModerator: vi.fn(), getUserRole: vi.fn() }));
vi.mock('@/services/admin/providerEdit', () => ({ updateProviderFields: vi.fn() }));
vi.mock('@/services/admin/providers', () => ({
  updateProviderReview: vi.fn(),
  REVIEW_RPC_UNAVAILABLE_MESSAGE: 'unavailable',
}));
vi.mock('@/services/admin/halal-gate', () => ({
  checkHalalAttestation: vi.fn(async () => ({ allAttested: true })),
  getHalalAttestationValues: vi.fn(async () => ({ sourceTable: null, values: null })),
  classifyAttestation: vi.fn(() => ({ allAttested: true })),
}));
vi.mock('@/features/providers/services/geocode-on-approval.server', () => ({
  ensureProviderCoordinates: vi.fn(),
  // #1370: edit-provider syncs the map position after every save.
  readAddressSnapshot: vi.fn(async () => null),
  syncMapPosition: vi.fn(async () => null),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}));
vi.mock('@/lib/audit/adminAudit', () => ({
  logAdminAction: vi.fn(),
  getClientIp: vi.fn(() => '127.0.0.1'),
  getUserAgent: vi.fn(() => 'test-agent'),
}));
vi.mock('@/lib/logging/structuredLogger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  getRequestMetadata: vi.fn(() => ({})),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimiters: { adminReview: { perHour: vi.fn(() => true), perMinute: vi.fn(() => true) } },
  getClientIdentifier: vi.fn(() => 'user:test'),
}));

type Stored = {
  listing_type: string | null;
  muslim_owned: boolean | null;
  food_providers: { verification_method: string | null } | null;
  store_providers: { verification_method: string | null } | null;
};
let stored: Stored | null;
let storedError: { message: string } | null;

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.maybeSingle = async () => ({ data: storedError ? null : stored, error: storedError });
      return c;
    },
  }),
}));

import { PATCH as editProvider } from '@/app/api/admin/edit-provider/route';
import { PATCH as reviewProvider } from '@/app/api/admin/review-provider/route';
import { getUserFromCookie } from '@/lib/supabase/getUserFromCookie';
import { getUserRole, isAdminOrModerator } from '@/lib/auth/roles';
import { updateProviderFields } from '@/services/admin/providerEdit';
import { updateProviderReview } from '@/services/admin/providers';

const providerId = '123e4567-e89b-12d3-a456-426614174000';
const mockEdit = updateProviderFields as ReturnType<typeof vi.fn>;
const mockReview = updateProviderReview as ReturnType<typeof vi.fn>;

function asRole(role: 'admin' | 'moderator' | 'user') {
  // JWT metadata always claims admin: the routes must ignore it and use public.users.
  vi.mocked(getUserFromCookie).mockResolvedValue({
    id: 'u1',
    user_metadata: { role: 'admin' },
  } as never);
  vi.mocked(getUserRole).mockResolvedValue(role);
  vi.mocked(isAdminOrModerator).mockResolvedValue(role === 'admin' || role === 'moderator');
}

function food(method: string | null, muslimOwned: boolean | null = null): Stored {
  return {
    listing_type: 'food',
    muslim_owned: muslimOwned,
    food_providers: { verification_method: method },
    store_providers: null,
  };
}

const req = (url: string, body: Record<string, unknown>) =>
  new Request(`http://localhost:3000/api/admin/${url}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const edit = (fields: Record<string, unknown>) =>
  editProvider(req('edit-provider', { providerId, ...fields }));
const review = (body: Record<string, unknown>) =>
  reviewProvider(req('review-provider', { providerId, reviewStatus: 'approved', ...body }));

beforeEach(() => {
  vi.clearAllMocks();
  stored = food('online', false);
  storedError = null;
  mockEdit.mockResolvedValue({
    provider_id: providerId,
    provider_name: 'P',
    review_status: 'approved',
  });
  mockReview.mockResolvedValue({
    provider_id: providerId,
    provider_name: 'P',
    review_status: 'approved',
    review_feedback: null,
  });
});

describe('edit-provider: moderator changes an admin-only column', () => {
  it('rejects a changed muslimOwned with 403 and writes nothing', async () => {
    asRole('moderator');
    const res = await edit({ muslimOwned: true });
    expect(res.status).toBe(403);
    expect(mockEdit).not.toHaveBeenCalled();
  });

  it('rejects a changed verificationMethod with 403 and writes nothing', async () => {
    asRole('moderator');
    const res = await edit({ listingType: 'food', verificationMethod: 'onsite' });
    expect(res.status).toBe(403);
    expect(mockEdit).not.toHaveBeenCalled();
  });

  it('compares against the table of the type the request sets (food to store)', async () => {
    asRole('moderator');
    stored = {
      listing_type: 'food',
      muslim_owned: false,
      food_providers: { verification_method: 'onsite' },
      store_providers: { verification_method: 'online' },
    };
    const res = await edit({ listingType: 'store', verificationMethod: 'onsite' });
    expect(res.status).toBe(403);
    expect(mockEdit).not.toHaveBeenCalled();
  });
});

describe('edit-provider: moderator edits other fields or re-sends unchanged values', () => {
  it.each([
    ['other fields only', food('online', false), { providerName: 'New name' }],
    ['unchanged muslimOwned true', food('online', true), { muslimOwned: true }],
    ['stored null muslimOwned re-sent as false', food('online', null), { muslimOwned: false }],
    ['unchanged online', food('online'), { listingType: 'food', verificationMethod: 'online' }],
    ['unchanged onsite', food('onsite'), { listingType: 'food', verificationMethod: 'onsite' }],
    [
      'stored null, default online sent',
      food(null),
      { listingType: 'food', verificationMethod: 'online' },
    ],
  ])('succeeds: %s', async (_name, row, fields) => {
    asRole('moderator');
    stored = row;
    expect((await edit(fields)).status).toBe(200);
    expect(mockEdit).toHaveBeenCalled();
  });

  it.each([
    ['null to true', null, true],
    ['false to true', false, true],
    ['true to false', true, false],
  ])('rejects muslimOwned %s', async (_name, from, to) => {
    asRole('moderator');
    stored = food('online', from);
    expect((await edit({ muslimOwned: to })).status).toBe(403);
  });

  // The form always re-sends the old method; edit-provider writes none for ummah or for null.
  it('succeeds when changing an onsite food listing to ummah', async () => {
    asRole('moderator');
    stored = food('onsite');
    const res = await edit({ listingType: 'ummah', verificationMethod: 'onsite' });
    expect(res.status).toBe(200);
  });

  it('succeeds when a null method is sent over a stored one', async () => {
    asRole('moderator');
    stored = food('online');
    expect((await edit({ listingType: 'food', verificationMethod: null })).status).toBe(200);
  });
});

describe('edit-provider: admin', () => {
  it('changes both admin-only columns', async () => {
    asRole('admin');
    const res = await edit({
      muslimOwned: true,
      listingType: 'food',
      verificationMethod: 'onsite',
    });
    expect(res.status).toBe(200);
    expect(mockEdit).toHaveBeenCalled();
  });
});

describe('review-provider: moderator', () => {
  it('rejects a changed verificationMethod with 403 and writes nothing', async () => {
    asRole('moderator');
    stored = food('online');
    const res = await review({ halal: { verificationMethod: 'onsite' } });
    expect(res.status).toBe(403);
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('rejects clearing a stored verificationMethod', async () => {
    asRole('moderator');
    stored = food('onsite');
    expect((await review({ halal: { verificationMethod: null } })).status).toBe(403);
  });

  it.each([
    ['stored online, online sent', food('online'), 'online'],
    ['stored onsite, onsite sent', food('onsite'), 'onsite'],
    ['stored null, default online sent', food(null), 'online'],
  ])('approves: %s', async (_name, row, method) => {
    asRole('moderator');
    stored = row;
    expect((await review({ halal: { verificationMethod: method } })).status).toBe(200);
    expect(mockReview).toHaveBeenCalled();
  });

  it('compares a store listing against the store table', async () => {
    asRole('moderator');
    stored = {
      listing_type: 'store',
      muslim_owned: false,
      food_providers: { verification_method: 'online' },
      store_providers: { verification_method: 'onsite' },
    };
    expect((await review({ halal: { verificationMethod: 'onsite' } })).status).toBe(200);
    expect((await review({ halal: { verificationMethod: 'online' } })).status).toBe(403);
  });

  it.each(['approved', 'rejected', 'needs_revision'])(
    'review queue %s with no method sent succeeds',
    async (reviewStatus) => {
      asRole('moderator');
      const res = await review({ reviewStatus, reviewFeedback: 'reason' });
      expect(res.status).toBe(200);
      expect(mockReview).toHaveBeenCalled();
    },
  );

  // The RPC sets reviewed_by / reviewed_at and the audit dates from these arguments (migration 155).
  it('approving a food listing reaches the review RPC with the reviewer and halal answers', async () => {
    asRole('moderator');
    stored = food(null);
    const halal = { noAlcohol: true, verificationMethod: 'online' };
    expect((await review({ halal })).status).toBe(200);
    expect(mockReview).toHaveBeenCalledWith(providerId, 'approved', null, undefined, 'u1', halal);
  });
});

describe('fail closed when the stored values cannot be read', () => {
  it.each([
    ['edit-provider', () => edit({ muslimOwned: true })],
    ['review-provider', () => review({ halal: { verificationMethod: 'onsite' } })],
  ])('%s: read error returns 500 and writes nothing', async (_route, send) => {
    asRole('moderator');
    storedError = { message: 'connection reset' };
    expect((await send()).status).toBe(500);
    expect(mockEdit).not.toHaveBeenCalled();
    expect(mockReview).not.toHaveBeenCalled();
  });

  it.each([
    ['edit-provider', () => edit({ muslimOwned: true })],
    ['review-provider', () => review({ halal: { verificationMethod: 'onsite' } })],
  ])('%s: missing provider returns 404 and writes nothing', async (_route, send) => {
    asRole('moderator');
    stored = null;
    expect((await send()).status).toBe(404);
    expect(mockEdit).not.toHaveBeenCalled();
    expect(mockReview).not.toHaveBeenCalled();
  });
});

describe('review-provider: admin', () => {
  it('changes verificationMethod', async () => {
    asRole('admin');
    stored = food('online');
    expect((await review({ halal: { verificationMethod: 'onsite' } })).status).toBe(200);
  });
});

describe('anonymous and plain users are unchanged', () => {
  it('returns 401 without a session', async () => {
    vi.mocked(getUserFromCookie).mockResolvedValue(null);
    expect((await edit({ muslimOwned: true })).status).toBe(401);
    expect((await review({})).status).toBe(401);
  });

  it('returns 403 for the user role', async () => {
    asRole('user');
    expect((await edit({ providerName: 'x' })).status).toBe(403);
    expect((await review({})).status).toBe(403);
  });
});

// Any route that parses a schema carrying muslimOwned or verificationMethod must run the shared rule.
describe('guard: routes accepting admin-only trust fields use the shared check', () => {
  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  }

  it('edit-provider and review-provider are the routes, and both call adminOnlyChanges', () => {
    const routes = walk(join(process.cwd(), 'src/app/api')).filter(
      (f) =>
        /route\.ts$/.test(f) &&
        /providerEditUpdateSchema|providerReviewUpdateSchema/.test(readFileSync(f, 'utf8')),
    );
    expect(routes.map((f) => f.split('src/app/api/')[1]).sort()).toEqual([
      'admin/edit-provider/route.ts',
      'admin/review-provider/route.ts',
    ]);
    for (const f of routes) expect(readFileSync(f, 'utf8')).toMatch(/adminOnlyChanges\(/);
  });
});
