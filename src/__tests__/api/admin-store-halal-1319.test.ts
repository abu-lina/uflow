// #1319: store halal answers through the admin API. The store rule lives in the database
// (store_halal_questions / store_halal_unmet_answers, migration 180); the app passes the eight
// store keys with key presence and turns the RPC's HALAL_GATE message into named questions.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/getUserFromCookie', () => ({ getUserFromCookie: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ isAdminOrModerator: vi.fn(), isAdmin: vi.fn() }));
vi.mock('@/services/admin/trust-fields', () => ({ adminOnlyChanges: vi.fn(async () => []) }));
vi.mock('@/services/admin/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/admin/providers')>()),
  updateProviderReview: vi.fn(),
  getProviderForAdmin: vi.fn(),
}));
vi.mock('@/services/admin/halal-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/admin/halal-gate')>()),
  checkHalalAttestation: vi.fn(),
  getHalalAttestationValues: vi.fn(),
  getStoreHalalQuestions: vi.fn(),
}));
vi.mock('@/services/admin/pendingHalalCandidates', () => ({
  hasPendingHalalCandidates: vi.fn(async () => false),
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
  getClientIdentifier: vi.fn(() => 'user:admin'),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}));

import { PATCH } from '@/app/api/admin/review-provider/route';
import { GET } from '@/app/api/admin/providers/[id]/route';
import { getUserFromCookie } from '@/lib/supabase/getUserFromCookie';
import { isAdminOrModerator } from '@/lib/auth/roles';
import { updateProviderReview, getProviderForAdmin } from '@/services/admin/providers';
import {
  checkHalalAttestation,
  getHalalAttestationValues,
  getStoreHalalQuestions,
} from '@/services/admin/halal-gate';
import { buildExtensionFieldsPayload } from '@/services/admin/providerEdit';

const mockReview = updateProviderReview as ReturnType<typeof vi.fn>;
const mockStored = getHalalAttestationValues as ReturnType<typeof vi.fn>;
const mockCheck = checkHalalAttestation as ReturnType<typeof vi.fn>;
const mockQuestions = getStoreHalalQuestions as ReturnType<typeof vi.fn>;
const mockGetProvider = getProviderForAdmin as ReturnType<typeof vi.fn>;

const ID = '123e4567-e89b-12d3-a456-426614174000';
const GROCERY = [
  'no_riba',
  'no_gambling_products',
  'no_adult_products',
  'no_alcohol_tobacco',
  'halal_meat_only',
  'no_pork_products',
];

function patch(body: Record<string, unknown>) {
  return PATCH(
    new Request('http://localhost/api/admin/review-provider', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  (getUserFromCookie as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'admin-id' });
  (isAdminOrModerator as ReturnType<typeof vi.fn>).mockResolvedValue(true);
  mockReview.mockResolvedValue({
    provider_id: ID,
    provider_name: 'Shop',
    review_status: 'approved',
  });
  // Legacy store columns all NULL: the old food-style check would refuse every store.
  mockStored.mockResolvedValue({
    sourceTable: 'store_providers',
    values: { no_alcohol: null, no_pork: null, no_gambling: null },
  });
});

describe('PATCH /api/admin/review-provider for stores (#1319)', () => {
  it('when all applicable answers are yes, approve succeeds and the store answers reach the RPC', async () => {
    const storeAnswers = Object.fromEntries(GROCERY.map((q) => [q, true]));
    const res = await patch({ providerId: ID, reviewStatus: 'approved', halal: { storeAnswers } });

    expect(res.status).toBe(200);
    const halal = mockReview.mock.calls[0][5];
    expect(halal.storeAnswers).toEqual(storeAnswers);
  });

  it('when the RPC refuses with HALAL_GATE, the 422 names the denied and unanswered questions', async () => {
    mockReview.mockRejectedValue(
      new Error('HALAL_GATE: denied=[halal_meat_only], unanswered=[no_riba,modest_clothing]'),
    );
    const res = await patch({
      providerId: ID,
      reviewStatus: 'approved',
      halal: { storeAnswers: { halal_meat_only: false } },
    });

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.denied).toEqual(['halal_meat_only']);
    expect(json.unanswered).toEqual(['no_riba', 'modest_clothing']);
  });

  it('a store approval without a halal payload is judged by the store rule', async () => {
    mockCheck.mockResolvedValue({
      allAttested: false,
      denied: [],
      deniedLabels: [],
      unanswered: ['no_riba'],
      unansweredLabels: ['Keine Zinsfinanzierung'],
      missing: ['no_riba'],
      missingLabels: ['Keine Zinsfinanzierung'],
      sourceTable: 'store_providers',
    });
    const res = await patch({ providerId: ID, reviewStatus: 'approved' });

    expect(res.status).toBe(422);
    expect((await res.json()).unanswered).toEqual(['no_riba']);
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('refuses unknown store answer keys', async () => {
    const res = await patch({
      providerId: ID,
      reviewStatus: 'approved',
      halal: { storeAnswers: { review_status: true } },
    });
    expect(res.status).toBe(400);
    expect(mockReview).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/providers/[id] for stores (#1319)', () => {
  it('returns the questions that apply to the store, from the database', async () => {
    mockGetProvider.mockResolvedValue({
      provider_id: ID,
      listing_type: 'store',
      category_id: 'cat-1',
    });
    mockQuestions.mockResolvedValue(GROCERY);

    const res = await GET(new Request(`http://localhost/api/admin/providers/${ID}`), {
      params: Promise.resolve({ id: ID }),
    });
    const json = await res.json();

    expect(mockQuestions).toHaveBeenCalledWith('cat-1');
    expect(json.storeHalalQuestions).toEqual(GROCERY);
  });

  it('returns no store questions for a food provider', async () => {
    mockGetProvider.mockResolvedValue({
      provider_id: ID,
      listing_type: 'food',
      category_id: 'cat-2',
    });

    const res = await GET(new Request(`http://localhost/api/admin/providers/${ID}`), {
      params: Promise.resolve({ id: ID }),
    });

    expect((await res.json()).storeHalalQuestions).toBeNull();
    expect(mockQuestions).not.toHaveBeenCalled();
  });
});

describe('admin edit of a store (#1319)', () => {
  it('saving without touching the halal answers sends no store answer keys', () => {
    const payload = buildExtensionFieldsPayload({ hasCertificate: false }, 'store');
    const ext = payload.store_providers as Record<string, unknown>;
    for (const q of [...GROCERY, 'no_pork_alcohol_ingredients', 'modest_clothing']) {
      expect(ext).not.toHaveProperty(q);
    }
  });

  it('sends only the store answers the admin changed, with null kept as null', () => {
    const payload = buildExtensionFieldsPayload(
      { storeAnswers: { no_riba: false, halal_meat_only: null } },
      'store',
    );
    expect(payload.store_providers).toEqual({ no_riba: false, halal_meat_only: null });
  });

  it('never writes store answers into food_providers', () => {
    const payload = buildExtensionFieldsPayload({ storeAnswers: { no_riba: true } }, 'food');
    expect(payload).toEqual({});
  });
});
