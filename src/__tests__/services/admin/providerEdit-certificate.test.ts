import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockMaybeSingle = vi.fn();
// #1041: the post-RPC review_status re-read goes through its own mock, apart from the certificate lookup.
const mockStatusReread = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: mockRpc,
    from: () => ({
      select: (cols: string) => ({
        eq: () => ({
          // #1121: the stored verification_method read is not a certificate lookup.
          maybeSingle:
            cols.startsWith('review_status') || cols === 'verification_method'
              ? mockStatusReread
              : mockMaybeSingle,
        }),
      }),
    }),
  }),
}));

import { updateProviderFields } from '@/services/admin/providerEdit';
import { storagePublicUrlPrefix } from '@/utils/storageUrl';

const PROVIDER = '123e4567-e89b-12d3-a456-426614174000';
const CREATOR = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const cert = (path: string) => `${storagePublicUrlPrefix()}provider-certificates/${path}`;

// #1044: the certificate route signs whatever certificate_url points at, so the admin edit
// path takes the same files the route would sign for this provider, nothing else.
describe('updateProviderFields: certificate_url must be a file of this provider (#1044)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockResolvedValue({ data: { provider_id: PROVIDER }, error: null });
    mockMaybeSingle.mockResolvedValue({ data: { user_created_id: CREATOR }, error: null });
    mockStatusReread.mockResolvedValue({ data: null, error: null });
  });

  it.each([
    ["another user's submitted certificate", cert(`certificates/${OTHER}-x.pdf`)],
    ['another provider’s admin upload', cert(`${OTHER}/x.pdf`)],
    ['a file in another bucket', `${storagePublicUrlPrefix()}provider-images/${PROVIDER}/x.pdf`],
    ['a foreign URL', 'https://example.com/cert.pdf'],
  ])('rejects %s as INVALID_MEDIA_URL without writing', async (_label, url) => {
    await expect(
      updateProviderFields(PROVIDER, { certificateUrl: url, listingType: 'food' }, 'admin'),
    ).rejects.toThrow(/^INVALID_MEDIA_URL:/);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it.each([
    ['an admin upload for this provider', cert(`${PROVIDER}/x.pdf`)],
    ['the submitter’s own upload', cert(`certificates/${CREATOR}-x.pdf`)],
  ])('accepts %s', async (_label, url) => {
    await updateProviderFields(PROVIDER, { certificateUrl: url, listingType: 'food' }, 'admin');
    expect(mockRpc).toHaveBeenCalledOnce();
  });

  it('rejects with a message the admin can read, without paths or ids', async () => {
    const url = cert(`certificates/${OTHER}-x.pdf`);
    const err = await updateProviderFields(
      PROVIDER,
      { certificateUrl: url, listingType: 'food' },
      'admin',
    ).catch((e: Error) => e);
    const message = (err as Error).message.replace(/^INVALID_MEDIA_URL:\s*/, '');
    expect(message).toMatch(/certificate/i);
    expect(message).not.toContain(OTHER);
    expect(message).not.toContain('certificates/');
  });

  it('accepts the stored URL unchanged even when it would fail the check (no admin lock-out)', async () => {
    const legacy = 'https://example.com/legacy-cert.pdf';
    mockMaybeSingle.mockResolvedValue({
      data: { user_created_id: CREATOR, food_providers: { certificate_url: legacy } },
      error: null,
    });
    await updateProviderFields(PROVIDER, { certificateUrl: legacy, listingType: 'food' }, 'admin');
    expect(mockRpc).toHaveBeenCalledOnce();
  });

  it('rejects a changed URL that fails the check on a row with a stored URL', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        user_created_id: CREATOR,
        food_providers: { certificate_url: cert(`${PROVIDER}/a.pdf`) },
      },
      error: null,
    });
    await expect(
      updateProviderFields(
        PROVIDER,
        { certificateUrl: cert(`certificates/${OTHER}-x.pdf`), listingType: 'food' },
        'admin',
      ),
    ).rejects.toThrow(/^INVALID_MEDIA_URL:/);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('accepts an admin upload when the provider id arrives in upper case', async () => {
    await updateProviderFields(
      PROVIDER.toUpperCase(),
      { certificateUrl: cert(`${PROVIDER}/x.pdf`), listingType: 'food' },
      'admin',
    );
    expect(mockRpc).toHaveBeenCalledOnce();
  });

  it('reports a missing provider as NOT_FOUND (404), not a 500', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(
      updateProviderFields(
        PROVIDER,
        { certificateUrl: cert(`${PROVIDER}/x.pdf`), listingType: 'food' },
        'admin',
      ),
    ).rejects.toThrow(/^NOT_FOUND:/);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('accepts clearing the certificate without a lookup', async () => {
    await updateProviderFields(PROVIDER, { certificateUrl: null, listingType: 'food' }, 'admin');
    expect(mockMaybeSingle).not.toHaveBeenCalled();
    expect(mockRpc).toHaveBeenCalledOnce();
    // The clear itself reaches the RPC (the certificate field is only emitted for food).
    expect(mockRpc.mock.calls[0][1].p_data.food_providers).toMatchObject({ certificate_url: null });
  });
});
