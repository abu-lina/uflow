import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROVIDER_ID = '11111111-2222-4333-8444-555555555555';
const SUPABASE_URL = 'https://proj.supabase.co';
const STORED = `${SUPABASE_URL}/storage/v1/object/public/provider-certificates/${PROVIDER_ID}/cert.pdf`;
const SIGNED = `${SUPABASE_URL}/storage/v1/object/sign/provider-certificates/${PROVIDER_ID}/cert.pdf?token=t`;

const mockRow = vi.fn();
const mockEq = vi.fn(() => ({ maybeSingle: mockRow }));
const mockFrom = vi.fn((_table: string) => ({ select: () => ({ eq: mockEq }) }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseCallerClient: async () => ({ from: mockFrom }),
}));

const mockCreateSignedUrl = vi.fn();
const mockStorageFrom = vi.fn((_bucket: string) => ({ createSignedUrl: mockCreateSignedUrl }));
vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({ storage: { from: mockStorageFrom } }),
}));

const mockCheckRateLimit = vi.fn(() => true);
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...(args as [])),
  getClientIdentifier: () => 'ip',
}));

import { GET } from './route';

function get(id = PROVIDER_ID) {
  return GET(new Request(`http://localhost/api/providers/${id}/certificate`), {
    params: Promise.resolve({ id }),
  });
}

describe('GET /api/providers/[id]/certificate (#1031)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
    mockCheckRateLimit.mockReturnValue(true);
    mockRow.mockResolvedValue({
      data: { has_certificate: true, certificate_url: STORED },
      error: null,
    });
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: SIGNED }, error: null });
  });

  it('when I am signed in or signed out and open a provider with a certificate, I can open it', async () => {
    const res = await get();

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(SIGNED);
    expect(mockFrom).toHaveBeenCalledWith('food_providers');
    expect(mockEq).toHaveBeenCalledWith('provider_id', PROVIDER_ID);
    expect(mockStorageFrom).toHaveBeenCalledWith('provider-certificates');
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${PROVIDER_ID}/cert.pdf`, 60);
  });

  it('answers 404 when the provider has no certificate or is not visible to me', async () => {
    mockRow.mockResolvedValue({ data: null, error: null });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('never signs an object outside provider-certificates', async () => {
    mockRow.mockResolvedValue({
      data: {
        has_certificate: true,
        certificate_url: `${SUPABASE_URL}/storage/v1/object/public/zakat-images/x.png`,
      },
      error: null,
    });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('answers 404 for a leftover URL when the certificate flag is off', async () => {
    mockRow.mockResolvedValue({
      data: { has_certificate: false, certificate_url: STORED },
      error: null,
    });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('answers 500 when the row cannot be read', async () => {
    mockRow.mockResolvedValue({ data: null, error: { message: 'down' } });

    expect((await get()).status).toBe(500);
  });

  it('answers 404 for an id that is not a uuid without querying', async () => {
    expect((await get('nope')).status).toBe(404);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('answers 429 when rate limited', async () => {
    mockCheckRateLimit.mockReturnValue(false);

    expect((await get()).status).toBe(429);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
