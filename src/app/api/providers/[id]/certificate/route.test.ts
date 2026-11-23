import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROVIDER_ID = 'aaaaaaaa-2222-4333-8444-55555555beef';
const CREATOR_ID = '99999999-8888-4777-8666-555555555555';
const OTHER_ID = '22222222-3333-4444-8555-666666666666';
const SUPABASE_URL = 'https://proj.supabase.co';
const PUBLIC_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/provider-certificates/`;
const SIGNED = `${SUPABASE_URL}/storage/v1/object/sign/provider-certificates/x?token=t`;

// The caller client decides visibility (providers RLS); the admin client reads the row and signs.
const mockVisible = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseCallerClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockVisible }) }) }),
  }),
}));

const mockRow = vi.fn();
const mockCreateSignedUrl = vi.fn();
const mockStorageFrom = vi.fn((_bucket: string) => ({ createSignedUrl: mockCreateSignedUrl }));
vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockRow }) }) }),
    storage: { from: mockStorageFrom },
  }),
}));

const mockCheckRateLimit = vi.fn((..._args: unknown[]) => true);
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIdentifier: () => 'ip',
}));

import { GET } from './route';

function get(id = PROVIDER_ID) {
  return GET(new Request(`http://localhost/api/providers/${id}/certificate`), {
    params: Promise.resolve({ id }),
  });
}

function rowWith(certificatePath: string, ext: 'food' | 'store' = 'food', hasCertificate = true) {
  const cert = {
    has_certificate: hasCertificate,
    certificate_url: PUBLIC_PREFIX + certificatePath,
  };
  return {
    data: {
      user_created_id: CREATOR_ID,
      food_providers: ext === 'food' ? cert : null,
      store_providers: ext === 'store' ? cert : null,
    },
    error: null,
  };
}

describe('GET /api/providers/[id]/certificate (#1031)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
    mockCheckRateLimit.mockReturnValue(true);
    mockVisible.mockResolvedValue({ data: { provider_id: PROVIDER_ID }, error: null });
    mockRow.mockResolvedValue(rowWith(`${PROVIDER_ID}/cert.pdf`));
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: SIGNED }, error: null });
  });

  it('when I am signed in or signed out and open a provider with a certificate, I can open it', async () => {
    const res = await get();

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(SIGNED);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(mockStorageFrom).toHaveBeenCalledWith('provider-certificates');
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${PROVIDER_ID}/cert.pdf`, 60);
  });

  it.each([
    ['admin upload keyed by provider id', `${PROVIDER_ID}/cert.pdf`],
    ['legacy admin upload', `certificates/${PROVIDER_ID}-1700000000000.pdf`],
    ['submitter upload', `certificates/${CREATOR_ID}-abc.pdf`],
  ])('opens a certificate that belongs to this provider: %s', async (_label, path) => {
    mockRow.mockResolvedValue(rowWith(path));

    expect((await get()).status).toBe(302);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(path, 60);
  });

  it.each([
    ["another provider's admin upload", `${OTHER_ID}/cert.pdf`],
    ["another user's submitter upload", `certificates/${OTHER_ID}-abc.pdf`],
    ['an anonymous legacy upload', 'certificates/unknown-1700000000000.pdf'],
    ['the creator id without the dash delimiter', `certificates/${CREATOR_ID}x.pdf`],
    ['the provider id without the slash delimiter', `${PROVIDER_ID}x/cert.pdf`],
  ])('answers 404 for a certificate path that is not this provider’s: %s', async (_label, path) => {
    mockRow.mockResolvedValue(rowWith(path));

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('answers 404 for a submitter-shaped path when the provider has no creator', async () => {
    const row = rowWith('certificates/-abc.pdf');
    mockRow.mockResolvedValue({ ...row, data: { ...row.data, user_created_id: null } });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('opens the certificate when the provider id arrives in upper case', async () => {
    expect((await get(PROVIDER_ID.toUpperCase())).status).toBe(302);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${PROVIDER_ID}/cert.pdf`, 60);
  });

  it('opens the certificate of a store provider', async () => {
    mockRow.mockResolvedValue(rowWith(`${PROVIDER_ID}/cert.pdf`, 'store'));

    expect((await get()).status).toBe(302);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${PROVIDER_ID}/cert.pdf`, 60);
  });

  it('answers 404 when the provider is not visible to me, without reading the row', async () => {
    mockVisible.mockResolvedValue({ data: null, error: null });

    const res = await get();
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockRow).not.toHaveBeenCalled();
  });

  it('answers 404 when the provider has no certificate', async () => {
    mockRow.mockResolvedValue({
      data: { user_created_id: CREATOR_ID, food_providers: null, store_providers: null },
      error: null,
    });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('answers 404 for a leftover URL when the certificate flag is off', async () => {
    mockRow.mockResolvedValue(rowWith(`${PROVIDER_ID}/cert.pdf`, 'food', false));

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('never signs an object outside provider-certificates', async () => {
    mockRow.mockResolvedValue({
      data: {
        user_created_id: CREATOR_ID,
        food_providers: {
          has_certificate: true,
          certificate_url: `${SUPABASE_URL}/storage/v1/object/public/zakat-images/${PROVIDER_ID}/x.png`,
        },
        store_providers: null,
      },
      error: null,
    });

    expect((await get()).status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it('answers 500 when a read fails', async () => {
    mockVisible.mockResolvedValue({ data: null, error: { message: 'down' } });

    const res = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 404 for an id that is not a uuid without querying', async () => {
    expect((await get('nope')).status).toBe(404);
    expect(mockVisible).not.toHaveBeenCalled();
  });

  it('answers 429 when rate limited, 30 per minute per client', async () => {
    mockCheckRateLimit.mockReturnValue(false);

    const res = await get();
    expect(res.status).toBe(429);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip', 30, 60_000, 'provider-certificate');
    expect(mockVisible).not.toHaveBeenCalled();
  });
});
