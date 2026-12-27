/**
 * #1285: one field-name contract from request to database. The real route, schema and update service run;
 * only identity, rate limit, audit and the Supabase client are stubbed, and the test reads the UPDATE payload.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUpdate = vi.fn();

vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: vi.fn(async () => ({ id: 'ffffffff-1111-4222-8333-444444444444' })),
}));
vi.mock('@/lib/auth/roles', () => ({ isAdminOrModerator: vi.fn(async () => true) }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimiters: { adminReview: { perHour: () => true, perMinute: () => true } },
  getClientIdentifier: () => 'user:admin',
}));
vi.mock('@/lib/audit/adminAudit', () => ({
  logAdminAction: vi.fn(),
  getClientIp: () => '127.0.0.1',
  getUserAgent: () => 'test-agent',
}));
vi.mock('@/lib/logging/structuredLogger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  getRequestMetadata: () => ({}),
}));
vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        mockUpdate(payload);
        const chain = {
          eq: () => chain,
          select: async () => ({ data: [{ provider_id: CS_ID, ...payload }], error: null }),
        };
        return chain;
      },
    }),
  }),
}));

import { PATCH } from '@/app/api/admin/edit-community-service/route';
import { communityServiceEditUpdateSchema } from '@/lib/validations/adminSchemas';

const CS_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

async function patch(body: Record<string, unknown>) {
  const res = await PATCH(
    new Request('http://localhost/api/admin/edit-community-service', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, payload: mockUpdate.mock.calls[0]?.[0] as Record<string, unknown> };
}

describe('#1285 edit-community-service field contract', () => {
  beforeEach(() => mockUpdate.mockClear());

  it('when the images page saves communityServiceImages, provider_images is written', async () => {
    const urls = ['https://example.com/a.jpg'];
    const { status, payload } = await patch({
      communityServiceId: CS_ID,
      communityServiceImages: urls,
    });
    expect(status).toBe(200);
    // The shape the community-service read path checks first (services/communityServices.ts).
    expect(payload.provider_images).toEqual({ urls });
  });

  it('a name that is empty after cleaning ("   ", "<b></b>") is rejected and nothing is written', async () => {
    for (const serviceName of ['   ', '<b></b>']) {
      const { status } = await patch({ communityServiceId: CS_ID, serviceName });
      expect(status).toBe(400);
    }
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('when serviceName is absent, provider_name is left alone', async () => {
    const { status, payload } = await patch({
      communityServiceId: CS_ID,
      contactPhone: '+49 30 1',
    });
    expect(status).toBe(200);
    expect(payload).not.toHaveProperty('provider_name');
    expect(payload.contact_phone).toBe('+49 30 1');
  });

  it('a save can never blank the name: null and empty serviceName are rejected', async () => {
    for (const serviceName of [null, '']) {
      expect(
        communityServiceEditUpdateSchema.safeParse({ communityServiceId: CS_ID, serviceName })
          .success,
      ).toBe(false);
      const { status } = await patch({ communityServiceId: CS_ID, serviceName });
      expect(status).toBe(400);
    }
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('images must be https:// URLs: javascript:, data: and http: are rejected and nothing is written', async () => {
    for (const url of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'http://example.com/a.jpg',
    ]) {
      const { status } = await patch({ communityServiceId: CS_ID, communityServiceImages: [url] });
      expect(status).toBe(400);
    }
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('when every photo is removed (null), provider_images is cleared', async () => {
    const { status, payload } = await patch({
      communityServiceId: CS_ID,
      communityServiceImages: null,
    });
    expect(status).toBe(200);
    expect(payload.provider_images).toBeNull();
  });
});
